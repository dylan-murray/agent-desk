const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const withAccounts=require('./accounts-fixture.cjs');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
 const page=await browser.newPage({viewport:{width:1500,height:1000}}),errors=[],writes=[];await withAccounts(page);page.on('pageerror',e=>errors.push(e.message));
 const now=Math.floor(Date.now()/1000);
 const store={roles:[
   {id:'r1',name:'Slack triage',kind:'watcher',scope:'#demo-alerts, #demo-builds, #demo-releases, #demo-questions — exclude #demo-chatter, #demo-offtopic and any DM threads, ignore anything already linked to an issue, and skip messages older than seven days',instructions:'x',cwd:'/tmp',choice:'claude',mode:'/bin/zsh'},
   {id:'r2',name:'DEMO-123 sample-data reconciliation',kind:'researcher',scope:'example-api repository',instructions:'x',cwd:'/tmp',choice:'codex',mode:'/bin/zsh'},
   {id:'r3',name:'Docs drift fixer',kind:'fixer',scope:'docs/ and README.md',instructions:'x',cwd:'/tmp',choice:'claude-personal',mode:'/bin/zsh',
    uses:{configs:[{id:'c3',name:'Docs drift fixer'}],schedules:[{id:'w1',name:'Nightly docs',trigger:'cron',cron:'0 9 * * 1-5',timezone:'UTC',enabled:true,others:0},{id:'w2',name:'Release prep',trigger:'manual',enabled:true,others:2}]}},
   {id:'r4',name:'Flaky test watcher',kind:'watcher',scope:'CI on main',instructions:'x',cwd:'/tmp',choice:'claude',mode:'/bin/zsh'}],
  runs:[{id:'run1',role_id:'r1',terminal_id:'t1',state:'review',detail:'Found 3 threads that need a reply.',created:now-7200},
        {id:'run2',role_id:'r2',terminal_id:null,state:'blocked',detail:'Needs repository access.',created:now-600},
        {id:'run4',role_id:'r4',terminal_id:'t4',state:'running',created:now-120}],
  inbox:[{id:'i2',role_id:'r2',event_key:'run:run2',title:'Reconciliation blocked',detail:'Needs repository access.',url:'',state:'review',created:now-600}]};
 let refuse=false;const bodies=[];
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path==='/api/special-agents/delete'){const body=route.request().postDataJSON();writes.push(body.id);bodies.push(body);
   if(refuse)return route.fulfill({status:400,json:{error:'Workflows still use this automation (Nightly build). Delete it from Automations to remove those too.'}});
   store.roles=store.roles.filter(role=>role.id!==body.id);return route.fulfill({json:{deleted:body.id}});}
  if(route.request().method()==='POST'&&!['/api/feedback','/api/editor/pending'].includes(path))writes.push(path);
  const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':store,'/api/workflows':{configs:[],workflows:[],flows:[],executions:[]},'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/skill-uis':{uis:[]},'/api/tool-launchers':{launchers:[]},'/api/skills':{skills:[]},'/api/coordinator-events':{tasks:[]}};
  return route.fulfill({json:data[path]||{}});});
 await page.goto(process.env.AGENT_DESK_TEST_URL || 'http://127.0.0.1:4310/');await page.locator('#open-workflows').click();
 const rows=page.locator('#automation-table .auto-tr[data-key]'),panel=page.locator('#automation-detail');
 await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===4);
 const first=rows.first();
 const openPage=async row=>{await row.locator('.auto-more-button').click();await page.locator('.auto-menu').getByRole('menuitem',{name:'Run history'}).click();await panel.locator('h1').waitFor();};
 // A row reads left to right: its kind icon, name with a badge, what it watches and its last run, schedule, next run, its runs, Run and ⋯, then its switch.
 assert.equal(await first.locator('.auto-name strong').innerText(),'Slack triage');
 assert.equal(await first.locator('.auto-tile').getAttribute('title'),'Watcher');
 assert.equal(await first.locator('.auto-badge').getAttribute('data-tone'),'review');
 assert.equal(await first.locator('.auto-badge').innerText(),'Report ready');
 assert.equal(await first.locator('.auto-last-when').innerText(),'Last run 2h ago');
 assert.equal(await first.locator('.c-sched').innerText(),'Not scheduled');
 assert.equal(await first.locator('.auto-switch').isDisabled(),true,'nothing scheduled, so nothing to pause');
 assert.equal(await first.locator('.auto-run').innerText(),'Run');
 assert.equal(await first.locator('.auto-more-button').isVisible(),true,'⋯ always shows');
 assert.deepEqual(await first.locator('.auto-run').evaluate(b=>[getComputedStyle(b).backgroundColor,getComputedStyle(b).borderTopColor,getComputedStyle(b.querySelector('svg')).stroke]),['rgba(0, 0, 0, 0)','rgba(57, 135, 229, 0.35)','rgb(127, 176, 239)'],'Run is an outlined blue button');
 const scheduled=rows.nth(2),running=rows.nth(3);
 assert.equal(await scheduled.locator('.c-sched').innerText(),'2 times · all on');
 assert.equal(await scheduled.locator('.auto-switch').getAttribute('aria-checked'),'true');
 // A running row shows a stopwatch in Run's place, ticking, and Open on hover; its accessible name says both.
 const live=running.locator('.auto-run');
 assert.match(await live.innerText(),/^\d+:\d\d$/);
 assert.match(await live.getAttribute('aria-label'),/^Open session, running \d+:\d\d$/);
 const before=await live.locator('.auto-live-time').innerText();
 await page.waitForFunction(([el,was])=>el.textContent!==was,[await live.locator('.auto-live-time').elementHandle(),before],{timeout:3000});
 assert.equal(await live.locator('.auto-spinner').evaluate(s=>getComputedStyle(s).width),'12px','the spinner is never squeezed');
 await live.hover();assert.equal(await live.innerText(),'Open');await page.mouse.move(0,0);
 // It is no wider than Run, so a running row keeps the same layout: clear of the run strip, inside its column, its content inside it.
 assert.equal(await live.evaluate(b=>b.scrollWidth<=b.clientWidth),true,'the stopwatch fits inside its button');
 for(const width of [1920,1500,1200,900]){await page.setViewportSize({width,height:1000});
  const gap=await running.evaluate(r=>{const strip=r.querySelector('.auto-strip'),b=r.querySelector('.auto-run').getBoundingClientRect(),cell=r.querySelector('.c-act').getBoundingClientRect();
   return {strip:strip&&getComputedStyle(strip).display!=='none'?b.left-strip.getBoundingClientRect().right:null,cell:Math.min(b.left-cell.left,cell.right-b.right)};});
  assert.ok(gap.cell>=0,`at ${width}px Open spills ${-gap.cell}px out of its column`);if(gap.strip!==null)assert.ok(gap.strip>=0,`at ${width}px Open covers ${-gap.strip}px of the run strip`);}
 await page.setViewportSize({width:1500,height:1000});
 assert.equal(await rows.nth(1).locator('.auto-badge').getAttribute('data-tone'),'problem');
 // Opening the row shows what it watches and its last report.
 await first.locator('.auto-line').click();
 assert.equal(await page.locator('.auto-drop .auto-scope').innerText(),store.roles[0].scope);
 assert.equal(await page.locator('.auto-drop .auto-report').innerText(),'Found 3 threads that need a reply.');
 // However long its report, recent runs keep room for a whole run line: no duration hangs past the panel.
 await page.setViewportSize({width:1920,height:1000});
 await page.locator('.auto-drop .auto-report span').evaluate(s=>{s.textContent='A fixture report that runs on and on. '.repeat(12);});
 const spill=await page.locator('.auto-drop').evaluate(d=>Math.max(...[...d.querySelectorAll('.auto-run-took')].map(t=>t.getBoundingClientRect().right-d.getBoundingClientRect().right)));
 assert.ok(spill<=0,`a run's duration sits ${spill}px past the panel`);
 await page.setViewportSize({width:1500,height:1000});
 await first.locator('.auto-line').click();
 // Run history opens its page: the last session, Run now, Edit and Delete.
 await openPage(first);
 assert.equal(await panel.locator('h1').innerText(),'Slack triage');
 assert.equal(await panel.getByRole('button',{name:'Open last session'}).count(),1);
 assert.deepEqual(await panel.locator('.auto-detail-actions button:not(.auto-switch)').allInnerTexts(),['Run now','Edit','Delete']);
 await page.locator('#automation-back').click();
 await openPage(running);
 assert.equal(await panel.locator('h1').innerText(),'Flaky test watcher');
 assert.equal(await panel.getByRole('button',{name:'Open last session'}).count(),0,'a running automation opens its session from its header instead');
 assert.deepEqual(await panel.locator('.auto-detail-actions button:not(.auto-switch)').allInnerTexts(),['Open session','Edit','Delete']);
 await page.locator('#automation-back').click();
 // The keyboard moves between rows and drops one down to its recent runs.
 await first.focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
 assert.equal(await rows.nth(1).getAttribute('aria-expanded'),'true');
 assert.equal(await page.locator('.auto-drop .auto-run-row').count(),1);
 await page.keyboard.press('Enter');
 await openPage(first);
 await page.screenshot({path:evidence('agentdesk-automation-rows.png')});
 // Delete asks first, in the app's own dialog, and cancelling writes nothing.
 await panel.getByRole('button',{name:'Delete',exact:true}).click();
 await page.waitForSelector('.automation-delete-dialog[open]');
 assert.equal(await page.locator('.automation-delete-name').innerText(),'Slack triage');
 assert.match(await page.locator('.automation-delete-dialog').innerText(),/stay in your Inbox/);
 assert.equal(await page.locator('.automation-delete-uses').isVisible(),false,'no schedules to list');
 assert.equal(await page.locator('.automation-delete-confirm').innerText(),'Delete automation');
 await page.screenshot({path:evidence('agentdesk-automation-delete.png')});
 await page.locator('.automation-delete-cancel').click();
 await page.waitForFunction(()=>!document.querySelector('.automation-delete-dialog[open]'));
 assert.deepEqual(writes,[]);
 assert.equal(await rows.count(),4);
 // A backend refusal stays visible in the dialog instead of closing over it.
 refuse=true;
 await panel.getByRole('button',{name:'Delete',exact:true}).click();await page.locator('.automation-delete-confirm').click();
 await page.waitForFunction(()=>document.querySelector('.automation-delete-dialog [role=alert]').textContent.includes('Workflows still use'));
 assert.equal(await page.locator('.automation-delete-dialog').isVisible(),true);
 assert.equal(await rows.count(),4);
 // Confirming removes just that automation.
 refuse=false;
 await page.locator('.automation-delete-confirm').click();
 await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===3);
 assert.deepEqual(writes,['r1','r1']);
 assert.deepEqual(bodies.map(b=>b.remove_schedules),[false,false]);
 assert.deepEqual(await rows.locator('.auto-name strong').allInnerTexts(),['DEMO-123 sample-data reconciliation','Docs drift fixer','Flaky test watcher']);
 assert.equal(await page.locator('.automation-delete-dialog').isVisible(),false);
 // An automation on schedules names them, says which go and which keep their other tasks, and removes them with it.
 await openPage(rows.filter({hasText:'Docs drift fixer'}));
 await panel.getByRole('button',{name:'Delete',exact:true}).click();
 await page.waitForSelector('.automation-delete-dialog[open]');
 assert.deepEqual(await page.locator('.automation-delete-uses li').allInnerTexts(),['Nightly docs\nMonday–Friday at 09:00 · deleted','Release prep\nRun by hand · keeps its other 2 tasks']);
 assert.equal(await page.locator('.automation-delete-confirm').innerText(),'Delete and remove 1 schedule');
 assert.match(await page.locator('.automation-delete-note').innerText(),/changes them as listed/);
 await page.screenshot({path:evidence('agentdesk-automation-delete-schedules.png')});
 await page.locator('.automation-delete-confirm').click();
 await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===2);
 assert.deepEqual(bodies.at(-1),{id:'r3',remove_schedules:true});
 // A report from the last run opens in the Inbox, already selected.
 const blocked=rows.filter({has:page.locator('.auto-name strong',{hasText:'DEMO-123'})});
 assert.equal(await blocked.locator('.auto-last .auto-link').innerText(),'Open report');
 await blocked.locator('.auto-last .auto-link').click();
 await page.locator('#inbox-page').waitFor();
 assert.equal(await page.locator('[data-inbox-item="i2"]').getAttribute('aria-pressed'),'true');
 await page.locator('#open-workflows').click();await rows.first().waitFor();
 await page.setViewportSize({width:390,height:844});
 assert.equal(await rows.first().locator('.auto-run').isVisible(),true);
 assert.ok(await rows.first().evaluate(row=>row.getBoundingClientRect().right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth),'the row fits at 390px');
 await page.screenshot({path:evidence('agentdesk-automation-rows-mobile.png')});
 assert.deepEqual(errors,[]);
 console.log('PASS: automation rows: kind icon, name, badge, last run, schedule, switch, an outlined Run (or Open while running) and ⋯; Open report jumps to it in the Inbox; the opened row shows scope and report, a Run history page per automation with last session, Run now, Edit and Delete; keyboard dropdown of recent runs; delete asks in-app, refusal stays visible, delete removes one, delete names and removes its schedules; 390px; mocked APIs');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
