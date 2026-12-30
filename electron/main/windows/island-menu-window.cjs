// 上岛小工具右键菜单：自绘玻璃菜单窗口，锚定被右键的 chip。
// 透明置顶、可聚焦；位置由主进程按胶囊与 chip 矩形计算。

const { BrowserWindow } = require('electron');
const {
  ISLAND_MENU_CARD_W,
  ISLAND_MENU_CARD_H,
  ISLAND_MENU_PAD,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

function createIslandMenuWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: ISLAND_MENU_CARD_W + ISLAND_MENU_PAD * 2,
    height: ISLAND_MENU_CARD_H + ISLAND_MENU_PAD * 2,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: true,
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
  win.setAlwaysOnTop(true, 'floating');
  harden(win);
  win.loadFile(indexPath, { query: { window: 'island-menu' } });
  return win;
}

module.exports = { createIslandMenuWindow };
