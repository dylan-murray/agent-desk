'use strict';
// Exercise the installed Debian package on a clean machine (the workflow checks the package brings no Node or Python),
// a disposable profile, a fictional shell, and the package's own bundled runtimes.
// Run it as an ordinary user with the bundled Node, under a display (xvfb-run):
//   /usr/lib/agent-desk/resources/runtime/node/bin/node desktop/test/deb.cjs
// With --expect-refused it checks that a modified install refuses to start instead.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const {spawn, spawnSync} = require('node:child_process');
const {Backend} = require('../src/backend.cjs');
const {profilePaths} = require('../src/profile.cjs');
const install = '/usr/lib/agent-desk', executable = '/usr/bin/agent-desk';
const wayland = process.argv.includes('--wayland');
const refused = process.argv.includes('--expect-refused');
const before = process.argv.includes('--before-upgrade'), after = process.argv.includes('--after-upgrade');
const base = before || after ? path.join(os.homedir(), 'ad-upgrade-fixture') : fs.mkdtempSync(path.join(os.tmpdir(), 'ad-deb-'));
const profile = profilePaths(base, {}, true).root, data = path.join(profile, 'data');
if (before) fs.mkdirSync(base, {mode: 0o700});
const saved = path.join(data, 'fixture-workspace.txt');
if (after) {
  assert.equal(fs.readFileSync(saved, 'utf8'), 'Fictional workspace');
  assert.ok(fs.existsSync(path.join(profile, 'runtime/app/old-runtime-fixture.txt')));
}
fs.mkdirSync(data, {recursive: true, mode: 0o700});
const evidence = process.env.AGENT_DESK_EVIDENCE_DIR || base;
// A desktop launcher's PATH: system folders only, as a graphical session gives it.
const env = {HOME: process.env.HOME, USER: process.env.USER, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY,
  SHELL: '/bin/bash', LANG: 'C.UTF-8', PATH: '/usr/local/bin:/usr/bin:/bin', AGENT_DESK_PROFILE_DIR: profile, AGENT_DESK_SOCKET_ROOT: path.join(base, 's')};
if (wayland) {
  for (const key of ['XDG_RUNTIME_DIR', 'WAYLAND_DISPLAY', 'XDG_SESSION_TYPE']) env[key] = process.env[key];
  assert.ok(!env.DISPLAY && env.WAYLAND_DISPLAY);
}
for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
const backend = new Backend({dataDir: data, env, source: 'unused', python: 'unused', node: 'unused'});
const log = fs.openSync(path.join(evidence, 'agent-desk-deb.log'), 'a', 0o600);
const children = [];
const launch = () => {const child = spawn(executable, wayland ? ['--ozone-platform=wayland'] : [], {env, stdio: ['ignore', log, log]});children.push(child);return child;};
const until = async (check, message, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 150))) if (await check()) return;
  throw Error(message);
};
const ready = async child => until(async () => {
  if (child.exitCode != null || child.signalCode) throw Error('App exited with ' + (child.signalCode || child.exitCode));
  try {backend.record = null;backend.loadRecord();await backend.status();return true;} catch {return false;}
}, 'Installed app did not start its backend', 150000);
let token;
async function api(route, payload) {
  const response = await backend.request({path: route, method: payload ? 'POST' : 'GET', body: payload ? JSON.stringify(payload) : undefined,
    headers: {'Content-Type': 'application/json', ...token ? {'X-Agent-Desk-Terminal': token} : {}}});
  const value = JSON.parse(Buffer.from(response.body, 'base64'));
  assert.equal(response.status, 200, route + ': ' + JSON.stringify(value));
  return value;
}
// ELF e_machine: x86-64 is 0x3e, AArch64 is 0xb7.
const machine = file => {const header = Buffer.alloc(20);const fd = fs.openSync(file, 'r');fs.readSync(fd, header, 0, 20, 0);fs.closeSync(fd);
  assert.equal(header.subarray(0, 4).toString('latin1'), '\x7fELF', file + ' is not an ELF executable');return header.readUInt16LE(18);};

async function stopAll() {
  for (const child of children) if (child.exitCode == null && !child.signalCode) child.kill('SIGTERM');
  await Promise.all(children.map(child => child.exitCode != null || child.signalCode ? null : new Promise(resolve => {
    const timer = setTimeout(() => {child.kill('SIGKILL');resolve();}, 5000);child.once('exit', () => {clearTimeout(timer);resolve();});
  })));
}

async function refusedStart() {
  const child = launch();
  await until(() => child.exitCode != null || child.signalCode, 'A modified install kept running', 30000).catch(() => {});
  const text = fs.readFileSync(path.join(evidence, 'agent-desk-deb.log'), 'utf8') + readLogs();
  assert.equal(fs.existsSync(path.join(data, 'desktop-backend.json')) && (() => {try {backend.loadRecord();return true;} catch {return false;}})(), false, 'No backend may start');
  assert.match(text, /changed since installation|not protected|integrity/i, 'The refusal names the problem');
  console.log('PASS: a modified install refuses to start its backend.');
}
function readLogs() {
  const logs = path.join(profile, 'logs');
  return fs.existsSync(logs) ? fs.readdirSync(logs).map(name => {try {return fs.readFileSync(path.join(logs, name), 'utf8');} catch {return '';}}).join('\n') : '';
}

async function main() {
  if (refused) return refusedStart();
  assert.equal(process.getuid() === 0, false, 'Run as an ordinary user');
  const resources = path.join(install, 'resources'), runtime = path.join(resources, 'runtime');
  const manifest = JSON.parse(fs.readFileSync(path.join(runtime, 'manifest.json'), 'utf8'));
  assert.equal(manifest.platform, 'linux');assert.equal(manifest.arch, process.arch);
  const expected = {x64: 0x3e, arm64: 0xb7}[process.arch];
  for (const binary of [path.join(install, 'agent-desk'), path.join(runtime, 'python/bin/python3'), path.join(runtime, 'node/bin/node')])
    assert.equal(machine(fs.realpathSync(binary)), expected, binary + ' must be built for ' + process.arch);
  const owner = spawnSync('/usr/bin/dpkg-query', ['--search', path.join(resources, 'app.asar')], {encoding: 'utf8'});
  assert.match(owner.stdout, /^agent-desk: /, 'dpkg owns the app');
  assert.ok(fs.readFileSync('/usr/share/applications/agent-desk.desktop', 'utf8').includes('Exec=agent-desk'), 'Desktop launcher installed');

  const first = launch();
  await ready(first);
  assert.equal(backend.record.runtime, path.join(profile, 'runtime/app'), 'The backend runs from the verified profile runtime');
  assert.equal(fs.existsSync(path.join(profile, 'runtime/app/old-runtime-fixture.txt')), before);
  if (before) {
    fs.writeFileSync(saved, 'Fictional workspace', {flag: 'wx'});
    await backend.shutdown();
    await stopAll();
    return;
  }
  if (after) {
    assert.equal(fs.readFileSync(saved, 'utf8'), 'Fictional workspace');
    console.log('PASS: upgrade replaced the runtime and preserved profile data.');
  }
  // The backend runs on the bundled Python even where the machine has its own.
  assert.equal(fs.realpathSync('/proc/' + backend.record.pid + '/exe'), fs.realpathSync(path.join(profile, 'runtime/python/bin/python3')));
  const config = await backend.request({path: '/config.js'});
  assert.match(Buffer.from(config.body, 'base64').toString(), /"development": false/);
  // The desktop never serves its token over HTTP; local helpers of the same user read its owner-only file.
  const tokens = fs.readdirSync(data).filter(name => name.startsWith('.terminal-token-'));
  assert.equal(tokens.length, 1, 'One terminal token file: ' + tokens);
  assert.equal(fs.statSync(path.join(data, tokens[0])).mode & 0o077, 0, 'The token file is owner-only');
  token = fs.readFileSync(path.join(data, tokens[0]), 'utf8').trim();
  assert.equal((await backend.request({path: '/api/terminal-auth'})).status, 403, 'Renderers are never handed the token');
  // A fictional shell in a folder with a space and non-ASCII characters.
  const folder = path.join(base, 'Fictional Projekt ü');fs.mkdirSync(folder);
  const terminal = await api('/api/terminals/launch', {cwd: folder, argv: ['/bin/bash', '--noprofile', '--norc'], name: 'Fictional shell'});
  let cursor = 0, screen = '', last = null;
  const read = async () => {const out = last = await api('/api/terminals/output?id=' + encodeURIComponent(terminal.id) + '&cursor=' + cursor);cursor = out.cursor;screen += Buffer.from(out.data, 'base64').toString('utf8');return screen;};
  const why = async () => JSON.stringify({launched: terminal, last: last && {...last, data: undefined}, screen: screen.slice(-400)});
  // Type only once the shell has drawn its prompt.
  await until(async () => (await read()).length > 0, 'Shell printed nothing', 20000).catch(async error => {throw Error(error.message + ': ' + await why());});
  await api('/api/terminals/resize', {id: terminal.id, cols: 101, rows: 33});
  await api('/api/terminals/input', {id: terminal.id, data: Buffer.from('printf "marker:%s:%s\\n" "$(pwd)" "$(stty size)"\r').toString('base64')});
  await until(async () => (await read()).includes('marker:' + folder + ':33 101'), 'Shell did not answer with its folder and size', 20000)
    .catch(async error => {throw Error(error.message + ': ' + await why());});
  console.log('PASS: the installed app starts its bundled backend and runs a fictional shell with input and resize.');

  // Capture only the disposable CI display, never a developer's desktop.
  if (wayland || process.env.AGENT_DESK_CAPTURE_XVFB === '1') {
    await until(() => {
      try { return !!JSON.parse(fs.readFileSync(path.join(profile, 'logs/startup-times.json'), 'utf8')).workspaceReadyAt; }
      catch { return false; }
    }, 'Installed workspace did not render', 30000);
  }
  if (!wayland && process.env.AGENT_DESK_CAPTURE_XVFB === '1') {
    const shot = spawnSync('/usr/bin/scrot', ['--overwrite', path.join(evidence, 'ubuntu-installed.png')], {encoding: 'utf8'});
    assert.equal(shot.status, 0, shot.stderr);
  }
  // A second launch hands over to the first and exits.
  const second = launch();
  await until(() => second.exitCode != null, 'Second launch did not exit', 20000);
  assert.equal(second.exitCode, 0);
  const pid = backend.record.pid;
  assert.equal((await backend.status()).pid, pid);
  // If the app dies, its backend and terminals keep running and a relaunch reattaches.
  first.kill('SIGKILL');await until(() => first.exitCode != null || first.signalCode, 'App did not exit', 20000);
  const third = launch();await ready(third);
  await api('/api/terminals/input', {id: terminal.id, data: Buffer.from('echo "after-reopen"\r').toString('base64')});
  assert.equal((await backend.status()).pid, pid, 'The same backend serves the relaunched app');
  await until(async () => (await read()).includes('after-reopen\r\n'), 'Terminal did not survive relaunching the app', 20000)
    .catch(async error => {throw Error(error.message + ': ' + await why());});
  console.log('PASS: after the app is killed, relaunching reattaches to the same backend and terminal.');
  await api('/api/terminals/stop', {id: terminal.id});
  await backend.shutdown();
  await stopAll();
  console.log('Profile: ' + profile);
}
main().then(() => stopAll()).catch(async error => {
  await stopAll();
  console.error(error.stack || error.message);
  console.error(readLogs().slice(-4000));
  process.exitCode = 1;
});
