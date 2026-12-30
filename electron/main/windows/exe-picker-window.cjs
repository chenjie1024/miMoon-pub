// 运行中程序 / 窗口选择窗口：作为设置面板的子窗口（modal）复用给
// “消息 → 选择程序”“自动避让 → 自定义程序”。窗口模式用更大的尺寸承载缩略图网格。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

const PICKER_W = 460;
const PICKER_H = 540;
const WINDOW_PICKER_W = 780;
const WINDOW_PICKER_H = 640;

// 创建运行中程序选择窗口。
function createExePickerWindow({ preload, indexPath, icon, parent, width, height }) {
  const win = new BrowserWindow({
    width: width || PICKER_W,
    height: height || PICKER_H,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    parent: parent || undefined,
    modal: Boolean(parent),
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
  win.loadFile(indexPath, { query: { window: 'exe-picker' } });
  return win;
}

module.exports = { createExePickerWindow, PICKER_W, PICKER_H, WINDOW_PICKER_W, WINDOW_PICKER_H };
