// 正在播放 / 歌词卡片：锚定在灵动岛旁的透明小窗。
// 只创建窗口；显示、关闭、拖动与位置计算都在 index.cjs 和 window-layout.cjs。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

const NOW_PLAYING_CARD_W = 340;
const NOW_PLAYING_CARD_H = 320;
const NOW_PLAYING_PAD = 16;
const NOW_PLAYING_GAP = 18;
const NOW_PLAYING_WINDOW_W = NOW_PLAYING_CARD_W + NOW_PLAYING_PAD * 2;
const NOW_PLAYING_WINDOW_H = NOW_PLAYING_CARD_H + NOW_PLAYING_PAD * 2;

function createNowPlayingWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: NOW_PLAYING_WINDOW_W,
    height: NOW_PLAYING_WINDOW_H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    title: 'miMoon 正在播放',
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
  win.setAlwaysOnTop(true, 'floating');
  harden(win);
  win.loadFile(indexPath, { query: { window: 'now-playing' } });
  return win;
}

module.exports = {
  createNowPlayingWindow,
  NOW_PLAYING_CARD_W,
  NOW_PLAYING_CARD_H,
  NOW_PLAYING_PAD,
  NOW_PLAYING_GAP,
  NOW_PLAYING_WINDOW_W,
  NOW_PLAYING_WINDOW_H,
};
