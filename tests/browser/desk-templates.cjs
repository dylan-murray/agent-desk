// Desk templates: Save desk as template keeps each terminal's launch choice and the layout, never its
// conversation; New desk from template starts a new desk with fresh sessions in the same panes; a
// template exports to a file and imports from one, strictly checked. This check starts its own backend
// with a scratch data folder. No agent runs: a scratch ZDOTDIR defines `claude` as a shell function that
// prints its arguments, and the custom executable is a stand-in script. Never touches the caller's server.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
const {spawn,spawnSync}=require('node:child_process');
const {once}=require('node:events');
const repo=path.resolve(__dirname,'../..');
const python=process.env.AGENT_DESK_TEST_PYTHON||(fs.existsSync('/opt/homebrew/bin/python3.13')?'/opt/homebrew/bin/python3.13':'python3');
const OUT=process.env.AGENT_DESK_EVIDENCE_DIR||os.tmpdir();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,timeout=20000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await pause(150);}throw Error('Timed out');}
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'desk-templates-')));
const data=path.join(root,'data'),zdot=path.join(root,'zdot'),alpha=path.join(root,'alpha'),beta=path.join(root,'beta'),bin=path.join(root,'bin');
for(const folder of [data,zdot,alpha,beta,bin])fs.mkdirSync(folder,{mode:0o700});
fs.writeFileSync(path.join(zdot,'.zshrc'),"claude(){ printf 'fake-claude args: %s\\n' \"$*\"; exec /bin/sh; }\nPS1='fixture$ '\n");
const devServer=path.join(bin,'dev-server');
fs.writeFileSync(devServer,"#!/bin/sh\nprintf 'fake-dev-server args: %s\\n' \"$*\"\nexec /bin/sh\n",{mode:0o755});
const bufferHas=(page,id,text)=>page.waitForFunction(([id,text])=>{const buffer=paneViews.get(id)?.term?.buffer.active;if(!buffer)return false;let all='';for(let i=0;i<buffer.length;i++){const line=buffer.getLine(i);all+=(line?.isWrapped?'':'\n')+(line?.translateToString(true)||'');}return all.includes(text);},[id,text],{timeout:15000});
const rows=page=>page.$$eval('#desk-template-dialog .desk-shutdown-list li',nodes=>nodes.map(n=>({name:n.querySelector('strong')?.textContent,note:n.querySelector('small')?.textContent,tag:n.querySelector('.desk-shutdown-outcome')?.textContent||null,detail:n.querySelector('.desk-shutdown-outcome')?.title||'',prompt:n.querySelector('[data-template-prompt]')?.value??null,account:!!n.querySelector('[data-template-account]')})));
const dialogFits=page=>page.evaluate(()=>{const box=document.getElementById('desk-template-dialog').getBoundingClientRect();return box.left>=0&&box.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth;});
(async()=>{
 const reservation=net.createServer();reservation.listen(0,'127.0.0.1');await once(reservation,'listening');
 const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));assert.notEqual(port,4310);
 const base=`http://127.0.0.1:${port}/`,log=fs.openSync(path.join(root,'server.log'),'a');
 const server=spawn(python,['-m','agent_desk','--port',String(port)],{cwd:repo,env:{...process.env,AGENT_DESK_DATA_DIR:data,ZDOTDIR:zdot},stdio:['ignore',log,log]});
 const failures=[];
 const check=(name,fn)=>{try{fn();console.log('  PASS  '+name);}catch(error){failures.push(name);console.log('  FAIL  '+name+' :: '+error.message);}};
 let browser;
 try{
  await until(async()=>{if(server.exitCode!==null)throw Error(fs.readFileSync(path.join(root,'server.log'),'utf8'));try{return (await fetch(base+'config.js')).ok;}catch{return false;}});
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,acceptDownloads:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('dialog',dialog=>{errors.push('native dialog: '+dialog.message());dialog.dismiss();});
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForSelector('#desk-button .desk-name');await page.waitForTimeout(600);

  // A desk as someone set it up: Claude with a model flag and a first prompt, a dev server, a shell,
  // a command carrying an environment value, and a web page.
  const ids=await page.evaluate(async([alpha,beta,devServer])=>{
    const launch=async body=>(await terminalRequest('/api/terminals/launch',{desk:activeDesk().id,...body})).id;
    const claude=await launch({cwd:alpha,launch_profile:'claude',name:'Claude',argv:['/bin/zsh','-lic','claude "$@"','agent-desk','--model','opus','fix the failing tests']});
    const dev=await launch({cwd:beta,name:'Dev server',argv:[devServer,'--port','5173']});
    const shell=await launch({cwd:beta,name:'Shell'});
    const deploy=await launch({cwd:beta,name:'Deploy',argv:['/usr/bin/env','API_TOKEN=abc123','/bin/sh']});
    await terminalRequest('/api/terminals/rename',{id:claude,name:'Reviewer'});
    await refresh();for(const id of [claude,dev,shell,deploy])selectPane(id,true);
    openWebPage('http://127.0.0.1:9/fixture-docs','Fixture docs',{quiet:true});
    return {claude,dev,shell,deploy};
  },[alpha,beta,devServer]);
  await page.waitForFunction(()=>document.querySelectorAll('#terminal .terminal-pane').length===5);
  await page.click('#pane-layout-button');await page.click('[data-layout="columns"]');
  await bufferHas(page,ids.claude,'fake-claude args: --model opus fix the failing tests');

  // The menu has both entries, in its own style, after Save & close desk.
  await page.click('#desk-button');
  const menu=await page.$$eval('#desk-menu .desk-new',nodes=>nodes.map(n=>[n.textContent,n.disabled]));
  check('the desk menu has Save desk as template… and New desk from template… after Save & close',()=>assert.deepEqual(menu,[['New desk',false],['Save & close desk',false],['Save desk as template…',false],['New desk from template…',false]]));
  await page.screenshot({path:path.join(OUT,'desk-templates-01-menu.png')});
  // With no templates yet, New desk from template has nothing to name or list; Save afterwards still shows both.
  await page.click('[data-desk-template-start]');await page.waitForSelector('#desk-template-dialog[open] .desk-template-empty');
  await page.click('#desk-template-dialog .close-dialog');await page.click('#desk-button');

  // Saving lists what each terminal keeps; the one carrying an environment value is left out with why.
  await page.click('[data-desk-template-save]');await page.waitForSelector('#desk-template-dialog[open] .desk-shutdown-list li');
  const saving=await rows(page);
  const saveShows=await page.evaluate(()=>['.desk-save-name','.desk-shutdown-list'].map(s=>!document.querySelector('#desk-template-dialog '+s).hidden));
  check('after an empty New desk from template, Save shows its name field and what it keeps',()=>assert.deepEqual(saveShows,[true,true]));
  check('saving keeps Claude with its model flag and first prompt, the dev server, the shell and the page',()=>assert.deepEqual(saving.filter(r=>r.tag==='Kept').map(r=>[r.name,r.note.replace(/ · [^·]*$/,''),r.prompt]),
    [['Reviewer','claude --model opus','fix the failing tests'],['Dev server',`${devServer} --port 5173`,null],['Shell','Shell',null],['Fixture docs','http://127.0.0.1:9/fixture-docs',null]]));
  check('a command carrying an environment value is not kept, and says why',()=>{const row=saving.find(r=>r.name==='Deploy');assert.equal(row.tag,'Not kept');assert.match(row.note,/environment value/);});
  const nameField=await page.$eval('#desk-template-name',input=>input.value);
  check('the name starts as the desk’s',()=>assert.equal(nameField,'Main'));
  await page.screenshot({path:path.join(OUT,'desk-templates-02-save.png')});
  await page.fill('[data-template-prompt]','Run the tests\nand report back');
  await page.click(`[data-template-drop="${ids.shell}"]`);
  assert.equal(await page.inputValue('textarea[data-template-prompt]'),'Run the tests\nand report back');
  await page.click(`[data-template-drop="${ids.shell}"]`);
  await page.fill('[data-template-prompt]','Run the tests and report back');
  await page.click(`[data-template-drop="${ids.shell}"]`);
  const dropped=(await rows(page)).find(r=>r.name==='Shell').tag;
  check('a terminal can be left out',()=>assert.equal(dropped,'Left out'));
  await page.fill('#desk-template-name','Review setup');
  await page.click('#confirm-desk-template');await page.waitForFunction(()=>!document.getElementById('desk-template-dialog').open);
  const stillRunning=await page.evaluate(async ids=>{const all=(await (await fetch('/api/agents')).json()).agents;return Object.values(ids).every(id=>all.find(a=>a.id===id)?.exit_code===null);},ids);
  check('saving a template stops nothing',()=>assert.ok(stillRunning));
  const stored=JSON.parse(fs.readFileSync(path.join(data,`desk-templates-${port}.json`),'utf8')).templates;
  check('the template is kept in the data folder, without the conversation or the environment value',()=>{
    assert.equal(stored.length,1);assert.equal(stored[0].name,'Review setup');
    assert.deepEqual(stored[0].terminals.map(t=>[t.name,t.kind,t.agent||t.command,t.args,t.prompt]),[['Reviewer','agent','claude',['--model','opus'],'Run the tests and report back'],['Dev server','custom',devServer,['--port','5173'],'']]);
    assert.deepEqual(stored[0].pages,[{ref:'p1',name:'Fixture docs',url:'http://127.0.0.1:9/fixture-docs'}]);
    assert.equal(stored[0].layout,'columns');
    assert.ok(!JSON.stringify(stored).includes('abc123'));
  });

  // Starting shows each command before anything runs, then opens the new desk with the panes in order.
  await page.click('#desk-button');await page.click('[data-desk-template-start]');
  await page.waitForSelector('#desk-template-dialog[open] .desk-shutdown-list li');
  const review=await rows(page),picked=await page.$$eval('[data-template-pick]',nodes=>nodes.map(n=>[n.querySelector('strong').textContent,n.querySelector('small').textContent,n.getAttribute('aria-selected')]));
  check('the template is listed and picked',()=>assert.deepEqual(picked,[['Review setup','2 terminals, 1 web page','true']]));
  check('each terminal shows exactly what it will run',()=>assert.deepEqual(review.map(r=>[r.name,r.note.replace(/ · [^·]*$/,''),r.tag]),
    [['Reviewer',"claude --model opus -- 'Run the tests and report back'",'Starts'],['Dev server',`${devServer} --port 5173`,'Starts'],['Fixture docs','http://127.0.0.1:9/fixture-docs','Opens']]));
  const startName=await page.$eval('#desk-template-name',input=>input.value);
  check('the new desk is named after the template',()=>assert.equal(startName,'Review setup'));
  await page.screenshot({path:path.join(OUT,'desk-templates-03-start.png')});
  const agentsBefore=(await page.evaluate(async()=>(await fetch('/api/agents')).json())).agents.length;
  await page.click('#confirm-desk-template');
  await page.waitForFunction(()=>document.querySelector('#desk-button .desk-name')?.textContent==='Review setup');
  await page.waitForFunction(()=>document.querySelectorAll('#terminal .terminal-pane').length===3);
  const started=await page.evaluate(()=>({layout:paneLayoutId,panes:openPaneIds.map(id=>webPages.has(id)?'page:'+webPages.get(id).name:agents.find(a=>a.id===id)?.display_name||agents.find(a=>a.id===id)?.name)}));
  check('the new desk opens with the template’s panes in order and its layout',()=>assert.deepEqual(started,{layout:'columns',panes:['Reviewer','Dev server','page:Fixture docs']}));
  const [reviewer,dev]=await page.evaluate(()=>openPaneIds.filter(id=>!webPages.has(id)));
  const fresh=await Promise.all([bufferHas(page,reviewer,'fake-claude args: --model opus -- Run the tests and report back'),bufferHas(page,dev,'fake-dev-server args: --port 5173')].map(p=>p.then(()=>true,()=>false)));
  check('each terminal starts fresh with its arguments and starting prompt',()=>assert.deepEqual(fresh,[true,true]));
  const agentsAfter=(await page.evaluate(async()=>(await fetch('/api/agents')).json())).agents.length;
  check('two new terminals started, and nothing on the first desk changed',()=>assert.equal(agentsAfter-agentsBefore,2));
  await page.screenshot({path:path.join(OUT,'desk-templates-04-started.png')});

  // Export: a file with the launch choices, no local id, no conversation, no environment.
  await page.click('#desk-button');await page.click('[data-desk-template-start]');await page.waitForSelector('#desk-template-dialog[open] [data-template-pick]');
  await page.hover('.desk-template-choice');
  const exportButton='#template-export-dialog [value=export]';
  await page.click('[data-template-export]');
  assert.equal(await page.locator('#template-export-dialog :checked').count(),0);
  await page.keyboard.press('Escape');
  await page.hover('.desk-template-choice');await page.click('[data-template-export]');
  const [minimal]=await Promise.all([page.waitForEvent('download'),page.click(exportButton)]);
  const stripped=JSON.parse(fs.readFileSync(await minimal.path(),'utf8'));
  assert.deepEqual(stripped.pages,[]);
  assert.ok(stripped.terminals.every(t=>!t.prompt));
  assert.deepEqual(stripped.panes.map(p=>p.ref),['t1','t2']);
  await page.hover('.desk-template-choice');await page.click('[data-template-export]');
  await page.check('#template-export-dialog [name=prompts]');
  await page.check('#template-export-dialog [name=pages]');
  const [download]=await Promise.all([page.waitForEvent('download'),page.click(exportButton)]);
  const file=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  check('the export is named for the template and holds the launch choices only',()=>{
    assert.equal(download.suggestedFilename(),'review-setup.agent-desk-template.json');
    assert.deepEqual(Object.keys(file),['format','version','name','layout','panes','terminals','pages']);
    assert.equal(file.pages.length,1);
    assert.equal(file.terminals[0].prompt,'Run the tests and report back');
    assert.equal(file.format,'agent-desk-desk-template');assert.ok(!('id' in file));
    assert.ok(!JSON.stringify(file).includes('abc123'));
  });

  // Import: a shared file whose account and folder are not here waits for a choice, and says so.
  const shared=path.join(root,'shared.json');
  fs.writeFileSync(shared,JSON.stringify({...file,name:'Shared setup',terminals:[...file.terminals,
    {ref:'t3',name:'Team Claude',kind:'agent',folder:alpha,agent:'claude-team',args:[],prompt:''},
    {ref:'t4',name:'Elsewhere',kind:'shell',folder:path.join(root,'missing'),args:[],prompt:''}],panes:[...file.panes,{ref:'t3'},{ref:'t4'}]}));
  await page.setInputFiles('#desk-template-dialog .desk-template-file',shared);
  await page.waitForFunction(()=>document.querySelector('[data-template-pick][aria-selected="true"] strong')?.textContent==='Shared setup');
  const imported=await rows(page);
  check('an imported template shows a missing account and a missing folder before anything starts',()=>{
    assert.equal(imported.find(r=>r.name==='Team Claude').account,true);
    assert.equal(imported.find(r=>r.name==='Elsewhere').tag,'No folder');
  });
  const blocked=await page.$eval('#confirm-desk-template',b=>[b.disabled,b.title]);
  check('Start waits until the missing account is picked or left out',()=>assert.deepEqual(blocked,[true,'Pick an account for 1 terminal first']));
  await page.screenshot({path:path.join(OUT,'desk-templates-05-import.png')});
  await page.selectOption('[data-template-account="t3"]','-');
  await page.click('#confirm-desk-template');
  await page.waitForSelector('#shutdown-desk-dialog[open]');
  const report=await page.$eval('#shutdown-desk-dialog',d=>[d.querySelector('h2').textContent,d.querySelector('.desk-shutdown-list').textContent]);
  check('a terminal whose folder is missing is reported, and the rest start',()=>{assert.equal(report[0],'“Shared setup” started with 2 of 3 sessions');assert.match(report[1],/does not exist here/);});
  await page.click('#shutdown-desk-dialog .close-dialog');

  // A file with a secret in it is refused whole, and the dialog says why.
  await page.click('#desk-button');await page.click('[data-desk-template-start]');await page.waitForSelector('#desk-template-dialog[open] [data-template-pick]');
  const bad=path.join(root,'bad.json');fs.writeFileSync(bad,JSON.stringify({...file,name:'Bad',terminals:[{...file.terminals[0],args:['--api-key','sk-test']}]}));
  await page.setInputFiles('#desk-template-dialog .desk-template-file',bad);
  await page.waitForFunction(()=>document.querySelector('#desk-template-dialog [role=alert]').textContent);
  const refusal=await page.$eval('#desk-template-dialog [role=alert]',el=>el.textContent);
  check('a file with a secret is refused with the reason',()=>assert.match(refusal,/Could not import bad\.json: .*secret/));
  const count=await page.$$eval('[data-template-pick]',nodes=>nodes.length);
  check('nothing was kept from it',()=>assert.equal(count,2));
  const notJson=path.join(root,'notes.json');fs.writeFileSync(notJson,'not json');
  await page.setInputFiles('#desk-template-dialog .desk-template-file',notJson);
  await page.waitForFunction(()=>/is not a JSON file/.test(document.querySelector('#desk-template-dialog [role=alert]').textContent));

  // Delete asks in the dialog, never with a browser confirm.
  await page.hover('.desk-template-choice:has([aria-selected="true"])');await page.click('.desk-template-choice:has([aria-selected="true"]) [data-template-delete]');
  const asking=await page.$eval('.desk-template-choice.deleting',el=>el.textContent);
  check('delete asks in place first',()=>assert.match(asking,/Delete “Shared setup”\?/));
  await page.click('[data-template-delete-confirm]');
  await page.waitForFunction(()=>document.querySelectorAll('[data-template-pick]').length===1);
  const left=await page.$$eval('[data-template-pick] strong',nodes=>nodes.map(n=>n.textContent));
  check('deleting removes only that template',()=>assert.deepEqual(left,['Review setup']));

  // A shared file with a command longer than its row, and a terminal missing both its folder and its account.
  const longTail='echo the-step-after-600-characters',elsewhere=path.join(root,'elsewhere.json');
  fs.writeFileSync(elsewhere,JSON.stringify({...file,name:'Elsewhere setup',pages:[],panes:[{ref:'t1'},{ref:'t2'}],terminals:[
    {ref:'t1',name:'Setup',kind:'custom',folder:alpha,command:'/bin/sh',mode:'direct',args:['-c','echo '+'x'.repeat(700)+'; '+longTail],prompt:''},
    {ref:'t2',name:'Far away',kind:'agent',folder:path.join(root,'missing'),agent:'claude-team',args:[],prompt:''}]}));
  await page.setInputFiles('#desk-template-dialog .desk-template-file',elsewhere);
  await page.waitForFunction(()=>document.querySelector('[data-template-pick][aria-selected="true"] strong')?.textContent==='Elsewhere setup');
  await page.waitForSelector('#desk-template-dialog .desk-shutdown-list li');
  const far=await page.$eval('#confirm-desk-template',b=>[b.disabled,b.title]);
  check('a terminal missing both its folder and its account does not hold Start back',()=>assert.deepEqual(far,[false,'']));
  const more=page.locator('[data-template-command="t1"]'),moreShown=await more.isVisible();
  const shortHidden=!(await page.locator('[data-template-command="t2"]').isVisible());
  check('a command too long for its row offers the whole of it; a short one with a long folder does not',()=>{assert.ok(moreShown);assert.ok(shortHidden);});
  await more.click();
  const whole=await page.$eval('.desk-template-command',el=>el.textContent),moreText=await more.textContent();
  check('the whole command opens below its row, up to its last step',()=>{assert.ok(whole.endsWith(longTail+"'"));assert.equal(moreText,'Hide command');});
  await page.screenshot({path:path.join(OUT,'desk-templates-08-full-command.png')});

  // Picking one template, then another before the first one's commands are back: Start is off in between,
  // and the late answer never replaces the latest pick.
  const [reviewId,elsewhereId]=await page.$$eval('[data-template-pick]',nodes=>nodes.map(n=>n.dataset.templatePick));
  let release;const held=new Promise(resolve=>release=resolve);
  await page.route('**/api/desks/template-review',async route=>{if(JSON.parse(route.request().postData()||'{}').id===reviewId)await held;await route.continue();});
  await page.click(`[data-template-pick="${reviewId}"]`);
  const between=await page.evaluate(()=>[document.getElementById('confirm-desk-template').disabled,document.querySelector('#desk-template-dialog .desk-shutdown-list').hidden]);
  check('picking another template turns Start off until its commands are back',()=>assert.deepEqual(between,[true,true]));
  await page.click(`[data-template-pick="${elsewhereId}"]`);
  await page.waitForFunction(()=>!document.querySelector('#desk-template-dialog .desk-shutdown-list').hidden);
  release();await page.waitForTimeout(800);
  const latest=await page.$eval('[data-template-pick][aria-selected="true"] strong',el=>el.textContent),latestRows=(await rows(page)).map(r=>r.name);
  check('a late answer for an earlier pick never replaces the latest one',()=>{assert.equal(latest,'Elsewhere setup');assert.deepEqual(latestRows,['Setup','Far away']);});
  await page.unroute('**/api/desks/template-review');
  await page.click('#desk-template-dialog .close-dialog');

  // 390px: both dialogs fit the screen.
  const phone=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2});
  const small=await phone.newPage();small.on('pageerror',error=>errors.push(error.message));
  await small.goto(base,{waitUntil:'domcontentloaded'});await small.waitForSelector('#desk-button .desk-name');await small.waitForTimeout(800);
  await small.evaluate(()=>switchDesk(desks.find(d=>d.name==='Main').id,{quiet:true}));await small.waitForTimeout(300);
  await small.click('#desk-button');await small.click('[data-desk-template-save]');await small.waitForSelector('#desk-template-dialog[open] .desk-shutdown-list li');
  const saveFits=await dialogFits(small);
  check('at 390px the save dialog fits the screen',()=>assert.ok(saveFits));
  await small.screenshot({path:path.join(OUT,'desk-templates-06-save-narrow.png')});
  await small.click('#desk-template-dialog .close-dialog');
  await small.click('#desk-button');await small.click('[data-desk-template-start]');await small.waitForSelector('#desk-template-dialog[open] .desk-shutdown-list li');
  const startFits=await dialogFits(small);
  check('at 390px the start dialog fits the screen',()=>assert.ok(startFits));
  await small.screenshot({path:path.join(OUT,'desk-templates-07-start-narrow.png')});
  await small.locator('.desk-template-choice').first().hover();
  await small.locator('[data-template-export]').first().click();
  assert.ok(await small.locator('#template-export-dialog').evaluate(d=>d.scrollWidth<=d.clientWidth&&d.getBoundingClientRect().right<=innerWidth));
  await small.screenshot({path:path.join(OUT,'desk-template-export-390.png')});
  await small.click('#template-export-dialog [value=cancel]');
  await phone.close();
  check('no page errors or native dialogs',()=>assert.deepEqual(errors,[]));
 }catch(error){failures.push('run');console.log('  FAIL  run :: '+(error.stack||error.message));}
 finally{
  await browser?.close();
  // Scope cleanup to this fixture's private supervisor, never any user session.
  const cleanup=spawnSync(python,['-c',"from agent_desk.terminal_supervisor import SupervisorClient; import sys; c=SupervisorClient(sys.argv[1],int(sys.argv[2]),start=False); [c.get(s['id']).stop() for s in c.list()]; c.shutdown()",data,String(port)],{cwd:repo,encoding:'utf8',timeout:15000});
  if(cleanup.status!==0)console.error('Fixture supervisor cleanup:',cleanup.stderr);
  server.kill('SIGTERM');
 }
 console.log(failures.length?`${failures.length} failed`:'desk-templates: all checks passed');
 process.exit(failures.length?1:0);
})();
