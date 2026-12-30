// 透明悬浮球窗口创建与安全加固。

const { BrowserWindow } = require('electron');
const { WIN } = require('../constants.cjs');

// 禁用新窗口、页面跳转和内嵌 webview。
function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

// 创建透明悬浮球窗口。
function createBallWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: WIN,
    height: WIN,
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
  harden(win);
  win.loadFile(indexPath, { query: { window: 'ball' } });
  return win;
}

module.exports = { createBallWindow };
