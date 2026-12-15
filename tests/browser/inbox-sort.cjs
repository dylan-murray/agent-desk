const {chromium}=require('playwright');const assert=require('node:assert/strict');
// The Inbox sorts by Priority (what needs you, then newest) or by Newest, remembers the choice, and shows each row's age.
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true});try{
 const page=await browser.newPage({viewport:{width:1680,height:962}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const now=Date.now()/1000;
 const store={roles:[{id:'trip',name:'Fixture trip planner',kind:'researcher',scope:'demo trip',choice:'claude'},{id:'docs',name:'Docs drift fixer',kind:'fixer',scope:'docs/',choice:'claude'}],
  runs:[{id:'r-old',role_id:'trip',state:'blocked',terminal_id:null},{id:'r-new',role_id:'docs',state:'review',terminal_id:null},{id:'r-mid',role_id:'trip',state:'review',terminal_id:null}],
  inbox:[{id:'old-blocked',role_id:'trip',event_key:'run:r-old',title:'Fixture flights: one-way',detail:'No live fare for the fixture date.',state:'review',created:now-3*86400},
   {id:'newest',role_id:'docs',event_key:'run:r-new',title:'Two pages mention a removed flag',detail:'docs/setup.md still mentions --legacy.',state:'review',created:now-240},
   {id:'mid',role_id:'trip',event_key:'run:r-mid',title:'Fixture hotels near the old town',detail:'Three fixture hotels under budget.',state:'review',created:now-5*3600}]};
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':store,'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/skill-uis':{uis:[]},'/api/tool-launchers':{launchers:[]},'/api/skills':{skills:[]}};
  return route.fulfill({json:data[path]||{}});
 });
 const order=()=>page.$$eval('.inbox-row',rows=>rows.map(row=>row.dataset.inboxItem));
 const open=async()=>{await page.locator('#open-inbox').click();await page.waitForFunction(()=>document.querySelectorAll('.inbox-row').length===3);};
 await page.goto(process.env.AGENT_DESK_TEST_URL || 'http://127.0.0.1:4310/');await page.evaluate(()=>localStorage.removeItem('agent-desk.inbox-sort'));await page.reload();await open();
 // Priority is the default: the blocked report needs you, so it leads even though it is the oldest.
 assert.equal(await page.locator('#inbox-sort').inputValue(),'attention');
 assert.deepEqual(await order(),['old-blocked','newest','mid']);
 // Every row says how old it is, with the date and time on hover.
 assert.deepEqual(await page.$$eval('.inbox-when',w=>w.map(t=>t.textContent)),['3d ago','4m ago','5h ago']);
 assert.equal(await page.locator('[data-inbox-item="newest"] .inbox-when').getAttribute('title'),await page.evaluate(t=>new Date(t*1000).toLocaleString(),store.inbox[1].created));
 // Newest puts everything in the order it arrived, and the choice survives a reload.
 await page.locator('#inbox-sort').selectOption('newest');
 assert.deepEqual(await order(),['newest','mid','old-blocked']);
 await page.reload();await open();
 assert.equal(await page.locator('#inbox-sort').inputValue(),'newest');
 assert.deepEqual(await order(),['newest','mid','old-blocked']);
 // The search box keeps room for its placeholder beside the sort, and nothing spills sideways on a phone.
 for(const width of [1680,1200,390]){await page.setViewportSize({width,height:900});
  const room=await page.evaluate(()=>{const input=document.getElementById('inbox-search'),c=document.createElement('canvas').getContext('2d');c.font=getComputedStyle(input).font;return input.clientWidth-c.measureText(input.placeholder).width;});
  assert.ok(room>=0,`at ${width}px the search placeholder is cut by ${-room}px`);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`at ${width}px the page scrolls sideways`);}
 await page.evaluate(()=>localStorage.removeItem('agent-desk.inbox-sort'));
 assert.deepEqual(errors,[]);
 console.log('PASS: Priority and Newest sorting, remembered across reload, row ages with full date on hover, fit at desktop and phone widths; mocked API only');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
