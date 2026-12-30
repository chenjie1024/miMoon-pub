// 自动更新窗口相关的 preload API。

function createUpdateApi({ ipcRenderer }) {
  return {
    getUpdateState: () => ipcRenderer.invoke('update:get-state'),
    checkForUpdates: () => ipcRenderer.invoke('update:check'),
    downloadUpdate: () => ipcRenderer.invoke('update:download'),
    cancelUpdateDownload: () => ipcRenderer.invoke('update:cancel-download'),
    installUpdate: () => ipcRenderer.invoke('update:install'),
    postponeUpdateInstall: () => ipcRenderer.invoke('update:postpone-install'),
    skipUpdate: () => ipcRenderer.invoke('update:skip'),
    openUpdateWindow: () => ipcRenderer.send('update:open-window'),
    closeUpdateWindow: () => ipcRenderer.invoke('update:close-window'),
    openUpdatePage: () => ipcRenderer.invoke('update:open-page'),
    openUpdateLog: () => ipcRenderer.invoke('update:open-log'),
    onUpdateState: (cb) => ipcRenderer.on('update:state', (_e, value) => cb(value)),
  };
}

module.exports = { createUpdateApi };
