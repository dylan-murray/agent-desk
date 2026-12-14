from datetime import datetime, timezone
from pathlib import Path
import socket
import json
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
from agent_desk.workflow_runtime import WorkflowRuntime, agent_stop_reason, last_output, next_cron
from agent_desk.special_agents import SpecialAgents

class WorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.runtime=WorkflowRuntime(Path(self.temp.name)/'workflows.sqlite3')
    def tearDown(self):
        for row in self.runtime.snapshot()['executions']:
            if row['state'] in ('queued','starting','running','ready'):self.runtime.stop(row['id'])
        for child in self.runtime.children.values():
            try:child.wait(timeout=6)
            except Exception:child.kill();child.wait()
        self.temp.cleanup()
    def config(self,name,code='print("done")'):
        return self.runtime.save_config(dict(name=name,kind='command',cwd=self.temp.name,argv=[sys.executable,'-c',code],timeout=10))
    def flow(self,nodes,**values):
        return self.runtime.save_workflow(dict(name='Pipeline',trigger='manual',timezone='UTC',nodes=nodes,**values))
    def wait(self,predicate,timeout=15):
        end=time.time()+timeout
        while time.time()<end:
            self.runtime.tick();state=self.runtime.snapshot()
            if predicate(state):return state
            time.sleep(.1)
        self.fail(str(self.runtime.snapshot()))
    def test_dag_order_failure_propagation_and_cycle_validation(self):
        first=self.config('first','import sys;sys.exit(2)');second=self.config('second')
        nodes=[dict(id='a',config_id=first['id'],depends_on=[]),dict(id='b',config_id=second['id'],depends_on=['a'])]
        flow=self.flow(nodes);self.runtime.start_flow(flow['id'])
        with self.assertRaises(ValueError):self.runtime.start_flow(flow['id'])
        state=self.wait(lambda s:s['flows'][0]['state']=='failed')
        self.assertEqual({r['node_id']:r['state'] for r in state['executions']},{'a':'failed','b':'skipped'})
        nodes[0]['depends_on']=['b']
        with self.assertRaises(ValueError):self.flow(nodes)
    def test_successful_dependency_chain_uses_same_run(self):
        first=self.config('first',"from pathlib import Path;Path('upstream').write_text('ok')")
        second=self.config('second',"from pathlib import Path;assert Path('upstream').read_text()=='ok';print('verified')")
        flow=self.flow([dict(id='a',config_id=first['id'],depends_on=[]),dict(id='b',config_id=second['id'],depends_on=['a'])]);run=self.runtime.start_flow(flow['id'])
        state=self.wait(lambda s:s['flows'][0]['state']=='succeeded')
        self.assertTrue(all(r['flow_id']==run['id'] and r['state']=='succeeded' for r in state['executions']))
        self.assertIn('verified',self.runtime.logs(next(r['id'] for r in state['executions'] if r['node_id']=='b'))['text'])
    def test_apps_get_distinct_ports_and_survive_runtime_recreation(self):
        configs=[self.runtime.save_config(dict(name=name,kind='app',cwd=self.temp.name,argv=[sys.executable,'-c','import http.server,socketserver,sys;socketserver.TCPServer(("127.0.0.1",int(sys.argv[1])),http.server.SimpleHTTPRequestHandler).serve_forever()','{port}'],timeout=10)) for name in ['one','two']]
        runs=[self.runtime.start(c['id']) for c in configs]
        state=self.wait(lambda s:sum(r['state']=='ready' for r in s['executions'])==2)
        ports=[r['port'] for r in state['executions']];self.assertEqual(len(set(ports)),2)
        reopened=WorkflowRuntime(self.runtime.path)
        self.assertEqual(reopened.start(configs[0]['id'])['id'],runs[0]['id'])
        for port in ports:
            with socket.create_connection(('127.0.0.1',port),timeout=2):pass
        reopened.stop(runs[0]['id'])
        self.wait(lambda s:next(r for r in s['executions'] if r['id']==runs[0]['id'])['state']=='cancelled')
        self.assertEqual(next(r for r in self.runtime.snapshot()['executions'] if r['id']==runs[1]['id'])['state'],'ready')
    def test_once_pause_and_claim_are_durable(self):
        config=self.config('once');flow=self.flow([dict(id='a',config_id=config['id'],depends_on=[])])
        flow.update(trigger='once',at=time.time()+60,enabled=True);self.runtime.save_workflow(flow)
        self.runtime.toggle(flow['id'],False);self.assertIsNone(self.runtime.snapshot()['workflows'][0]['next_due'])
        self.runtime.toggle(flow['id'],True)
        with self.runtime.db() as db:db.execute('UPDATE workflows SET next_due=?',(time.time()-1,))
        state=self.wait(lambda s:s['flows'] and s['flows'][0]['state']=='succeeded')
        self.assertEqual(len(state['flows']),1);self.assertIsNone(state['workflows'][0]['next_due']);self.runtime.tick();self.assertEqual(len(self.runtime.snapshot()['flows']),1)
    def test_cron_timezone_and_invalid_expressions(self):
        after=datetime(2026,9,7,12,59,tzinfo=timezone.utc).timestamp()
        expected=datetime(2026,9,7,13,0,tzinfo=timezone.utc).timestamp()
        self.assertEqual(next_cron('0 9 * * 1-5','America/New_York',after),expected)
        for expr in ['* * *','60 * * * *','*/0 * * * *','-1 * * * *']:
            with self.assertRaises(ValueError):next_cron(expr,'UTC',after)

    def test_cancellation_and_review_survive_reopen(self):
        config=self.config('slow','import time;time.sleep(60)')
        run=self.runtime.start(config['id']);self.runtime.stop(run['id'])
        self.runtime.update(run['id'],state='running')
        self.assertEqual(self.runtime.snapshot()['executions'][0]['state'],'cancelled')
        self.runtime.review(dict(id=run['id'],state='done'))
        self.assertEqual(WorkflowRuntime(self.runtime.path).snapshot()['executions'][0]['review_state'],'done')

    def test_scheduler_recovers_automation_report_after_worker_exit(self):
        agents=SpecialAgents(Path(self.temp.name)/'special-agents.sqlite3')
        role=agents.save_role(dict(name='Scoped pass',kind='watcher',scope='Fixture only',
            instructions='Check fixture',cwd=self.temp.name,choice='claude',command='claude',mode='direct'))
        config=self.runtime.save_config(dict(name='Automation',kind='automation',role_id=role['id'],timeout=30))
        for outcome, expected in [('review','succeeded'),('blocked','blocked'),('failed','failed')]:
            with self.subTest(outcome=outcome):
                agent_run=agents.start_run(role['id'])
                agents.report(dict(run_id=agent_run['id'],state=outcome,detail='Durable result'))
                with self.runtime.db() as db:
                    db.execute('INSERT INTO executions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                        (agent_run['id'],config['id'],None,None,json.dumps(config),'running',999999,None,'',time.time()-20,None,agent_run['id'],None))
                with patch.object(self.runtime,'owned',return_value=False):self.runtime.tick()
                with self.runtime.db() as db:
                    row=db.execute('SELECT state,detail FROM executions WHERE id=?',(agent_run['id'],)).fetchone()
                self.assertEqual((row['state'],row['detail']),(expected,'Durable result'))

    def test_agent_stop_reason_names_sign_in_and_limit_errors(self):
        signed_out=agent_stop_reason('Working\n✻ Thinking\nLogin reached its time limit · Please run /login\n> ','claude-personal')
        self.assertTrue(signed_out.startswith('claude-personal is signed out'))
        self.assertIn('limit resets',agent_stop_reason("You've hit your limit · resets 3pm",'claude'))
        for line in ['Not logged in · run /login','API Error: 401 Invalid API key · Please run /login','Select login method:',
                     'Sign in with ChatGPT to use Codex as part of your paid plan',"Not signed in. Please run 'codex login' to sign in with ChatGPT",
                     'Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.']:
            self.assertIn('signed out',agent_stop_reason(line,'x'),line)
        for line in ['You’ve hit your usage limit. Upgrade to Plus to continue using Codex',"Usage limit reached. You've reached your usage limit.",
                     "You've hit your session limit","You've reached your Fable limit for this week. Switch models?"]:
            self.assertIn('usage limit',agent_stop_reason(line,'x'),line)
        for line in ['Credit balance too low · Add funds',"You've hit your monthly spend limit.",'spend limit reached · resets Aug 8','Your workspace is out of credits.']:
            self.assertIn('out of credits',agent_stop_reason(line,'x'),line)
        self.assertIsNone(agent_stop_reason("You've hit your fast limit · resets in 4m",'claude'))
        self.assertIsNone(agent_stop_reason('Searching listings near the zip code\n> ','claude'))
        self.assertIsNone(agent_stop_reason('Please run /login\n'+'still working\n'*400,'claude'))
    def test_live_worker_waits_for_report_despite_quiet_login_text(self):
        import runpy
        from unittest.mock import Mock
        agents = SpecialAgents(Path(self.temp.name)/'special-agents.sqlite3')
        role = agents.save_role(dict(name='Login tests', kind='watcher', scope='Fixture only',
            instructions='Check fixture', cwd=self.temp.name, choice='claude', command='claude', mode='direct'))
        config = self.runtime.save_config(dict(name='Automation', kind='automation', role_id=role['id'], timeout=60))
        run = agents.start_run(role['id'])['id']
        with self.runtime.db() as db:
            db.execute('INSERT INTO executions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                       (run, config['id'], None, None, json.dumps(config), 'starting', None, None, '',
                        time.time(), None, None, None))
        client = Mock()
        client.request.return_value = dict(session=dict(id='fixture'), run_id=run)
        client.read.return_value = dict(cursor=42, text='Sign in with ChatGPT')
        elapsed = 0
        def sleep(seconds):
            nonlocal elapsed
            elapsed += seconds
            if elapsed == 25:
                agents.report(dict(run_id=run, state='review', detail='Login tests passed'))
        worker = Path(__file__).resolve().parents[1]/'scripts'/'workflow_worker.py'
        with patch.dict(sys.modules, agent_control=Mock(DeskClient=Mock(return_value=client))), \
             patch.object(sys, 'path', sys.path.copy()), patch('signal.signal'), \
             patch('time.monotonic', side_effect=lambda: elapsed), patch('time.sleep', sleep), \
             patch.object(sys, 'argv', [str(worker), str(self.runtime.path), run, 'http://127.0.0.1:4322']):
            runpy.run_path(str(worker))
        with self.runtime.db() as db:
            result = db.execute('SELECT state,detail FROM executions WHERE id=?', (run,)).fetchone()
        self.assertEqual(tuple(result), ('succeeded', 'Login tests passed'))
        self.assertGreaterEqual(client.read.call_count, 4)

    def test_quiet_work_is_not_a_harness_failure(self):
        for text in ['Test the "Sign in with ChatGPT" button.\nRunning tests…',
                     'test_login: expected "Invalid API key"', 'We do not need to sign in again.',
                     'Please run /login\nCompiling…', 'Usage limit reached\nAll checks passed',
                     '❯ Sign in with ChatGPT', 'Invalid API key handling tests']:
            self.assertIsNone(agent_stop_reason(text, 'codex'), text)

    def test_last_output_keeps_recent_distinct_lines(self):
        shown=last_output('one\n\n*\n1\nlast two\nlast two\n'+'\n'.join(f'line {n}' for n in range(20))+'\n```')
        self.assertTrue(shown.startswith('\n\nLast terminal output:'));self.assertIn('line 19',shown);self.assertNotIn('line 7\n',shown);self.assertNotIn('\n*\n',shown);self.assertEqual(shown.count('```'),2)
        self.assertEqual(last_output('  \n'),'')

    def test_stale_scheduler_interrupt_does_not_replace_finished_result(self):
        config=self.config('Finished')
        with self.runtime.db() as db:
            db.execute('INSERT INTO executions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
                ('finished',config['id'],None,None,json.dumps(config),'succeeded',999999,None,'Complete',time.time()-20,time.time(),None,None))
        self.runtime.update('finished',expected_states=('starting','running','ready'),state='interrupted',detail='Stale check')
        with self.runtime.db() as db:
            row=db.execute('SELECT state,detail FROM executions WHERE id=?',('finished',)).fetchone()
        self.assertEqual((row['state'],row['detail']),('succeeded','Complete'))


    def test_schedule_update_and_delete_keep_history_without_duplicates(self):
        config=self.config('Task')
        payload=dict(id='stable-schedule',name='Morning',trigger='cron',cron='0 9 * * *',timezone='UTC',enabled=True,nodes=[dict(id='task',config_id=config['id'],depends_on=[])])
        first=self.runtime.save_workflow(payload)
        self.runtime.save_workflow(dict(payload,update=True,cron='0 10 * * *'))
        self.runtime.save_workflow(dict(payload,update=True,cron='0 10 * * *'))
        self.assertEqual(len(self.runtime.snapshot()['workflows']),1)
        flow=self.runtime.start_flow(first['id'])
        self.runtime.delete_workflow(first['id']);self.runtime.delete_workflow(first['id'])
        state=self.runtime.snapshot()
        self.assertEqual(state['workflows'],[])
        self.assertEqual(state['flows'][0]['id'],flow['id'])
        self.assertTrue(state['configs'])
        with self.assertRaisesRegex(ValueError,'deleted'):
            self.runtime.save_workflow(dict(payload,update=True))

    def test_configuration_delete_preserves_named_runs_logs_and_review(self):
        config=self.config('Named historical task','print("retained output")')
        workflow=self.flow([dict(id='task',config_id=config['id'],depends_on=[])])
        flow=self.runtime.start_flow(workflow['id'])
        state=self.wait(lambda s:s['flows'][0]['state']=='succeeded')
        run=state['executions'][0]
        self.runtime.review(dict(id=run['id'],state='done'))
        self.runtime.delete_workflow(workflow['id'])
        self.runtime.delete_config(config['id']);self.runtime.delete_config(config['id'])
        reopened=WorkflowRuntime(self.runtime.path);state=reopened.snapshot()
        self.assertEqual(state['configs'],[])
        self.assertEqual(state['flows'][0]['workflow_name'],'Pipeline')
        self.assertEqual(state['flows'][0]['id'],flow['id'])
        self.assertEqual(state['executions'][0]['config_name'],'Named historical task')
        self.assertEqual(state['executions'][0]['config_kind'],'command')
        self.assertEqual(state['executions'][0]['review_state'],'done')
        self.assertNotIn('payload',state['executions'][0])
        self.assertIn('retained output',reopened.logs(run['id'])['text'])
        with self.assertRaisesRegex(ValueError,'not found'):reopened.start(config['id'])
        with self.assertRaisesRegex(ValueError,'deleted'):reopened.save_config(dict(config,update=True))

    def test_configuration_delete_blocks_workflow_references_and_active_states(self):
        config=self.config('In use')
        workflow=self.flow([dict(id='task',config_id=config['id'],depends_on=[])])
        with self.assertRaisesRegex(ValueError,'Pipeline'):self.runtime.delete_config(config['id'])
        self.assertEqual(self.runtime.config(config['id']),config)
        self.runtime.start_flow(workflow['id'])
        self.runtime.delete_workflow(workflow['id'])
        run=self.runtime.snapshot()['executions'][0]
        for state in ('queued','starting','running','ready'):
            self.runtime.update(run['id'],state=state)
            with self.subTest(state=state),self.assertRaisesRegex(ValueError,'active run'):
                self.runtime.delete_config(config['id'])
        self.runtime.update(run['id'],state='succeeded',finished=time.time())
        self.runtime.delete_config(config['id'])
        self.assertEqual(self.runtime.snapshot()['configs'],[])
        for invalid in (None,[],{},'',True):
            with self.subTest(invalid=invalid),self.assertRaises(ValueError):self.runtime.delete_config(invalid)

    def test_deleting_an_automation_releases_its_configurations_and_schedules(self):
        mine=self.runtime.save_config(dict(name='Fixer task',kind='automation',role_id='role-1'))
        other=self.runtime.save_config(dict(name='Watcher task',kind='automation',role_id='role-2'))
        command=self.config('Report')
        save=lambda nodes,**values:self.runtime.save_workflow({'name':'Pipeline','trigger':'manual','timezone':'UTC','nodes':nodes}|values)
        only=save([dict(id='fix',config_id=mine['id'],depends_on=[])],name='Nightly fix',trigger='cron',cron='0 9 * * 1-5',enabled=True)
        shared=save([dict(id='fix',config_id=mine['id'],depends_on=[]),dict(id='report',config_id=command['id'],depends_on=['fix'])],name='Fix then report')
        untouched=save([dict(id='watch',config_id=other['id'],depends_on=[])],name='Watch')
        uses=self.runtime.automation_uses('role-1')
        self.assertEqual(uses['configs'],[{'id':mine['id'],'name':'Fixer task'}])
        self.assertEqual(sorted((s['name'],s['others'],s['trigger']) for s in uses['schedules']),[('Fix then report',1,'manual'),('Nightly fix',0,'cron')])
        self.assertEqual(next(s for s in uses['schedules'] if s['name']=='Nightly fix')['cron'],'0 9 * * 1-5')
        run=self.runtime.start(mine['id'])
        with self.assertRaisesRegex(ValueError,'running this automation'):self.runtime.release_automation('role-1')
        self.assertEqual(len(self.runtime.snapshot()['workflows']),3,'a refused release removes nothing')
        self.runtime.update(run['id'],state='succeeded',finished=time.time())
        self.assertEqual(self.runtime.release_automation('role-1'),{'configs':[mine['id']],'removed':['Nightly fix'],'trimmed':['Fix then report']})
        state=self.runtime.snapshot()
        self.assertEqual(sorted(c['id'] for c in state['configs']),sorted([other['id'],command['id']]))
        workflows={w['id']:w for w in state['workflows']}
        self.assertNotIn(only['id'],workflows)
        self.assertEqual(workflows[shared['id']]['nodes'],[dict(id='report',config_id=command['id'],depends_on=[])],'the report no longer waits on the removed task')
        self.assertEqual(workflows[untouched['id']]['nodes'],untouched['nodes'])
        self.assertEqual(self.runtime.automation_uses('role-1'),{'configs':[],'schedules':[]})
        self.assertEqual(self.runtime.release_automation('role-1'),{'configs':[],'removed':[],'trimmed':[]})

    def test_configuration_deleted_during_workflow_validation_is_rejected(self):
        config=self.config('Concurrent delete')
        original=self.runtime.config
        def deleted_after_read(identity):
            result=original(identity);self.runtime.delete_config(identity);return result
        with patch.object(self.runtime,'config',side_effect=deleted_after_read):
            with self.assertRaisesRegex(ValueError,'deleted'):
                self.flow([dict(id='task',config_id=config['id'],depends_on=[])])
        self.assertEqual(self.runtime.snapshot()['workflows'],[])
