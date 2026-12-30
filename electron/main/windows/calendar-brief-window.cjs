// 日历简要面板窗口：胶囊下方展开的日期 / 节日 / 日程卡片。
// 窗口为透明置顶卡片，内部由 calendar-brief 视图渲染；位置由主进程按胶囊实时计算。

const { BrowserWindow } = require('electron');
const {
  CALENDAR_BRIEF_CARD_W,
  CALENDAR_BRIEF_CARD_H,
  CALENDAR_BRIEF_PAD,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

// 创建可交互的日历简要面板窗口。
function createCalendarBriefWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: CALENDAR_BRIEF_CARD_W + CALENDAR_BRIEF_PAD * 2,
    height: CALENDAR_BRIEF_CARD_H + CALENDAR_BRIEF_PAD * 2,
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
  win.loadFile(indexPath, { query: { window: 'calendar-brief' } });
  return win;
}

module.exports = { createCalendarBriefWindow };
