'use strict';
const http = require('node:http');
const {randomBytes, timingSafeEqual} = require('node:crypto');
const {once} = require('node:events');
const {ORIGIN} = require('../src/security.cjs');

// Expose only sessions explicitly granted to this workspace. No TCP listener.
async function connectWorkspace(sessions) {
  if (process.platform !== "win32") throw Error("Windows named pipe required");
  const socket = '\\\\.\\pipe\\agent-desk-' + randomBytes(24).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const server = http.createServer({requestTimeout: 10000}, async (req, res) => {
    const send = (status, json) => {
      res.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
      res.end(JSON.stringify(json));
    };
    const token = Buffer.from(req.headers['x-agent-desk-terminal'] || '');
    if (req.headers.origin !== ORIGIN || token.length !== secret.length ||
        !timingSafeEqual(token, Buffer.from(secret))) return send(403, {error: 'Forbidden'});
    try {
      const url = new URL(req.url, ORIGIN);
      if (req.method === 'GET' && url.pathname === '/api/terminals/output') {
        const session = sessions.get(url.searchParams.get('id'));
        if (!session) return send(404, {error: 'Unknown session'});
        return send(200, await session.output(Number(url.searchParams.get('cursor'))));
      }
      if (req.method !== 'POST' || !['/api/terminals/input', '/api/terminals/resize', '/api/terminals/stop'].includes(url.pathname))
        return send(404, {error: 'Unknown route'});
      const chunks = [];
      let length = 0;
      for await (const bytes of req) {
        length += bytes.length;
        if (length > 32768) return send(413, {error: 'Request too large'});
        chunks.push(bytes);
      }
      const {id, data, cols, rows} = JSON.parse(Buffer.concat(chunks));
      const session = sessions.get(id);
      if (!session) return send(404, {error: 'Unknown session'});
      if (url.pathname.endsWith('/input')) await session.input(data);
      else if (url.pathname.endsWith('/resize')) await session.resize(cols, rows);
      else {
        await session.stop();
        sessions.delete(id);
      }
      return send(200, {ok: true});
    } catch {
      return send(400, {error: 'Terminal request failed'});
    }
  });
  server.listen({path: socket, readableAll: false, writableAll: false});
  await once(server, 'listening');
  return {backend: {socket, record: {user_token: secret}}, close: () => {
    server.close();
    server.closeAllConnections();
  }};
}
module.exports = {connectWorkspace};
