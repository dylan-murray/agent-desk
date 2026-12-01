import json
import threading
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from agent_desk import server


def annotation_time(seconds=0):
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def sample_note(note_id='pin-1', **changes):
    return dict(id=note_id, n=0, kind='pin', route='/agents', comment='Move this', status='open',
                createdAt='2026-09-04T10:00:00.000Z', updatedAt='2026-09-04T10:00:00.000Z',
                selector='body', tag='body', targetText='', x=40, y=80,
                bounds=dict(x=0, y=0, width=1000, height=800), scroll=dict(x=0, y=0),
                viewport=dict(width=1000, height=800), inDialog=False, context={}) | changes


class FeedbackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.patch = patch.object(server, 'FEEDBACK_FILE', Path(self.temp.name) / 'data' / 'feedback.json')
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.temp.cleanup()

    def test_a_saved_note_keeps_where_it_points_and_gets_a_number(self):
        note = sample_note()
        server.annotations().sync([note], [])
        server.annotations().sync([note], [])
        self.assertEqual(server.annotations().read()['notes'], [note | {'n': 1}])

    def test_an_area_keeps_its_box_and_a_note_that_is_not_one_is_dropped(self):
        area = sample_note('area', kind='area', offset=dict(x=10, y=20, width=500, height=320))
        saved = server.annotations().sync([area, sample_note('odd', kind='lasso'), sample_note('empty', comment='  '), {'id': '../x'}], [])
        self.assertEqual([(n['id'], n.get('offset')) for n in saved['notes']], [('area', area['offset'])])

    def test_merge_preserves_other_tabs_and_deleted_notes_stay_deleted(self):
        server.annotations().sync([sample_note('one')], [])
        saved = server.annotations().sync([sample_note('two')], [])
        self.assertEqual([(n['id'], n['n']) for n in saved['notes']], [('one', 1), ('two', 2)])
        server.annotations().sync([], ['one'])
        saved = server.annotations().sync([sample_note('one')], [])
        self.assertEqual([n['id'] for n in saved['notes']], ['two'])

    def test_two_tabs_that_pick_the_same_number_get_different_ones(self):
        server.annotations().sync([sample_note('a', n=3)], [])
        saved = server.annotations().sync([sample_note('b', n=3)], [])
        self.assertEqual([n['n'] for n in saved['notes']], [3, 4])

    def test_the_browser_cannot_overwrite_what_the_agent_reported(self):
        server.annotations().sync([sample_note('fix')], [])
        server.annotations().set_status(['1'], 'resolved', 'Moved it 12px left.')
        edited = sample_note('fix', comment='Move this, and tint it', updatedAt=annotation_time(seconds=5))
        saved = server.annotations().sync([edited | {'status': 'open', 'reply': ''}], [])['notes'][0]
        self.assertEqual((saved['comment'], saved['status'], saved['reply']), ('Move this, and tint it', 'resolved', 'Moved it 12px left.'))
        stale = sample_note('fix', comment='An older edit', updatedAt='2026-09-01T10:00:00.000Z')
        self.assertEqual(server.annotations().sync([stale], [])['notes'][0]['comment'], 'Move this, and tint it')

    def test_each_note_keeps_the_agent_it_went_to(self):
        store = server.annotations()
        store.sync([sample_note('a'), sample_note('b')], [])
        store.mark_sent(['a'], agent='Docs review', picked_up=True)
        store.mark_sent(['b'], agent='UI planning', picked_up=True)
        later = sample_note('a', comment='Move this further', updatedAt=annotation_time(seconds=5))
        saved = store.sync([later | {'agent': 'Someone else'}], [])
        self.assertEqual({n['id']: n['agent'] for n in saved['notes']}, {'a': 'Docs review', 'b': 'UI planning'})
        self.assertTrue(saved['picks'])

    def test_note_text_loses_control_characters_but_keeps_its_lines(self):
        note = sample_note('text', comment='Line one\x07\nLine\ttwo\u2028\x9b', targetText='Save\nall\x1b[31m', selector='a\u2029b')
        saved = server.annotations().sync([note], [])['notes'][0]
        self.assertEqual(saved['comment'], 'Line one\nLine\ttwo')
        self.assertEqual(saved['targetText'], 'Save all [31m')
        self.assertEqual(saved['selector'], 'a b')

    def test_a_new_note_always_starts_unsent(self):
        saved = server.annotations().sync([sample_note('fresh', status='resolved', reply='Done', sentAt='2026-09-04T10:00:00.000Z')], [])
        self.assertEqual({k: saved['notes'][0].get(k) for k in ('status', 'reply', 'sentAt')}, {'status': 'open', 'reply': None, 'sentAt': None})

    def test_history_preserves_edits_and_clears_without_restoring_pins(self):
        import sqlite3
        old = sample_note('history')
        new = sample_note('history', comment='New explanation', updatedAt='2026-09-09T03:00:00.000Z')
        server.annotations().sync([old], [])
        server.annotations().sync([new], [])
        server.annotations().sync([new], [])
        server.annotations().sync([], ['history'])
        server.annotations().sync([old], [])
        self.assertEqual(server.annotations().read()['notes'], [])
        connection = sqlite3.connect(server.FEEDBACK_FILE.with_name('feedback-history.sqlite3'))
        try:
            rows = connection.execute('SELECT payload FROM revisions WHERE note_id=?', ('history',)).fetchall()
            self.assertEqual({json.loads(r[0])['comment'] for r in rows}, {old['comment'], new['comment']})
            self.assertEqual(connection.execute('SELECT note_id FROM cleared').fetchall(), [('history',)])
            self.assertTrue(all(json.loads(r[0])['x'] == old['x'] for r in rows))
        finally:
            connection.close()

    def test_history_imports_existing_note_before_first_clear(self):
        import sqlite3
        note = sample_note('pre-archive', n=1)
        server.FEEDBACK_FILE.parent.mkdir(parents=True)
        server.FEEDBACK_FILE.write_text(json.dumps({'notes': [note], 'deleted': []}))
        server.annotations().sync([], [note['id']])
        connection = sqlite3.connect(server.FEEDBACK_FILE.with_name('feedback-history.sqlite3'))
        try:
            self.assertEqual(json.loads(connection.execute('SELECT payload FROM revisions').fetchone()[0]), note)
        finally:
            connection.close()

    def test_a_file_from_the_old_annotator_keeps_its_deletions(self):
        server.FEEDBACK_FILE.parent.mkdir(parents=True)
        old = {'id': 'legacy', 'kind': 'region', 'note': 'Old shape', 'selector': 'body'}
        server.FEEDBACK_FILE.write_text(json.dumps({'notes': [old], 'deleted': ['gone-1', 'gone-2']}))
        self.assertEqual(server.annotations().read(), {'notes': [], 'deleted': ['gone-1', 'gone-2'], 'watching': False, 'picks': True})
        saved = server.annotations().sync([sample_note('gone-1'), sample_note('new')], [])
        self.assertEqual(([n['id'] for n in saved['notes']], saved['deleted']), (['new'], ['gone-1', 'gone-2']))

    def test_status_names_notes_by_number_or_id_and_open_clears_the_send(self):
        store = server.annotations()
        store.sync([sample_note('a'), sample_note('b')], [])
        store.mark_sent(['a', 'b'], agent='Docs review', picked_up=True)
        self.assertEqual([n['n'] for n in store.set_status(['#1', 'b'], 'working')], [1, 2])
        reopened = store.set_status(['2'], 'open', 'Left it: the spacing already matches.')[0]
        self.assertEqual((reopened['status'], 'sentAt' in reopened, 'pickedUpAt' in reopened, reopened['reply']), ('open', False, False, 'Left it: the spacing already matches.'))
        self.assertEqual(store.read()['agent'], 'Docs review')
        self.assertEqual(store.read()['notes'][0]['agent'], 'Docs review')
        self.assertNotIn('agent', store.read()['notes'][1])
        self.assertEqual(store.set_status(['9'], 'resolved'), [])
        with self.assertRaises(ValueError):
            store.set_status(['1'], 'accepted')


class AgentTests(unittest.TestCase):
    def setUp(self):
        server.SESSIONS.clear()

    def test_reported_agent_lineage_rejects_cycles(self):
        server.ingest(dict(id='root'))
        child=server.ingest(dict(id='child',parent_id='root'))
        self.assertEqual(child['parent_id'],'root')
        with self.assertRaises(ValueError):server.ingest(dict(id='root',parent_id='child'))
        with self.assertRaises(ValueError):server.ingest(dict(id='self',parent_id='self'))

    def test_lifecycle_preserves_task_clears_question_and_bounds_history(self):
        server.ingest(dict(id='a', task='Build UI', status='needs_input', question='Which color?'))
        for _ in range(105):
            agent = server.ingest(dict(id='a', status='working'))
        self.assertEqual(agent['task'], 'Build UI')
        self.assertIsNone(agent['question'])
        self.assertEqual(len(agent['events']), 100)

    def test_invalid_events_cannot_corrupt_sessions(self):
        for payload in ({'id': []}, {'id': '../x'}, {'id': 'a', 'status': 'busy'},
                        {'id': 'a', 'task': []}, {'id': 'a', 'pid': True}):
            with self.assertRaises(ValueError):
                server.ingest(payload)
        self.assertEqual(server.SESSIONS, {})

    def test_folder_context_finds_parent_repo_and_worktree_marker(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / '.git').write_text('gitdir: elsewhere')
            nested = root / 'src' / 'ui'
            nested.mkdir(parents=True)
            context = server.folder_context(str(nested))
            self.assertEqual(context['repo'], str(root))
            self.assertEqual(context['cwd'], str(nested))
            self.assertEqual(context['project'], root.name)

    @patch('agent_desk.server.os.readlink', side_effect=OSError)
    @patch('agent_desk.server.subprocess.run')
    def test_cwd_lookup_handles_spaces_and_missing_processes(self, run, readlink):
        run.return_value.stdout = 'p123\nfcwd\nn/Users/test/my repo\np124\nfcwd\nn/tmp/another\n'
        self.assertEqual(server.process_directories({123, 124, 125}),
                         {123: '/Users/test/my repo', 124: '/tmp/another'})

    @patch('agent_desk.server.process_directories', return_value={123: '/tmp/example'})
    @patch('agent_desk.server.subprocess.run')
    def test_discovery_attaches_folder_without_guessing_status(self, run, directories):
        run.return_value.stdout = '123 /usr/local/bin/codex\n'
        agent = server.discover()[0]
        self.assertEqual(agent['cwd'], '/tmp/example')
        self.assertEqual(agent['project'], 'example')
        self.assertEqual(agent['status'], 'unknown')

    def test_adapter_cwd_must_be_absolute(self):
        with self.assertRaises(ValueError):
            server.ingest({'id': 'bad', 'cwd': 'relative/path'})
        self.assertNotIn('bad', server.SESSIONS)

    @patch('agent_desk.server.subprocess.run')
    def test_discovery_does_not_infer_activity_or_match_unrelated_names(self, run):
        run.return_value.stdout = '123 /usr/local/bin/codex\n124 /usr/bin/claude\n125 /usr/bin/not-codex\n'
        agents = server.discover()
        self.assertEqual([a['pid'] for a in agents], [123, 124])
        self.assertTrue(all(a['status'] == 'unknown' for a in agents))


class HTTPTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.patch = patch.object(server, 'FEEDBACK_FILE', Path(self.temp.name) / 'feedback.json')
        self.patch.start()
        self.ui_patch = patch.object(server, 'SKILL_UIS_FILE', Path(self.temp.name) / 'uis.json')
        self.ui_patch.start()

    def tearDown(self):
        self.ui_patch.stop()
        self.patch.stop()
        self.temp.cleanup()

    @classmethod
    def setUpClass(cls):
        cls.http = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f'http://127.0.0.1:{cls.http.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join()

    def test_write_requires_token_and_bad_host_is_rejected(self):
        for req in (Request(self.base+'/api/events', data=b'{}'),
                    Request(self.base+'/api/agents', headers={'Host': 'evil.example'})):
            with self.assertRaises(HTTPError) as caught:
                urlopen(req)
            self.assertEqual(caught.exception.code, 403)

    def test_a_rebound_hostname_cannot_post(self):
        rebound = {'Host': 'evil.example', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json'}
        for path in ('/api/readouts', '/api/events', '/api/terminals/input'):
            self.assertEqual(self.fetch(path, rebound, b'{}')[0], 403, path)

    def fetch(self, path, headers=None, data=None):
        try:
            with urlopen(Request(self.base+path, data=data, headers=headers or {})) as response:
                return response.status, response.headers
        except HTTPError as error:
            with error:
                return error.code, error.headers

    def test_every_response_refuses_framing_and_cross_origin_loads(self):
        for path in ('/', '/config.js', '/api/agents', '/api/nope'):
            _, headers = self.fetch(path)
            policy = dict(part.split(' ', 1) for part in headers['Content-Security-Policy'].split('; '))
            self.assertEqual(policy['script-src'], "'self'")
            self.assertEqual(policy['object-src'], "'none'")
            self.assertEqual(policy['base-uri'], "'none'")
            self.assertEqual(policy['frame-ancestors'], "'self'")
            self.assertIn(f'ws://127.0.0.1:{self.http.server_port}', policy['connect-src'])
            self.assertEqual(headers['X-Frame-Options'], 'SAMEORIGIN')
            self.assertEqual(headers['Cross-Origin-Resource-Policy'], 'same-origin')
            self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')

    def test_page_scripts_are_revalidated_so_an_update_shows_up_on_reload(self):
        for path in ('/workflows.js', '/workflows.css', '/'):
            self.assertEqual(self.fetch(path)[1]['Cache-Control'], 'no-cache')
        self.assertNotEqual(self.fetch('/api/nope')[1]['Cache-Control'], 'no-cache')

    def test_requests_started_by_another_site_or_port_are_refused(self):
        token = {'X-Agent-Desk-Terminal': server.TERMINAL_TOKEN}
        foreign = (
            # a page on the web reading the terminal token
            ('GET', '/api/terminal-auth', {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty'}),
            # another localhost app including config.js as a script
            ('GET', '/config.js', {'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script'}),
            # a page framing the desk to trick clicks into its terminals
            ('GET', '/', {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe'}),
            # a navigation is still never allowed to reach the API
            ('GET', '/api/agents', {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document'}),
            # a write, even one carrying a valid token
            ('POST', '/api/terminals/input', {**token, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty'}),
            ('POST', '/api/readouts', {'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty'}),
        )
        for method, path, headers in foreign:
            with self.subTest(path=path, headers=headers):
                status, _ = self.fetch(path, headers, b'{"id": "x", "data": ""}' if method == 'POST' else None)
                self.assertEqual(status, 403)

    def test_the_desk_itself_links_and_local_clients_still_work(self):
        allowed = (
            ('/', {'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document'}),
            ('/', {'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document'}),
            ('/api/terminal-auth', {'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty'}),
            ('/api/agents', {}),
        )
        for path, headers in allowed:
            with self.subTest(path=path, headers=headers):
                self.assertEqual(self.fetch(path, headers)[0], 200)

    def test_the_terminal_token_is_only_served_to_the_desk_page(self):
        # curl, scripts and agents send no browser fetch metadata; they read the token file.
        for headers in ({}, {'Sec-Fetch-Site': 'none'}, {'Origin': self.base}):
            with self.subTest(headers=headers):
                with self.assertRaises(HTTPError) as caught:
                    urlopen(Request(self.base+'/api/terminal-auth', headers=headers))
                with caught.exception:
                    self.assertEqual(caught.exception.code, 403)
                    self.assertIn('.terminal-token-', json.load(caught.exception)['error'])
        with urlopen(Request(self.base+'/api/terminal-auth', headers={'Sec-Fetch-Site': 'same-origin'})) as response:
            self.assertEqual(json.load(response)['token'], server.TERMINAL_TOKEN)

    def test_browsers_without_fetch_metadata_are_judged_by_origin_and_referer(self):
        # Safari before 16.4 sends neither Sec-Fetch header; a foreign page still names itself.
        for headers in ({'Origin': 'http://evil.example'}, {'Referer': 'http://evil.example/page'},
                        {'Origin': 'http://127.0.0.1:1'}, {'Referer': self.base + '.evil.example/'}):
            with self.subTest(headers=headers):
                self.assertEqual(self.fetch('/api/agents', headers)[0], 403)
                self.assertEqual(self.fetch('/config.js', headers)[0], 403)
        for headers in ({'Origin': self.base}, {'Referer': self.base + '/'}, {}):
            with self.subTest(headers=headers):
                self.assertEqual(self.fetch('/api/agents', headers)[0], 200)
        # Its own page still gets the terminal token; a page elsewhere, or no page at all, does not.
        self.assertEqual(self.fetch('/api/terminal-auth', {'Referer': self.base + '/'})[0], 200)
        for headers in ({'Referer': 'http://evil.example/'}, {'Referer': self.base + '/', 'Sec-Fetch-Site': 'cross-site'}):
            self.assertEqual(self.fetch('/api/terminal-auth', headers)[0], 403)

    def test_the_token_file_holds_a_helper_token_not_the_pages(self):
        self.assertNotEqual(server.HELPER_TOKEN, server.TERMINAL_TOKEN)
        for token, expected in ((server.HELPER_TOKEN, 200), (server.TERMINAL_TOKEN, 200), ('wrong', 403)):
            self.assertEqual(self.fetch('/api/remote/nodes', {'X-Agent-Desk-Terminal': token}, b'{}')[0], expected)

    def test_remote_routes_require_local_terminal_auth(self):
        for path in ('prerequisites', 'test', 'connect'):
            for headers in ({}, {'X-Agent-Desk-Terminal':server.TERMINAL_TOKEN, 'Origin':'https://foreign.example'}):
                with self.assertRaises(HTTPError) as caught:
                    urlopen(Request(self.base+'/api/remote/'+path, data=b'{}', headers=headers))
                self.assertEqual(caught.exception.code,403)
        with patch.object(server,'remote_prerequisites',return_value={'tools':{}}):
            with urlopen(Request(self.base+'/api/remote/prerequisites',data=b'{}',headers={'X-Agent-Desk-Terminal':server.TERMINAL_TOKEN})) as response:
                self.assertEqual(response.status,200)

    def test_skill_sync_requires_local_terminal_auth(self):
        for headers in ({}, {'X-Agent-Desk-Terminal':server.TERMINAL_TOKEN, 'Origin':'https://foreign.example'}):
            with self.assertRaises(HTTPError) as caught:
                urlopen(Request(self.base+'/api/skills/sync', data=b'{}', headers=headers))
            self.assertEqual(caught.exception.code,403)
        result={'linked':[],'conflicts':[],'harnesses':[],'skills':[]}
        with patch.object(server.skill_harnesses,'make_available_everywhere',return_value=result) as sync:
            with urlopen(Request(self.base+'/api/skills/sync',data=b'{}',headers={'X-Agent-Desk-Terminal':server.TERMINAL_TOKEN})) as response:
                self.assertEqual(json.loads(response.read()),result)
        sync.assert_called_once_with()

    def test_authenticated_event_roundtrip(self):
        req = Request(self.base+'/api/events', data=json.dumps({'id':'roundtrip','status':'needs_input','question':'Ready?'}).encode(), headers={'Authorization':'Bearer '+server.TOKEN})
        with urlopen(req) as response:
            self.assertEqual(json.load(response)['question'], 'Ready?')
        with urlopen(self.base+'/api/agents') as response:
            self.assertIn('roundtrip', [a['id'] for a in json.load(response)['agents']])

    def test_malformed_json(self):
        req = Request(self.base+'/api/events', data=b'{', headers={'Authorization':'Bearer '+server.TOKEN})
        with self.assertRaises(HTTPError) as caught:
            urlopen(req)
        self.assertEqual(caught.exception.code, 400)

    def test_production_disables_feedback_api_and_sets_config(self):
        with patch.object(server, 'DEVELOPMENT', False):
            with urlopen(self.base+'/config.js') as response:
                self.assertIn(b'"development": false', response.read())
            for req in (Request(self.base+'/api/feedback'), Request(self.base+'/api/feedback', data=b'{}'), Request(self.base+'/api/feedback/status', data=b'{}')):
                with self.assertRaises(HTTPError) as caught:
                    urlopen(req)
                self.assertEqual(caught.exception.code, 404)
                caught.exception.close()

    def test_the_annotation_tool_is_served_from_node_modules_only_in_development(self):
        script = Path(self.temp.name) / 'annotate-anything.iife.js'
        config = lambda: json.loads(urlopen(self.base+'/config.js').read().decode().split('=', 1)[1].rstrip(';'))  # noqa: E731
        with patch.object(server, 'ANNOTATOR_SCRIPT', script):
            self.assertFalse(config()['annotations'])
            with self.assertRaises(HTTPError) as caught:
                urlopen(self.base+'/annotate-anything.js')
            self.assertEqual(caught.exception.code, 404)
            self.assertIn('npm ci', json.load(caught.exception)['error'])
            caught.exception.close()
            script.write_text('window.AnnotateAnything={};')
            self.assertTrue(config()['annotations'])
            with urlopen(self.base+'/annotate-anything.js') as response:
                self.assertEqual(response.headers['Content-Type'], 'application/javascript')
                self.assertEqual(response.read(), b'window.AnnotateAnything={};')
            for off in ('DEVELOPMENT', 'DESKTOP'):
                with patch.object(server, off, off == 'DESKTOP'):
                    self.assertFalse(config()['annotations'], off)
                    with self.assertRaises(HTTPError) as caught:
                        urlopen(self.base+'/annotate-anything.js')
                    self.assertEqual(caught.exception.code, 404)
                    caught.exception.close()

    def test_the_checkout_pins_the_annotation_tool_it_serves(self):
        pinned = json.loads((server.PROJECT_DIR / 'package.json').read_text())['devDependencies']['annotate-anything']
        self.assertRegex(pinned, r'^\d+\.\d+\.\d+$')
        self.assertEqual(server.ANNOTATOR_SCRIPT.relative_to(server.PROJECT_DIR).parts[:2], ('node_modules', 'annotate-anything'))

    def test_feedback_roundtrip_and_cross_origin_rejection(self):
        body = json.dumps({'notes': [sample_note()]}).encode()
        headers = {'X-Agent-Desk': 'feedback', 'Content-Type': 'application/json'}
        with urlopen(Request(self.base+'/api/feedback', data=body, headers=headers)) as response:
            self.assertEqual(len(json.load(response)['notes']), 1)
        with urlopen(self.base+'/api/feedback') as response:
            self.assertEqual(json.load(response)['notes'][0]['kind'], 'pin')
        status = json.dumps({'ids': ['pin-1'], 'status': 'resolved'}).encode()
        with urlopen(Request(self.base+'/api/feedback/status', data=status, headers=headers)) as response:
            self.assertEqual(json.load(response)['notes'][0]['status'], 'resolved')
        with self.assertRaises(HTTPError) as caught:
            urlopen(Request(self.base+'/api/feedback/status', data=json.dumps({'ids': ['nope'], 'status': 'open'}).encode(), headers=headers))
        self.assertEqual(caught.exception.code, 404)
        caught.exception.close()
        for path, data in (('/api/feedback', body), ('/api/feedback/status', status)):
            for rejected in ({}, {**headers, 'Origin': 'https://evil.example'}):
                with self.assertRaises(HTTPError) as caught:
                    urlopen(Request(self.base+path, data=data, headers=rejected))
                self.assertEqual(caught.exception.code, 403)
                caught.exception.close()

    def test_skill_ui_registration_and_direct_endpoint(self):
        payload = {'id': 'readme-test', 'title': 'README', 'skill': 'readme-review', 'url': 'http://127.0.0.1:8766'}
        req = Request(self.base+'/api/skill-uis', data=json.dumps(payload).encode(),
                      headers={'Authorization': 'Bearer '+server.TOKEN})
        with urlopen(req) as response:
            self.assertEqual(json.load(response)['endpoint'], '/apps/readme-test')
        with urlopen(self.base+'/api/skill-uis') as response:
            self.assertEqual(len(json.load(response)['uis']), 1)
        with urlopen(self.base+'/apps/readme-test') as response:
            self.assertIn(b'id="agents-page"', response.read())
        with self.assertRaises(HTTPError) as caught:
            urlopen(Request(self.base+'/api/skill-uis', data=json.dumps(payload).encode()))
        self.assertEqual(caught.exception.code, 403)
        caught.exception.close()

    def test_ui_registry_rejects_external_urls_and_path_injection(self):
        for changes in ({'url':'https://example.com'}, {'url':self.base}, {'id':'../bad'},
                        {'url':'http://127.0.0.1:8766@evil.example:80'}, {'url':'javascript:alert(1)'}):
            payload = {'id':'test','title':'test','skill':'test','url':'http://127.0.0.1:8766',**changes}
            with self.assertRaises(ValueError):
                server.register_skill_ui(payload, self.http.server_port)
        self.assertEqual(server.read_skill_uis(), [])

    def test_ui_registry_is_checked_again_when_it_is_read(self):
        rows = [{'id':'kept', 'title':'Kept', 'skill':'test', 'url':'http://127.0.0.1:8766', 'endpoint':'/apps/kept'},
                {'id':'desk', 'title':'Desk', 'skill':'test', 'url':self.base + '/apps/kept', 'endpoint':'/apps/desk'},
                {'id':'script', 'title':'Script', 'skill':'test', 'url':'javascript:alert(1)', 'endpoint':'/apps/script'},
                {'id':'remote', 'title':'Remote', 'skill':'test', 'url':'https://example.com', 'endpoint':'/apps/remote'},
                {'id':'missing', 'title':'Missing', 'skill':'test'}, 'text']
        server.SKILL_UIS_FILE.parent.mkdir(parents=True, exist_ok=True)
        server.SKILL_UIS_FILE.write_text(json.dumps(rows))
        with urlopen(self.base+'/api/skill-uis') as response:
            self.assertEqual([ui['id'] for ui in json.load(response)['uis']], ['kept'])

    def test_ui_registry_keeps_the_owner_when_a_tool_is_relaunched(self):
        payload = {'id':'owned','title':'Owned','skill':'diagram-doc-creator','url':'http://127.0.0.1:8766'}
        server.register_skill_ui({**payload, 'agent_id':'terminal-a'}, self.http.server_port)
        server.register_skill_ui(payload, self.http.server_port)
        self.assertEqual(server.read_skill_uis()[0]['agent_id'], 'terminal-a')
        server.register_skill_ui({**payload, 'agent_id':'terminal-b'}, self.http.server_port)
        self.assertEqual(server.read_skill_uis()[0]['agent_id'], 'terminal-b')


if __name__ == '__main__':
    unittest.main()
