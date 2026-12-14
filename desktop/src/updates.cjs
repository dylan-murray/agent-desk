'use strict';
// Release builds update from update.electronjs.org, which serves this repository's published GitHub Releases.
const SERVICE = 'https://update.electronjs.org';
const REPOSITORY = 'dylan-murray/agent-desk';
const FIRST_CHECK_MS = 60 * 1000, CHECK_EVERY_MS = 4 * 60 * 60 * 1000, UPDATED_NOTICE_MS = 3 * 24 * 60 * 60 * 1000;

function feedURL(version, {platform = process.platform, arch = process.arch, service = SERVICE} = {}) {
  return `${service.replace(/\/+$/, '')}/${REPOSITORY}/${platform}-${arch}/${version}`;
}
const releaseURL = version => `https://github.com/${REPOSITORY}/releases/tag/${encodeURIComponent(version)}`;

// Only Developer ID release builds can install an update; AGENT_DESK_UPDATE_SERVICE points a local build at a test feed.
function updateSource(info, env = process.env) {
  if (env.AGENT_DESK_UPDATE_SERVICE) return env.AGENT_DESK_UPDATE_SERVICE;
  return info && info.releaseTag && info.releaseTag === info.version && !info.dirty ? SERVICE : null;
}

// The version last opened, so the first launches after an update can say what changed.
function nextVersionHistory(previous, version, now) {
  if (previous && previous.version === version) return previous;
  return {version, updatedFrom: previous && typeof previous.version === 'string' ? previous.version : null, updatedAt: previous ? now : null};
}

function updateConfirmation(detail) {
  return {type: 'question', message: 'Stop running work to update?',
    detail: detail + ' Supported conversations resume when possible. Some sessions may need to be restarted manually.',
    buttons: ['Stop Work and Update', 'Cancel'], defaultId: 1, cancelId: 1};
}

// Checks come from the timer ('auto'), the app menu ('menu', answered in dialogs) or Settings ('settings', answered on the page).
function createUpdater({autoUpdater, dialog, info, window, install, history = null, onChange = () => {}, log = () => {}, env = process.env, now = () => Date.now(), timers = {setTimeout, setInterval}}) {
  let service = updateSource(info, env), off = null;
  let state = 'idle', ready = null, asked = null, prompted = null, error = null, checkedAt = null;
  if (service) {
    try {autoUpdater.setFeedURL({url: feedURL(info.version, {service})});}
    catch (failure) {service = null;off = failure.message;log(`Updates are off: ${off}`);}
  }
  function status() {
    const updatedAt = history?.updatedFrom && Date.parse(history.updatedAt);
    return {enabled: !!service, state: service ? state : 'off', version: info.version, ready: ready?.name || null,
      notes: ready ? releaseURL(ready.name) : null, checkedAt, error: service ? error : off,
      updated: updatedAt && now() - updatedAt < UPDATED_NOTICE_MS ? {from: history.updatedFrom, at: history.updatedAt, notes: releaseURL(info.version)} : null};
  }
  const changed = () => onChange(status());
  // A sheet on a hidden window would never be seen, so a closed window gets a free-standing dialog.
  const ask = options => {const parent = window();return parent?.isVisible() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);};
  const tell = (message, detail = '', type = 'info') => ask({type, message, detail, buttons: ['OK']});
  const downloading = () => tell('An update is downloading', 'Agent Desk will ask before it restarts.');
  async function offer() {
    if (!ready) return;
    prompted = ready.name;
    const answer = await ask({type: 'info', message: `Agent Desk ${ready.name} is ready to install`,
      detail: 'Restart Agent Desk to finish updating. Running agents stop. Supported conversations resume when possible. Some sessions may need to be restarted manually. If you choose Later, the update installs the next time you quit.',
      buttons: ['Restart Now', 'Later'], defaultId: 0, cancelId: 1});
    if (answer.response === 0) await install();
  }
  function check(source = 'auto') {
    if (!service) {
      if (source === 'menu') void tell('Updates come with release builds', 'This build was not downloaded from GitHub Releases, so it does not update itself.');
      return;
    }
    if (ready) {if (source === 'menu') void offer();return;}
    if (state === 'checking' || state === 'downloading') {
      if (source !== 'auto') asked = source;
      if (source === 'menu' && state === 'downloading') void downloading();
      return;
    }
    asked = source === 'auto' ? null : source;state = 'checking';error = null;changed();
    try {autoUpdater.checkForUpdates();} catch (failure) {fail(failure);}
  }
  function fail(failure) {
    state = ready ? 'ready' : 'idle';error = failure?.message || String(failure);log(`Update check failed: ${error}`);
    if (asked === 'menu') void tell('Agent Desk could not check for updates', error, 'warning');
    asked = null;changed();
  }
  if (service) {
    autoUpdater.on('error', fail);
    autoUpdater.on('update-available', () => {
      state = 'downloading';checkedAt = new Date(now()).toISOString();log('Update found; downloading');
      if (asked === 'menu') {void downloading();asked = null;}
      changed();
    });
    autoUpdater.on('update-not-available', () => {
      state = 'idle';checkedAt = new Date(now()).toISOString();
      if (asked === 'menu') void tell(`Agent Desk ${info.version} is up to date`);
      asked = null;changed();
    });
    autoUpdater.on('update-downloaded', (_event, _notes, name) => {
      state = 'ready';ready = {name: String(name || 'update').replace(/^v/, '')};log(`Update ${ready.name} downloaded`);
      // Someone who asked from Settings is already looking at its Restart button.
      if (asked === 'settings') prompted = ready.name;
      asked = null;changed();
      if (prompted !== ready.name && window()?.isVisible()) void offer();
    });
    timers.setTimeout(() => check(), FIRST_CHECK_MS);
    timers.setInterval(() => check(), CHECK_EVERY_MS);
  }
  // A download that finished while the window was closed is offered when it comes back.
  const windowShown = () => {if (ready && prompted !== ready.name) void offer();};
  return {check, offer, windowShown, status, enabled: !!service, installReady: () => ready ? install() : undefined,
    quitAndInstall: () => autoUpdater.quitAndInstall()};
}

module.exports = {createUpdater, updateConfirmation, feedURL, releaseURL, updateSource, nextVersionHistory, SERVICE, REPOSITORY};
