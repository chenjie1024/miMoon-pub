// 快捷应用桌面窗口与配置窗口相关的 preload API。

function createQuickAppsApi({ ipcRenderer }) {
  return {
    getQuickApps: () => ipcRenderer.invoke('quick-apps:get'),
    openQuickApp: (widgetId, appId) => ipcRenderer.invoke('quick-apps:open', { widgetId, appId }),
    openQuickAppsConfig: (id) => ipcRenderer.invoke('quick-apps:open-config', { id }),
    getQuickAppsConfig: () => ipcRenderer.invoke('quick-apps:config-get'),
    saveQuickAppsConfig: (config) => ipcRenderer.invoke('quick-apps:config-save', { config }),
    searchQuickApps: (text) => ipcRenderer.invoke('quick-apps:search', { text }),
    pickQuickApp: () => ipcRenderer.invoke('quick-apps:pick'),
    setQuickAppsTopmost: (value) => ipcRenderer.invoke('quick-apps:topmost', Boolean(value)),
    resizeQuickApps: (width, height) => ipcRenderer.invoke('quick-apps:resize', { width, height }),
    closeQuickApps: () => ipcRenderer.send('quick-apps:close'),
    closeQuickAppsConfig: () => ipcRenderer.send('quick-apps:config-close'),
    onQuickAppsState: (cb) => {
      const listener = (_e, value) => cb(value);
      ipcRenderer.on('quick-apps:state', listener);
      return () => ipcRenderer.removeListener('quick-apps:state', listener);
    },
    onQuickAppsConfigChanged: (cb) => {
      const listener = (_e, value) => cb(value);
      ipcRenderer.on('quick-apps:config-changed', listener);
      return () => ipcRenderer.removeListener('quick-apps:config-changed', listener);
    },
  };
}

module.exports = { createQuickAppsApi };
