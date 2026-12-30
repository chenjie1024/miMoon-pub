// 自动更新 IPC：窗口与设置页共用，所有调用都校验发送方。

function registerUpdateIpc(ipcMain, deps) {
  const {
    senderIs,
    getPanelWindow,
    getUpdateWindow,
    getUpdater,
    setDeferredVersion,
    openUpdateWindow,
    shell,
    updaterConfig,
    runtimePaths,
  } = deps;

  ipcMain.handle('update:get-state', (event) => {
    if (!senderIs(event, getUpdateWindow()) && !senderIs(event, getPanelWindow())) return null;
    const updater = getUpdater();
    return updater ? updater.getState() : null;
  });

  ipcMain.handle('update:check', async (event) => {
    if (!senderIs(event, getUpdateWindow()) && !senderIs(event, getPanelWindow())) return null;
    const updater = getUpdater();
    if (!updater) return null;
    return updater.check({ manual: true });
  });

  ipcMain.handle('update:download', (event) => {
    const updater = getUpdater();
    if (!senderIs(event, getUpdateWindow()) || !updater) return null;
    return updater.download();
  });

  ipcMain.handle('update:cancel-download', (event) => {
    const updater = getUpdater();
    if (!senderIs(event, getUpdateWindow()) || !updater) return null;
    return updater.cancelDownload();
  });

  ipcMain.handle('update:skip', (event) => {
    const updater = getUpdater();
    if (!senderIs(event, getUpdateWindow()) || !updater) return null;
    return updater.skip();
  });

  ipcMain.handle('update:install', (event) => {
    const updater = getUpdater();
    if (!senderIs(event, getUpdateWindow()) || !updater) return null;
    return updater.install();
  });

  // 下载完成后的“稍后安装”：取消排队中的自动安装，包继续留在本地。
  ipcMain.handle('update:postpone-install', (event) => {
    if (!senderIs(event, getUpdateWindow()) && !senderIs(event, getPanelWindow())) return null;
    const updater = getUpdater();
    return updater ? updater.postponeAutoInstall() : null;
  });

  ipcMain.handle('update:close-window', (event) => {
    const win = getUpdateWindow();
    if (!senderIs(event, win)) return { ok: false };
    const updater = getUpdater();
    const snapshot = updater ? updater.getState() : null;
    if (snapshot && snapshot.latest && snapshot.phase === 'available') {
      setDeferredVersion(snapshot.latest.version);
    }
    // 关闭窗口视为“稍后安装”：不能悄悄在后台把应用关掉重启。
    if (updater) updater.postponeAutoInstall();
    win.hide();
    return { ok: true };
  });

  ipcMain.on('update:open-window', (event) => {
    if (senderIs(event, getPanelWindow())) openUpdateWindow(false);
  });

  ipcMain.handle('update:open-page', (event) => {
    if (!senderIs(event, getUpdateWindow()) && !senderIs(event, getPanelWindow())) {
      return { ok: false };
    }
    shell.openExternal(updaterConfig.releasePage).catch(() => {});
    return { ok: true };
  });

  ipcMain.handle('update:open-log', (event) => {
    if (!senderIs(event, getUpdateWindow()) && !senderIs(event, getPanelWindow())) {
      return { ok: false };
    }
    shell.openPath(runtimePaths.logsDir()).catch(() => {});
    return { ok: true };
  });
}

module.exports = { registerUpdateIpc };
