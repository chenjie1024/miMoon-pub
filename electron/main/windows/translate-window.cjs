// 划词翻译窗口：平时是 44×44 的小球，点开后原地展开成结果面板。
// 不抢焦点（除了填凭据时），避免把用户正在读的页面弄丢焦点。

const { BrowserWindow } = require('electron');
const {
  TRANSLATE_BALL_SIZE,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

// 创建翻译窗口：默认就是小球大小，真正展开成面板时再放大。
// 反过来（用大窗口缩成小球）在部分 Windows/Electron 组合上会被忽略，导致球落在窗口中心。
function createTranslateWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: TRANSLATE_BALL_SIZE,
    height: TRANSLATE_BALL_SIZE,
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
    focusable: false,
    title: '翻译',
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
  win.loadFile(indexPath, { query: { window: 'translate' } });
  return win;
}

module.exports = { createTranslateWindow };
