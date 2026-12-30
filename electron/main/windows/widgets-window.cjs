// 小工具窗口创建与安全加固。

const { BrowserWindow } = require('electron');
const { applyTaskbarIcon } = require('./taskbar-icon.cjs');
const { harden } = require('./harden.cjs');

// 创建小工具窗口：独立窗口，看板与组件仓库共用。
function createWidgetsWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: 940,
    height: 660,
    minWidth: 720,
    minHeight: 540,
    show: false,
    frame: false,
    thickFrame: true,
    resizable: true,
    backgroundColor: '#eef2fb',
    title: 'miMoon 月伴 · 小工具',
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
    win.webContents.send('widgets:state', { maximized: win.isMaximized() });
  };

  win.setMenuBarVisibility(false);
  win.setMenu(null);
  harden(win);
  win.loadFile(indexPath, { query: { window: 'widgets' } });
  win.webContents.on('did-finish-load', notifyState);
  win.on('maximize', notifyState);
  win.on('unmaximize', notifyState);
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    applyTaskbarIcon(win, icon);
    win.center();
    win.show();
    win.focus();
    notifyState();
  });
  return win;
}

module.exports = { createWidgetsWindow };
