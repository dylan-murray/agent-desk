// Automations is one tab: a table of automations and workflows, filtered by tabs. A row drops down its recent runs; its name opens its own page.
// A workflow step is an automation or a command, chosen in the builder; a command is made and edited from there too.
require('./check-isolated-url.cjs');
const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const withAccounts=require('./accounts-fixture.cjs');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
 const failures=[];
 const check=(name,fn)=>{try{fn();console.log('  PASS  '+name);}catch(error){failures.push(name);console.log('  FAIL  '+name+' :: '+error.message);}};
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],writes=[];await withAccounts(page);page.on('pageerror',e=>errors.push(e.message));
  const role=(id,name,o={})=>({id,name,kind:'watcher',scope:'Fixture scope',instructions:'x',cwd:'/tmp',choice:'claude',mode:'/bin/zsh',...o});
  const agents={roles:[role('r1','Morning triage',{uses:{configs:[{id:'c1',name:'Morning triage'}],schedules:[]}}),role('r2','Release notes')],runs:[],inbox:[]};
  const workflows={configs:[{id:'c1',name:'Morning triage',kind:'automation',role_id:'r1',timeout:3600},{id:'c2',name:'Unit tests',kind:'command',cwd:'/tmp/app',argv:['npm','test'],timeout:600},{id:'c3',name:'Docs site',kind:'app',cwd:'/tmp/app',argv:['serve','{port}'],timeout:3600}],workflows:[],flows:[],executions:[]};
  const now=Date.now()/1000,tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);tomorrow.setHours(9,0,0,0);
  workflows.workflows=[{id:'w1',name:'Morning triage',trigger:'cron',cron:'0 9 * * *',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,enabled:true,next_due:tomorrow/1000,nodes:[{id:'task-1',config_id:'c1',depends_on:[]}]},
   {id:'w2',name:'Pre-merge check',trigger:'manual',timezone:'UTC',enabled:true,next_due:null,nodes:[{id:'task-1',config_id:'c2',depends_on:[]},{id:'task-2',config_id:'c1',depends_on:['task-1']}]}];
  workflows.flows=[{id:'f2',workflow_id:'w2',state:'failed',created:now-3600,finished:now-3500,trigger:'manual'}];
  workflows.executions=[{id:'e1',flow_id:'f2',node_id:'task-1',config_id:'c2',state:'failed',detail:'2 tests failed',created:now-3600,finished:now-3550}];
  let made=0;
  await page.route('**/api/**',route=>{const request=route.request(),path=new URL(request.url()).pathname;
   if(path==='/api/workflows/save-config'){const body=request.postDataJSON();writes.push(['save-config',body]);const config={...body,id:body.id||'made-'+(++made)};workflows.configs.push(config);return route.fulfill({json:config});}
   if(path==='/api/workflows/save'){const body=request.postDataJSON();writes.push(['save',body]);return route.fulfill({json:body});}
   if(path==='/api/workflows/toggle'){const body=request.postDataJSON();writes.push(['toggle',body]);const w=workflows.workflows.find(w=>w.id===body.id);w.enabled=body.enabled;w.next_due=body.enabled?tomorrow/1000:null;return route.fulfill({json:w});}
   if(path==='/api/workflows/run'){writes.push(['run',request.postDataJSON()]);return route.fulfill({json:{started:true}});}
   if(request.method()==='POST'&&!['/api/feedback','/api/editor/pending','/api/terminals/resize'].includes(path)){writes.push([path]);return route.fulfill({status:400,json:{error:'Fixture'}});}
   const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':agents,'/api/workflows':workflows,'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/projects':{projects:[]},'/api/event-bus':{sources:[],events:[],queued:0,capacity:256,policy:''},'/api/coordinators':{coordinators:[]},'/api/skills':{skills:[],harnesses:[]}};
   return route.fulfill({json:data[path]||{}});});
  await page.goto(process.env.AGENT_DESK_TEST_URL);
  const nav=await page.$$eval('#header-nav > button',buttons=>buttons.map(b=>b.textContent.trim()).filter(Boolean));
  check('the header has one Automations tab and no Run & Schedule',()=>assert.deepEqual(nav.map(n=>n.replace(/\s*\d+$/,'')),['Sessions','Automations','Inbox','Skills']));
  await page.locator('#open-workflows').click();
  await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===3);
  const page1=await page.evaluate(()=>({crumb:document.getElementById('breadcrumb').textContent,title:document.querySelector('#workflows-page h1').textContent,scheduler:document.getElementById('workflows-status').textContent,counts:document.getElementById('automation-counts').innerText.replace(/\s+/g,' '),bolt:!!document.querySelector('#workflows-page .page-title .page-tile[data-tint=automations]'),
   intro:document.querySelectorAll('#workflows-page>.special-heading p,#workflows-page>.special-heading .eyebrow').length,tabs:document.querySelectorAll('#automation-tabs,.auto-tab').length,groups:[...document.querySelectorAll('#automation-table .auto-group')].map(g=>[g.querySelector('h2').textContent,g.nextElementSibling.querySelector('.auto-name strong')?.textContent]),columnHeader:document.querySelectorAll('#automation-table .auto-th').length,
   detail:document.getElementById('automation-detail').hidden,actions:[...document.querySelectorAll('#workflows-page>.special-heading .special-actions button')].map(b=>b.textContent.trim()),old:!!document.querySelector('#special-agents-page,#special-roles,#workflow-cards,#schedule-menu,#schedule-rows,#run-configs,#new-run-config,#automation-panel,#workflow-choice')}));
  check('the tab is named Automations',()=>{assert.equal(page1.crumb,'Automations');assert.equal(page1.title,'Automations');});
  check('the heading is the bolt and title with one line of counts under it; the scheduler only speaks up when it needs a restart',()=>{assert.equal(page1.scheduler,'');assert.equal(page1.intro,0);assert.ok(page1.bolt);assert.match(page1.counts,/^2 automations 1 workflow (1 needs a look )?\d on a schedule/);});
  check('one list with no tabs or column header, automations and workflows each under a heading with its count, and no shared map or history under it',()=>{assert.equal(page1.tabs,0);assert.equal(page1.columnHeader,0);assert.deepEqual(page1.groups.map(g=>g[0]),['Automations2','Workflows1']);assert.ok(page1.groups.every(g=>g[1]),'each heading sits over its rows');assert.equal(page1.detail,true);});
  check('the page makes automations and workflows; no cards, panel, schedule table or launch configurations',()=>{assert.deepEqual(page1.actions.slice(-2),['＋ Workflow','＋ New automation']);assert.equal(page1.old,false);});
  await page.screenshot({path:evidence('automations-tab-01-page.png')});
  const headerOf=()=>page.evaluate(()=>{const shown=[...document.querySelectorAll('main>.page')].find(p=>!p.classList.contains('hidden')),h=shown.querySelector('.page-head h1'),tile=shown.querySelector('.page-head .page-tile'),back=shown.querySelector('.page-back');const at=e=>[Math.round(e.getBoundingClientRect().x),Math.round(e.getBoundingClientRect().y)];return {title:h.textContent,size:getComputedStyle(h).fontSize,at:at(h),tile:at(tile),tint:tile.dataset.tint,back:[back.textContent,...at(back)],summary:!!shown.querySelector('.page-head+.page-sum'),glow:getComputedStyle(shown).backgroundImage};});
  const headers=[await headerOf()];
  for(const tab of ['#open-inbox','#open-skills']){await page.locator(tab).click();await page.waitForTimeout(150);headers.push(await headerOf());}
  check('Automations, Inbox and Skills share one header: back link, tinted icon and 24px title in the same place, a summary line, and the same glow behind it',()=>{assert.deepEqual(headers.map(h=>[h.title,h.tint,h.size,h.back[0],h.summary]),[['Automations','automations','24px','← Sessions',true],['Inbox','inbox','24px','← Sessions',true],['Skills','skills','24px','← Sessions',true]]);
   assert.match(headers[0].glow,/radial-gradient/);for(const h of headers.slice(1)){assert.equal(h.glow,headers[0].glow);assert.deepEqual(h.at,headers[0].at);assert.deepEqual(h.tile,headers[0].tile);assert.deepEqual(h.back,headers[0].back);}});
  const searches=await page.evaluate(()=>{const list=document.getElementById('skill-list'),search=document.querySelector('.skill-search').getBoundingClientRect(),bar=document.getElementById('inbox-toolbar').getBoundingClientRect(),rows=document.getElementById('inbox-list').getBoundingClientRect();return {skills:Math.round(search.width)===list.clientWidth&&getComputedStyle(list).paddingRight==='0px',inbox:Math.abs(bar.bottom-rows.top)<1&&Math.abs(bar.width-rows.width)<1};});
  check('Skills search is as wide as the list under it, and Inbox search is a flush bar on top of its list',()=>assert.deepEqual(searches,{skills:true,inbox:true}));
  await page.locator('#skills-page .page-back').click();
  const backed=await page.evaluate(()=>[document.getElementById('agents-page').classList.contains('hidden'),document.getElementById('open-sessions').classList.contains('active')]);
  check('← Sessions goes back to Sessions',()=>assert.deepEqual(backed,[false,true]));
  await page.locator('#open-workflows').click();await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===3);
  const searchHidden=await page.locator('#automation-search-box').isHidden();
  const topCorner=await page.locator('#automation-table>:first-child').evaluate(r=>getComputedStyle(r).borderTopLeftRadius);
  check('a short list has no filter bar, and its first heading keeps the list\'s rounded corner',()=>{assert.equal(searchHidden,true);assert.equal(topCorner,'11px');});

  const rows=page.locator('#automation-table .auto-tr[data-key]'),detail=page.locator('#automation-detail');
  const read=()=>rows.evaluateAll(rs=>rs.map(r=>({name:r.querySelector('.auto-name strong').textContent,kind:r.querySelector('.auto-tile').title,sched:r.querySelector('.c-sched').textContent,next:r.querySelector('.c-next').innerText.replace(/\s+/g,' ').trim(),on:r.querySelector('.auto-switch').getAttribute('aria-checked'),usable:!r.querySelector('.auto-switch').disabled})));
  const table=await read();
  check('each row has its kind, switch, schedule in words and next run',()=>assert.deepEqual(table,[
   {name:'Morning triage',kind:'Watcher',sched:'Daily 09:00',next:table[0].next,on:'true',usable:true},
   {name:'Release notes',kind:'Watcher',sched:'Not scheduled',next:'—',on:'false',usable:false},
   {name:'Pre-merge check',kind:'Workflow',sched:'Run by hand',next:'On demand',on:'false',usable:false}]));
  check('the next run says how long until it, then when',()=>assert.match(table[0].next,/^in \d+[mh] Tomorrow 9:00/));
  const looks=await rows.evaluateAll(rs=>rs.map(r=>({tile:r.querySelector('.auto-tile').dataset.kind,badge:r.querySelector('.auto-badge')?.textContent||'',line:r.querySelector('.auto-line').textContent,last:r.querySelector('.auto-last').innerText.replace(/\s+/g,' '),why:r.querySelector('.auto-why')?.innerText||'',pips:r.querySelectorAll('.auto-pip').length,
    acts:[...r.querySelectorAll('.c-act button')].filter(b=>b.offsetParent).map(b=>b.getAttribute('aria-label')),run:(()=>{const b=r.querySelector('.auto-run');if(!b)return null;const c=getComputedStyle(b);return [c.backgroundColor,c.borderTopColor];})()})));
  check('each row has a kind icon, what it watches or its steps, and its last run',()=>{assert.deepEqual(looks.map(l=>l.tile),['watcher','watcher','workflow']);assert.equal(looks[2].line,'Unit tests → Morning triage');assert.match(looks[2].last,/^Last run \S+ ago · Show run$/);assert.equal(looks[2].why,'Failed at Unit tests: 2 tests failed');assert.equal(looks[1].last,'Never run');assert.ok(looks.every(l=>l.pips===8));});
  check('a failed workflow carries a Failed badge',()=>assert.equal(looks[2].badge,'Failed'));
  await page.locator('#automation-counts .auto-count-filter').click();
  const onlyLook={rows:await rows.locator('.auto-name strong').allTextContents(),pressed:await page.locator('#automation-counts .auto-count-filter').getAttribute('aria-pressed')};
  await page.locator('#automation-counts .auto-count-filter').click();
  const allAgain=await rows.count();
  check('clicking “needs a look” shows only those, and clicking again shows all',()=>{assert.deepEqual(onlyLook,{rows:['Pre-merge check'],pressed:'true'});assert.equal(allAgain,3);});
  check('Run and ⋯ always show on every row, and Run is an outlined button',()=>{assert.deepEqual(looks[0].acts,['Run Morning triage','More for Morning triage']);assert.deepEqual(looks[0].run,['rgba(0, 0, 0, 0)','rgba(57, 135, 229, 0.35)']);});

  // Clicking a row opens it in place: its steps beside its recent runs, its actions along the bottom.
  const flow=rows.filter({hasText:'Pre-merge check'});
  await flow.locator('.auto-line').click();
  const drop={expanded:await flow.getAttribute('aria-expanded'),labels:await page.locator('.auto-drop .auto-panel-label').allInnerTexts(),nodes:await page.locator('.auto-drop .auto-dag-node strong').allTextContents(),runs:await page.locator('.auto-drop .auto-run-row').allInnerTexts(),steps:await page.locator('.auto-drop .run-task').allTextContents(),run:await page.locator('.auto-drop-foot > .button').innerText(),links:await page.locator('.auto-drop-links button').allInnerTexts()};
  check('clicking a row opens its own steps beside its recent runs',()=>{assert.equal(drop.expanded,'true');assert.deepEqual(drop.labels.map(l=>l.toLowerCase()),['steps','recent runs']);assert.deepEqual(drop.nodes,['Unit tests','Morning triage']);assert.equal(drop.runs.length,1);assert.match(drop.runs[0],/^Failed/);assert.deepEqual(drop.steps,['Unit tests']);});
  check('the opened row has Run now and its Edit, Run history and Delete',()=>{assert.match(drop.run,/Run now/);assert.deepEqual(drop.links,['Edit','Run history','Delete']);});
  await page.locator('.auto-drop .auto-run-row .auto-run-when').first().click();
  const expanded={open:await page.locator('.auto-drop .auto-run-row').first().getAttribute('aria-expanded'),facts:await page.locator('.auto-drop .run-detail .run-fact span').allTextContents(),tasks:await page.locator('.auto-drop .run-detail .run-detail-task strong').allTextContents()};
  check('a recent run opens in place to its timing, trigger and each step',()=>{assert.equal(expanded.open,'true');assert.deepEqual(expanded.facts,['Started','Finished','Duration','Trigger']);assert.deepEqual(expanded.tasks,['Unit tests']);});
  await page.screenshot({path:evidence('automations-tab-01b-opened.png')});
  await flow.focus();await page.keyboard.press('Enter');
  const closed={expanded:await flow.getAttribute('aria-expanded'),drops:await page.locator('.auto-drop').count()};
  check('Enter on the row closes it again',()=>assert.deepEqual(closed,{expanded:'false',drops:0}));
  await rows.first().locator('.auto-more-button').click();
  const menu={items:await page.locator('.auto-menu [role=menuitem]').allInnerTexts(),focus:await page.evaluate(()=>document.activeElement.textContent),open:await rows.first().getAttribute('aria-expanded')};
  await page.keyboard.press('Escape');
  const menuClosed={menus:await page.locator('.auto-menu').count(),focus:await page.evaluate(()=>document.activeElement.dataset?.key)};
  check('⋯ opens a menu of Edit, Run history and Delete without opening the row; Escape closes it',()=>{assert.deepEqual(menu.items,['Edit','Run history','Delete']);assert.equal(menu.focus,'Edit');assert.equal(menu.open,'false');assert.deepEqual(menuClosed,{menus:0,focus:'role:r1'});});

  // The row switch pauses what it can, and the row says so.
  await rows.first().locator('.auto-switch').click();
  await page.waitForFunction(()=>document.querySelector('#automation-table .auto-tr[data-key] .c-next').textContent==='Paused');
  const paused=await read();
  check('the row switch pauses its timed schedules only, and the row says Paused',()=>{assert.deepEqual(writes.filter(w=>w[0]==='toggle'),[['toggle',{id:'w1',enabled:false}]]);assert.equal(paused[0].next,'Paused');assert.equal(paused[0].on,'false');});

  // An automation's page: what it watches, every schedule, the workflow it is a step in with itself outlined, and its runs.
  await rows.first().locator('.auto-line').click();await page.locator('.auto-drop-links').getByRole('button',{name:'Run history'}).click();
  const sections=()=>detail.locator('.auto-section').evaluateAll(hs=>hs.filter(h=>h.offsetParent).map(h=>h.textContent));
  const triage={list:await page.locator('#automation-table').isVisible(),name:await detail.locator('h1').innerText(),sections:await sections(),focus:await page.evaluate(()=>document.activeElement.id)};
  check('Run history opens the automation\'s own page in place of the list',()=>{assert.equal(triage.list,false);assert.equal(triage.name,'Morning triage');assert.equal(triage.focus,'automation-back');});
  check('that page is its run history and nothing else; schedules live on its edit page',()=>assert.deepEqual(triage.sections,['Run history']));
  await page.screenshot({path:evidence('automations-tab-01c-automation-page.png')});
  await page.locator('#automation-detail-head').getByRole('button',{name:'Edit',exact:true}).click();
  const own=await page.locator('#special-times .edit-time').allInnerTexts(),used=await page.locator('#special-used').innerText(),add=await page.locator('#special-add-time').textContent();
  check('its edit page lists its own times and, apart, the workflow it is a step of',()=>{assert.deepEqual(own.map(t=>t.replace(/\s+/g,' ').trim()),['Every day at 09:00 Paused Edit ×']);assert.match(used,/Step 2 of\s*Pre-merge check\s*· Run by hand/);assert.equal(add,'＋ Add another time');});
  await page.locator('#special-agent-dialog .close-dialog').click();

  // A workflow's run history.
  await page.locator('#automation-back').click();
  if(await rows.filter({hasText:'Pre-merge check'}).getAttribute('aria-expanded')!=='true')await rows.filter({hasText:'Pre-merge check'}).locator('.auto-line').click();
  await page.locator('.auto-drop-links').getByRole('button',{name:'Run history'}).click();
  const flowPage={name:await detail.locator('h1').innerText(),sections:await sections(),history:await page.locator('#workflow-history .run-row').allInnerTexts()};
  check('a workflow\'s Run history page lists its runs with their steps',()=>{assert.equal(flowPage.name,'Pre-merge check');assert.deepEqual(flowPage.sections,['Run history']);assert.equal(flowPage.history.length,1);assert.match(flowPage.history[0],/Unit tests/);});
  await page.locator('#workflow-history .run-row').click();
  const runOpen=await page.locator('#workflow-history .run-detail').count();
  check('a run in its history opens into its details',()=>assert.equal(runOpen,1));
  await page.screenshot({path:evidence('automations-tab-01d-workflow-page.png')});
  await page.locator('#automation-detail-head').getByRole('button',{name:'Run now',exact:true}).click();
  check('Run now on a workflow\'s page runs the workflow',()=>assert.ok(writes.some(w=>w[0]==='run'&&w[1].id==='w2')));
  await page.locator('#automation-detail-head').getByRole('button',{name:'Edit',exact:true}).click();await page.locator('#schedule-dialog').waitFor();
  const deleteInDialog=await page.locator('#schedule-delete').evaluate(b=>!b.hidden&&b.textContent);
  check('the workflow dialog can delete the workflow',()=>assert.equal(deleteInDialog,'Delete workflow'));
  await page.locator('#schedule-dialog').evaluate(d=>d.close());
  await page.locator('#automation-detail-head').getByRole('button',{name:'Delete',exact:true}).click();
  const confirm=await page.locator('.schedule-delete-dialog[open] h2').textContent();
  check('deleting a workflow asks first',()=>assert.equal(confirm,'Delete workflow?'));
  await page.locator('.schedule-delete-dialog[open] .schedule-delete-cancel').click();
  await page.locator('#automation-back').click();
  const back={list:await page.locator('#automation-table').isVisible(),detail:await detail.isHidden(),focus:await page.evaluate(()=>document.activeElement.dataset?.key)};
  check('Back returns to the list, on the row it came from',()=>assert.deepEqual(back,{list:true,detail:true,focus:'wf:w2'}));
  await page.evaluate(()=>switchPage('agents'));await page.evaluate(()=>switchPage('special-agents'));
  const routed=await page.evaluate(()=>!document.getElementById('workflows-page').classList.contains('hidden')&&document.getElementById('open-workflows').classList.contains('active'));
  check('anything that still opens the old Automations page lands here',()=>assert.ok(routed));
  await page.locator('#new-special-agent').click();
  const automationDialog=await page.locator('#special-agent-dialog').evaluate(d=>d.open);
  check('＋ New automation opens the automation dialog',()=>assert.ok(automationDialog));
  await page.locator('#special-agent-dialog .close-dialog').click();

  // The builder: a step is an automation or a command. Apps aren't offered for new steps.
  await page.locator('#new-workflow').click();
  const step=page.locator('.schedule-task select').first();
  const choices=await step.evaluate(s=>({groups:[...s.querySelectorAll('optgroup')].map(g=>[g.label,[...g.children].map(o=>o.textContent)]),last:s.options[s.options.length-1].textContent,value:s.value}));
  check('steps offer automations and commands, then New command',()=>{assert.deepEqual(choices.groups,[['Automations',['Morning triage','Release notes']],['Commands',['Unit tests']]]);assert.equal(choices.last,'＋ New command…');});
  check('a new workflow starts with the first automation',()=>assert.equal(choices.value,'role:r1'));
  await step.selectOption('new-command');await page.locator('#run-config-dialog').waitFor();
  const dialog=await page.evaluate(()=>({title:document.getElementById('run-config-title').textContent,kind:!!document.getElementById('run-kind'),remove:document.getElementById('run-config-delete').hidden}));
  check('New command asks only for a command',()=>assert.deepEqual(dialog,{title:'New command',kind:false,remove:true}));
  await page.screenshot({path:evidence('automations-tab-02-new-command.png')});
  await page.keyboard.press('Escape');await page.locator('#run-config-dialog').waitFor({state:'hidden'});
  const kept=await step.inputValue();
  check('cancelling New command keeps the step as it was',()=>assert.equal(kept,'role:r1'));
  await step.selectOption('new-command');await page.locator('#run-config-dialog').waitFor();
  await page.locator('#run-name').fill('Lint');await page.locator('#run-cwd').fill('/tmp/app');await page.locator('#run-argv').fill('npm\nrun\nlint');
  await page.locator('#run-config-form button[type=submit]').click();await page.locator('#run-config-dialog').waitFor({state:'hidden'});
  const saved=writes.find(w=>w[0]==='save-config')?.[1];
  const picked=await step.evaluate(s=>s.selectedOptions[0].textContent);
  check('a saved command is a command, and becomes the step',()=>{assert.deepEqual({kind:saved.kind,argv:saved.argv},{kind:'command',argv:['npm','run','lint']});assert.equal(picked,'Lint');});
  const edit=await page.locator('.schedule-task .schedule-task-edit').count();
  check('a command step can be edited from the builder',()=>assert.equal(edit,1));
  await page.locator('.schedule-task .schedule-task-edit').click();await page.locator('#run-config-dialog').waitFor();
  const editing=await page.evaluate(()=>({title:document.getElementById('run-config-title').textContent,name:document.getElementById('run-name').value,remove:!document.getElementById('run-config-delete').hidden}));
  check('Edit command opens it with Delete',()=>assert.deepEqual(editing,{title:'Edit command',name:'Lint',remove:true}));
  await page.keyboard.press('Escape');

  // Saving: an automation step runs through a configuration made for it once, and reused after.
  await page.locator('#schedule-add-task').click();await page.locator('#schedule-add-task').click();
  const steps=page.locator('.schedule-task select');
  await steps.nth(1).selectOption('role:r2');await steps.nth(2).selectOption('role:r1');
  await page.screenshot({path:evidence('automations-tab-03-builder.png')});
  await page.locator('#schedule-name').fill('Morning');await page.locator('#schedule-form button[type=submit]').click();
  await page.locator('#schedule-dialog').waitFor({state:'hidden'});
  const made2=writes.filter(w=>w[0]==='save-config').map(w=>w[1]);
  const workflow=writes.find(w=>w[0]==='save')?.[1];
  check('an automation step gets its configuration on save, once',()=>assert.deepEqual(made2.slice(1).map(c=>[c.kind,c.role_id,c.name]),[['automation','r2','Release notes']]));
  check('the workflow saves each step as the configuration that runs it',()=>assert.deepEqual(workflow.nodes.map(n=>n.config_id),['made-1','made-2','c1']));

  // Narrow.
  await page.setViewportSize({width:390,height:844});
  const overflow=await page.evaluate(()=>{const p=document.getElementById('workflows-page');return p.scrollWidth-p.clientWidth;});
  await page.screenshot({path:evidence('automations-tab-04-narrow.png')});
  check('the tab fits at 390px',()=>assert.ok(overflow<=0,'overflow '+overflow));
  check('no page errors',()=>assert.deepEqual(errors,[]));
 }catch(error){failures.push(error.message);console.log('  FAIL  '+error.stack);}
 finally{await browser.close();}
 if(failures.length){console.log(`FAIL: ${failures.length} automations tab check(s)`);process.exit(1);}
 console.log('PASS: Automations tab: one header tab, heading counts, one list with kind icons, badges, last run lines, run strips, an outlined Run and ⋯ menu on every row, rows that open to their own steps and recent runs, runs that expand in place, a Run history page per automation and workflow (run history, edit, delete), the old page routes here, steps are automations or commands made in the builder, automation steps save through one configuration, 1440 and 390px');
})();
