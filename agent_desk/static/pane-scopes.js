// Group view. With it on, the workspace shows one sidebar folder's panes at a time: the folder of
// the selected session, with sessions in no folder and web pages together as one more. Each of
// these keeps its own layout, pane sizes and scroll position, so scrolling and resizing only ever
// touch that group. The other groups' panes stay open and connected, just out of sight, and the
// tabs in the toolbar switch between them. Off, every open pane shares the one grid, as before.
const UNGROUPED_SCOPE='ungrouped';
let groupView=false,paneScope=null;
// Where each group was scrolled to and which of its panes was selected, for coming back to it.
const paneScopeScroll=new Map(),paneScopeSelected=new Map();
try{groupView=localStorage.getItem('agent-desk-group-view')==='on';}catch{groupView=false;}
function scopeOfPane(id,all=current(),groups=sessionGroups()){
  if(webPages.has(id))return UNGROUPED_SCOPE;
  const agent=all.find(a=>a.id===id);
  return (agent&&sidebarGroupOf(agent,all,groups)?.id)||UNGROUPED_SCOPE;
}
// The panes the grid lays out: all of them, or with group view on just the current group's.
function shownPaneIds(){
  if(!paneScope)return openPaneIds;
  const all=current(),groups=sessionGroups();
  return openPaneIds.filter(id=>scopeOfPane(id,all,groups)===paneScope);
}
// The group shown is always the selected pane's, so selecting a session in another group, from
// the sidebar, a tab or a banner, takes the workspace there. Leaving a group remembers its scroll
// position and selection; arriving loads its own layout and sizes.
function syncPaneScope(){
  const next=groupView&&selectedId&&openPaneIds.includes(selectedId)?scopeOfPane(selectedId):null;
  const workspace=$('#terminal');
  if(next!==paneScope){
    if(workspace)paneScopeScroll.set(paneRectsKey(),workspace.scrollTop);
    paneScope=next;loadPaneRects();loadPaneLayout();
    paneScopeSwitched=true;
  }
  if(paneScope&&selectedId)paneScopeSelected.set(paneRectsKey(),selectedId);
}
// Set when the group changed, so the scroll position is restored once the new group is laid out.
let paneScopeSwitched=false;
function restorePaneScopeScroll(){
  if(!paneScopeSwitched)return;paneScopeSwitched=false;
  const workspace=$('#terminal');if(workspace)workspace.scrollTop=paneScopeScroll.get(paneRectsKey())||0;
}
function setGroupView(on){
  groupView=!!on;
  try{localStorage.setItem('agent-desk-group-view',groupView?'on':'off');}catch{}
  render();
  paneViews.get(selectedId)?.node.scrollIntoView({block:'nearest'});
}
function showPaneScope(scope){
  if(scope===paneScope)return;
  const all=current(),groups=sessionGroups(),members=openPaneIds.filter(id=>scopeOfPane(id,all,groups)===scope);
  if(!members.length)return;
  const key=paneRectsKey(scope),last=paneScopeSelected.get(key);
  selectedId=members.includes(last)?last:members[0];
  focusCoordinatorFor(selectedId);render();
  paneViews.get(selectedId)?.term?.focus();
}
// One tab per group with an open pane, in sidebar order, each with its open-pane count and the
// sidebar's needs-you badge when one of those sessions is waiting on you.
let paneScopesState='';
function renderPaneScopes(){
  const toggle=$('#group-view-toggle'),bar=$('#pane-scopes');if(!toggle||!bar)return;
  toggle.setAttribute('aria-pressed',String(groupView));
  toggle.title=groupView?'Group view is on: the workspace shows one sidebar group at a time. Click to show every pane.':'Show one sidebar group at a time, each with its own layout, sizes and scroll';
  document.querySelector('.workspace-toolbar')?.classList.toggle('group-view',groupView);
  if(!groupView){if(paneScopesState){bar.hidden=true;bar.innerHTML='';paneScopesState='';}return;}
  const all=current(),groups=sessionGroups(),counts=new Map(),waiting=new Set();
  for(const id of openPaneIds){
    const scope=scopeOfPane(id,all,groups);counts.set(scope,(counts.get(scope)||0)+1);
    if(all.find(a=>a.id===id)?.status==='needs_input')waiting.add(scope);
  }
  const order=[];
  for(const agent of orderedSessions(all)){const scope=scopeOfPane(agent.id,all,groups);if(counts.has(scope)&&!order.includes(scope))order.push(scope);}
  for(const scope of counts.keys())if(!order.includes(scope))order.push(scope);
  const name=scope=>scope===UNGROUPED_SCOPE?'Ungrouped':groups.find(g=>g.id===scope)?.name||'Group';
  const html=order.map(scope=>{const on=scope===paneScope,count=counts.get(scope);
    return `<button type="button" role="tab" class="pane-scope" data-pane-scope="${escapeHTML(scope)}" aria-selected="${on}" tabindex="${on?0:-1}" title="${escapeHTML(name(scope))} · ${count} open pane${count===1?'':'s'}"><span class="pane-scope-name">${escapeHTML(name(scope))}</span><span class="pane-scope-count">${count}</span>${waiting.has(scope)?`<span class="pane-scope-attention" role="img" aria-label="needs you">${attentionGlyph}</span>`:''}</button>`;}).join('');
  bar.hidden=!html;
  markPaneScopesOverflow();
  // Rebuilt only when something changed: the workspace re-renders every few seconds, and
  // rebuilding would take keyboard focus away from a tab.
  if(html===paneScopesState)return;
  const focused=document.activeElement?.closest?.('[data-pane-scope]')?.dataset.paneScope;
  bar.innerHTML=html;paneScopesState=html;
  markPaneScopesOverflow();
  // Bring the current tab into view sideways only; scrollIntoView could scroll the page too.
  const on=bar.querySelector('[aria-selected=true]');
  if(on){if(on.offsetLeft<bar.scrollLeft)bar.scrollLeft=on.offsetLeft;else if(on.offsetLeft+on.offsetWidth>bar.scrollLeft+bar.clientWidth)bar.scrollLeft=on.offsetLeft+on.offsetWidth-bar.clientWidth;}
  if(focused)bar.querySelector(`[data-pane-scope="${CSS.escape(focused)}"]`)?.focus();
}
// Tabs that run past the toolbar scroll sideways and fade out at the edge, so a cut-off tab reads as more.
function markPaneScopesOverflow(){const bar=$('#pane-scopes');bar?.classList.toggle('overflowing',bar.scrollWidth>bar.clientWidth+1&&bar.scrollLeft+bar.clientWidth<bar.scrollWidth-1);}
document.addEventListener('DOMContentLoaded',()=>{
  const toggle=$('#group-view-toggle'),bar=$('#pane-scopes');if(!toggle||!bar)return;
  new ResizeObserver(markPaneScopesOverflow).observe(bar);bar.addEventListener('scroll',markPaneScopesOverflow,{passive:true});
  toggle.onclick=()=>setGroupView(!groupView);
  bar.onclick=event=>{const tab=event.target.closest('[data-pane-scope]');if(tab)showPaneScope(tab.dataset.paneScope);};
  // Arrow keys move between tabs and switch to the group, as a tab list does.
  bar.addEventListener('keydown',event=>{
    const tabs=[...bar.querySelectorAll('[data-pane-scope]')],index=tabs.indexOf(event.target.closest('[data-pane-scope]'));
    const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[event.key];
    const to=step?tabs[(index+step+tabs.length)%tabs.length]:event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1):null;
    if(index<0||!to)return;
    event.preventDefault();showPaneScope(to.dataset.paneScope);bar.querySelector(`[data-pane-scope="${CSS.escape(to.dataset.paneScope)}"]`)?.focus();
  });
  renderPaneScopes();
});
