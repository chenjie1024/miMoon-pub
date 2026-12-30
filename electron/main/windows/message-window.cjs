// 消息球窗口：小球左侧/上方的透明舞台，只绘制应用图标球，不抢焦点。
// 窗口边界等于消息球的排布区域，透明区域默认鼠标穿透，指针落到球上时再临时打开。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 创建透明消息球窗口；尺寸由主进程按球数动态调整。
function createMessageWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: 44,
    height: 44,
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
  win.loadFile(indexPath, { query: { window: 'message' } });
  return win;
}

module.exports = { createMessageWindow };
