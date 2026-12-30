// 快捷应用设置窗口：一级目录 / 应用快捷方式的独立编辑器。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

function createQuickAppsConfigWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: 820,
    height: 680,
    minWidth: 680,
    minHeight: 560,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    show: false,
    alwaysOnTop: false,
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
  harden(win);
  win.loadFile(indexPath, { query: { window: 'quick-apps-config' } });
  return win;
}

module.exports = { createQuickAppsConfigWindow };
