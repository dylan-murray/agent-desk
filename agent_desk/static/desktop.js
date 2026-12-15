(() => {
  const bridge = window.agentDeskDesktop;if (!bridge) return;
  document.documentElement.classList.toggle('desktop-mac', bridge.platform === 'darwin');
  let state, notice, text, retry;
  function update(next) {
    if (state && next.revision < state.revision) return;
    const reconnected = state && state.connection !== 'connected' && next.connection === 'connected';
    state = next;
    document.documentElement.classList.toggle('native-fullscreen', state.fullscreen);
    document.body?.classList.toggle('app-fullscreen', state.fullscreen);
    const button = document.getElementById('app-fullscreen');
    if (button) {
      button.setAttribute('aria-pressed', String(state.fullscreen));
      button.title = state.fullscreen ? 'Leave full screen' : 'Put Agent Desk in full screen';
      button.setAttribute('aria-label', state.fullscreen ? 'Leave full screen' : 'Full screen');
    }
    if (notice) {
      notice.hidden = state.connection === 'connected';
      text.textContent = state.error || 'Reconnecting to your workspace…';
      retry.hidden = state.connection === 'preparing';
      if (reconnected) void refresh();
    }
    renderUpdates(state.update);
  }
  const clock = iso => {
    const at = new Date(iso), time = at.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString([], {month: 'short', day: 'numeric'})}, ${time}`;
  };
  // Settings → Updates and the dot on the gear both draw from the app's update status.
  function renderUpdates(status) {
    const group = document.getElementById('settings-updates'), gear = document.getElementById('open-settings');
    if (!group || !gear) return;
    group.hidden = !status;
    const ready = status?.state === 'ready', label = ready ? `Settings · Agent Desk ${status.ready} is ready to install` : 'Settings';
    gear.classList.toggle('has-update', ready);group.classList.toggle('is-ready', ready);gear.title = label;gear.setAttribute('aria-label', label);
    if (!status) return;
    let title, detail, action = 'Check now', busy = false;
    if (status.state === 'off') {
      title = status.error ? 'Updates are off' : `Agent Desk ${status.version} · development build`;
      detail = status.error || 'Release builds downloaded from GitHub update themselves. This one was built from source.';
      action = null;
    } else if (status.state === 'checking') {
      title = 'Checking for updates…';detail = `You have Agent Desk ${status.version}.`;busy = true;
    } else if (status.state === 'downloading') {
      title = 'Downloading an update…';detail = 'Agent Desk will ask before it restarts.';busy = true;
    } else if (ready) {
      title = `Agent Desk ${status.ready} is ready to install`;
      detail = 'Restarting stops running agents. Some sessions may need to be restarted manually. If you wait, the update installs when you quit.';
      action = 'Restart to update';
    } else if (status.error) {
      title = "Couldn't check for updates";detail = `${status.error} You have Agent Desk ${status.version}.`;
    } else {
      title = status.checkedAt ? `Agent Desk ${status.version} is up to date` : `Agent Desk ${status.version} · Not checked yet`;
      detail = status.checkedAt ? `Checked ${clock(status.checkedAt)}. Agent Desk checks every 4 hours.` : 'Agent Desk checks a minute after it opens, then every 4 hours.';
    }
    document.getElementById('settings-update-title').textContent = title;
    document.getElementById('settings-update-detail').textContent = detail;
    const button = document.getElementById('settings-update-action'), notes = document.getElementById('settings-update-notes');
    button.hidden = !action;button.textContent = action || '';button.disabled = busy;button.classList.toggle('primary', ready);
    notes.hidden = !ready;if (ready) notes.href = status.notes;
    const updated = document.getElementById('settings-updated-row');
    updated.hidden = !status.updated;
    if (status.updated) {
      document.getElementById('settings-updated-title').textContent = `Updated to ${status.version}`;
      document.getElementById('settings-updated-detail').textContent = `From ${status.updated.from}, ${clock(status.updated.at)}.`;
      document.getElementById('settings-updated-notes').href = status.updated.notes;
    }
  }
  bridge.subscribe(update);bridge.snapshot().then(update);
  document.addEventListener('DOMContentLoaded', () => {
    const brand = document.querySelector('.brand');
    if (bridge.platform === 'darwin' && brand) {
      const header = document.createElement('div');header.className = 'desktop-sidebar-header';
      brand.before(header);header.append(brand);
      const narrow = matchMedia('(max-width:760px)');
      const bar = document.querySelector('.topbar');
      const sessions = document.getElementById('sidebar-sessions');
      const originalPosition = document.createComment("Desktop navigation");
      bar.after(originalPosition);
      const placeNavigation = () => (narrow.matches ? sessions : originalPosition).before(bar);
      narrow.addEventListener('change', placeNavigation);
      placeNavigation();
    }
    document.getElementById('app-fullscreen').hidden = false;
    document.getElementById('app-fullscreen').onclick = () => bridge.toggleFullscreen();
    if (bridge.platform === 'darwin') {
      const workspace = document.getElementById('terminal'), page = document.getElementById('agents-page');
      let expanded;
      const syncWindowButtons = () => {
        const active = workspace.classList.contains('has-fullscreen') && !page.classList.contains('hidden');
        if (expanded !== active) {expanded = active;bridge.setPaneFullscreen(active);}
      };
      const observer = new MutationObserver(syncWindowButtons);
      observer.observe(workspace, {attributes: true, attributeFilter: ['class']});
      observer.observe(page, {attributes: true, attributeFilter: ['class']});
      syncWindowButtons();
    }
    brand?.addEventListener('click', event => {event.preventDefault();switchPage('agents');});
    notice = document.createElement('div');notice.className = 'desktop-connection';notice.hidden = true;
    text = document.createElement('span');text.setAttribute('role','status');text.setAttribute('aria-live','polite');
    retry = document.createElement('button');retry.className = 'text-button';retry.textContent = 'Retry';retry.onclick = () => bridge.recover('retry');
    notice.append(text,retry);document.body.append(notice);
    document.getElementById('settings-update-action').onclick = () => void bridge.updates(state?.update?.state === 'ready' ? 'install' : 'check');
    if (state) update(state);
    bridge.workspaceReady();
  });
})();
