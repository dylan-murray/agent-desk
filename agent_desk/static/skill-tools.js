// Tools are skills with a UI. Skills launches one beside a new agent session, so there is always an
// agent to send notes to.
let toolLaunchers=[];
const toolAgents=()=>launchAccounts.filter(account=>['claude','codex'].includes(account.harness)).map(account=>account.id);
function preferredToolAgent(){try{const key=localStorage.getItem('agent-desk-tool-agent');return toolAgents().includes(key)?key:'claude';}catch{return 'claude';}}
function fillToolAgents(select){select.innerHTML=toolAgents().map(key=>`<option value="${escapeHTML(key)}">${escapeHTML(launchChoices[key].label)}</option>`).join('');select.value=preferredToolAgent();}
async function loadToolLaunchers(){try{toolLaunchers=(await terminalRequest('/api/tool-launchers')).launchers||[];}catch{toolLaunchers=[];}}
const launcherFor=skill=>skill?toolLaunchers.find(launcher=>launcher.id===skill.id):null;

function renderSkillTool(skill){
  const launcher=launcherFor(skill),panel=$('#skill-tool-panel');
  panel.hidden=!launcher;if(!launcher)return;
  const folder=launcher.target==='directory',standalone=launcher.target==='none',input=$('#skill-tool-target');
  $('#skill-tool-target-field').hidden=standalone;
  $('#skill-tool-title').textContent=launcher.title;
  $('#skill-tool-description').textContent=launcher.description||'';
  $('#skill-tool-target-label').textContent=folder?'Folder or repository':'File';
  input.placeholder=folder?'/absolute/path/to/repository':'/absolute/path/to/file';
  if(input.dataset.skill!==skill.id){input.dataset.skill=skill.id;input.value=folder?current().find(a=>a.id===selectedId)?.cwd||'':'';}
  if(!$('#skill-tool-agent').options.length)fillToolAgents($('#skill-tool-agent'));
  $('#skill-tool-error').textContent='';
}

async function launchAgentSession({cwd,profile,name,prompt}){
  const choice=launchChoices[profile];
  const session=await terminalRequest('/api/terminals/launch',{cwd,launch_profile:profile,name,argv:buildTerminalCommand(choice.command,choice.mode,[prompt]),desk:activeDesk().id});
  rememberLaunchChoice(profile,{command:choice.command,mode:choice.mode},session.id);
  freshTerminalIds.add(session.id);demo=false;paneMode=paneStoreKey();
  agents.unshift({...session,project:session.cwd.split('/').pop()||session.cwd});
  return session;
}
function showSessionPane(id){
  if(openPaneIds.length>=PANE_LIMIT)openPaneIds=openPaneIds.filter(value=>value!==selectedId).slice(0,PANE_LIMIT-1);
  openPaneIds.push(id);selectedId=id;savePanes();switchPage('agents');render();paneViews.get(id)?.node.scrollIntoView({block:'nearest'});
}
function rememberToolAgent(profile){try{localStorage.setItem('agent-desk-tool-agent',profile);}catch{}}

const toolSessionPrompt=(skill,launcher,ui)=>`Agent Desk opened the ${launcher.title} tool from the ${skill.name} skill${ui.context?' on '+ui.context:''}. It is already running at ${ui.url} and shown beside you in this pane, so do not start another copy. Read the skill's instructions at ${skill.path} and follow its feedback workflow for that running UI: wait for my notes from the tool and act on them.`;

// The tool starts first so a bad path fails before an agent is started, then the agent, then the
// tool is handed to the agent's pane.
$('#skill-tool-launch').onclick=async()=>{
  const skill=selectedSkill,launcher=launcherFor(skill),input=$('#skill-tool-target'),button=$('#skill-tool-launch');
  if(!launcher)return;
  const target=input.value.trim(),profile=$('#skill-tool-agent').value;
  if(!target&&launcher.target!=='none'){input.focus();return;}
  button.disabled=true;$('#skill-tool-error').textContent='';
  try{
    rememberToolAgent(profile);
    const ui=await terminalRequest('/api/tools/launch',{skill:launcher.id,...(launcher.target==='none'?{}:{target})});
    // Its owner is named below; until then the registry poll must not open it on its own.
    knownToolIds.add(ui.id);
    const cwd=launcher.target==='none'?current().find(a=>a.id===selectedId)?.cwd||terminalDefaultCwd:launcher.target==='directory'?ui.context:ui.context.replace(/\/[^/]+$/,'')||'/';
    const session=await launchAgentSession({cwd,profile,name:ui.title,prompt:toolSessionPrompt(skill,launcher,ui)});
    const owned=await terminalRequest('/api/tools/launch',{id:ui.id,skill:launcher.id,...(ui.context?{target:ui.context}:{}),agent_id:session.id});
    paneDocks.set(session.id,{side:'right',size:.5,tool:owned.id,open:true});savePaneDocks();
    await refreshSkillUIs();showSessionPane(session.id);
  }catch(error){$('#skill-tool-error').textContent=error.message;}
  finally{button.disabled=false;}
};
