// 专注钟与系统监控相关的 preload API。

function createFocusApi({ ipcRenderer }) {
  return {
    // 专注钟：胶囊、看板与简略卡片共用同一份状态。
    getFocus: () => ipcRenderer.invoke('focus:get'),
    startFocus: () => ipcRenderer.invoke('focus:start'),
    pauseFocus: () => ipcRenderer.invoke('focus:pause'),
    resumeFocus: () => ipcRenderer.invoke('focus:resume'),
    stopFocus: () => ipcRenderer.invoke('focus:stop'),
    onFocusState: (cb) => ipcRenderer.on('focus:state', (_e, value) => cb(value)),
    // 系统监控：内存 / CPU / 磁盘 / 开机时长。
    getSystemState: () => ipcRenderer.invoke('system:get'),
    onSystemState: (cb) => {
      const handler = (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE system:state ' + String((error && error.stack) || error));
        }
      };
      ipcRenderer.on('system:state', handler);
      return () => ipcRenderer.removeListener('system:state', handler);
    },
  };
}

module.exports = { createFocusApi };
