// Group view: a toggle in the workspace toolbar that shows one sidebar folder's panes at a time.
// Each group (and the panes in no folder) keeps its own layout, sizes and scroll position, so
// resizing or scrolling one never moves another's panes. Off, every pane shares the grid again.
const {chromium}=require('playwright');const assert=require('node:assert/strict');
const evidence=require('./evidence.cjs');
const APP=process.env.AGENT_DESK_TEST_URL||'http://127.0.0.1:4310/';
const id=c=>'group-view-'+c;
const FRONT=['a','b','c'].map(id),BACK=['d','e','g','h'].map(id),LOOSE=[id('f')],ALL=[...FRONT,...BACK,...LOOSE];
// G is an adapter-reported session waiting on you; a terminal's status comes from its own output.
const agent=pane=>({id:pane,...(pane===id('g')?{source:'adapter'}:{terminal_id:pane,source:'terminal'}),name:'Fixture '+pane.slice(-1).toUpperCase(),cwd:'/tmp/'+pane,harness:'codex',status:pane===id('g')?'needs_input':'unknown',
  task:'Interactive terminal',project:'fixture',events:[],question:null,exit_code:null,updated:Date.now()/1000});
const GROUPS=[{id:'grp-front',name:'Frontend',ids:FRONT,collapsed:false},{id:'grp-back',name:'Backend',ids:BACK,collapsed:false}];
const shown=page=>page.$$eval('#terminal > .terminal-pane',nodes=>nodes.filter(node=>getComputedStyle(node).display!=='none').map(node=>{const r=node.getBoundingClientRect();
  return {id:node.dataset.paneId,x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};}));
const tabs=page=>page.$$eval('#pane-scopes [data-pane-scope]',nodes=>nodes.map(node=>({scope:node.dataset.paneScope,name:node.querySelector('.pane-scope-name').textContent,count:node.querySelector('.pane-scope-count').textContent,on:node.getAttribute('aria-selected')==='true',waiting:!!node.querySelector('.pane-scope-attention')})));
const ws=page=>page.$eval('#terminal',node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,w:node.clientWidth,h:node.clientHeight,gap:parseFloat(getComputedStyle(node).rowGap),scroll:node.scrollTop,scrollMax:node.scrollHeight-node.clientHeight};});
const ids=boxes=>boxes.map(box=>box.id).sort();
const near=(a,b,slack=2)=>Math.abs(a-b)<=slack;
const settle=page=>page.waitForTimeout(450);
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
 const failures=[];
 const check=(name,fn)=>{try{fn();console.log('  PASS  '+name);}catch(error){failures.push(name);console.log('  FAIL  '+name+' :: '+error.message);}};
 try{
  const context=await browser.newContext({viewport:{width:1600,height:900},deviceScaleFactor:1});
  const page=await context.newPage();const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/api/agents',route=>route.fulfill({json:{agents:ALL.map(agent),demo:false}}));
  await page.route('**/api/feedback',route=>route.fulfill({json:{notes:[],deleted:[]}}));
  await page.addInitScript(({panes,groups})=>{if(!sessionStorage.getItem('agent-desk-panes-live')){
    sessionStorage.setItem('agent-desk-panes-live',JSON.stringify(panes));localStorage.setItem('agent-desk-groups-live',JSON.stringify(groups));
    localStorage.setItem('agent-desk-order-live',JSON.stringify(panes));
    for(const key of Object.keys(localStorage))if(key.startsWith('agent-desk-pane-layout')||key==='agent-desk-group-view')localStorage.removeItem(key);}},{panes:ALL,groups:GROUPS});
  await page.goto(APP,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#terminal .terminal-pane',{timeout:15000});
  await settle(page);

  const off=await shown(page),offTabs=await page.$eval('#pane-scopes',node=>node.hidden),offPressed=await page.$eval('#group-view-toggle',node=>node.getAttribute('aria-pressed'));
  check('off by default, every open pane shares the grid and no group tabs show',()=>{
    assert.deepEqual(ids(off),[...ALL].sort());assert.equal(offTabs,true);assert.equal(offPressed,'false');
  });

  await page.evaluate(pane=>selectPane(pane),FRONT[0]);
  await page.click('#group-view-toggle');await settle(page);
  await page.screenshot({path:evidence('group-view-frontend.png')});
  const front=await shown(page),frontTabs=await tabs(page),box=await ws(page);
  check('turned on, only the selected session\'s group is shown and fills the workspace',()=>{
    assert.deepEqual(ids(front),[...FRONT].sort());
    const right=Math.max(...front.map(b=>b.x+b.w)),bottom=Math.max(...front.map(b=>b.y+b.h));
    assert.ok(near(right,box.x+box.w),'the group does not fill the width');assert.ok(near(bottom,box.y+box.h-box.gap),'the group does not fill the height');
  });
  check('a tab per group with open panes, in sidebar order, with counts and the needs-you badge',()=>{
    assert.deepEqual(frontTabs.map(t=>[t.name,t.count,t.on,t.waiting]),[['Frontend','3',true,false],['Backend','4',false,true],['Ungrouped','1',false,false]]);
  });

  // Widen the first Frontend pane; Backend's panes must not move.
  const edge=await page.locator(`.pane-edges[data-edges-for="${FRONT[0]}"] [data-edge=e]`).boundingBox();
  await page.mouse.move(edge.x+edge.width/2,edge.y+edge.height/2);await page.mouse.down();
  await page.mouse.move(edge.x+edge.width/2+box.w/12*2,edge.y+edge.height/2,{steps:12});await page.mouse.up();await settle(page);
  const resized=await shown(page),frontRects=await page.evaluate(()=>({...paneRects}));
  check('resizing changes only the shown group\'s panes',()=>{
    assert.equal(Object.keys(frontRects).sort().join(),[...FRONT].sort().join(),'sizes were kept for panes outside the group');
    assert.ok(resized.find(b=>b.id===FRONT[0]).w>front.find(b=>b.id===FRONT[0]).w+100,'the pane did not widen');
  });

  await page.click(`#pane-scopes [data-pane-scope="grp-back"]`);await settle(page);
  const back=await shown(page),backState=await page.evaluate(()=>({layout:paneLayoutId,resized:!!paneRects,selected:selectedId}));
  check('the Backend tab shows its own panes, tiled afresh by its own layout',()=>{
    assert.deepEqual(ids(back),[...BACK].sort());
    assert.deepEqual(backState,{layout:'grid',resized:false,selected:BACK[0]});
    assert.equal(new Set(back.map(b=>b.w)).size,1,'Backend inherited Frontend\'s sizes: '+JSON.stringify(back));
  });

  // Rows overflow with four panes: scroll Backend, visit Frontend, come back.
  await page.click('#pane-layout-button');await page.click('[data-layout=rows]');await settle(page);
  await page.$eval('#terminal',node=>{node.scrollTop=node.scrollHeight;});await page.waitForTimeout(150);
  const backScroll=(await ws(page)).scroll;
  await page.click(`#pane-scopes [data-pane-scope="grp-front"]`);await settle(page);
  const frontAgain=await page.evaluate(()=>({layout:paneLayoutId,rects:paneRects,scroll:document.querySelector('#terminal').scrollTop}));
  await page.click(`#pane-scopes [data-pane-scope="grp-back"]`);await settle(page);
  const backAgain=await page.evaluate(()=>({layout:paneLayoutId,scroll:document.querySelector('#terminal').scrollTop}));
  await page.screenshot({path:evidence('group-view-backend-rows.png')});
  check('each group keeps its own layout, sizes and scroll position',()=>{
    assert.ok(backScroll>0,'Backend did not scroll');
    assert.equal(frontAgain.layout,'grid');assert.deepEqual(frontAgain.rects,frontRects);assert.equal(frontAgain.scroll,0);
    assert.equal(backAgain.layout,'rows');assert.ok(near(backAgain.scroll,backScroll),'Backend scroll was not restored: '+backAgain.scroll+' vs '+backScroll);
  });

  // Choosing a session from another group in the sidebar goes there; it never replaces a pane here.
  await page.evaluate(pane=>closePane(pane),BACK[1]);await settle(page);
  await page.click(`#pane-scopes [data-pane-scope="grp-front"]`);await settle(page);
  await page.evaluate(pane=>selectPane(pane),BACK[1]);await settle(page);
  const reopened=await page.evaluate(()=>({open:[...openPaneIds],scope:paneScope}));
  await page.locator(`#agent-grid [data-agent-id="${LOOSE[0]}"]`).first().click();await settle(page);
  const loose=await shown(page),looseTabs=await tabs(page);
  check('a session from another group opens in its own group, and selecting one switches groups',()=>{
    assert.ok(FRONT.every(pane=>reopened.open.includes(pane)),'a Frontend pane was replaced');
    assert.ok(reopened.open.includes(BACK[1]));assert.equal(reopened.scope,'grp-back');
    assert.deepEqual(ids(loose),LOOSE);assert.equal(looseTabs.find(t=>t.on)?.name,'Ungrouped');
  });

  await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('#terminal .terminal-pane',{timeout:15000});await settle(page);
  const after=await page.evaluate(()=>({on:groupView,pressed:document.querySelector('#group-view-toggle').getAttribute('aria-pressed')}));
  check('group view survives a reload',()=>assert.deepEqual(after,{on:true,pressed:'true'}));

  await page.setViewportSize({width:480,height:860});
  await page.evaluate(pane=>selectPane(pane),FRONT[1]);await settle(page);
  await page.screenshot({path:evidence('group-view-narrow.png')});
  const narrow=await shown(page),narrowBar=await page.$eval('#pane-scopes',node=>{const r=node.getBoundingClientRect();return {hidden:node.hidden,right:r.right};});
  check('narrow screens stack just the group\'s panes and keep the tabs on screen',()=>{
    assert.deepEqual(ids(narrow),[...FRONT].sort());
    for(let i=1;i<narrow.length;i++)assert.ok(near(narrow[i].x,narrow[0].x)&&narrow[i].y>narrow[i-1].y,'panes are not stacked');
    assert.equal(narrowBar.hidden,false);assert.ok(narrowBar.right<=481,'the tabs run off screen: '+narrowBar.right);
  });

  await page.setViewportSize({width:1600,height:900});
  await page.click('#group-view-toggle');await settle(page);
  const allBack=await shown(page),allState=await page.evaluate(()=>({scope:paneScope,layout:paneLayoutId,tabs:document.querySelector('#pane-scopes').hidden}));
  check('turned off, every pane is back in the whole-desk layout',()=>{
    assert.deepEqual(ids(allBack),[...ALL].sort());assert.deepEqual(allState,{scope:null,layout:'grid',tabs:true});
  });

  check('no page errors',()=>assert.deepEqual(errors,[]));
 }finally{await browser.close();}
 if(failures.length){console.log('FAIL: '+failures.join('; '));process.exit(1);}
 console.log('PASS: group view toggle, per-group panes, tabs, sizes, layouts, scroll, cross-group selection, reload, narrow, off');
})();
