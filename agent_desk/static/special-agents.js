(() => {
let state={roles:[],inbox:[],runs:[]},editing=null,loading=false,signature='';
const templates={watcher:'Review the specified sources for actionable work. Explain relevance, urgency, and a suggested next step. Include source links and use stable source IDs. Report missing access explicitly. Do not send messages or modify sources.',fixer:'Investigate issues within the repository scope, prepare a focused local fix, and run relevant tests. Return changed files, validation, uncertainties, and a review summary. Do not merge, deploy, or post messages.',researcher:'Investigate the specified topic using available sources. Return evidence, source links, open questions, and recommended next steps.',custom:'Complete the scoped task and return findings or changes for review.'};
const el=id=>document.getElementById(id);
function commandChoice(){const choice=el('special-choice').value,config=launchSettings[choice]||launchChoices[choice];el('special-command').value=config.command||'';el('special-mode').value=config.mode||'direct';el('special-command').closest('details').open=choice==='custom';}
function editor(role){editing=role?.id||null;const dialog=el('special-agent-dialog');dialog.dataset.role=editing||'';el('special-agent-eyebrow').textContent=role?'Edit automation':'New automation';el('special-kind').value=role?.kind||'watcher';for(const key of ['name','scope','instructions','cwd','choice','command','mode'])el('special-'+key).value=role?.[key]||({instructions:templates.watcher,cwd:terminalDefaultCwd,choice:'claude',mode:'/bin/zsh'}[key]||'');if(!role)commandChoice();el('special-error').textContent='';
 el('special-examples').hidden=!!role;showExamples(false);el('special-delete-card').hidden=!role;syncAccess();nameTitle();closeCwdList();cwdHint();loadProjects();window.loadEditTimes?.(role?.id);window.openEditPage(dialog);el('special-name').focus({preventScroll:true});}
// The job only says, in the agent's prompt, whether it may change files: fixers may, the rest are read-only.
function syncAccess(){const kind=el('special-kind').value,write=kind==='fixer';for(const b of el('special-access').querySelectorAll('[data-access]'))b.setAttribute('aria-checked',String((b.dataset.access==='write')===write));const icon=el('special-agent-icon');icon.dataset.kind=kind;icon.innerHTML=window.automationKindIcon?.(kind)||'';accessNote();}
// Say what actually holds it to that: Codex's sandbox, Claude's file permissions, or only its instructions.
function accessNote(){const choice=el('special-choice').value,harness=launchChoices[choice]?.harness||choice,label=el('special-choice').selectedOptions[0]?.textContent.split(' · ')[0]||'This harness';
 el('special-access-note').textContent=el('special-kind').value==='fixer'?'It may edit files in its working directory and run tests. It is told never to commit, merge, deploy or post.'
  :harness==='codex'?'Enforced: Codex’s sandbox only lets it write its own report.'
  :harness==='claude'?'Partly enforced: Claude’s file tools can’t change the working directory. Shell commands are told not to change anything.'
  :`Asked in its instructions only. Agent Desk can’t enforce this for ${label} yet.`;}
for(const b of el('special-access').querySelectorAll('[data-access]'))b.onclick=()=>{const kind=el('special-kind').value;el('special-kind').value=b.dataset.access==='write'?'fixer':kind==='fixer'?'watcher':kind;syncAccess();window.markEditDirty?.(el('special-agent-dialog'));};
const EXAMPLES=[['watcher','Watch for work','Review sources and flag what needs attention, with links.'],['fixer','Prepare a fix','Fix issues in the repository locally and run the tests.'],['researcher','Research a topic','Investigate and summarize with sources and open questions.']];
function showExamples(open){const list=el('special-example-list');list.hidden=!open;el('special-examples-toggle').setAttribute('aria-expanded',String(open));if(!open||list.children.length)return;
 for(const [kind,title,detail] of EXAMPLES){const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');const t=document.createElement('b');t.textContent=title;const d=document.createElement('small');d.textContent=detail+(kind==='fixer'?' · Can prepare changes':' · Read only');b.append(t,d);
  b.onclick=()=>{el('special-kind').value=kind;el('special-instructions').value=templates[kind];if(!el('special-name').value.trim()){el('special-name').value=title;nameTitle();}syncAccess();showExamples(false);window.markEditDirty?.(el('special-agent-dialog'));el('special-instructions').focus();};list.append(b);}}
el('special-examples-toggle').onclick=()=>showExamples(el('special-example-list').hidden);
document.addEventListener('click',event=>{if(!el('special-example-list').hidden&&!event.target.closest('#special-examples'))showExamples(false);});
function nameTitle(){el('special-agent-title').textContent=el('special-name').value.trim()||'Untitled automation';}
el('special-name').addEventListener('input',nameTitle);
// Working directory: pick a project Agent Desk found, or type any folder.
let projects=null,cwdActive=-1,cwdTyped=false;
let projectsLoading=null;
function loadProjects(){if(projects)return Promise.resolve();return projectsLoading||=(async()=>{try{projects=(await terminalRequest('/api/projects')).projects||[];}catch{projects=[];}cwdHint();if(document.activeElement===el('special-cwd'))cwdList();})();}
function cwdHint(bad){const value=el('special-cwd').value.trim(),match=projects?.find(p=>p.path===value),hint=el('special-cwd-hint');hint.className='edit-hint'+(bad?' bad':match?' ok':'');hint.textContent=bad?'No folder at that path':match?'✓ '+match.name:value?'Checked when you save':'Pick a project, or type a path';}
function closeCwdList(){el('special-cwd-list').hidden=true;el('special-cwd').setAttribute('aria-expanded','false');el('special-cwd').removeAttribute('aria-activedescendant');cwdActive=-1;}
function pickCwd(path){el('special-cwd').value=path;closeCwdList();cwdHint();window.markEditDirty?.(el('special-agent-dialog'));}
function cwdList(){const input=el('special-cwd'),list=el('special-cwd-list'),value=input.value.trim(),exact=projects?.some(p=>p.path===value),query=cwdTyped&&!exact?value.toLowerCase():'';
 const items=(projects||[]).filter(p=>!query||(p.name+' '+p.path).toLowerCase().includes(query)).slice(0,8).map(p=>[p.name,shortPath(p.path),p.path]);
 if(!projects)items.unshift(['Looking for projects…','You can type a path meanwhile','']);
 if(value&&!exact)items.push([cwdTyped?`Use “${shortPath(value)}”`:shortPath(value),cwdTyped?'Type or paste any folder path':'Current folder',value]);
 list.replaceChildren();items.forEach(([title,detail,path],i)=>{const li=document.createElement('li');li.id='special-cwd-option-'+i;li.setAttribute('role','option');li.classList.toggle('typed',path===value&&!exact&&cwdTyped);const t=document.createElement('b');t.textContent=title;const d=document.createElement('small');d.textContent=detail;li.append(t,d);li.onmousedown=e=>e.preventDefault();if(path)li.onclick=()=>pickCwd(path);else li.setAttribute('aria-disabled','true');list.append(li);});
 list.hidden=!items.length;input.setAttribute('aria-expanded',String(!list.hidden));cwdActive=-1;}
function moveCwd(step){const options=[...el('special-cwd-list').children].filter(o=>o.getAttribute('aria-disabled')!=='true');if(!options.length)return;cwdActive=(cwdActive+step+options.length)%options.length;options.forEach((o,i)=>o.setAttribute('aria-selected',String(i===cwdActive)));el('special-cwd').setAttribute('aria-activedescendant',options[cwdActive].id);options[cwdActive].scrollIntoView({block:'nearest'});}
el('special-cwd').addEventListener('focus',()=>{cwdTyped=false;cwdList();loadProjects();});
el('special-cwd').addEventListener('input',()=>{cwdTyped=true;cwdList();cwdHint();});
el('special-cwd').addEventListener('blur',()=>setTimeout(closeCwdList,120));
el('special-cwd').addEventListener('keydown',event=>{const open=!el('special-cwd-list').hidden;
 if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();if(!open)cwdList();moveCwd(event.key==='ArrowDown'?1:-1);}
 else if(event.key==='Enter'&&open&&cwdActive>=0){event.preventDefault();[...el('special-cwd-list').children].filter(o=>o.getAttribute('aria-disabled')!=='true')[cwdActive]?.click();}
 else if(event.key==='Escape'&&open){event.preventDefault();closeCwdList();}});
el('special-delete').onclick=()=>{const role=state.roles.find(r=>r.id===editing);if(role)confirmDelete(role);};
const RUN_STATES={launching:['Starting','running'],running:['Running','running'],review:['Ready for review','review'],
 blocked:['Blocked','problem'],failed:['Failed','problem'],interrupted:['Interrupted','problem']};
const KIND_LABELS={watcher:'Watcher',fixer:'Fixer',researcher:'Researcher',custom:'Custom'};
const scheduleLabel=(s,short)=>window.scheduleLabel(s,short);
const deleteDialog=document.createElement('dialog');
deleteDialog.className='schedule-delete-dialog automation-delete-dialog';deleteDialog.setAttribute('aria-labelledby','automation-delete-title');
deleteDialog.innerHTML='<h2 id="automation-delete-title">Delete this automation?</h2><p class="automation-delete-name"></p><p class="muted automation-delete-note"></p><ul class="automation-delete-uses"></ul><p class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button automation-delete-cancel">Keep it</button><button type="button" class="button automation-delete-confirm">Delete automation</button></div>';
document.body.append(deleteDialog);
let deletingRole=null,deletingUses=null,deleting=false;
deleteDialog.querySelector('.automation-delete-cancel').onclick=()=>deleteDialog.close();
deleteDialog.addEventListener('cancel',event=>{if(deleting)event.preventDefault();});
function confirmDelete(role){
 if(deleting)return;deletingRole=role.id;
 deleteDialog.querySelector('.automation-delete-name').textContent=role.name;
 // The schedules that go with it are named before anything goes.
 const uses=role.uses||{configs:[],schedules:[]},list=deleteDialog.querySelector('.automation-delete-uses');deletingUses=uses;list.replaceChildren();
 for(const schedule of uses.schedules){const row=document.createElement('li');const name=document.createElement('span');name.textContent=schedule.name;const what=document.createElement('span');what.className='automation-delete-what';
  what.textContent=scheduleLabel(schedule)+' · '+(schedule.others?`keeps its other ${schedule.others} task${schedule.others===1?'':'s'}`:'deleted');row.append(name,what);list.append(row);}
 list.hidden=!uses.schedules.length;
 const removed=uses.schedules.filter(s=>!s.others).length;
 deleteDialog.querySelector('.automation-delete-note').textContent=uses.schedules.length?'Workflows use it, and deleting it changes them as listed. Findings it already sent stay in your Inbox.':'It stops being available to run or schedule. Findings it already sent stay in your Inbox.';
 deleteDialog.querySelector('.automation-delete-confirm').textContent=removed?`Delete and remove ${removed} schedule${removed===1?'':'s'}`:'Delete automation';
 const running=state.runs.some(run=>run.role_id===role.id&&['launching','running'].includes(run.state));
 deleteDialog.querySelector('[role=alert]').textContent=running?'It is running now. Wait for the run to finish or stop its session, then delete it.':'';
 deleteDialog.querySelector('.automation-delete-confirm').disabled=running;
 deleteDialog.showModal();deleteDialog.querySelector('.automation-delete-cancel').focus();
}
deleteDialog.querySelector('.automation-delete-confirm').onclick=async()=>{
 if(deleting)return;deleting=true;
 const buttons=[...deleteDialog.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
 try{
  await terminalRequest('/api/special-agents/delete',{id:deletingRole,remove_schedules:!!deletingUses?.configs.length});
  deleteDialog.close();const page=el('special-agent-dialog');if(page.open&&page.dataset.role===deletingRole){page.dataset.dirty='';page.close();}await refreshSpecial();toast('Automation deleted.');
 }catch(error){
  deleteDialog.querySelector('[role=alert]').textContent=error.message==='Not found'?'Restart Agent Desk to enable deleting automations. Nothing has been deleted.':error.message;
 }finally{deleting=false;buttons.forEach(b=>b.disabled=false);}
};
async function runNow(role){
 const result=await terminalRequest('/api/special-agents/launch',{id:role.id,desk:activeDesk().id});const session=result.session;
 sessionLaunchProfiles[session.id]={harness:launchChoices[role.choice].harness,launch_label:role.name};
 try{localStorage.setItem('agent-desk-session-profiles',JSON.stringify(sessionLaunchProfiles));}catch{}
 agents.unshift({...session,project:session.cwd.split('/').pop()});freshTerminalIds.add(session.id);demo=false;selectPane(session.id);await refreshSpecial();
}
function render(){
 window.updateAutomationInbox?.(state);
 window.renderAutomationTable?.();
}
window.automationActions={state:()=>state,run:runNow,edit:editor,remove:confirmDelete,kinds:KIND_LABELS,runStates:RUN_STATES};

async function refreshSpecial(){if(loading)return;loading=true;try{state=await terminalRequest('/api/special-agents');el('special-status').textContent='';window.setInboxStatus?.('');render();const page=el('special-agent-dialog');if(page.open&&editing&&!state.roles.some(r=>r.id===editing))el('special-error').textContent='This automation was deleted in another window. Copy anything you need from this page, then leave it.';}catch(e){el('special-status').textContent='Could not load automations. Check the local server connection.';window.setInboxStatus?.('Could not refresh saved findings. Showing the last loaded inbox.');}finally{loading=false;}}
el('open-workflows').addEventListener('click',refreshSpecial);el('open-sessions').onclick=()=>switchPage('agents');document.querySelectorAll('.page-back').forEach(button=>button.onclick=()=>switchPage('agents'));el('new-special-agent').onclick=()=>editor();el('special-choice').onchange=()=>{commandChoice();accessNote();};
let savingRole=false;
el('special-agent-form').onsubmit=async event=>{event.preventDefault();if(savingRole)return;savingRole=true;const submit=event.submitter||el('special-agent-form').querySelector('[type=submit]');submit.disabled=true;try{const payload={id:editing||''};for(const key of ['name','kind','scope','instructions','cwd','choice','command','mode'])payload[key]=el('special-'+key).value;const saved=await terminalRequest('/api/special-agents/save',payload);editing=saved.id;await refreshSpecial();const dialog=el('special-agent-dialog');dialog.dataset.role=saved.id;await window.saveEditTimes?.(saved);dialog.dataset.saved=saved.name;dialog.dataset.savedKey='role:'+saved.id;dialog.close();}catch(e){el('special-error').textContent=e.message;if(/working directory/.test(e.message))cwdHint(true);}finally{savingRole=false;submit.disabled=false;}};
window.refreshAutomations=refreshSpecial;window.automationRoles=()=>state.roles;
refreshSpecial();setInterval(refreshSpecial,5000);
})();
