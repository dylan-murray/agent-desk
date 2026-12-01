(() => {
  const $=id=>document.getElementById(id);
  const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
  let state={sources:[],events:[]},editing=null,saving=false,loading=null;
  const kinds={webhook:'Webhook',file:'File',directory:'Directory',pr:'GitHub PR',url:'URL'};
  const svg=d=>`<svg viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
  const KIND_ICONS={webhook:svg('<path d="M6 6.5a2.5 2.5 0 1 1 4.3 1.7L8 12M4 11a2.5 2.5 0 1 0 2.4 3.2H11M12 11a2.5 2.5 0 1 0-1.4-4.6"/>'),file:svg('<path d="M4 2.5h5l3 3v8H4z M9 2.5v3h3"/>'),directory:svg('<path d="M2.5 4.5h4l1.5 1.5h5.5v7h-11z"/>'),url:svg('<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11"/>'),pr:svg('<circle cx="4.5" cy="4" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="12" r="1.5"/><path d="M4.5 5.5v5M11.5 10.5V7a2 2 0 0 0-2-2H8"/>')};
  const WORKFLOW_ICON=svg('<rect x="2" y="2.5" width="4.5" height="3.5" rx="1"/><rect x="9.5" y="10" width="4.5" height="3.5" rx="1"/><path d="M4.25 6v2.5a1.5 1.5 0 0 0 1.5 1.5H9.5"/>');
  const ago=t=>typeof deskSince==='function'?deskSince(t):date(t);
  const clock=t=>{const at=new Date(t*1000),today=new Date().toDateString()===at.toDateString();return (today?'':at.toLocaleDateString([],{month:'short',day:'numeric'})+' ')+at.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});};
  const date=value=>value?new Date(value*1000).toLocaleString():'Never';
  // Event sources is a page in the Automations tab, opened like an automation's page and closed with ← Automations.
  const manager=node('dialog','','auto-edit-page event-page');manager.id='event-sources-dialog';manager.setAttribute('aria-labelledby','event-sources-title');
  let openSource=null;
  const entry=node('button','Event sources','button');entry.id='open-event-sources';entry.type='button';
  document.querySelector('#workflows-page > .special-heading > .special-actions').prepend(entry);
  function openSources(){window.openEditPage?window.openEditPage(manager):manager.showModal();refresh();}
  entry.onclick=openSources;
  const panel=node('section','','event-panel');panel.id='event-sources';panel.setAttribute('aria-label','Event sources');
  panel.innerHTML=`<button type="button" class="text-button auto-back edit-back event-manager-close">← Automations</button><span class="edit-dirty" hidden></span>
    <div class="edit-head event-page-head"><span class="auto-tile event-tile" aria-hidden="true">${KIND_ICONS.webhook}</span><div class="edit-title"><h2 id="event-sources-title">Event sources</h2></div><div class="dialog-actions"><button id="new-event-source" class="button primary" type="button" disabled>＋ Source</button></div></div>
    <p id="event-bus-status" class="auto-counts event-counts" role="status">Loading sources…</p>
    <div id="event-source-list" class="event-list"></div>
    <details class="event-policy"><summary>How delivery works</summary><p id="event-policy-text"></p><p>Source event IDs are remembered permanently. Unmatched events are recorded without running anything; enabling a rule does not replay them. URL and PR sources check every three minutes while enabled. File sources check every five seconds.</p></details>`;
  manager.append(panel);document.body.append(manager);
  const dialog=node('dialog','','event-source-dialog');dialog.id='event-source-dialog';dialog.setAttribute('aria-labelledby','event-source-title');
  dialog.innerHTML=`<form id="event-source-form"><h2 id="event-source-title">New event source</h2>
    <label>Name<input id="event-source-name" required maxlength="100" placeholder="Slack triage"></label>
    <label>Source<select id="event-source-kind"><option value="webhook">Webhook · local adapter</option><option value="file">File changes</option><option value="directory">Directory changes · recursive</option><option value="pr">GitHub pull request</option><option value="url">URL changes</option></select></label>
    <label id="event-source-path-label" hidden>Absolute path<input id="event-source-path" placeholder="/absolute/project/path"></label>
    <label id="event-source-url-label" hidden>URL<input id="event-source-url" type="url" placeholder="https://"></label>
    <p id="event-source-help" class="muted"></p><p class="muted">Saving pauses this source and discards its waiting events. Enable it from the source list when ready.</p>
    <p id="event-source-error" class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button" data-close>Cancel</button><button type="submit" class="button primary">Save source</button></div></form>`;
  const tokenDialog=node('dialog','','event-source-dialog');tokenDialog.id='event-token-dialog';tokenDialog.setAttribute('aria-labelledby','event-token-title');
  tokenDialog.innerHTML=`<h2 id="event-token-title">Connect your local adapter</h2><p class="muted">Copy this token now. Agent Desk stores only its hash. Rotating it invalidates the previous token.</p><label>Webhook URL<input id="event-webhook-url" readonly></label><label id="event-workspace-label" hidden>Workspace address<input id="event-workspace" readonly></label><label id="event-socket-label" hidden>Unix socket<input id="event-webhook-socket" readonly></label><label>Bearer token<input id="event-webhook-token" readonly type="password"></label><button type="button" id="event-token-copy" class="text-button">Copy token</button><p class="muted">POST JSON with <code>Authorization: Bearer TOKEN</code> and <code>Content-Type: application/json</code>. Slack credentials stay in your separate adapter process.</p><pre id="event-webhook-example" tabindex="0"></pre><button type="button" id="event-example-copy" class="text-button">Copy curl example</button><button type="button" class="button" data-close>Done</button>`;
  tokenDialog.addEventListener('close',()=>{$('event-webhook-token').value='';$('event-webhook-example').textContent='';});
  const confirm=node('dialog','','event-source-dialog');confirm.id='event-source-confirm';confirm.setAttribute('aria-labelledby','event-confirm-title');
  confirm.innerHTML='<h2 id="event-confirm-title"></h2><p id="event-confirm-detail"></p><p class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button" data-close>Cancel</button><button type="button" class="button" id="event-confirm-action"></button></div>';
  document.body.append(dialog,tokenDialog,confirm);
  for(const d of [dialog,tokenDialog,confirm])d.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>d.close());
  const fields=node('div','','event-rule-fields');fields.id='schedule-event-fields';fields.hidden=true;
  fields.innerHTML=`<div class="event-rule-source"><label>Event source<select id="schedule-event-source"></select></label><button type="button" id="manage-event-sources" class="text-button">Manage sources</button></div><div class="event-predicate"><label>Payload field<input id="schedule-event-field" placeholder="event.type" maxlength="200"></label><label>Comparison<select id="schedule-event-op"><option value="equals">Equals</option><option value="contains">Contains text</option><option value="exists">Exists</option></select></label><label id="schedule-event-value-label">Value<input id="schedule-event-value" placeholder='message, true, or 42'></label></div><p class="muted">Fields use dotted paths inside the payload. Equals accepts JSON values or plain text. Each event goes to the first matching enabled rule in the list.</p><p class="muted">Event rules always save paused. Review the tasks, save, then select Enable in the list. Editing requires enabling again. Pausing discards waiting events.</p><p class="muted">Automations receive the event in their prompt. Commands receive its JSON in AGENT_DESK_EVENT.</p>`;
  $('schedule-once-fields').after(fields);
  $('manage-event-sources').onclick=openSources;
  const option=node('option','Event');option.value='event';option.disabled=true;$('schedule-trigger').append(option);
  function action(label,fn){const b=node('button',label,'text-button');b.type='button';b.onclick=async()=>{b.disabled=true;try{await fn();}catch(e){toast(e.message);}finally{b.disabled=false;}};return b;}
  async function request(name,payload){const result=await terminalRequest('/api/event-bus/'+name,payload);await refresh();return result;}
  const shellQuote=value=>"'"+value.replaceAll("'", "'\\''")+"'";
  const copyText=text=>window.agentDeskDesktop?.copyText?window.agentDeskDesktop.copyText(text):navigator.clipboard.writeText(text);
  function showToken(result){
    const connection=result.connection;
    $('event-webhook-url').value=connection.url;
    $('event-workspace').value=connection.workspace;
    $('event-webhook-socket').value=connection.socket||'';
    $('event-workspace-label').hidden=!connection.socket;
    $('event-socket-label').hidden=!connection.socket;
    $('event-webhook-token').value=result.token;
    $('event-webhook-example').textContent=['curl',...(connection.socket?['--unix-socket',shellQuote(connection.socket)]:[]),shellQuote(connection.url),'-H',shellQuote('Authorization: Bearer '+result.token),'-H',"'Content-Type: application/json'",'--data',shellQuote(JSON.stringify({id:'stable-source-event-id',payload:{type:'message'}}))].join(' ');
    tokenDialog.showModal();
  }
  $('event-example-copy').onclick=async()=>{try{await copyText($('event-webhook-example').textContent);toast('curl example copied');}catch{toast('Select the example to copy it.');}};
  $('event-token-copy').onclick=async()=>{try{await copyText($('event-webhook-token').value);toast('Token copied');}catch{toast('Select the token field to copy it.');}};
  function confirmation(title,detail,label,fn){$('event-confirm-title').textContent=title;$('event-confirm-detail').textContent=detail;confirm.querySelector('[role=alert]').textContent='';const b=$('event-confirm-action');b.textContent=label;b.onclick=async()=>{b.disabled=true;try{await fn();confirm.close();}catch(e){confirm.querySelector('[role=alert]').textContent=e.message;}finally{b.disabled=false;}};confirm.showModal();}
  const flows=()=>window.automationWorkflowData?.()||{workflows:[],flows:[]};
  // What an event led to: a run that went fine or failed, one still going, or nothing.
  function outcome(event){
    if(event.state==='pending')return 'wait';
    if(event.state!=='dispatched')return 'miss';
    const flow=flows().flows.find(f=>f.id===event.flow_id);
    return !flow||['queued','starting','running'].includes(flow.state)?'wait':['failed','blocked','interrupted','cancelled'].includes(flow.state)?'bad':'ok';
  }
  const usedBy=source=>flows().workflows.filter(w=>w.trigger==='event'&&w.event?.source_id===source.id);
  const ruleText=w=>{const p=w.event?.predicate;if(!p)return 'on any event';return p.op==='exists'?`when ${p.field} exists`:`when ${p.field} ${p.op==='contains'?'contains':'equals'} “${typeof p.value==='string'?p.value:JSON.stringify(p.value)}”`;};
  function chart(events){
    const now=Date.now()/1000,hours=Array.from({length:24},()=>({ok:0,bad:0,miss:0,wait:0}));
    for(const e of events){const h=23-Math.floor((now-e.created)/3600);if(h>=0&&h<24)hours[h][outcome(e)]++;}
    const W=480,H=46,bw=8,step=W/24,max=Math.max(1,...hours.map(h=>h.ok+h.bad+h.miss+h.wait));
    const colors={ok:'#7fc6a8',bad:'#e6aaa8',wait:'#d9c48a',miss:'#6b6f78'},used=new Set();
    const bars=hours.map((h,i)=>{const n=h.ok+h.bad+h.miss+h.wait,x=i*step+(step-bw)/2;if(!n)return `<circle cx="${x+bw/2}" cy="${H-1.5}" r="1.5" fill="#ffffff1f"/>`;
      const total=Math.max(6,n/max*(H-6));let y=H;const parts=[];for(const k of ['ok','bad','wait','miss']){if(!h[k])continue;used.add(k);const sh=h[k]/n*total;y-=sh;parts.push(`<rect x="${x}" y="${y}" width="${bw}" height="${sh}" fill="${colors[k]}"/>`);}
      return `<g clip-path="url(#event-bar-${i})"><clipPath id="event-bar-${i}"><rect x="${x}" y="${H-total}" width="${bw}" height="${total}" rx="3"/></clipPath>${parts.join('')}<title>${23-i?(23-i)+'h ago':'This hour'}: ${n} event${n>1?'s':''}</title></g>`;}).join('');
    const labels={ok:'Ran fine',bad:'Failed',wait:'Waiting or running',miss:'Nothing ran'};
    const legend=['ok','bad','wait','miss'].filter(k=>used.has(k)||k==='ok'||k==='miss').map(k=>`<span><i style="background:${colors[k]}"></i>${labels[k]}</span>`).join('');
    return `<div class="event-chart"><div class="event-legend">${legend}</div><svg viewBox="0 0 ${W} ${H+1}" role="img" aria-label="Events per hour over the last 24 hours"><line x1="0" x2="${W}" y1="${H+.5}" y2="${H+.5}" stroke="#ffffff14"/>${bars}</svg><div class="event-axis"><span>24h ago</span><span>12h ago</span><span>now</span></div></div>`;
  }
  function eventRows(source,events){
    const box=node('div','','event-rows');
    if(!events.length){box.append(node('p','No events yet.','event-none'));return box;}
    for(const event of events.slice(0,8)){
      const kind=outcome(event),row=node('div','','event-delivery');row.dataset.outcome=kind;
      const dot=node('i','','event-dot');const when=node('span',clock(event.created),'event-when');when.title=date(event.created);
      const what=node('span','','event-what');what.append(node('code',event.event_id),document.createTextNode(['dispatched','ignored'].includes(event.state)?'':event.detail));what.title=event.detail;
      const result=node('span','','event-result');
      if(event.flow_id){const workflow=flows().workflows.find(w=>w.id===event.workflow_id);result.append(document.createTextNode((kind==='bad'?'✕ ':kind==='ok'?'✓ ':'… ')+(workflow?.name||'Workflow')+' '));
        result.append(action('View run',()=>{manager.close();return window.showEventRun?.(event.flow_id);}));}
      else result.append(document.createTextNode(event.state==='ignored'?'No rule matched':event.state==='pending'?'Waiting':'—'));
      row.append(dot,when,what,result);box.append(row);
    }
    return box;
  }
  let renderSignature='';
  function render(){
    const signature=JSON.stringify([state,openSource,flows().workflows.map(w=>[w.id,w.name,w.trigger,w.event]),flows().flows.slice(0,100).map(f=>[f.id,f.state]),Math.floor(Date.now()/60000)]);
    if(signature===renderSignature)return;renderSignature=signature;
    const status=$('event-bus-status');status.dataset.state='ready';
    const errors=state.sources.filter(s=>s.last_error).length,paused=state.sources.filter(s=>!s.enabled).length,today=state.events.filter(e=>Date.now()/1000-e.created<86400).length;
    status.replaceChildren();const part=(value,text,cls='')=>{const span=node('span','',cls);span.append(node('b',String(value)),' '+text);status.append(span);};
    part(state.sources.length,state.sources.length===1?'source':'sources');if(errors)part(errors,'with an error','problem');if(paused)part(paused,'paused');part(today,today===1?'event today':'events today');
    const queue=node('span','queue ');queue.append(node('b',`${state.queued||0} / ${state.capacity||256}`));status.append(queue);
    $('event-policy-text').textContent=state.policy||'Event sources require the updated backend.';
    const list=$('event-source-list'),focused=document.activeElement?.closest?.('.event-source-row')?.dataset.sourceId;list.replaceChildren();
    if(openSource&&!state.sources.some(s=>s.id===openSource))openSource=null;
    for(const source of state.sources){
      const open=openSource===source.id,events=state.events.filter(e=>e.source_id===source.id),used=usedBy(source);
      const row=node('article','','event-source-row'+(open?' open':''));row.dataset.sourceId=source.id;
      const head=node('div','','event-source-head');head.tabIndex=0;head.setAttribute('role','button');head.setAttribute('aria-expanded',String(open));head.setAttribute('aria-label',source.name+', '+(source.enabled?'listening':'paused')+', '+(open?'hide':'show')+' its events');
      const toggle=()=>{openSource=open?null:source.id;renderSignature='';render();$('event-source-list').querySelector(`[data-source-id="${CSS.escape(source.id)}"] .event-source-head`)?.focus();};
      head.onclick=event=>{if(event.target.closest('button'))return;toggle();};head.onkeydown=event=>{if(event.target===head&&(event.key==='Enter'||event.key===' ')){event.preventDefault();toggle();}};
      const tile=node('span','','auto-tile event-tile'+(source.enabled?'':' off'));tile.innerHTML=KIND_ICONS[source.kind]||KIND_ICONS.webhook;tile.title=kinds[source.kind];
      const main=node('div','','event-source-identity'),title=node('div','','event-source-title');title.append(node('h3',source.name));
      if(source.last_error){const b=node('span','Error','auto-badge');b.dataset.tone='problem';title.append(b);}else if(!source.enabled)title.append(node('span','Paused','event-source-state'));
      const last=events[0];
      main.append(title,node('p',[kinds[source.kind],source.settings.path||source.settings.url||(source.kind==='webhook'?'local adapter with a token':'')].filter(Boolean).join(' · '),'event-source-where'),
        node('p',source.last_error?source.last_error:last?`Last event ${ago(last.created)} · ${events.filter(e=>Date.now()/1000-e.created<86400).length} today`:source.last_seen?'Last seen '+ago(source.last_seen):'No events yet','event-source-last'+(source.last_error?' event-source-error':'')));
      const users=node('div','','event-source-users');
      if(used.length){users.append(node('strong',used[0].name+(used.length>1?` +${used.length-1}`:'')),node('span',ruleText(used[0])));}else users.append(node('span','Not used by any workflow'));
      const listening=node('span',source.enabled?'Listening':'Paused','event-source-listening');
      const sw=document.createElement('button');sw.type='button';sw.className='auto-switch';sw.setAttribute('role','switch');sw.setAttribute('aria-checked',String(source.enabled));sw.setAttribute('aria-label','Listening: '+source.name);
      sw.onclick=async()=>{sw.disabled=true;try{await request('toggle-source',{id:source.id,enabled:!source.enabled});}catch(e){toast(e.message);sw.disabled=false;}};
      head.append(tile,main,users,listening,sw);row.append(head);
      if(open){
        const body=node('div','','event-source-body'),left=node('div','','event-source-events'),right=node('div','','event-source-side');
        left.append(node('h4','Recent events','auto-panel-label'));left.innerHTML+=chart(events);left.append(eventRows(source,events));
        if(source.kind==='webhook'){right.append(node('h4','Connection','auto-panel-label'),node('p','Post JSON to its URL with its bearer token. Agent Desk keeps only a hash of the token, so a new one is shown once when you make it.','event-help'));
          const links=node('div','','event-links');links.append(action('New token',()=>confirmation('Replace source token?',`The adapter for ${source.name} will need the new token.`,'Replace token',async()=>{const result=await request('rotate-token',{id:source.id});confirm.close();showToken(result);})));right.append(links);}
        else right.append(node('h4','Watching','auto-panel-label'),node('p',source.settings.path||source.settings.url||'','event-help event-where'));
        right.append(node('h4','Used by','auto-panel-label'));
        if(!used.length)right.append(node('p','Not used yet. Pick it in a workflow’s When it runs → On an event.','event-help'));
        for(const workflow of used){const item=node('div','','event-used'),icon=node('span','','auto-tile');icon.dataset.kind='workflow';icon.innerHTML=WORKFLOW_ICON;const text=node('div','','event-used-text');text.append(node('strong',workflow.name),node('span','runs '+ruleText(workflow)));
          const openWorkflow=action('Open',()=>window.openWorkflowEditor?.(workflow.id));openWorkflow.className='button auto-small';item.append(icon,text,openWorkflow);right.append(item);}
        const foot=node('div','','event-source-actions');
        for(const [label,fn,cls] of [['Edit',()=>edit(source)],[source.enabled?'Pause':'Enable',()=>request('toggle-source',{id:source.id,enabled:!source.enabled})],['Delete',()=>confirmation('Delete event source?',`Delete ${source.name}. Remove rules using it first. Past event receipts and runs stay available.`,'Delete source',()=>request('delete-source',{id:source.id})),'auto-danger']]){const b=action(label,fn);b.className='button auto-small'+(cls?' '+cls:'');foot.append(b);}
        body.append(left,right,foot);row.append(body);
      }
      list.append(row);
    }
    if(!state.sources.length){const empty=node('div','','event-empty');empty.append(node('h3','Connect your first source'),node('p','Use a local webhook, a file or directory, a URL, or a pull request. Sources start paused.','muted'));list.append(empty);}
    if(focused)list.querySelector(`[data-source-id="${CSS.escape(focused)}"] .event-source-head`)?.focus({preventScroll:true});
  }
  function refresh(){if(loading)return loading;loading=(async()=>{try{
    const result=await terminalRequest('/api/event-bus');
    if(!Array.isArray(result.sources)||!Array.isArray(result.events))throw Error('Not found');
    state=result;$('new-event-source').disabled=false;option.disabled=false;render();sourceOptions($('schedule-event-source').value);
  }catch(e){
    $('new-event-source').disabled=true;option.disabled=true;
    renderSignature='';$('event-bus-status').dataset.state='unavailable';
    $('event-bus-status').textContent=e.message==='Not found'?'Restart Agent Desk to connect event sources. Save active terminal sessions first.':'Event sources unavailable: '+e.message;
  }})().finally(()=>{loading=null;});return loading;}
  function sourceOptions(identity){const picker=$('schedule-event-source');picker.replaceChildren();for(const source of state.sources){const o=node('option',source.name+(source.enabled?'':' · paused'));o.value=source.id;picker.append(o);}picker.value=state.sources.some(s=>s.id===identity)?identity:state.sources[0]?.id||'';}
  function sourceFields(){const kind=$('event-source-kind').value,isPath=['file','directory'].includes(kind),isUrl=['pr','url'].includes(kind);$('event-source-path-label').hidden=!isPath;$('event-source-url-label').hidden=!isUrl;$('event-source-path').required=isPath;$('event-source-url').required=isUrl;$('event-source-help').textContent=kind==='webhook'?'A local adapter posts events using a per-source token. No Slack credentials are stored here.':isPath?'Changes are compared every five seconds, including creations and deletions. Directories include up to 2,000 entries; symlinks are not followed.':'Uses the coordinator watch runner. First check establishes a baseline; later changes emit events. PR checks use your existing GitHub CLI login.';}
  function edit(source){editing=source?.id||null;$('event-source-title').textContent=source?'Edit event source':'New event source';$('event-source-name').value=source?.name||'';$('event-source-kind').value=source?.kind||'webhook';$('event-source-kind').disabled=!!source;$('event-source-path').value=source?.settings.path||'';$('event-source-url').value=source?.settings.url||'';$('event-source-error').textContent='';sourceFields();dialog.showModal();}
  $('new-event-source').onclick=()=>edit();$('event-source-kind').onchange=sourceFields;
  $('event-source-form').onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;const b=e.submitter||dialog.querySelector('[type=submit]');b.disabled=true;try{const result=await request('save-source',{id:editing||undefined,name:$('event-source-name').value,kind:$('event-source-kind').value,settings:{path:$('event-source-path').value,url:$('event-source-url').value}});dialog.close();if(result.token)showToken(result);}catch(error){$('event-source-error').textContent=error.message;}finally{saving=false;b.disabled=false;}};
  $('schedule-event-op').onchange=()=>$('schedule-event-value-label').hidden=$('schedule-event-op').value==='exists';
  window.eventControls={
    // The schedule dialog opens without waiting for this, so the rule's fields are filled in
    // before the source list is fetched; filling them after it overwrote what was already typed.
    async load(rule){$('schedule-event-field').value=rule?.predicate.field||'type';$('schedule-event-op').value=rule?.predicate.op||'equals';const value=rule?.predicate.value;$('schedule-event-value').value=typeof value==='string'?JSON.stringify(value):value===undefined?'':JSON.stringify(value);$('schedule-event-op').onchange();await refresh();sourceOptions(rule?.source_id);},
    update(){const event=$('schedule-trigger').value==='event';fields.hidden=!event;$('schedule-enabled').disabled=event;$('schedule-enabled').closest('label').hidden=event;$('schedule-timezone').closest('label').hidden=event;},
    value(){let value=$('schedule-event-value').value;const op=$('schedule-event-op').value;if(op==='equals'){try{value=JSON.parse(value);}catch{}}return {source_id:$('schedule-event-source').value,predicate:{field:$('schedule-event-field').value,op,...(op==='exists'?{}:{value})}};},
    name(id){return state.sources.find(s=>s.id===id)?.name||'source';}
  };
  refresh();setInterval(refresh,4000);
})();
