const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
 const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const configs=[{id:'cfg-app',name:'Docs preview',kind:'app',cwd:'/tmp'},{id:'cfg-task',name:'Nightly build',kind:'command',cwd:'/tmp'},{id:'cfg-agent',name:'Slack triage',kind:'automation'}];
 const workflows=[{id:'wf-build',name:'Nightly build',trigger:'cron',cron:'0 9 * * 1-5',timezone:'UTC',enabled:true,next_due:200,nodes:[{id:'task-1',config_id:'cfg-task',depends_on:[]}]},
   {id:'wf-triage',name:'Slack triage',trigger:'manual',cron:'',timezone:'UTC',enabled:false,next_due:0,nodes:[{id:'task-1',config_id:'cfg-agent',depends_on:[]}]},
   {id:'wf-preview',name:'Docs preview',trigger:'manual',cron:'',timezone:'UTC',enabled:false,next_due:0,nodes:[{id:'task-1',config_id:'cfg-app',depends_on:[]}]}];
 const flows=[{id:'flow-1',workflow_id:'wf-build',state:'succeeded',created:1757600000,finished:1757600060},
   {id:'flow-2',workflow_id:'wf-build',state:'failed',created:1757500000,finished:1757500090},
   {id:'flow-3',workflow_id:'wf-build',state:'running',created:1757400000},
   {id:'flow-4',workflow_id:'wf-preview',state:'succeeded',created:1757300000}];
 const executions=[{id:'run-1',flow_id:'flow-1',config_id:'cfg-task',node_id:'task-1',state:'succeeded',review_state:'done',created:1757600000,finished:1757600060},
   {id:'run-2',flow_id:'flow-2',config_id:'cfg-task',node_id:'task-1',state:'failed',review_state:'done',created:1757500000,finished:1757500090},
   {id:'run-3',flow_id:'flow-3',config_id:'cfg-task',node_id:'task-1',state:'running',review_state:'done',created:1757400000}];
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':{roles:[],runs:[],inbox:[]},'/api/workflows':{configs,workflows,flows,executions},'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/skill-uis':{uis:[]},'/api/tool-launchers':{launchers:[]},'/api/skills':{skills:[]},'/api/coordinator-events':{tasks:[]}};
  return route.fulfill({json:data[path]||{}});});
 await page.goto(process.env.AGENT_DESK_TEST_URL || 'http://127.0.0.1:4310/');await page.locator('#open-workflows').click();
 // Run history lives on each workflow's own page, not under the list.
 await page.locator('#automation-table .auto-tr[data-key]').first().waitFor();
 assert.equal(await page.locator('#workflow-history').isVisible(),false);
 await page.locator('#automation-table .auto-tr[data-key]').filter({has:page.locator('.auto-name strong',{hasText:'Nightly build'})}).locator('.auto-more-button').click();await page.locator('.auto-menu').getByRole('menuitem',{name:'Run history'}).click();
 await page.waitForFunction(()=>document.querySelectorAll('.run-row').length===3);
 assert.equal(await page.locator('#history-count').innerText(),'3 runs');
 // One aligned row per run: when it started, its steps, how long it took, its status.
 const first=page.locator('.run-row').first();
 assert.match(await first.locator('.run-name strong').innerText(),/\d:\d\d/);
 assert.equal(await first.locator('.run-dot').getAttribute('data-status'),'succeeded');
 assert.deepEqual(await first.locator('.run-task').allInnerTexts(),['Nightly build']);
 assert.equal(await first.locator('.run-task').getAttribute('data-status'),'succeeded');
 assert.equal(await first.locator('.run-when').innerText(),'1m 00s');
 assert.equal(await first.locator('.run-state').innerText(),'Succeeded');
 assert.equal(await first.locator('.run-state').getAttribute('data-status'),'succeeded');
 assert.deepEqual((await page.locator('.run-head span').allInnerTexts()).map(t=>t.toLowerCase()),['started','steps','took','status']);
 assert.equal(await page.locator('#history-workflow, #history-kind').count(),0,'one workflow, so no workflow or type filter');
 // Every row resolves the same column tracks, and the three left-aligned cells start on
 // the same pixel in every row. The status cell is right-aligned, so its x may differ.
 const columns=await page.$$eval('.run-row',rows=>rows.map(row=>({
   tracks:getComputedStyle(row).gridTemplateColumns,
   cells:[...row.children].slice(0,3).map(cell=>Math.round(cell.getBoundingClientRect().x)).join(',')})));
 assert.equal(new Set(columns.map(row=>row.tracks)).size,1,'run rows resolve different column tracks');
 assert.equal(new Set(columns.map(row=>row.cells)).size,1,'run rows do not start their columns on the same pixel');
 assert.equal(columns[0].tracks.split(' ').length,4,'the run table is not four columns');
 await page.locator('.history-heading').scrollIntoViewIfNeeded();await page.screenshot({path:evidence('agentdesk-run-history-after.png')});
 // Filter by status, including one that matches nothing.
 await page.locator('#history-state').selectOption('failed');
 await page.waitForFunction(()=>document.querySelectorAll('.run-row').length===1);
 assert.equal(await page.locator('.run-state').innerText(),'Failed');
 assert.equal(await page.locator('#history-count').innerText(),'1 of 3 runs');
 await page.locator('#history-state').selectOption('blocked');
 await page.waitForFunction(()=>document.getElementById('workflow-history').textContent.includes('No runs match this status.'));
 assert.equal(await page.locator('#history-count').innerText(),'0 of 3 runs');
 await page.locator('#history-state').selectOption('running');
 await page.waitForSelector('.run-cancel');
 // Filters survive the four-second poll.
 await page.waitForTimeout(4500);
 assert.equal(await page.locator('#history-state').inputValue(),'running');
 assert.equal(await page.locator('.run-row').count(),1);
 // Another workflow's page starts unfiltered and shows only its own runs.
 await page.locator('#automation-back').click();await page.locator('#automation-table .auto-tr[data-key]').filter({has:page.locator('.auto-name strong',{hasText:'Docs preview'})}).locator('.auto-more-button').click();await page.locator('.auto-menu').getByRole('menuitem',{name:'Run history'}).click();
 await page.waitForFunction(()=>document.querySelectorAll('.run-row').length===1);
 assert.equal(await page.locator('#history-state').inputValue(),'all');
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.locator('#history-state').isVisible(),true);
 await page.locator('.history-heading').scrollIntoViewIfNeeded();await page.screenshot({path:evidence('agentdesk-run-history-mobile.png')});
 assert.deepEqual(errors,[]);
 console.log('PASS: run history on each workflow\'s page: aligned table, shared column grid, status filter, empty state, counts, poll-stable selection, per-workflow reset, mobile; mocked APIs');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
