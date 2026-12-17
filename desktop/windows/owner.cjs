'use strict';
// One trusted Node parent, one inherited IPC channel. No listening socket or renderer access.
const {setTimeout: delay} = require('node:timers/promises');
const {fork} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {Session} = require('./session.cjs');

function serve(pty) {
  const sessions = new Map();
  process.once('disconnect', async () => {
    const results = await Promise.allSettled([...sessions.values()].map(session => session.stop()));
    process.exit(results.some(r => r.status === 'rejected') ? 1 : 0);
  });
  async function handle({op, id, options, cursor, data, cols, rows}) {
    if (op === 'launch') {
      const key = randomUUID();
      const session = new Session(pty, options);
      sessions.set(key, session);
      // node-pty starts ConPTY asynchronously. Its initial PID can still be zero.
      for (let attempt = 0; attempt < 500; attempt++) {
        const pid = session.shell.pid;
        if (Number.isSafeInteger(pid) && pid > 0) return {id: key, pid};
        if (session.output(0).exit_code !== null) break;
        await delay(20);
      }
      sessions.delete(key);
      session.shell.kill();
      throw Error('PowerShell did not start');
    }
    const session = sessions.get(id);
    if (!session) throw Error('Unknown terminal');
    switch (op) {
      case 'output': return session.output(cursor);
      case 'input': return session.input(data);
      case 'resize': return session.resize(cols, rows);
      case 'stop': {
        const code = await session.stop();
        sessions.delete(id);
        return code;
      }
      default: throw Error('Unknown terminal operation');
    }
  }
  process.on('message', async message => {
    const {seq} = message;
    let reply;
    try { reply = {seq, value: await handle(message)}; }
    catch (error) { reply = {seq, error: error.message}; }
    if (process.connected) process.send(reply, () => {});
  });
}

function startOwner(execPath = process.execPath) {
  const child = fork(__filename, [], {execPath, windowsHide: true, execArgv: []});
  const requests = new Map();
  let serial = 0;
  let watchdog;
  const closed = new Promise(resolve => child.once('exit', code => {
    clearTimeout(watchdog);
    resolve(code);
  }));
  function fail(error) {
    for (const pending of requests.values()) pending.reject(error);
    requests.clear();
  }
  child.on('error', fail);
  child.once('disconnect', () => fail(Error('Terminal owner disconnected')));
  child.on('message', ({seq, error, value}) => {
    const pending = requests.get(seq);
    if (!pending) return;
    requests.delete(seq);
    if (error) pending.reject(Error(error));
    else pending.resolve(value);
  });
  function request(message) {
    return new Promise((resolve, reject) => {
      if (!child.connected) throw Error('Terminal owner disconnected');
      const seq = ++serial;
      requests.set(seq, {resolve, reject});
      child.send({...message, seq}, error => {
        if (error) {requests.delete(seq);reject(error);}
      });
    });
  }
  return {
    closed,
    async launch(options) {
      const {id, pid} = await request({op: 'launch', options});
      return {id, pid,
        output: cursor => request({op: 'output', id, cursor}),
        input: data => request({op: 'input', id, data}),
        resize: (cols, rows) => request({op: 'resize', id, cols, rows}),
        stop: () => request({op: 'stop', id})};
    },
    close() {
      if (child.connected) {
        child.disconnect();
        watchdog = setTimeout(() => child.kill(), 20000);
        watchdog.unref();
      }
      return closed;
    }
  };
}

if (require.main === module) {
  if (!process.send || process.platform !== 'win32') throw Error('Windows IPC required');
  serve(require('node-pty'));
}
module.exports = {startOwner};
