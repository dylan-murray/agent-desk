(() => {
  let workflowData={configs:[],executions:[]},coordinatorTasks=[],pullRequestEvents=[];
  let saved={roles:[],inbox:[],runs:[]},filter='open',selected=null,signature='';
  // History items cleared from the Inbox. They are only hidden: the reports, runs and results stay where they live.
  let cleared=new Set(),showCleared=false;
  // Items picked with their boxes, for Mark reviewed or Dismiss on all of them at once.
  let picked=new Set(),anchor=null,pickable=[];
  // Needs you first (newest first within each), or simply newest first; the choice is remembered.
  const SORTS={attention:'Priority',newest:'Newest'};
  let sort=SORTS[localStorage.getItem('agent-desk.inbox-sort')]?localStorage.getItem('agent-desk.inbox-sort'):'attention';
  const FILTERS={open:'Open',attention:'Needs you',review:'Ready for review',history:'History',all:'All'};
  const historyKey=item=>(item.coord?'coord:':item.workflow?'run:':item.pr?'pr:':'report:')+item.id;
  const el=id=>document.getElementById(id);
  const text=(tag,value,className='')=>{const node=document.createElement(tag);node.textContent=value;node.className=className;return node;};
  const renderDocument=window.renderDeskDocument;
  function action(label,fn){
    const button=text('button',label,'button');
    button.onclick=async()=>{button.disabled=true;try{await fn();}catch(error){toast(error.message);}finally{button.disabled=false;}};
    return button;
  }
  async function openSession(id){
    await refresh();
    if(!agents.some(agent=>agent.id===id))throw Error('This session is no longer available. Its saved report stays in your inbox.');
    demo=false;selectPane(id);
  }
  function items(){
    const live=demo?[]:everyAgent().filter(agent=>agent.status==='needs_input').map(agent=>({
      id:'session:'+agent.id,title:agent.name,detail:agent.question||'This agent needs your response.',
      source:agent.name||agent.project||agent.cwd||'Session',category:'attention',state:'review',
      terminal:agent.id,live:true,created:agent.updated
    }));
    const reports=saved.inbox.map(item=>{
      const run=item.event_key.startsWith('run:')?saved.runs.find(run=>run.id===item.event_key.slice(4)):null;
      const role=saved.roles.find(role=>role.id===item.role_id);
      return {...item,source:role?.name||'Automation',terminal:run?.terminal_id,
        category:item.state!=='review'?'history':'review',problem:{blocked:'Blocked',failed:'Failed'}[run?.state]||null};
    });
    const workflowItems=workflowData.executions.filter(run=>['succeeded','ready','failed','blocked','interrupted'].includes(run.state)&&!(run.agent_run&&saved.inbox.some(item=>item.event_key==='run:'+run.agent_run))).map(run=>{const config=workflowData.configs.find(c=>c.id===run.config_id),flow=(workflowData.flows||[]).find(f=>f.id===run.flow_id),workflow=flow&&(workflowData.workflows||[]).find(w=>w.id===flow.workflow_id);return {id:run.id,title:(config?.name||run.config_name||'Scheduled task')+' · '+run.state,detail:run.detail||'Open output to inspect this run.',source:workflow?.name||'Automations',category:run.review_state!=='review'?'history':'review',problem:{failed:'Failed',blocked:'Blocked',interrupted:'Interrupted'}[run.state]||null,state:run.review_state,created:run.finished||run.created,workflow:true,url:run.state==='ready'&&run.port?'http://127.0.0.1:'+run.port:''};});
    const coordinatorItems=(demo?[]:coordinatorTasks).filter(task=>task.result!==null).map(task=>{
      const active=agents.some(agent=>agent.id===task.controller&&agent.exit_code===null);
      const delivery=task.acknowledged?'Acknowledged':!active?'Coordinator offline':!task.connection?'Manual inbox check required':task.connection==='policy-blocked'?'Claude channels blocked by organization policy · open coordinator and request an inbox check':task.connection==='delivery-error'?(task.coordinator_harness==='grok'?'Reply delivery stopped · restart the coordinator or request a manual inbox check':'Event bridge error · inspect coordinator'):task.connection==='disconnected'?'Event bridge disconnected':task.connection==='delivery-paused'?'Reply delivery paused after interrupt · send a new message in the coordinator to resume':task.connection==='editing'?'Reply queued while you are typing':task.connection==='needs-input'?'Reply queued until you answer the coordinator':task.delivery==='sent'?'Notification sent · awaiting acknowledgement':['sending','uncertain'].includes(task.delivery)?'Delivery uncertain · inspect coordinator before retrying':'Notification queued';
      return {id:task.id,title:task.task.slice(0,100),detail:delivery+'\n\n'+task.result,source:'Coordinator · '+task.outcome,category:task.acknowledged?'history':'review',problem:task.acknowledged?null:{failed:'Failed',blocked:'Blocked'}[task.outcome]||(!active||!task.connection||['disconnected','delivery-error','policy-blocked','delivery-paused','needs-input'].includes(task.connection)||['sending','uncertain'].includes(task.delivery)?'Not delivered':null),state:task.acknowledged?'done':'review',terminal:active?task.controller:null,created:task.updated,coord:task.controller,connection:task.connection,harness:task.coordinator_harness,delivery:task.delivery};
    });
    // A pull request's checks failing or a new review on it, seen by the server's gh poll.
    const pullRequestItems=(demo?[]:pullRequestEvents).map(event=>({id:event.id,title:event.title,detail:event.detail,source:'Pull request · '+event.repo+' #'+event.number,
      category:event.state!=='review'?'history':'review',problem:event.state==='review'&&event.category==='attention'?(event.kind==='checks'?'Checks failing':'Changes requested'):null,state:event.state,terminal:event.terminal,created:event.created,url:event.url,pr:true}));
    return [...live,...reports,...workflowItems,...coordinatorItems,...pullRequestItems].map(item=>item.category==='review'&&item.problem?{...item,category:'attention'}:item).map(item=>item.category==='history'&&cleared.has(historyKey(item))?{...item,cleared:true}:item).sort((a,b)=>(sort==='newest'?0:(a.category==='attention'?0:1)-(b.category==='attention'?0:1))||(b.created||0)-(a.created||0));
  }
  function matches(item,key){if(item.cleared&&!(showCleared&&key==='history'))return false;return key==='open'?item.state==='review':key==='all'?true:item.category===key;}
  const PROBLEM=new Set(['failed','blocked','interrupted']);
  const replies=new Map(),drafts=new Map();
  const live=id=>agents.some(agent=>agent.id===id&&agent.exit_code===null);
  // An automation's report names itself in its first line; other kinds already carry a title of their own.
  const ownTitle=item=>!item.live&&!item.coord&&!item.workflow&&!item.pr;
  // A waiting session's question is its title when it fits on one line; what follows is the body.
  const question=item=>{const lines=(item.detail||'').trim().split('\n');return lines[0]&&lines[0].length<=90?{title:lines[0].replace(/^#+\s*/,''),body:lines.slice(1).join('\n').trim()}:null;};
  const titleOf=item=>item.live?question(item)?.title||item.title:ownTitle(item)&&window.deskReportTitle(item.detail).title||item.title;
  const bodyOf=item=>item.live?(question(item)?question(item).body:item.detail):ownTitle(item)&&window.deskReportTitle(item.detail).title?window.deskReportTitle(item.detail).body:item.detail;
  const stateOf=item=>item.category==='history'?(item.state==='done'?'Reviewed':'Dismissed'):item.live?'Waiting on you':item.problem||'Ready for review';
  const toneOf=item=>item.category==='history'?'done':item.live?'waiting':item.problem?'problem':'review';
  // Where a reply goes, said before it is sent: a waiting or open session gets it typed in (or queued until
  // its prompt is free), a coordinator gets it as a message, and a finished automation run gets a follow-up pass.
  function replyRoute(item){
    if(item.live)return {kind:'session',target:item.terminal,say:`Typed into ${item.source}’s prompt. If it is showing a choice menu, the reply waits until that is answered in the session.`,send:'Send answer'};
    if(item.terminal&&live(item.terminal))return {kind:'session',target:item.terminal,say:item.coord?'Sent to the coordinator as a message.':'Typed into its session, or queued until its prompt is free.',send:item.coord?'Send to coordinator':'Send reply'};
    if(!item.workflow&&!item.coord&&!item.pr&&item.role_id&&item.state==='review')return {kind:'follow-up',say:'Its session has ended. Sending starts a follow-up pass of this automation with the report and your reply.',send:'Start follow-up pass'};
    return null;
  }
  async function sendReply(item,route,reply){
    if(route.kind==='follow-up'){
      await terminalRequest('/api/special-agents/follow-up',{id:item.id,reply,desk:activeDesk().id});
      await window.refreshAutomations?.();return 'Follow-up pass started. Its report comes back here.';
    }
    const request='inbox-'+crypto.randomUUID().replace(/-/g,'');
    const prompt=item.live?reply:`Reply from your Inbox about “${titleOf(item)}”:\n\n${reply}`;
    const result=await terminalRequest('/api/coordinators/submit-feedback',{request_id:request,target_id:route.target,prompt,notes:[{id:request,note:reply}]});
    return result.queued?'Queued. It types when the agent’s prompt is free.':'Typed into its prompt.';
  }
  // Long logs and lists open folded; their full length is one click away.
  function foldLongBlocks(column){
    for(const pre of column.querySelectorAll('.coord-code-block pre')){
      const lines=pre.textContent.replace(/\n$/,'').split('\n').length;if(lines<=12)continue;
      pre.classList.add('inbox-folded');const more=text('button',`Show all ${lines} lines`,'inbox-show-all');more.type='button';
      more.onclick=()=>{const folded=pre.classList.toggle('inbox-folded');more.textContent=folded?`Show all ${lines} lines`:'Show less';};
      pre.closest('.coord-code-block').after(more);
    }
    for(const list of column.querySelectorAll('.inbox-body > ul, .inbox-body > ol')){
      const entries=[...list.children];if(entries.length<=6)continue;
      entries.slice(5).forEach(entry=>entry.hidden=true);const more=text('button',`Show ${entries.length-5} more`,'inbox-show-all');more.type='button';
      more.onclick=()=>{const hidden=entries[5].hidden;entries.slice(5).forEach(entry=>entry.hidden=!hidden);more.textContent=hidden?'Show less':`Show ${entries.length-5} more`;};
      list.after(more);
    }
  }
  // A bare address on a line of its own reads as its address; one inside a sentence becomes a small number,
  // with the addresses gathered at the end, so sentences stay sentences. Links the agent named keep their names.
  function footnoteLinks(column){
    const bare=link=>link.title===link.href;
    const address=link=>{const url=new URL(link.href);const node=document.createElement('span');node.append(text('b',url.hostname.replace(/^www\./,'')),document.createTextNode(url.pathname+url.search));return node;};
    for(const link of column.querySelectorAll('.inbox-body li > a[href^="http"], .inbox-body p > a[href^="http"]')){
      if(!bare(link))continue;
      const rest=link.parentElement.textContent.replace(link.textContent,'').trim();
      if(rest&&!/^[^.]{1,30}:$/.test(rest))continue;
      link.classList.add('inbox-address');link.replaceChildren(address(link));
    }
    const inline=[...column.querySelectorAll('.inbox-body a[href^="http"]:not(.inbox-address)')].filter(link=>bare(link)&&!link.closest('.inbox-finding summary'));
    if(!inline.length)return;
    const box=document.createElement('section');box.className='inbox-links';box.append(text('h4','Links in this report'));const list=document.createElement('ol');box.append(list);
    inline.forEach((link,index)=>{
      const entry=document.createElement('li'),target=document.createElement('a');target.href=link.href;target.target='_blank';target.rel='noopener noreferrer';target.title=link.href;target.append(address(link));entry.append(target);list.append(entry);
      const mark=text('a',String(index+1),'inbox-footnote');mark.href=link.href;mark.target='_blank';mark.rel='noopener noreferrer';mark.title=link.href;mark.setAttribute('aria-label',`Link ${index+1}: ${link.href}`);
      const before=link.previousSibling;if(before?.nodeType===Node.TEXT_NODE)before.textContent=before.textContent.replace(/:\s*$/,' ');
      link.replaceWith(mark);
    });
    column.append(box);
  }
  // The report's sections, beside it, following the scroll; a short report has none.
  function outline(detail,column,doc){
    const heads=[...column.querySelectorAll('.inbox-body > h2, .inbox-body > h3')];
    if(heads.length<2)return null;
    const nav=document.createElement('nav');nav.className='inbox-outline';nav.setAttribute('aria-label','In this report');nav.append(text('p','In this report','inbox-outline-heading'));
    const offset=heading=>heading.getBoundingClientRect().top-detail.getBoundingClientRect().top;
    // A report with sections and subsections shows the subsections indented under their section.
    const nested=heads.some(heading=>heading.tagName==='H2')&&heads.some(heading=>heading.tagName==='H3');
    const links=heads.map(heading=>{const link=text('a',heading.textContent.replace(/^\d+\s*/,''),nested&&heading.tagName==='H3'?'sub':'');link.href='#';link.onclick=event=>{event.preventDefault();detail.scrollTo({top:detail.scrollTop+offset(heading)-80,behavior:'smooth'});};nav.append(link);return link;});
    doc.append(nav);
    return ()=>{let on=0;heads.forEach((heading,index)=>{if(offset(heading)<=120)on=index;});if(detail.scrollTop+detail.clientHeight>=detail.scrollHeight-4)on=heads.length-1;links.forEach((link,index)=>link.classList.toggle('on',index===on));};
  }
  function replyBox(item,route,column){
    const box=document.createElement('section');box.className='inbox-reply';box.setAttribute('aria-label',(item.live?'Answer ':'Reply to ')+item.source);
    const label=text('label',(item.live?'Answer ':'Reply to ')+item.source);label.htmlFor='inbox-reply-text';
    box.append(label,text('p',route.say,'inbox-reply-route'+(item.live?' waiting':'')));
    const options=item.live?[...item.detail.matchAll(/^\s*[-*]\s+\*\*([^*\n]{1,24})\*\*/gm)].map(match=>match[1]):[];
    const area=document.createElement('textarea');area.id='inbox-reply-text';area.rows=3;area.dataset.inboxAction='reply-text';area.value=drafts.get(item.id)||'';
    area.placeholder=item.live?'Answer in your own words…':'Ask a follow-up, answer a question, or tell it what to do next…';
    area.oninput=()=>drafts.set(item.id,area.value);
    const send=action(route.send,async()=>{
      const reply=area.value.trim();if(!reply){area.focus();return;}
      const status=await sendReply(item,route,reply);
      drafts.delete(item.id);replies.set(item.id,[...(replies.get(item.id)||[]),{reply,status,at:Date.now()/1000}]);signature='';render();
    });
    send.classList.add('inbox-reply-send');send.dataset.inboxAction='reply-send';
    area.onkeydown=event=>{if(event.key==='Enter'&&(event.metaKey||event.ctrlKey)){event.preventDefault();send.click();}};
    if(options.length){const quick=document.createElement('div');quick.className='inbox-reply-quick';for(const option of options){const button=action(option,async()=>{area.value=option;send.click();});button.dataset.inboxAction='quick-'+option;quick.append(button);}box.append(quick);}
    const row=document.createElement('div');row.className='inbox-reply-row';row.append(text('span','⌘↵ to send','inbox-reply-hint'),send);
    box.append(area,row);
    for(const sent of replies.get(item.id)||[]){const said=document.createElement('div');said.className='inbox-reply-sent';said.append(text('p','You · '+deskSince(sent.at),'inbox-reply-who'),text('p',sent.reply,'inbox-reply-said'),text('p',sent.status,'inbox-reply-status'));box.append(said);}
    column.append(box);
    // A question the agent asked gets its own Reply, which quotes it into the box.
    for(const heading of column.querySelectorAll('.inbox-body > h2, .inbox-body > h3')){
      if(!/needs from you|open questions?|questions for you/i.test(heading.textContent))continue;
      let list=heading.nextElementSibling;while(list&&!/^(UL|OL|H2|H3)$/.test(list.tagName))list=list.nextElementSibling;
      if(!list||/^H/.test(list.tagName))continue;
      for(const entry of list.children){const asked=entry.textContent.trim();const quote=text('button','Reply','inbox-quote-reply');quote.type='button';quote.setAttribute('aria-label','Reply to: '+asked);
        quote.onclick=()=>{area.value=`> ${asked}\n\n`;drafts.set(item.id,area.value);box.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>{area.focus();area.setSelectionRange(area.value.length,area.value.length);},250);};entry.append(quote);}
    }
    return {box,area};
  }
  function render(){
    const all=items(),query=el('inbox-search').value.toLowerCase().trim();
    const open=all.filter(item=>item.state==='review').length;
    el('review-count').textContent=open;el('review-count').classList.toggle('hidden',!open);el('review-count').classList.toggle('has-reviews',open>0);
    el('open-inbox').setAttribute('aria-label',`Inbox, ${open} items need attention or review`);
    const next=JSON.stringify([sort,Math.floor(Date.now()/60000),all,filter,selected,query,showCleared,[...picked],[...replies],agents.map(agent=>[agent.id,agent.exit_code])]);if(next===signature)return;signature=next;
    const focused=document.activeElement;
    const focusKey=focused?.dataset.inboxItem||focused?.dataset.inboxFilter||focused?.dataset.inboxAction;
    const focusAttribute=focused?.dataset.inboxItem?'data-inbox-item':focused?.dataset.inboxFilter?'data-inbox-filter':focused?.dataset.inboxAction?'data-inbox-action':null;
    const caret=focused?.tagName==='TEXTAREA'?[focused.selectionStart,focused.selectionEnd]:null;
    const scroll=el('inbox-list').scrollTop;
    const waiting=all.filter(item=>matches(item,'open')).length,needYou=all.filter(item=>matches(item,'attention')).length,ready=all.filter(item=>matches(item,'review')).length;
    el('inbox-counts').innerHTML=!waiting?'<span>Nothing waiting on you</span>':`<span><b>${waiting}</b> open</span>`+(needYou?`<span class="problem"><b>${needYou}</b> ${needYou===1?'needs':'need'} you</span>`:'')+(ready?`<span><b>${ready}</b> ready for review</span>`:'');
    const filters=el('inbox-filters');filters.replaceChildren();
    for(const [key,label] of Object.entries(FILTERS)){
      const button=action(`${label} ${all.filter(item=>matches(item,key)).length}`,()=>{filter=key;selected=null;picked.clear();render();});
      button.dataset.inboxFilter=key;button.setAttribute('aria-pressed',filter===key);filters.append(button);
    }
    const visible=all.filter(item=>matches(item,filter)&&`${item.title} ${titleOf(item)} ${item.detail} ${item.source} ${(item.findings||[]).map(f=>f.title+' '+f.detail).join(' ')}`.toLowerCase().includes(query));
    pickable=dismissable(visible);
    for(const id of picked)if(!pickable.some(item=>item.id===id))picked.delete(id);
    updatePicking(query);
    updateClearHistory(all);
    if(!visible.some(item=>item.id===selected))selected=visible[0]?.id||null;
    const list=el('inbox-list');list.replaceChildren();list.classList.toggle('pickable',pickable.length>0);list.classList.toggle('picking',picked.size>0);
    if(!visible.length)list.append(text('div',query?'No matching items.':filter==='open'?'You’re caught up. New findings and requests will appear here.':'No items in this view.','special-empty'));
    for(const item of visible){
      const row=document.createElement('button');row.className='inbox-row';row.dataset.inboxItem=item.id;row.setAttribute('aria-pressed',item.id===selected);
      const top=document.createElement('span');top.className='inbox-row-top';
      top.append(text('span',item.category==='attention'?'Needs you':item.category==='history'?(item.state==='done'?'Reviewed':'Dismissed'):'Ready for review','inbox-category '+item.category));
      if(item.created){const when=text('time',deskSince(item.created),'inbox-when');when.dateTime=new Date(item.created*1000).toISOString();when.title=new Date(item.created*1000).toLocaleString();top.append(when);}
      row.append(top,text('strong',titleOf(item)),text('span',item.source,'special-meta'),
        text('span',bodyOf(item).replace(/^[#=─_>-]+\s*/gm,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/[*`|]/g,'').slice(0,160),'inbox-excerpt'));
      row.onclick=()=>{selected=item.id;render();};
      const entry=document.createElement('div');entry.className='inbox-item';
      if(pickable.includes(item)){
        const box=document.createElement('button');box.type='button';box.className='inbox-box inbox-pick';box.setAttribute('role','checkbox');box.setAttribute('aria-checked',String(picked.has(item.id)));
        box.setAttribute('aria-label','Select '+titleOf(item));box.dataset.inboxAction='pick-'+item.id;box.onclick=event=>togglePick(item.id,event.shiftKey);
        entry.classList.toggle('picked',picked.has(item.id));entry.append(box);
      }
      entry.append(row);list.append(entry);
    }
    list.scrollTop=scroll;
    const detail=el('inbox-detail');const detailScroll=detail.scrollTop;
    const previous=detail.dataset.item;detail.replaceChildren();detail.dataset.item=selected||'';detail.onscroll=null;
    const item=visible.find(item=>item.id===selected);
    if(!item){detail.append(text('div','Select an item to see its context and next steps.','special-empty'));return;}
    detail.append(text('p',item.live?'SESSION · RESPONSE REQUESTED':item.coord?'WORKER REPLY · '+item.source:item.pr?item.source.toUpperCase():(item.workflow?'WORKFLOW · ':'AUTOMATION · ')+item.source,'inbox-kicker'),text('h2',titleOf(item)));
    if(item.created)detail.append(text('p',new Date(item.created*1000).toLocaleString()+(item.problem&&item.category!=='history'?' · '+item.problem:''),'special-meta'));
    const popout=text('a','Open as document ↗','inbox-popout');popout.href='/inbox-document.html?kind='+(item.live?'session':item.coord?'worker':item.workflow?'workflow':item.pr?'pr':'automation')+'&item='+encodeURIComponent(item.live?item.terminal:item.id);popout.target='_blank';popout.rel='noopener noreferrer';detail.append(popout);
    // The report reads in a column; when it has sections, an outline of them sits on the right.
    const doc=document.createElement('div');doc.className='inbox-doc';const column=document.createElement('div');column.className='inbox-column';doc.append(column);detail.append(doc);
    const body=document.createElement('article');body.className='inbox-body';renderDocument(body,bodyOf(item));column.append(body);
    for(const finding of item.findings||[]){
      const section=document.createElement('details');section.className='inbox-finding';section.open=true;section.append(text('summary',finding.title));
      const content=document.createElement('article');content.className='inbox-body';renderDocument(content,finding.detail);section.append(content);
      if(/^https?:\/\//.test(finding.url||'')){const link=text('a','View source ↗');link.href=finding.url;link.target='_blank';link.rel='noopener noreferrer';section.append(link);}
      column.append(section);
    }
    if(item.url&&/^https?:\/\//.test(item.url)){
      const link=text('a',item.pr?'Open on GitHub ↗':'View source ↗','inbox-source-link');link.href=item.url;link.target='_blank';link.rel='noreferrer';column.append(link);
    }
    foldLongBlocks(column);footnoteLinks(column);
    const actions=document.createElement('div');actions.className='special-actions inbox-actions-row';
    const route=replyRoute(item);let reply=null;
    if(route){const button=action(item.live?'Answer':'Reply',()=>{reply?.box.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>reply?.area.focus(),250);});button.classList.add('inbox-reply-open');button.dataset.inboxAction='reply';actions.append(button);}
    if(item.terminal){const button=action(item.live?'Open session to respond':'Open session',()=>openSession(item.terminal));button.dataset.inboxAction='session';actions.append(button);}
    if(item.workflow)actions.append(action('Open output',()=>window.openWorkflowRun?.(item.id)));
    if(item.coord){
      if(item.state==='review'){
        actions.append(action('Mark handled',async()=>{await terminalRequest('/api/coordinator-events/ack',{id:item.id,controller:item.coord});await refreshCoordinatorEvents();}));
        if(item.terminal&&item.connection!=='policy-blocked'&&!(item.harness==='grok'&&item.connection==='delivery-error'))actions.append(action('Retry notification',async()=>{
          if(!confirm('This may send a duplicate notification. Check the coordinator first. Retry?'))return;
          await terminalRequest('/api/coordinator-events/retry',{id:item.id,controller:item.coord});await refreshCoordinatorEvents();
        }));
      }
    }else if(!item.live){
      for(const [label,state] of item.state==='review'?[['Mark reviewed','done'],['Dismiss','dismissed']]:[['Reopen','review']]){
        const button=action(label,async()=>{await terminalRequest(item.workflow?'/api/workflows/review':item.pr?'/api/pull-requests/review':'/api/special-agents/review',{id:item.id,state});if(item.workflow)await window.refreshWorkflows();else if(item.pr)await refreshPullRequests();else await window.refreshAutomations();});button.dataset.inboxAction=state;actions.append(button);
      }
    }
    column.append(actions);
    if(item.live)column.append(text('p','This request stays open until the agent’s prompt clears. Opening the session does not approve it.','muted'));
    if(route)reply=replyBox(item,route,column);
    const spy=outline(detail,column,doc);
    detail.onscroll=()=>spy?.();
    if(previous===selected)detail.scrollTop=detailScroll;else detail.scrollTop=0;
    spy?.();
    if(focusAttribute){const replacement=[...document.querySelectorAll(`[${focusAttribute}]`)].find(node=>node.getAttribute(focusAttribute)===focusKey);replacement?.focus({preventScroll:true});if(caret&&replacement?.tagName==='TEXTAREA')replacement.setSelectionRange(...caret);}
  }
  const dismissDialog=document.createElement('dialog');dismissDialog.className='schedule-delete-dialog inbox-dismiss-dialog';dismissDialog.setAttribute('aria-labelledby','inbox-dismiss-title');
  dismissDialog.innerHTML='<h2 id="inbox-dismiss-title">Dismiss these items?</h2><p class="inbox-dismiss-scope"></p><p class="muted">They move to History with their reports intact, and you can reopen any of them. Sessions waiting on your answer are never dismissed here.</p><p class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button inbox-dismiss-cancel">Keep them</button><button type="button" class="button inbox-dismiss-confirm">Dismiss all</button></div>';
  document.body.append(dismissDialog);
  let dismissing=false,pending=[];
  const dismissable=list=>list.filter(item=>!item.live&&item.state==='review');
  // Shift-click picks every item between the last one picked and this one.
  function togglePick(id,range){
    const ids=pickable.map(item=>item.id);
    if(range&&ids.includes(anchor)){const on=!picked.has(id),[from,to]=[ids.indexOf(anchor),ids.indexOf(id)].sort((a,b)=>a-b);ids.slice(from,to+1).forEach(each=>on?picked.add(each):picked.delete(each));}
    else if(picked.has(id))picked.delete(id);else picked.add(id);
    anchor=id;render();
  }
  function pick(list){picked=new Set(list.map(item=>item.id));closeSelectMenu();render();}
  function closeSelectMenu(){el('inbox-select-options').hidden=true;el('inbox-select-menu').setAttribute('aria-expanded','false');}
  function updatePicking(query){
    const count=picked.size,total=pickable.length,box=el('inbox-select-all');
    el('inbox-select').hidden=!total;if(!total)closeSelectMenu();
    box.setAttribute('aria-checked',!count?'false':count===total?'true':'mixed');
    box.setAttribute('aria-label',count?'Clear selection':`Select all ${total}`);
    el('inbox-toolbar').classList.toggle('picking',count>0);
    el('inbox-search').closest('label').hidden=count>0;el('inbox-picked').hidden=!count;
    const label=el('inbox-picked-count');
    if(count>1&&count===total){label.replaceChildren(document.createTextNode(`All ${total} `),text('span',query?'matching':'in '+FILTERS[filter]));}
    else label.textContent=`${count} selected`;
    const dismiss=el('inbox-picked-dismiss');dismiss.dataset.tip=`Dismiss ${count}`;dismiss.setAttribute('aria-label',dismiss.dataset.tip);
    const reviewed=el('inbox-picked-reviewed');reviewed.dataset.tip=`Mark ${count} reviewed`;reviewed.setAttribute('aria-label',reviewed.dataset.tip);
    const options=el('inbox-select-options');options.replaceChildren();
    for(const [name,list] of [['All',pickable],['Needs you',pickable.filter(item=>item.category==='attention')],['Ready for review',pickable.filter(item=>item.category==='review')],['None',[]]]){
      if(name==='None')options.append(document.createElement('hr'));
      const option=document.createElement('button');option.type='button';option.setAttribute('role','menuitem');option.append(text('b',name),text('span',name==='None'?'':String(list.length)));
      option.disabled=name!=='None'&&!list.length;option.onclick=()=>pick(list);options.append(option);
    }
  }
  const pickedItems=()=>pickable.filter(item=>picked.has(item.id));
  el('inbox-select-all').onclick=()=>pick(picked.size?[]:pickable);
  el('inbox-select-menu').onclick=()=>{const options=el('inbox-select-options'),open=options.hidden;options.hidden=!open;el('inbox-select-menu').setAttribute('aria-expanded',String(open));if(open)options.querySelector('button:not(:disabled)')?.focus();};
  el('inbox-select-options').addEventListener('keydown',event=>{
    const choices=[...el('inbox-select-options').querySelectorAll('button:not(:disabled)')],at=choices.indexOf(document.activeElement);
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();choices[(at+(event.key==='ArrowDown'?1:choices.length-1))%choices.length]?.focus();}
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeSelectMenu();el('inbox-select-menu').focus();}
  });
  document.addEventListener('click',event=>{if(!el('inbox-select').contains(event.target))closeSelectMenu();});
  el('inbox-picked-clear').onclick=()=>pick([]);
  el('inbox-picked-dismiss').onclick=()=>openBulkDismiss(pickedItems());
  el('inbox-picked-reviewed').onclick=async()=>{
    const button=el('inbox-picked-reviewed'),items=pickedItems();if(!items.length||button.disabled)return;button.disabled=true;
    const {done,failure}=await review(items,'done');button.disabled=false;
    toast(failure?`Marked ${done} of ${items.length} reviewed. ${failure.message}`:`Marked ${done} item${done===1?'':'s'} reviewed.`);
    if(!failure)picked.clear();render();
  };
  // x picks the item you are on, Esc lets go of everything picked.
  document.addEventListener('keydown',event=>{
    if(el('inbox-page').classList.contains('hidden')||document.querySelector('dialog[open]')||event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey)return;
    if(event.target.closest?.('input,textarea,select,[contenteditable]'))return;
    if(event.key==='Escape'&&picked.size){event.preventDefault();pick([]);}
    if(event.key==='x'){const id=event.target.closest?.('.inbox-item')?.querySelector('.inbox-row')?.dataset.inboxItem||selected;if(pickable.some(item=>item.id===id)){event.preventDefault();togglePick(id,false);}}
  });
  function openBulkDismiss(items){
    if(dismissing||!items.length)return;pending=items;
    const query=el('inbox-search').value.trim();
    dismissDialog.querySelector('.inbox-dismiss-scope').textContent=`${items.length} selected item${items.length===1?'':'s'} in ${FILTERS[filter]}${query?' matching “'+query+'”':''}.`;
    dismissDialog.querySelector('.inbox-dismiss-confirm').textContent=`Dismiss ${items.length}`;
    dismissDialog.querySelector('[role=alert]').textContent='';
    dismissDialog.showModal();dismissDialog.querySelector('.inbox-dismiss-cancel').focus();
  }
  dismissDialog.querySelector('.inbox-dismiss-cancel').onclick=()=>dismissDialog.close();
  dismissDialog.addEventListener('cancel',event=>{if(dismissing)event.preventDefault();});
  // A coordinator reply has no reviewed or dismissed, only handled.
  function reviewItem(item,state){
    if(item.coord)return terminalRequest('/api/coordinator-events/ack',{id:item.id,controller:item.coord});
    return terminalRequest(item.workflow?'/api/workflows/review':item.pr?'/api/pull-requests/review':'/api/special-agents/review',{id:item.id,state});
  }
  async function review(items,state){
    let done=0,failure=null;
    for(const item of items){try{await reviewItem(item,state);done++;}catch(error){failure=error;break;}}
    // Refresh every source: one view can mix automation, workflow and coordinator items.
    try{await window.refreshAutomations?.();}catch(error){failure=failure||error;}
    try{await window.refreshWorkflows?.();}catch(error){failure=failure||error;}
    await refreshCoordinatorEvents();await refreshPullRequests();
    return {done,failure};
  }
  dismissDialog.querySelector('.inbox-dismiss-confirm').onclick=async()=>{
    if(dismissing)return;dismissing=true;
    const buttons=[...dismissDialog.querySelectorAll('button')];buttons.forEach(button=>button.disabled=true);
    const {done,failure}=await review(pending,'dismissed');
    dismissing=false;buttons.forEach(button=>button.disabled=false);
    if(!failure)picked.clear();
    if(failure)dismissDialog.querySelector('[role=alert]').textContent=`Dismissed ${done} of ${pending.length}. ${failure.message}`;
    else{dismissDialog.close();toast(`Dismissed ${done} item${done===1?'':'s'}.`);}
    render();
  };
  async function refreshCoordinatorEvents(){
    try{const data=await terminalRequest('/api/coordinator-events');coordinatorTasks=Array.isArray(data.tasks)?data.tasks:[];window.updateWorkerCompletions?.(coordinatorTasks);render();}
    catch(error){if(error.message!=='Not found')console.warn('Coordinator inbox unavailable:',error.message);}
  }
  async function refreshPullRequests(){
    try{const data=await terminalRequest('/api/pull-requests');pullRequestEvents=Array.isArray(data.events)?data.events:[];render();}
    catch(error){if(error.message!=='Not found')console.warn('Pull request inbox unavailable:',error.message);}
  }
  window.refreshCoordinatorEvents=refreshCoordinatorEvents;
  setInterval(()=>{if(!demo){refreshCoordinatorEvents();refreshPullRequests();}},5000);
  refreshCoordinatorEvents();refreshPullRequests();
  const clearDialog=document.createElement('dialog');clearDialog.className='schedule-delete-dialog inbox-dismiss-dialog';clearDialog.setAttribute('aria-labelledby','inbox-clear-title');
  clearDialog.innerHTML='<h2 id="inbox-clear-title">Clear History?</h2><p class="inbox-clear-scope"></p><p class="muted">Nothing is deleted. Run output stays in Automations, coordinator results stay with their coordinator, and History can show cleared items again.</p><p class="error-banner" role="alert"></p><div class="dialog-actions"><button type="button" class="button inbox-clear-cancel">Cancel</button><button type="button" class="button danger inbox-clear-confirm">Clear history</button></div>';
  document.body.append(clearDialog);
  let clearing=[];
  // Clear history is offered on every filter, not only History.
  function updateClearHistory(all){
    const history=all.filter(item=>item.category==='history'),hidden=history.filter(item=>item.cleared).length,shown=history.length-hidden;
    const clear=el('inbox-clear-history'),toggle=el('inbox-show-cleared');
    clear.hidden=!shown||(filter==='history'&&showCleared);clear.textContent='Clear history';
    clear.onclick=()=>{clearing=history.filter(item=>!item.cleared);clearDialog.querySelector('.inbox-clear-scope').textContent=`${clearing.length} item${clearing.length===1?'':'s'} leave the Inbox.`;clearDialog.querySelector('[role=alert]').textContent='';clearDialog.showModal();clearDialog.querySelector('.inbox-clear-cancel').focus();};
    toggle.hidden=filter!=='history'||!hidden;toggle.textContent=showCleared?'Hide cleared':`Show ${hidden} cleared`;
    toggle.setAttribute('aria-pressed',String(showCleared));
    toggle.onclick=()=>{showCleared=!showCleared;render();};
  }
  clearDialog.querySelector('.inbox-clear-cancel').onclick=()=>clearDialog.close();
  clearDialog.querySelector('.inbox-clear-confirm').onclick=async()=>{
    const button=clearDialog.querySelector('.inbox-clear-confirm');button.disabled=true;
    try{const result=await terminalRequest('/api/inbox/clear-history',{keys:clearing.map(historyKey)});cleared=new Set(result.keys);showCleared=false;clearDialog.close();toast(`Cleared ${clearing.length} item${clearing.length===1?'':'s'} from History.`);render();}
    catch(error){clearDialog.querySelector('[role=alert]').textContent=error.message==='Not found'?'Restart Agent Desk to clear History.':error.message;}
    finally{button.disabled=false;}
  };
  fetch('/api/inbox/cleared').then(response=>response.ok?response.json():{keys:[]}).then(data=>{cleared=new Set(data.keys||[]);render();}).catch(()=>{});
  window.updateWorkflowInbox=data=>{workflowData=data;render();};
  window.renderWorkInbox=render;
  window.showInboxItem=id=>{filter='all';selected=id;signature='';switchPage('inbox');render();el('inbox-list')?.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});};
  window.updateAutomationInbox=data=>{saved=data;render();};
  window.setInboxStatus=message=>{el('inbox-status').textContent=message;};
  el('open-inbox').onclick=()=>{switchPage('inbox');render();window.refreshAutomations?.();refreshCoordinatorEvents();refreshPullRequests();};
  el('refresh-inbox').onclick=async()=>{await refresh();await monitorTerminals();await window.refreshAutomations?.();render();};
  el('inbox-search').oninput=render;
  el('inbox-sort').value=sort;el('inbox-sort').onchange=()=>{sort=el('inbox-sort').value;localStorage.setItem('agent-desk.inbox-sort',sort);el('inbox-list').scrollTop=0;render();};
  render();
})();
