'use strict';
// Source-run Electron development workflow: no annotation tool, backend restart with
// surviving terminals, tool pop-out isolation, and quitting after a failed start.
// Disposable profiles, fictional terminals and a stand-in CLI only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {_electron} = require('../../node_modules/playwright');
const {Backend} = require('../src/backend.cjs');
const {managedProcesses} = require('../src/runtime.cjs');
const {profilePaths} = require('../src/profile.cjs');
const root = path.resolve(__dirname, '../..');
const base = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/private/tmp' : os.tmpdir(), 'ad-dev-flow-'));
const evidence = process.env.AGENT_DESK_EVIDENCE_DIR || os.tmpdir();fs.mkdirSync(evidence, {recursive: true});
const python = process.env.AGENT_DESK_PYTHON || execFileSync('/usr/bin/which', ['python3'], {encoding: 'utf8'}).trim();
// The stand-in interpreter fails while BROKEN exists, like a backend edit with a syntax error.
const broken = path.join(base, 'BROKEN'), wrapper = path.join(base, 'python3');
fs.writeFileSync(wrapper, `#!/bin/sh\n[ -e '${broken}' ] && exit 1\nexec '${python}' "$@"\n`, {mode: 0o700});
const skill = path.join(base, 'skills/fixture');fs.mkdirSync(skill, {recursive: true});
fs.copyFileSync(path.join(root, 'tests/fixtures/desktop/tool.py'), path.join(skill, 'tool.py'));
fs.writeFileSync(path.join(skill, 'agent-desk-ui.json'), JSON.stringify({runtime: 'python-http', entrypoint: 'tool.py', title: 'Fixture review', target: 'none', transports: ['unix-http-v1']}));
const launched = new Map();
function launch(name, interpreter = wrapper) {
  const env = {...process.env, AGENT_DESK_DESKTOP_TEST: '1', AGENT_DESK_PYTHON: interpreter, AGENT_DESK_PROFILE_DIR: path.join(base, name),
    AGENT_DESK_SOCKET_ROOT: path.join(base, 's'), AGENT_DESK_TOOL_ROOTS: path.join(base, 'skills')};
  return _electron.launch({executablePath: require('../node_modules/electron'), args: [path.join(root, 'desktop')], env, timeout: 30000}).then(app => {launched.set(app, app.process());return {app, env, profile: profilePaths('', env)};});
}
const menu = (app, label) => app.evaluate(({Menu}, label) => Menu.getApplicationMenu().items[0].submenu.items.find(item => item.label === label).click(), label);
const exited = (app, ms) => new Promise(resolve => {
  if (launched.get(app).exitCode !== null || launched.get(app).signalCode !== null) return resolve(true);
  const timer = setTimeout(() => resolve(false), ms);launched.get(app).once('exit', () => {clearTimeout(timer);resolve(true);});
});
const connected = page => page.waitForFunction(() => document.querySelector('#sync-status')?.textContent.includes('Connected'), null, {timeout: 30000});
const until = async (check, message, ms = 15000) => {for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 100))) if (await check()) return;throw Error(message);};
const alive = pid => {try {process.kill(pid, 0);return true;} catch {return false;}};
async function stubDialogs(app, answer) {
  await app.evaluate(({dialog}, answer) => {global.fixtureDialogs = [];global.fixtureErrors = [];
    dialog.showMessageBox = async (_window, options) => {global.fixtureDialogs.push(options);return {response: answer};};
    dialog.showErrorBox = (title, detail) => global.fixtureErrors.push(title + ': ' + detail);}, answer);
}

// Annotating the desk is for developing it in a browser; the desktop app, Dev included, leaves it out.
const closeMain = app => app.evaluate(({BrowserWindow}) => {
  BrowserWindow.getAllWindows().find(win => win.webContents.getURL().startsWith('agent-desk://app/')).close();
});
async function noAnnotationTool() {
  const {app} = await launch('annotations');
  const page = await app.firstWindow();await connected(page);
  assert.equal(await page.evaluate(() => AGENT_DESK_CONFIG.development), true, 'source runs enable development tools');
  assert.equal(await page.evaluate(() => AGENT_DESK_CONFIG.annotations), false, 'the desktop backend does not offer the annotation tool');
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(await page.locator('annotate-anything').count(), 0, 'no annotation tool in the desktop app');
  await stubDialogs(app, 1);
  if (process.platform === 'linux') await closeMain(app);
  else await menu(app, 'Quit Agent Desk');
  assert.ok(await exited(app, 30000), 'Stop Work and Quit exits');
  console.log('PASS: Agent Desk Dev runs its development tools without the browser-only annotation tool.');
}

async function restartAndPopout() {
  const {app, env, profile} = await launch('workflow');
  let page = await app.firstWindow();await connected(page);
  const manager = new Backend({dataDir: profile.data, source: root, python: 'unused', node: 'unused', env});manager.loadRecord();
  const first = manager.record.pid;
  const project = path.join(base, 'Café fixture');
  fs.mkdirSync(project);
  const terminal = await page.evaluate(cwd => terminalRequest('/api/terminals/launch', {cwd, argv: ['/bin/bash', '--noprofile', '--norc'], name: 'Fictional shell'}), project);
  await page.evaluate(async id => {await refresh();selectPane(id);}, terminal.id);
  const identity = await page.evaluate(() => window.fixtureIdentity = crypto.randomUUID());
  const command = line => page.evaluate(([id, data]) => terminalRequest('/api/terminals/input', {id, data}),
    [terminal.id, Buffer.from(line + '\n').toString('base64')]);
  const expectOutput = text => page.waitForFunction(([id, text]) => {
    const buffer = paneViews.get(id)?.term?.buffer.active;
    if (!buffer) return false;
    for (let i = 0; i < buffer.length; i++) {
      if (buffer.getLine(i)?.translateToString(true).trim() === text) return true;
    }
    return false;
  }, [terminal.id, text], {timeout: 15000}).catch(async error => {
    const lines = await page.evaluate(id => {
      const buffer = paneViews.get(id)?.term?.buffer.active;
      return buffer && Array.from({length: buffer.length}, (_, i) => buffer.getLine(i)?.translateToString(true)).filter(Boolean).slice(-6);
    }, terminal.id);
    console.error('Fictional shell expected', text, 'got', lines);
    throw error;
  });
  // Do not send keystrokes while the PTY or xterm is still initializing.
  await page.waitForFunction(id => {
    const view = paneViews.get(id);
    return view?.term && !view.restoring && view.term.buffer.active.cursorX > 0;
  }, terminal.id, {timeout: 15000});
  await page.evaluate(id => paneViews.get(id).term.focus(), terminal.id);
  await page.keyboard.type('echo "keyboard-$((20+22))"');
  await page.keyboard.press('Enter');
  await expectOutput('keyboard-42');
  // A shell-local variable distinguishes the surviving process from a newly launched shell.
  await command('marker="café"; echo "started-$marker"');
  await expectOutput('started-café');
  await command('basename "$PWD"');
  await expectOutput('Café fixture');
  // Confirm the renderer can reach the surviving terminal before sending any non-replayable input.
  const terminalReady = () => until(async () => page.evaluate(async id => {
    const response = await fetch('/api/agents');
    return response.ok && (await response.json()).agents.some(row => row.id === id && row.exit_code === null);
  }, terminal.id), 'terminal did not reconnect', 30000);
  // Restart Backend loads Python edits without losing the terminal or the document.
  await menu(app, 'Restart Backend');
  await until(async () => {try {manager.record = null;manager.loadRecord();return manager.record.pid !== first && (await manager.status()).sessions.some(row => row.id === terminal.id);} catch {return false;}}, 'backend did not restart under the surviving terminal', 30000);
  await terminalReady();
  await connected(page);
  assert.equal(await page.evaluate(() => window.fixtureIdentity), identity);
  assert.equal(alive(first), false);
  await command('echo "restarted-$marker"');
  await expectOutput('restarted-café');
  // A crash after an edit that breaks the backend: Retry and Quit must not orphan the terminal.
  fs.writeFileSync(broken, '');
  process.kill(manager.record.pid, 'SIGKILL');
  await page.waitForFunction(async () => (await agentDeskDesktop.snapshot()).connection === 'failed', null, {timeout: 30000});
  await stubDialogs(app, 1);
  await menu(app, 'Quit Agent Desk');
  await until(async () => (await app.evaluate(() => global.fixtureDialogs.length)) === 0 && (await page.evaluate(async () => (await agentDeskDesktop.snapshot()).error)) === 'Could not confirm shutdown. Use the Agent Desk menu to recover.', 'quit with a broken backend did not refuse');
  assert.equal(await exited(app, 1000), false, 'Quit never leaves managed work without a backend to stop it');
  assert.ok(managedProcesses(profile).length > 0, 'surviving supervisor is untouched');
  await page.screenshot({path: path.join(evidence, 'agent-desk-dev-broken-backend.png')});
  // Fixing the source and pressing Retry reconnects to the same terminal.
  fs.unlinkSync(broken);
  await page.evaluate(() => agentDeskDesktop.recover('retry'));
  await terminalReady();
  await connected(page);
  assert.equal(await page.evaluate(() => window.fixtureIdentity), identity);
  assert.ok((await page.evaluate(() => terminalRequest('/api/agents'))).agents.some(row => row.id === terminal.id && row.exit_code === null));
  await command('echo "recovered-$marker"');
  await expectOutput('recovered-café');
  // Let the pane own the PTY dimensions, including redraws queued during reconnect.
  const previousCols = await page.evaluate(id => paneViews.get(id).term.cols, terminal.id);
  await app.evaluate(({BrowserWindow}) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setContentSize(win.getContentSize()[0] > 1000 ? 840 : 1160, 700);
  });
  await page.waitForFunction(({id, previousCols}) => {
    const view = paneViews.get(id);
    return view?.term && !view.restoring && view.term.cols !== previousCols;
  }, {id: terminal.id, previousCols}, {timeout: 15000});
  const expectedSize = await page.evaluate(async id => {
    const view = paneViews.get(id);
    await view.queue;
    return view.term.rows + ' ' + view.term.cols;
  }, terminal.id);
  await command('stty size');
  await expectOutput(expectedSize);
  console.log('PASS: Restart Backend and post-edit crash recovery keep the terminal, document and refuse an orphaning Quit.');

  if (process.platform === 'linux') {
    await stubDialogs(app, 0);
    await closeMain(app);
    await until(async () => app.evaluate(() => global.fixtureDialogs.length === 1), 'Missing close confirmation');
    const options = await app.evaluate(() => global.fixtureDialogs[0]);
    assert.deepEqual(options.buttons, ['Cancel', 'Stop Work and Quit']);
    assert.equal(options.defaultId, 0);
    assert.equal(options.cancelId, 0);
    assert.ok(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].isVisible()));
    await command('echo "cancelled-$marker"');
    await expectOutput('cancelled-café');
    await page.screenshot({path: path.join(evidence, 'linux-terminal.png')});
  }

  // Tool pop-out: its own window, its own origin, no desk authority.
  const tool = await page.evaluate(id => terminalRequest('/api/tools/launch', {skill: 'fixture', agent_id: id}), terminal.id);
  await page.evaluate(async tool => {await refreshSkillUIs();openToolOnDesk(tool);}, tool);
  await page.frameLocator('iframe[src^="agent-tool:"]').locator('#send').waitFor({timeout: 15000});
  const library = page.locator('.pane-dock-library');
  assert.equal(await library.getAttribute('title'), 'Open in a new window');
  const [popout] = await Promise.all([app.waitForEvent('window'), library.click()]);
  await popout.locator('#send').waitFor();
  const origin = new URL(await library.getAttribute('href')).origin;
  assert.equal(new URL(popout.url()).origin, origin);
  assert.equal(await popout.title(), 'Fixture review');
  assert.equal(await popout.evaluate(() => typeof window.agentDeskDesktop), 'undefined');
  assert.equal(await popout.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await popout.evaluate(async () => {try {await fetch('agent-desk://app/api/agents');return 'reached';} catch {return 'refused';}}), 'refused');
  await popout.click('#send');await popout.waitForSelector('#result:text("Saved")');
  const windows = () => app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().length);
  const count = await windows();
  await popout.evaluate(() => window.open(location.origin + '/', '_blank'));
  await popout.evaluate(() => {location.href = 'agent-desk://app/';});
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal(await windows(), count, 'tools cannot open windows');
  assert.equal(new URL(popout.url()).origin, origin, 'tools cannot navigate to the desk');
  // Clicking again focuses the same window; reload and close behave normally.
  await library.click();await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(await windows(), count);
  await popout.reload();await popout.locator('#send').waitFor();
  for (const width of [1100, 480]) {
    await app.evaluate(({BrowserWindow}, {width, url}) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL() === url).setSize(width, 700), {width, url: popout.url()});
    await popout.screenshot({path: path.join(evidence, `agent-desk-dev-tool-popout-${width}.png`)});
  }
  await popout.close();
  assert.equal(await windows(), count - 1);
  // A desk-registered window is required: a forged tool address is refused.
  const refused = await page.evaluate(() => agentDeskDesktop.openTool('agent-tool://t' + '0'.repeat(32) + '/').then(() => 'opened', error => error.message));
  assert.match(refused, /no longer running/);
  await page.screenshot({path: path.join(evidence, 'agent-desk-dev-tool-docked.png')});
  console.log('PASS: tool pop-out opens its own origin without desk bridge, IPC, windows or navigation; reload/close/refocus work.');
  await stubDialogs(app, 1);
  if (process.platform === 'linux') await closeMain(app);
  else await menu(app, 'Quit Agent Desk');
  assert.ok(await exited(app, 30000), 'Stop Work and Quit exits');
  assert.deepEqual(managedProcesses(profile), [], 'Stop Work and Quit stopped the reattached supervisor and tool');
}

async function failedStartupQuit() {
  for (const [name, interpreter] of [['exited', wrapper], ['missing', path.join(base, 'missing/python3')]]) {
    if (name === 'exited') fs.writeFileSync(broken, '');
    const {app, profile} = await launch('failed-' + name, interpreter);
    const page = await app.firstWindow();
    await page.waitForFunction(async () => (await agentDeskDesktop.snapshot()).connection === 'failed', null, {timeout: 30000});
    await stubDialogs(app, 2);
    await menu(app, 'Quit Agent Desk');
    assert.ok(await exited(app, 10000), `Quit exits after a ${name} backend start`);
    assert.equal(await app.evaluate(() => 0).catch(() => 'closed'), 'closed');
    assert.deepEqual(managedProcesses(profile), []);
    fs.rmSync(broken, {force: true});
  }
  console.log('PASS: Quit exits when the backend never started and no managed work remains.');
}

(async () => {
  await failedStartupQuit();
  await noAnnotationTool();
  await restartAndPopout();
})().catch(error => {console.error(error);process.exitCode = 1;}).finally(async () => {
  for (const [app, child] of launched) {
    if (launched.get(app).exitCode !== null || launched.get(app).signalCode !== null) continue;
    try { await stubDialogs(app, 1); await menu(app, 'Quit Agent Desk'); } catch { /* window may already be closing */ }
    if (!await exited(app, 10000)) child.kill('SIGKILL');
  }
  if (process.exitCode) setTimeout(() => process.exit(1), 2000).unref();
  console.log('Fixture:', base);
});
