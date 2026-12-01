const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 let failDelete=true;
 page.on('dialog',()=>{throw Error('Native browser dialog is not allowed');});
 const data={configs:[{id:'config',name:'Morning debrief',kind:'automation',role_id:'role',timeout:3600}],workflows:[{id:'schedule',name:'Morning debrief',trigger:'cron',cron:'0 9 * * *',timezone:'UTC',enabled:true,nodes:[{id:'task-1',config_id:'config',depends_on:[]}]}],flows:[],executions:[]};
 await page.route('**/api/**',async route=>{const path=new URL(route.request().url()).pathname;
 if(path==='/api/workflows/save'){const payload=route.request().postDataJSON();writes.push(payload);await new Promise(r=>setTimeout(r,150));const i=data.workflows.findIndex(w=>w.id===payload.id);if(i<0)data.workflows.push(payload);else data.workflows[i]=payload;return route.fulfill({json:payload});}
 if(path==='/api/special-agents/save'){const payload=route.request().postDataJSON();return route.fulfill({json:{...payload,id:payload.id||'role'}});}
 if(path==='/api/workflows/delete'){if(failDelete)return route.fulfill({status:404,json:{error:'Not found'}});const p=route.request().postDataJSON();data.workflows=data.workflows.filter(w=>w.id!==p.id);return route.fulfill({json:{deleted:true}});}
 const routes={'/api/workflows':data,'/api/agents':{agents:[]},'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':{roles:[{id:'role',name:'Morning debrief',kind:'watcher',scope:'Overnight messages',instructions:'Summarize',cwd:'/tmp',choice:'claude',command:'claude',mode:'/bin/zsh',uses:{configs:[{id:'config',name:'Morning debrief'}],schedules:[{name:'Morning debrief',trigger:'cron',cron:'0 9 * * *',enabled:true}]}}],runs:[],inbox:[]},'/api/coordinators':{coordinators:[]}};return route.fulfill({json:routes[path]||{}});
 });
 await page.goto(process.env.AGENT_DESK_TEST_URL||'http://127.0.0.1:4310');await page.locator('#open-workflows').click();
 const row=page.locator('#automation-table .auto-tr[data-key]').filter({hasText:'Morning debrief'}),times=page.locator('#special-times');
 const openPage=async()=>{await row.locator('.auto-more-button').click();await page.locator('.auto-menu').getByRole('menuitem',{name:'Edit'}).click();await times.locator('.edit-time').first().waitFor();};
 // An automation's own time is edited on its page and saved with it.
 await openPage();
 assert.deepEqual(await times.locator('.edit-time strong').allTextContents(),['Every day at 09:00']);
 await times.getByRole('button',{name:'Edit Every day at 09:00'}).click();
 await times.locator('.edit-time-editor input[type=time]').fill('10:00');await times.locator('.edit-time-editor input[type=time]').dispatchEvent('change');
 assert.equal(await times.locator('.edit-time span').first().textContent(),'Saved when you save');assert.equal(writes.length,0,'nothing is written until Save');
 await page.locator('#special-agent-form').evaluate(f=>{f.dispatchEvent(new Event('submit',{cancelable:true}));f.dispatchEvent(new Event('submit',{cancelable:true}));});
 await page.locator('#special-agent-dialog').waitFor({state:'hidden'});
 assert.equal(writes.length,1,'a double submit saves once');assert.equal(writes[0].id,'schedule');assert.equal(writes[0].update,true);assert.equal(data.workflows.length,1);assert.equal(writes[0].cron,'0 10 * * *');assert.deepEqual(writes[0].nodes.map(n=>n.config_id),['config'],'the automation step saves as the configuration that runs it');
 await page.evaluate(()=>window.scheduleAutomation({id:'role',name:'Morning debrief'}));await page.locator('#schedule-dialog').waitFor({state:'visible'});assert.equal(await page.locator('#schedule-hour').inputValue(),'10');await page.locator('#schedule-dialog').evaluate(d=>d.close());
 await page.screenshot({path:evidence('schedule-edit-delete.png')});
 // Removing it happens on Save; a refusal stays on the page.
 await openPage();
 await times.getByRole('button',{name:'Remove Every day at 10:00'}).click();
 assert.equal(await times.locator('.edit-time').count(),0);assert.equal(data.workflows.length,1,'nothing is removed until Save');
 await page.locator('#special-agent-form button[type=submit]').click();
 await page.waitForFunction(()=>document.getElementById('special-error').textContent.length>0);assert.equal(await page.locator('#special-agent-dialog').evaluate(d=>d.open),true);assert.equal(data.workflows.length,1);
 failDelete=false;await page.locator('#special-agent-form button[type=submit]').click();await page.locator('#special-agent-dialog').waitFor({state:'hidden'});
 await page.waitForFunction(()=>document.querySelector('#automation-table .auto-tr[data-key] .c-sched').textContent==='Not scheduled',null,{timeout:5000});
 await page.setViewportSize({width:390,height:844});if(await row.getAttribute('aria-expanded')!=='true')await row.locator('.auto-line').click();await page.locator('.auto-drop-links').getByRole('button',{name:'Edit'}).click();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:evidence('schedule-edit-delete-mobile.png')});
 assert.equal(data.workflows.length,0);assert.equal(data.configs.length,1);assert.deepEqual(errors,[]);
 console.log('PASS: an automation’s time edits on its page and saves with it (same ID, double submit saves once), the schedule shortcut reopens it, removing it waits for Save and a refusal stays on the page, 390px');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
