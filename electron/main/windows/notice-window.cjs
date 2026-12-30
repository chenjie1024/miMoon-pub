// 通知窗口：小白条模式下从白条内侧长出平面灵动岛通知球，不抢焦点。
// 窗口一次性显示到 300×300 的最终大小，动画只在窗口内部进行。

const { BrowserWindow } = require('electron');
const { WIN } = require('../constants.cjs');
const { harden } = require('./harden.cjs');

// 创建透明通知窗口；默认整窗穿透，指针靠近通知球时由主进程临时打开。
function createNoticeWindow({ preload, indexPath, icon }) {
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
  win.setAlwaysOnTop(true, 'floating');
  harden(win);
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(indexPath, { query: { window: 'notice' } });
  return win;
}

module.exports = { createNoticeWindow };
