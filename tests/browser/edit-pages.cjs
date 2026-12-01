// Editing an automation or a workflow happens on its own page in place of the list, not in a pop-up.
require('./check-isolated-url.cjs');
const evidence=require('./evidence.cjs');
const {chromium}=require('playwright');const withAccounts=require('./accounts-fixture.cjs');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true});
 const failures=[];
 const check=(name,fn)=>{try{fn();console.log('  PASS  '+name);}catch(error){failures.push(name);console.log('  FAIL  '+name+' :: '+error.message);}};
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[],writes=[];await withAccounts(page);page.on('pageerror',e=>errors.push(e.message));
  const role=(id,name,o={})=>({id,name,kind:'watcher',scope:'Fixture scope',instructions:'Fixture instructions',cwd:'/Users/example/code/fixture-project',choice:'claude',command:'claude',mode:'/bin/zsh',...o});
  const agents={roles:[role('r1','Morning triage'),role('r2','Release notes')],runs:[],inbox:[]};
  const projects=[{name:'fixture-project',path:'/Users/example/code/fixture-project'},{name:'example-api',path:'/Users/example/code/example-api'},{name:'docs-site',path:'/Users/example/code/docs-site'}];
  const workflows={configs:[{id:'c1',name:'Morning triage',kind:'automation',role_id:'r1',timeout:3600},{id:'c2',name:'Unit tests',kind:'command',cwd:'/tmp/app',argv:['npm','test'],timeout:600}],workflows:[
   {id:'w1',name:'Morning triage',trigger:'cron',cron:'0 9 * * *',timezone:'UTC',enabled:true,next_due:Date.now()/1000+3600,nodes:[{id:'task-1',config_id:'c1',depends_on:[]}]},
   {id:'w2',name:'Pre-merge check',trigger:'manual',timezone:'UTC',enabled:true,next_due:null,nodes:[{id:'task-1',config_id:'c2',depends_on:[]},{id:'task-2',config_id:'c1',depends_on:['task-1']}]}],flows:[],executions:[]};
  await page.route('**/api/**',route=>{const request=route.request(),path=new URL(request.url()).pathname;
   if(path==='/api/special-agents/save'){const body=request.postDataJSON();writes.push(['save-role',body]);const saved={...body,id:body.id||'r9'};agents.roles=[...agents.roles.filter(r=>r.id!==saved.id),saved];return route.fulfill({json:saved});}
   if(path==='/api/workflows/save-config'){const body=request.postDataJSON();writes.push(['save-config',body]);const config={...body,id:'made-'+workflows.configs.length};workflows.configs.push(config);return route.fulfill({json:config});}
   if(path==='/api/workflows/save'){const body=request.postDataJSON();writes.push(['save',body]);return route.fulfill({json:body});}
   if(request.method()==='POST'&&!['/api/feedback','/api/editor/pending','/api/terminals/resize'].includes(path)){writes.push([path]);return route.fulfill({status:400,json:{error:'Fixture'}});}
   const data={'/api/agents':{agents:[]},'/api/feedback':{notes:[],deleted:[]},'/api/special-agents':agents,'/api/workflows':workflows,'/api/terminal-auth':{token:'fixture',cwd:'/tmp'},'/api/projects':{projects,roots:['/Users/example/code'],limited:false},'/api/event-bus':{sources:[],events:[],queued:0,capacity:256,policy:''},'/api/coordinators':{coordinators:[]}};
   return route.fulfill({json:data[path]||{}});});
  await page.goto(process.env.AGENT_DESK_TEST_URL);
  await page.locator('#open-workflows').click();
  await page.waitForFunction(()=>document.querySelectorAll('#automation-table .auto-tr[data-key]').length===3);
  const rows=page.locator('#automation-table .auto-tr[data-key]'),row=name=>rows.filter({has:page.locator('.auto-name strong',{hasText:name})});
  const auto=page.locator('#special-agent-dialog'),flow=page.locator('#schedule-dialog'),discard=page.locator('#edit-discard-dialog');
  const edit=async name=>{await row(name).locator('.auto-more-button').click();await page.locator('.auto-menu').getByRole('menuitem',{name:'Edit'}).click();};

  // An automation's page.
  await edit('Morning triage');
  const opened={list:await page.locator('#automation-table').isVisible(),eyebrow:await page.locator('#special-agent-eyebrow').textContent(),title:await page.locator('#special-agent-title').textContent(),
   access:await page.locator('#special-access [aria-checked=true] b').textContent(),examples:await page.locator('#special-examples').isVisible(),times:await page.locator('#special-times .edit-time strong').allTextContents(),used:await page.locator('#special-used').innerText(),
   note:await page.locator('#special-access-note').textContent(),del:await page.locator('#special-delete-card').isVisible(),focus:await page.evaluate(()=>document.activeElement.id),job:await page.locator('#special-kind').isVisible(),modal:await auto.evaluate(d=>d.matches(':modal'))};
  check('Edit opens the automation\'s page in place of the list, not a pop-up',()=>{assert.equal(opened.list,false);assert.equal(opened.modal,false);assert.equal(opened.eyebrow,'Edit automation');assert.equal(opened.title,'Morning triage');assert.equal(opened.focus,'special-name');});
  check('the job is one choice, whether it can change files, and it says how that is enforced for Claude',()=>{assert.equal(opened.job,false);assert.equal(opened.access,'Read only');assert.match(opened.note,/^Partly enforced: Claude’s file tools/);});
  check('editing shows its own times, the workflow it is a step of, Delete, and no examples',()=>{assert.deepEqual(opened.times,['Every day at 09:00']);assert.match(opened.used,/Step 2 of\s*Pre-merge check/);assert.equal(opened.del,true);assert.equal(opened.examples,false);});
  await page.screenshot({path:evidence('edit-pages-01-automation.png'),fullPage:true});

  await page.locator('#special-cwd').click();
  await page.waitForFunction(()=>document.querySelectorAll('#special-cwd-list li').length===3);
  const listed=await page.locator('#special-cwd-list li b').allTextContents();
  await page.locator('#special-cwd').fill('api');
  const filtered=await page.locator('#special-cwd-list li').allInnerTexts();
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  const picked={value:await page.locator('#special-cwd').inputValue(),hint:await page.locator('#special-cwd-hint').textContent(),dirty:await page.locator('#special-agent-dialog .edit-dirty').isVisible()};
  check('the working directory lists the projects it found, filters as you type, and takes a typed path too',()=>{assert.deepEqual(listed,['fixture-project','example-api','docs-site']);assert.deepEqual(filtered.map(t=>t.split('\n')[0]),['example-api','Use “api”']);});
  check('picking a project fills its path and says which project it is',()=>assert.deepEqual(picked,{value:'/Users/example/code/example-api',hint:'✓ example-api',dirty:true}));

  await page.keyboard.press('Escape');
  const asked=await discard.evaluate(d=>d.open);
  await page.locator('.edit-discard-keep').click();
  const kept=await auto.evaluate(d=>d.open);
  check('leaving with unsaved changes asks first, and Keep editing stays',()=>{assert.equal(asked,true);assert.equal(kept,true);});

  await page.locator('#special-access [data-access=write]').click();
  const writeNote=await page.locator('#special-access-note').textContent();
  await page.locator('#special-choice').selectOption('grok');const grokNote=await page.locator('#special-access-note').textContent();
  await page.locator('#special-access [data-access=read]').click();const grokRead=await page.locator('#special-access-note').textContent();
  await page.locator('#special-choice').selectOption('claude');await page.locator('#special-access [data-access=write]').click();
  check('the note follows the choice and the harness',()=>{assert.match(writeNote,/^It may edit files/);assert.equal(grokNote,writeNote);assert.equal(grokRead,'Asked in its instructions only. Agent Desk can’t enforce this for Grok yet.');});
  await page.locator('#special-agent-form button[type=submit]').click();
  await page.waitForFunction(()=>!document.getElementById('special-agent-dialog').open);
  const saved={body:writes.find(w=>w[0]==='save-role')?.[1],list:await page.locator('#automation-table').isVisible(),open:await row('Morning triage').getAttribute('aria-expanded'),toast:await page.locator('#toast').textContent()};
  check('Can prepare changes saves it as a fixer, with the picked folder',()=>{assert.equal(saved.body.kind,'fixer');assert.equal(saved.body.cwd,'/Users/example/code/example-api');assert.equal(saved.body.id,'r1');});
  check('Save goes back to the list with that row open and says it saved',()=>{assert.equal(saved.list,true);assert.equal(saved.open,'true');assert.equal(saved.toast,'Saved Morning triage.');});

  await edit('Release notes');
  await page.locator('#special-scope').fill('Changed');
  await page.locator('#special-agent-dialog .edit-back').click();
  await page.locator('.edit-discard-confirm').click();
  await page.locator('#automation-table').waitFor({timeout:3000}).catch(()=>{});
  const discarded={open:await auto.evaluate(d=>d.open),list:await page.locator('#automation-table').isVisible(),writes:writes.filter(w=>w[0]==='save-role').length};
  check('Discard changes goes back without saving',()=>assert.deepEqual(discarded,{open:false,list:true,writes:1}));

  // A new automation starts from an example.
  await page.locator('#new-special-agent').click();
  await page.locator('#special-examples-toggle').click();
  const examples=await page.locator('#special-example-list b').allTextContents();
  await page.locator('#special-example-list button',{hasText:'Prepare a fix'}).click();
  const fresh={eyebrow:await page.locator('#special-agent-eyebrow').textContent(),name:await page.locator('#special-name').inputValue(),title:await page.locator('#special-agent-title').textContent(),access:await page.locator('#special-access [aria-checked=true] b').textContent(),instructions:await page.locator('#special-instructions').inputValue(),times:await page.locator('#special-times').innerText(),del:await page.locator('#special-delete-card').isVisible()};
  check('＋ New automation opens the same page with examples to start from',()=>{assert.equal(fresh.eyebrow,'New automation');assert.deepEqual(examples,['Watch for work','Prepare a fix','Research a topic']);assert.equal(fresh.del,false);assert.match(fresh.times,/Only when you press Run/);});
  check('an example fills the name, instructions and whether it can change files',()=>{assert.equal(fresh.name,'Prepare a fix');assert.equal(fresh.title,'Prepare a fix');assert.equal(fresh.access,'Can prepare changes');assert.match(fresh.instructions,/prepare a focused local fix/);});
  await page.screenshot({path:evidence('edit-pages-02-new-automation.png'),fullPage:true});
  await page.locator('#special-scope').fill('docs/');
  await page.locator('#special-add-time').click();
  const addedTime=await page.locator('#special-times .edit-time').evaluate(r=>r.innerText.replace(/\s+/g,' '));
  await page.locator('#special-agent-form button[type=submit]').click();
  await page.waitForFunction(()=>!document.getElementById('special-agent-dialog').open);
  const created=await page.waitForFunction(()=>document.querySelector('#automation-table .auto-tr[data-key="role:r9"]')?.getAttribute('aria-expanded')==='true',null,{timeout:5000}).then(()=>true,()=>false);
  check('creating one goes to the list with the new row open',()=>assert.ok(created));
  const timeSaved=writes.filter(w=>w[0]==='save').at(-1)?.[1];
  check('a time added before the first save is saved with it',()=>{assert.match(addedTime,/Monday–Friday at 09:00 Saved when you save/);assert.equal(timeSaved?.name,'Prepare a fix');assert.equal(timeSaved?.cron,'0 9 * * 1-5');assert.equal(timeSaved?.update,false);assert.equal(timeSaved?.nodes.length,1);});

  // A workflow's page.
  await edit('Pre-merge check');
  const wf={eyebrow:await page.locator('#schedule-eyebrow').textContent(),title:await page.locator('#schedule-title').textContent(),steps:await page.locator('#schedule-tasks .schedule-step-pick').evaluateAll(s=>s.map(x=>x.selectedOptions[0].textContent)),
   waits:await page.locator('#schedule-tasks .schedule-rail-wait').evaluateAll(d=>d.map(x=>x.textContent)),map:await page.locator('#schedule-map .auto-dag-node strong').allTextContents(),trigger:await page.locator('#schedule-trigger-seg [aria-checked=true]').textContent(),modal:await flow.evaluate(d=>d.matches(':modal'))};
  check('Edit opens the workflow\'s page with named steps, what each waits for, and its map',()=>{assert.equal(wf.modal,false);assert.equal(wf.eyebrow,'Edit workflow');assert.equal(wf.title,'Pre-merge check');assert.deepEqual(wf.steps,['Unit tests','Morning triage']);assert.deepEqual(wf.waits,['Runs first','Starts when Unit tests succeeds·Run alongside step 1']);assert.deepEqual(wf.map,['Unit tests','Morning triage']);assert.equal(wf.trigger,'By hand');});
  await page.locator('#schedule-add-task').click();
  const steps=page.locator('#schedule-tasks .schedule-rail-step');
  const added={steps:await steps.count(),wait:await steps.nth(2).locator('.schedule-rail-wait').evaluate(w=>w.firstChild.textContent+w.querySelector('b').textContent),grows:await steps.nth(1).evaluate(s=>s.classList.contains('grow')),hint:await page.locator('.schedule-rail-hint').textContent(),map:await page.locator('#schedule-map .auto-dag-node').count(),laterChoices:await steps.nth(1).locator('.schedule-wait').count()};
  check('a new step joins the rail under the last one, the map redraws, and a step cannot wait for one after it',()=>{assert.deepEqual(added,{steps:3,wait:'Starts when Morning triage',grows:true,hint:'Waits for step 3 to succeed',map:3,laterChoices:0});});
  await steps.nth(2).getByRole('button',{name:'Run alongside step 2'}).click();
  const along={steps:await steps.count(),side:await steps.nth(1).locator('.schedule-task').count(),wait:await steps.nth(1).locator('.schedule-rail-wait').textContent(),columns:await page.locator('#schedule-map .auto-dag-node').evaluateAll(n=>new Set(n.map(x=>x.style.left)).size)};
  check('Run alongside puts a step beside the one above it on one dot, side by side on the map',()=>assert.deepEqual(along,{steps:2,side:2,wait:'Both start when Unit tests succeeds·Run one after another',columns:2}));
  await page.locator('#schedule-add-task').click();
  const joinedBoth=await steps.nth(2).locator('.schedule-rail-wait b').textContent();
  check('a step added after two side-by-side steps waits for both',()=>assert.match(joinedBoth,/^Morning triage and \S/));
  await steps.nth(1).getByRole('button',{name:'Run one after another'}).click();
  const split=await steps.count();
  await steps.nth(2).locator('.schedule-task').getByRole('button',{name:/^Remove /}).click();
  const rejoined={steps:await steps.count(),wait:await steps.nth(2).locator('.schedule-rail-wait').evaluate(w=>w.firstChild.textContent+w.querySelector('b').textContent),chips:await steps.nth(2).locator('.schedule-chip').count()};
  check('Run one after another splits them, and removing a step joins the next one to what it waited for',()=>{assert.equal(split,4);assert.deepEqual(rejoined,{steps:3,wait:'Starts when Morning triage',chips:0});});
  await page.locator('#schedule-trigger-seg [data-trigger=cron]').click();
  const cron={fields:await page.locator('#schedule-cron-fields').isVisible(),pressed:await page.locator('#schedule-trigger-seg [aria-checked=true]').textContent(),dirty:await page.locator('#schedule-dialog .edit-dirty').isVisible()};
  check('Repeat shows when it repeats, and edits mark the page unsaved',()=>assert.deepEqual(cron,{fields:true,pressed:'Repeat',dirty:true}));
  await page.screenshot({path:evidence('edit-pages-03-workflow.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:520});
  const pinned=await page.evaluate(async()=>{const scroller=document.getElementById('workflows-page');scroller.scrollTop=scroller.scrollHeight;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const back=document.querySelector('#schedule-dialog .edit-back').getBoundingClientRect(),save=document.querySelector('#schedule-form button[type=submit]').getBoundingClientRect(),top=scroller.getBoundingClientRect().top;const out={scrolled:scroller.scrollTop>0,back:back.top>=top&&back.top<top+40,save:save.top>=top&&save.bottom<innerHeight,stuck:document.querySelector('#schedule-dialog .edit-top').classList.contains('stuck')};scroller.scrollTop=0;return out;});
  await page.setViewportSize({width:1440,height:900});
  check('scrolled down a workflow in a short window, ← Automations and Save stay at the top of the page',()=>assert.deepEqual(pinned,{scrolled:true,back:true,save:true,stuck:true}));
  await page.locator('#schedule-form button[type=submit]').click();

  await page.waitForFunction(()=>!document.getElementById('schedule-dialog').open,null,{timeout:5000});
  const body=writes.filter(w=>w[0]==='save').at(-1)[1];
  check('saving sends each step and what it waits for',()=>{assert.equal(body.trigger,'cron');assert.deepEqual(body.nodes.map(n=>[n.id,n.depends_on]),[['task-1',[]],['task-2',['task-1']],['task-4',['task-2']]]);});
  const back={open:await row('Pre-merge check').getAttribute('aria-expanded'),toast:await page.locator('#toast').textContent()};
  check('Save goes back to the list with the workflow\'s row open',()=>assert.deepEqual(back,{open:'true',toast:'Saved Pre-merge check.'}));
  await page.locator('#new-workflow').click();
  const blank={eyebrow:await page.locator('#schedule-eyebrow').textContent(),title:await page.locator('#schedule-title').textContent(),del:await page.locator('#schedule-delete-card').isVisible()};
  check('＋ Workflow opens an empty workflow page',()=>assert.deepEqual(blank,{eyebrow:'New workflow',title:'Untitled workflow',del:false}));
  await page.keyboard.press('Escape');

  // Narrow.
  await page.setViewportSize({width:390,height:844});
  if(await row('Pre-merge check').getAttribute('aria-expanded')!=='true')await row('Pre-merge check').locator('.auto-line').click();
  await page.locator('.auto-drop-links').getByRole('button',{name:'Edit'}).click();
  await flow.waitFor();
  const narrow=await page.evaluate(()=>{const map=document.querySelector('#schedule-map');return {over:document.documentElement.scrollWidth-innerWidth,list:getComputedStyle(map.querySelector('.auto-steps')).display,board:getComputedStyle(map.querySelector('.auto-dag-board')).display,scrolls:map.scrollWidth>map.clientWidth};});
  await page.screenshot({path:evidence('edit-pages-04-narrow.png'),fullPage:true});
  check('at 390px the page fits and the step map stays a graph that scrolls sideways in its box',()=>{assert.ok(narrow.over<=0,'overflow '+narrow.over);assert.deepEqual([narrow.list,narrow.board,narrow.scrolls],['none','block',true]);});
  check('no page errors',()=>assert.deepEqual(errors,[]));
 }catch(error){failures.push(error.message);console.log('  FAIL  '+error.stack);}
 finally{await browser.close();}
 if(failures.length){console.log(`FAIL: ${failures.length} edit page check(s)`);process.exit(1);}
 console.log('PASS: edit pages: automations and workflows edit on their own page in place of the list; can-it-change-files choice, examples on new, project picker that also takes a typed path, schedules and delete on the page; named steps with what each waits for, a live map, trigger buttons; unsaved changes ask first; Save returns to the row; 390px; mocked APIs');
})();
