// 贴图右键菜单窗口：与托盘菜单同一套自绘紧凑样式，点击外部或 Esc 关闭。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 窗口尺寸包含四周 16px 的阴影留白；主面板宽 200。
const PIN_MENU_WIDTH = 232;
const PIN_MENU_HEIGHT = 306;
const PIN_MENU_MARGIN = 16;

// 创建透明无边框的贴图菜单窗口。
function createPinMenuWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: PIN_MENU_WIDTH,
    height: PIN_MENU_HEIGHT,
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
    title: 'miMoon 贴图菜单',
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
  win.loadFile(indexPath, { query: { window: 'pin-menu' } });
  return win;
}

module.exports = {
  createPinMenuWindow,
  PIN_MENU_WIDTH,
  PIN_MENU_HEIGHT,
  PIN_MENU_MARGIN,
};
