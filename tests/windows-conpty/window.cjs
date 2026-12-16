const {app, BrowserWindow, protocol} = require('electron');
const path = require('node:path');
const backend = JSON.parse(process.env.FIXTURE_CONNECTION);
delete process.env.FIXTURE_CONNECTION;
const assets = path.resolve(__dirname, '../../agent_desk/static');
const id = process.env.FIXTURE_SESSION;
const agent = {id, terminal_id: id, name: 'PowerShell', project: 'Windows terminal prototype',
  cwd: 'C:/Fixture/Desk café', harness: 'shell', launch_profile: 'shell', source: 'terminal',
  status: 'idle', task: 'Interactive terminal', exit_code: null, events: [], updated: Date.now()/1000};
const fixtures = {'/api/agents': {agents: [agent]}, '/api/terminal-auth': {token: 'desktop-user', cwd: agent.cwd},
  '/api/feedback': {notes: [], deleted: []}, '/api/skill-uis': {uis: []}, '/api/tool-launchers': {launchers: []},
  '/api/skills': {skills: []}, '/api/special-agents': {roles: [], runs: [], inbox: []}};
app.setPath('userData', process.env.AGENT_DESK_PROFILE_DIR);
protocol.registerSchemesAsPrivileged([
  {scheme: 'agent-desk', privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true}}
]);
app.whenReady().then(() => {
  const window = new BrowserWindow({width: 1280, height: 800, useContentSize: true,
    webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false}});
  require('../../desktop/windows/protocol.cjs')(window, backend, assets, fixtures);
  window.loadURL('about:blank');
});
