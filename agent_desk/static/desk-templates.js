// Desk templates: a desk's panes and how each terminal starts, kept on the server under a name
// (desk_templates.py), so a new desk can start the same way. A template keeps launch choices, never
// conversations: starting one opens fresh sessions. Both dialogs reuse the save dialog's rows, and
// starting always shows every command first, since a template imported from a file can run anything.
let templateState=null,templateList=[];
const templateIcons={
  save:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5 13.5 5.5 8 8.5 2.5 5.5z"/><path d="m2.5 8.5 5.5 3 5.5-3"/><path d="m2.5 11.2 5.5 3 5.5-3"/></svg>',
  start:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><path d="M11.25 9.5v3.5M9.5 11.25H13"/></svg>',
  export:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5M4.8 6.8 8 10l3.2-3.2M3 13.5h10"/></svg>',
  page:'<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.5 2.3 5.5S9.6 11.9 8 13.5M8 2.5C6.4 4.1 5.7 6 5.7 8s.7 3.9 2.3 5.5"/></svg>'
};
const templateAvatar=(harness,id)=>`<span class="session-avatar" style="--agent-color:${agentColor(id)}">${harness==='page'?'WEB':avatarMarks[harness]||(harness==='custom'?'$_':'AI')}</span>`;
const templateSummary=t=>[t.terminals&&plural(t.terminals,'terminal'),t.pages&&plural(t.pages,'web page')].filter(Boolean).join(', ')||'Empty';
// The next free desk name from a template's, as "Release 2", "Release 3".
const freeDeskName=name=>deskNameTaken(name)?[...Array(98)].map((_,i)=>`${name.slice(0,36)} ${i+2}`).find(n=>!deskNameTaken(n))||name:name;
function templateDialog(mode,desk){
  const dialog=$('#desk-template-dialog');
  dialog.classList.toggle('starting',mode==='start');
  dialog.querySelector('.desk-shutdown-mark').innerHTML=mode==='start'?`<span class="desk-template-mark">${templateIcons.start}</span>`:deskMark(desk);
  dialog.querySelector('[role=alert]').textContent='';
  dialog.querySelector('.desk-save-name').hidden=false;dialog.querySelector('.desk-shutdown-list').hidden=false;
  return dialog;
}
function setTemplateName(value){
  const input=$('#desk-template-name');input.value=value;
  $('#desk-template-dialog .desk-save-mark').innerHTML=deskMark({id:templateState?.mode==='start'?'template':activeDesk().id,name:value||'?'});
}
// Saving: each terminal on this desk is shown with what the template keeps for it, or why it is left out.
async function openTemplateSave(){
  const desk=activeDesk(),plan=shutdownPlan(),local=plan.stop.filter(a=>!a.remote_node);
  closeDeskMenu(false);
  let preview;
  try{preview=await terminalRequest('/api/desks/template-preview',{ids:local.map(a=>a.id),layout:deskLayout()});}catch(error){toast('Could not check what this desk keeps: '+error.message);return;}
  const kept=new Map(preview.sessions.map(s=>[s.id,s])),left=new Map(preview.left.map(x=>[x.id,x.reason]));
  const why=agent=>left.get(agent.id)||(agent.coordinator_workspace?'Coordinators are not kept in templates':agent.remote_node?'Remote sessions are not kept in templates':'Already finished, so there is nothing to start again');
  const pages=openPaneIds.filter(id=>webPages.has(id)).map(id=>({id,...webPages.get(id)}));
  templateState={mode:'save',desk:desk.id,drop:new Set(),prompts:new Map(preview.sessions.filter(s=>s.prompt).map(s=>[s.id,s.prompt])),open:new Set()};
  const dialog=templateDialog('save',desk);
  dialog.querySelector('h2').textContent='Save desk as template';
  dialog.querySelector('.desk-shutdown-lede').textContent='Keeps the layout and how each terminal starts: its agent or command, folder, arguments and starting prompt. Check for private information before sharing. Nothing stops.';
  setTemplateName(desk.name);
  const sessions=[...plan.stop,...plan.close,...plan.clear];
  const row=agent=>{
    const entry=kept.get(agent.id),dropped=templateState.drop.has(agent.id),label=sessionTitle(agent);
    if(!entry)return `<li class="kept">${templateAvatar(agent.harness,agent.id)}<span class="desk-shutdown-name"><strong>${escapeHTML(label)}</strong><small title="${escapeHTML(why(agent))}">${escapeHTML(why(agent))}</small></span><span class="desk-shutdown-outcome">Not kept</span><span class="desk-shutdown-drop" aria-hidden="true"></span></li>`;
    const prompt=templateState.prompts.get(agent.id)||'',showPrompt=entry.kind==='agent'&&!dropped&&(prompt||templateState.open.has(agent.id));
    // What it runs, without the prompt, which has its own field below.
    const runs=entry.kind==='shell'?'Shell':[entry.command||entry.agent,...entry.args].join(' ');
    return `<li data-template-id="${escapeHTML(agent.id)}" class="${dropped?'dropped':'saved'}${showPrompt?' with-prompt':''}">${templateAvatar(entry.harness,agent.id)}<span class="desk-shutdown-name"><strong>${escapeHTML(entry.name)}</strong><small title="${escapeHTML(runs+' · '+entry.folder)}">${escapeHTML(runs)}${entry.readouts?' · readouts':''} · ${escapeHTML(shortPath(entry.folder))}</small></span>`+
      (entry.kind==='agent'&&!dropped&&!showPrompt?`<button type="button" class="text-button desk-template-add-prompt" data-template-add-prompt="${escapeHTML(agent.id)}">Add prompt</button>`:'')+
      `<span class="desk-shutdown-outcome">${dropped?'Left out':'Kept'}</span><button type="button" class="desk-option-action desk-shutdown-drop${dropped?'':' danger'}" data-template-drop="${escapeHTML(agent.id)}" title="${dropped?'Keep it after all':'Leave it out'}" aria-label="${escapeHTML(`${dropped?'Keep':'Leave out'} ${entry.name}`)}">${dropped?deskIcons.restore:deskIcons.close}</button>`+
      (showPrompt?`<label class="desk-template-prompt"><span>Prompt</span><textarea rows="2" data-template-prompt="${escapeHTML(agent.id)}" maxlength="8000" spellcheck="false" placeholder="Sent to it when it starts" aria-label="Starting prompt for ${escapeHTML(entry.name)}">${escapeHTML(prompt)}</textarea></label>`:'')+`</li>`;
  };
  const pageRow=page=>{const dropped=templateState.drop.has(page.id),reason=left.get(page.id);
    return `<li data-template-id="${escapeHTML(page.id)}" class="${reason?'kept':dropped?'dropped':'saved'}">${templateAvatar('page',page.id)}<span class="desk-shutdown-name"><strong>${escapeHTML(page.name||page.url)}</strong><small>${escapeHTML(page.url)}</small></span><span class="desk-shutdown-outcome"${reason?` title="${escapeHTML(reason)}"`:''}>${reason?'Not kept':dropped?'Left out':'Kept'}</span>`+
      (reason?'<span class="desk-shutdown-drop" aria-hidden="true"></span>':`<button type="button" class="desk-option-action desk-shutdown-drop${dropped?'':' danger'}" data-template-drop="${escapeHTML(page.id)}" title="${dropped?'Keep it after all':'Leave it out'}" aria-label="${escapeHTML(`${dropped?'Keep':'Leave out'} ${page.name||page.url}`)}">${dropped?deskIcons.restore:deskIcons.close}</button>`)+'</li>';};
  const confirm=$('#confirm-desk-template'),keepable=[...kept.keys(),...pages.filter(p=>!left.has(p.id)).map(p=>p.id)];
  templateState.render=()=>{
    dialog.querySelector('.desk-shutdown-list').innerHTML=sessions.map(row).join('')+pages.map(pageRow).join('');
    const count=keepable.filter(id=>!templateState.drop.has(id)).length;
    confirm.disabled=!count;confirm.title=count?'':'Nothing on this desk can be kept in a template';confirm.textContent='Save template';
  };
  templateState.confirm=saveTemplate;
  templateState.render();
  confirm.hidden=false;dialog.querySelector('.close-dialog').textContent='Cancel';
  dialog.showModal();$('#desk-template-name').select();
}
async function saveTemplate(){
  const dialog=$('#desk-template-dialog'),confirm=$('#confirm-desk-template'),{drop,prompts}=templateState,plan=shutdownPlan();
  confirm.disabled=true;confirm.textContent='Saving…';
  try{
    const result=await terminalRequest('/api/desks/template-save',{name:$('#desk-template-name').value,ids:plan.stop.filter(a=>!a.remote_node).map(a=>a.id),layout:deskLayout(drop),drop:[...drop],prompts:Object.fromEntries(prompts)});
    templateList=result.templates;dialog.close();
    toast(`Saved template “${result.template.name}” · start a desk from it with New desk from template…`);
  }catch(error){dialog.querySelector('[role=alert]').textContent=error.message;templateState.render();}
}
// Starting: pick a template, see what each terminal will run, name the desk, then start it.
async function openTemplateStart(){
  closeDeskMenu(false);
  try{templateList=(await terminalRequest('/api/desks/templates',{})).templates;}catch(error){toast('Could not load desk templates: '+error.message);return;}
  templateState={mode:'start',picked:null,review:null,choices:new Map(),expanded:new Set(),deleting:null};
  const dialog=templateDialog('start');
  dialog.querySelector('h2').textContent='New desk from template';
  dialog.querySelector('.desk-shutdown-lede').textContent='Starts a desk with the template’s panes. Every terminal starts a new session in its folder; nothing resumes.';
  templateState.render=renderTemplateStart;templateState.confirm=startTemplate;
  dialog.querySelector('.close-dialog').textContent='Cancel';
  dialog.showModal();
  await pickTemplate(templateList.at(-1)?.id||null);
}
async function pickTemplate(id){
  const state=templateState;
  Object.assign(state,{picked:id,review:null,choices:new Map(),expanded:new Set(),deleting:null});
  $('#desk-template-dialog [role=alert]').textContent='';
  renderTemplateStart();
  if(!id)return;
  let review=null,problem='';
  try{review=await terminalRequest('/api/desks/template-review',{id});}catch(error){problem=error.message;}
  // Only the latest pick in this dialog may fill it: Start reviews exactly what it will start.
  if(templateState!==state||state.picked!==id||!$('#desk-template-dialog').open)return;
  $('#desk-template-dialog [role=alert]').textContent=problem;
  state.review=review;setTemplateName(freeDeskName(review?.name||''));
  renderTemplateStart();
}
function renderTemplateStart(){
  const dialog=$('#desk-template-dialog'),{picked,review,choices,expanded,deleting}=templateState,confirm=$('#confirm-desk-template');
  const choice=t=>deleting===t.id
    ?`<div class="desk-template-choice deleting"><span class="desk-template-choice-name"><strong>Delete “${escapeHTML(t.name)}”?</strong><small>Desks already started from it keep running.</small></span><button type="button" class="desk-new-save desk-template-delete-confirm" data-template-delete-confirm="${escapeHTML(t.id)}">Delete</button><button type="button" class="text-button" data-template-delete-cancel>Keep</button></div>`
    :`<div class="desk-template-choice${t.id===picked?' picked':''}"><button type="button" role="option" aria-selected="${t.id===picked}" data-template-pick="${escapeHTML(t.id)}"><span class="desk-template-choice-name"><strong>${escapeHTML(t.name)}</strong><small>${escapeHTML(templateSummary(t))}${t.imported?' · imported':''}</small></span></button>`+
      `<span class="desk-option-actions"><button type="button" class="desk-option-action" data-template-export="${escapeHTML(t.id)}" title="Export “${escapeHTML(t.name)}” to a file" aria-label="Export ${escapeHTML(t.name)}">${templateIcons.export}</button><button type="button" class="desk-option-action danger" data-template-delete="${escapeHTML(t.id)}" title="Delete “${escapeHTML(t.name)}”" aria-label="Delete ${escapeHTML(t.name)}">${deskIcons.remove}</button></span></div>`;
  dialog.querySelector('.desk-template-choices').innerHTML=templateList.length?templateList.map(choice).join('')
    :'<p class="desk-template-empty">No templates yet. Save one from a desk’s menu with Save desk as template…, or import a file someone shared.</p>';
  const ready=picked&&review;
  dialog.querySelector('.desk-save-name').hidden=!ready;dialog.querySelector('.desk-shutdown-list').hidden=!ready;
  confirm.hidden=!templateList.length;
  if(!ready){confirm.disabled=true;confirm.textContent='Start desk';return;}
  const row=r=>{
    const avatar=templateAvatar(r.kind==='custom'?'custom':r.harness,r.ref),where=escapeHTML(shortPath(r.folder));
    const small=`<small title="${escapeHTML(r.command+' · '+r.folder)}"><span class="desk-template-runs">${escapeHTML(r.command)}</span>${r.readouts?' · readouts':''} · ${where}</small>`;
    // A command its row cuts short, or does not show while it waits for an account, opens in full below it.
    const open=expanded.has(r.ref),more=`<button type="button" class="text-button desk-template-add-prompt desk-template-more" data-template-command="${escapeHTML(r.ref)}" aria-expanded="${open}"${open?'':' hidden'}>${open?'Hide command':'Full command'}</button>`;
    const full=open?`<code class="desk-template-command">${escapeHTML(r.command)}</code>`:'';
    if(r.missing_folder)return `<li class="kept">${avatar}<span class="desk-shutdown-name"><strong>${escapeHTML(r.name)}</strong>${small}</span>${more}<span class="desk-shutdown-outcome" title="Its folder ${escapeHTML(r.folder)} does not exist here, so it will not start">No folder</span>${full}</li>`;
    if(!r.needs_account)return `<li class="saved">${avatar}<span class="desk-shutdown-name"><strong>${escapeHTML(r.name)}</strong>${small}</span>${more}<span class="desk-shutdown-outcome">Starts</span>${full}</li>`;
    const pickedAccount=choices.get(r.ref),options=reopenAccountOptions(r.harness).map(([id,label])=>`<option value="${escapeHTML(id)}"${pickedAccount===id?' selected':''}>${escapeHTML(label)}</option>`).join('');
    return `<li class="needs-account${pickedAccount===''?' dropped':''}">${avatar}<span class="desk-shutdown-name"><strong>${escapeHTML(r.name)}</strong><small title="${escapeHTML(r.command)}">No “${escapeHTML(r.agent)}” account here · ${where}</small></span>`+
      `${more}<select class="desk-reopen-account" required data-template-account="${escapeHTML(r.ref)}" aria-label="Account for ${escapeHTML(r.name)}"><option value="" disabled${pickedAccount===undefined?' selected':''}>Pick an account</option>${options}<option value="-"${pickedAccount===''?' selected':''}>Leave it out</option></select>${full}</li>`;
  };
  const page=p=>`<li class="saved">${templateAvatar('page',p.ref)}<span class="desk-shutdown-name"><strong>${escapeHTML(p.name||p.url)}</strong><small>${escapeHTML(p.url)}</small></span><span class="desk-shutdown-outcome">Opens</span></li>`;
  const list=dialog.querySelector('.desk-shutdown-list');
  list.innerHTML=review.sessions.map(row).join('')+review.pages.map(page).join('')||'<li class="kept"><span class="desk-shutdown-name"><small>This template has no panes.</small></span></li>';
  for(const button of list.querySelectorAll('[data-template-command][hidden]')){const row=button.closest('li'),runs=row.querySelector('.desk-template-runs');if(!runs||runs.getBoundingClientRect().right>row.querySelector('.desk-shutdown-name small').getBoundingClientRect().right+1)button.hidden=false;}
  // A terminal whose folder is missing does not start, so it needs no account either.
  const waiting=review.sessions.filter(r=>r.needs_account&&!r.missing_folder&&!choices.has(r.ref)).length;
  confirm.disabled=Boolean(waiting);confirm.title=waiting?`Pick an account for ${plural(waiting,'terminal')} first`:'';confirm.textContent='Start desk';
}
async function startTemplate(){
  const dialog=$('#desk-template-dialog'),confirm=$('#confirm-desk-template'),{picked,choices}=templateState;
  confirm.disabled=true;confirm.textContent='Starting…';
  let result;
  try{result=await terminalRequest('/api/desks/template-start',{id:picked,name:$('#desk-template-name').value,accounts:Object.fromEntries(choices)});}
  catch(error){dialog.querySelector('[role=alert]').textContent=error.message;renderTemplateStart();return;}
  dialog.close();await reopened(result.desk,result,'started');
}
function exportTemplate(id){
  const dialog=$('#template-export-dialog'),form=dialog.querySelector('form'),alert=dialog.querySelector('[role=alert]');
  const template=templateList.find(item=>item.id===id);
  form.reset();alert.textContent='';
  form.elements.pages.closest('label').hidden=!template.pages;
  form.elements.prompts.closest('label').hidden=!template.terminals;
  form.elements.pages.checked=!template.terminals;
  const submit=async event=>{
    if(event.submitter?.value!=='export')return;
    event.preventDefault();
    const button=event.submitter;
    button.disabled=true;
    try{
      const {file}=await terminalRequest('/api/desks/template-export',{id,prompts:form.elements.prompts.checked,pages:form.elements.pages.checked});
      if(!dialog.open||form.onsubmit!==submit)return;
      const link=document.createElement('a'),slug=file.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'desk';
      link.href=URL.createObjectURL(new Blob([JSON.stringify(file,null,2)+'\n'],{type:'application/json'}));link.download=`${slug}.agent-desk-template.json`;
      document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      dialog.close();
      toast(`Exported “${file.name}”`);
    }catch(error){if(form.onsubmit===submit)alert.textContent='Could not export it: '+error.message;}
    finally{if(form.onsubmit===submit)button.disabled=false;}
  };
  form.onsubmit=submit;
  form.querySelector('[value=export]').disabled=false;
  dialog.showModal();
}
async function importTemplate(file){
  const alert=$('#desk-template-dialog [role=alert]');alert.textContent='';
  if(file.size>1048576){alert.textContent='That file is too large to be a desk template';return;}
  let value;
  try{value=JSON.parse(await file.text());}catch{alert.textContent=`${file.name} is not a JSON file`;return;}
  try{
    const result=await terminalRequest('/api/desks/template-import',{template:value});
    templateList=result.templates;await pickTemplate(result.template.id);
    toast(`Imported “${result.template.name}” · check each command before starting it`);
  }catch(error){alert.textContent=`Could not import ${file.name}: ${error.message}`;}
}
async function deleteTemplate(id){
  try{templateList=(await terminalRequest('/api/desks/template-delete',{id})).templates;}
  catch(error){$('#desk-template-dialog [role=alert]').textContent=error.message;return;}
  if(templateState.picked===id)return pickTemplate(templateList.at(-1)?.id||null);
  templateState.deleting=null;renderTemplateStart();
}
document.addEventListener('DOMContentLoaded',()=>{
  const dialog=$('#desk-template-dialog'),list=dialog.querySelector('.desk-shutdown-list'),choices=dialog.querySelector('.desk-template-choices'),file=dialog.querySelector('.desk-template-file');
  $('#confirm-desk-template').onclick=()=>templateState?.confirm();
  $('#desk-template-name').oninput=event=>dialog.querySelector('.desk-save-mark').innerHTML=deskMark({id:templateState?.mode==='start'?'template':activeDesk().id,name:event.target.value.trim()||'?'});
  $('#desk-template-name').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();$('#confirm-desk-template').click();}};
  dialog.querySelector('.desk-template-import').onclick=()=>file.click();
  file.onchange=()=>{if(file.files[0])importTemplate(file.files[0]);file.value='';};
  list.onclick=event=>{
    const drop=event.target.closest('[data-template-drop]'),add=event.target.closest('[data-template-add-prompt]'),command=event.target.closest('[data-template-command]');
    if(command){const ref=command.dataset.templateCommand;templateState.expanded.has(ref)?templateState.expanded.delete(ref):templateState.expanded.add(ref);renderTemplateStart();list.querySelector(`[data-template-command="${CSS.escape(ref)}"]`)?.focus();}
    else if(drop){const id=drop.dataset.templateDrop;templateState.drop.has(id)?templateState.drop.delete(id):templateState.drop.add(id);templateState.render();list.querySelector(`[data-template-drop="${CSS.escape(id)}"]`)?.focus();}
    else if(add){templateState.open.add(add.dataset.templateAddPrompt);templateState.render();list.querySelector(`[data-template-prompt="${CSS.escape(add.dataset.templateAddPrompt)}"]`)?.focus();}
  };
  list.oninput=event=>{const input=event.target.closest('[data-template-prompt]');if(input)templateState.prompts.set(input.dataset.templatePrompt,input.value);};
  list.onchange=event=>{
    const select=event.target.closest('[data-template-account]');if(!select)return;
    templateState.choices.set(select.dataset.templateAccount,select.value==='-'?'':select.value);
    renderTemplateStart();list.querySelector(`[data-template-account="${CSS.escape(select.dataset.templateAccount)}"]`)?.focus();
  };
  choices.onclick=event=>{
    const pick=event.target.closest('[data-template-pick]'),out=event.target.closest('[data-template-export]'),remove=event.target.closest('[data-template-delete]'),sure=event.target.closest('[data-template-delete-confirm]');
    if(sure)deleteTemplate(sure.dataset.templateDeleteConfirm);
    else if(event.target.closest('[data-template-delete-cancel]')){templateState.deleting=null;renderTemplateStart();}
    else if(remove){templateState.deleting=remove.dataset.templateDelete;renderTemplateStart();choices.querySelector('[data-template-delete-cancel]')?.focus();}
    else if(out)exportTemplate(out.dataset.templateExport);
    else if(pick&&pick.dataset.templatePick!==templateState.picked)pickTemplate(pick.dataset.templatePick);
  };
  choices.onkeydown=event=>{
    if(event.key==='Escape'&&templateState?.deleting){event.preventDefault();event.stopPropagation();templateState.deleting=null;renderTemplateStart();}
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return;
    const items=[...choices.querySelectorAll('[data-template-pick]')],index=items.indexOf(document.activeElement);if(index<0)return;
    event.preventDefault();const next=items[(index+(event.key==='ArrowDown'?1:items.length-1))%items.length];next.focus();next.click();
  };
});
