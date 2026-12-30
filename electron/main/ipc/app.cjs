// 应用信息、外部链接与退出 IPC。

function registerAppIpc(ipcMain, deps) {
  const {
    app,
    shell,
    senderIs,
    getPanelWindow,
    workbenchForSender,
    getNetworkWindow = () => null,
    externalLinkUrl,
  } = deps;

  ipcMain.handle('app:info', (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
    };
  });

  // 打开工作台任务或网络页里的外部链接，只接受已校验的 http(s)/mailto/tel。
  ipcMain.handle('app:open-external', async (event, raw) => {
    if (!workbenchForSender(event.sender) && !senderIs(event, getNetworkWindow())) return false;
    const target = externalLinkUrl(raw);
    if (!target) return false;
    try {
      await shell.openExternal(target);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.on('app:quit', (event) => {
    if (senderIs(event, getPanelWindow())) app.quit();
  });
}

module.exports = { registerAppIpc };
