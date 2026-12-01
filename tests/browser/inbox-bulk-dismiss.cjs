// Inbox items are picked like mail: a box on each row, a select box and menu over the list, and Mark reviewed or Dismiss for everything picked.
const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],writes=[];page.on('pageerror',e=>errors.push(e.message));
 const store={roles:[{id:'watcher',name:'Slack triage',kind:'watcher',scope:'#team',choice:'claude'}],runs:[{id:'broken',role_id:'watcher',state:'failed'}],inbox:[
   {id:'finding-a',role_id:'watcher',event_key:'thread:1',title:'Retry fix reviewed',detail:'Tests passed.',state:'review',created:100,url:''},
   {id:'finding-b',role_id:'watcher',event_key:'thread:2',title:'Docs drift',detail:'Two pages are stale.',state:'review',created:101,url:''},
   {id:'finding-c',role_id:'watcher',event_key:'run:broken',title:'Triage failed',detail:'The run failed.',state:'review',created:99,url:''}]};
 const workflows={configs:[{id:'cfg',name:'Nightly build',kind:'command',cwd:'/tmp'}],workflows:[],flows:[],
   executions:[{id:'run-1',config_id:'cfg',state:'succeeded',review_state:'review',finished:102,created:102,detail:'Build finished.'}]};
 const tasks=[{id:'task-1',controller:'coordinator',task:'Summarize the fixture',result:'All clear.',outcome:'succeeded',acknowledged:false,updated:103,connection:'connected',delivery:'sent',coordinator_harness:'claude'}];
 const agent={id:'waiting',name:'Agent waiting',source:'adapter',status:'needs_input',question:'Choose a repository',project:'Agent Desk',events:[],task:'Prepare a fix',updated:104,harness:'claude'};
 const coordinator={id:'coordinator',name:'Coordinator fixture',source:'adapter',status:'idle',controller:true,exit_code:null,project:'Agent Desk',events:[],task:'Coordinate',updated:104,harness:'claude'};
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname,method=route.request().method();
  if(path==='/api/special-agents/review'){const body=route.request().postDataJSON();writes.push([path,body.id,body.state]);store.inbox.find(item=>item.id===body.id).state=body.state;return route.fulfill({json:{ok:true}});}
  if(path==='/api/workflows/review'){const body=route.request().postDataJSON();writes.push([path,body.id,body.state]);workflows.executions.find(run=>run.id===body.id).review_state=body.state;return route.fulfill({json:{ok:true}});}
  if(path==='/api/coordinator-events/ack'){writes.push([path]);tasks[0].acknowledged=true;return route.fulfill({json:{ok:true}});}
  if(method==='POST'&&!['/api/feedback','/api/editor/pending'].includes(path))writes.push([path]);
  const data={'/api/agents':{agents:[agent,coordinator]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':store,'/api/workflows':workflows,'/api/coordinator-events':{tasks,event_delivery:true,supported_harnesses:['claude']},'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/skill-uis':{uis:[]},'/api/tool-launchers':{launchers:[]},'/api/skills':{skills:[]}};
  return route.fulfill({json:data[path]||{}});});
 const state=()=>page.evaluate(()=>({all:document.getElementById('inbox-select-all').getAttribute('aria-checked'),boxes:document.querySelectorAll('#inbox-list .inbox-pick').length,picked:[...document.querySelectorAll('.inbox-item.picked strong')].map(s=>s.textContent),
   count:document.getElementById('inbox-picked').hidden?null:document.getElementById('inbox-picked-count').textContent,search:!document.querySelector('.inbox-search').hidden}));
 const box=title=>page.locator('.inbox-item',{hasText:title}).locator('.inbox-pick');
 await page.goto(process.env.AGENT_DESK_TEST_URL || 'http://127.0.0.1:4310/');await page.locator('#open-inbox').click();
 await page.waitForFunction(()=>document.querySelectorAll('.inbox-row').length===6);
 assert.equal(await page.locator('#inbox-dismiss-all').count(),0,'the old Dismiss all button is gone');
 // Five of the six open items can be picked; the session waiting on an answer cannot.
 assert.deepEqual(await state(),{all:'false',boxes:5,picked:[],count:null,search:true});
 assert.equal(await page.locator('.inbox-item',{hasText:'Agent waiting'}).locator('.inbox-pick').count(),0);
 await page.screenshot({path:evidence('agentdesk-inbox-bulk-before.png')});
 await box('Docs drift').click();
 assert.deepEqual(await state(),{all:'mixed',boxes:5,picked:['Docs drift'],count:'1 selected',search:false});
 // Picking a box does not open that item.
 assert.notEqual(await page.locator('#inbox-detail h2').textContent(),'Docs drift');
 // Shift-click picks the range between.
 await box('Summarize the fixture').click({modifiers:['Shift']});
 assert.deepEqual((await state()).picked,['Summarize the fixture','Nightly build · succeeded','Docs drift']);
 await page.keyboard.press('Escape');
 assert.deepEqual(await state(),{all:'false',boxes:5,picked:[],count:null,search:true});
 // The menu picks by kind.
 await page.locator('#inbox-select-menu').click();
 const options=await page.locator('#inbox-select-options button').evaluateAll(b=>b.map(x=>[x.textContent,x.disabled]));
 assert.deepEqual(options,[['All5',false],['Needs you1',false],['Ready for review4',false],['None',false]]);
 await page.screenshot({path:evidence('agentdesk-inbox-bulk-menu.png')});
 await page.locator('#inbox-select-options button',{hasText:'Needs you'}).click();
 assert.deepEqual(await state(),{all:'mixed',boxes:5,picked:['Triage failed'],count:'1 selected',search:false});
 assert.equal(await page.locator('#inbox-select-options').isHidden(),true);
 // The select box picks everything, then lets go.
 await page.locator('#inbox-select-all').click();await page.locator('#inbox-select-all').click();
 assert.deepEqual(await state(),{all:'true',boxes:5,picked:['Triage failed','Summarize the fixture','Nightly build · succeeded','Docs drift','Retry fix reviewed'],count:'All 5 in Open',search:false});
 await page.locator('#inbox-picked-dismiss').click();
 assert.equal(await page.locator('.inbox-dismiss-dialog .inbox-dismiss-scope').innerText(),'5 selected items in Open.');
 assert.equal(await page.locator('.inbox-dismiss-confirm').innerText(),'Dismiss 5');
 await page.screenshot({path:evidence('agentdesk-inbox-bulk-dialog.png')});
 await page.locator('.inbox-dismiss-cancel').click();
 await page.waitForFunction(()=>!document.querySelector('.inbox-dismiss-dialog[open]'));
 assert.deepEqual(writes,[]);
 // Search narrows what can be picked, and what was picked.
 await page.locator('#inbox-picked-clear').click();
 await page.locator('#inbox-search').fill('docs drift');
 await page.waitForFunction(()=>document.querySelectorAll('.inbox-row').length===1);
 await page.locator('#inbox-select-all').click();
 assert.equal((await state()).count,'1 selected');
 await page.locator('#inbox-picked-clear').click();await page.locator('#inbox-search').fill('');
 // x picks the item you are on.
 await page.locator('.inbox-row',{hasText:'Retry fix reviewed'}).click();await page.keyboard.press('x');
 assert.deepEqual((await state()).picked,['Retry fix reviewed']);
 await page.locator('#inbox-picked-reviewed').click();
 await page.waitForFunction(()=>document.querySelectorAll('.inbox-row').length===5);
 assert.deepEqual(writes,[['/api/special-agents/review','finding-a','done']]);
 assert.deepEqual(await state(),{all:'false',boxes:4,picked:[],count:null,search:true});
 // Dismiss covers automation, workflow and coordinator items, and never the waiting session.
 await page.locator('#inbox-select-all').click();await page.locator('#inbox-picked-dismiss').click();await page.locator('.inbox-dismiss-confirm').click();
 await page.waitForFunction(()=>!document.querySelector('.inbox-dismiss-dialog[open]'));
 await page.waitForFunction(()=>document.querySelectorAll('.inbox-row').length===1);
 assert.deepEqual(writes.slice(1).map(w=>w.join(' ')).sort(),['/api/coordinator-events/ack','/api/special-agents/review finding-b dismissed','/api/special-agents/review finding-c dismissed','/api/workflows/review run-1 dismissed']);
 assert.match(await page.locator('.inbox-row').innerText(),/Agent waiting/);
 assert.deepEqual(await state(),{all:'false',boxes:0,picked:[],count:null,search:true});
 assert.equal(await page.locator('#inbox-select').isHidden(),true);
 await page.locator('[data-inbox-filter=history]').click();
 await page.waitForFunction(()=>document.querySelectorAll('.inbox-row').length===5);
 assert.equal(await page.locator('#inbox-list .inbox-pick').count(),0);
 await page.screenshot({path:evidence('agentdesk-inbox-bulk-after.png')});
 // Reopening one item makes it pickable again; changing filter lets go of picks.
 await page.locator('.inbox-row',{hasText:'Docs drift'}).click();await page.locator('[data-inbox-action=review]').click();
 await page.locator('[data-inbox-filter=open]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#inbox-list .inbox-pick').length===1);
 await box('Docs drift').click();await page.locator('[data-inbox-filter=review]').click();await page.locator('[data-inbox-filter=open]').click();
 assert.deepEqual((await state()).picked,[]);
 await page.setViewportSize({width:390,height:844});await box('Docs drift').click();
 const narrow=await page.evaluate(()=>{const bar=document.getElementById('inbox-toolbar').getBoundingClientRect();return {over:document.documentElement.scrollWidth-innerWidth,fits:[...document.querySelectorAll('#inbox-picked button')].every(b=>b.getBoundingClientRect().right<=bar.right)};});
 assert.deepEqual(narrow,{over:0,fits:true});
 assert.deepEqual(errors,[]);
 console.log('PASS: pick boxes on dismissable rows only, Shift-click range, x, Esc, select menu by kind, select-all box, Mark reviewed and Dismiss (confirmed, all three sources), search and filter narrow picks, History has none, 390px; mocked APIs');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
