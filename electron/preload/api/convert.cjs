// 格式转换窗口相关的 preload API。

function createConvertApi({ ipcRenderer }) {
  return {
    // 格式转换：独立窗口，拖放文件后在本地完成转换。
    openConvert: () => ipcRenderer.send('convert:open'),
    getConvertState: () => ipcRenderer.invoke('convert:get-state'),
    convertInspect: (paths) => ipcRenderer.invoke('convert:inspect', paths),
    convertPickFiles: () => ipcRenderer.invoke('convert:pick-files'),
    convertPickFolder: () => ipcRenderer.invoke('convert:pick-folder'),
    convertStart: (payload) => ipcRenderer.invoke('convert:start', payload),
    convertCancel: () => ipcRenderer.invoke('convert:cancel'),
    convertUpdateSettings: (patch) => ipcRenderer.invoke('convert:update-settings', patch),
    convertOpenOutput: (filePath) => ipcRenderer.invoke('convert:open-output', filePath),
    convertReveal: (filePath) => ipcRenderer.invoke('convert:reveal', filePath),
    convertMinimize: () => ipcRenderer.send('convert:minimize'),
    convertClose: () => ipcRenderer.send('convert:close'),
    convertCodecResult: (payload) => ipcRenderer.send('convert:codec-result', payload),
    convertReady: () => ipcRenderer.send('convert:ready'),
    onConvertState: (cb) => ipcRenderer.on('convert:state', (_e, value) => cb(value)),
    onConvertCodecTask: (cb) => ipcRenderer.on('convert:codec-task', (_e, value) => cb(value)),
    onConvertFiles: (cb) => ipcRenderer.on('convert:files', (_e, value) => cb(value)),
  };
}

module.exports = { createConvertApi };
