const {app, BrowserWindow, protocol, net} = require('electron');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {assetPath, CSP} = require('../../desktop/src/security.cjs');
const {applicationRoute, applicationAuthority, forward} = require('../../desktop/src/http.cjs');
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
  const authority = applicationAuthority(new Set([window.webContents.id]));
  const session = window.webContents.session;
  session.webRequest.onBeforeSendHeaders({urls: ['<all_urls>']}, (details, callback) => {
    const headers = authority.authorize(details, details.requestHeaders);
    callback(headers ? {requestHeaders: headers} : {cancel: true});
  });
  session.protocol.handle('agent-desk', async request => {
    const url = new URL(request.url);
    if (applicationRoute(url)) {
      if (!authority.accepts(request)) return new Response('Forbidden', {status: 403});
      if (url.pathname.startsWith('/api/terminals/')) return forward(request, backend);
      if (url.pathname === '/config.js') return new Response('window.AGENT_DESK_CONFIG={development:false};',
        {headers: {'content-type': 'application/javascript'}});
      return Response.json(fixtures[url.pathname] || {});
    }
    try {
      const file = assetPath(assets, request.url);
      const response = await net.fetch(pathToFileURL(file).href);
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', CSP);
      return new Response(response.body, {headers});
    } catch {return new Response('Missing asset', {status: 404});}
  });
  window.loadURL('about:blank');
});
