// 便签窗口创建与安全加固。

const { BrowserWindow } = require('electron');

// 便签窗口不再绘制外阴影，窗口尺寸即便签尺寸，四周不保留透明投影内边距。
const NOTE_PAD = 0;
const NOTE_HEADER = 56;

// 禁用新窗口、页面跳转和内嵌 webview。
function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

// 创建透明无边框便签窗口。
function createNoteWindow({ preload, indexPath, icon, bounds, alwaysOnTop }) {
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: Boolean(alwaysOnTop),
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    title: 'miMoon 便签',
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
  win.loadFile(indexPath, { query: { window: 'note' } });
  return win;
}

module.exports = { createNoteWindow, NOTE_PAD, NOTE_HEADER };
