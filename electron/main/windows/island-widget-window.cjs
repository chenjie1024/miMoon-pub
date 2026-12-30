// 上岛小工具简略窗口：点击胶囊上的小工具后展开，展示该工具的紧凑视图。
// 透明置顶、可交互；位置由主进程按胶囊实时计算。

const { BrowserWindow } = require('electron');
const {
  ISLAND_WIDGET_CARD_W,
  ISLAND_WIDGET_CARD_H,
  ISLAND_WIDGET_PAD,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

function createIslandWidgetWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: ISLAND_WIDGET_CARD_W + ISLAND_WIDGET_PAD * 2,
    height: ISLAND_WIDGET_CARD_H + ISLAND_WIDGET_PAD * 2,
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
  win.loadFile(indexPath, { query: { window: 'island-widget' } });
  return win;
}

module.exports = { createIslandWidgetWindow };
