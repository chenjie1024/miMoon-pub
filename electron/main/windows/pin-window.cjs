// 贴图窗口：透明无边框，仅显示一张截图；拖动、缩放与透明度由主进程改窗口属性。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 创建一张贴图窗口，尺寸即图片尺寸（DIP）。
function createPinWindow({ preload, indexPath, icon, bounds }) {
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    title: 'miMoon 贴图',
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
  win.loadFile(indexPath, { query: { window: 'pin' } });
  return win;
}

module.exports = { createPinWindow };
