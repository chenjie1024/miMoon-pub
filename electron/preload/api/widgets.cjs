// 小工具看板、插件、在线组件仓库与插件私有数据相关的 preload API。

function createWidgetsApi({ ipcRenderer }) {
  return {
    // 小工具窗口。
    openWidgets: () => ipcRenderer.send('widgets:open'),
    getWidgets: () => ipcRenderer.invoke('widgets:get'),
    addWidget: (payload) => ipcRenderer.invoke('widgets:add', payload),
    updateWidget: (id, config) => ipcRenderer.invoke('widgets:update', { id, config }),
    setWidgetIsland: (id, onIsland) => ipcRenderer.invoke('widgets:island', { id, onIsland }),
    // 手工微调今天的到岗时间，同时写入口粮计时器与牛马倒计时。
    setWorkClock: (payload) => ipcRenderer.invoke('widgets:flex-clock', payload),
    removeWidget: (id) => ipcRenderer.invoke('widgets:remove', id),
    getWidgetsWindowState: () => ipcRenderer.invoke('widgets:window-state'),
    minimizeWidgets: () => ipcRenderer.send('widgets:minimize'),
    toggleWidgetsMaximize: () => ipcRenderer.send('widgets:toggle-maximize'),
    closeWidgets: () => ipcRenderer.send('widgets:close'),
    onWidgetsWindowState: (cb) => ipcRenderer.on('widgets:state', (_e, value) => cb(value)),
    onWidgetsChanged: (cb) => ipcRenderer.on('widgets:changed', (_e, value) => cb(value)),
    onWidgetsAppearance: (cb) => ipcRenderer.on('widgets:appearance', (_e, value) => cb(value)),
    // 小组件插件：上屏窗口、插件目录与按实例隔离的私有 KV。
    setWidgetScreen: (id, onScreen) => ipcRenderer.invoke('widgets:screen', { id, onScreen }),
    getWidgetScreen: () => ipcRenderer.invoke('widget-screen:get'),
    closeWidgetScreen: () => ipcRenderer.send('widget-screen:close'),
    onWidgetScreenState: (cb) =>
      ipcRenderer.on('widget-screen:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE widget-screen:state ' + String((error && error.stack) || error));
        }
      }),
    openWidgetPluginFolder: () => ipcRenderer.invoke('widget-plugins:open-folder'),
    reloadWidgetPlugins: () => ipcRenderer.invoke('widget-plugins:reload'),
    createSampleWidgetPlugin: () => ipcRenderer.invoke('widget-plugins:create-sample'),
    // 在线组件仓库：官方库 + 个人库双源、预览、安装/删除与发布。
    getWidgetRepo: () => ipcRenderer.invoke('widget-repo:get'),
    refreshWidgetRepo: (repoId) => ipcRenderer.invoke('widget-repo:refresh', { repoId }),
    saveWidgetRepoConfig: (config) => ipcRenderer.invoke('widget-repo:config-save', { config }),
    testWidgetRepoCredentials: () => ipcRenderer.invoke('widget-repo:credentials-test'),
    previewWidgetRepoPlugin: (repoId, id) =>
      ipcRenderer.invoke('widget-repo:preview', { repoId, id }),
    closeWidgetRepoPreview: () => ipcRenderer.invoke('widget-repo:preview-close'),
    installWidgetRepoPlugin: (repoId, id, options) =>
      ipcRenderer.invoke('widget-repo:install', {
        repoId,
        id,
        overwriteLocal: Boolean(options && options.overwriteLocal),
        switchSource: Boolean(options && options.switchSource),
      }),
    deleteWidgetPlugin: (id, removeInstances) =>
      ipcRenderer.invoke('widget-repo:delete', { id, removeInstances: Boolean(removeInstances) }),
    beginWidgetRepoPublish: () => ipcRenderer.invoke('widget-repo:publish-begin'),
    commitWidgetRepoPublish: (token, options) =>
      ipcRenderer.invoke('widget-repo:publish-commit', {
        token,
        allowForeign: Boolean(options && options.allowForeign),
      }),
    cancelWidgetRepoPublish: (token) => ipcRenderer.invoke('widget-repo:publish-cancel', { token }),
    exportWidgetDevKit: () => ipcRenderer.invoke('widget-repo:dev-kit-export'),
    copyWidgetDevPrompt: () => ipcRenderer.invoke('widget-repo:dev-prompt-copy'),
    onWidgetRepoProgress: (cb) => {
      const handler = (_event, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE widget-repo:progress ' + String((error && error.stack) || error));
        }
      };
      ipcRenderer.on('widget-repo:progress', handler);
      return () => ipcRenderer.removeListener('widget-repo:progress', handler);
    },
    onWidgetRepoState: (cb) => {
      const handler = (_event, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE widget-repo:state ' + String((error && error.stack) || error));
        }
      };
      ipcRenderer.on('widget-repo:state', handler);
      return () => ipcRenderer.removeListener('widget-repo:state', handler);
    },
    getWidgetPluginData: (id) => ipcRenderer.invoke('widgets:plugin-data-get', id),
    setWidgetPluginData: (id, key, value) =>
      ipcRenderer.invoke('widgets:plugin-data-set', { id, key, value }),
    removeWidgetPluginData: (id, key) =>
      ipcRenderer.invoke('widgets:plugin-data-remove', { id, key }),
    onWidgetPluginData: (cb) => {
      const handler = (_event, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error(
            'BRIDGE widgets:plugin-data-changed ' + String((error && error.stack) || error)
          );
        }
      };
      ipcRenderer.on('widgets:plugin-data-changed', handler);
      return () => ipcRenderer.removeListener('widgets:plugin-data-changed', handler);
    },
  };
}

module.exports = { createWidgetsApi };
