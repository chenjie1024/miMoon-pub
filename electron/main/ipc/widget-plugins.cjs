// 小组件上屏窗口、插件目录与插件私有 KV IPC。

function registerWidgetPluginsIpc(ipcMain, deps) {
  const {
    widgetsForSender,
    widgetScreenForSender,
    widgetPluginHostForSender,
    widgetScreenPayload,
    hideWidgetScreen,
    openWidgetPluginFolder,
    getWidgetPluginRegistry,
    reloadWidgetPlugins,
    widgetSnapshot,
    createSampleWidgetPlugin,
    getWidgetStore,
    broadcastWidgetPluginData,
  } = deps;

  // 上屏窗口首次挂载读取实例、描述符与主题。
  ipcMain.handle('widget-screen:get', (event) => {
    const target = widgetScreenForSender(event.sender);
    if (!target) return null;
    return widgetScreenPayload(target.id);
  });

  // 上屏窗口的关闭按钮 / Esc。
  ipcMain.on('widget-screen:close', (event) => {
    const target = widgetScreenForSender(event.sender);
    if (!target) return;
    hideWidgetScreen(target.id);
  });

  // 插件目录、重新扫描与示例模板。
  ipcMain.handle('widget-plugins:open-folder', (event) => {
    if (!widgetsForSender(event.sender) && !widgetScreenForSender(event.sender)) {
      return { ok: false };
    }
    const opened = openWidgetPluginFolder();
    const registry = getWidgetPluginRegistry();
    return { ok: opened, path: registry ? registry.root : '' };
  });

  ipcMain.handle('widget-plugins:reload', (event) => {
    if (!widgetsForSender(event.sender) && !widgetScreenForSender(event.sender)) return null;
    if (!reloadWidgetPlugins()) return { ...widgetSnapshot(), error: 'registry' };
    return widgetSnapshot();
  });

  ipcMain.handle('widget-plugins:create-sample', (event) => {
    if (!widgetsForSender(event.sender)) return null;
    const result = createSampleWidgetPlugin();
    return { ...widgetSnapshot(), sample: result };
  });

  // 插件私有 KV：只允许可信宿主窗口，存储层再做插件类型与配额校验。
  ipcMain.handle('widgets:plugin-data-get', (event, id) => {
    if (!widgetPluginHostForSender(event)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ok: false, error: 'store' };
    return { ok: true, data: widgetStore.getPluginData(id) };
  });

  ipcMain.handle('widgets:plugin-data-set', (event, payload) => {
    if (!widgetPluginHostForSender(event)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ok: false, error: 'store' };
    const result = widgetStore.setPluginData(
      payload && payload.id,
      payload && payload.key,
      payload && payload.value
    );
    if (result.ok) broadcastWidgetPluginData(payload && payload.id);
    return result;
  });

  ipcMain.handle('widgets:plugin-data-remove', (event, payload) => {
    if (!widgetPluginHostForSender(event)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ok: false, error: 'store' };
    const result = widgetStore.removePluginData(payload && payload.id, payload && payload.key);
    if (result.ok) broadcastWidgetPluginData(payload && payload.id);
    return result;
  });
}

module.exports = { registerWidgetPluginsIpc };
