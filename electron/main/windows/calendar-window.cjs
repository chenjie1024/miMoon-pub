// 日历窗口创建与安全加固。

const { BrowserWindow } = require('electron');
const { applyTaskbarIcon } = require('./taskbar-icon.cjs');
const { harden } = require('./harden.cjs');

// 创建独立日历窗口：无边框、可缩放，内容由 src/features/calendar 渲染。
function createCalendarWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 900,
    minHeight: 620,
    show: false,
    frame: false,
    thickFrame: true,
    resizable: true,
    backgroundColor: '#eef2fb',
    title: 'miMoon 日历',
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
    win.webContents.send('calendar:state', { maximized: win.isMaximized() });
  };

  win.setMenuBarVisibility(false);
  win.setMenu(null);
  harden(win);
  win.loadFile(indexPath, { query: { window: 'calendar' } });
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

module.exports = { createCalendarWindow };
