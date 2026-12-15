// Exercise the real pane and xterm renderer against a disposable terminal. No HTTP listener.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {_electron} = require('../../node_modules/playwright');
const assets = path.resolve(__dirname, '../../agent_desk/static');
const origin = 'http://127.0.0.1:49276';
const id = 'terminal-fixture';
const agent = {id, terminal_id: id, name: 'PowerShell', project: 'Windows terminal prototype',
  cwd: 'C:/Fixture/Desk café', harness: 'shell', launch_profile: 'shell', source: 'terminal',
  status: 'idle', task: 'Interactive terminal', exit_code: null, events: [], updated: Date.now()/1000};

module.exports = async function render(session, evidence, width) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-conpty-ui-'));
  const errors = [];
  let app;
  try {
    app = await _electron.launch({executablePath: require('../../desktop/node_modules/electron'),
      args: [path.join(__dirname, 'window.cjs')], env: {...process.env, AGENT_DESK_PROFILE_DIR: profile}});
    const page = await app.firstWindow();
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url()), p = url.pathname;
      if (url.origin !== origin) return route.abort();
      if (p === '/config.js') return route.fulfill({contentType: 'application/javascript', body: 'window.AGENT_DESK_CONFIG={development:false};'});
      if (!p.startsWith('/api/')) {
        const file = path.resolve(assets, p === '/' ? 'index.html' : p.slice(1));
        if (!file.startsWith(assets + path.sep) || !fs.existsSync(file)) return route.fulfill({status: 404});
        return route.fulfill({path: file});
      }
      const body = request.postDataJSON() || {};
      if (p === '/api/terminals/output') {
        assert.equal(url.searchParams.get('id'), id);
        return route.fulfill({json: await session.output(Number(url.searchParams.get('cursor')))});
      }
      if (p === '/api/terminals/input' && body.id === id) await session.input(body.data);
      if (p === '/api/terminals/resize' && body.id === id) await session.resize(body.cols, body.rows);
      const data = {'/api/agents': {agents: [agent]}, '/api/terminal-auth': {token: 'fixture', cwd: agent.cwd},
        '/api/feedback': {notes: [], deleted: []}, '/api/skill-uis': {uis: []}, '/api/tool-launchers': {launchers: []},
        '/api/skills': {skills: []}, '/api/special-agents': {roles: [], runs: [], inbox: []}};
      return route.fulfill({json: data[p] || {}});
    });
    await page.goto(origin + '/?poll=1');
    await page.evaluate(async id => {await refresh();selectPane(id);}, id);
    await page.waitForFunction(id => paneViews.get(id)?.term && !paneViews.get(id).restoring, id, {timeout: 15000});
    {
      await app.evaluate(({BrowserWindow}, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 800), width);
      await page.waitForFunction(width => innerWidth === width, width);
      const marker = 'PowerShell ready at ' + width + ' café';
      await page.evaluate(id => paneViews.get(id).term.focus(), id);
      await page.keyboard.type('Clear-Host; "PowerShell ready at " + ' + width + ' + " $marker"');
      await page.keyboard.press('Enter');
      await page.waitForFunction(({id, marker}) => {
        const buffer = paneViews.get(id).term.buffer.active;
        for (let i = 0; i < buffer.length; i++) if (buffer.getLine(i)?.translateToString(true).includes(marker)) return true;
        return false;
      }, {id, marker}, {timeout: 15000});
      await page.screenshot({path: path.join(evidence, 'conpty-' + width + '.png')});
      assert.ok(await page.locator('.xterm').first().isVisible());
    }
    assert.deepEqual(errors, []);
  } finally {
    if (app) await app.close();
    fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5});
  }
};
