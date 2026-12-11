// Real backend, real PTYs, the real review bridge: Send to a pane whose agent is mid-turn waits with a spinner,
// says why on hover, and turns into a check when the desk types it in once the prompt is free. A queued send
// whose pane goes away before then turns red with the desk's reason instead of claiming it was sent.
// The agents are tests/fixtures/fake_agent_prompt.py, held mid-turn by a file.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {once} = require('node:events');
const {spawn, execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const evidence = require('./evidence.cjs');
const root = path.resolve(__dirname, '../..');
const python = process.env.AGENT_DESK_TEST_PYTHON || 'python3';
const until = async (fn, ms, what) => {const end = Date.now() + ms;while (Date.now() < end) {if (await fn()) return;await new Promise(r => setTimeout(r, 150));}throw Error('Timed out waiting for ' + what);};
const freePort = async () => {const s = net.createServer();s.listen(0, '127.0.0.1');await once(s, 'listening');const port = s.address().port;await new Promise(r => s.close(r));return port;};
let desk, browser;const reviews = [];
(async () => {
  const state = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ad-browser-review-send-waiting-')));
  const port = await freePort();assert.notEqual(port, 4310);
  const base = `http://127.0.0.1:${port}/`, log = fs.openSync(path.join(state, 'server.log'), 'a');
  const env = {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('AGENT_DESK_'))), AGENT_DESK_DATA_DIR: state, SHELL: '/bin/sh'};
  desk = spawn(python, ['-m', 'agent_desk', '--port', String(port)], {cwd: root, env, stdio: ['ignore', log, log]});
  let token;
  await until(async () => {if (desk.exitCode !== null) throw Error(fs.readFileSync(path.join(state, 'server.log'), 'utf8'));try {if (!(await fetch(base + 'config.js')).ok) return false;token = fs.readFileSync(path.join(state, `.terminal-token-${port}`), 'utf8').trim();return true;} catch {return false;}}, 20000, 'the desk');
  const api = async (route, payload) => {const r = await fetch(base + route, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Agent-Desk-Terminal': token}, body: JSON.stringify(payload)});const v = await r.json();assert.ok(r.ok, JSON.stringify(v));return v;};

  const project = path.join(state, 'project');fs.mkdirSync(project);
  const git = (...args) => execFileSync('git', args, {cwd: project, env: {...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com'}});
  git('init', '-q', '-b', 'main');fs.writeFileSync(path.join(project, 'app.py'), 'def greet(name):\n    return "hello " + name\n');
  git('add', '.');git('commit', '-q', '-m', 'Fixture');
  fs.writeFileSync(path.join(project, 'app.py'), 'def greet(name):\n    return f"hello {name}"\n');
  const app = path.join(root, 'agent_desk/plugins/code-review/review_app.py');
  browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
  const errors = [];

  // One busy agent and its review, each with its own notes, through the bridge the desk itself uses.
  async function busyPane(label) {
    const received = path.join(state, `${label}-received.jsonl`), busy = path.join(state, `${label}-busy`);
    fs.writeFileSync(busy, '');
    const agent = await api('api/terminals/launch', {cwd: project, argv: [python, path.join(root, 'tests/fixtures/fake_agent_prompt.py'), received, busy], launch_profile: 'claude', name: `Fixture ${label}`});
    const reviewEnv = {...env, REVIEW_APP_HOME: path.join(state, `${label}-notes`), GROUND_CONTROL_DATA_DIR: path.join(state, `${label}-submissions`), REVIEW_APP_USER: 'Fixture reviewer'};
    const notes = execFileSync(python, [app, project, '--notes-path', '--session-id', agent.id], {env: reviewEnv, encoding: 'utf8'}).trim();
    fs.mkdirSync(path.dirname(notes), {recursive: true});
    fs.writeFileSync(notes, JSON.stringify({repo: project, round: 0, annotations: [{kind: 'line', file: 'app.py', comment: `Fixture note for ${label}`, author: 'Fixture reviewer',
      side: 'new', start: 2, end: 2, suggestion: null, id: 1, created: '2026-12-03 21:00:00', status: 'open', quote: '    return f"hello {name}"'}]}));
    const reviewPort = await freePort();
    const review = spawn(python, [app, project, '--port', String(reviewPort), '--no-browser', '--session-id', agent.id, '--agent-name', 'Claude',
      '--feedback-adapter', 'command', '--feedback-command', JSON.stringify([python, path.join(root, 'scripts/review_bridge.py'), base])], {env: reviewEnv, stdio: 'ignore'});
    reviews.push(review);
    await until(async () => {try {return (await fetch(`http://127.0.0.1:${reviewPort}/`)).ok;} catch {return false;}}, 10000, 'the review');
    const page = await browser.newPage({viewport: {width: 900, height: 600}});
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${reviewPort}/`);await page.waitForSelector('#send');
    const tasks = () => fs.existsSync(received) ? fs.readFileSync(received, 'utf8').trim().split('\n').map(line => JSON.parse(line).task) : [];
    return {agent, page, busy, tasks, send: page.locator('#send')};
  }

  const first = await busyPane('first');
  await first.send.click();
  await first.page.waitForSelector('#send[data-gc="waiting"]', {timeout: 15000});
  assert.match(await first.send.getAttribute('title'), /^Waiting for Claude to finish its turn\. Your feedback goes in as soon as its prompt is free\.$/);
  assert.ok(await first.send.isDisabled(), 'a send that is waiting cannot be pressed again');
  await first.send.click({force: true});
  await first.page.waitForTimeout(4000);
  assert.deepEqual(first.tasks(), [], 'nothing is typed while the agent is mid-turn');
  assert.equal(await first.send.getAttribute('data-gc'), 'waiting', 'still waiting, not claiming it was sent');
  await first.send.screenshot({path: evidence('review-send-waiting.png')});
  // A status check that fails does not end the wait: the ones after it still see the delivery.
  let failedOnce = false;
  await first.page.route('**/_ground-control/status', route => {if (failedOnce) return route.continue();failedOnce = true;return route.abort();});
  await until(() => failedOnce, 10000, 'a status check to fail');
  fs.unlinkSync(first.busy);
  await until(() => first.tasks().length === 1, 15000, 'the desk to type the feedback in');
  await first.page.waitForTimeout(3000);
  assert.equal(first.tasks().length, 1, 'a press while it waited delivered nothing more');
  assert.match(first.tasks()[0], /^Code review feedback [0-9a-f]{12}\. Read the exact saved JSON snapshot/);
  await first.page.waitForSelector('#send[data-gc="sent"]', {timeout: 10000});
  await first.send.screenshot({path: evidence('review-send-waiting-delivered.png')});
  await first.page.waitForFunction(() => !document.getElementById('send').dataset.gc, null, {timeout: 6000});
  assert.ok(await first.send.isEnabled());

  const second = await busyPane('second');
  await second.send.click();
  await second.page.waitForSelector('#send[data-gc="waiting"]', {timeout: 15000});
  await api('api/terminals/stop', {id: second.agent.id});
  await second.page.waitForSelector('#send[data-gc="failed"]', {timeout: 20000});
  const why = await second.send.getAttribute('title');
  assert.match(why, /Feedback is saved\. Press to send again\.$/);
  assert.doesNotMatch(why, /Waiting/);
  assert.ok(await second.send.isEnabled(), 'a send that failed while it waited can be pressed again');
  await second.send.screenshot({path: evidence('review-send-waiting-failed.png')});
  assert.deepEqual(second.tasks(), []);
  assert.deepEqual(errors, []);
  console.log('PASS: review send to a busy agent: spinner with the reason while waiting, check once the desk types it in, red with the desk\'s reason when the pane goes away first');
  console.log('  failed reason:', why);
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {
  if (browser) await browser.close();
  for (const review of reviews) if (review.exitCode === null) {const stopped = once(review, 'exit');review.kill('SIGINT');await stopped;}
  if (desk?.exitCode === null) {const stopped = once(desk, 'exit');desk.kill('SIGINT');await Promise.race([stopped, new Promise(r => setTimeout(r, 5000))]);if (desk.exitCode === null) desk.kill('SIGKILL');}
});
