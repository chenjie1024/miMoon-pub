// 本地文件搜索窗口相关的 preload API。

function createSearchApi({ ipcRenderer }) {
  return {
    // 本地文件搜索：小球 / 工作台 / 设置页呼出独立搜索窗。
    openSearch: () => ipcRenderer.send('search:open'),
    closeSearch: () => ipcRenderer.send('search:close'),
    searchReady: () => ipcRenderer.send('search:ready'),
    getSearchState: () => ipcRenderer.invoke('search:get-state'),
    searchQuery: (text) => ipcRenderer.invoke('search:query', { text }),
    openSearchFile: (filePath, reveal) =>
      ipcRenderer.invoke('search:open-file', { path: filePath, reveal: Boolean(reveal) }),
    openSearchApp: (appId) => ipcRenderer.invoke('search:open-app', { id: appId }),
    openSearchTask: (taskId) => ipcRenderer.invoke('search:open-task', taskId),
    runSearchAction: (action) => ipcRenderer.invoke('search:action', action),
    pickSearchRoot: () => ipcRenderer.invoke('search:pick-root'),
    rebuildSearchIndex: () => ipcRenderer.invoke('search:rebuild'),
    onSearchStatus: (cb) => ipcRenderer.on('search:status', (_e, value) => cb(value)),
    onSearchPrefill: (cb) =>
      ipcRenderer.on('search:prefill', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE search:prefill ' + String((error && error.stack) || error));
        }
      }),
    onSearchShow: (cb) => ipcRenderer.on('search:show', () => cb()),
    onSearchHide: (cb) => ipcRenderer.on('search:hide', () => cb()),
  };
}

module.exports = { createSearchApi };
