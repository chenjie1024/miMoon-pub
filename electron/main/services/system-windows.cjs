// 与托盘/启动参数相关的系统级小窗口：关于对话框与卸载窗口。
// 卸载窗口与控制器状态封装在模块内，入口只保留一次调用。

function createSystemWindows({
  app,
  dialog,
  nativeImage,
  ipcMain,
  preload,
  indexPath,
  icon,
  iconPath,
}) {
  let uninstallWin = null;
  let uninstallController = null;

  // 显示 miMoon 关于信息。
  function showAbout() {
    const aboutIcon = nativeImage.createFromPath(iconPath);
    dialog
      .showMessageBox({
        type: 'info',
        title: '关于 miMoon',
        message: 'miMoon',
        detail: `版本 ${app.getVersion()}\n本地优先的桌面 TODO 工作台\n作者：星晞\nElectron ${process.versions.electron}`,
        buttons: ['好'],
        noLink: true,
        icon: aboutIcon.isEmpty() ? undefined : aboutIcon,
      })
      .catch(console.error);
  }

  // 打开卸载窗口；缺少卸载模块时给出提示而不阻断应用启动。
  function openUninstallWindow() {
    let createUninstallWindow;
    let createUninstallController;
    try {
      ({ createUninstallWindow } = require('../windows/uninstall-window.cjs'));
      ({ createUninstallController } = require('./uninstall/controller.cjs'));
    } catch (error) {
      dialog
        .showMessageBox({
          type: 'warning',
          title: '卸载组件缺失',
          message: '当前版本缺少卸载模块，暂时无法打开卸载窗口。',
          detail: String((error && error.message) || error || ''),
          buttons: ['好'],
          noLink: true,
        })
        .catch(console.error);
      return;
    }
    if (uninstallWin && !uninstallWin.isDestroyed()) {
      uninstallWin.show();
      uninstallWin.focus();
      return;
    }
    if (!uninstallController) {
      uninstallController = createUninstallController({
        app,
        ipcMain,
        getWindow: () => uninstallWin,
      });
      uninstallController.register();
    }
    uninstallWin = createUninstallWindow({ preload, indexPath, icon });
    uninstallWin.once('ready-to-show', () => {
      if (uninstallWin && !uninstallWin.isDestroyed()) {
        uninstallWin.show();
        uninstallWin.focus();
      }
    });
    uninstallWin.on('closed', () => {
      uninstallWin = null;
    });
  }

  return { showAbout, openUninstallWindow };
}

module.exports = { createSystemWindows };
