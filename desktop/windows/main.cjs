'use strict';
const {app, BrowserWindow, protocol, dialog, Menu} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {startOwner} = require('./owner.cjs');
const {connectWorkspace} = require('./transport.cjs');
const installProtocol = require('./protocol.cjs');

app.setPath('userData', process.env.AGENT_DESK_PROFILE_DIR || path.join(app.getPath('appData'), 'Agent Desk Windows Preview'));
protocol.registerSchemesAsPrivileged([
  {scheme: 'agent-desk', privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true}}
]);
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const home = app.getPath('home');
  const sessions = new Map();
  let owner, closing = false, prompting = false;
  const window = new BrowserWindow({width: 1280, height: 800, minWidth: 480, minHeight: 400,
    webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false}});
  app.on('second-instance', () => {window.restore();window.focus();});
  function attachOwner() {
    const current = owner = startOwner(path.join(process.resourcesPath, 'node.exe'));
    current.closed.then(async () => {
      if (closing || current !== owner) return;
      owner = null;
      const folders = [...sessions.values()].map(session => session.agent.cwd);
      sessions.clear();
      const {response} = await dialog.showMessageBox(window, {type: 'warning', title: 'Terminal process stopped',
        message: 'Shell state was lost. Open fresh shells in the same folders?',
        detail: 'Commands will not be replayed.', buttons: ['Quit', 'Open fresh shells'], cancelId: 0});
      if (closing) return;
      if (!response) return window.close();
      attachOwner();
      for (const folder of folders) {
        try { await launch(folder); } catch { dialog.showErrorBox('Cannot reopen folder', folder); }
      }
      window.reload();
    });
  }
  async function launch(cwd = home) {
    if (!owner || closing || !path.isAbsolute(cwd) || !fs.statSync(cwd).isDirectory()) throw Error('Invalid workspace');
    const current = owner;
    const pwsh = path.join(process.env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe');
    const executable = fs.existsSync(pwsh) ? pwsh : path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const session = await current.launch({cwd, executable, args: ['-NoLogo', '-NoProfile'], env: process.env});
    if (current !== owner || closing) throw Error('Workspace disconnected');
    const id = 'terminal-' + session.id;
    session.agent = {id, terminal_id: id, name: 'PowerShell', project: path.basename(cwd), cwd,
      harness: 'shell', launch_profile: 'shell', source: 'terminal', status: 'idle', task: 'Interactive terminal',
      exit_code: null, events: [], updated: Date.now()/1000};
    sessions.set(id, session);
    return session;
  }
  attachOwner();
  const workspace = await connectWorkspace(sessions, launch);
  installProtocol(window, workspace.backend, path.join(process.resourcesPath, 'static'), {
    '/api/terminal-auth': {token: 'desktop-user', cwd: home},
    '/api/feedback': {notes: [], deleted: []}, '/api/skill-uis': {uis: []}, '/api/tool-launchers': {launchers: []},
    '/api/skills': {skills: []}, '/api/special-agents': {roles: [], runs: [], inbox: []}
  });
  window.on('close', async event => {
    event.preventDefault();
    if (closing || prompting) return;
    prompting = true;
    if (sessions.size) {
      const {response} = await dialog.showMessageBox(window, {message: 'Stop all terminals and quit?',
        buttons: ['Cancel', 'Stop Work and Quit'], defaultId: 0, cancelId: 0});
      if (!response) {prompting = false;return;}
    }
    closing = true;
    workspace.close();
    await owner?.close();
    window.destroy();
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Terminal preview', submenu:[
    {label: 'New PowerShell in folder…', accelerator: 'Ctrl+Shift+N', click: async () => {
      const result = await dialog.showOpenDialog(window, {properties: ['openDirectory']});
      if (!result.canceled) {
        try {await launch(result.filePaths[0]);} catch (error) {dialog.showErrorBox('Cannot launch shell', error.message);}
      }
    }}, {role:'reload'}, {role:'close'}
  ]}, {role: 'editMenu'}]));
  await launch();
  await window.loadURL('agent-desk://app/?poll=1');
}).catch(error => {
  dialog.showErrorBox('Windows preview failed to start', error.message);
  app.exit(1);
});
