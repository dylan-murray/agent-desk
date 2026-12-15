const test = require('node:test');
const assert = require('node:assert/strict');
const {Session, Transcript} = require('../../desktop/windows/session.cjs');
const text = packet => Buffer.from(packet.data, 'base64').toString();

test('independent cursors recover after wrap and skip partial UTF-8 characters', () => {
  const log = new Transcript(5);
  log.append('abc');
  const first = log.read(0);
  log.append('éXYZ!');
  assert.equal(text(first), 'abc');
  for (const cursor of [0, first.cursor, Number.MAX_SAFE_INTEGER]) {
    const packet = log.read(cursor);
    assert.equal(packet.truncated, true);
    assert.equal(text(packet), 'XYZ!');
    assert.equal(packet.cursor, 9);
  }
  assert.equal(text(log.read(6)), 'YZ!');
  assert.equal(text(log.read(9)), '');
  assert.throws(() => log.read(-1));
  log.append('0123456789');
  assert.equal(text(log.read(0)), '56789');
});

test('replay is paginated and byte accurate', () => {
  const log = new Transcript();
  log.append('a'.repeat(131071) + 'é');
  const first = log.read(0), second = log.read(first.cursor);
  assert.equal(first.cursor, 131072);
  assert.equal(second.cursor, 131073);
  assert.equal(Buffer.from(first.data, 'base64').at(-1), 195);
  assert.equal(Buffer.from(second.data, 'base64')[0], 169);
});

test('input survives packet splits and closed sessions reject mutations', async () => {
  let exit, data;
  const writes = [];
  const session = new Session({spawn: () => ({
    onExit(fn) {exit = fn;}, onData(fn) {data = fn;}, write(str) {writes.push(str);}
  })}, {cwd: __dirname, executable: process.execPath});
  assert.throws(() => session.input('???'));
  assert.throws(() => session.resize(10, 0), /Invalid size/);
  for (const byte of Buffer.from('é')) session.input(Buffer.from([byte]).toString('base64'));
  assert.deepEqual(writes, ['é']);
  data('done');
  exit({exitCode: 7});
  assert.equal(await session.stop(), 7);
  assert.equal(text(session.output(0)), 'done');
  assert.equal(session.output(0).exit_code, 7);
  assert.throws(() => session.input('YQ=='), /closed/);
});
