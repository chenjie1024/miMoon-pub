// 一句话记下：点击胶囊时间区域后，在胶囊下方展开的输入条。
// 透明置顶、可交互、需要键盘焦点；位置由主进程按胶囊实时计算。

const { BrowserWindow } = require('electron');
const {
  QUICK_ADD_CARD_W,
  QUICK_ADD_CARD_H,
  QUICK_ADD_PAD,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

function createQuickAddWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: QUICK_ADD_CARD_W + QUICK_ADD_PAD * 2,
    height: QUICK_ADD_CARD_H + QUICK_ADD_PAD * 2,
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
  win.loadFile(indexPath, { query: { window: 'quick-add' } });
  return win;
}

module.exports = { createQuickAddWindow };
