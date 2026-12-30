// 更新窗口：自绘的检查、下载与安装界面；置顶浮层，不抢焦点。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 创建更新窗口；卡片 520×620，窗口留 20px 透明边距。
function createUpdateWindow({ preload, indexPath, icon, width = 560, height = 660 }) {
  const win = new BrowserWindow({
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: true,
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
  win.loadFile(indexPath, { query: { window: 'update' } });
  return win;
}

module.exports = { createUpdateWindow };
