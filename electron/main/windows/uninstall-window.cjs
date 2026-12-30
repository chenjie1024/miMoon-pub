// 卸载窗口：自绘确认页，不依赖系统安装器的卸载界面。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 创建卸载窗口；卡片 480×420，窗口留 20px 透明边距。
function createUninstallWindow({ preload, indexPath, icon, width = 520, height = 460 }) {
  const win = new BrowserWindow({
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: false,
    skipTaskbar: false,
    hasShadow: false,
    focusable: true,
    center: true,
    icon,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  harden(win);
  win.loadFile(indexPath, { query: { window: 'uninstall' } });
  return win;
}

module.exports = { createUninstallWindow };
