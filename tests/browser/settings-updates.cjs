// Settings → Updates in the Mac app: each update state, its one action, the dot on the gear once an
// update is ready (without moving the header), the "Updated to" row, and no group in a browser.
// The desktop bridge is a fixture that records what the page asks the app to do.
const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const assert=require('node:assert/strict');
const APP=process.env.AGENT_DESK_TEST_URL||'http://127.0.0.1:4310/';
const today=new Date();today.setHours(14,5,0,0);
const base={enabled:true,state:'idle',version:'0.4.0',ready:null,notes:null,checkedAt:today.toISOString(),error:null,updated:null};
const notes=version=>'https://github.com/dylan-murray/agent-desk/releases/tag/'+version;

function bridge(){
  const listeners=[];let state={revision:1,connection:'connected',stage:'ready',paused:false,error:null,fullscreen:false,update:null};
  window.__updateCalls=[];
  window.__setUpdate=update=>{state={...state,update,revision:state.revision+1};for(const listener of listeners)listener(state);};
  window.agentDeskDesktop={platform:'darwin',workspaceReady(){},snapshot:async()=>state,subscribe:callback=>{listeners.push(callback);return()=>{};},
    updates:async action=>{window.__updateCalls.push(action);},recover:async()=>{},toggleFullscreen:async()=>{},setPaneFullscreen(){},notify(){},
    onNotificationClick:()=>()=>{},stream:()=>({send(){},close(){}}),copyText:async()=>{},droppedFilePath:()=>'',saveImage:async()=>'',openTool:async()=>{}};
}

(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(bridge);
  await page.goto(APP);await page.locator('#open-settings').click();
  const set=update=>page.evaluate(update=>window.__setUpdate(update),update);
  const text=selector=>page.locator(selector).innerText();
  const gear=page.locator('#open-settings'),action=page.locator('#settings-update-action');
  const gearBox=await gear.boundingBox();

  await set({...base,checkedAt:null});
  assert.match(await text('#settings-update-title'),/Not checked yet/);
  await set({...base,updated:{from:'0.3.3',at:today.toISOString(),notes:notes('0.4.0')}});
  assert.ok(await page.locator('#settings-updates').isVisible(),'the Mac app shows Updates');
  assert.equal(await text('#settings-update-title'),'Agent Desk 0.4.0 is up to date');
  assert.match(await text('#settings-update-detail'),/^Checked 2:05\s?PM\. Agent Desk checks every 4 hours\.$/);
  assert.equal(await action.innerText(),'Check now');assert.ok(await action.isEnabled());
  assert.ok(!(await page.locator('#settings-update-notes').isVisible()));
  assert.equal(await text('#settings-updated-title'),'Updated to 0.4.0');
  assert.match(await text('#settings-updated-detail'),/^From 0\.3\.3, 2:05\s?PM\.$/);
  assert.equal(await page.locator('#settings-updated-notes').getAttribute('href'),notes('0.4.0'));
  assert.ok(!(await gear.evaluate(node=>node.classList.contains('has-update'))));
  await page.screenshot({path:evidence('agentdesk-settings-updates-1440.png')});
  await action.click();
  assert.deepEqual(await page.evaluate(()=>window.__updateCalls),['check']);

  await set({...base,state:'checking',checkedAt:null});
  assert.equal(await text('#settings-update-title'),'Checking for updates…');assert.ok(await action.isDisabled());
  assert.ok(!(await page.locator('#settings-updated-row').isVisible()),'the Updated row is only for the first days on a new version');
  await set({...base,state:'downloading'});
  assert.equal(await text('#settings-update-title'),'Downloading an update…');assert.ok(await action.isDisabled());

  await set({...base,state:'ready',ready:'0.4.1',notes:notes('0.4.1')});
  assert.equal(await text('#settings-update-title'),'Agent Desk 0.4.1 is ready to install');
  assert.equal(await action.innerText(),'Restart to update');assert.ok(await action.evaluate(node=>node.classList.contains('primary')));
  assert.equal(await page.locator('#settings-update-notes').getAttribute('href'),notes('0.4.1'));
  assert.ok(await gear.evaluate(node=>node.classList.contains('has-update')),'a ready update marks the gear');
  assert.ok(await page.locator('#settings-updates').evaluate(node=>node.classList.contains('is-ready')),'a ready update lights up its card');
  assert.equal(await gear.getAttribute('title'),'Settings · Agent Desk 0.4.1 is ready to install');
  assert.equal(await gear.evaluate(node=>getComputedStyle(node,'::after').content),'""');
  assert.deepEqual(await gear.boundingBox(),gearBox,'the dot does not move the header');
  await page.waitForFunction(()=>getComputedStyle(document.getElementById('settings-update-action')).backgroundColor==='rgb(58, 121, 201)');
  await page.screenshot({path:evidence('agentdesk-settings-updates-ready-1440.png')});
  await page.screenshot({path:evidence('agentdesk-settings-updates-gear.png'),clip:{x:gearBox.x-40,y:gearBox.y-8,width:gearBox.width+48,height:gearBox.height+16}});
  await action.click();
  assert.deepEqual(await page.evaluate(()=>window.__updateCalls),['check','install']);

  await set({...base,error:'The network connection was lost.'});
  assert.equal(await text('#settings-update-title'),"Couldn't check for updates");
  assert.ok(!(await page.locator('#settings-updates').evaluate(node=>node.classList.contains('is-ready'))));
  assert.equal(await text('#settings-update-detail'),'The network connection was lost. You have Agent Desk 0.4.0.');
  assert.ok(!(await gear.evaluate(node=>node.classList.contains('has-update'))));
  await set({...base,enabled:false,state:'off',checkedAt:null});
  assert.equal(await text('#settings-update-title'),'Agent Desk 0.4.0 · development build');
  assert.ok(!(await action.isVisible()),'a build that cannot update offers no button');
  await set({...base,enabled:false,state:'off',checkedAt:null,error:'Could not get code signature for running application'});
  assert.equal(await text('#settings-update-title'),'Updates are off');

  await page.setViewportSize({width:390,height:844});
  await set({...base,state:'ready',ready:'0.4.1',notes:notes('0.4.1'),updated:{from:'0.3.3',at:today.toISOString(),notes:notes('0.4.0')}});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no sideways scroll at phone width');
  const button=await action.boundingBox();assert.ok(button.x>=0&&button.x+button.width<=390,'Restart to update fits at phone width');
  await page.locator('#settings-updates').screenshot({path:evidence('agentdesk-settings-updates-ready-390.png')});
  assert.deepEqual(errors,[]);

  const plain=await browser.newPage({viewport:{width:1440,height:900}});
  await plain.goto(APP);await plain.locator('#open-settings').click();
  assert.ok(!(await plain.locator('#settings-updates').isVisible()),'a browser tab has no Updates group');
  assert.equal(await plain.locator('#open-settings').getAttribute('title'),'Settings');
  console.log('settings updates: ok');
}finally{await browser.close();}})().catch(error=>{console.error(error);process.exit(1);});
