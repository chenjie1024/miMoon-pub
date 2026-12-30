// 网络代理窗口：独立普通窗口，无边框自绘标题栏；只承载网络代理控制台页面。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');
const { applyTaskbarIcon } = require('./taskbar-icon.cjs');

const NETWORK_W = 980;
const NETWORK_H = 720;

function createNetworkWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: NETWORK_W,
    height: NETWORK_H,
    minWidth: 860,
    minHeight: 620,
    show: false,
    frame: false,
    thickFrame: true,
    resizable: true,
    backgroundColor: '#eef2fb',
    title: 'miMoon 月伴 · 网络代理',
    icon,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.setMenuBarVisibility(false);
  win.setMenu(null);
  harden(win);
  win.loadFile(indexPath, { query: { window: 'network' } });
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    applyTaskbarIcon(win, icon);
    win.show();
    win.focus();
  });
  return win;
}

module.exports = { createNetworkWindow, NETWORK_W, NETWORK_H };
