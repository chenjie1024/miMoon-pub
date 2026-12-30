// 灵动岛“一句话记下”相关的 preload API。

function createQuickAddApi({ ipcRenderer }) {
  return {
    // 一句话记下：点击胶囊时间区域展开输入条。
    toggleQuickAdd: () => ipcRenderer.send('island:quick-add-toggle'),
    getQuickAdd: () => ipcRenderer.invoke('quick-add:get'),
    submitQuickAdd: (text) => ipcRenderer.invoke('quick-add:submit', text),
    closeQuickAdd: () => ipcRenderer.send('quick-add:close'),
    onQuickAddState: (cb) =>
      ipcRenderer.on('quick-add:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE quick-add:state ' + String((error && error.stack) || error));
        }
      }),
  };
}

module.exports = { createQuickAddApi };
