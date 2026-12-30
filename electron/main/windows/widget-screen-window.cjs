// 上屏小组件窗口：透明、无边框、置顶、固定尺寸，位置由主进程持久化。
// 只负责创建窗口；显示 / 隐藏 / 拖动保存都在 index.cjs 编排。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 标题栏高度：插件内容尺寸由 manifest 决定，窗口总高再加这一段。
const SCREEN_HEADER = 36;
const SCREEN_MIN_WIDTH = 240;
const SCREEN_MAX_WIDTH = 720;
const SCREEN_MIN_HEIGHT = 160;
const SCREEN_MAX_HEIGHT = 720;
const SCREEN_MARGIN = 24;

function createWidgetScreenWindow({ preload, indexPath, icon, bounds, alwaysOnTop, canShow }) {
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    show: false,
    alwaysOnTop: Boolean(alwaysOnTop),
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    title: 'miMoon 小组件',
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
  win.setAlwaysOnTop(Boolean(alwaysOnTop), 'floating');
  harden(win);
  win.loadFile(indexPath, { query: { window: 'widget-screen' } });
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    // 纯净模式在加载期间被打开时，自动恢复的上屏窗口先保持隐藏，等退出纯模式再显示。
    if (typeof canShow === 'function' && !canShow()) return;
    // 启动恢复与用户点「上屏」都不抢当前焦点。
    win.showInactive();
  });
  return win;
}

module.exports = {
  createWidgetScreenWindow,
  SCREEN_HEADER,
  SCREEN_MIN_WIDTH,
  SCREEN_MAX_WIDTH,
  SCREEN_MIN_HEIGHT,
  SCREEN_MAX_HEIGHT,
  SCREEN_MARGIN,
};
