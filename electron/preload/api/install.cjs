// 安装向导与卸载窗口相关的 preload API。

function createInstallApi({ ipcRenderer }) {
  return {
    // 安装向导。
    getSetupState: () => ipcRenderer.invoke('setup:get-state'),
    chooseSetupDir: () => ipcRenderer.invoke('setup:choose-dir'),
    validateSetupDir: (dir) => ipcRenderer.invoke('setup:validate-dir', dir),
    listSetupDrives: () => ipcRenderer.invoke('setup:list-drives'),
    installMiMoon: (payload) => ipcRenderer.invoke('setup:install', payload),
    cancelSetupInstall: () => ipcRenderer.invoke('setup:cancel'),
    killRunningMiMoon: (pids) => ipcRenderer.invoke('setup:kill-running', pids),
    openInstalledMiMoon: () => ipcRenderer.invoke('setup:open-installed'),
    closeSetupWindow: () => ipcRenderer.invoke('setup:close'),
    onSetupProgress: (cb) => ipcRenderer.on('setup:progress', (_e, value) => cb(value)),
    // 卸载。
    getUninstallState: () => ipcRenderer.invoke('uninstall:get-state'),
    startUninstall: (payload) => ipcRenderer.invoke('uninstall:start', payload),
    cancelUninstall: () => ipcRenderer.invoke('uninstall:cancel'),
    closeUninstallWindow: () => ipcRenderer.invoke('uninstall:close'),
    onUninstallProgress: (cb) => ipcRenderer.on('uninstall:progress', (_e, value) => cb(value)),
  };
}

module.exports = { createInstallApi };
