// 桌面日历小窗：透明、无边框、置顶，独立于主日历窗口。
// 只负责创建窗口；显示、位置持久化、穿透热区都在主进程 index.cjs 里编排。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 小窗尺寸按 7×6 紧凑月历定；改尺寸时要同步 calendar-desktop.css 的格子高度。
const CALENDAR_DESKTOP_WIDTH = 328;
const CALENDAR_DESKTOP_HEIGHT = 344;
const CALENDAR_DESKTOP_MARGIN = 24;
// 穿透后仍可交互的热区：右上角置顶 / 穿透 / 关闭三个按钮。
const CALENDAR_DESKTOP_HOT_WIDTH = 118;
const CALENDAR_DESKTOP_HOT_HEIGHT = 46;

// 创建桌面日历小窗；首次显示不抢焦点，避免打断用户当前操作。
function createCalendarDesktopWindow({ preload, indexPath, icon, bounds, alwaysOnTop, canShow }) {
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: CALENDAR_DESKTOP_WIDTH,
    height: CALENDAR_DESKTOP_HEIGHT,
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
    title: 'miMoon 桌面日历',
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
  win.loadFile(indexPath, { query: { window: 'calendar-desktop' } });
  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    if (typeof canShow === 'function' && !canShow()) return;
    win.showInactive();
  });
  return win;
}

module.exports = {
  createCalendarDesktopWindow,
  CALENDAR_DESKTOP_WIDTH,
  CALENDAR_DESKTOP_HEIGHT,
  CALENDAR_DESKTOP_MARGIN,
  CALENDAR_DESKTOP_HOT_WIDTH,
  CALENDAR_DESKTOP_HOT_HEIGHT,
};
