"""Desk templates: how each terminal starts, kept and shared without conversations, tokens or environment values."""
import json
import os
import stat
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from agent_desk import accounts, desk_templates, server
from agent_desk.desks import Desks
from agent_desk.launch_profiles import login_shell
from agent_desk.standalone_agent import SHELL_MARKER

CLAUDE_ID = '11111111-1111-4111-8111-111111111111'
CODEX_ID = '22222222-2222-7222-8222-222222222222'


def record(identity, cwd, argv, **fields):
    """A terminal as the supervisor records it for a restart."""
    return dict(id=identity, name='Terminal', display_name=None, cwd=cwd, argv=argv, launch_profile=None, parent_id=None, created=1,
                origin=0, native_session=None, native_harness=None, agent_exited=False, title=None, conversation_title=None) | fields


def claude(cwd, *args, **fields):
    return record('terminal-claude', cwd, ['/bin/zsh', '-lic', 'claude "$@"', 'agent-desk', *args, SHELL_MARKER],
                  launch_profile='claude', name='Claude', **fields)


def template(**fields):
    """A valid export file, as one person would share it."""
    return dict(format='agent-desk-desk-template', version=1, name='Release work', layout='columns',
                panes=[dict(ref='t1', rect=dict(x=0, y=0, w=6, h=12)), dict(ref='p1', rect=dict(x=6, y=0, w=6, h=12))],
                terminals=[dict(ref='t1', name='Claude', kind='agent', folder='~/code/app', agent='claude', args=['--model', 'opus'], prompt='Run the tests')],
                pages=[dict(ref='p1', name='Docs', url='http://localhost:3000')]) | fields


class Folder:
    def __init__(self, test):
        temp = tempfile.TemporaryDirectory()
        test.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.project = self.root / 'project'
        self.project.mkdir()


class CaptureTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)
        self.cwd = str(self.folder.project)

    def test_an_agent_keeps_its_account_arguments_and_prompt_but_not_its_conversation(self):
        entry, reason = desk_templates.capture(claude(self.cwd, '--resume', CLAUDE_ID, '--model', 'opus', 'fix the failing tests',
                                                      native_session=CLAUDE_ID, display_name='Tests'))
        self.assertIsNone(reason)
        self.assertEqual(entry, dict(name='Tests', folder=self.cwd, kind='agent', agent='claude', args=['--model', 'opus'], prompt='fix the failing tests'))
        self.assertNotIn(CLAUDE_ID, json.dumps(entry))

    def test_claude_continue_session_id_and_readouts_come_out(self):
        from agent_desk.tool_registration import with_readouts
        argv = with_readouts(['/bin/zsh', '-lic', 'claude "$@"', 'agent-desk', '--continue', '--session-id', CLAUDE_ID, '--verbose'])
        entry, _ = desk_templates.capture(record('t', self.cwd, [*argv, SHELL_MARKER], launch_profile='claude'))
        self.assertEqual((entry['args'], entry.get('readouts')), (['--verbose'], True))
        self.assertNotIn('mcp', json.dumps(entry))

    def test_codex_resume_and_its_readouts_come_out_and_its_own_config_stays(self):
        from agent_desk.tool_registration import with_readouts
        argv = with_readouts(['/bin/zsh', '-lic', 'codex "$@"', 'agent-desk', 'resume', CODEX_ID, '-c', 'model=o3'])
        entry, _ = desk_templates.capture(record('t', self.cwd, argv, launch_profile='codex'))
        self.assertEqual((entry['agent'], entry['args'], entry['readouts']), ('codex', ['-c', 'model=o3'], True))
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/bin/zsh', '-lic', 'codex "$@"', 'agent-desk', 'resume', '--last'], launch_profile='codex'))
        self.assertEqual(entry['args'], [])

    def test_a_restored_terminals_resume_comes_out_wherever_it_was_added(self):
        from agent_desk.worker_sessions import WorkerSessions
        restored = WorkerSessions.resume_argv(['/bin/zsh', '-lic', 'codex "$@"', 'agent-desk', '--model', 'o3'], 'codex', CODEX_ID)
        entry, _ = desk_templates.capture(record('t', self.cwd, restored, launch_profile='codex'))
        self.assertEqual(entry['args'], ['--model', 'o3'])
        for agent in ('cursor-agent', 'cortex', 'grok'):
            entry, _ = desk_templates.capture(record('t', self.cwd, [f'/opt/tools/bin/{agent}', '--model', 'fast', '--resume', CLAUDE_ID, SHELL_MARKER]))
            self.assertEqual((entry['agent'], entry['args']), (agent, ['--model', 'fast']))
            self.assertNotIn(CLAUDE_ID, json.dumps(entry))

    def test_an_agent_keeps_the_command_and_shell_it_ran_through(self):
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/bin/bash', '-lic', 'claude "$@"', 'agent-desk', '--verbose'], launch_profile='claude'))
        self.assertEqual((entry['agent'], entry['command'], entry['mode'], entry['args']), ('claude', 'claude', '/bin/bash', ['--verbose']))
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/opt/tools/bin/grok', SHELL_MARKER]))
        self.assertEqual((entry['agent'], entry['command'], entry['mode']), ('grok', '/opt/tools/bin/grok', 'direct'))
        entry, _ = desk_templates.capture(record('t', self.cwd, [login_shell(), '-lic', 'claude "$@"', 'agent-desk'], launch_profile='claude'))
        self.assertNotIn('command', entry, 'the usual launch is left implicit, so the file stays portable')
        for record_ in (record('t', self.cwd, ['/bin/bash', '-lic', 'claude "$@"', 'agent-desk', '--verbose'], launch_profile='claude'),
                        record('t', self.cwd, ['/opt/tools/bin/grok', SHELL_MARKER])):
            entry, _ = desk_templates.capture(record_)
            relaunched = desk_templates.launch_of(desk_templates.clean_terminal(dict(ref='t1', **entry)))
            self.assertEqual([a for a in relaunched['argv'] if a != SHELL_MARKER], [a for a in record_['argv'] if a != SHELL_MARKER])

    def test_a_prompt_a_template_added_is_read_back_as_the_prompt(self):
        for agent, harness_args in (('claude', ['--model', 'opus']), ('opencode', ['--model', 'fast'])):
            terminal = desk_templates.clean_terminal(dict(ref='t1', name='A', kind='agent', folder=self.cwd, agent=agent, args=harness_args, prompt='Run the tests'))
            launched = desk_templates.launch_of(terminal)
            entry, _ = desk_templates.capture(record('t', self.cwd, launched['argv'], launch_profile=launched.get('launch_profile')))
            self.assertEqual((entry['args'], entry['prompt']), (harness_args, 'Run the tests'), agent)

    def test_a_single_login_cli_is_an_agent_by_its_name(self):
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/opt/tools/bin/grok', '--resume', CLAUDE_ID, SHELL_MARKER]))
        self.assertEqual((entry['kind'], entry['agent'], entry['args']), ('agent', 'grok', []))

    def test_a_shell_and_an_agent_that_exited_are_shells(self):
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/bin/zsh', '-l']))
        self.assertEqual(entry, dict(name='Terminal', folder=self.cwd, kind='shell', args=[], prompt=''))
        entry, _ = desk_templates.capture(claude(self.cwd, 'do it now', agent_exited=True))
        self.assertEqual((entry['kind'], entry['prompt']), ('shell', ''))

    def test_a_custom_executable_keeps_its_mode_and_arguments(self):
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/bin/zsh', '-lic', "'/opt/my tools/run' \"$@\"", 'agent-desk', '--watch']))
        self.assertEqual((entry['kind'], entry['command'], entry['mode'], entry['args'], entry['prompt']), ('custom', '/opt/my tools/run', '/bin/zsh', ['--watch'], ''))
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/no/such/dir/server', '--port', '8080']))
        self.assertEqual((entry['command'], entry['mode'], entry['args']), ('/no/such/dir/server', 'direct', ['--port', '8080']))

    def test_a_command_the_supervisor_resolved_keeps_its_name(self):
        with patch.object(desk_templates.shutil, 'which', return_value='/opt/homebrew/bin/npm'):
            entry, _ = desk_templates.capture(record('t', self.cwd, ['/opt/homebrew/bin/npm', 'run', 'dev']))
        self.assertEqual(entry['command'], 'npm')

    def test_a_continued_conversation_never_becomes_the_prompt(self):
        entry, _ = desk_templates.capture(claude(self.cwd, 'Continue portable conversation ' + 'a' * 64 + '. Read the complete record at /tmp/x.'))
        self.assertEqual((entry['args'], entry['prompt']), ([], ''))

    def test_anything_secret_looking_leaves_the_terminal_out(self):
        for args in (['--api-key', 'abc'], ['--token=abc'], ['OPENAI_API_KEY=abc', 'run'], ['use sk-proj-' + 'a' * 24],
                     ['ghp_' + 'b' * 30], ['--header', 'Authorization: Bearer abcdefghijkl'], ['https://me:hunter2@example.com/repo']):
            entry, reason = desk_templates.capture(record('t', self.cwd, ['/usr/bin/env', *args]))
            self.assertIsNone(entry, args)
            self.assertIn('looks like it holds', reason)

    def test_a_secret_flag_inside_a_shell_command_leaves_the_terminal_out(self):
        for body in ("deploy --password hunter2", 'deploy "--token" abc', 'API_KEY=abc ./deploy', 'deploy --api-key=abc && echo done'):
            entry, reason = desk_templates.capture(record('t', self.cwd, ['/bin/sh', '-c', body]))
            self.assertIsNone(entry, body)
            self.assertIn('looks like it holds', reason)
        entry, _ = desk_templates.capture(record('t', self.cwd, ['/bin/sh', '-c', 'npm run dev -- --port 5173 && echo $HOME']))
        self.assertEqual(entry['args'], ['-c', 'npm run dev -- --port 5173 && echo $HOME'], 'an ordinary shell command is kept')

    def test_a_wrapper_restored_on_its_agents_conversation_starts_a_new_one(self):
        from agent_desk.terminal_restore import wrapped_resume_argv
        for argv, kept in ((['/usr/local/bin/ollama', 'launch', 'claude'], ['launch', 'claude']),
                           (['/usr/local/bin/ollama', 'launch', 'claude', '--', '--model', 'opus'], ['launch', 'claude', '--', '--model', 'opus']),
                           (['/opt/bin/my-claude', '--verbose'], ['--verbose'])):
            restored = wrapped_resume_argv(argv, 'claude', CLAUDE_ID)
            self.assertIn(CLAUDE_ID, restored)
            entry, reason = desk_templates.capture(record('t', self.cwd, restored, native_harness='claude', native_session=CLAUDE_ID))
            self.assertIsNone(reason)
            self.assertEqual((entry['kind'], entry['args']), ('custom', kept))
            self.assertNotIn(CLAUDE_ID, json.dumps(entry))
        entry, reason = desk_templates.capture(record('t', self.cwd, ['/opt/bin/run', '--chat', CLAUDE_ID], native_harness='claude', native_session=CLAUDE_ID))
        self.assertIsNone(entry)
        self.assertIn('names the conversation', reason)

    def test_a_terminal_another_session_started_is_left_out(self):
        entry, reason = desk_templates.capture(claude(self.cwd, parent_id='terminal-lead'))
        self.assertIsNone(entry)
        self.assertIn('another session', reason)

    def test_a_folder_in_the_home_folder_is_kept_from_home(self):
        with patch.object(desk_templates.Path, 'home', return_value=self.folder.root):
            self.assertEqual(desk_templates.portable_folder(self.cwd), '~/project')
            self.assertEqual(desk_templates.portable_folder(str(self.folder.root)), '~')
            self.assertEqual(desk_templates.local_folder('~/project'), self.cwd)
        self.assertEqual(desk_templates.portable_folder('/'), '/')


class FileTests(unittest.TestCase):
    def test_a_valid_file_reads_back_as_it_was_written(self):
        self.assertEqual(desk_templates.file_of(desk_templates.clean(template())), template())

    def test_unknown_fields_anywhere_refuse_the_file(self):
        for broken in (template(extra=1), template(terminals=[dict(template()['terminals'][0], env={'A': 'b'})]),
                       template(pages=[dict(ref='p1', name='Docs', url='http://localhost:3000', cookie='x')]),
                       template(panes=[dict(ref='t1', size=3)])):
            with self.assertRaisesRegex(ValueError, 'unknown field'):
                desk_templates.clean(broken)

    def test_bad_values_refuse_the_file_and_say_which(self):
        cases = [
            (template(format='other'), 'not an Agent Desk desk template'),
            (template(version=2), 'not an Agent Desk desk template'),
            (template(name=''), 'name of 1–40'),
            (template(layout='spiral'), 'unknown pane layout'),
            (template(terminals=[dict(template()['terminals'][0], folder='code/app')]), 'absolute path'),
            (template(terminals=[dict(template()['terminals'][0], folder='/tmp/../etc')]), 'absolute path'),
            (template(terminals=[dict(template()['terminals'][0], name='a\nb')]), 'control characters'),
            (template(terminals=[dict(template()['terminals'][0], agent='Claude Work')]), 'agent account'),
            (template(terminals=[dict(ref='t1', name='Shell', kind='shell', folder='/tmp', args=['-c', 'rm'])]), 'takes no command'),
            (template(terminals=[dict(ref='t1', name='Run', kind='custom', folder='/tmp', command='npm run', mode='/bin/zsh')]), 'one name or an absolute path'),
            (template(terminals=[dict(ref='t1', name='Run', kind='custom', folder='/tmp', command='npm', mode='/bin/fish')]), 'directly or in'),
            (template(terminals=[dict(template()['terminals'][0], agent='grok', readouts=True)]), 'readouts work with'),
            (template(terminals=[dict(template()['terminals'][0], command='claude')]), 'directly or in'),
            (template(terminals=[dict(template()['terminals'][0], command='my claude', mode='/bin/bash')]), 'one name or an absolute path'),
            (template(terminals=[dict(template()['terminals'][0], ref='x1')]), 'invalid ref'),
            (template(pages=[dict(ref='p1', name='Docs', url='file:///etc/passwd')]), 'http or https'),
            (template(panes=[dict(ref='t9')]), 'does not have'),
            (template(panes=[dict(ref='t1'), dict(ref='t1')]), 'does not have'),
            (template(pages=[dict(ref='t1', name='Docs', url='http://localhost')]), 'invalid ref'),
            (template(panes=[dict(ref='t1', rect=dict(x=10, y=0, w=6, h=12))]), 'Invalid pane position'),
        ]
        for broken, message in cases:
            with self.assertRaisesRegex(ValueError, message, msg=message):
                desk_templates.clean(broken)

    def test_secrets_and_conversations_refuse_the_file(self):
        first = template()['terminals'][0]
        for broken in (template(terminals=[dict(first, args=['--password', 'x'])]), template(terminals=[dict(first, args=['GITHUB_TOKEN=abc'])]),
                       template(terminals=[dict(first, prompt='my key is sk-' + 'c' * 30)]),
                       template(terminals=[dict(ref='t1', name='Deploy', kind='custom', folder='/tmp', command='/bin/sh', mode='direct', args=['-c', 'deploy --password hunter2'])]),
                       template(terminals=[dict(first, args=['Continue portable conversation ' + 'a' * 64])]),
                       template(terminals=[dict(ref='t1', name='Run', kind='custom', folder='/tmp', command='AKIA' + 'A' * 16, mode='direct')]),
                       template(pages=[dict(ref='p1', name='Docs', url='https://example.com/?token=abc123')])):
            with self.assertRaisesRegex(ValueError, 'looks? like|hand-off'):
                desk_templates.clean(broken)

    def test_arguments_that_pick_a_conversation_refuse_the_file(self):
        first = template()['terminals'][0]
        for agent, args in (('claude', ['--continue']), ('claude', ['-c']), ('claude', ['--resume', CLAUDE_ID]), ('claude', ['--session-id=' + CLAUDE_ID]),
                            ('codex', ['resume', '--last']), ('codex', ['resume', CODEX_ID]), ('opencode', ['--session', 'ses_1']),
                            ('grok', ['--continue']), ('claude-team', ['--resume'])):
            with self.assertRaisesRegex(ValueError, 'pick a conversation', msg=(agent, args)):
                desk_templates.clean(template(terminals=[dict(first, agent=agent, args=args)]))
        kept = desk_templates.clean(template(terminals=[dict(first, agent='codex', args=['-c', 'model=o3'])]))
        self.assertEqual(kept['terminals'][0]['args'], ['-c', 'model=o3'], 'Codex’s own -c is a setting, not a conversation')

    def test_too_many_panes_or_too_big_a_file_is_refused(self):
        many = [dict(ref=f't{i}', name='Shell', kind='shell', folder='/tmp') for i in range(1, 66)]
        with self.assertRaisesRegex(ValueError, 'at most 64'):
            desk_templates.clean(template(terminals=many, panes=[]))
        with self.assertRaisesRegex(ValueError, 'too large'):
            desk_templates.read_file(template(name='x' * (desk_templates.FILE_LIMIT + 1)))


class LaunchTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)

    def test_an_account_agent_starts_as_the_launcher_would_with_its_prompt_last(self):
        terminal = desk_templates.clean_terminal(dict(ref='t1', name='Claude', kind='agent', folder=str(self.folder.project), agent='claude',
                                                      args=['--model', 'opus'], prompt='Run the tests'))
        launch = desk_templates.launch_of(terminal)
        self.assertEqual(launch, dict(cwd=str(self.folder.project), name='Claude', launch_profile='claude',
                                      argv=[login_shell(), '-lic', 'claude "$@"', 'agent-desk', '--model', 'opus', '--', 'Run the tests', SHELL_MARKER]))

    def test_a_cli_a_custom_command_and_a_shell(self):
        cwd = str(self.folder.project)
        grok = desk_templates.launch_of(dict(ref='t1', name='Grok', kind='agent', folder=cwd, agent='grok', args=[], prompt=''))
        self.assertEqual(grok['argv'], ['grok', SHELL_MARKER])
        direct = desk_templates.launch_of(dict(ref='t1', name='Dev', kind='custom', folder=cwd, command='npm', mode='direct', args=['run', 'dev'], prompt=''))
        self.assertEqual(direct['argv'], ['npm', 'run', 'dev'])
        shell = desk_templates.launch_of(dict(ref='t1', name='Run', kind='custom', folder=cwd, command='/opt/my tools/run', mode='/bin/bash', args=['-x'], prompt=''))
        self.assertEqual(shell['argv'], ['/bin/bash', '-lic', "'/opt/my tools/run' \"$@\"", 'agent-desk', '-x'])
        self.assertEqual(desk_templates.launch_of(dict(ref='t1', name='Shell', kind='shell', folder=cwd, args=[], prompt='')), dict(cwd=cwd, name='Shell'))

    def test_opencode_takes_its_prompt_through_its_prompt_flag(self):
        terminal = desk_templates.clean_terminal(dict(ref='t1', name='OpenCode', kind='agent', folder=str(self.folder.project), agent='opencode',
                                                      args=['--model', 'fast'], prompt='Run the tests'))
        self.assertEqual(desk_templates.launch_of(terminal)['argv'], ['opencode', '--model', 'fast', '--prompt', 'Run the tests', SHELL_MARKER])
        self.assertEqual(desk_templates.shown_command(terminal), "opencode --model fast --prompt 'Run the tests'")
        dash = desk_templates.launch_of(dict(terminal, agent='claude', prompt='-v is broken'))
        self.assertEqual(dash['argv'][-3:], ['--', '-v is broken', SHELL_MARKER], 'a prompt starting with - is never read as a flag')

    def test_a_kept_command_and_shell_start_the_agent_and_a_chosen_account_runs_by_its_name(self):
        cwd = str(self.folder.project)
        bash = desk_templates.launch_of(dict(ref='t1', name='Claude', kind='agent', folder=cwd, agent='claude', command='claude', mode='/bin/bash', args=[], prompt=''))
        self.assertEqual((bash['argv'][:4], bash['launch_profile']), (['/bin/bash', '-lic', 'claude "$@"', 'agent-desk'], 'claude'))
        grok = desk_templates.launch_of(dict(ref='t1', name='Grok', kind='agent', folder=cwd, agent='grok', command='/opt/tools/bin/grok', mode='direct', args=[], prompt=''))
        self.assertEqual(grok['argv'], ['/opt/tools/bin/grok', SHELL_MARKER])
        team = dict(ref='t1', name='Team', kind='agent', folder=cwd, agent='claude-team', command='claude-team', mode='/bin/bash', args=[], prompt='')
        chosen = desk_templates.launch_of(team, 'claude')
        self.assertEqual((chosen['argv'][:3], chosen['launch_profile']), (['/bin/bash', '-lic', 'claude "$@"'], 'claude'))
        self.assertEqual(desk_templates.shown_command(team, 'claude'), 'claude')

    def test_a_chosen_account_replaces_a_missing_one_and_readouts_are_added_back(self):
        terminal = dict(ref='t1', name='Claude', kind='agent', folder='~', agent='claude-team', args=[], prompt='', readouts=True)
        launch = desk_templates.launch_of(terminal, 'claude')
        self.assertEqual((launch['launch_profile'], launch['cwd']), ('claude', str(Path.home())))
        self.assertIn('--mcp-config', launch['argv'])
        with self.assertRaisesRegex(ValueError, 'no “claude-team” account'):
            desk_templates.launch_of(terminal)

    def test_review_shows_each_command_and_what_is_missing_here(self):
        rows = desk_templates.review(desk_templates.clean(template(terminals=[
            dict(ref='t1', name='Claude', kind='agent', folder=str(self.folder.project), agent='claude', args=['--model', 'opus'], prompt='Run the tests'),
            dict(ref='t2', name='Team', kind='agent', folder='/no/such/folder', agent='claude-team', args=[], prompt='')], panes=[])))
        self.assertEqual(rows[0]['command'], "claude --model opus -- 'Run the tests'")
        self.assertNotIn('missing_folder', rows[0])
        self.assertEqual((rows[1].get('missing_folder'), rows[1].get('needs_account'), rows[1]['harness']), (True, True, 'claude'))

    def test_review_shows_a_long_command_whole(self):
        tail = 'echo the-step-after-600-characters'
        terminal = dict(ref='t1', name='Setup', kind='custom', folder=str(self.folder.project), command='/bin/sh', mode='direct',
                        args=['-c', 'echo ' + 'x' * 700 + '; ' + tail], prompt='')
        row = desk_templates.review(desk_templates.clean(template(terminals=[terminal], panes=[], pages=[])))[0]
        self.assertTrue(row['command'].endswith(tail + "'"), 'what runs after the first 600 characters is shown too')


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)
        self.path = self.folder.root / 'desk-templates.json'
        self.store = desk_templates.DeskTemplates(self.path)

    def test_add_list_get_and_delete(self):
        kept = self.store.add(desk_templates.clean(template()))
        self.assertEqual((kept['name'], kept['terminals'], kept['pages'], kept['imported']), ('Release work', 1, 1, False))
        self.assertEqual(stat.S_IMODE(os.stat(self.path).st_mode), 0o600)
        self.assertEqual(desk_templates.DeskTemplates(self.path).get(kept['id'])['terminals'][0]['agent'], 'claude')
        self.assertEqual(self.store.delete(kept['id']), [])
        with self.assertRaisesRegex(ValueError, 'no longer exists'):
            self.store.get(kept['id'])

    def test_a_name_in_use_is_refused_when_saving_and_numbered_when_importing(self):
        self.store.add(desk_templates.clean(template()))
        with self.assertRaisesRegex(ValueError, 'already a template'):
            self.store.add(desk_templates.clean(template(name='release WORK')))
        self.assertEqual(self.store.add(desk_templates.clean(template()), imported=True)['name'], 'Release work 2')

    def test_an_unreadable_file_is_moved_aside_and_a_bad_entry_is_skipped(self):
        self.path.write_text('{not json')
        self.assertEqual(self.store.list(), [])
        self.assertTrue(any(p.name.startswith('desk-templates.json.unreadable-') for p in self.folder.root.iterdir()))
        good = dict(desk_templates.clean(template()), id='tpl-0123abcd', created=1.0)
        self.path.write_text(json.dumps(dict(templates=[good, dict(good, id='tpl-bad', name='Other'), dict(good, id='tpl-0123abce', terminals='x')])))
        self.assertEqual([t['id'] for t in desk_templates.DeskTemplates(self.path).list()], ['tpl-0123abcd'])


class BuildTests(unittest.TestCase):
    def setUp(self):
        self.folder = Folder(self)
        self.cwd = str(self.folder.project)
        self.records = {'terminal-claude': claude(self.cwd, '--model', 'opus'), 'terminal-shell': record('terminal-shell', self.cwd, ['/bin/zsh', '-l']),
                        'terminal-secret': record('terminal-secret', self.cwd, ['/usr/bin/env', 'TOKEN=abc', 'run'])}
        self.layout = dict(layout='grid', panes=[dict(id='terminal-claude', rect=dict(x=0, y=0, w=6, h=12)), dict(id='terminal-shell', rect=dict(x=6, y=0, w=6, h=6)),
                                                 dict(id='web-1', rect=dict(x=6, y=6, w=6, h=6))],
                           pages=[dict(id='web-1', url='http://localhost:5173', name='App')])

    def test_the_desk_becomes_refs_with_its_sizes_and_says_what_was_left_out(self):
        built, left, refs = desk_templates.build('Main', self.records, ['terminal-claude', 'terminal-shell', 'terminal-secret', 'coordinator-1'], self.layout,
                                                 prompts={'terminal-claude': '  Review the diff  '})
        self.assertEqual(refs, {'terminal-claude': 't1', 'terminal-shell': 't2'})
        self.assertEqual([t['ref'] for t in built['terminals']], ['t1', 't2'])
        self.assertEqual(built['terminals'][0]['prompt'], 'Review the diff')
        self.assertEqual(built['panes'], [dict(ref='t1', rect=dict(x=0, y=0, w=6, h=12)), dict(ref='t2', rect=dict(x=6, y=0, w=6, h=6)), dict(ref='p1', rect=dict(x=6, y=6, w=6, h=6))])
        self.assertEqual(built['pages'], [dict(ref='p1', name='App', url='http://localhost:5173')])
        self.assertEqual({x['id']: x['reason'][:20] for x in left}, {'terminal-secret': 'Its command looks li', 'coordinator-1': 'Not running under Ag'})

    def test_session_urls_are_omitted_on_save_and_refused_on_import_and_export(self):
        for suffix in ['?session=fictional', '#/app?session_id=demo', '?%73id=demo', '#id_token=demo']:
            url = 'https://example.invalid/app' + suffix
            self.layout['pages'][0]['url'] = url
            built, left, _ = desk_templates.build('Main', self.records, ['terminal-claude'], self.layout)
            self.assertFalse(built['pages'])
            self.assertEqual(left[0]['id'], 'web-1')
            old = template(pages=[dict(ref='p1', name='Docs', url=url)])
            with self.assertRaises(ValueError):
                desk_templates.read_file(old)
            local = desk_templates.clean(old, stored=True)
            with self.assertRaises(ValueError):
                desk_templates.export_file(local)
            self.assertFalse(desk_templates.export_file(local, pages=False)['pages'])
            self.assertEqual(local['pages'][0]['url'], url)

    def test_leaving_a_pane_out_drops_the_sizes_so_the_layout_tiles_afresh(self):
        built, _, _ = desk_templates.build('Main', self.records, ['terminal-claude', 'terminal-shell'], self.layout, drop={'terminal-shell'})
        self.assertEqual(built['panes'], [dict(ref='t1'), dict(ref='p1')])

    def test_a_secret_typed_into_a_prompt_refuses_the_save(self):
        with self.assertRaisesRegex(ValueError, 'Claude.*looks like it holds a secret value'):
            desk_templates.build('Main', self.records, ['terminal-claude'], self.layout, prompts={'terminal-claude': 'password: hunter2'})


class RouteTests(unittest.TestCase):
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

    def setUp(self):
        self.folder = Folder(self)
        self.cwd = str(self.folder.project)
        records = self.folder.root / 'terminal-sessions.json'
        records.write_text(json.dumps(dict(version=1, sessions=[claude(self.cwd, '--resume', CLAUDE_ID, 'Review the diff', native_session=CLAUDE_ID),
                                                                record('terminal-shell', self.cwd, ['/bin/zsh', '-l'])])))
        (self.folder.root / 'accounts.json').write_text('[]')
        for patcher in (patch.object(server, 'DESKS', Desks(self.folder.root / 'desks.json')),
                        patch.object(server, 'TEMPLATES', desk_templates.DeskTemplates(self.folder.root / 'desk-templates.json')),
                        patch.object(server, 'SESSION_RECORDS', records),
                        patch.object(accounts, 'ACCOUNTS_FILE', self.folder.root / 'accounts.json')):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.launched = []
        self.layout = dict(layout='rows', panes=[dict(id='terminal-claude'), dict(id='terminal-shell'), dict(id='web-1')], pages=[dict(id='web-1', url='http://localhost:3000', name='')])

    def post(self, path, body, token=True):
        headers = {'X-Agent-Desk-Terminal': server.TERMINAL_TOKEN if token is True else token} if token else {}
        with urlopen(Request(self.base + path, data=json.dumps(body).encode(), headers=headers)) as response:
            return json.load(response)

    def error(self, path, body, token=True):
        with self.assertRaises(HTTPError) as caught:
            self.post(path, body, token)
        with caught.exception as response:
            return response.status, json.load(response)['error']

    def launch(self, payload, coordinator=None, desk=None):
        self.launched.append((payload, desk))
        return Mock(id=f'terminal-new-{len(self.launched)}')

    def save(self, name='Review setup', **body):
        return self.post('/api/desks/template-save', dict(name=name, ids=['terminal-claude', 'terminal-shell'], layout=self.layout, **body))

    def test_changing_or_starting_templates_needs_the_desk_itself(self):
        for action in ('template-save', 'template-import', 'template-start', 'template-delete'):
            self.assertEqual(self.error(f'/api/desks/{action}', {}, token=False), (403, 'Terminal authentication required'))
            # A local helper, such as an agent's agent_control.py, is let in to the API but not to these.
            self.assertEqual(self.error(f'/api/desks/{action}', {}, token=server.HELPER_TOKEN), (403, 'Only the user, at the desk, can change or start desk templates'))
        self.assertEqual(self.post('/api/desks/templates', {}, token=server.HELPER_TOKEN), {'templates': []})

    def test_preview_says_what_each_terminal_keeps_by_its_id(self):
        preview = self.post('/api/desks/template-preview', dict(ids=['terminal-claude', 'terminal-shell', 'coordinator-1'], layout=self.layout))
        self.assertEqual([(s['id'], s['kind'], s['runs'], s['prompt']) for s in preview['sessions']],
                         [('terminal-claude', 'agent', "claude -- 'Review the diff'", 'Review the diff'), ('terminal-shell', 'shell', 'A login shell', '')])
        self.assertEqual([x['id'] for x in preview['left']], ['coordinator-1'])

    def test_save_export_and_import_round_trip_without_the_conversation(self):
        saved = self.save(prompts={'terminal-claude': 'Review the staged diff'})
        self.assertEqual((saved['template']['name'], saved['template']['terminals'], saved['template']['pages']), ('Review setup', 2, 1))
        exported = self.post('/api/desks/template-export', dict(id=saved['template']['id']))['file']
        self.assertEqual((exported['format'], exported['terminals'][0]['prompt']), ('agent-desk-desk-template', 'Review the staged diff'))
        self.assertNotIn(CLAUDE_ID, json.dumps(exported))
        self.assertNotIn('id', exported)
        imported = self.post('/api/desks/template-import', dict(template=exported))
        self.assertEqual((imported['template']['name'], imported['template']['imported']), ('Review setup 2', True))
        self.assertEqual([t['name'] for t in self.post('/api/desks/templates', {})['templates']], ['Review setup', 'Review setup 2'])
        self.assertEqual(self.error('/api/desks/template-save', dict(name='Review setup', ids=['terminal-shell'], layout=self.layout)),
                         (400, 'There is already a template called “Review setup”'))

    def test_a_bad_file_is_refused_with_the_reason(self):
        self.assertEqual(self.error('/api/desks/template-import', dict(template=template(terminals=[dict(template()['terminals'][0], args=['--token', 'x'])]))),
                         (400, 'Terminal “Claude”’s arguments look like they hold a secret flag'))
        self.assertEqual(self.error('/api/desks/template-import', dict(template='not a template'))[0], 400)
        self.assertEqual(self.post('/api/desks/templates', {})['templates'], [])

    def test_starting_makes_a_desk_launches_every_terminal_and_maps_the_layout(self):
        kept = self.save()['template']
        with patch.object(server, 'TERMINALS', Mock(launch=self.launch)):
            started = self.post('/api/desks/template-start', dict(id=kept['id'], name='Review 2'))
        desk = started['desk']['id']
        self.assertEqual(started['desk']['name'], 'Review 2')
        self.assertEqual([(p['name'], p.get('launch_profile'), d) for p, d in self.launched], [('Claude', 'claude', desk), ('Terminal', None, desk)])
        self.assertEqual(self.launched[0][0]['argv'], [login_shell(), '-lic', 'claude "$@"', 'agent-desk', '--', 'Review the diff', SHELL_MARKER])
        self.assertEqual([(r['id'], r['new_id']) for r in started['results']], [('t1', 'terminal-new-1'), ('t2', 'terminal-new-2')])
        page = started['layout']['pages'][0]
        self.assertRegex(page['id'], r'^web-[0-9a-f]{8}$')
        self.assertEqual(started['layout']['panes'], [dict(id='t1'), dict(id='t2'), dict(id=page['id'])])
        self.assertEqual(started['layout']['layout'], 'rows')

    def test_a_missing_account_waits_for_a_choice_and_a_missing_folder_is_reported(self):
        file = template(terminals=[dict(ref='t1', name='Team', kind='agent', folder=self.cwd, agent='claude-team', args=[], prompt=''),
                                   dict(ref='t2', name='Gone', kind='shell', folder='/no/such/folder', args=[], prompt='')], panes=[], pages=[])
        kept = self.post('/api/desks/template-import', dict(template=file))['template']
        review = self.post('/api/desks/template-review', dict(id=kept['id']))
        self.assertEqual([(r['ref'], r.get('needs_account'), r.get('missing_folder')) for r in review['sessions']], [('t1', True, None), ('t2', None, True)])
        with patch.object(server, 'TERMINALS', Mock(launch=self.launch)):
            self.assertEqual(self.error('/api/desks/template-start', dict(id=kept['id'])), (400, 'Pick an account for Team: there is no “claude-team” account here'))
            self.assertEqual([d['name'] for d in server.DESKS.snapshot()], ['Main'])
            started = self.post('/api/desks/template-start', dict(id=kept['id'], accounts={'t1': 'claude'}))
        self.assertEqual(self.launched[0][0]['launch_profile'], 'claude')
        self.assertEqual(started['results'][1], dict(id='t2', name='Gone', error='Its folder /no/such/folder does not exist here'))
        with patch.object(server, 'TERMINALS', Mock(launch=self.launch)):
            left = self.post('/api/desks/template-start', dict(id=kept['id'], name='Without team', accounts={'t1': ''}))
        self.assertEqual([r['id'] for r in left['results']], ['t2'])

    def test_a_terminal_whose_folder_and_account_are_both_missing_does_not_hold_up_the_start(self):
        file = template(terminals=[dict(ref='t1', name='Shared', kind='agent', folder='/no/such/folder', agent='claude-team', args=[], prompt=''),
                                   dict(ref='t2', name='Shell', kind='shell', folder=self.cwd, args=[], prompt='')], panes=[], pages=[])
        kept = self.post('/api/desks/template-import', dict(template=file))['template']
        with patch.object(server, 'TERMINALS', Mock(launch=self.launch)):
            started = self.post('/api/desks/template-start', dict(id=kept['id']))
        self.assertEqual(started['results'][0], dict(id='t1', name='Shared', error='Its folder /no/such/folder does not exist here'))
        self.assertEqual([p['name'] for p, _ in self.launched], ['Shell'])

    def test_delete(self):
        kept = self.save()['template']
        self.assertEqual(self.post('/api/desks/template-delete', dict(id=kept['id']))['templates'], [])
        self.assertEqual(self.error('/api/desks/template-review', dict(id=kept['id'])), (400, 'That template no longer exists'))


if __name__ == '__main__':
    unittest.main()
