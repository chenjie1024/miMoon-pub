// 本地搜索窗口：无边框透明浮层，Ctrl+K 时在鼠标所在显示器中部弹出。
// 页面只负责输入与结果展示；索引、文件打开和任务打开都由主进程处理。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

const SEARCH_W = 680;
const SEARCH_H = 580;

// 创建搜索窗口，页面加载完成前保持隐藏。
function createSearchWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: SEARCH_W,
    height: SEARCH_H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    title: '搜索',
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
  win.loadFile(indexPath, { query: { window: 'search' } });
  return win;
}

module.exports = { createSearchWindow, SEARCH_W, SEARCH_H };
