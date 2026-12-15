// Disposable native Windows fixture. No Electron, live profiles, agents or WSL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const {stripVTControlCharacters} = require('node:util');
const {setTimeout: delay} = require('node:timers/promises');

async function until(check, description) {
  const deadline = Date.now() + 15000;
  while (!check()) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for ' + description);
    await delay(50);
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

async function openShell(cwd) {
  const pty = require('node-pty');
  const shell = pty.spawn('pwsh.exe', ['-NoLogo', '-NoProfile', '-NoExit', '-File', 'start.ps1'], {
    cwd, cols: 120, rows: 30, useConpty: true,
    env: {FIXTURE_NODE: process.execPath, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, USERPROFILE: cwd,
      TEMP: cwd, TMP: cwd, APPDATA: cwd, LOCALAPPDATA: cwd, POWERSHELL_TELEMETRY_OPTOUT: '1'}
  });
  let output = '', exit;
  shell.onData(chunk => { output += chunk; });
  shell.onExit(result => { exit = result; });
  async function expect(text) {
    await until(() => {
      if (exit) throw Error('PowerShell exited early with ' + exit.exitCode);
      return stripVTControlCharacters(output).includes(text);
    }, JSON.stringify(text)).catch(error => {
      console.error(stripVTControlCharacters(output).slice(-500));
      throw error;
    });
    output = '';
  }
  async function stop() {
    // node-pty's console enumeration can race teardown. Stop this fixture's tree while its root is live.
    if (!exit && alive(shell.pid)) {
      execFileSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(shell.pid), '/T', '/F'], {windowsHide: true});
    }
    await until(() => exit && !alive(shell.pid), 'PowerShell exit');
  }
  try { await expect('fixture-ready'); }
  catch (error) { await stop(); throw error; }
  return {shell, expect, stop};
}

test('ConPTY handles paths, input, resizing, interruption, cleanup and relaunch', {
  skip: process.platform !== 'win32', timeout: 120000
}, async () => {
  assert.ok(Number(os.release().split('.')[2]) >= 18309, 'ConPTY required');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'Desk café '));
  try {
    fs.writeFileSync(path.join(cwd, 'start.ps1'), [
      'Remove-Module PSReadLine -ErrorAction SilentlyContinue',
      'function global:prompt { "fixture-ready> " }'
    ].join('\r\n'));
    const {shell, expect, stop} = await openShell(cwd);
    try {
      shell.write('Split-Path -Leaf $PWD.Path\r');
      await expect(path.basename(cwd));
      // Construct expected output at runtime so echoed input cannot satisfy the check.
      shell.write('$marker = "café"; "ok-$marker"\r');
      await expect('ok-café');
      shell.resize(101, 33);
      shell.write('"size=$([Console]::WindowWidth)x$([Console]::WindowHeight)"\r');
      await expect('size=101x33');
      shell.write('"waiting-$marker"; Start-Sleep 60\r');
      await expect('waiting-café');
      shell.write('\x03');
      await expect('fixture-ready');
      shell.write('"resumed-$marker"\r');
      await expect('resumed-café');
    } finally { await stop(); }
    // A foreground process must leave with its console, even when it is still busy.
    const pidFile = path.join(cwd, 'child.pid');
    fs.writeFileSync(path.join(cwd, 'child.cjs'), [
      "require('node:fs').writeFileSync('child.pid', String(process.pid));",
      "console.log('child-ready');",
      'setTimeout(() => {}, 60000);'
    ].join('\n'));
    const next = await openShell(cwd);
    let childPid;
    try {
      next.shell.write('"fresh-$($null -eq $marker)"\r');
      await next.expect('fresh-True');
      next.shell.write('& $env:FIXTURE_NODE child.cjs\r');
      await next.expect('child-ready');
      childPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      assert.ok(Number.isInteger(childPid) && childPid > 0 && childPid !== next.shell.pid);
      assert.ok(alive(childPid), 'foreground command started');
    } finally { await next.stop(); }
    await until(() => !alive(childPid), 'foreground process exit');
  } finally { fs.rmSync(cwd, {recursive: true, force: true, maxRetries: 5}); }
});
