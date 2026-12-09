// A terminal's branch pull request shows as a chip in its pane header, and failing checks or a
// new review reach the Inbox. Starts its own backend with a fake gh on PATH: GitHub is never called.
require('./check-isolated-url.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {once} = require('node:events');
const {spawn, spawnSync} = require('node:child_process');
const {chromium} = require('playwright');
const evidence = require('./evidence.cjs');
const root = path.resolve(__dirname, '../..'), state = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-browser-prs-'));
const python = process.env.AGENT_DESK_TEST_PYTHON || 'python3';
const fake = path.join(state, 'fake-gh'), bin = path.join(state, 'bin'), projects = path.join(state, 'projects');
const PR_URL = 'https://github.com/example-org/example-repo/pull/42', CORP_URL = 'https://ghe.example-corp.test/platform/corp-repo/pull/7', JOB_URL = 'https://github.com/example-org/example-repo/actions/runs/7/job/11';
const fixtureEnv = {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('AGENT_DESK_'))),
  AGENT_DESK_DATA_DIR: path.join(state, 'data'), AGENT_DESK_FAKE_GH: fake, AGENT_DESK_PR_POLL_SECONDS: '1',
  // Only the stub and the system tools, so a real gh on this machine is never found.
  PATH: [bin, path.dirname(fs.realpathSync(process.execPath)), '/usr/bin', '/bin'].join(path.delimiter)};
let server, browser, port, log;
const pause = () => new Promise(resolve => setTimeout(resolve, 50));
async function until(check, message) {for (let i = 0; i < 300; i++) {if (await check()) return;await pause();}throw Error(message);}
const run = (name, status, conclusion = '', detailsUrl = JOB_URL) => ({__typename: 'CheckRun', name, status, conclusion, detailsUrl});
const answer = (name, fields, code = 0, stderr = '') => fs.writeFileSync(path.join(fake, name), JSON.stringify({code, stderr,
  stdout: fields && {number: 42, title: 'Add fixture retry', url: PR_URL, state: 'OPEN', isDraft: false, reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: [], latestReviews: [], ...fields}}));
function repository(name, remote) {
  const repo = path.join(projects, name);fs.mkdirSync(repo, {recursive: true});
  for (const argv of [['init', '-q', '-b', 'feature/fixture-retry'], ['remote', 'add', 'origin', remote]]) assert.equal(spawnSync('git', ['-C', repo, ...argv]).status, 0);
  return repo;
}
const results = [];
const check = (name, fn) => {fn();results.push(name);console.log('  PASS  ' + name);};
(async () => {
  fs.mkdirSync(fake);fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\nexec "${python}" "${path.join(root, 'tests/fixtures/fake_gh.py')}" "$@"\n`, {mode: 0o755});
  const repos = {pr: repository('example-repo', 'git@github.com:example-org/example-repo.git'), none: repository('no-pr-repo', 'https://github.com/example-org/no-pr-repo.git'),
    plain: repository('plain-repo', 'https://git.example.test/team/plain-repo.git'), corp: repository('corp-repo', 'ssh://git@ghe.example-corp.test/platform/corp-repo.git')};
  answer('pr-example-repo.json', {statusCheckRollup: [run('lint', 'COMPLETED', 'SUCCESS'), run('unit tests', 'IN_PROGRESS')]});
  answer('pr-no-pr-repo.json', null, 1, 'no pull requests found for branch "feature/fixture-retry"');
  answer('pr-plain-repo.json', null, 1, 'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`');
  // A GitHub Enterprise server gh is signed into answers like github.com.
  answer('pr-corp-repo.json', {number: 7, title: 'Fixture enterprise change', url: CORP_URL, statusCheckRollup: [run('build', 'COMPLETED', 'SUCCESS')]});
  const reservation = net.createServer();reservation.listen(0, '127.0.0.1');await once(reservation, 'listening');
  port = reservation.address().port;await new Promise(resolve => reservation.close(resolve));assert.notEqual(port, 4310);
  const base = `http://127.0.0.1:${port}/`;
  log = fs.openSync(path.join(state, 'server.log'), 'a');
  server = spawn(python, ['-m', 'agent_desk', '--port', String(port)], {cwd: root, env: fixtureEnv, stdio: ['ignore', log, log]});
  await until(async () => {if (server.exitCode !== null) throw Error(fs.readFileSync(path.join(state, 'server.log'), 'utf8'));try {return (await fetch(base + 'config.js')).ok;} catch {return false;}}, 'Browser fixture server did not start');
  browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
  const context = await browser.newContext({viewport: {width: 1440, height: 900}});
  // The chip opens GitHub in a new tab; answer it locally.
  await context.route('https://github.com/**', route => route.fulfill({contentType: 'text/html', body: '<title>fixture pull request</title>'}));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);await page.waitForLoadState('load');
  const capture = path.join(state, 'input');
  const ids = await page.evaluate(async ({repos, argv}) => {
    const ids = {};
    for (const [key, cwd] of Object.entries(repos)) ids[key] = (await terminalRequest('/api/terminals/launch', {cwd, argv: key === 'pr' ? argv : ['/bin/sh'], name: key + ' fixture'})).id;
    await refresh();for (const id of Object.values(ids)) selectPane(id, true);selectPane(ids.pr, true);return ids;
  }, {repos, argv: [python, path.join(root, 'tests/fixtures/desktop/input.py'), capture]});
  const pane = page.locator(`[data-pane-id="${ids.pr}"]`), chip = pane.locator('.pane-pr');
  await chip.waitFor();
  await until(async () => (await chip.getAttribute('data-checks')) === 'pending', 'Pending checks were not shown');
  const header = () => page.evaluate(id => {const n = document.querySelector(`[data-pane-id="${id}"]`), c = n.querySelector('.pane-pr'), bar = n.querySelector('.terminal-bar').getBoundingClientRect(), box = c?.getBoundingClientRect();
    return {text: c?.querySelector('.pane-pr-link').innerText.replace(/\s+/g, ' ').trim(), href: c?.querySelector('a').href, target: c?.querySelector('a').target,
      label: c?.querySelector('a').getAttribute('aria-label'), log: c ? !c.querySelector('.pane-pr-log').hidden : null,
      inside: !!box && box.left >= bar.left && box.right <= bar.right && box.top >= bar.top && box.bottom <= bar.bottom, overflow: document.documentElement.scrollWidth > innerWidth};}, ids.pr);
  let seen = await header();
  check('an open pull request with running checks says Open, Pending and Awaiting review', () => {
    assert.equal(seen.text, '#42 Open Pending Awaiting review');assert.equal(seen.href, PR_URL);assert.equal(seen.target, '_blank');
    assert.match(seen.label, /Pull request #42, Open, checks pending, awaiting review/);assert.equal(seen.log, false);
  });
  // The tool-chip code once took this tab for a stale tool chip and removed it on every pass, so it flickered.
  const steady = await page.evaluate(async id => {
    const n = document.querySelector(`[data-pane-id="${id}"]`), tab = n.querySelector('.pane-pr');let removed = 0;
    const watch = new MutationObserver(list => {for (const m of list) for (const node of m.removedNodes) if (node === tab) removed++;});
    watch.observe(n.querySelector('.pane-actions'), {childList: true});
    renderPaneDocks();await new Promise(resolve => setTimeout(resolve, 5000));watch.disconnect();
    return {removed, same: n.querySelector('.pane-pr') === tab};
  }, ids.pr);
  check('the tab stays put through renders and tool-chip updates', () => assert.deepEqual(steady, {removed: 0, same: true}));
  const corp = page.locator(`[data-pane-id="${ids.corp}"] .pane-pr-link`);
  await until(async () => (await corp.count()) && (await corp.innerText()).replace(/\s+/g, ' ').trim() === '#7 Open Passing Awaiting review', 'The GitHub Enterprise pull request was not shown');
  const corpHref = await corp.getAttribute('href');
  check('a GitHub Enterprise remote shows its pull request too', () => assert.equal(corpHref, CORP_URL));

  // A terminal that prints other pull request links lists them behind +N; one that needs you turns it red.
  const link = number => `https://github.com/example-org/example-repo/pull/${number}`;
  fs.writeFileSync(path.join(fake, 'pr-url-28.json'), JSON.stringify({code: 0, stdout: {number: 28, title: 'Retry backoff for payment client', url: link(28), state: 'OPEN', isDraft: false, reviewDecision: '', headRefName: 'fix/retry-backoff', statusCheckRollup: [run('CodeQL', 'COMPLETED', 'FAILURE', 'https://github.com/example-org/example-repo/runs/7028')], latestReviews: []}}));
  fs.writeFileSync(path.join(fake, 'pr-url-29.json'), JSON.stringify({code: 0, stdout: {number: 29, title: 'Docs: checkout config', url: link(29), state: 'OPEN', isDraft: false, reviewDecision: 'APPROVED', headRefName: 'docs/checkout-config', statusCheckRollup: [run('lint', 'COMPLETED', 'SUCCESS')], latestReviews: []}}));
  await page.evaluate(({id, text}) => terminalRequest('/api/terminals/input', {id, data: btoa(text)}), {id: ids.corp, text: `printf '%s\\n' ${link(28)} ${link(29)}\r`});
  const corpPane = page.locator(`[data-pane-id="${ids.corp}"]`), more = corpPane.locator('.pane-pr-more');
  await until(async () => (await more.isVisible()) && (await more.innerText()).trim() === '+2', 'Printed pull requests did not join the tab');
  const moreState = {alert: await more.evaluate(node => node.classList.contains('alert')), label: await more.getAttribute('aria-label')};
  check('printed pull requests show as +2, red when one needs you', () => assert.deepEqual(moreState, {alert: true, label: '2 more pull requests from this terminal · 1 needs you'}));
  await more.click();
  const list = page.locator('.pane-pr-list');
  await list.waitFor();
  const rows = () => list.locator('.pane-pr-row').evaluateAll(nodes => nodes.map(row => ({number: row.querySelector('.pane-pr-row-title b').textContent, href: row.querySelector('a.pane-pr-row-title')?.href, arrows: row.querySelectorAll('.pane-pr-row-actions a').length, meta: row.querySelector('.pane-pr-row-meta').innerText.replace(/\s+/g, ' '),
    actions: [...row.querySelectorAll('[data-role]')].map(node => node.dataset.role)})));
  const listed = await rows();
  check('the list leads with the branch pull request and shows each one’s state and actions', () => {
    assert.deepEqual(listed.map(row => row.number), ['#7', '#29', '#28']);
    assert.match(listed[0].meta, /Open Passing Awaiting review this folder’s branch/);
    assert.match(listed[2].meta, /^fix\/retry-backoff Open Failing printed (just now|1m ago)/);
    assert.deepEqual(listed.map(row => row.actions), [['open', 'forget'], ['open', 'forget'], ['open', 'log', 'forget']], 'the open branch pull request can be put away too');
    assert.deepEqual(listed.map(row => [row.href, row.arrows]), [[CORP_URL, 0], [link(29), 0], [link(28), 0]], 'the title is the link; there is no separate arrow');
  });
  const fits = await list.evaluate(node => {const box = node.getBoundingClientRect();return box.left >= 0 && box.right <= innerWidth;});
  check('the list fits the window at 1440px', () => assert.ok(fits));
  await page.screenshot({path: evidence('pr-list-1440.png')});
  // A list taller than the room below its tab scrolls inside the window instead of running off it.
  await page.setViewportSize({width: 1440, height: 480});
  await more.evaluate(node => node.scrollIntoView({block: 'end'}));
  // Below the tab unless it is cramped there and roomier above; inside the window either way.
  const placed = () => list.evaluate(node => {const box = node.getBoundingClientRect(), tab = document.querySelector('.pane-pr-more[aria-expanded=true]').closest('.pane-pr').getBoundingClientRect();
    const below = innerHeight - tab.bottom - 14, above = tab.top - 14, up = below < 200 && above > below;
    return {inside: box.top >= 0 && box.bottom <= innerHeight + 1, side: up ? box.bottom <= tab.top : box.top >= tab.bottom};});
  await until(async () => {const now = await placed();return now.inside && now.side;}, 'The list ran outside a short window or sat on the wrong side of its tab');
  check('in a short window the list stays inside it, opening upward when there is more room above', () => {});
  await page.setViewportSize({width: 1440, height: 900});
  await list.locator('.pane-pr-row', {hasText: '#29'}).locator('[data-role=forget]').click();
  await until(async () => (await more.innerText()).trim() === '+1', 'Forgetting a pull request did not remove it');
  const remaining = (await rows()).map(row => row.number);
  check('× stops showing a printed pull request in this terminal', () => assert.deepEqual(remaining, ['#7', '#28']));
  await page.keyboard.press('Escape');
  const closed = {list: await list.count(), focus: await page.evaluate(() => document.activeElement?.classList.contains('pane-pr-more'))};
  check('Escape closes the list and returns to +N', () => assert.deepEqual(closed, {list: 0, focus: true}));
  await page.setViewportSize({width: 390, height: 844});
  await page.evaluate(id => selectPane(id), ids.corp);
  await more.click();await list.waitFor();
  const phone = await list.evaluate(node => {const box = node.getBoundingClientRect();return box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;});
  check('the list fits the window at 390px', () => assert.ok(phone));
  await page.screenshot({path: evidence('pr-list-390.png')});
  // The row's send button works for a check another GitHub app ran (CodeQL), not only an Actions job.
  fs.writeFileSync(path.join(fake, 'check-run.json'), JSON.stringify({code: 0, stdout: {output: {title: '1 new alert', summary: 'Fixture scan for #28'}}}));
  fs.writeFileSync(path.join(fake, 'annotations.json'), JSON.stringify({code: 0, stdout: [{path: 'client.py', start_line: 12, title: 'Fixture rule', message: 'Fixture message'}]}));
  await page.evaluate(id => {const term = paneViews.get(id).term;window.rowPastes = [];term.paste = text => window.rowPastes.push(text);}, ids.corp);
  const rowLog = list.locator('.pane-pr-row', {hasText: '#28'}).locator('[data-role=log]');
  const rowButton = {title: await rowLog.getAttribute('title'), label: await rowLog.getAttribute('aria-label')};
  await rowLog.click();
  await until(() => page.evaluate(() => window.rowPastes.length === 1), 'The row button did not paste the CodeQL report');
  const rowPaste = await page.evaluate(() => window.rowPastes[0]);
  check('the list row’s button pastes a failing CodeQL check’s report', () => {
    assert.deepEqual(rowButton, {title: 'Paste what the failing check reported into this agent’s prompt', label: 'Paste what the failing check of #28 reported into this agent’s prompt'});
    assert.match(rowPaste, /^The CI check "CodeQL" is failing on pull request #28 \(https:\/\/github\.com\/example-org\/example-repo\/runs\/7028\)\. What it reported:\n\n1 new alert\nFixture scan for #28\n\nAnnotations:\nclient\.py:12 Fixture rule: Fixture message\n\nFind the cause and fix it\.$/);
  });
  await page.keyboard.press('Escape');
  await page.setViewportSize({width: 1440, height: 900});
  await page.evaluate(ids => {for (const id of Object.values(ids)) selectPane(id, true);selectPane(ids.pr, true);}, ids);
  // In a pane that is not highlighted the hidden buttons take no room, so the tab sits beside ×; hovering brings them back.
  const placement = () => corpPane.evaluate(n => {const tab = n.querySelector('.pane-pr').getBoundingClientRect(), close = n.querySelector('.pane-close').getBoundingClientRect();
    return {gap: Math.round(close.left - tab.right), expand: getComputedStyle(n.querySelector('.pane-expand')).opacity};});
  await page.mouse.move(2, 2);
  await until(async () => (await placement()).gap <= 14, 'The tab did not move beside × in an idle pane');
  const idle = await placement();
  await corpPane.locator('.pane-body').hover();
  await until(async () => {const now = await placement();return now.expand === '1' && now.gap > 60;}, 'Hovering did not bring the buttons back');
  const hovered = await placement();
  check('an idle pane’s tab sits beside × and moves over when the buttons appear', () => {assert.ok(idle.gap <= 14, JSON.stringify(idle));assert.ok(hovered.gap > 60, JSON.stringify(hovered));});
  await page.mouse.move(2, 2);
  await pause();await pause();
  const strays = await page.locator(`[data-pane-id="${ids.none}"] .pane-pr, [data-pane-id="${ids.plain}"] .pane-pr`).count();
  check('a folder with no pull request or no GitHub remote shows nothing', () => assert.equal(strays, 0));
  const calls = fs.readFileSync(path.join(fake, 'calls.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  check('a remote gh does not know is asked once, not every poll', () => {
    assert.ok(calls.filter(call => call[0].endsWith('example-repo')).length > 1);
    assert.equal(calls.filter(call => call[0].endsWith('plain-repo')).length, 1);
  });
  await page.screenshot({path: evidence('pr-chip-pending-1440.png')});
  const [tab] = await Promise.all([context.waitForEvent('page'), chip.locator('a').click()]);
  check('clicking the chip opens the pull request', () => assert.equal(tab.url(), PR_URL));
  await tab.close();

  answer('pr-example-repo.json', {statusCheckRollup: [run('lint', 'COMPLETED', 'SUCCESS'), run('unit tests', 'COMPLETED', 'FAILURE')]});
  await until(async () => (await chip.getAttribute('data-checks')) === 'failing', 'Failing checks were not shown');
  seen = await header();
  check('checks going from pending to failing show Failing and offer the log', () => {assert.equal(seen.text, '#42 Open Failing Awaiting review');assert.equal(seen.log, true);});
  await page.screenshot({path: evidence('pr-chip-failing-1440.png')});
  await page.locator('#open-inbox').click();
  const row = page.locator('.inbox-row', {hasText: 'Checks failing · #42 Add fixture retry'});
  await row.waitFor();
  const failing = {count: await row.count(), category: await row.locator('.inbox-category').innerText()};
  check('the failure is one Needs you item in the Inbox', () => assert.deepEqual(failing, {count: 1, category: 'Needs you'}));
  await row.click();
  const detail = page.locator('#inbox-detail');
  const body = await detail.innerText(), github = await detail.locator('a', {hasText: 'Open on GitHub'}).getAttribute('href');
  check('the Inbox item names the failed check and links to GitHub', () => {assert.match(body, /1 of 2 checks failed on feature\/fixture-retry[\s\S]*unit tests/);assert.equal(github, PR_URL);});
  await page.screenshot({path: evidence('pr-inbox-failing-1440.png')});
  await detail.locator('button', {hasText: 'Open session'}).click();
  await until(() => page.evaluate(id => document.querySelector('#agents-page:not(.hidden)') && selectedId === id, ids.pr), 'Open session did not select the pane');
  check('Open session goes to the terminal on that branch', () => {});

  const lines = Array.from({length: 80}, (_, i) => `unit tests\tRun tests\t2026-10-28T10:00:00.0000000Z fixture failure line ${i}`).join('\n');
  fs.writeFileSync(path.join(fake, 'log.json'), JSON.stringify({code: 0, stdout: lines}));
  await page.waitForFunction(id => paneViews.get(id)?.term?.modes.bracketedPasteMode, ids.pr);
  await chip.locator('.pane-pr-log').click();
  await until(() => fs.existsSync(capture) && fs.readFileSync(capture, 'utf8').includes('\x1b[201~'), 'The failed log was not pasted');
  const pasted = fs.readFileSync(capture, 'utf8');
  check('the opt-in log action pastes the failed log tail without pressing Enter', () => {
    assert.match(pasted, /^\x1b\[200~The CI check "unit tests" is failing on pull request #42/);
    assert.ok(pasted.includes('fixture failure line 79') && !pasted.includes('fixture failure line 19') && !pasted.includes('2026-10-28T'));
    assert.ok(pasted.endsWith('\x1b[201~'), 'nothing is submitted for the user');
  });

  // A check another GitHub app ran (CodeQL) has no job log; the same button sends what it reported.
  const scan = 'https://github.com/example-org/example-repo/runs/7001', sent = fs.readFileSync(capture, 'utf8').length;
  fs.writeFileSync(path.join(fake, 'check-run.json'), JSON.stringify({code: 0, stdout: {output: {title: '1 new alert', summary: 'Fixture scan summary'}}}));
  fs.writeFileSync(path.join(fake, 'annotations.json'), JSON.stringify({code: 0, stdout: [{path: 'app.js', start_line: 98, title: 'Fixture rule', message: 'Fixture message'}]}));
  answer('pr-example-repo.json', {statusCheckRollup: [run('lint', 'COMPLETED', 'SUCCESS'), run('CodeQL', 'COMPLETED', 'FAILURE', scan)]});
  await until(async () => /Checks failing: CodeQL/.test(await chip.locator('.pane-pr-link').getAttribute('title')), 'The CodeQL failure was not shown');
  const offered = {log: (await header()).log, title: await chip.locator('.pane-pr-log').getAttribute('title')};
  await chip.locator('.pane-pr-log').click();
  await until(() => fs.readFileSync(capture, 'utf8').slice(sent).includes('\x1b[201~'), 'The CodeQL report was not pasted');
  const report = fs.readFileSync(capture, 'utf8').slice(sent);
  check('a failing check with no job log offers and pastes what it reported, with its line notes', () => {
    assert.deepEqual(offered, {log: true, title: 'Paste what the failing check reported into this agent’s prompt'});
    assert.match(report, /^\x1b\[200~The CI check "CodeQL" is failing on pull request #42 \(https:\/\/github\.com\/example-org\/example-repo\/runs\/7001\)\. What it reported:/);
    assert.ok(report.includes('1 new alert') && report.includes('Annotations:') && report.includes('app.js:98 Fixture rule: Fixture message'));
    assert.ok(report.endsWith('\x1b[201~'), 'nothing is submitted for the user');
  });
  const toastText = await page.locator('#toast').textContent();
  check('the toast says it pasted the report', () => assert.match(toastText, /Pasted the CodeQL report into the prompt/));

  answer('pr-example-repo.json', {isDraft: true, reviewDecision: 'APPROVED', statusCheckRollup: [run('lint', 'COMPLETED', 'SUCCESS'), run('unit tests', 'COMPLETED', 'SUCCESS')],
    latestReviews: [{id: 'R_fixture', author: {login: 'fixture-reviewer'}, state: 'APPROVED'}]});
  await until(async () => (await header()).text === '#42 Draft Passing Approved', 'Draft, passing and approved were not shown');
  check('a draft with passing checks and an approval says so', () => {});
  await page.locator('#open-inbox').click();
  const review = page.locator('.inbox-row', {hasText: 'fixture-reviewer approved #42'});
  await review.waitFor();
  const category = await review.locator('.inbox-category').innerText();
  check('a new review is a Ready for review item', () => assert.equal(category, 'Ready for review'));
  await review.click();
  await detail.locator('button', {hasText: 'Mark reviewed'}).click();
  await until(async () => (await page.locator('.inbox-row', {hasText: 'fixture-reviewer approved #42'}).count()) === 0, 'Mark reviewed did not move the item out of Open');
  const saved = JSON.parse(spawnSync(python, ['-c', "import json, sqlite3, sys; db = sqlite3.connect(sys.argv[1]); print(json.dumps([[e['kind'], e['state']] for e in (json.loads(d) for d, in db.execute('SELECT data FROM pull_request_events ORDER BY rowid'))]))", path.join(state, 'data', `pull-requests-${port}.sqlite3`)], {encoding: 'utf8'}).stdout);
  check('Mark reviewed is saved on the server', () => assert.deepEqual(saved, [['checks', 'review'], ['review', 'done']]));

  await page.evaluate(id => selectPane(id), ids.pr);
  // Unresolved review comments on GitHub show as a count on the chip.
  fs.writeFileSync(path.join(fake, 'graphql.json'), JSON.stringify({code: 0, stdout: {data: {repository: {pullRequest: {reviewThreads: {nodes: [{isResolved: false}, {isResolved: true}, {isResolved: false}]}}}}}}));
  answer('pr-example-repo.json', {statusCheckRollup: [run('unit tests', 'COMPLETED', 'FAILURE')], reviewDecision: 'CHANGES_REQUESTED'});
  await until(async () => (await header()).text === '#42 Open Failing Changes requested 2', 'Changes requested and 2 unresolved comments were not shown');
  check('unresolved review comments show as a count on the chip', async () => {});
  assert.match(await chip.locator('.pane-pr-link').getAttribute('title'), /2 unresolved review comments/);
  // Hovering brings × in beside the log button; the chip is wide enough that neither cuts the review state or the count.
  await page.setViewportSize({width: 1920, height: 958});await chip.locator('.pane-pr-link').hover();await pause();
  const fit = await chip.evaluate(node => {const link = node.querySelector('.pane-pr-link');return {cut: link.scrollWidth > link.clientWidth, hide: getComputedStyle(node.querySelector('.pane-pr-hide')).display, log: !node.querySelector('.pane-pr-log').hidden};});
  check('hovering shows × without cutting the review state or comment count short', () => assert.deepEqual(fit, {cut: false, hide: 'grid', log: true}));
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({width, height});await pause();
    seen = await header();
    check(`the chip sits inside the pane header at ${width}px`, () => {assert.ok(seen.inside);assert.equal(seen.overflow, false);});
    await page.screenshot({path: evidence(`pr-chip-changes-${width}.png`)});
  }
  await page.setViewportSize({width: 1440, height: 900});
  answer('pr-example-repo.json', {state: 'MERGED', statusCheckRollup: [run('unit tests', 'COMPLETED', 'FAILURE')]});
  await until(async () => (await header()).text === '#42 Merged', 'Merged was not shown');
  const merged = await chip.getAttribute('data-state');
  check('a merged pull request drops its checks', () => assert.equal(merged, 'merged'));
  const hide = chip.locator('.pane-pr-hide'), hideLabel = await hide.getAttribute('aria-label');
  for (const [width, height] of [[390, 844], [1440, 900]]) {await page.setViewportSize({width, height});await pane.evaluate(node => node.scrollIntoView({block: 'start'}));await pause();await page.screenshot({path: evidence(`pr-chip-merged-${width}.png`)});}
  await hide.click();
  await until(async () => (await pane.locator('.pane-pr').count()) === 0, '× did not hide the merged pull request');
  await pause();await pause();
  const stillHidden = await pane.locator('.pane-pr').count();
  check('× on a merged pull request hides it in this terminal, and it stays hidden', () => {assert.equal(hideLabel, 'Stop showing #42 here');assert.equal(stillHidden, 0);});
  fs.unlinkSync(path.join(fake, 'graphql.json'));
  answer('pr-example-repo.json', {number: 44, title: 'Fixture follow-up', url: 'https://github.com/example-org/example-repo/pull/44', statusCheckRollup: [run('unit tests', 'IN_PROGRESS')]});
  await until(async () => (await header()).text === '#44 Open Pending Awaiting review', 'A new pull request on the branch did not show');
  // A stale open pull request can be put away as well; its × waits for the pane to be hovered or focused, like Stop.
  const openHide = chip.locator('.pane-pr-hide');
  await page.mouse.move(2, 2);await page.evaluate(() => document.activeElement?.blur());
  const shown = {focused: await openHide.isVisible(), label: await openHide.getAttribute('aria-label'),
    resting: await pane.evaluate(node => {node.classList.remove('focused');const display = getComputedStyle(node.querySelector('.pane-pr-hide')).display;node.classList.add('focused');return display;})};
  check('a new pull request on the branch shows again, with × on hover or focus only while it is open', () => assert.deepEqual(shown, {focused: true, label: 'Stop showing #44 here', resting: 'none'}));
  for (const [width, height] of [[390, 844], [1440, 900]]) {await page.setViewportSize({width, height});await pane.evaluate(node => node.scrollIntoView({block: 'start'}));await pane.hover();await pause();await page.screenshot({path: evidence(`pr-chip-open-hide-${width}.png`)});}
  await pane.hover();await openHide.click();
  await until(async () => (await pane.locator('.pane-pr').count()) === 0, '× did not hide the open pull request');
  await pause();await pause();
  const openStaysHidden = await pane.locator('.pane-pr').count();
  check('× on an open pull request hides it in this terminal, and it stays hidden', () => assert.equal(openStaysHidden, 0));
  answer('pr-example-repo.json', null, 4, 'To get started with GitHub CLI, please run:  gh auth login');
  await until(async () => (await pane.locator('.pane-pr').count()) === 0, 'A signed-out gh left the chip up');
  const headerState = await pane.locator('.pane-state').textContent();
  check('a signed-out gh clears the chip without an error in the header', () => assert.equal(headerState, ''));
  // Coming back from GitHub, say after merging there, asks the server to re-check the open panes before the next poll.
  const [recheck] = await Promise.all([page.waitForRequest(request => request.url().endsWith('/api/pull-requests/refresh')), page.evaluate(() => {prRechecked = 0;dispatchEvent(new Event('focus'));})]);
  check('coming back to the desk asks for an early re-check of the open panes', () => assert.ok(JSON.parse(recheck.postData()).ids.includes(ids.pr)));
  check('no page errors', () => assert.deepEqual(errors, []));
  console.log(`PASS: ${results.length} pull request checks`);
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {
  if (browser) await browser.close();
  if (server?.exitCode === null) {const stopped = once(server, 'exit');server.kill('SIGINT');await stopped;}
  if (port) {
    const cleanup = spawnSync(python, ['-c', "from agent_desk.terminal_supervisor import SupervisorClient; import sys; c=SupervisorClient(sys.argv[1],int(sys.argv[2]),start=False); [c.get(s['id']).stop() for s in c.list()]; c.shutdown()", path.join(state, 'data'), String(port)], {cwd: root, env: fixtureEnv, encoding: 'utf8', timeout: 15000});
    if (cleanup.status !== 0) console.error('Fixture cleanup:', cleanup.stderr);
  }
  if (log !== undefined) fs.closeSync(log);
  console.log('Browser fixture:', state);
});
