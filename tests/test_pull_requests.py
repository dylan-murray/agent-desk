import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import base64
import sqlite3
from contextlib import closing

from agent_desk import pull_requests
from agent_desk.pull_requests import MIGRATIONS, PullRequests, checks_of, links_in

FAKE_GH = Path(__file__).with_name('fixtures') / 'fake_gh.py'
PR_URL = 'https://github.com/example-org/example-repo/pull/42'
JOB_URL = 'https://github.com/example-org/example-repo/actions/runs/7/job/11'


def pull_request(checks=(), reviews=(), **fields):
    return dict(dict(number=42, title='Fixture change', url=PR_URL, state='OPEN', isDraft=False, reviewDecision='',
                     statusCheckRollup=list(checks), latestReviews=list(reviews)), **fields)


def run(name, status, conclusion='', url=JOB_URL):
    return {'__typename': 'CheckRun', 'name': name, 'status': status, 'conclusion': conclusion, 'detailsUrl': url}


class ChecksTests(unittest.TestCase):
    def test_check_runs_and_status_contexts_summarise_to_one_state(self):
        self.assertEqual(checks_of([])[0], None)
        self.assertEqual(checks_of([run('lint', 'COMPLETED', 'SUCCESS'), run('docs', 'COMPLETED', 'SKIPPED')])[0], 'passing')
        self.assertEqual(checks_of([run('lint', 'COMPLETED', 'SUCCESS'), run('unit', 'IN_PROGRESS')])[0], 'pending')
        self.assertEqual(checks_of([{'context': 'deploy', 'state': 'PENDING'}])[0], 'pending')
        state, failed, total = checks_of([run('unit', 'IN_PROGRESS'), {'context': 'deploy', 'state': 'ERROR', 'targetUrl': 'https://ci.example.test/1'}])
        self.assertEqual((state, total), ('failing', 2))
        self.assertEqual(failed, [{'name': 'deploy', 'url': 'https://ci.example.test/1'}])

    def test_a_run_superseded_on_the_same_commit_does_not_count(self):
        def attempt(conclusion, started, status='COMPLETED', workflow='PR Checks'):
            return dict(run('PR Checks', status, conclusion), workflowName=workflow, startedAt=started)
        cancelled, passed = attempt('CANCELLED', '2026-01-02T18:00:25Z'), attempt('SUCCESS', '2026-01-02T18:01:00Z')
        self.assertEqual(checks_of([cancelled, passed, run('lint', 'COMPLETED', 'SUCCESS')])[0::2], ('passing', 2))
        self.assertEqual(checks_of([passed, cancelled])[0], 'passing')
        # A newer run that is still queued, or failed, decides the check.
        self.assertEqual(checks_of([passed, attempt('', '0001-01-01T00:00:00Z', 'QUEUED')])[0], 'pending')
        self.assertEqual(checks_of([passed, attempt('FAILURE', '2026-01-02T18:02:00Z')])[0], 'failing')
        # The same job name in two workflows is two checks, and a lone cancelled run still fails.
        self.assertEqual(checks_of([passed, attempt('CANCELLED', '2026-01-02T18:02:00Z', workflow='Deploy')])[0], 'failing')


class GhFixture(unittest.TestCase):
    """Fixture Git repositories and a stub gh on PATH that answers from JSON files."""
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(subprocess.run, ['rm', '-rf', str(self.folder)])
        self.fake = self.folder / 'fake-gh'
        self.fake.mkdir()
        bin_dir = self.folder / 'bin'
        bin_dir.mkdir()
        gh = bin_dir / 'gh'
        gh.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{FAKE_GH}" "$@"\n')
        gh.chmod(0o755)
        # Only the stub and the system tools: a real gh elsewhere on PATH is never found.
        self.env = {'PATH': f'{bin_dir}{os.pathsep}/usr/bin{os.pathsep}/bin', 'AGENT_DESK_FAKE_GH': str(self.fake)}
        patcher = mock.patch.dict(os.environ, self.env)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.repo = self.repository('example-repo', 'https://github.com/example-org/example-repo.git')
        self.now = 1000.0
        self.db = self.folder / 'data' / 'pull-requests.sqlite3'
        self.prs = PullRequests(self.db, interval=60, now=self.now)

    def repository(self, name, remote):
        repo = self.folder / name
        repo.mkdir()
        for argv in (['init', '-q', '-b', 'feature/fixture'], ['remote', 'add', 'origin', remote]):
            subprocess.run(['git', '-C', str(repo), *argv], check=True, capture_output=True)
        return str(repo)

    def answer(self, data=None, code=0, stderr='', name='pr.json'):
        (self.fake / name).write_text(json.dumps({'code': code, 'stdout': data if data is not None else '', 'stderr': stderr}))

    def poll(self, repo=None, advance=60):
        self.now += advance
        self.prs.poll([{'id': 'term-1', 'exit_code': None, 'repo': repo or self.repo}], self.now)

    def rows(self, sql, *args):
        with closing(sqlite3.connect(self.db)) as db:
            return db.execute(sql, args).fetchall()

    def calls(self):
        log = self.fake / 'calls.log'
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []


class PullRequestPollTests(GhFixture):
    def test_a_branch_pull_request_is_summarised_for_its_folder(self):
        self.answer(pull_request([run('lint', 'COMPLETED', 'SUCCESS')], isDraft=True, reviewDecision='APPROVED'))
        self.poll()
        status = self.prs.status(self.repo)
        self.assertEqual({k: status[k] for k in ('number', 'state', 'review', 'checks', 'total', 'branch')},
                         {'number': 42, 'state': 'draft', 'review': 'approved', 'checks': 'passing', 'total': 1, 'branch': 'feature/fixture'})
        self.assertEqual(self.calls()[0][1:4], ['pr', 'view', '--json'])

    def test_an_open_pull_request_counts_its_unresolved_review_comments(self):
        threads = [{'isResolved': False}, {'isResolved': True}, {'isResolved': False}]
        self.answer({'data': {'repository': {'pullRequest': {'reviewThreads': {'nodes': threads}}}}}, name='graphql.json')
        self.answer(pull_request())
        self.poll()
        self.assertEqual(self.prs.status(self.repo)['comments'], 2)
        query = next(call for call in self.calls() if call[1:3] == ['api', 'graphql'])
        self.assertIn('--hostname', query)
        self.assertEqual(query[query.index('--hostname') + 1], 'github.com')
        self.assertIn('number=42', query)
        # When GitHub can't say, the chip shows no count rather than a wrong one.
        self.answer(code=1, stderr='HTTP 502', name='graphql.json')
        self.poll()
        self.assertIsNone(self.prs.status(self.repo)['comments'])
        # A merged pull request has nothing left to resolve, so it isn't asked.
        before = len(self.calls())
        self.answer(pull_request(state='MERGED'))
        self.poll()
        self.assertNotIn(['api', 'graphql'], [call[1:3] for call in self.calls()[before:]])

    def test_lookup_problems_are_safe_and_clear_on_recovery(self):
        with mock.patch.dict(os.environ, {'GH_TOKEN': '', 'GITHUB_TOKEN': 'secret-fixture'}):
            self.answer(code=1, stderr='HTTP 401: Bad credentials secret-fixture')
            self.poll()
            problem = self.prs.problem(self.repo)
            self.assertEqual(problem['kind'], 'auth')
            self.assertIn('GITHUB_TOKEN', problem['detail'])
            self.assertNotIn('secret-fixture', str(problem))
        self.answer(code=1, stderr='HTTP 403: API rate limit exceeded')
        self.poll()
        self.assertEqual(self.prs.problem(self.repo)['kind'], 'limit')
        self.answer(pull_request())
        self.poll()
        self.assertIsNone(self.prs.problem(self.repo))
        self.assertEqual(self.prs.status(self.repo)['number'], 42)

    def test_no_pull_request_signed_out_and_missing_gh_are_distinct(self):
        self.answer(code=1, stderr='no pull requests found for branch "feature/fixture"')
        self.poll()
        self.assertIsNone(self.prs.problem(self.repo))
        self.answer(code=4, stderr='To get started with GitHub CLI, please run:  gh auth login')
        self.poll()
        self.assertEqual(self.prs.problem(self.repo)['kind'], 'auth')
        self.answer(pull_request())
        # Hide gh alone, whatever the machine has installed (CI runners ship one in /usr/bin); git stays real.
        which, before = pull_requests.shutil.which, len(self.calls())
        with mock.patch.object(pull_requests.shutil, 'which', lambda name, *a, **k: None if name == 'gh' else which(name, *a, **k)):
            self.poll()
        self.assertEqual(len(self.calls()), before, 'no gh call once gh is missing')
        self.assertEqual(self.prs.problem(self.repo)['kind'], 'missing')
        self.assertEqual(self.prs.snapshot(), {'events': []})

    def test_a_github_enterprise_remote_shows_its_pull_request(self):
        enterprise = self.repository('corp-repo', 'git@ghe.example-corp.test:platform/corp-repo.git')
        job = 'https://ghe.example-corp.test/platform/corp-repo/actions/runs/9/job/31'
        self.answer(pull_request([run('build', 'COMPLETED', 'FAILURE', job)], url='https://ghe.example-corp.test/platform/corp-repo/pull/7', number=7),
                    name='pr-corp-repo.json')
        self.poll(enterprise)
        status = self.prs.status(enterprise)
        self.assertEqual((status['number'], status['url'], status['checks'], status['logs']),
                         (7, 'https://ghe.example-corp.test/platform/corp-repo/pull/7', 'failing', True))
        self.answer('build\tCompile\t2026-10-28T10:00:00Z error: fixture', name='log.json')
        self.assertEqual(self.prs.failure_log(enterprise, enterprise, 'term-1')['log'], 'error: fixture')
        self.assertEqual(self.calls()[-1][1:], ['run', 'view', '--job', '31', '--log-failed'])

    def test_a_host_gh_does_not_know_is_asked_rarely_and_a_local_remote_never(self):
        other = self.repository('elsewhere', 'https://gitlab.example.test/team/elsewhere.git')
        self.answer(code=1, stderr='none of the git remotes configured for this repository point to a known GitHub host. '
                    'To tell gh about a new GitHub host, please use `gh auth login`', name='pr-elsewhere.json')
        self.poll(other)
        self.poll(other)
        self.poll(other)
        self.assertIsNone(self.prs.status(other))
        self.assertEqual(len(self.calls()), 1)
        self.poll(other, advance=1800)
        self.assertEqual(len(self.calls()), 2, 'asked again later, in case gh has since signed in to that host')
        local = self.repository('mirror', str(self.folder / 'example-repo'))
        self.poll(local)
        self.assertEqual(len(self.calls()), 2)

    def test_polls_wait_for_the_interval(self):
        self.answer(pull_request())
        self.poll()
        self.poll(advance=30)
        views = lambda: len([call for call in self.calls() if call[1:3] == ['pr', 'view']])
        self.assertEqual(views(), 1)
        self.poll(advance=31)
        self.assertEqual(views(), 2)

    def test_checks_turning_failed_and_new_reviews_reach_the_inbox_once(self):
        self.answer(pull_request([run('lint', 'COMPLETED', 'SUCCESS'), run('unit', 'IN_PROGRESS')]))
        self.poll()
        self.assertEqual(self.prs.snapshot()['events'], [], 'the first look is only a baseline')
        self.answer(pull_request([run('lint', 'COMPLETED', 'SUCCESS'), run('unit', 'COMPLETED', 'FAILURE')]))
        self.poll()
        self.poll()
        events = self.prs.snapshot()['events']
        self.assertEqual([(e['kind'], e['category'], e['terminal'], e['number']) for e in events], [('checks', 'attention', 'term-1', 42)])
        self.assertIn('[unit](' + JOB_URL + ')', events[0]['detail'])
        review = {'id': 'R_1', 'author': {'login': 'fixture-reviewer'}, 'state': 'CHANGES_REQUESTED'}
        self.answer(pull_request([run('unit', 'COMPLETED', 'FAILURE')], [review], reviewDecision='CHANGES_REQUESTED'))
        self.poll()
        self.poll()
        events = self.prs.snapshot()['events']
        self.assertEqual(len(events), 2)
        self.assertEqual(events[1]['title'], 'fixture-reviewer requested changes on #42 Fixture change')
        self.assertEqual(events[1]['category'], 'attention')
        self.assertEqual([i for i, in self.rows('SELECT id FROM pull_request_events ORDER BY rowid')], [e['id'] for e in events])
        self.prs.review({'id': events[0]['id'], 'state': 'done'})
        reopened = PullRequests(self.db, now=self.now)
        self.assertEqual(reopened.snapshot()['events'][0]['state'], 'done')
        with self.assertRaisesRegex(ValueError, 'Invalid'):
            self.prs.review({'id': events[0]['id'], 'state': 'gone'})

    def test_a_brief_gh_failure_keeps_the_last_answer_then_clears_it(self):
        self.answer(pull_request())
        self.poll()
        self.answer(code=1, stderr='error connecting to api.github.com')
        self.poll()
        self.assertEqual(self.prs.problem(self.repo)['kind'], 'unavailable')
        self.poll()
        self.assertEqual(self.prs.status(self.repo)['number'], 42)
        self.poll()
        self.assertIsNone(self.prs.status(self.repo))

    def test_failure_log_is_the_tail_of_the_failed_actions_job(self):
        self.answer(pull_request([run('unit', 'COMPLETED', 'FAILURE')]))
        self.poll()
        lines = ''.join(f'unit\tRun tests\t2026-10-28T10:00:{i:02d}Z line {i}\n' for i in range(80))
        self.answer(lines, name='log.json')
        failure = self.prs.failure_log(self.repo, self.repo, 'term-1', lines=5)
        self.assertEqual(failure['check'], 'unit')
        self.assertEqual(failure['log'].splitlines(), [f'line {i}' for i in range(75, 80)])
        self.assertEqual(self.calls()[-1][1:], ['run', 'view', '--job', '11', '--log-failed'])
        self.answer(pull_request([run('unit', 'COMPLETED', 'SUCCESS')]))
        self.poll()
        with self.assertRaisesRegex(ValueError, 'no failing checks'):
            self.prs.failure_log(self.repo, self.repo, 'term-1')

    def test_a_failing_check_another_app_ran_sends_its_report_and_line_notes(self):
        scan = 'https://github.com/example-org/example-repo/runs/7001'
        self.answer(pull_request([run('CodeQL', 'COMPLETED', 'FAILURE', scan)]))
        self.poll()
        self.assertTrue(self.prs.status(self.repo)['logs'])
        self.answer({'name': 'CodeQL', 'output': {'title': '1 new alert', 'summary': 'Fixture summary\nsecond line', 'text': None}}, name='check-run.json')
        self.answer([{'path': 'app.js', 'start_line': 98, 'annotation_level': 'failure', 'title': 'Fixture rule', 'message': 'Fixture message'},
                     {'message': 'no path, left out'}], name='annotations.json')
        failure = self.prs.failure_log(self.repo, self.repo, 'term-1')
        self.assertEqual((failure['check'], failure['kind'], failure['url']), ('CodeQL', 'report', scan))
        self.assertEqual(failure['log'].splitlines(), ['1 new alert', 'Fixture summary', 'second line', '', 'Annotations:', 'app.js:98 Fixture rule: Fixture message'])
        self.assertEqual([c[1:] for c in self.calls()[-2:]], [['api', 'repos/example-org/example-repo/check-runs/7001'],
                                                              ['api', 'repos/example-org/example-repo/check-runs/7001/annotations']])

    def test_an_actions_job_is_preferred_and_an_enterprise_report_names_its_host(self):
        scan = 'https://ghe.example-corp.test/platform/corp-repo/runs/7002'
        self.answer(pull_request([run('CodeQL', 'COMPLETED', 'FAILURE', scan), run('unit', 'COMPLETED', 'FAILURE')]))
        self.poll()
        self.answer('unit\tTest\t2026-10-28T10:00:00Z boom', name='log.json')
        self.assertEqual(self.prs.failure_log(self.repo, self.repo, 'term-1')['kind'], 'log')
        self.answer(pull_request([run('CodeQL', 'COMPLETED', 'FAILURE', scan)]))
        self.poll()
        self.answer({'output': {}}, name='check-run.json')
        failure = self.prs.failure_log(self.repo, self.repo, 'term-1')
        self.assertEqual(failure['log'], 'The check failed without a report.')
        self.assertEqual(self.calls()[-1][1:4], ['api', '--hostname', 'ghe.example-corp.test'])
        self.answer(code=1, stderr='HTTP 404', name='check-run.json')
        with self.assertRaisesRegex(ValueError, 'did not return the check'):
            self.prs.failure_log(self.repo, self.repo, 'term-1')
        self.answer(pull_request([run('lint', 'COMPLETED', 'FAILURE', 'https://ci.example.test/build/5')]))
        self.poll()
        self.assertFalse(self.prs.status(self.repo)['logs'])
        with self.assertRaisesRegex(ValueError, 'not on GitHub'):
            self.prs.failure_log(self.repo, self.repo, 'term-1')



class PrintedLinkTests(GhFixture):
    """Pull request links a terminal prints join its tab beside the branch pull request."""
    def setUp(self):
        super().setUp()
        self.screen = {'term-1': b''}
        self.prs.output = lambda terminal, cursor: {'data': base64.b64encode(self.screen[terminal][cursor:]).decode(), 'cursor': len(self.screen[terminal])}

    def prints(self, text, terminal='term-1'):
        self.screen[terminal] += text.encode()

    def link(self, number, **fields):
        url = f'https://github.com/example-org/example-repo/pull/{number}'
        self.answer(pull_request(url=url, number=number, title=f'Fixture {number}', headRefName=f'fixture-{number}', **fields), name=f'pr-url-{number}.json')
        return url

    def test_links_are_read_through_colour_and_hyperlinks_but_not_wrapped_numbers(self):
        text = ('\x1b[34mhttps://github.com/example-org/example-repo/pull/28\x1b[0m done\r\n'
                '\x1b]8;;https://ghe.example-corp.test/platform/corp-repo/pull/7\x07see it\x1b]8;;\x07\r\n'
                'https://github.com/example-org/example-repo/pull/3\r\n1 more line\r\n'
                'Opened https://github.com/example-org/example-repo/pull/29/.')
        self.assertEqual(links_in(text), ['https://ghe.example-corp.test/platform/corp-repo/pull/7',
                                          'https://github.com/example-org/example-repo/pull/28',
                                          'https://github.com/example-org/example-repo/pull/29'])

    def test_printed_pull_requests_list_beside_the_branch_one(self):
        self.answer(pull_request())
        failing = self.link(28, statusCheckRollup=[run('unit', 'COMPLETED', 'FAILURE')])
        self.link(29)
        self.prints(f'$ gh pr create\r\n{failing}\r\n')
        self.poll()
        self.prints(f'{PR_URL}\r\nhttps://github.com/example-org/example-repo/pull/29\r\n')
        self.poll()
        status = self.prs.status(self.repo, 'term-1')
        self.assertEqual(status['number'], 42)
        self.assertEqual([(o['number'], o['checks'], o['branch']) for o in status['others']], [(29, None, 'fixture-29'), (28, 'failing', 'fixture-28')])
        asked = [c[3] for c in self.calls() if c[1:3] == ['pr', 'view'] and len(c) > 3 and c[3].startswith('https://')]
        self.assertNotIn(PR_URL, asked, 'the branch pull request is not asked about twice')
        self.answer('unit\tTest\t2026-10-28T10:00:00Z boom', name='log.json')
        self.assertEqual(self.prs.failure_log(self.repo, self.repo, 'term-1', failing)['check'], 'unit')

    def test_a_terminal_without_a_branch_pull_request_leads_with_a_printed_one(self):
        self.answer(code=1, stderr='no pull requests found for branch "feature/fixture"')
        self.prints(self.link(28) + '\r\n')
        self.poll()
        status = self.prs.status(self.repo, 'term-1')
        self.assertEqual((status['number'], status['others']), (28, []))

    def test_forgotten_links_stay_gone_and_closed_ones_leave_after_a_day(self):
        self.answer(pull_request())
        self.prints(self.link(28) + '\r\n' + self.link(29, state='MERGED') + '\r\n')
        self.poll()
        self.prs.forget('term-1', 'https://github.com/example-org/example-repo/pull/28')
        self.prints('https://github.com/example-org/example-repo/pull/28\r\n')
        self.poll()
        self.assertEqual([o['number'] for o in self.prs.status(self.repo, 'term-1', now=self.now)['others']], [29])
        self.assertEqual(self.rows('SELECT terminal_id, url FROM pull_request_sightings WHERE hidden_at IS NOT NULL'),
                         [('term-1', 'https://github.com/example-org/example-repo/pull/28')])
        self.assertEqual(self.prs.status(self.repo, 'term-1', now=self.now + 86401)['others'], [])
        with self.assertRaisesRegex(ValueError, 'not showing'):
            self.prs.forget('term-1', 'https://github.com/example-org/example-repo/pull/99')

    def test_a_merge_printed_in_the_terminal_is_checked_before_the_next_poll(self):
        self.answer(pull_request())
        self.poll()
        self.answer(pull_request(state='MERGED'))
        self.prints('\x1b[32m✓\x1b[0m Squashed and merged pull request example-org/example-repo#42 (Fixture change)\r\n')
        self.poll(advance=20)
        self.assertEqual(self.prs.status(self.repo, 'term-1')['state'], 'merged')

    def test_the_same_merge_redrawn_on_screen_is_checked_once(self):
        self.answer(pull_request())
        self.poll()
        line = '✓ Merged pull request example-org/example-repo#42 (Fixture change)\r\n'
        self.prints(line)
        self.poll(advance=20)
        self.prints('\x1b[H' + line)
        self.poll(advance=20)
        self.assertEqual(len([c for c in self.calls() if c[1:3] == ['pr', 'view']]), 2, 'one poll and one re-check, none for the redraw')

    def test_coming_back_does_not_ask_about_merged_or_closed_pull_requests_again(self):
        self.answer(pull_request(state='MERGED'))
        self.prints(self.link(28, state='CLOSED') + '\r\n')
        self.poll()
        asked = len(self.calls())
        self.prs.hurry(['term-1'], self.now + 20)
        self.poll(advance=20)
        self.assertEqual(len(self.calls()), asked)

    def test_coming_back_to_the_desk_rechecks_now_but_not_twice_within_seconds(self):
        self.answer(pull_request())
        self.poll()
        self.answer(pull_request(state='MERGED'))
        self.poll(advance=5)
        self.prs.hurry(['term-1'], self.now)
        self.poll(advance=0)
        self.assertEqual(self.prs.status(self.repo, 'term-1')['state'], 'open', 'checked 5 seconds ago, so it waits')
        self.poll(advance=11)
        self.assertEqual(self.prs.status(self.repo, 'term-1')['state'], 'merged')
        self.assertEqual(len([c for c in self.calls() if c[1:3] == ['pr', 'view']]), 2, 'the long poll did not run in between')

    def test_a_hidden_branch_pull_request_stays_hidden_until_the_branch_has_a_new_one(self):
        self.answer(pull_request(state='MERGED'))
        self.poll()
        self.prs.forget('term-1', PR_URL, self.repo)
        self.assertIsNone(self.prs.status(self.repo, 'term-1'))
        self.assertIsNotNone(self.prs.status(self.repo, 'term-2'), 'other terminals in the folder still show it')
        self.assertEqual((self.prs.hidden_urls('term-1'), self.prs.hidden_urls('term-2')), ([PR_URL], []), 'the review in term-1 stops following it too')
        self.answer(pull_request(number=44, url='https://github.com/example-org/example-repo/pull/44'))
        self.poll()
        self.assertEqual(self.prs.status(self.repo, 'term-1')['number'], 44)

    def test_an_open_branch_pull_request_can_be_forgotten_and_stops_reaching_the_inbox(self):
        self.answer(pull_request([run('unit', 'IN_PROGRESS')]))
        self.poll()
        self.prs.forget('term-1', PR_URL, self.repo)
        self.assertIsNone(self.prs.status(self.repo, 'term-1'))
        self.answer(pull_request([run('unit', 'COMPLETED', 'FAILURE')]))
        self.poll()
        self.assertEqual(self.prs.snapshot()['events'], [], 'a forgotten pull request failing is not news')
        self.assertEqual(PullRequests(self.db, now=self.now).status(self.repo, 'term-1'), None)

    def test_a_terminal_that_still_shows_a_forgotten_pull_request_gets_its_inbox_item(self):
        both = [{'id': 'term-1', 'exit_code': None, 'repo': self.repo}, {'id': 'term-2', 'exit_code': None, 'repo': self.repo}]
        self.answer(pull_request([run('unit', 'IN_PROGRESS')]))
        self.now += 60
        self.prs.poll(both, self.now)
        self.prs.forget('term-1', PR_URL, self.repo)
        self.answer(pull_request([run('unit', 'COMPLETED', 'FAILURE')]))
        self.now += 60
        self.prs.poll(both, self.now)
        self.assertEqual([(e['kind'], e['terminal']) for e in self.prs.snapshot()['events']], [('checks', 'term-2')])

    def test_a_printed_pull_request_reaches_the_inbox_for_the_terminal_that_printed_it(self):
        self.answer(pull_request())
        url = self.link(28, statusCheckRollup=[run('unit', 'IN_PROGRESS')])
        self.prints(url + '\r\n')
        self.poll()
        self.link(28, statusCheckRollup=[run('unit', 'COMPLETED', 'FAILURE')])
        self.poll()
        events = self.prs.snapshot()['events']
        self.assertEqual([(e['kind'], e['number'], e['terminal'], e['repo'], e['branch']) for e in events], [('checks', 28, 'term-1', 'example-repo', 'fixture-28')])

    def test_an_exited_terminal_stops_its_links_being_polled(self):
        self.prints(self.link(28) + '\r\n')
        self.poll()
        before = len(self.calls())
        self.now += 60
        self.prs.poll([{'id': 'term-1', 'exit_code': 0, 'repo': self.repo}], self.now)
        self.assertEqual(len(self.calls()), before)
        self.assertIsNone(self.prs.status(self.repo, 'term-1'))

class StoredPullRequestTests(PrintedLinkTests):
    """Every pull request the desk sees is kept in SQLite with the terminals and harness sessions that showed it."""
    def poll(self, repo=None, advance=60):
        self.now += advance
        self.prs.poll([{'id': 'term-1', 'exit_code': None, 'repo': repo or self.repo, 'cwd': self.repo,
                        'native_session': 'session-1', 'harness': 'claude'}], self.now)

    def test_a_pull_request_leads_back_to_the_session_that_showed_it(self):
        self.answer(pull_request([run('unit', 'COMPLETED', 'SUCCESS')]))
        self.prints(self.link(28) + '\r\n')
        self.poll()
        self.poll()
        found = {pr['number']: pr for pr in self.prs.history(session='session-1')['pull_requests']}
        self.assertEqual(sorted(found), [28, 42])
        branch, printed = found[42], found[28]
        self.assertEqual((branch['repo'], branch['title'], branch['state'], branch['checks']), ('example-org/example-repo', 'Fixture change', 'open', 'passing'))
        self.assertEqual((printed['title'], printed['branch']), ('Fixture 28', 'fixture-28'))
        where = lambda pr: [(s['terminal_id'], s['native_session'], s['harness'], s['cwd'], s['source']) for s in pr['sightings']]
        self.assertEqual(where(branch), [('term-1', 'session-1', 'claude', self.repo, 'branch')])
        self.assertEqual(where(printed), [('term-1', 'session-1', 'claude', self.repo, 'printed')])
        self.assertEqual([pr['number'] for pr in self.prs.history(url=PR_URL + '/')['pull_requests']], [42])
        self.assertEqual(self.prs.history(session='another-session')['pull_requests'], [])

    def test_a_merged_pull_request_keeps_when_it_closed(self):
        self.prints(self.link(28) + '\r\n')
        self.poll()
        self.link(28, state='MERGED')
        self.poll()
        merged_at = self.now
        self.poll()
        pr = self.prs.history(url='https://github.com/example-org/example-repo/pull/28')['pull_requests'][0]
        self.assertEqual((pr['state'], pr['closed_at']), ('merged', merged_at))

    def test_a_hidden_pull_request_can_be_shown_again(self):
        url = self.link(28)
        self.answer(pull_request())
        self.prints(url + '\r\n')
        self.poll()
        self.prs.forget('term-1', PR_URL, self.repo, now=self.now)
        self.prs.forget('term-1', url, now=self.now)
        self.assertIsNone(self.prs.status(self.repo, 'term-1'))
        self.assertEqual({h['number'] for h in self.prs.hidden('term-1')['hidden']}, {28, 42})
        self.assertEqual({h['number'] for h in PullRequests(self.db, now=self.now).hidden('term-1')['hidden']}, {28, 42})
        self.prs.unhide('term-1', PR_URL, now=self.now)
        self.assertEqual(self.prs.status(self.repo, 'term-1')['number'], 42)
        self.prs.unhide('term-1', url, now=self.now)
        self.poll()
        self.assertEqual([o['number'] for o in self.prs.status(self.repo, 'term-1')['others']], [28])
        self.assertEqual(self.rows('SELECT count(*) FROM pull_request_sightings WHERE hidden_at IS NOT NULL'), [(0,)])
        with self.assertRaisesRegex(ValueError, 'not hiding'):
            self.prs.unhide('term-1', PR_URL)

    def test_pull_requests_nobody_has_seen_for_a_year_are_dropped(self):
        self.answer(pull_request())
        self.poll()
        self.prs.forget('term-1', PR_URL, self.repo, now=self.now)
        year = 365 * 86400
        self.assertEqual(len(PullRequests(self.db, now=self.now + year - 60).history()['pull_requests']), 1)
        later = PullRequests(self.db, now=self.now + year + 60)
        self.assertEqual(later.history()['pull_requests'], [])
        self.assertEqual(later.hidden('term-1')['hidden'], [])
        self.assertEqual(self.rows('SELECT count(*) FROM pull_request_sightings'), [(0,)])

    def test_the_json_file_earlier_versions_kept_is_read_once(self):
        (self.folder / 'data').mkdir(exist_ok=True)
        legacy = self.folder / 'data' / 'pull-requests.json'
        event = {'id': 'pr-old', 'kind': 'checks', 'created': 900.0, 'state': 'review', 'title': 'Checks failing · #42 Fixture change'}
        legacy.write_text(json.dumps({'events': [event], 'forgotten': {'term-1': [PR_URL]}}))
        database = self.folder / 'data' / 'imported.sqlite3'
        prs = PullRequests(database, legacy=legacy, now=self.now)
        self.assertEqual(prs.snapshot()['events'], [event])
        self.assertEqual([(h['url'], h['number']) for h in prs.hidden('term-1')['hidden']], [(PR_URL, 42)])
        legacy.write_text(json.dumps({'events': [dict(event, id='pr-new')], 'forgotten': {}}))
        self.assertEqual([e['id'] for e in PullRequests(database, legacy=legacy, now=self.now).snapshot()['events']], ['pr-old'])
        # The first versions saved only the list of Inbox items.
        listed = self.folder / 'data' / 'listed.json'
        listed.write_text(json.dumps([event]))
        self.assertEqual(PullRequests(self.folder / 'data' / 'listed.sqlite3', legacy=listed, now=self.now).snapshot()['events'], [event])

    def test_the_schema_moves_forward_one_step_at_a_time(self):
        self.answer(pull_request())
        self.poll()
        self.assertEqual(self.rows('PRAGMA user_version'), [(len(MIGRATIONS),)])
        added = MIGRATIONS + ('ALTER TABLE pull_requests ADD COLUMN fixture_note TEXT;',)
        with mock.patch.object(pull_requests, 'MIGRATIONS', added):
            self.assertEqual([pr['number'] for pr in PullRequests(self.db, now=self.now).history()['pull_requests']], [42])
            # A second open finds nothing left to run, so the column isn't added twice.
            self.assertEqual(PullRequests(self.db, now=self.now).history()['pull_requests'][0]['fixture_note'], None)
        self.assertEqual(self.rows('PRAGMA user_version'), [(len(added),)])
        # A database a newer desk migrated further is left alone, and still works.
        self.assertEqual([pr['number'] for pr in PullRequests(self.db, now=self.now).history()['pull_requests']], [42])
        self.assertEqual(self.rows('PRAGMA user_version'), [(len(added),)])

    def test_a_step_that_fails_leaves_the_database_as_it_was(self):
        self.answer(pull_request())
        self.poll()
        broken = MIGRATIONS + ('ALTER TABLE pull_requests ADD COLUMN half_done TEXT; ALTER TABLE missing ADD COLUMN x TEXT;',)
        with mock.patch.object(pull_requests, 'MIGRATIONS', broken), self.assertRaises(sqlite3.OperationalError):
            PullRequests(self.db, now=self.now).history()
        self.assertEqual(self.rows('PRAGMA user_version'), [(len(MIGRATIONS),)])
        self.assertNotIn('half_done', [column[1] for column in self.rows('PRAGMA table_info(pull_requests)')])

    def test_building_one_touches_nothing_on_disk(self):
        PullRequests(self.folder / 'elsewhere' / 'pull-requests.sqlite3', legacy=self.folder / 'elsewhere' / 'pull-requests.json')
        self.assertFalse((self.folder / 'elsewhere').exists())

if __name__ == '__main__':
    unittest.main()
