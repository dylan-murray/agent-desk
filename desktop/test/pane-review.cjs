'use strict';
// Real desktop renderer, managed review tool and Unix socket bridge. No agent CLI.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {_electron} = require('../../node_modules/playwright');
const {Backend} = require('../src/backend.cjs');
const root = path.resolve(__dirname, '../..');
const fixture = fs.mkdtempSync('/private/tmp/ad-review-');
const profile = path.join(fixture, 'profile'), project = path.join(fixture, 'project');
const python = execFileSync('which', ['python3'], {encoding:'utf8'}).trim();
const env = {...process.env, AGENT_DESK_PROFILE_DIR: profile, AGENT_DESK_SOCKET_ROOT: path.join(fixture,'s'),
  AGENT_DESK_DESKTOP_TEST: '1', AGENT_DESK_TOOL_ROOTS: path.join(root,'agent_desk/plugins'),
  REVIEW_APP_HOME: path.join(fixture,'notes'), GROUND_CONTROL_DATA_DIR: path.join(fixture,'submissions'), REVIEW_APP_USER: 'Fixture'};
let app, manager;
(async () => {
  fs.mkdirSync(project);
  const git = (...args) => execFileSync('git', args, {cwd:project});
  git('init','-q','-b','main');
  const file = path.join(project,'app.py'), received = path.join(fixture,'received.jsonl'), busy = path.join(fixture,'busy');
  fs.writeFileSync(file,'print(1)\n');git('add','app.py');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','Fixture');
  fs.writeFileSync(file,'print(2)\n');fs.writeFileSync(busy,'');
  app = await _electron.launch({executablePath:require('electron'), args:[path.join(root,'desktop')], env});
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.waitForFunction(()=>document.querySelector('#sync-status')?.textContent.includes('Connected'));
  manager = new Backend({dataDir:path.join(profile,'data'), source:root, python, node:process.execPath, env});
  manager.loadRecord();
  const id = await page.evaluate(async payload=>{
    const session = await terminalRequest('/api/terminals/launch',payload);
    await refresh();selectPane(session.id);return session.id;
  },{cwd:project,argv:[python,path.join(root,'tests/fixtures/fake_agent_prompt.py'),received,busy],launch_profile:'claude',name:'Fixture'});
  const pane = page.locator('[data-pane-id="'+id+'"]');
  await pane.hover();await pane.locator('.pane-edit').click();
  await pane.locator('.pane-dock-tab[data-entry="@review"]').click();
  const frame = pane.frameLocator('.pane-dock-frame:not([hidden])');
  await frame.locator('section.file[data-path="app.py"]').waitFor();
  const send = frame.locator('#send');
  assert.match(await send.textContent(),/Send to Claude/i);
  await frame.locator('td.num.new.click[data-n="1"]').first().click();
  await frame.locator('#ctext').fill('Use a named constant');
  await frame.locator('#ctext').press('Meta+Enter');
  await frame.locator('.ct:has-text("Use a named constant")').waitFor();
  await send.click();
  await frame.locator('#send[data-gc="waiting"]').waitFor();
  assert.ok(!fs.existsSync(received));
  const sent = frame.locator('#send[data-gc="sent"]').waitFor();
  fs.unlinkSync(busy);
  await sent;
  const {task} = JSON.parse(fs.readFileSync(received,'utf8').trim());
  const snapshot = JSON.parse(fs.readFileSync(task.match(/snapshot at (\S+\.json)/)[1],'utf8'));
  assert.equal(snapshot.destination.session_id,id);
  assert.deepEqual(snapshot.annotations.map(n=>n.comment),['Use a named constant']);
  console.log('PASS: desktop pane review queued and delivered its note to the correct terminal');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  try{if(manager)await manager.shutdown();}finally{if(app)await app.evaluate(({app})=>app.exit(0));}
});
