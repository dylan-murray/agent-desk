// The bundled code review's Send button carries the send's state: a spinner while sending, a red mark with the
// reason on hover when the agent refuses, a check once delivered, and no status text beside the branch. The
// bar stays whole from a wide pane down to 390px, and pressing Send again delivers the same round, once.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const {once} = require('node:events');
const {spawn, execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const evidence = require('./evidence.cjs');
const root = path.resolve(__dirname, '../..'), state = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-browser-review-send-failed-'));
const python = process.env.AGENT_DESK_TEST_PYTHON || 'python3';
const REFUSED = 'Agent Desk refused the review: the fixture agent is not taking reviews yet';
let server, browser;
(async () => {
  const project = path.join(state, 'project');fs.mkdirSync(project);
  const git = (...args) => execFileSync('git', args, {cwd: project, env: {...process.env, GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.com', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.com'}});
  git('init', '-q', '-b', 'main');fs.writeFileSync(path.join(project, 'app.py'), 'def greet(name):\n    return "hello " + name\n');
  git('add', '.');git('commit', '-q', '-m', 'Fixture');
  fs.writeFileSync(path.join(project, 'app.py'), 'def greet(name):\n    return f"hello {name}"\n');
  // The stand-in bridge refuses until the agent is "ready", then acknowledges and logs each delivery.
  const ready = path.join(state, 'ready'), delivered = path.join(state, 'delivered.log'), bridge = path.join(state, 'bridge.py');
  fs.writeFileSync(bridge, `import json, os, sys
event = json.load(sys.stdin)
if not os.path.exists(${JSON.stringify(ready)}):
    sys.exit(${JSON.stringify(REFUSED)})
with open(${JSON.stringify(delivered)}, 'a') as log:
    log.write(event['submission_id'] + '\\n')
print(json.dumps({'accepted': True, 'submission_id': event['submission_id'], 'session_id': event['destination']['session_id']}))
`);
  const env = {...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('AGENT_DESK_'))),
    REVIEW_APP_HOME: path.join(state, 'notes'), GROUND_CONTROL_DATA_DIR: path.join(state, 'submissions'), REVIEW_APP_USER: 'Fixture reviewer'};
  const app = path.join(root, 'agent_desk/plugins/code-review/review_app.py');
  const notes = execFileSync(python, [app, project, '--notes-path'], {env, encoding: 'utf8'}).trim();
  fs.mkdirSync(path.dirname(notes), {recursive: true});
  fs.writeFileSync(notes, JSON.stringify({repo: project, round: 0, annotations: [{kind: 'line', file: 'app.py', comment: 'Fixture note', author: 'Fixture reviewer',
    side: 'new', start: 2, end: 2, suggestion: null, id: 1, created: '2026-12-03 21:00:00', status: 'open', quote: '    return f"hello {name}"'}]}));
  const reservation = net.createServer();reservation.listen(0, '127.0.0.1');await once(reservation, 'listening');
  const port = reservation.address().port;await new Promise(resolve => reservation.close(resolve));
  server = spawn(python, [app, project, '--port', String(port), '--no-browser', '--session-id', 'terminal-fixture', '--agent-name', 'Claude',
    '--feedback-adapter', 'command', '--feedback-command', JSON.stringify([python, bridge])], {env, stdio: 'ignore'});
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) {try {if ((await fetch(base)).ok) break;} catch {}await new Promise(resolve => setTimeout(resolve, 100));}

  browser = await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
  const page = await browser.newPage({viewport: {width: 900, height: 600}}), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);await page.waitForSelector('#send');
  const send = page.locator('#send');
  await send.click();
  await page.waitForSelector('#send[data-gc="sending"]', {timeout: 5000});
  assert.ok(await send.isDisabled(), 'a send in progress cannot be pressed twice');
  await page.screenshot({path: evidence('review-send-sending.png'), clip: await send.boundingBox().then(b => ({x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16}))});
  await page.waitForSelector('#send[data-gc="failed"]', {timeout: 15000});
  assert.equal(await send.getAttribute('title'), REFUSED + ' Feedback is saved. Press to send again.', 'the reason is on the button');
  assert.match(await send.getAttribute('aria-label'), /Not sent: Agent Desk refused the review/);
  assert.ok(await send.isEnabled(), 'a failed send can be pressed again');
  const status = await page.locator('#gc-status').boundingBox();
  assert.ok(!status || status.width <= 1, 'no status text beside the branch; it is only announced to screen readers');
  assert.equal(await page.locator('#bar').getByText('Copy prompt').count(), 0, 'no copy-and-paste fallback: Send is the way to deliver');
  assert.equal(fs.existsSync(delivered), false);
  for (const width of [900, 760, 600, 520, 440, 390]) {
    await page.setViewportSize({width, height: 600});await page.waitForTimeout(150);
    const [opinion, send] = await Promise.all(['#codex', '#send'].map(s => page.locator(s).boundingBox()));
    assert.ok(send.x + send.width <= width && opinion.x + opinion.width <= send.x, `Second opinion and Send stay whole and inside the bar at ${width}px`);
    if (width === 600 || width === 390) await page.locator('#bar').screenshot({path: evidence(`review-send-failed-${width}.png`)});
  }

  fs.writeFileSync(ready, '');
  await send.click();
  await page.waitForSelector('#send[data-gc="sent"]', {timeout: 15000});
  await send.screenshot({path: evidence('review-send-sent.png')});
  const sent = fs.readFileSync(delivered, 'utf8').trim().split('\n');
  assert.equal(sent.length, 1, 'pressing Send again delivers the refused submission');
  assert.equal(JSON.parse(fs.readFileSync(notes, 'utf8')).submission, 1, 'a resend is the same round, not a new one');
  await page.waitForFunction(() => !document.getElementById('send').dataset.gc, null, {timeout: 5000});
  assert.equal(await send.getAttribute('title'), 'Send the open notes to Claude', 'the check fades back to a plain Send');
  await send.click();await page.waitForSelector('#send[data-gc="sent"]', {timeout: 15000});
  assert.deepEqual(fs.readFileSync(delivered, 'utf8').trim().split('\n'), sent, 'a delivered submission is not sent twice');
  await page.locator('#bar').screenshot({path: evidence('review-send-failed-resent.png')});
  assert.deepEqual(errors, []);
  console.log('PASS: review send: spinner, red mark with the reason, check; no status text or copy fallback; 900 to 390px; Send again delivers the same round once');
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {
  if (browser) await browser.close();
  if (server?.exitCode === null) {const stopped = once(server, 'exit');server.kill('SIGINT');await stopped;}
  console.log('Browser fixture:', state);
});
