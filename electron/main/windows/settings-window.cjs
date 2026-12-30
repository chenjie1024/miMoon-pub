// 设置面板窗口创建与安全加固。

const { BrowserWindow } = require('electron');
const { PANEL_W, PANEL_H } = require('../constants.cjs');

// 禁用新窗口、页面跳转和内嵌 webview。
function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

// 创建设置面板窗口。
function createSettingsWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: PANEL_W,
    height: PANEL_H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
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
  win.loadFile(indexPath, { query: { window: 'settings' } });
  return win;
}

module.exports = { createSettingsWindow };
