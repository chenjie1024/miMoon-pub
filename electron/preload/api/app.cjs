// 应用壳与设置、托盘相关的 preload API。

function createAppApi({ ipcRenderer, webUtils }) {
  return {
    getSettings: () => ipcRenderer.invoke('settings:get'),
    updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
    getAppInfo: () => ipcRenderer.invoke('app:info'),
    // 打开任务内容里的外部链接（主进程再校验协议与发送方）。
    openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
    openSettings: () => ipcRenderer.send('settings:open'),
    closeSettings: () => ipcRenderer.send('settings:close'),
    settingsClosed: () => ipcRenderer.send('settings:closed'),
    onSettings: (cb) => ipcRenderer.on('settings:changed', (_e, value) => cb(value)),
    onSettingsEnter: (cb) => ipcRenderer.on('settings:enter', (_e, value) => cb(value)),
    onSettingsLeave: (cb) => ipcRenderer.on('settings:leave', () => cb()),
    // 拖放 File 在 Electron 32+ 不再带 path，必须通过 webUtils 取本地路径。
    getPathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
    // 自绘托盘菜单。
    getTrayMenuState: () => ipcRenderer.invoke('tray-menu:get'),
    trayMenuAction: (action) => ipcRenderer.invoke('tray-menu:action', action),
    closeTrayMenu: () => ipcRenderer.send('tray-menu:close'),
    onTrayMenuState: (cb) => ipcRenderer.on('tray-menu:state', (_e, value) => cb(value)),
    quit: () => ipcRenderer.send('app:quit'),
  };
}

module.exports = { createAppApi };
