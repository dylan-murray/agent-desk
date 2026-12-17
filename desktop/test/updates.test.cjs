'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createUpdater, updateConfirmation, feedURL, updateSource, nextVersionHistory, SERVICE} = require('../src/updates.cjs');

const release = {version: '0.4.0', releaseTag: '0.4.0', dirty: false, commit: 'abcdef1'};
const NOW = Date.parse('2026-12-03T12:00:00Z');
function fixture({info = release, env = {}, visible = true, answer = 0, feedError = null, history = null, now = NOW} = {}) {
  const updater = new EventEmitter(), asked = [], timers = [], installs = [], changes = [];
  Object.assign(updater, {checks: 0, feed: null, installed: 0,
    setFeedURL(options) {if (feedError) throw Error(feedError);this.feed = options.url;},
    checkForUpdates() {this.checks++;}, quitAndInstall() {this.installed++;}});
  const window = {visible, isVisible() {return this.visible;}};
  const dialog = {showMessageBox: async (...args) => {const options = args.at(-1);asked.push({...options, sheet: args.length === 2});return {response: options.buttons.length > 1 ? answer : 0};}};
  const controller = createUpdater({autoUpdater: updater, dialog, info, env, history, now: () => now, window: () => window, install: async () => installs.push(1),
    onChange: status => changes.push(status), timers: {setTimeout: (fn, ms) => timers.push(['once', ms, fn]), setInterval: (fn, ms) => timers.push(['every', ms, fn])}});
  return {updater, asked, timers, installs, changes, window, controller};
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('release builds read update.electronjs.org for this repository, platform and version', () => {
  assert.equal(feedURL('0.4.0', {platform: 'darwin', arch: 'x64'}), 'https://update.electronjs.org/dylan-murray/agent-desk/darwin-x64/0.4.0');
  assert.equal(feedURL('0.4.0', {platform: 'darwin', arch: 'arm64'}), 'https://update.electronjs.org/dylan-murray/agent-desk/darwin-arm64/0.4.0');
  assert.equal(feedURL('0.4.0', {platform: 'darwin', arch: 'arm64', service: 'http://127.0.0.1:9/'}), 'http://127.0.0.1:9/dylan-murray/agent-desk/darwin-arm64/0.4.0');
  assert.equal(updateSource(release, {}), SERVICE);
  assert.equal(updateSource({...release, releaseTag: null}, {}), null, 'development builds never update themselves');
  assert.equal(updateSource({...release, dirty: true}, {}), null);
  assert.equal(updateSource({...release, releaseTag: null}, {AGENT_DESK_UPDATE_SERVICE: 'http://127.0.0.1:9'}), 'http://127.0.0.1:9');
  const {updater, timers} = fixture();
  assert.equal(updater.feed, `https://update.electronjs.org/dylan-murray/agent-desk/${process.platform}-${process.arch}/0.4.0`);
  assert.deepEqual(timers.map(([kind, ms]) => [kind, ms]), [['once', 60000], ['every', 14400000]]);
  timers[0][2]();assert.equal(updater.checks, 1);
});

test('Enter and Escape both preserve running work at the update confirmation', () => {
  const prompt = updateConfirmation('2 local terminals.');
  assert.equal(prompt.buttons[prompt.defaultId], 'Cancel');
  assert.equal(prompt.buttons[prompt.cancelId], 'Cancel');
  assert.match(prompt.detail, /2 local terminals.*restarted manually/);
});

test('a failed download leaves the app usable and allows a fresh check', async () => {
  const {updater, controller, installs} = fixture();
  controller.check();
  updater.emit('update-available');
  updater.emit('error', Error('download interrupted'));
  await controller.installReady();
  assert.equal(installs.length, 0);
  assert.equal(controller.status().state, 'idle');
  controller.check('settings');
  assert.equal(updater.checks, 2);
  assert.equal(controller.status().error, null);
});

test('a downloaded update asks first, and Restart Now goes through the quit flow', async () => {
  const {updater, asked, installs, controller} = fixture();
  controller.check();updater.emit('update-available');
  assert.equal(asked.length, 0, 'background checks stay quiet while downloading');
  updater.emit('update-downloaded', {}, '', '0.5.0', new Date(), 'https://example.invalid/x.zip');await settle();
  assert.equal(asked[0].message, 'Agent Desk 0.5.0 is ready to install');
  assert.deepEqual(asked[0].buttons, ['Restart Now', 'Later']);
  assert.ok(asked[0].sheet);
  assert.equal(installs.length, 1);
  assert.equal(updater.installed, 0, 'the app quits through its own shutdown, not straight into the installer');
  const status = controller.status();
  assert.equal(status.state, 'ready');assert.equal(status.ready, '0.5.0');
  assert.equal(status.notes, 'https://github.com/dylan-murray/agent-desk/releases/tag/0.5.0');
  assert.equal(status.checkedAt, new Date(NOW).toISOString());
});

test('Later is not asked again until the user checks, and a closed window waits until it is shown', async () => {
  const later = fixture({answer: 1});
  later.updater.emit('update-downloaded', {}, '', 'v0.5.0');await settle();
  assert.equal(later.asked.length, 1);assert.equal(later.installs.length, 0);
  later.controller.windowShown();later.controller.check();await settle();
  assert.equal(later.asked.length, 1, 'no nagging after Later');
  assert.equal(later.updater.checks, 0, 'a ready update is not downloaded again');
  later.controller.check('menu');await settle();
  assert.equal(later.asked.length, 2, 'Check for Updates offers the ready update again');
  later.controller.installReady();assert.equal(later.installs.length, 1, 'Restart to update in Settings installs the ready update');
  const hidden = fixture({visible: false});
  hidden.updater.emit('update-downloaded', {}, '', '0.5.0');await settle();
  assert.equal(hidden.asked.length, 0);
  hidden.window.visible = true;hidden.controller.windowShown();await settle();
  assert.equal(hidden.asked[0].message, 'Agent Desk 0.5.0 is ready to install');
});

test('only a menu check answers in dialogs; Settings checks answer on the page', async () => {
  const quiet = fixture();
  quiet.controller.check();quiet.updater.emit('update-not-available');
  quiet.controller.check();quiet.updater.emit('error', Error('offline'));await settle();
  assert.equal(quiet.asked.length, 0);
  assert.equal(quiet.controller.status().error, 'offline');
  const manual = fixture();
  manual.controller.check('menu');manual.updater.emit('update-not-available');await settle();
  assert.equal(manual.asked[0].message, 'Agent Desk 0.4.0 is up to date');
  manual.controller.check('menu');manual.updater.emit('error', Error('Cannot update while running on a read-only volume.'));await settle();
  assert.equal(manual.asked[1].message, 'Agent Desk could not check for updates');
  assert.match(manual.asked[1].detail, /read-only volume/);
  manual.controller.check('menu');manual.controller.check('menu');
  assert.equal(manual.updater.checks, 3, 'a check already underway is not started twice');
  const page = fixture();
  page.controller.check('settings');
  assert.deepEqual(page.changes.map(change => change.state), ['checking'], 'the page sees the check start');
  page.updater.emit('update-available');page.updater.emit('update-downloaded', {}, '', '0.5.0');await settle();
  assert.deepEqual(page.changes.map(change => change.state), ['checking', 'downloading', 'ready']);
  assert.equal(page.asked.length, 0, 'no dialog on top of the Settings page that asked');
  assert.equal(page.installs.length, 0);
  page.controller.check('settings');page.updater.emit('error', Error('offline'));
  assert.equal(page.controller.status().state, 'ready', 'a ready update stays ready');
});

test('development builds and an unusable feed leave updates off', async () => {
  const dev = fixture({info: {...release, releaseTag: null}});
  assert.equal(dev.controller.enabled, false);assert.equal(dev.updater.feed, null);assert.equal(dev.timers.length, 0);
  dev.controller.check('menu');dev.controller.check('settings');await settle();
  assert.equal(dev.asked.length, 1);assert.equal(dev.asked[0].message, 'Updates come with release builds');
  assert.deepEqual([dev.controller.status().state, dev.controller.status().error], ['off', null]);
  const unsigned = fixture({feedError: 'Could not get code signature for running application'});
  assert.equal(unsigned.controller.enabled, false);assert.equal(unsigned.timers.length, 0);
  unsigned.controller.windowShown();
  assert.deepEqual([unsigned.controller.status().state, unsigned.controller.status().error], ['off', 'Could not get code signature for running application']);
});

test('the first days on a new version say it was updated, and from what', () => {
  assert.deepEqual(nextVersionHistory(null, '0.4.0', '2026-12-03T12:00:00.000Z'), {version: '0.4.0', updatedFrom: null, updatedAt: null}, 'a first install is not an update');
  const first = {version: '0.3.3', updatedFrom: null, updatedAt: null};
  assert.equal(nextVersionHistory(first, '0.3.3', 'later'), first, 'reopening the same version keeps the record');
  const history = nextVersionHistory(first, '0.4.0', '2026-12-03T12:00:00.000Z');
  assert.deepEqual(history, {version: '0.4.0', updatedFrom: '0.3.3', updatedAt: '2026-12-03T12:00:00.000Z'});
  assert.deepEqual(fixture({history}).controller.status().updated, {from: '0.3.3', at: '2026-12-03T12:00:00.000Z', notes: 'https://github.com/dylan-murray/agent-desk/releases/tag/0.4.0'});
  assert.equal(fixture({history, now: NOW + 4 * 24 * 60 * 60 * 1000}).controller.status().updated, null, 'the notice goes away after a few days');
  assert.equal(fixture({history: first}).controller.status().updated, null);
});
