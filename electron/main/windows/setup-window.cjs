// 安装窗口：自绘安装向导，不经过 NSIS。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 创建安装窗口；尺寸与渲染层的 560×660 卡片保持一致。
function createSetupWindow({ preload, indexPath, icon, width = 560, height = 660 }) {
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
  win.loadFile(indexPath, { query: { window: 'setup' } });
  return win;
}

module.exports = { createSetupWindow };
