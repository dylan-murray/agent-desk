'use strict';
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const path = require('node:path');
const {StringDecoder} = require('node:string_decoder');

// The owner keeps one session per shell. Readers carry independent absolute byte cursors.
class Transcript {
  constructor(capacity = 2 ** 20) {
    this.buffer = Buffer.alloc(capacity);
    this.end = 0;
  }
  append(text) {
    const bytes = Buffer.from(text), size = this.buffer.length;
    this.end += bytes.length;
    const kept = bytes.subarray(-size), start = (this.end - kept.length) % size;
    const written = kept.copy(this.buffer, start);
    kept.copy(this.buffer, 0, written);
  }
  read(cursor) {
    if (!Number.isSafeInteger(cursor) || cursor < 0) throw Error('Invalid terminal cursor');
    const size = this.buffer.length, oldest = Math.max(0, this.end - size);
    const truncated = cursor < oldest || cursor > this.end;
    let start = truncated ? oldest : cursor;
    if (truncated) while (start < this.end && (this.buffer[start % size] & 192) === 128) start++;
    const bytes = Buffer.alloc(Math.min(this.end - start, 131072));
    const written = this.buffer.copy(bytes, 0, start % size);
    this.buffer.copy(bytes, written, 0);
    return {cursor: start + bytes.length, truncated, data: bytes.toString('base64')};
  }
}

class Session {
  #decoder = new StringDecoder('utf8');
  #history = new Transcript();
  #exit = null;
  #stopping;
  constructor(pty, {cwd, env, executable, args}) {
    if (!path.isAbsolute(cwd) || !path.isAbsolute(executable)) throw Error('Absolute paths required');
    const shell = this.shell = pty.spawn(executable, args, {cwd, env, cols: 120, rows: 30, useConpty: true});
    shell.onData(text => this.#history.append(text));
    this.exited = new Promise(resolve => shell.onExit(({exitCode}) => {
      this.#exit = exitCode;
      resolve(exitCode);
    }));
  }
  output(cursor) {
    return {...this.#history.read(cursor), exit_code: this.#exit};
  }
  input(data) {
    if (this.#exit !== null || this.#stopping) throw Error('Terminal closed');
    if (typeof data !== 'string' || data.length > 21848) throw Error('Invalid input');
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > 16384 || bytes.toString('base64') !== data) throw Error('Invalid input');
    const text = this.#decoder.write(bytes);
    if (text) this.shell.write(text);
  }
  resize(cols, rows) {
    if (this.#exit !== null || this.#stopping) throw Error('Terminal closed');
    if (![cols, rows].every(n => Number.isInteger(n) && n > 0 && n <= 1000)) throw Error('Invalid size');
    this.shell.resize(cols, rows);
  }
  stop() {
    return this.#stopping ??= this.#stop();
  }
  async #stop() {
    if (this.#exit !== null) return this.#exit;
    const pid = this.shell.pid;
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('Invalid shell PID');
    try {
      await promisify(execFile)(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(pid), '/T', '/F'], {windowsHide: true, timeout: 10000});
    } catch (error) {
      if (this.#exit === null) throw error;
    } finally {
      if (this.#exit === null) this.shell.kill();
    }
    return this.exited;
  }
}
module.exports = {Session, Transcript};
