// Disposable native Windows fixture. No Electron, live profiles, agents or WSL.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {startOwner} = require('../../desktop/windows/owner.cjs');
const os = require('node:os');
const path = require('node:path');
const {stripVTControlCharacters} = require('node:util');
const {setTimeout: delay} = require('node:timers/promises');

async function until(check, description) {
  const deadline = Date.now() + 15000;
  while (!await check()) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for ' + description);
    await delay(50);
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

async function openShell(owner, cwd) {
  const session = await owner.launch({executable: path.join(process.env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe'), args: ['-NoLogo', '-NoProfile', '-NoExit', '-File', 'start.ps1'], cwd,
    env: {FIXTURE_NODE: process.execPath, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, USERPROFILE: cwd,
      TEMP: cwd, TMP: cwd, APPDATA: cwd, LOCALAPPDATA: cwd, POWERSHELL_TELEMETRY_OPTOUT: '1'}
  });
  let output = '', cursor = 0;
  const shell = {pid: session.pid, write: text => session.input(Buffer.from(text).toString('base64')), resize: session.resize};
  async function expect(text) {
    await until(async () => {
      const packet = await session.output(cursor);
      cursor = packet.cursor;
      output += Buffer.from(packet.data, 'base64').toString();
      if (packet.exit_code !== null) throw Error('PowerShell exited early with ' + packet.exit_code);
      return stripVTControlCharacters(output).includes(text);
    }, JSON.stringify(text)).catch(error => {
      console.error(stripVTControlCharacters(output).slice(-500));
      throw error;
    });
    // Output and the next prompt can arrive together. Keep the unread suffix.
    const plain = stripVTControlCharacters(output);
    output = plain.slice(plain.indexOf(text) + text.length);
  }
  async function stop() {
    const code = await session.stop();
    console.log('Stopped shell', shell.pid, 'exit code', code);
    await until(() => !alive(shell.pid), 'PowerShell exit');
  }
  try {
    await expect('fixture-ready');
    console.log('Ready', shell.pid);
    assert.ok(Number.isInteger(shell.pid) && shell.pid > 0 && alive(shell.pid), 'PowerShell started');
  }
  catch (error) { console.error(error.stack); await stop(); throw error; }
  return {shell, session, expect, stop};
}

test('ConPTY handles paths, input, resizing, interruption, cleanup and relaunch', {
  skip: process.platform !== 'win32', timeout: 120000
}, async () => {
  assert.ok(Number(os.release().split('.')[2]) >= 18309, 'ConPTY required');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'Desk café '));
  const owner = startOwner();
  try {
    fs.writeFileSync(path.join(cwd, 'start.ps1'), [
      'Remove-Module PSReadLine -ErrorAction SilentlyContinue',
      'function global:prompt { "fixture-ready> " }'
    ].join('\r\n'));
    const {shell, session, expect, stop} = await openShell(owner, cwd);
    try {
      await shell.write('Split-Path -Leaf $PWD.Path\r');
      await expect(path.basename(cwd));
      // Construct expected output at runtime so echoed input cannot satisfy the check.
      await shell.write('$marker = "café"; "ok-$marker"\r');
      await expect('ok-café');
      await shell.resize(101, 33);
      await shell.write('"size=$([Console]::WindowWidth)x$([Console]::WindowHeight)"\r');
      await expect('size=101x33');
      await shell.write('"waiting-$marker"; Start-Sleep 60\r');
      await expect('waiting-café');
      await shell.write('\x03');
      await expect('fixture-ready');
      await shell.write('"resumed-$marker"\r');
      await expect('resumed-café');
      console.log('Interrupt and resume passed');
      if (process.env.AGENT_DESK_EVIDENCE_DIR) {
        await expect('fixture-ready>');
        // A fresh Electron process and profile must attach to the same PowerShell.
        for (const width of [1280, 600]) {
          await require('./renderer.cjs')(session, process.env.AGENT_DESK_EVIDENCE_DIR, width);
          assert.ok(alive(shell.pid));
        }
      }
    } catch (error) {
      console.error(error.stack);
      throw error;
    } finally { await stop(); }
    console.log('First shell exited after resize and interrupt');
    // Ctrl+C interrupts PowerShell builtins, but native children can outlive the console.
    const pidFile = path.join(cwd, 'child.pid');
    fs.writeFileSync(path.join(cwd, 'child.cjs'), [
      "require('node:fs').writeFileSync('child.pid', String(process.pid));",
      'setTimeout(() => {}, 60000);'
    ].join('\n'));
    const survivor = await openShell(owner, cwd);
    const next = await openShell(owner, cwd);
    let childPid;
    try {
      await next.shell.write('"fresh-$($null -eq $marker)"\r');
      await next.expect('fresh-True');
      await next.expect('fixture-ready>');
      await next.shell.write('& $env:FIXTURE_NODE child.cjs\r');
      // Verify readiness independently of the console's redraws and output buffering.
      await until(() => fs.existsSync(pidFile) && fs.statSync(pidFile).size > 0, 'foreground PID file');
      childPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
      assert.ok(Number.isInteger(childPid) && childPid > 0 && childPid !== next.shell.pid);
      assert.ok(alive(childPid), 'foreground command started');
    } finally { await next.stop(); }
    await until(() => !alive(childPid), 'foreground command exit');
    await survivor.shell.write('"survived-" + (40+2)\r');
    await survivor.expect('survived-42');
    assert.equal(await owner.close(), 0);
    await until(() => !alive(survivor.shell.pid), 'disconnect cleanup');
    console.log('Independent shell survived sibling shutdown and exited on disconnect');
  } catch (error) {
    console.error('Terminal check failed:', error.message);
    throw error;
  } finally { await owner.close(); fs.rmSync(cwd, {recursive: true, force: true, maxRetries: 5}); }
});
