// 快捷应用桌面窗口：可缩放、可置顶的独立应用启动器。
// 尺寸由组件配置保存；位置沿用 widgets 表的 screen_x/screen_y。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

const HEADER = 38;

function createQuickAppsWindow({
  preload,
  indexPath,
  icon,
  bounds,
  topmost = true,
}) {
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 360,
    minHeight: 260 + HEADER,
    maxWidth: 720,
    maxHeight: 720 + HEADER,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    show: false,
    alwaysOnTop: Boolean(topmost),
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
  win.setAlwaysOnTop(Boolean(topmost), 'floating');
  harden(win);
  win.loadFile(indexPath, { query: { window: 'quick-apps' } });
  return win;
}

module.exports = { createQuickAppsWindow, QUICK_APPS_HEADER: HEADER };
