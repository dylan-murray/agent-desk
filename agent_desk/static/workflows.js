(() => {
  let data={configs:[],workflows:[],flows:[],executions:[]},workflowEditing=null,configEditing=null,configKind='command',stepSaved=null,scheduleSaving=false,workflowUpdating=false,taskRows=[],agentMap=false,mapFocusId=null,loading=false,refreshPromise=null;
  const $id=id=>document.getElementById(id),labels={queued:'Queued',starting:'Starting',running:'Running',ready:'Ready',succeeded:'Succeeded',failed:'Failed',blocked:'Blocked',skipped:'Skipped',cancelled:'Cancelled',interrupted:'Interrupted'};
  function node(tag,text,cls=''){const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;}
  function button(label,fn){const b=node('button',label,'button');b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){toast(e.message);}finally{b.disabled=false;}};return b;}
  const date=value=>value?new Date(value*1000).toLocaleString():'—';
  async function request(action,payload){const result=await terminalRequest('/api/workflows/'+action,payload);await refresh();return result;}
  async function logs(run){const result=await terminalRequest('/api/workflows/logs?id='+encodeURIComponent(run.id));$id('run-log-content').textContent=result.text;$id('run-log-title').textContent='Output · '+(data.configs.find(c=>c.id===run.config_id)?.name||run.config_name||run.node_id||run.id);$id('run-log-dialog').showModal();}
  function showRun(run){if(run.terminal_id){demo=false;selectPane(run.terminal_id);}else logs(run);}
  const configDeleteDialog=document.createElement('dialog');configDeleteDialog.id='run-config-delete-dialog';configDeleteDialog.className='schedule-delete-dialog';configDeleteDialog.setAttribute('aria-labelledby','run-config-delete-title');
  configDeleteDialog.innerHTML='<h2 id="run-config-delete-title">Delete this command?</h2><p class="schedule-delete-name"></p><p class="muted">Past runs, their output and Inbox results stay available.</p><p class="muted config-delete-usage"></p><p class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button config-delete-cancel">Keep it</button><button type="button" class="button config-delete-confirm">Delete command</button></div>';
  document.body.append(configDeleteDialog);let deletingConfig=null,configDeleting=false;
  function openDeleteConfig(config){
    if(configDeleting)return;deletingConfig=config.id;
    configDeleteDialog.querySelector('.schedule-delete-name').textContent=config.name;
    const used=data.workflows.filter(w=>w.nodes.some(n=>n.config_id===config.id)).map(w=>w.name);
    configDeleteDialog.querySelector('.config-delete-usage').textContent=used.length?'Used by '+used.join(', ')+'. Take it out of those workflows, or delete them first.':'';
    configDeleteDialog.querySelector('[role=alert]').textContent='';configDeleteDialog.showModal();configDeleteDialog.querySelector('.config-delete-cancel').focus();
  }
  configDeleteDialog.querySelector('.config-delete-cancel').onclick=()=>configDeleteDialog.close();
  configDeleteDialog.addEventListener('cancel',event=>{if(configDeleting)event.preventDefault();});
  configDeleteDialog.querySelector('.config-delete-confirm').onclick=async()=>{
    if(configDeleting)return;configDeleting=true;const buttons=[...configDeleteDialog.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
    try{
      await terminalRequest('/api/workflows/delete-config',{id:deletingConfig});
      data.configs=data.configs.filter(c=>c.id!==deletingConfig);for(const task of taskRows)if(task.config_id===deletingConfig)task.config_id='';renderTaskRows();render();configDeleteDialog.close();if($id('run-config-dialog').open)$id('run-config-dialog').close();await refresh();
    }catch(error){configDeleteDialog.querySelector('.config-delete-usage').textContent='';configDeleteDialog.querySelector('[role=alert]').textContent=error.message==='Not found'?'Restart Agent Desk to activate deleting commands. A restart stops managed agent terminals. This command has not been deleted.':error.message;}
    finally{configDeleting=false;buttons.forEach(b=>b.disabled=false);}
  };
  const deleteDialog=document.createElement('dialog');deleteDialog.className='schedule-delete-dialog';deleteDialog.setAttribute('aria-labelledby','schedule-delete-title');
  deleteDialog.innerHTML='<h2 id="schedule-delete-title"></h2><p class="schedule-delete-name"></p><p class="muted">Future runs will stop. Results from past runs stay in your Inbox.</p><p class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button schedule-delete-cancel"></button><button type="button" class="button schedule-delete-confirm"></button></div>';
  document.body.append(deleteDialog);let deletingSchedule=null,deleting=false;
  function openDeleteSchedule(workflow){if(deleting)return;deletingSchedule=workflow.id;const noun=solo(workflow)?'schedule':'workflow';deleteDialog.querySelector('h2').textContent=`Delete ${noun}?`;deleteDialog.querySelector('.schedule-delete-cancel').textContent='Keep '+noun;deleteDialog.querySelector('.schedule-delete-confirm').textContent='Delete '+noun;deleteDialog.querySelector('.schedule-delete-name').textContent=workflow.name;deleteDialog.querySelector('[role="alert"]').textContent='';deleteDialog.showModal();deleteDialog.querySelector('.schedule-delete-cancel').focus();}
  deleteDialog.querySelector('.schedule-delete-cancel').onclick=()=>deleteDialog.close();
  deleteDialog.addEventListener('cancel',event=>{if(deleting)event.preventDefault();});
  deleteDialog.querySelector('.schedule-delete-confirm').onclick=async()=>{
    if(deleting)return;deleting=true;const buttons=[...deleteDialog.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);
    try{
      await terminalRequest('/api/workflows/delete',{id:deletingSchedule});
      data.workflows=data.workflows.filter(w=>w.id!==deletingSchedule);render();deleteDialog.close();if($id('schedule-dialog').open)$id('schedule-dialog').close();await refresh();window.refreshAutomations?.();
    }catch(error){deleteDialog.querySelector('[role="alert"]').textContent=error.message==='Not found'?'The backend needs a restart to enable schedule deletion. Your schedule has not been deleted.':error.message;}
    finally{deleting=false;buttons.forEach(b=>b.disabled=false);}
  };
  const ICONS={play:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9l7-4.5z"/></svg>',clock:'<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.3"/></svg>',
    edit:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3.5 12.5 5.5 6 12H4v-2z"/></svg>',trash:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.6 8h4.8l.6-8"/></svg>',
    map:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="4.5" height="3.5" rx="1"/><rect x="9.5" y="10" width="4.5" height="3.5" rx="1"/><path d="M4.25 6v2.5a1.5 1.5 0 0 0 1.5 1.5H9.5"/></svg>',
    more:'<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/></svg>'};
  const KIND_ICONS={workflow:ICONS.map,
    watcher:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>',
    researcher:'<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4"/><path d="m10 10 3.5 3.5"/></svg>',
    fixer:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 2.5a3 3 0 0 0-3.2 4.1L2.8 11.1a1.2 1.2 0 0 0 1.7 1.7L9 8.3a3 3 0 0 0 4.1-3.2l-1.8 1.8-1.7-.4-.4-1.7z"/></svg>',
    custom:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2"/></svg>'};
  const FLOW_TONES={queued:'running',starting:'running',running:'running',ready:'running',succeeded:'review',failed:'problem',blocked:'problem',interrupted:'problem',cancelled:'idle',skipped:'idle'};
  window.scheduleLabel=(s,short=false)=>{
    const when=s.trigger==='cron'?(window.scheduleControls?.describe(s.cron,short)||s.cron):s.trigger==='once'?'Once · '+new Date(s.at*1000).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):s.trigger==='event'?(s.event?.source_id&&window.eventControls?'On '+window.eventControls.name(s.event.source_id)+' events':'On an event'):'Run by hand';
    return when+(s.enabled?'':' · paused');
  };
  window.nextRunLabel=ts=>{
    if(!ts)return '';const at=new Date(ts*1000),now=new Date(),days=Math.round((new Date(at.getFullYear(),at.getMonth(),at.getDate())-new Date(now.getFullYear(),now.getMonth(),now.getDate()))/864e5);
    return (days===0?'Today':days===1?'Tomorrow':days>1&&days<7?at.toLocaleDateString([],{weekday:'short'}):at.toLocaleDateString([],{month:'short',day:'numeric'}))+' '+at.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  };
  const configOf=id=>data.configs.find(c=>c.id===id);
  const solo=workflow=>workflow.nodes.length===1&&configOf(workflow.nodes[0].config_id)?.kind==='automation';
  const latestFlow=workflow=>data.flows.find(f=>f.workflow_id===workflow.id);
  const automationWorkflows=roleId=>data.workflows.filter(w=>w.nodes.some(n=>{const c=configOf(n.config_id);return c?.kind==='automation'&&c.role_id===roleId;}));
  let loaded=false;
  window.automationSchedules=roleId=>loaded&&data.configs.some(c=>c.kind==='automation'&&c.role_id===roleId)?automationWorkflows(roleId).map(w=>({id:w.id,name:w.name,trigger:w.trigger,cron:w.cron,at:w.at,timezone:w.timezone,enabled:w.enabled,event:w.event,next_due:w.next_due,others:w.nodes.length-1})):null;
  async function runWorkflow(workflow){await request('run',{id:workflow.id});toast('Started '+workflow.name+'.');}
  const esc=text=>String(text??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const link=(label,fn,className='')=>{const b=button(label,fn);b.className=('text-button auto-link '+className).trim();return b;};
  const timed=s=>s.trigger!=='manual';
  const roleSchedules=role=>loaded&&data.configs.some(c=>c.kind==='automation'&&c.role_id===role.id)?automationWorkflows(role.id):(role.uses?.schedules||[]);
  const eventWord=s=>{const r=s.event?.predicate;return r?.op==='equals'&&typeof r.value==='string'&&r.value.length<=24?r.value:'';};
  const eventRule=s=>{const r=s.event.predicate;return r.op==='exists'?`only if ${r.field} is set`:`only if ${r.field} ${r.op==='contains'?'contains':'is'} “${typeof r.value==='string'?r.value:JSON.stringify(r.value)}”`;};
  function scheduleSummary(list){
    if(!list.length)return {text:'Not scheduled',none:true};
    if(list.length===1&&list[0].trigger==='event'){const word=eventWord(list[0]);return {text:word?`On ${word} events`:'On events',paused:!list[0].enabled,title:window.scheduleLabel({...list[0],enabled:true})+(list[0].event?.predicate?' · '+eventRule(list[0]):'')};}
    if(list.length===1)return {text:window.scheduleLabel({...list[0],enabled:true},true),paused:!list[0].enabled&&timed(list[0])};
    const on=list.filter(s=>s.enabled).length;
    return {text:`${list.length} times · ${on===list.length?'all on':on?on+' on':'all paused'}`,paused:!on,title:list.map(s=>window.scheduleLabel(s)).join('\n')};
  }
  function nextSummary(list){
    const due=list.filter(s=>s.enabled&&s.next_due).sort((a,b)=>a.next_due-b.next_due)[0];
    if(due)return {text:window.nextRunLabel(due.next_due),title:date(due.next_due)};
    if(!list.length)return {text:'—',muted:true};
    if(list.some(timed)&&!list.some(s=>s.enabled&&timed(s)))return {text:'Paused',muted:true};
    const ev=list.find(s=>s.trigger==='event');
    if(ev){const word=eventWord(ev),source=ev.event?.source_id&&window.eventControls?window.eventControls.name(ev.event.source_id):'';return {text:word?`Next ${word}`:'Next event',sub:source,title:'Runs each time '+(source||'its source')+' sends a matching event'+(ev.event?.predicate?' ('+eventRule(ev)+')':'')};}
    return {text:'On demand',muted:true};
  }
  async function setSchedules(list,enabled){for(const s of list.filter(timed))await terminalRequest('/api/workflows/toggle',{id:s.id,enabled});await refresh();window.refreshAutomations?.();}
  function rowSwitch(list,name){
    const b=document.createElement('button');b.type='button';b.className='auto-switch';b.setAttribute('role','switch');
    const usable=list.some(timed),on=list.some(s=>s.enabled&&timed(s));b.setAttribute('aria-checked',String(on));b.disabled=!usable;
    b.setAttribute('aria-label',(list.length>1?`All ${list.length} schedules for `:'Schedule for ')+name);
    b.title=!usable?(list.length?'Runs by hand, so there is nothing to pause':'Not scheduled'):on?(list.length>1?`Pause all ${list.length} schedules`:'Pause its schedule'):(list.length>1?`Turn all ${list.length} schedules on`:'Turn its schedule on');
    b.onclick=async event=>{event.stopPropagation();b.disabled=true;try{await setSchedules(list,!on);}catch(e){toast(e.message);b.disabled=false;}};
    return b;
  }
  // Typical time is the median of the last ten successful runs, so one hung run doesn't skew it.
  function typicalOf(item){
    const ok=item.kind==='automation'?'review':'succeeded',times=runsOf(item).filter(r=>r.state===ok&&r.finished>r.created).sort((a,b)=>b.created-a.created).slice(0,10).map(r=>r.finished-r.created).sort((a,b)=>a-b);
    if(times.length<3)return null;const m=times.length>>1;return times.length%2?times[m]:(times[m-1]+times[m])/2;
  }
  const roughly=seconds=>seconds<60?Math.max(1,Math.round(seconds))+'s':seconds<3600?Math.round(seconds/60)+'m':Math.round(seconds/360)/10+'h';
  const perRun=seconds=>'~'+roughly(seconds);
  const longerThanUsual=(item,seconds)=>!!item.typical&&seconds>Math.max(item.typical*2.5,item.typical+120);
  const needsLookAt=item=>item.tone==='problem'||item.slow;
  function withTiming(item){const run=item.kind==='automation'?item.run:item.latest;item.typical=typicalOf(item);item.slow=item.tone==='running'&&!!run&&longerThanUsual(item,Date.now()/1000-run.created);return item;}
  function itemsForTable(){
    const actions=window.automationActions,agentsState=actions?.state()||{roles:[],runs:[]};
    const roles=agentsState.roles.map(role=>{const run=agentsState.runs.find(r=>r.role_id===role.id),[label,tone]=actions.runStates[run?.state]||['Never run','idle'];
      const all=roleSchedules(role),own=loaded?all.filter(w=>!w.nodes||solo(w)):all;
      return withTiming({key:'role:'+role.id,kind:'automation',role,run,label,tone,name:role.name,badge:actions.kinds[role.kind]||role.kind,schedules:own,usedIn:loaded?all.filter(w=>w.nodes&&!solo(w)):[],when:run?.created});});
    const flows=data.workflows.filter(w=>!solo(w)).map(workflow=>{const latest=latestFlow(workflow);
      return withTiming({key:'wf:'+workflow.id,kind:'workflow',workflow,latest,label:latest?labels[latest.state]||latest.state:'Never run',tone:FLOW_TONES[latest?.state]||'idle',name:workflow.name,badge:'Workflow',schedules:[workflow],when:latest?.created});});
    return {roles,flows};
  }
  let openKey=null,detailKey=null,menuKey=null,needsLook=false,tableSignature='';
  // Jobs (one automation each) and workflows are listed apart, each under its heading, when there are both.
  const GROUPS=[['automation','Jobs','One agent with one job, run when you ask or on a schedule.'],
                ['workflow','Workflows','Jobs run as steps, each starting once the steps before it finish.']];
  const rerender=()=>{tableSignature='';renderAutomationTable();};
  const focusRow=key=>$id('automation-table').querySelector(`.auto-tr[data-key="${CSS.escape(key)}"]`)?.focus();
  function openDetail(key){detailKey=key;openKey=null;menuKey=null;historyFilters.state='all';expandedRuns.clear();rerender();$id('workflows-page').scrollTop=0;$id('automation-back').focus({preventScroll:true});}
  function closeDetail(){const key=detailKey;detailKey=null;openKey=key;rerender();if(key)focusRow(key);}
  function toggleRow(key){openKey=openKey===key?null:key;menuKey=null;rerender();focusRow(key);}
  function showRow(key){openKey=key;menuKey=null;rerender();const row=$id('automation-table').querySelector(`.auto-tr[data-key="${CSS.escape(key)}"]`);row?.scrollIntoView({behavior:'smooth',block:'start'});row?.focus({preventScroll:true});}
  const stamp=ts=>{const at=new Date(ts*1000),now=new Date(),days=Math.round((new Date(now.getFullYear(),now.getMonth(),now.getDate())-new Date(at.getFullYear(),at.getMonth(),at.getDate()))/864e5);
    return (days===0?'Today':days===1?'Yesterday':at.toLocaleDateString([],{month:'short',day:'numeric'}))+' '+at.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});};
  const until=ts=>{const minutes=Math.round((ts*1000-Date.now())/60000);return minutes<1?'now':minutes<60?`in ${minutes}m`:minutes<2880?`in ${Math.round(minutes/60)}h`:`in ${Math.round(minutes/1440)}d`;};
  const firstLine=text=>String(text||'').split('\n').map(line=>line.replace(/^[#>*\-\s]+/,'').replace(/\*\*|__/g,'').trim()).find(Boolean)||'';
  // A failed run's detail is its reason, then the agent's last terminal lines in a fence the worker appends.
  const failureOf=text=>{const [reason,output='']=String(text||'').split(/\n+Last terminal output:\n```\n?/);return {reason:reason.trim(),output:output.replace(/\n?```\s*$/,'')};};
  // A blocked run carries the agent's own report, so only failed and interrupted runs get the failure view.
  const failedRun=run=>['failed','interrupted'].includes(run?.state);
  const signedOut=text=>/^(\S+) is signed out\b/.exec(failureOf(text).reason)?.[1];
  async function signIn(role){
    const choice=launchChoices[role.choice],harness=choice?.harness||role.choice,args=harness==='claude'?['auth','login']:harness==='codex'?['login']:[];
    const session=await terminalRequest('/api/terminals/launch',{cwd:role.cwd,name:'Sign in · '+role.command,argv:buildTerminalCommand(role.command,role.mode,args),desk:activeDesk().id,...(choice?.account?{launch_profile:role.choice}:{})});
    freshTerminalIds.add(session.id);demo=false;agents.unshift({...session,project:session.cwd.split('/').pop()||session.cwd});
    selectPane(session.id,true);savePanes();switchPage('agents');render();
  }
  function failureView(item,text,cls){
    const {reason,output}=failureOf(text),wrap=node('div','',cls),who=item.kind==='automation'&&signedOut(text);
    wrap.append(node('p',reason,'auto-fail-reason'));
    if(who){const fix=node('div','','auto-fail-actions');fix.append(link('Sign in to '+who,()=>signIn(item.role)));wrap.append(stop(fix));}
    if(output){const pre=node('pre',output,'auto-fail-output');wrap.append(node('span','Last terminal output','auto-fail-label'),pre);requestAnimationFrame(()=>{pre.scrollTop=pre.scrollHeight;});}
    return wrap;
  }
  const stepNames=workflow=>workflow.nodes.map(n=>configOf(n.config_id)?.name||n.id);
  const runTone=(item,run)=>item.kind==='automation'?(window.automationActions.runStates[run.state]||[run.state,'idle'])[1]:FLOW_TONES[run.state]||'idle';
  const kindOf=item=>item.kind==='workflow'?'workflow':KIND_ICONS[item.role.kind]?item.role.kind:'custom';
  const stop=el=>{for(const b of el.querySelectorAll('button'))b.addEventListener('click',event=>event.stopPropagation());return el;};
  function badgeOf(item){
    if(item.slow)return ['Running long','problem'];
    if(item.tone==='problem'||item.tone==='running')return [item.label,item.tone];
    if(item.tone==='review'&&item.kind==='automation')return ['Report ready','review'];
    return null;
  }
  function lastLine(item){
    const line=node('div','','auto-last'),add=(...parts)=>line.append(...parts);
    const run=item.kind==='automation'?item.run:item.latest;
    if(!run){add(node('span','Never run','auto-last-when'));return [line];}
    const running=item.tone==='running',when=node('span',running?'Running '+roughly(Date.now()/1000-run.created):'Last run '+deskSince(run.created),'auto-last-when');when.title=date(run.created);add(when);
    let action=null,text='';
    if(item.kind==='automation'){
      const report=window.automationActions.state().inbox?.find(i=>i.event_key==='run:'+run.id),live=run.terminal_id&&agents.some(a=>a.id===run.terminal_id);
      action=live?link(item.tone==='running'?'Open session':'Open last session',()=>openSession(run)):report&&window.showInboxItem?link('Open report',()=>window.showInboxItem(report.id)):null;
      text=failedRun(run)?failureOf(run.detail).reason:firstLine(run.detail);
    }else{
      action=link('Show run',()=>{expandedRuns.add(run.id);showRow(item.key);});
      const failed=data.executions.find(r=>r.flow_id===run.id&&['failed','blocked','interrupted'].includes(r.state));
      if(failed)text=`${labels[failed.state]} at ${configOf(failed.config_id)?.name||failed.config_name||failed.node_id}${failed.detail?': '+(failed.state==='blocked'?firstLine(failed.detail):failureOf(failed.detail).reason):''}`;
    }
    if(action)add(node('span','·','auto-sep'),action);
    // Why a run failed is the thing to act on, so it gets its own line instead of trailing off the row.
    if(text&&item.tone==='problem'){
      const why=node('div','','auto-why'),reason=node('span',text,'auto-why-text'),who=item.kind==='automation'&&failedRun(run)&&signedOut(run.detail);reason.title=text;why.append(reason);
      if(who)why.append(link('Sign in',()=>signIn(item.role)));
      return [stop(line),stop(why)];
    }
    if(text){const ex=node('span',text,'auto-ex');ex.title=text;add(node('span','·','auto-sep auto-ex-sep'),ex);}
    return [stop(line)];
  }
  function itemActions(item){
    const history=['Run history',()=>openDetail(item.key)];
    if(item.kind==='automation'){const role=item.role,actions=window.automationActions;return [['Edit',()=>actions.edit(role)],history,['Delete',()=>actions.remove(role),'auto-danger']];}
    return [['Edit',()=>editWorkflow(item.workflow)],history,['Delete',()=>openDeleteSchedule(item.workflow),'auto-danger']];
  }

  function moreMenu(item){
    const wrap=node('div','','auto-more'),open=menuKey===item.key,toggle=node('button','','auto-more-button');
    toggle.type='button';toggle.innerHTML=ICONS.more;toggle.title='More';toggle.setAttribute('aria-label','More for '+item.name);toggle.setAttribute('aria-haspopup','menu');toggle.setAttribute('aria-expanded',String(open));
    toggle.onclick=event=>{event.stopPropagation();menuKey=open?null:item.key;rerender();const again=$id('automation-table').querySelector(`.auto-tr[data-key="${CSS.escape(item.key)}"]`);(again?.querySelector('.auto-menu [role=menuitem]')||again?.querySelector('.auto-more-button'))?.focus();};
    wrap.append(toggle);
    if(open){
      const menu=node('div','','auto-menu');menu.setAttribute('role','menu');
      for(const [label,fn,cls] of itemActions(item)){const entry=button(label,async()=>{menuKey=null;rerender();await fn();});entry.className='auto-menu-item'+(cls?' '+cls:'');entry.setAttribute('role','menuitem');menu.append(entry);}
      menu.onkeydown=event=>{const entries=[...menu.querySelectorAll('[role=menuitem]')],i=entries.indexOf(document.activeElement);
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();menuKey=null;rerender();focusRow(item.key);}
        else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();event.stopPropagation();entries[(i+(event.key==='ArrowDown'?1:entries.length-1))%entries.length].focus();}};
      wrap.append(menu);
    }
    return wrap;
  }
  function tableRow(item){
    const open=item.key===openKey,kind=kindOf(item),row=node('div','','auto-tr'+(open?' open':''));
    row.dataset.key=item.key;row.dataset.kind=kind;row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-expanded',String(open));
    row.setAttribute('aria-label',item.name+', '+item.label+', '+(open?'hide':'show')+' its steps and recent runs');row.onclick=()=>toggleRow(item.key);
    row.onkeydown=event=>{if(event.target!==row)return;if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleRow(item.key);}
      else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const rows=[...$id('automation-table').querySelectorAll('.auto-tr[data-key]')],i=rows.indexOf(row);rows[(i+(event.key==='ArrowDown'?1:rows.length-1))%rows.length].focus();}};
    const summary=scheduleSummary(item.schedules),active=item.schedules.some(s=>s.enabled)||!!item.usedIn?.some(w=>w.enabled);
    row.classList.toggle('off',!!summary.paused);
    const tile=node('span','','auto-tile');tile.dataset.kind=kind;tile.classList.toggle('off',!active);tile.innerHTML=KIND_ICONS[kind];tile.title=item.badge;
    const main=node('div','','c-name'),title=node('div','','auto-name'),label=node('strong',item.name);label.title=item.name;title.append(label);
    const badge=badgeOf(item);if(badge){const b=node('span',badge[0],'auto-badge');b.dataset.tone=badge[1];title.append(b);}
    const line=node('div',item.kind==='workflow'?stepNames(item.workflow).join(' → '):item.role.scope||'','auto-line');line.title=line.textContent;
    main.append(title,line,...lastLine(item));
    const via=!item.schedules.length&&item.usedIn?.length?item.usedIn:null;
    const sched=node('div','','c-sched'),text=node('span','','auto-sched'+(summary.none&&!via?' none':'')+(summary.paused?' paused':''));text.innerHTML=ICONS.clock;text.append(node('span',via?'Step of '+via[0].name:summary.text,'auto-sched-words'));text.title=via?via.map(w=>w.name+' · '+window.scheduleLabel(w)).join('\n'):summary.title||summary.text;sched.append(text);
    const due=(via||item.schedules).filter(s=>s.enabled&&s.next_due).sort((a,b)=>a.next_due-b.next_due)[0],nextCell=node('div','','c-next');
    if(due){nextCell.append(node('span',until(due.next_due)),node('small',window.nextRunLabel(due.next_due)));nextCell.title=date(due.next_due);}
    else{const next=nextSummary(item.schedules);if(next.sub!==undefined){nextCell.append(node('span',next.text));if(next.sub)nextCell.append(node('small',next.sub));}else{nextCell.append(node('small',next.text));nextCell.classList.add('muted');}if(next.title)nextCell.title=next.title;}
    const strip=node('div','','auto-strip'),pips=node('div','','auto-pips'),runs=runsOf(item).slice(0,8).reverse();pips.title='Last 8 runs';strip.append(pips);
    for(let i=runs.length;i<8;i++)pips.append(node('span','','auto-pip'));
    for(const run of runs){const pip=node('span','','auto-pip');pip.dataset.tone=runTone(item,run);pip.title=(item.kind==='automation'?(window.automationActions.runStates[run.state]||[run.state])[0]:labels[run.state]||run.state)+' · '+stamp(run.created);pips.append(pip);}
    if(item.typical){const usual=node('small','','auto-usual'+(item.slow?' slow':'')),per=perRun(item.typical),run=item.kind==='automation'?item.run:item.latest;
      if(item.slow){const so=roughly(Date.now()/1000-run.created);usual.append(so+' so far',document.createElement('br'),'normally '+per);usual.title=`Running for ${so}. A successful run usually takes about ${roughly(item.typical)} (the middle of its last 10).`;}
      else{usual.textContent=per+' per run';usual.title=`A successful run usually takes about ${roughly(item.typical)} (the middle of its last 10).`;}
      strip.append(usual);}
    const act=node('div','','c-act');act.append(...runButtons(item,'auto-run','Run'),moreMenu(item));stop(act);
    const sw=node('div','','c-sw');sw.append(rowSwitch(item.schedules,item.name));
    row.append(tile,main,sched,nextCell,strip,act,sw);return row;
  }
  function runButtons(item,cls,label='Run now'){
    const live=item.kind==='automation'&&item.tone==='running'&&item.run?.terminal_id;
    // In a row it shows how long the pass has run, in Run's place, and turns to Open on hover; its accessible name says both.
    if(live&&cls==='auto-run'){const open=button('',()=>openSession(item.run));open.classList.add(cls,'auto-live');open.title='Open session';
      open.innerHTML=SPINNER+'<span class="auto-live-time" aria-hidden="true"></span><span class="auto-live-go" aria-hidden="true">Open<svg viewBox="0 0 10 10"><path d="M3 7l4-4M3.5 3H7v3.5"/></svg></span>';
      open.dataset.since=item.run.created;tickLive(open);return [open];}
    if(live){const open=button('Open session',()=>openSession(item.run));open.classList.add(cls,'auto-live');open.insertAdjacentHTML('afterbegin','<span class="automation-pulse" aria-hidden="true"></span>');return [open];}
    if(item.kind==='workflow'&&item.workflow.trigger==='event')return [];
    const run=button(label,()=>item.kind==='automation'?window.automationActions.run(item.role):runWorkflow(item.workflow));run.classList.add(cls);run.insertAdjacentHTML('afterbegin',ICONS.play);if(label!=='Run now')run.setAttribute('aria-label',label+' '+item.name);return [run];
  }
  const SPINNER='<svg class="auto-spinner" viewBox="0 0 12 12" aria-hidden="true"><circle class="track" cx="6" cy="6" r="4.6"/><circle class="arc" cx="6" cy="6" r="4.6"/></svg>';
  // A stopwatch: m:ss under an hour, then 1h 05.
  function stopwatch(seconds){const s=Math.max(0,Math.floor(seconds)),h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h?`${h}h ${String(m).padStart(2,'0')}`:`${m}:${String(s%60).padStart(2,'0')}`;}
  function tickLive(el){const text=stopwatch(Date.now()/1000-Number(el.dataset.since));el.querySelector('.auto-live-time').textContent=text;el.setAttribute('aria-label',`Open session, running ${text}`);}
  setInterval(()=>document.querySelectorAll('.auto-run.auto-live[data-since]').forEach(tickLive),1000);
  async function openSession(run){await window.refresh?.();if(!agents.some(a=>a.id===run.terminal_id))throw Error('That terminal is no longer open. Its report is in your Inbox.');demo=false;selectPane(run.terminal_id);}
  const runsOf=item=>item.kind==='automation'?window.automationActions.state().runs.filter(r=>r.role_id===item.role.id):data.flows.filter(f=>f.workflow_id===item.workflow.id);
  function runLine(item,run){
    const [label,tone]=item.kind==='automation'?window.automationActions.runStates[run.state]||[run.state,'idle']:[labels[run.state]||run.state,FLOW_TONES[run.state]||'idle'];
    const open=expandedRuns.has(run.id),wrap=node('div','','auto-run-item'+(open?' open':''));
    const row=node('div','','auto-run-row');row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-expanded',String(open));row.setAttribute('aria-controls','run-detail-'+run.id);
    row.setAttribute('aria-label',`${label}, ${date(run.created)}, ${open?'hide':'show'} details`);
    const chevron=node('span','','run-chevron');chevron.setAttribute('aria-hidden','true');
    const dot=node('span','','automation-dot');dot.dataset.tone=tone;
    const state=node('span',label,'automation-state');state.dataset.tone=tone;
    const when=node('span',stamp(run.created),'auto-run-when');when.title=date(run.created)+(run.finished?' · took '+duration(run.created,run.finished):'');
    const what=node('div','','auto-run-what');
    const order=id=>item.workflow?.nodes.findIndex(n=>n.id===id)??0;
    if(item.kind==='workflow')for(const exec of data.executions.filter(r=>r.flow_id===run.id).sort((a,b)=>order(a.node_id)-order(b.node_id))){const task=node('button',configOf(exec.config_id)?.name||exec.config_name||exec.node_id,'run-task');task.type='button';task.dataset.status=exec.state;task.title=`${labels[exec.state]||exec.state}${exec.detail?' · '+exec.detail:''} · open its output`;task.onclick=event=>{event.stopPropagation();showRun(exec);};what.append(task);}
    else if(run.detail){what.append(node('span',firstLine(run.detail),'auto-run-detail'));what.title=run.detail;}
    const took=node('span',run.finished?duration(run.created,run.finished):runTone(item,run)==='running'?'so far '+roughly(Date.now()/1000-run.created):'','auto-run-took');markLong(took,item,run);
    const flip=()=>{if(expandedRuns.has(run.id))expandedRuns.delete(run.id);else expandedRuns.add(run.id);rerender();document.querySelector(`[aria-controls="run-detail-${CSS.escape(run.id)}"]`)?.focus();};
    row.onclick=event=>{if(event.target.closest('button,a'))return;event.stopPropagation();flip();};
    row.onkeydown=event=>{if(event.target!==row)return;if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();flip();}};
    row.append(chevron,dot,state,when,what,took);wrap.append(row);
    if(open)wrap.append(item.kind==='workflow'?runDetail(run,data.executions.filter(r=>r.flow_id===run.id).sort((a,b)=>order(a.node_id)-order(b.node_id))):roleRunDetail(item,run));
    return wrap;
  }
  // An automation's run opens to its whole report, when it ran, and where to read or pick it up.
  function roleRunDetail(item,run){
    const panel=node('div','','run-detail');panel.id='run-detail-'+run.id;panel.setAttribute('role','region');
    const [label]=window.automationActions.runStates[run.state]||[run.state];
    const summary=node('div','','run-detail-summary');
    for(const [name,value] of [['Started',date(run.created)],['Result',label]]){const fact=node('div','','run-fact');fact.append(node('span',name),node('strong',value));summary.append(fact);}
    panel.append(summary);
    panel.append(run.detail&&failedRun(run)?failureView(item,run.detail,'auto-fail'):run.detail?node('p',run.detail,'run-detail-text'):node('p','No report from this run.','run-detail-empty'));
    const actions=node('div','','run-detail-actions'),report=window.automationActions.state().inbox?.find(i=>i.event_key==='run:'+run.id);
    if(report&&window.showInboxItem){const open=button('Open report',()=>window.showInboxItem(report.id));open.className='text-button';actions.append(open);}
    if(run.terminal_id&&agents.some(a=>a.id===run.terminal_id)){const session=button('Open session',()=>openSession(run));session.className='text-button';actions.append(session);}
    if(actions.childNodes.length)panel.append(actions);
    return panel;
  }

  function miniDag(workflow,highlightRole,{plain=false,name:nameOf=null}={}){
    const flow=plain?null:latestFlow(workflow),W=204,H=54,GX=40,GY=12,level=new Map();
    const depth=n=>{if(level.has(n.id))return level.get(n.id);level.set(n.id,0);const parents=n.depends_on.map(id=>workflow.nodes.find(x=>x.id===id)).filter(Boolean);const d=parents.length?1+Math.max(...parents.map(depth)):0;level.set(n.id,d);return d;};
    workflow.nodes.forEach(depth);
    const columns=[];for(const n of workflow.nodes)(columns[level.get(n.id)]??=[]).push(n);
    const tallest=Math.max(1,...columns.map(c=>c.length)),height=tallest*(H+GY)-GY,width=columns.length*(W+GX)-GX,pos=new Map();
    columns.forEach((column,i)=>{const top=(height-(column.length*(H+GY)-GY))/2;column.forEach((n,j)=>pos.set(n.id,{x:i*(W+GX),y:top+j*(H+GY)}));});
    const wrap=node('div','','auto-dag'),board=node('div','','auto-dag-board');board.style.width=width+'px';board.style.height=height+'px';
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('class','auto-dag-edges');svg.setAttribute('width',width);svg.setAttribute('height',height);svg.setAttribute('aria-hidden','true');
    for(const n of workflow.nodes)for(const from of n.depends_on){const a=pos.get(from),b=pos.get(n.id);if(!a||!b)continue;const x1=a.x+W,y1=a.y+H/2,x2=b.x,y2=b.y+H/2,m=(x1+x2)/2;
      const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',`M${x1} ${y1} C${m} ${y1} ${m} ${y2} ${x2-4} ${y2}`);svg.append(path);
      const head=document.createElementNS(svg.namespaceURI,'path');head.setAttribute('d',`M${x2-9} ${y2-4} L${x2-3} ${y2} L${x2-9} ${y2+4}`);svg.append(head);}
    board.append(svg);
    for(const n of workflow.nodes){
      const config=configOf(n.config_id),run=flow&&data.executions.find(r=>r.flow_id===flow.id&&r.node_id===n.id),status=plain?'plain':run?.state||(flow?'skipped':'waiting'),p=pos.get(n.id);
      const mine=highlightRole&&config?.kind==='automation'&&config.role_id===highlightRole;
      const step=node('button','','auto-dag-node'+(mine?' mine':''));step.type='button';step.dataset.status=status;step.style.left=p.x+'px';step.style.top=p.y+'px';
      const name=nameOf?nameOf(n):config?.name||run?.config_name||n.id,state=plain?(n.config_id?(n.config_id.startsWith('role:')||config?.kind==='automation'?'Automation':'Command'):'Not chosen yet'):run?labels[run.state]||run.state:flow?'Did not run':'Not run yet';
      step.title=plain?`${name} · edit it below`:`${name} · ${state}${run?.detail?' · '+firstLine(run.detail):''}${run?' · open its output':''}`;
      step.append(node('strong',name),node('span',(mine?'This automation · ':'')+state));
      step.onclick=event=>{event.stopPropagation();if(plain){$id('schedule-tasks').querySelector(`[data-task="${CSS.escape(n.id)}"] .schedule-step-pick`)?.focus();return;}if(run)showRun(run);else toast('This step has not run yet.');};
      board.append(step);
    }
    const list=node('ol','','auto-steps');
    for(const n of workflow.nodes){const config=configOf(n.config_id),run=flow&&data.executions.find(r=>r.flow_id===flow.id&&r.node_id===n.id),mine=highlightRole&&config?.kind==='automation'&&config.role_id===highlightRole;
      const after=n.depends_on.map(id=>{const other=workflow.nodes.find(x=>x.id===id);return other&&nameOf?nameOf(other):configOf(other?.config_id)?.name||id;});
      if(after.length)list.append(node('li','↓ after '+after.join(' and '),'auto-step-after'));
      const step=node('li','','auto-step'+(mine?' mine':''));step.dataset.status=plain?'plain':run?.state||(flow?'skipped':'waiting');step.append(node('strong',nameOf?nameOf(n):config?.name||run?.config_name||n.id),node('span',(mine?'This automation · ':'')+(plain?'':run?labels[run.state]||run.state:flow?'Did not run':'Not run yet')));list.append(step);}
    wrap.append(board,list);return wrap;
  }
  function dagCaption(workflow){
    const flow=latestFlow(workflow);if(!flow)return node('p','Not run yet','auto-dag-cap');
    const failed=data.executions.find(r=>r.flow_id===flow.id&&['failed','blocked','interrupted'].includes(r.state));
    const cap=node('p',`Last run ${stamp(flow.created)} · ${(labels[flow.state]||flow.state).toLowerCase()}${failed?` at ${configOf(failed.config_id)?.name||failed.config_name||failed.node_id}${failed.detail?': '+firstLine(failed.detail):''}`:''}`,'auto-dag-cap');
    if(failed)cap.dataset.tone='problem';return cap;
  }
  function rowDrop(item){
    const drop=node('div','','auto-drop'),left=node('div','','auto-drop-left'),right=node('div','','auto-drop-right'),label=text=>node('h4',text,'auto-panel-label');
    drop.dataset.kind=kindOf(item);
    if(item.kind==='workflow')left.append(label('Steps'),miniDag(item.workflow),dagCaption(item.workflow));
    else{
      const shared=item.schedules.find(w=>w.nodes&&!solo(w));
      if(shared){const head=label('Runs as a step of ');head.append(link(shared.name,()=>showRow('wf:'+shared.id),'auto-section-link'));left.append(head,miniDag(shared,item.role.id),dagCaption(shared));}
      else left.append(label('Watches'),node('p',item.role.scope||'','auto-scope'));
      if(item.run?.detail&&failedRun(item.run))left.append(label('Why the last run failed'),failureView(item,item.run.detail,'auto-report auto-fail'));
      else if(item.run?.detail){const report=node('div','','auto-report');report.append(node('span',item.run.detail));report.dataset.tone=item.tone;left.append(label(item.tone==='problem'?'Last run':'Last report'),report);}
    }
    const runs=runsOf(item);right.append(label('Recent runs'+(item.typical?' · '+perRun(item.typical)+' per run':'')));
    if(!runs.length)right.append(node('p','No runs yet.','auto-muted'));
    const list=node('div','','auto-runs');for(const run of runs.slice(0,5))list.append(runLine(item,run));right.append(list);
    const foot=node('div','','auto-drop-foot'),summary=scheduleSummary(item.schedules),due=item.schedules.filter(s=>s.enabled&&s.next_due).sort((a,b)=>a.next_due-b.next_due)[0];
    const sched=node('span','','auto-sched'+(summary.none?' none':''));sched.innerHTML=ICONS.clock;sched.append((item.schedules.length===1?window.scheduleLabel({...item.schedules[0],enabled:true}):summary.text)+(due?' · next '+window.nextRunLabel(due.next_due):''));
    const links=node('div','','auto-drop-links');for(const [text,fn,cls] of itemActions(item)){const b=button(text,fn);b.classList.add('auto-small');if(cls)b.classList.add(cls);links.append(b);}
    foot.append(...runButtons(item,'button'),sched,links);
    drop.append(left,right,foot);return drop;
  }
  function scheduleRows(list,{role}={}){
    const wrap=node('div','','auto-schedules');
    if(!list.length)wrap.append(node('p','Not scheduled.','auto-muted'));
    for(const workflow of list){
      const row=node('div','','auto-sched-row'),latest=latestFlow(workflow);row.dataset.workflow=workflow.id;
      const toggle=document.createElement('button');toggle.type='button';toggle.className='auto-switch';toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(!!workflow.enabled&&timed(workflow)));toggle.disabled=!timed(workflow);
      toggle.setAttribute('aria-label',(workflow.enabled?'Pause ':'Resume ')+workflow.name);toggle.title=!timed(workflow)?'Runs by hand':workflow.enabled?'On · click to pause':'Paused · click to resume';
      toggle.onclick=async()=>{toggle.disabled=true;try{await request('toggle',{id:workflow.id,enabled:!workflow.enabled});window.refreshAutomations?.();}catch(e){toast(e.message);toggle.disabled=false;}};
      const text=node('div','','auto-sched-text');text.append(node('strong',window.scheduleLabel({...workflow,enabled:true})));
      const facts=[];
      if(role&&!solo(workflow))facts.push(`In ${workflow.name}, with ${workflow.nodes.length-1} other step${workflow.nodes.length===2?'':'s'}`);
      if(workflow.trigger==='cron'&&workflow.timezone&&workflow.timezone!==Intl.DateTimeFormat().resolvedOptions().timeZone)facts.push(workflow.timezone);
      facts.push(!timed(workflow)?'On demand':!workflow.enabled?'Paused':workflow.next_due?'Next '+window.nextRunLabel(workflow.next_due):workflow.trigger==='event'?'Waits for an event':'No next run');
      if(role)facts.push(latest?'Last run '+(labels[latest.state]||latest.state).toLowerCase()+' '+deskSince(latest.created):'Not run yet');
      text.append(node('span',facts.join(' · ')));
      const actions=node('div','','auto-sched-actions');
      if(role&&workflow.trigger!=='event')actions.append(link('Run now',()=>runWorkflow(workflow)));
      actions.append(link('Edit',()=>editWorkflow(workflow)));
      if(role)actions.append(link('Delete',()=>openDeleteSchedule(workflow),'auto-danger'));
      row.append(toggle,text,actions);wrap.append(row);
    }
    if(role)wrap.append(link('＋ Add schedule',async()=>{const config=await automationConfig(role.id);editWorkflow(null,config.id);},'auto-add'));
    return wrap;
  }
  function renderGraph(workflow,highlightRole){
    const flow=latestFlow(workflow),graph=$id('workflow-graph');
    $id('workflow-graph-status').textContent=(flow?`Last run ${labels[flow.state].toLowerCase()} ${deskSince(flow.created)}`:'Not run yet')+' · arrows mean “wait for success”';
    const mine=new Set();
    const nodes=workflow.nodes.map(n=>{const config=configOf(n.config_id),run=data.executions.find(r=>r.flow_id===flow?.id&&r.node_id===n.id);if(highlightRole&&config?.kind==='automation'&&config.role_id===highlightRole)mine.add(n.id);
      return {id:n.id,title:config?.name||run?.config_name||n.id,status:run?.state||(flow?'waiting':'not run'),detail:(mine.has(n.id)?'This automation · ':'')+(run?.detail||kindLabels[config?.kind]||'')};});
    drawDeskDAG(graph,nodes,workflow.nodes.flatMap(n=>n.depends_on.map(from=>({from,to:n.id}))),id=>{const run=data.executions.find(r=>r.flow_id===flow?.id&&r.node_id===id);if(run)showRun(run);else toast('This step has not run yet.');});
    for(const box of graph.querySelectorAll('.dag-node'))box.classList.toggle('dag-me',mine.has(box.dataset.nodeId));
  }
  function renderDetail(item){
    const head=$id('automation-detail-head');head.replaceChildren();
    const top=node('div','','auto-detail-top'),title=node('div','','auto-detail-title'),dot=node('span','','automation-dot');dot.dataset.tone=item.tone;
    title.append(dot,node('h1',item.name),node('span',item.badge,'automation-kind'));
    const actions=node('div','','auto-detail-actions');
    if(item.schedules.length){const label=node('label','','auto-detail-switch'),sw=rowSwitch(item.schedules,item.name),on=sw.getAttribute('aria-checked')==='true';label.append(sw,node('span',sw.disabled?'Runs by hand':on?'Scheduled':'Paused'));actions.append(label);}
    actions.append(...runButtons(item,'button'));
    if(item.kind==='automation')actions.append(button('Edit',()=>window.automationActions.edit(item.role)),button('Delete',()=>window.automationActions.remove(item.role)));
    else actions.append(button('Edit',()=>editWorkflow(item.workflow)),button('Delete',()=>openDeleteSchedule(item.workflow)));
    actions.lastChild.classList.add('auto-detail-delete');
    const left=node('div','','auto-detail-left');left.append(title);top.append(left,actions);head.append(top);
    const status=node('div','','auto-status'),state=node('span',item.label,'automation-state');state.dataset.tone=item.tone;status.append(state);
    if(item.when){const when=node('span',deskSince(item.when),'automation-when');when.title=date(item.when);status.append(when);}
    if(item.kind==='automation'&&item.run?.terminal_id&&item.tone!=='running')status.append(node('span','·','automation-when'),link('Open last session',()=>openSession(item.run)));
    left.append(status);
    $id('automation-detail').querySelector('.auto-detail-grid').hidden=true;$id('automation-detail-dag').hidden=true;
    if(item.kind==='automation')renderRoleHistory(item);else renderHistory(item);
  }
  const searchText=item=>[item.name,item.badge,item.kind==='workflow'?stepNames(item.workflow).join(' '):item.role.scope,item.role?.cwd,item.kind==='workflow'&&item.workflow.event?window.eventControls?.name(item.workflow.event.source_id):''].filter(Boolean).join(' ').toLowerCase();
  function clearSearch(focus){$id('automation-search').value='';rerender();if(focus)$id('automation-search').focus();}
  function renderCounts(all,matching=null){
    const counts=$id('automation-counts');if(!counts)return;if(!all.length){counts.replaceChildren();return;}
    const need=all.filter(needsLookAt).length,on=all.filter(item=>item.schedules.some(s=>s.enabled&&timed(s))).length;
    const due=all.flatMap(item=>item.schedules).filter(s=>s.enabled&&s.next_due).sort((a,b)=>a.next_due-b.next_due)[0];
    const part=(value,text,cls)=>{const span=node('span','',cls||'');span.append(node('b',String(value)),' '+text);return span;};
    const autos=all.filter(item=>item.kind==='automation').length,flows=all.length-autos;
    const parts=matching!==null?[part(matching,`of ${all.length} match`)]:[autos&&part(autos,autos===1?'job':'jobs'),flows&&part(flows,flows===1?'workflow':'workflows')].filter(Boolean);
    if(need){const toggle=node('button','','auto-count-filter problem');toggle.type='button';toggle.setAttribute('aria-pressed',String(needsLook));toggle.title=needsLook?'Show all of them again':'Show only the ones that need a look';
      toggle.append(node('b',String(need)),' '+(need===1?'needs a look':'need a look'));if(needsLook)toggle.append(node('span','×','auto-count-x'));
      toggle.onclick=()=>{needsLook=!needsLook;openKey=null;rerender();$id('automation-counts').querySelector('.auto-count-filter')?.focus();};parts.push(toggle);}
    parts.push(part(on,'on a schedule'));
    if(due){const span=node('span','next run ');span.append(node('b',until(due.next_due)));span.title='Runs on this Mac while Agent Desk is open and the Mac is awake. Missed runs start once when it wakes.';parts.push(span);}
    counts.replaceChildren(...parts);
  }
  function renderAutomationTable(){
    if(!window.automationActions)return;
    const {roles,flows}=itemsForTable(),all=[...roles,...flows];
    if(detailKey&&!all.some(item=>item.key===detailKey))detailKey=null;
    if(openKey&&!all.some(item=>item.key===openKey))openKey=null;
    if(menuKey&&!all.some(item=>item.key===menuKey))menuKey=null;
    if(needsLook&&!all.some(needsLookAt))needsLook=false;
    const query=$id('automation-search').value.trim().toLowerCase(),words=query.split(/\s+/).filter(Boolean);
    $id('automation-search-box').hidden=!!detailKey||all.length<8&&!query;$id('automation-table').classList.toggle('with-search',!$id('automation-search-box').hidden);
    const shown=all.filter(item=>(!needsLook||needsLookAt(item))&&words.every(word=>searchText(item).includes(word)));
    const next=JSON.stringify([query,needsLook,openKey,detailKey,menuKey,historyFilters.state,[...expandedRuns],data,window.automationActions.state(),agents.map(a=>a.id),Math.floor(Date.now()/60000)]);
    if(next===tableSignature)return;tableSignature=next;
    $id('workflows-page').classList.toggle('auto-detail-open',!!detailKey);$id('automation-detail').hidden=!detailKey;
    renderCounts(all,query?shown.length:null);
    if(detailKey){renderDetail(all.find(item=>item.key===detailKey));return;}
    const focused=document.activeElement?.closest?.('#automation-table .auto-tr[data-key]')?.dataset.key;
    const table=$id('automation-table');table.replaceChildren();
    if(!all.length)table.append(node('p','Nothing here yet. Make one with ＋ New job, or chain jobs together with ＋ Workflow.','auto-empty'));
    if(all.length&&!shown.length&&query){const empty=node('p','','auto-empty');empty.append(`Nothing matches “${$id('automation-search').value.trim()}”. `,link('Clear search',()=>clearSearch(true)));table.append(empty);}
    const grouped=roles.length&&flows.length;
    for(const [kind,title,about] of GROUPS){
      const items=shown.filter(item=>item.kind===kind);if(!items.length)continue;
      if(grouped){const head=node('div','','auto-group');head.dataset.kind=kind;const h=node('h2',title);h.append(node('span',String(items.length),'auto-group-count'));head.append(h,node('p',about,'auto-group-about'));table.append(head);}
      for(const item of items){table.append(tableRow(item));if(item.key===openKey)table.append(rowDrop(item));}
    }
    if(focused&&!menuKey)focusRow(focused);
    fitDags();
  }
  // A step map that is wider than its space becomes a list, so every step stays in view.
  function fitDags(){for(const dag of document.querySelectorAll('#automation-table .auto-dag')){const board=dag.querySelector('.auto-dag-board');if(!board)continue;dag.classList.remove('stacked');dag.classList.toggle('stacked',parseFloat(board.style.width)+26>dag.parentElement.clientWidth);}}
  window.addEventListener('resize',fitDags);
  window.renderAutomationTable=renderAutomationTable;
  $id('automation-search').addEventListener('input',()=>{openKey=null;rerender();});
  $id('automation-search').addEventListener('keydown',event=>{if(event.key!=='Escape')return;event.preventDefault();event.stopPropagation();if(event.target.value)clearSearch(true);else event.target.blur();});
  document.addEventListener('keydown',event=>{if(event.key!=='/'||event.metaKey||event.ctrlKey||event.altKey||event.defaultPrevented)return;const box=$id('automation-search-box');
    if(box.hidden||$id('workflows-page').classList.contains('hidden')||detailKey||editStack.length||document.querySelector('dialog:modal')||event.target.closest?.('input,textarea,select,[contenteditable=true],.xterm'))return;event.preventDefault();$id('automation-search').focus();});
  // Editing happens on a page in place of the list. A page opened from another (a schedule from its automation) stacks on it.
  const editStack=[],discardDialog=$id('edit-discard-dialog');let discarding=null;
  function markEditDirty(dialog){if(!dialog.open||dialog.dataset.dirty)return;dialog.dataset.dirty='1';dialog.querySelector('.edit-dirty').hidden=false;}
  window.markEditDirty=markEditDirty;
  window.automationKindIcon=kind=>KIND_ICONS[kind]||KIND_ICONS.custom;
  function openEditPage(dialog){
    const page=$id('workflows-page');if(page.classList.contains('hidden'))switchPage('workflows');
    if(dialog.open)return;
    const under=editStack.at(-1);if(under)under.classList.add('edit-under');
    editStack.push(dialog);dialog.dataset.dirty='';dialog.dataset.saved='';dialog.dataset.savedKey='';dialog.dataset.scroll=page.scrollTop;dialog.querySelector('.edit-dirty').hidden=true;
    menuKey=null;page.classList.add('auto-edit-open');dialog.show();page.scrollTop=0;requestAnimationFrame(fitDags);
  }
  window.openEditPage=openEditPage;
  window.addEventListener('beforeunload',event=>{if(editStack.some(dialog=>dialog.dataset.dirty)){event.preventDefault();event.returnValue='';}});
  function leaveEditPage(dialog){
    if(!dialog.dataset.dirty){dialog.close();return;}
    discarding=dialog;const name=dialog.querySelector('h2').textContent;
    discardDialog.querySelector('.edit-discard-text').textContent=`Your edits to ${name} haven’t been saved.`;discardDialog.showModal();discardDialog.querySelector('.edit-discard-keep').focus();
  }
  discardDialog.querySelector('.edit-discard-keep').onclick=()=>{discardDialog.close();discarding?.querySelector('input,textarea,select')?.focus();discarding=null;};
  discardDialog.querySelector('.edit-discard-confirm').onclick=()=>{const dialog=discarding;discarding=null;discardDialog.close();dialog.dataset.dirty='';dialog.close();};
  // Escape leaves the page on top, unless a dialog over it or an open list inside it takes the key first.
  document.addEventListener('keydown',event=>{const top=editStack.at(-1);if(event.key!=='Escape'||event.defaultPrevented||!top||document.querySelector('dialog:modal'))return;event.preventDefault();leaveEditPage(top);});
  window.automationWorkflowData=()=>data;
  $id('workflows-page').addEventListener('scroll',event=>{for(const bar of event.currentTarget.querySelectorAll('.edit-top'))bar.classList.toggle('stuck',event.currentTarget.scrollTop>0);},{passive:true});
  window.openWorkflowEditor=id=>{const workflow=data.workflows.find(w=>w.id===id);if(workflow)editWorkflow(workflow);};
  for(const dialog of [$id('special-agent-dialog'),$id('schedule-dialog'),$id('event-sources-dialog')]){
    $id('workflows-page').append(dialog);
    const back=dialog.querySelector('.edit-back'),head=back&&[...back.parentElement.children].slice([...back.parentElement.children].indexOf(back)).find(e=>e.classList.contains('edit-head'));
    if(head){const bar=node('div','','edit-top');back.before(bar);for(let e=back;e;){const next=e.nextElementSibling;bar.append(e);if(e===head)break;e=next;}}
    for(const b of dialog.querySelectorAll('.close-dialog,.edit-back'))b.onclick=()=>leaveEditPage(dialog);
    dialog.querySelector('form')?.addEventListener('input',()=>markEditDirty(dialog));
    dialog.querySelector('form')?.addEventListener('change',event=>{if(event.isTrusted)markEditDirty(dialog);});
    dialog.addEventListener('close',()=>{
      const index=editStack.indexOf(dialog);if(index>=0)editStack.splice(index,1);
      const page=$id('workflows-page'),under=editStack.at(-1);
      if(under){under.classList.remove('edit-under');if(under.id==='special-agent-dialog')window.refreshAutomations?.().then(()=>refresh()).then(()=>{if(!timesDirty())window.loadEditTimes(timesRole);else renderUsedIn();});return;}
      page.classList.remove('auto-edit-open');
      const saved=dialog.dataset.saved,key=dialog.dataset.savedKey;
      if(saved){toast(`Saved ${saved}.`);if(!detailKey&&key){openKey=key;rerender();showRow(key);return;}}
      rerender();page.scrollTop=+dialog.dataset.scroll||0;
    });
  }
  // An automation's own times. Each is a one-step workflow underneath; they are edited here and saved with the page.
  let times=[],timesRole='',timeOpen=-1,timesRemoved=[];
  const localZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ownTimes=roleId=>automationWorkflows(roleId).filter(solo);
  const usedIn=roleId=>automationWorkflows(roleId).filter(w=>!solo(w));
  const timesDirty=()=>times.some(t=>t.changed||!t.saved)||timesRemoved.length>0;
  const markTimes=()=>markEditDirty($id('special-agent-dialog'));
  window.loadEditTimes=roleId=>{timesRole=roleId||'';timesRemoved=[];timeOpen=-1;
    times=timesRole?ownTimes(timesRole).map(w=>({id:w.id,trigger:w.trigger,cron:w.cron||'0 9 * * 1-5',timezone:w.timezone||localZone(),at:w.at,event:w.event,enabled:!!w.enabled,next_due:w.next_due,nodes:w.nodes,saved:true,changed:false})):[];
    renderTimes();renderUsedIn();};
  const timeLabel=t=>window.scheduleLabel({...t,enabled:true});
  function renderTimes(){
    const box=$id('special-times');if(!box)return;box.replaceChildren();
    if(!times.length)box.append(node('p','Only when you press Run.','auto-muted'));
    times.forEach((t,i)=>{
      const row=node('div','','edit-time'),sw=document.createElement('button');
      sw.type='button';sw.className='auto-switch';sw.setAttribute('role','switch');sw.setAttribute('aria-checked',String(t.enabled&&t.trigger!=='manual'));sw.disabled=t.trigger==='manual';
      sw.setAttribute('aria-label',(t.enabled?'Pause ':'Turn on ')+timeLabel(t));sw.onclick=()=>{t.enabled=!t.enabled;t.changed=true;markTimes();renderTimes();};
      const text=node('div','','edit-time-text');
      text.append(node('strong',timeLabel(t)),node('span',t.changed||!t.saved?'Saved when you save':t.trigger==='manual'?'Runs when you press Run':!t.enabled?'Paused':t.next_due?'Next '+window.nextRunLabel(t.next_due):t.trigger==='event'?'Waits for an event':''));
      const edit=button(timeOpen===i?'Done':'Edit',()=>{if(t.trigger==='event'){const workflow=data.workflows.find(w=>w.id===t.id);if(workflow)editWorkflow(workflow);return;}timeOpen=timeOpen===i?-1:i;renderTimes();});
      edit.className='button auto-small';edit.setAttribute('aria-expanded',String(timeOpen===i));edit.setAttribute('aria-label',(timeOpen===i?'Done editing ':'Edit ')+timeLabel(t));
      const remove=button('×',()=>{if(t.saved)timesRemoved.push(t.id);times.splice(i,1);timeOpen=-1;markTimes();renderTimes();});
      remove.className='edit-time-remove';remove.title='Remove';remove.setAttribute('aria-label','Remove '+timeLabel(t));
      row.append(sw,text,edit,remove);box.append(row);
      if(timeOpen===i)box.append(timeEditor(t,i));
    });
    $id('special-add-time').textContent=times.length?'＋ Add another time':'＋ Add a time';
  }
  function timeEditor(t,index){
    const box=node('div','','edit-time-editor'),seg=node('div','','edit-seg edit-seg-3');seg.setAttribute('role','radiogroup');seg.setAttribute('aria-label','When this time runs');
    for(const [k,label] of [['manual','By hand'],['once','Once'],['cron','Repeat']]){const b=node('button',label);b.type='button';b.setAttribute('role','radio');b.setAttribute('aria-checked',String(t.trigger===k));
      b.onclick=()=>{t.trigger=k;if(k==='once'&&!t.at)t.at=Math.floor(Date.now()/1000/3600+24)*3600;t.changed=true;markTimes();renderTimes();$id('special-times').querySelector('.edit-time-editor [aria-checked=true]')?.focus();};seg.append(b);}
    box.append(seg);
    const field=(label,el)=>{const l=node('label','','edit-time-field');l.append(node('span',label),el);return l;};
    const select=(options,value)=>{const el=document.createElement('select');for(const [v,l] of options){const o=node('option',l);o.value=v;el.append(o);}el.value=String(value);return el;};
    const refocus=selector=>$id('special-times').querySelector('.edit-time-editor '+selector)?.focus();
    if(t.trigger==='cron'){
      const p=window.scheduleControls.parse(t.cron),grid=node('div','','edit-time-grid');
      const freq=select([['hourly','Every hour'],['daily','Every day'],['weekdays','Weekdays'],['weekly','Every week'],['monthly','Every month'],['custom','Custom cron']],p.mode);freq.dataset.f='freq';
      const time=document.createElement('input');time.type='time';time.value=String(p.h).padStart(2,'0')+':'+String(p.m).padStart(2,'0');time.dataset.f='time';
      const minute=document.createElement('input');minute.type='number';minute.min=0;minute.max=59;minute.value=p.m;minute.dataset.f='minute';
      const day=select(['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d,i)=>[i,d]),p.day);day.dataset.f='day';
      const date=select(Array.from({length:31},(_,i)=>[i+1,String(i+1)]),p.date);date.dataset.f='date';
      const cron=document.createElement('input');cron.value=t.cron;cron.placeholder='0 9 * * 1-5';cron.spellcheck=false;cron.dataset.f='cron';
      const zone=document.createElement('input');zone.value=t.timezone;zone.spellcheck=false;zone.dataset.f='zone';
      grid.append(field('Repeat',freq));
      if(p.mode==='custom')grid.append(field('Cron',cron));
      else{if(p.mode==='hourly')grid.append(field('Minute',minute));else grid.append(field('At',time));if(p.mode==='weekly')grid.append(field('Day',day));if(p.mode==='monthly')grid.append(field('Day of month',date));}
      grid.append(field('Timezone',zone));box.append(grid);
      const build=mode=>{if(mode==='custom'){t.cron=cron.value.trim()||t.cron;}else{const [h,m]=(time.value||'09:00').split(':').map(Number);const mm=mode==='hourly'?Math.min(59,Math.max(0,Number(minute.value)||0)):m;t.cron=`${mm} ${mode==='hourly'?'*':h} ${mode==='monthly'?date.value:'*'} * ${mode==='weekdays'?'1-5':mode==='weekly'?day.value:'*'}`;}t.timezone=zone.value.trim()||localZone();t.changed=true;markTimes();};
      for(const el of [time,minute,day,date,cron,zone])el.onchange=()=>{build(freq.value);renderTimes();refocus(`[data-f="${el.dataset.f}"]`);};
      freq.onchange=()=>{build(freq.value);renderTimes();refocus('[data-f="freq"]');};
      box.append(node('p',window.scheduleControls.describe(t.cron)+' · '+t.timezone,'edit-hint'));
    }else if(t.trigger==='once'){
      const at=document.createElement('input');at.type='datetime-local';at.value=t.at?new Date(t.at*1000).toISOString().slice(0,16):'';at.dataset.f='at';
      at.onchange=()=>{const value=Date.parse(at.value+'Z');if(value){t.at=value/1000;t.changed=true;markTimes();}renderTimes();refocus('[data-f="at"]');};
      box.append(field('Run at · UTC',at));
    }else box.append(node('p','It runs only when you press Run.','edit-hint'));
    return box;
  }
  $id('special-add-time').onclick=()=>{times.push({id:crypto.randomUUID(),trigger:'cron',cron:'0 9 * * 1-5',timezone:localZone(),enabled:true,saved:false,changed:true});timeOpen=times.length-1;markTimes();renderTimes();$id('special-times').querySelector('.edit-time-editor select')?.focus();};
  function renderUsedIn(){
    const box=$id('special-used');if(!box)return;box.replaceChildren();const list=timesRole?usedIn(timesRole):[];
    if(!list.length){box.append(node('p','Not a step in any workflow.','auto-muted'));return;}
    for(const workflow of list){
      const index=workflow.nodes.findIndex(n=>{const c=configOf(n.config_id);return c?.kind==='automation'&&c.role_id===timesRole;});
      const row=node('div','','edit-used');row.append(node('span',`Step ${index+1} of`),node('strong',workflow.name),node('span','· '+window.scheduleLabel(workflow,true),'edit-used-when'));
      const open=button('Open',()=>editWorkflow(workflow));open.className='text-button auto-link';row.append(open);box.append(row);
    }
  }
  window.saveEditTimes=async role=>{
    if(!timesDirty())return;
    const config=await automationConfig(role.id);
    for(const id of timesRemoved)await terminalRequest('/api/workflows/delete',{id});
    for(const t of times){if(t.saved&&!t.changed)continue;
      await terminalRequest('/api/workflows/save',{id:t.id,update:!!t.saved,name:role.name,nodes:t.saved&&t.nodes?t.nodes:[{id:'task-1',config_id:config.id,depends_on:[]}],trigger:t.trigger,event:t.trigger==='event'?t.event:undefined,cron:t.cron,timezone:t.timezone,at:t.at,enabled:t.enabled});
      t.saved=true;t.changed=false;}
    timesRemoved=[];await refresh();
  };
  function render(){
    loaded=true;renderAutomationTable();if($id('special-agent-dialog').open)renderUsedIn();
    window.updateWorkflowInbox?.(data);
  }
  const kindLabels={app:'App',command:'Task',automation:'Agent'};
  function markLong(cell,item,run){const seconds=(run.finished||Date.now()/1000)-run.created;if(!longerThanUsual(item,seconds))return;cell.classList.add('long');cell.title=`About ${Math.round(seconds/item.typical)}× its normal ${perRun(item.typical)} per run`;}
  const historyFilters={state:'all'};
  const expandedRuns=new Set();
  function duration(start,end){
    if(!start||!end)return '';
    const seconds=Math.max(0,Math.round(end-start));
    if(seconds<60)return seconds+'s';
    const minutes=Math.floor(seconds/60);
    if(minutes<60)return minutes+'m '+String(seconds%60).padStart(2,'0')+'s';
    return Math.floor(minutes/60)+'h '+String(minutes%60).padStart(2,'0')+'m';
  }
  // The expanded run: what each task was, when it ran, how long it took, how it ended and
  // what it said, with the ways into its output. Built from data the poll already has.
  function runDetail(flow,runs){
    const panel=node('div','','run-detail');panel.id='run-detail-'+flow.id;panel.setAttribute('role','region');
    const workflow=data.workflows.find(item=>item.id===flow.workflow_id);
    const summary=node('div','','run-detail-summary');
    const facts=[['Started',date(flow.created)],['Finished',flow.finished?date(flow.finished):flow.state==='running'?'Still running':'—'],
      ['Duration',duration(flow.created,flow.finished)||(flow.state==='running'?deskSince(flow.created).replace(' ago','')+' so far':'—')],
      ['Trigger',workflow?(workflow.trigger==='cron'?workflow.cron+' · '+workflow.timezone:workflow.trigger==='once'?'Once':workflow.trigger==='event'?'Event · '+window.eventControls.name(workflow.event.source_id):'Manual'):({manual:'Manual',once:'Once',cron:'Recurring',event:'Event'}[flow.trigger]||'—')]];
    for(const [label,value] of facts){const fact=node('div','','run-fact');fact.append(node('span',label),node('strong',value));summary.append(fact);}
    panel.append(summary);
    if(!runs.length)panel.append(node('p','No tasks started for this run.','run-detail-empty'));
    for(const run of runs){
      const config=data.configs.find(item=>item.id===run.config_id)||(run.config_name?{name:run.config_name,kind:run.config_kind}:null);
      const task=node('div','','run-detail-task');task.dataset.status=run.state;
      const head=node('div','','run-detail-head');
      const dot=node('span','','run-dot');dot.dataset.status=run.state;
      head.append(dot,node('strong',config?.name||run.node_id),node('span',run.node_id+(config?' · '+(kindLabels[config.kind]||config.kind):''),'run-detail-meta'));
      const state=node('span',labels[run.state]||run.state,'run-state');state.dataset.status=run.state;
      const time=node('span',[date(run.created),duration(run.created,run.finished)].filter(value=>value&&value!=='—').join(' · '),'run-detail-meta');
      head.append(time,state);
      task.append(head);
      if(run.detail)task.append(node('p',run.detail,'run-detail-text'));
      const actions=node('div','','run-detail-actions');
      const output=button('Output',()=>logs(run));output.className='text-button';actions.append(output);
      if(run.terminal_id){const session=button('Agent session',()=>showRun(run));session.className='text-button';actions.append(session);}
      if(run.state==='ready'&&run.port){const open=node('a','Open app ↗','text-button');open.href='http://127.0.0.1:'+run.port;open.target='_blank';open.rel='noreferrer';actions.append(open);}
      task.append(actions);panel.append(task);
    }
    return panel;
  }
  function showFlow(item,id){openDetail(item.key);expandedRuns.add(id);rerender();$id('run-detail-'+id)?.scrollIntoView({behavior:'smooth',block:'center'});}
  function renderRoleHistory(item){
    $id('history-filters').hidden=true;
    const list=$id('workflow-history');list.replaceChildren();const runs=runsOf(item);
    $id('history-count').textContent=runs.length?`${runs.length} run${runs.length===1?'':'s'}${item.typical?' · '+perRun(item.typical)+' per run':''}`:'';
    if(!runs.length){list.append(node('p','Runs appear here once it has started. Run it now, or give it a schedule.','special-empty'));return;}
    const box=node('div','','auto-runs auto-history');for(const run of runs)box.append(runLine(item,run));list.append(box);
  }
  function renderHistory(item){
    $id('history-filters').hidden=false;$id('history-state').value=historyFilters.state;
    const list=$id('workflow-history');list.replaceChildren();
    const flows=data.flows.filter(flow=>flow.workflow_id===item.workflow.id),matching=flows.filter(flow=>historyFilters.state==='all'||flow.state===historyFilters.state),shown=matching.slice(0,20);
    $id('history-count').textContent=(!flows.length?'':shown.length===flows.length?`${flows.length} run${flows.length===1?'':'s'}`:`${shown.length} of ${flows.length} runs`)+(flows.length&&item.typical?' · '+perRun(item.typical)+' per run':'');
    if(!shown.length){list.append(node('p',flows.length?'No runs match this status.':'Runs appear here once it has started.','special-empty'));return;}
    const table=node('div','','run-table');table.setAttribute('role','table');
    const head=node('div','','run-head');head.setAttribute('role','row');
    for(const column of ['Started','Steps','Took','Status']){const cell=node('span',column);cell.setAttribute('role','columnheader');head.append(cell);}
    table.append(head);
    for(const flow of shown){
      const row=node('div','','run-row');row.setAttribute('role','row');
      const runs=data.executions.filter(run=>run.flow_id===flow.id);
      const open=expandedRuns.has(flow.id);row.classList.toggle('open',open);
      const name=node('div','','run-name');
      const dot=node('span','','run-dot');dot.dataset.status=flow.state;
      const toggle=node('button','','run-open');toggle.type='button';
      toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-controls','run-detail-'+flow.id);
      const title=node('strong',stamp(flow.created));
      toggle.title=(open?'Hide':'Show')+' details for the run of '+date(flow.created);
      const chevron=node('span','','run-chevron');chevron.setAttribute('aria-hidden','true');
      toggle.append(chevron,title);name.append(dot,toggle);
      const flip=()=>{if(expandedRuns.has(flow.id))expandedRuns.delete(flow.id);else expandedRuns.add(flow.id);rerender();document.querySelector(`#workflow-history [aria-controls="run-detail-${CSS.escape(flow.id)}"]`)?.focus();};
      toggle.onclick=flip;
      // The whole row opens its details; the task links and Cancel keep their own clicks.
      row.onclick=event=>{if(event.target.closest('button,a'))return;flip();};
      const tasks=node('div','','run-tasks');
      for(const run of runs){
        const task=node('button',configOf(run.config_id)?.name||run.config_name||run.node_id,'run-task');task.type='button';task.dataset.status=run.state;
        task.title=`${run.node_id} · ${labels[run.state]||run.state} · open its output`;
        task.onclick=()=>showRun(run);tasks.append(task);
      }
      const took=node('div',duration(flow.created,flow.finished)||(flow.state==='running'?'so far '+deskSince(flow.created).replace(' ago',''):'—'),'run-when');markLong(took,item,flow);
      const status=node('div','','run-status');
      const state=node('span',labels[flow.state]||flow.state,'run-state');state.dataset.status=flow.state;
      status.append(state);
      if(flow.state==='running'){const cancel=button('Cancel',()=>request('cancel',{id:flow.id}));cancel.className='text-button run-cancel';status.append(cancel);}
      row.append(name,tasks,took,status);table.append(row);
      if(open)table.append(runDetail(flow,runs));
    }
    list.append(table);
  }

  function refresh(){if(refreshPromise)return refreshPromise;refreshPromise=(async()=>{try{data=await terminalRequest('/api/workflows');const status=$id('workflows-status');status.textContent='';status.title='';status.classList.remove('problem');render();}catch(e){const status=$id('workflows-status');status.textContent='Scheduler needs a restart';status.title='Automations need the updated backend. Existing terminals are unaffected.';status.classList.add('problem');}})().finally(()=>{refreshPromise=null;});return refreshPromise;}
  async function editConfig(config,onSaved){configEditing=config?.id||null;configKind=config?.kind||'command';stepSaved=onSaved||null;$id('run-config-title').textContent=config?'Edit command':'New command';for(const key of ['name','cwd','timeout'])$id('run-'+key).value=config?.[key]||({cwd:terminalDefaultCwd,timeout:3600}[key]||'');$id('run-argv').value=(config?.argv||[]).join('\n');$id('run-error').textContent='';$id('run-config-delete').hidden=!config;
    $id('run-config-dialog').showModal();
    const projects=await terminalRequest('/api/projects');const projectPicker=$id('run-project');projectPicker.replaceChildren(node('option','Choose a discovered project…'));projectPicker.firstChild.value='';for(const project of projects.projects){const option=node('option',project.path);option.value=project.path;projectPicker.append(option);}
  }
  const roles=()=>window.automationRoles?.()||[];
  function stepValue(configId){const config=data.configs.find(c=>c.id===configId);return config?.kind==='automation'&&roles().some(r=>r.id===config.role_id)?'role:'+config.role_id:configId;}
  function firstStep(){const role=roles()[0],command=data.configs.find(c=>c.kind==='command');return role?'role:'+role.id:command?.id||'';}
  async function automationConfig(roleId){let config=data.configs.find(c=>c.kind==='automation'&&c.role_id===roleId);if(config)return config;const role=roles().find(r=>r.id===roleId);config=await terminalRequest('/api/workflows/save-config',{name:role?.name||'Automation',kind:'automation',role_id:roleId,timeout:3600});data.configs.push(config);return config;}
  function stepChoices(select,value){
    const group=(label,items)=>{if(!items.length)return;const g=document.createElement('optgroup');g.label=label;for(const [id,text] of items){const option=node('option',text);option.value=id;g.append(option);}select.append(g);};
    if(!value){const option=node('option','Choose what this step runs…');option.value='';option.disabled=true;select.append(option);}
    group('Automations',roles().map(role=>['role:'+role.id,role.name]));
    group('Commands',data.configs.filter(c=>c.kind==='command').map(c=>[c.id,c.name]));
    if(value&&![...select.options].some(option=>option.value===value)){const option=node('option',data.configs.find(c=>c.id===value)?.name||value);option.value=value;select.prepend(option);}
    const add=node('option','＋ New command…');add.value='new-command';select.append(add);select.value=value;
  }
  function editWorkflow(workflow,configId){window.eventControls?.load(workflow?.event);if(scheduleSaving)return;workflowUpdating=!!workflow;workflowEditing=workflow?.id||crypto.randomUUID();$id('schedule-delete').hidden=!workflow;$id('schedule-delete-card').hidden=!workflow;$id('schedule-delete').textContent=workflow&&solo(workflow)?'Delete schedule':'Delete workflow';$id('schedule-name').value=workflow?.name||data.configs.find(c=>c.id===configId)?.name||'';$id('schedule-trigger').value=workflow?.trigger||'manual';window.scheduleControls.load(workflow?.cron||'0 9 * * 1-5');$id('schedule-timezone').value=workflow?.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone;window.scheduleControls.refresh();$id('schedule-enabled').checked=workflow?.enabled||false;$id('schedule-at').value=workflow?.at?new Date(workflow.at*1000).toISOString().slice(0,16):'';taskRows=workflow?structuredClone(workflow.nodes).map(task=>({...task,config_id:stepValue(task.config_id)})):[{id:'task-1',config_id:configId?stepValue(configId):firstStep(),depends_on:[]}];$id('schedule-error').textContent='';renderTaskRows();updateTrigger();const single=workflow?solo(workflow):!!configId&&configOf(configId)?.kind==='automation';$id('schedule-eyebrow').textContent=(workflow?'Edit ':'New ')+(single?'schedule':'workflow');$id('schedule-dialog').dataset.noun=single?'schedule':'workflow';scheduleTitle();openEditPage($id('schedule-dialog'));$id('schedule-name').focus({preventScroll:true});}
  const stepLabel=task=>task.config_id?.startsWith('role:')?roles().find(r=>r.id===task.config_id.slice(5))?.name||'Automation':configOf(task.config_id)?.name||'';
  function scheduleTitle(){$id('schedule-title').textContent=$id('schedule-name').value.trim()||'Untitled '+($id('schedule-dialog').dataset.noun||'workflow');}
  let freshTask=null;
  const COMMAND_ICON='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 5 3 3-3 3M8 11h5"/></svg>';
  function stepKind(task){if(!task.config_id)return '';const config=configOf(task.config_id),roleId=task.config_id.startsWith('role:')?task.config_id.slice(5):config?.kind==='automation'?config.role_id:null;
    if(roleId===null)return 'command';const role=roles().find(r=>r.id===roleId);return KIND_ICONS[role?.kind]&&role.kind!=='workflow'?role.kind:'custom';}
  function renderTaskRows(){
    const list=$id('schedule-tasks'),addButton=$id('schedule-add-task'),dirty=()=>{markEditDirty($id('schedule-dialog'));renderTaskRows();},same=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));list.replaceChildren();
    const below=ids=>{const all=new Set(ids);for(let grew=true;grew;){grew=false;for(const other of taskRows)if(!all.has(other.id)&&other.depends_on.some(d=>all.has(d))){all.add(other.id);grew=true;}}return all;};
    const nameOf=id=>{const other=taskRows.find(n=>n.id===id);return other?stepLabel(other)||'Step '+(taskRows.indexOf(other)+1):id;};
    const groups=[];taskRows.forEach((task,index)=>{if(index&&same(task.depends_on,taskRows[index-1].depends_on))groups.at(-1).push(task);else groups.push([task]);});
    const setDeps=(group,deps)=>{for(const task of group)task.depends_on=[...deps];dirty();};
    const names=ids=>ids.map(nameOf),join=parts=>parts.length<2?parts[0]||'':parts.slice(0,-1).join(', ')+' and '+parts.at(-1);
    groups.forEach((group,gi)=>{
      const step=node('div','','schedule-rail-step'+(group.length>1?' side':'')+(group.some(t=>t.id===freshTask)?' new':'')+(gi===groups.length-2&&groups.at(-1).some(t=>t.id===freshTask)?' grow':''));
      const dot=node('span',String(gi+1),'schedule-rail-dot');dot.setAttribute('aria-hidden','true');step.append(dot);
      if(gi<groups.length-1){const line=node('span','','schedule-rail-line');line.setAttribute('aria-hidden','true');step.append(line);}
      const boxes=node('div','',group.length>1?'schedule-rail-side':'schedule-rail-one');
      for(const task of group){const index=taskRows.indexOf(task),kind=stepKind(task);
        const row=node('div','','schedule-task'),select=document.createElement('select');row.dataset.task=task.id;select.className='schedule-step-pick';
        const tile=node('span','','auto-tile schedule-task-tile');tile.dataset.kind=kind||'custom';tile.innerHTML=kind==='command'?COMMAND_ICON:KIND_ICONS[kind]||KIND_ICONS.custom;tile.hidden=!kind;
        select.setAttribute('aria-label',`Step ${index+1} runs`);stepChoices(select,task.config_id);
        select.onchange=()=>{if(select.value==='new-command'){select.value=task.config_id;editConfig(null,saved=>{task.config_id=saved.id;markEditDirty($id('schedule-dialog'));}).catch(e=>toast(e.message));return;}task.config_id=select.value;dirty();$id('schedule-tasks').querySelector(`[data-task="${CSS.escape(task.id)}"] .schedule-step-pick`)?.focus();};
        const side=node('div','','schedule-task-side'),config=configOf(task.config_id);
        side.append(node('span',kind?(kind==='command'?'Command':'Automation'):'','schedule-task-kind'));
        if(config&&config.kind!=='automation'){const edit=button('Edit command',()=>editConfig(config));edit.className='button auto-small schedule-task-edit';side.append(edit);}
        if(taskRows.length>1){const remove=button('Remove',()=>{taskRows=taskRows.filter(n=>n.id!==task.id).map(n=>n.depends_on.includes(task.id)?{...n,depends_on:[...new Set(n.depends_on.flatMap(id=>id===task.id?task.depends_on:[id]))]}:n);dirty();});remove.className='button auto-small schedule-task-remove';remove.setAttribute('aria-label','Remove '+(stepLabel(task)||'step '+(index+1)));side.append(remove);}
        row.append(tile,select,side);boxes.append(row);}
      step.append(boxes);
      const deps=group[0].depends_on,prev=gi?groups[gi-1].map(t=>t.id):[],main=deps.filter(id=>prev.includes(id)),extra=deps.filter(id=>!prev.includes(id)),after=below(group.map(t=>t.id));
      const wait=node('div','','schedule-rail-wait');
      if(main.length)wait.append(group.length>1?'Both start when ':'Starts when ',node('b',join(names(main))),main.length>1?' succeed':' succeeds');
      else if(!deps.length)wait.append('Runs first');
      else wait.append(group.length>1?'Both start when':'Starts when');
      for(const id of extra){const name=nameOf(id),chip=node('span',(main.length?'and ':'')+name,'schedule-chip'),x=node('button','×','schedule-chip-remove');
        x.type='button';x.setAttribute('aria-label','No longer wait for '+name);x.onclick=()=>setDeps(group,deps.filter(d=>d!==id));chip.append(x);wait.append(chip);}
      if(extra.length&&!main.length)wait.append(extra.length>1?'succeed':'succeeds');
      const action=(label,fn,title)=>{const b=node('button',label,'schedule-rail-action');b.type='button';b.title=title;b.onclick=fn;wait.append(node('span','·','schedule-rail-sep'),b);};
      if(group.length>1)action('Run one after another',()=>{for(let k=1;k<group.length;k++)group[k].depends_on=[group[k-1].id];dirty();},'Each of these waits for the one before it');
      else if(gi&&!prev.some(id=>after.has(id))&&!groups[gi-1][0].depends_on.some(id=>after.has(id))&&!same(deps,groups[gi-1][0].depends_on))action('Run alongside step '+gi,()=>setDeps(group,groups[gi-1][0].depends_on),'Start at the same time as step '+gi);
      if(gi&&prev.some(id=>!deps.includes(id))&&!prev.some(id=>after.has(id)))action('Wait for step '+gi,()=>setDeps(group,[...new Set([...deps,...prev])]),'Start when step '+gi+' succeeds');
      const choices=taskRows.filter(other=>!after.has(other.id)&&!deps.includes(other.id)&&!prev.includes(other.id));
      if(choices.length){const pick=document.createElement('select');pick.className='schedule-wait';pick.setAttribute('aria-label',`Step ${gi+1} also waits for`);pick.append(node('option','Waits for…'));pick.options[0].value='';
        for(const other of choices){const option=node('option',nameOf(other.id));option.value=other.id;pick.append(option);}
        pick.onchange=()=>{if(pick.value)setDeps(group,[...deps,pick.value]);};wait.append(node('span','·','schedule-rail-sep'),pick);}
      step.append(wait);list.append(step);
    });
    const add=node('div','','schedule-rail-add'),plus=node('span','＋','schedule-rail-dot');plus.setAttribute('aria-hidden','true');
    add.append(plus,addButton,node('span',groups.length?`Waits for step ${groups.length} to succeed`:'Runs first','schedule-rail-hint'));list.append(add);
    freshTask=null;
    const map=$id('schedule-map');map.replaceChildren(...miniDag({id:'editing',nodes:taskRows.map(task=>({id:task.id,config_id:task.config_id,depends_on:task.depends_on}))},null,{plain:true,name:task=>stepLabel(task)||'Choose a step'}).childNodes);fitDags();
  }
  function updateTrigger(){for(const b of $id('schedule-trigger-seg').querySelectorAll('[data-trigger]'))b.setAttribute('aria-checked',String(b.dataset.trigger===$id('schedule-trigger').value));window.eventControls?.update();$id('schedule-cron-fields').classList.toggle('hidden',$id('schedule-trigger').value!=='cron');$id('schedule-once-fields').classList.toggle('hidden',$id('schedule-trigger').value!=='once');}
  document.addEventListener('click',event=>{if(menuKey&&!event.target.closest('.auto-more')){menuKey=null;rerender();}});
  $id('open-workflows').onclick=()=>{switchPage('workflows');refresh();};$id('new-workflow').onclick=()=>editWorkflow();$id('schedule-delete').onclick=()=>{const workflow=data.workflows.find(w=>w.id===workflowEditing);if(workflow)openDeleteSchedule(workflow);};$id('run-config-delete').onclick=()=>{const config=data.configs.find(c=>c.id===configEditing);if(config)openDeleteConfig(config);};$id('run-config-dialog').addEventListener('close',()=>{if($id('run-config-dialog').open)return;stepSaved=null;renderTaskRows();});$id('run-project').onchange=()=>{if($id('run-project').value)$id('run-cwd').value=$id('run-project').value;};$id('automation-back').onclick=closeDetail;
  $id('history-state').onchange=()=>{historyFilters.state=$id('history-state').value;rerender();};
  $id('schedule-trigger').onchange=updateTrigger;for(const b of $id('schedule-trigger-seg').querySelectorAll('[data-trigger]'))b.onclick=()=>{$id('schedule-trigger').value=b.dataset.trigger;updateTrigger();markEditDirty($id('schedule-dialog'));};$id('schedule-name').addEventListener('input',scheduleTitle);$id('schedule-add-task').onclick=()=>{let count=1;while(taskRows.some(n=>n.id==='task-'+count))count++;const last=[];for(let i=taskRows.length-1;i>=0&&(!last.length||taskRows[i].depends_on.length===taskRows[i+1].depends_on.length&&taskRows[i].depends_on.every(d=>taskRows[i+1].depends_on.includes(d)));i--)last.unshift(taskRows[i].id);taskRows.push({id:'task-'+count,config_id:firstStep(),depends_on:last});freshTask='task-'+count;markEditDirty($id('schedule-dialog'));renderTaskRows();};
  $id('run-config-form').onsubmit=async event=>{event.preventDefault();try{const saved=await request('save-config',{id:configEditing||undefined,update:!!configEditing,name:$id('run-name').value,kind:configKind,cwd:$id('run-cwd').value,argv:$id('run-argv').value.split('\n').filter(Boolean),timeout:Number($id('run-timeout').value)});stepSaved?.(saved);$id('run-config-dialog').close();renderTaskRows();}catch(e){$id('run-error').textContent=e.message;}};
  $id('schedule-form').onsubmit=async event=>{event.preventDefault();if(scheduleSaving)return;scheduleSaving=true;const submit=$id('schedule-form').querySelector('button[type=submit]');submit.disabled=true;try{const nodes=[];for(const task of taskRows){if(!task.config_id||task.config_id==='new-command')throw Error('Choose what each task runs.');nodes.push({...task,config_id:task.config_id.startsWith('role:')?(await automationConfig(task.config_id.slice(5))).id:task.config_id});}await request('save',{id:workflowEditing,update:workflowUpdating,name:$id('schedule-name').value,nodes,trigger:$id('schedule-trigger').value,event:$id('schedule-trigger').value==='event'?window.eventControls.value():undefined,cron:$id('schedule-cron').value,timezone:$id('schedule-timezone').value,at:Date.parse($id('schedule-at').value+'Z')/1000,enabled:$id('schedule-enabled').checked});const saved=data.workflows.find(w=>w.id===workflowEditing),shared=!saved||!solo(saved);$id('schedule-dialog').dataset.saved=$id('schedule-name').value;$id('schedule-dialog').dataset.savedKey=shared?'wf:'+workflowEditing:'';$id('schedule-dialog').close();}catch(e){$id('schedule-error').textContent=e.message;}finally{scheduleSaving=false;submit.disabled=false;}};
  function updateAgentView(){$id('agent-map-toggle').setAttribute('aria-pressed',String(agentMap));const toggle=$id('agent-map-toggle');toggle.lastChild.textContent=agentMap?'Terminal panes':'Agent map';}
  function openMappedSession(id){agentMap=false;$id('agent-map-tools').classList.add('hidden');$id('agent-map').classList.add('hidden');$id('terminal').classList.remove('hidden');updateAgentView();selectPane(id);}
  window.renderAgentMap=()=>{
    if(!agentMap)return;const all=current(),team=agentDescendants(mapFocusId,all),focused=all.find(a=>a.id===mapFocusId),visible=focused?all.filter(a=>team.has(a.id)):all;
    $id('agent-map-scope').textContent=focused?sessionTitle(focused)+' · '+(visible.length-1)+' agents':'All agents';
    $id('agent-map-all').classList.toggle('hidden',!focused);$id('agent-map-open-coordinator').classList.toggle('hidden',!focused);
    drawDeskDAG($id('agent-map'),visible.map(a=>({id:a.id,title:a.display_name||a.name,status:labels[a.status]||a.status,detail:sessionTitle(a)})),visible.filter(a=>a.parent_id&&visible.some(parent=>parent.id===a.parent_id)).map(a=>({from:a.parent_id,to:a.id})),id=>{
      if(all.find(a=>a.id===id)?.controller){mapFocusId=id;window.renderAgentMap();}else openMappedSession(id);
    });
  };
  $id('agent-map-all').onclick=()=>{mapFocusId=null;window.renderAgentMap();};
  $id('agent-map-open-coordinator').onclick=()=>openMappedSession(mapFocusId);
  $id('agent-map-toggle').onclick=()=>{agentMap=!agentMap;if(agentMap)mapFocusId=null;$id('agent-map-tools').classList.toggle('hidden',!agentMap);$id('agent-map').classList.toggle('hidden',!agentMap);$id('terminal').classList.toggle('hidden',agentMap);updateAgentView();window.renderAgentMap();};
  document.querySelectorAll('[data-dag-zoom]').forEach(button=>button.onclick=()=>{const container=$id(button.dataset.dagZoom),zoom=Math.max(.4,Math.min(1.9,Number(container.dataset.zoom||1)+Number(button.dataset.delta)));container.dataset.zoom=zoom;const board=container.querySelector('.dag-board');if(board)board.style.zoom=zoom;});
  async function scheduleConfig(configId){await refresh();const matches=data.workflows.filter(w=>w.nodes.some(n=>n.config_id===configId));if(matches.length>1){toast('Several schedules use it. Open them from its ⋯ menu.');return;}editWorkflow(matches[0]||null,configId);}
  window.scheduleAutomation=async role=>{await refresh();const config=await automationConfig(role.id);await scheduleConfig(config.id);};
  window.openWorkflowRun=id=>{const run=data.executions.find(r=>r.id===id);if(run)showRun(run);};
  window.showEventRun=async id=>{await refresh();const flow=data.flows.find(f=>f.id===id),workflow=flow&&data.workflows.find(w=>w.id===flow.workflow_id);if(!workflow){toast('This run is older than the displayed history.');return;}if(solo(workflow)){openDetail('role:'+configOf(workflow.nodes[0].config_id).role_id);return;}showFlow({key:'wf:'+workflow.id},id);};
  window.refreshWorkflows=refresh;
  refresh();setInterval(refresh,4000);
})();
