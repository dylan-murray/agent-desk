const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const withAccounts=require('./accounts-fixture.cjs');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],launches=[];await withAccounts(page);page.on('pageerror',e=>errors.push(e.message));
 const now=Math.floor(Date.now()/1000),fence='`'.repeat(3);
 const signedOut='claude-personal is signed out. Sign in to claude-personal, then run this automation again.';
 const output=['Fixture agent starting','API Error: authentication_failed',...Array.from({length:14},(_,n)=>'fixture line '+n),'Login reached its time limit · Please run /login'].join('\n');
 const store={roles:[
   {id:'r1',name:'Listing search',kind:'researcher',scope:'Fixture listings',instructions:'x',cwd:'/tmp',choice:'claude-personal',command:'claude-personal',mode:'/bin/zsh'},
   {id:'r2',name:'Market notes',kind:'researcher',scope:'Fixture market data',instructions:'x',cwd:'/tmp',choice:'claude',command:'claude',mode:'/bin/zsh'},
   {id:'r3',name:'Docs check',kind:'watcher',scope:'Fixture docs',instructions:'x',cwd:'/tmp',choice:'claude',command:'claude',mode:'/bin/zsh'},
   {id:'r4',name:'Inbox triage',kind:'watcher',scope:'Fixture inbox',instructions:'x',cwd:'/tmp',choice:'claude-personal',command:'claude-personal',mode:'/bin/zsh'}],
  runs:[{id:'run1',role_id:'r1',terminal_id:null,state:'failed',detail:signedOut+'\n\nLast terminal output:\n'+fence+'\n'+output+'\n'+fence,created:now-300},
        {id:'run2',role_id:'r2',terminal_id:null,state:'failed',detail:'No report after 60 minutes, so Agent Desk stopped the agent.\n\nLast terminal output:\n'+fence+'\nWaiting on a tool call\n'+fence,created:now-3900},
        {id:'run3',role_id:'r3',terminal_id:null,state:'review',detail:'# Docs check\n\nNothing drifted.',created:now-600},
        {id:'run4',role_id:'r4',terminal_id:null,state:'blocked',detail:'## **Needs** a decision\n\nTwo fixture threads conflict.\n\n'+'Fixture detail line.\n'.repeat(40),created:now-900}],
  inbox:[{id:'i1',role_id:'r1',event_key:'run:run1',title:'Listing search · failed',detail:signedOut,url:'',state:'review',created:now-300}]};
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path==='/api/terminals/launch'){launches.push(route.request().postDataJSON());return route.fulfill({status:400,json:{error:'Fixture desk does not launch terminals'}});}
  const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':store,'/api/workflows':{configs:[],workflows:[],flows:[],executions:[]},'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/skill-uis':{uis:[]},'/api/tool-launchers':{launchers:[]},'/api/skills':{skills:[]},'/api/coordinator-events':{tasks:[]}};
  return route.fulfill({json:data[path]||{}});});
 await page.goto(process.env.AGENT_DESK_TEST_URL || 'http://127.0.0.1:4310/');await page.locator('#open-workflows').click();
 await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===4);
 const row=name=>page.locator('#automation-table .auto-tr[data-key]',{hasText:name});
 // A failed run's reason is its own line under the last run, not a clipped tail of it, and the fix sits beside it.
 assert.equal(await row('Listing search').locator('.auto-why-text').innerText(),signedOut);
 assert.equal(await row('Listing search').locator('.auto-why .auto-link').innerText(),'Sign in');
 assert.equal(await row('Listing search').locator('.auto-ex').count(),0);
 assert.equal(await row('Market notes').locator('.auto-why-text').innerText(),'No report after 60 minutes, so Agent Desk stopped the agent.');
 assert.equal(await row('Market notes').locator('.auto-why .auto-link').count(),0,'only a sign-in failure offers sign-in');
 assert.equal(await row('Docs check').locator('.auto-why').count(),0,'a good report keeps the quiet one-line summary');
 assert.equal(await row('Docs check').locator('.auto-ex').innerText(),'Docs check');
 await page.screenshot({path:evidence('agentdesk-automation-failures.png')});
 // Opened, the row explains the failure in full and shows the agent's last terminal lines, scrolled to the newest.
 await row('Listing search').click();
 const panel=page.locator('.auto-drop .auto-fail');await panel.waitFor();
 assert.equal(await panel.locator('.auto-fail-reason').innerText(),signedOut);
 assert.equal(await panel.locator('.auto-fail-reason').evaluate(p=>getComputedStyle(p).webkitLineClamp),'none','the reason is never clamped');
 assert.equal(await panel.locator('.auto-fail-label').innerText(),'LAST TERMINAL OUTPUT');
 assert.ok((await panel.locator('.auto-fail-output').innerText()).endsWith('Login reached its time limit · Please run /login'));
 assert.ok(!(await panel.locator('.auto-fail-reason').innerText()).includes(fence),'the fence never shows as text');
 await page.waitForFunction(()=>{const pre=document.querySelector('.auto-drop .auto-fail-output');return pre&&pre.scrollHeight>pre.clientHeight&&pre.scrollTop+pre.clientHeight>=pre.scrollHeight-1;});
 await page.waitForTimeout(300);await page.screenshot({path:evidence('agentdesk-automation-failure-open.png')});
 // Sign in opens that account's own login in a pane: claude-personal auth login, on its profile.
 await panel.locator('.auto-fail-actions .auto-link').click();
 await page.waitForFunction(()=>document.querySelector('#toast')?.textContent.includes('Fixture desk'));
 assert.equal(launches.length,1);
 assert.deepEqual(launches[0].argv,['/bin/zsh','-lic','claude-personal "$@"','agent-desk','auth','login']);
 assert.equal(launches[0].launch_profile,'claude-personal');assert.equal(launches[0].cwd,'/tmp');assert.equal(launches[0].name,'Sign in · claude-personal');
 // The run history row opens to the same explanation.
 await page.locator('.auto-drop .auto-run-row').first().click();
 assert.equal(await page.locator('.auto-run-item.open .auto-fail-reason').innerText(),signedOut);
 // A blocked run is the agent's own report, not a failure: its first line on the row, the clamped report when opened.
 assert.equal(await row('Inbox triage').locator('.auto-why-text').innerText(),'Needs a decision');
 assert.equal(await row('Inbox triage').locator('.auto-why .auto-link').count(),0);
 await row('Inbox triage').click();await page.locator('.auto-drop .auto-report').waitFor();
 assert.equal(await page.locator('.auto-drop .auto-fail').count(),0,'a blocked report never shows as a failure');
 assert.ok(await page.locator('.auto-drop').getByText('Last run',{exact:true}).count());
 await row('Inbox triage').click();
 await page.setViewportSize({width:390,height:844});await row('Listing search').scrollIntoViewIfNeeded();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'nothing scrolls sideways at 390px');
 assert.ok(await row('Listing search').locator('.auto-why-text').isVisible(),'the reason still shows at 390px');
 await page.screenshot({path:evidence('agentdesk-automation-failures-mobile.png')});
 assert.deepEqual(errors,[]);
 console.log('PASS: automation failures: the reason gets its own line on the row, sign-in failures offer Sign in, the opened row shows the full reason and the last terminal output scrolled to the end, Sign in launches the account login on its profile, run history shows the same, 390px; mocked APIs');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
