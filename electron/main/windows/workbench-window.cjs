// 工作台主窗口创建与安全加固。

const { BrowserWindow } = require('electron');
const { applyTaskbarIcon } = require('./taskbar-icon.cjs');

// 禁用新窗口、页面跳转和内嵌 webview。
function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

// 创建工作台主窗口。
function createWorkbenchWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    frame: false,
    thickFrame: true,
    resizable: true,
    backgroundColor: '#eef2fb',
    title: 'miMoon 月伴 · 工作台',
    icon,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });

  const notifyState = () => {
    if (win.isDestroyed()) return;
    win.webContents.send('workbench:state', { maximized: win.isMaximized() });
  };

  win.setMenuBarVisibility(false);
  win.setMenu(null);
  harden(win);
  win.loadFile(indexPath, { query: { window: 'workbench' } });
  win.webContents.on('did-finish-load', notifyState);
  win.on('maximize', notifyState);
  win.on('unmaximize', notifyState);
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    applyTaskbarIcon(win, icon);
    win.maximize();
    win.show();
    win.focus();
    notifyState();
  });
  return win;
}

module.exports = { createWorkbenchWindow };
