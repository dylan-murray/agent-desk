'use strict';
const {net} = require('electron');
const {pathToFileURL} = require('node:url');
const {assetPath, CSP} = require('../src/security.cjs');
const {applicationRoute, applicationAuthority, forward} = require('../src/http.cjs');

module.exports = function installProtocol(window, backend, assets, fixtures) {
  window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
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
      if (url.pathname.startsWith('/api/terminals/') || (url.pathname === '/api/agents' && !fixtures[url.pathname])) return forward(request, backend);
      if (url.pathname === '/config.js') return new Response('window.AGENT_DESK_CONFIG={development:false};',
        {headers: {'content-type': 'application/javascript'}});
      if (request.method === 'GET' && Object.hasOwn(fixtures, url.pathname)) return Response.json(fixtures[url.pathname]);
      return Response.json({error: 'Unavailable in Windows preview'}, {status: 404});
    }
    try {
      const file = assetPath(assets, request.url);
      const response = await net.fetch(pathToFileURL(file).href);
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', CSP);
      return new Response(response.body, {headers});
    } catch {return new Response('Missing asset', {status: 404});}
  });
};
