// 在线组件仓库 IPC：双源浏览、预览、安装/更新/删除与发布。

function registerWidgetRepoIpc(ipcMain, deps) {
  const {
    widgetsForSender,
    getWidgetRepoService,
    getWidgetsWindow,
    getWidgetStore,
    broadcastWidgetsChanged,
    dialog,
    clipboard,
    exportWidgetDevKit,
    widgetDevPrompt,
  } = deps;

  ipcMain.handle('widget-repo:get', (event) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.getSnapshot();
  });

  ipcMain.handle('widget-repo:refresh', async (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.refresh((payload && payload.repoId) || 'all');
  });

  ipcMain.handle('widget-repo:config-save', async (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.saveConfig(payload && payload.config ? payload.config : payload);
  });

  ipcMain.handle('widget-repo:credentials-test', async (event) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.testCredentials();
  });

  ipcMain.handle('widget-repo:preview', async (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.preview({
      repoId: payload && payload.repoId,
      id: payload && payload.id,
    });
  });

  ipcMain.handle('widget-repo:preview-close', (event) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    service.closePreview();
    return { ok: true };
  });

  ipcMain.handle('widget-repo:install', async (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    const result = await service.install({
      repoId: payload && payload.repoId,
      id: payload && payload.id,
      overwriteLocal: payload && payload.overwriteLocal === true,
      switchSource: payload && payload.switchSource === true,
    });
    if (result && result.ok) broadcastWidgetsChanged();
    return result;
  });

  ipcMain.handle('widget-repo:delete', async (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    const id = String((payload && payload.id) || '');
    const result = await service.delete({ id });
    const widgetStore = getWidgetStore();
    if (result && result.ok && payload && payload.removeInstances === true && widgetStore) {
      const targets = widgetStore.get().widgets.filter((widget) => widget.type === id);
      for (const widget of targets) widgetStore.remove(widget.id);
      if (targets.length) {
        widgetStore.save();
        broadcastWidgetsChanged();
      }
    }
    return result;
  });

  ipcMain.handle('widget-repo:publish-begin', async (event) => {
    const service = getWidgetRepoService();
    const win = getWidgetsWindow();
    if (!widgetsForSender(event.sender) || !service || !win) return null;
    const picked = await dialog.showOpenDialog(win, {
      title: '选择插件文件夹（整个文件夹会被打包）',
      buttonLabel: '选择文件夹',
      properties: ['openDirectory'],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) {
      return { ok: false, error: 'cancelled' };
    }
    return service.beginPublish(picked.filePaths[0]);
  });

  ipcMain.handle('widget-repo:publish-commit', async (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.commitPublish(payload && payload.token, {
      allowForeign: payload && payload.allowForeign === true,
    });
  });

  ipcMain.handle('widget-repo:publish-cancel', (event, payload) => {
    const service = getWidgetRepoService();
    if (!widgetsForSender(event.sender) || !service) return null;
    return service.cancelPublish(payload && payload.token);
  });

  ipcMain.handle('widget-repo:dev-kit-export', async (event) => {
    const win = getWidgetsWindow();
    if (!widgetsForSender(event.sender) || !win) return null;
    const picked = await dialog.showOpenDialog(win, {
      title: '选择开发包导出目录',
      buttonLabel: '导出到此处',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) {
      return { ok: false, error: 'cancelled' };
    }
    return exportWidgetDevKit(picked.filePaths[0]);
  });

  ipcMain.handle('widget-repo:dev-prompt-copy', (event) => {
    if (!widgetsForSender(event.sender)) return null;
    clipboard.writeText(widgetDevPrompt());
    return { ok: true };
  });
}

module.exports = { registerWidgetRepoIpc };
