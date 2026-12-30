// 托盘自绘菜单窗口：无原生菜单预留的图标/勾选列，渲染层自行排版。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 窗口尺寸包含面板、左侧最多两级子菜单与四周 16px 的阴影留白；主面板宽 224。
// 224 + 两级 180 的菜单 + 两道 8px 间距 + 左右各 16px 留白。
// 高度随主面板行数变化：11 行 × 30 + 2 道分隔 × 11 + 内边距与边框 14 = 366，
// 加上下各约 16px 阴影留白取 400；增删主菜单项时需同步调整。
const TRAY_MENU_WIDTH = 632;
const TRAY_MENU_HEIGHT = 400;
const TRAY_MENU_MARGIN = 16;

// 创建透明无边框托盘菜单窗口。
function createTrayMenuWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: TRAY_MENU_WIDTH,
    height: TRAY_MENU_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    title: 'miMoon 菜单',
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
  win.loadFile(indexPath, { query: { window: 'tray-menu' } });
  return win;
}

module.exports = {
  createTrayMenuWindow,
  TRAY_MENU_WIDTH,
  TRAY_MENU_HEIGHT,
  TRAY_MENU_MARGIN,
};
