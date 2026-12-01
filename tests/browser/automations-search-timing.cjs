// A long list gets a filter bar on top; each automation and workflow says how long a run takes under its run strip and flags a run that is taking far longer.
require('./check-isolated-url.cjs');
const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const withAccounts=require('./accounts-fixture.cjs');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
 const failures=[];
 const check=(name,fn)=>{try{fn();console.log('  PASS  '+name);}catch(error){failures.push(name);console.log('  FAIL  '+name+' :: '+error.message);}};
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];await withAccounts(page);page.on('pageerror',e=>errors.push(e.message));
  const now=Date.now()/1000,day=86400;
  const role=(id,name,o={})=>({id,name,kind:'watcher',scope:'Fixture scope',instructions:'x',cwd:'/tmp/app',choice:'claude',mode:'/bin/zsh',...o});
  const agents={roles:[role('r1','Morning triage',{scope:'#team channel'}),role('r2','Release notes',{kind:'researcher',scope:'Merged pull requests since the last tag'}),
   role('r3','Dependency bumps'),role('r4','Flaky test fixer',{kind:'fixer'}),role('r5','Docs drift'),role('r6','Security alerts')],inbox:[],
   runs:[0,1,2,3].map(i=>({id:'rr'+i,role_id:'r2',state:'review',detail:'Notes',created:now-(i+1)*day,finished:now-(i+1)*day+[360,350,390,355][i]})).concat(
    [{id:'rm1',role_id:'r1',state:'review',detail:'Done',created:now-day,finished:now-day+60},{id:'rm2',role_id:'r1',state:'review',detail:'Done',created:now-2*day,finished:now-2*day+70}])};
  const flow=(id,w,state,ago,took)=>({id,workflow_id:w,state,created:now-ago,finished:took===null?null:now-ago+took,trigger:'cron'});
  const node=(id,config,deps=[])=>({id,config_id:config,depends_on:deps});
  const workflows={configs:[{id:'c1',name:'Unit tests',kind:'command',cwd:'/tmp/app',argv:['npm','test'],timeout:600},{id:'c2',name:'Rebuild search index',kind:'command',cwd:'/tmp/app',argv:['true'],timeout:600},{id:'c3',name:'Release notes',kind:'automation',role_id:'r2',timeout:3600}],
   workflows:[{id:'w1',name:'Nightly release check',trigger:'cron',cron:'0 2 * * *',timezone:'UTC',enabled:true,next_due:now+7200,nodes:[node('t1','c1'),node('t2','c2',['t1']),node('t3','c3',['t2'])]},
    {id:'w2',name:'Pre-merge check',trigger:'manual',timezone:'UTC',enabled:true,next_due:null,nodes:[node('t1','c1'),node('t2','c2',['t1'])]},
    {id:'w3',name:'Weekly cleanup',trigger:'manual',timezone:'UTC',enabled:true,next_due:null,nodes:[node('t1','c2'),node('t2','c1',['t1'])]}],
   flows:[flow('fr','w1','running',14*60,null),flow('f1','w1','succeeded',day,240),flow('f2','w1','succeeded',2*day,250),flow('f3','w1','succeeded',3*day,672),flow('f4','w1','succeeded',4*day,235),flow('f5','w1','failed',5*day,30),
    flow('g1','w2','succeeded',day,90),flow('g2','w2','succeeded',2*day,95)],executions:[]};
  await page.route('**/api/**',route=>{const request=route.request(),path=new URL(request.url()).pathname;
   if(request.method()==='POST'&&!['/api/feedback','/api/editor/pending','/api/terminals/resize'].includes(path))return route.fulfill({status:400,json:{error:'Fixture'}});
   const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':agents,'/api/workflows':workflows,'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/projects':{projects:[]},'/api/event-bus':{sources:[],events:[],queued:0,capacity:256,policy:''},'/api/coordinators':{coordinators:[]}};
   return route.fulfill({json:data[path]||{}});});
  await page.goto(process.env.AGENT_DESK_TEST_URL);
  await page.locator('#open-workflows').click();
  await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===9);
  const names=()=>page.locator('#automation-table .auto-tr[data-key] .auto-name strong').allTextContents();
  const counts=()=>page.locator('#automation-counts').evaluate(c=>[...c.children].map(x=>x.textContent).join(' | '));
  const row=name=>page.locator('#automation-table .auto-tr[data-key]').filter({has:page.locator('.auto-name strong',{hasText:new RegExp('^'+name+'$')})});

  // Search.
  const box=await page.evaluate(()=>{const bar=document.getElementById('automation-search-box'),table=document.getElementById('automation-table'),b=bar.getBoundingClientRect(),t=table.getBoundingClientRect();return {shown:!!bar.offsetParent,onTop:Math.abs(b.bottom-t.top)<1&&Math.abs(b.left-t.left)<1&&Math.abs(b.width-t.width)<1,placeholder:document.getElementById('automation-search').placeholder};});
  check('nine rows put a filter bar on top of the list, as wide as it',()=>assert.deepEqual(box,{shown:true,onTop:true,placeholder:'Filter by name, step or project'}));
  await page.locator('#automation-table .auto-tr[data-key]').first().click();
  const corner=await page.locator('#automation-table .auto-tr[data-key]').first().evaluate(r=>[r.getAttribute('aria-expanded'),getComputedStyle(r).borderTopLeftRadius]);
  await page.locator('#automation-table .auto-tr[data-key]').first().click();
  check('under the bar, the first row has square corners even when it is opened',()=>assert.deepEqual(corner,['true','0px']));
  await page.locator('body').click({position:{x:700,y:20}});await page.keyboard.press('/');
  const focused=await page.evaluate(()=>document.activeElement?.id);
  check('/ jumps to the search box',()=>assert.equal(focused,'automation-search'));
  await page.keyboard.type('release');
  const byName={names:await names(),counts:await counts()};
  check('it matches names and a workflow\'s step names, and the count says how many match',()=>{assert.deepEqual(byName.names,['Release notes','Nightly release check']);assert.match(byName.counts,/^2 of 9 match/);});
  await page.fill('#automation-search','team channel');
  const byScope=await names();
  check('it matches what an automation watches, with every word counted',()=>assert.deepEqual(byScope,['Morning triage']));
  await page.fill('#automation-search','nothing like this');
  const empty=await page.locator('#automation-table .auto-empty').textContent();
  check('no match says so with a way to clear',()=>assert.equal(empty,'Nothing matches “nothing like this”. Clear search'));
  await page.locator('#automation-table .auto-empty').getByRole('button',{name:'Clear search'}).click();
  const afterClear={value:await page.inputValue('#automation-search'),rows:(await names()).length,focused:await page.evaluate(()=>document.activeElement?.id)};
  check('Clear search empties it, shows every row and keeps the cursor in the box',()=>assert.deepEqual(afterClear,{value:'',rows:9,focused:'automation-search'}));
  await page.keyboard.type('check');await page.keyboard.press('Escape');
  const escaped={value:await page.inputValue('#automation-search'),rows:(await names()).length};
  check('Esc clears the search',()=>assert.deepEqual(escaped,{value:'',rows:9}));

  // How long it usually takes.
  const nightly={badge:await row('Nightly release check').locator('.auto-badge').textContent(),last:await row('Nightly release check').locator('.auto-last-when').textContent(),strip:await row('Nightly release check').locator('.auto-strip .auto-usual').evaluate(u=>[u.innerText,u.classList.contains('slow')])};
  check('a run far past its usual time is flagged Running long, and the strip says how long it has run against a normal run',()=>assert.deepEqual(nightly,{badge:'Running long',last:'Running 14m',strip:['14m so far\nnormally ~4m',true]}));
  const looks=await counts();
  check('a run that is taking too long counts as needing a look',()=>assert.match(looks,/\| 1 needs a look/));
  const usual={release:await row('Release notes').locator('.auto-strip .auto-usual').textContent(),fewRuns:await row('Pre-merge check').locator('.auto-usual').count(),fewAutomation:await row('Morning triage').locator('.auto-usual').count()};
  check('an automation shows its usual time from its finished runs, and nothing shows until there are three successful runs',()=>assert.deepEqual(usual,{release:'~6m per run',fewRuns:0,fewAutomation:0}));
  await page.locator('#automation-counts .auto-count-filter').click();await page.fill('#automation-search','release');
  const narrowed={names:await names(),counts:await counts()};
  check('search narrows the need-a-look filter instead of replacing it',()=>{assert.deepEqual(narrowed.names,['Nightly release check']);assert.match(narrowed.counts,/^1 of 9 match/);});
  await page.fill('#automation-search','');await page.locator('#automation-counts .auto-count-filter').click();
  await row('Nightly release check').click();
  const open={label:await page.locator('.auto-drop .auto-panel-label').nth(1).textContent(),long:await page.locator('.auto-drop .auto-run-took.long').evaluateAll(e=>e.map(x=>[x.textContent,x.title]))};
  check('the opened row says its usual time and marks runs that took far longer',()=>{assert.equal(open.label,'Recent runs · ~4m per run');assert.deepEqual(open.long,[['so far 14m','About 3× its normal ~4m per run'],['11m 12s','About 3× its normal ~4m per run']]);});
  await page.screenshot({path:evidence('automations-search-timing-01-list.png')});
  await page.getByRole('button',{name:'More for Nightly release check'}).click();await page.locator('.auto-menu').getByRole('menuitem',{name:'Run history'}).click();
  const history={count:await page.locator('#history-count').textContent(),long:await page.locator('#workflow-history .run-when.long').allTextContents()};
  check('Run history says its usual time and marks the long runs',()=>assert.deepEqual(history,{count:'6 runs · ~4m per run',long:['so far 14m','11m 12s']}));
  await page.locator('#automation-back').click();
  const hiddenWhileEditing=await page.evaluate(()=>{document.getElementById('new-workflow').click();document.dispatchEvent(new KeyboardEvent('keydown',{key:'/',bubbles:true}));return document.activeElement?.id;});
  check('/ does nothing while an edit page is open',()=>assert.notEqual(hiddenWhileEditing,'automation-search'));
  await page.locator('#schedule-dialog .edit-back').click();

  await page.setViewportSize({width:390,height:844});
  const narrow=await page.evaluate(()=>{const box=document.getElementById('automation-search-box').getBoundingClientRect(),table=document.getElementById('automation-table').getBoundingClientRect();return {over:document.documentElement.scrollWidth-innerWidth,full:Math.abs(box.width-table.width)<2};});
  await page.screenshot({path:evidence('automations-search-timing-02-narrow.png')});
  check('at 390px the filter bar spans the list and nothing scrolls sideways',()=>assert.deepEqual(narrow,{over:0,full:true}));
  check('no page errors',()=>assert.deepEqual(errors,[]));
 }catch(error){failures.push(error.message);console.log('  FAIL  '+error.stack);}
 finally{await browser.close();}
 if(failures.length){console.log(`FAIL: ${failures.length} search and timing check(s)`);process.exit(1);}
 console.log('PASS: filter bar on top of the list (/, names, step names, scope, counts, no match, clear, Esc, narrows need a look, hidden on short lists), “~6m per run” under the run strip from the last successful runs, Running long counted as needing a look, long runs marked in the row and Run history, 390px; mocked APIs');
})();
