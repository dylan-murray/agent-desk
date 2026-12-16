'use strict';
const {_electron} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-preview-'));
  const app = await _electron.launch({executablePath: process.argv[2], env: {...process.env,
    USERPROFILE: profile, AGENT_DESK_PROFILE_DIR: path.join(profile, 'profile')}});
  try {
    const page = await app.firstWindow();
    page.on('pageerror', error => console.error(error.message));
    await page.waitForFunction(() => typeof refresh === 'function');
    const id = await page.evaluate(async () => {
      await refresh();
      const data = await terminalRequest('/api/agents');
      selectPane(data.agents[0].id);
      return data.agents[0].id;
    });
    await page.waitForFunction(id => paneViews.get(id)?.term && !paneViews.get(id).restoring, id);
    await page.evaluate(id => paneViews.get(id).term.focus(), id);
    await page.keyboard.type('"installed-" + (20+22)');
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => {
      const buffer = paneViews.get(id).term.buffer.active;
      for (let i=0; i<buffer.length; i++) if (buffer.getLine(i)?.translateToString(true).includes('installed-42')) return true;
    }, id);
    await page.screenshot({path: path.join(process.env.AGENT_DESK_EVIDENCE_DIR, 'installed.png')});
    const second = await page.evaluate(cwd => terminalRequest('/api/terminals/launch', {cwd}), profile);
    assert.notEqual(second.id, id);
    await page.evaluate(id => terminalRequest('/api/terminals/stop', {id}), second.id);
    console.log('PASS: installed preview runs PowerShell and manages a second session');
  } finally {
    await app.evaluate(({dialog}) => {dialog.showMessageBox = async () => ({response: 1});}).catch(() => {});
    await app.close();
    fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5});
  }
})().catch(error => {console.error(error);process.exitCode = 1;});
