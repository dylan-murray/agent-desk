const {app, BrowserWindow} = require('electron');
app.setPath('userData', process.env.AGENT_DESK_PROFILE_DIR);
app.whenReady().then(() => {
  const window = new BrowserWindow({width: 1280, height: 800, useContentSize: true,
    webPreferences: {sandbox: true, contextIsolation: true, nodeIntegration: false}});
  window.loadURL('about:blank');
});
