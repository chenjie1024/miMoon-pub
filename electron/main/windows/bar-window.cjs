// 贴边避让条窗口创建与安全加固。

const { BrowserWindow } = require('electron');
const { BAR_START } = require('../constants.cjs');

// 创建贴边避让条窗口。
function createBarWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: BAR_START,
    height: BAR_START,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    icon,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.loadFile(indexPath, { query: { window: 'bar' } });
  return win;
}

module.exports = { createBarWindow };
