// 独立卸载模式：应用未运行时由“应用和功能”或 --uninstall 启动。
// 仅创建卸载窗口，不初始化悬浮球、托盘、数据库与更新。

const path = require('path');
const { app, ipcMain } = require('electron');
const { createUninstallWindow } = require('../windows/uninstall-window.cjs');
const { createUninstallController } = require('../services/uninstall/controller.cjs');
const paths = require('../services/runtime/paths.cjs');

// 启动卸载模式。
function start(context = {}) {
  const preload = context.preload;
  const indexPath = context.indexPath;
  const icon = context.icon;

  app.setName('miMoon');
  app.setAppUserModelId('com.xingxi.mimoon');
  // 卸载窗口不读写真实用户配置，避免与正在运行的实例争用 Chromium profile。
  app.setPath('userData', path.join(paths.localDataDir(), 'uninstall-runtime'));

  let win = null;

  app.whenReady().then(() => {
    const controller = createUninstallController({
      app,
      ipcMain,
      getWindow: () => win,
    });
    controller.register();

    win = createUninstallWindow({ preload, indexPath, icon });
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });
    win.on('closed', () => {
      win = null;
      app.quit();
    });
  });

  app.on('window-all-closed', () => app.quit());
}

module.exports = { start };
