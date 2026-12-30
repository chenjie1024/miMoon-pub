// 灵动岛窗口：显示在小球旁的时间/天气胶囊，整窗点击穿透。
// 窗口只负责渲染，位置与尺寸由主进程按小球边界实时计算。

const { BrowserWindow } = require('electron');
const {
  ISLAND_MAX_WINDOW_WIDTH,
  ISLAND_WINDOW_HEIGHT,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

// 创建透明、置顶、永不抢焦点的灵动岛窗口。
function createIslandWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: ISLAND_MAX_WINDOW_WIDTH,
    height: ISLAND_WINDOW_HEIGHT,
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
  // 胶囊只展示信息，不接收点击；透明区域不拦截桌面操作。
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(indexPath, { query: { window: 'island' } });
  return win;
}

module.exports = { createIslandWindow };
