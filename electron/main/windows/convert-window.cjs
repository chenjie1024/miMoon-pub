// 格式转换窗口：独立普通窗口，无边框自绘标题栏；页面加载完成后显示。
// 窗口只负责展示与拖放；检查、路由、转换与写盘都在主进程服务里完成。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');
const { applyTaskbarIcon } = require('./taskbar-icon.cjs');

const CONVERT_W = 840;
const CONVERT_H = 660;

// 创建窗口；位置由主进程在创建后按鼠标所在显示器设置。
function createConvertWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: CONVERT_W,
    height: CONVERT_H,
    minWidth: 720,
    minHeight: 560,
    show: false,
    frame: false,
    thickFrame: true,
    resizable: true,
    backgroundColor: '#eef2fb',
    title: 'miMoon 月伴 · 格式转换',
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
  win.loadFile(indexPath, { query: { window: 'convert' } });
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    applyTaskbarIcon(win, icon);
    win.show();
    win.focus();
  });
  return win;
}

module.exports = { createConvertWindow, CONVERT_W, CONVERT_H };
