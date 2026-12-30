// 工作台任务、导入导出与窗口相关 preload API。

function createWorkbenchApi({ ipcRenderer }) {
  return {
    openWorkbench: () => ipcRenderer.send('workbench:open'),
    openQuickCreate: () => ipcRenderer.send('workbench:quick-create'),
    onWorkbenchQuickCreate: (cb) => ipcRenderer.on('workbench:quick-create', () => cb()),
    takePendingWorkbenchQuickCreate: () =>
      ipcRenderer.invoke('workbench:take-pending-quick-create'),
    getWorkbench: () => ipcRenderer.invoke('workbench:get'),
    updateWorkbench: (state) => ipcRenderer.invoke('workbench:update', state),
    // 任务导出/导入：导出写 JSON 备份；导入分两步，先选文件拿 token，再确认合并或替换。
    exportWorkbenchTasks: () => ipcRenderer.invoke('workbench:export'),
    pickWorkbenchImport: () => ipcRenderer.invoke('workbench:import-pick'),
    applyWorkbenchImport: (payload) => ipcRenderer.invoke('workbench:import-apply', payload),
    addWorkbenchTask: (payload) => ipcRenderer.invoke('workbench:task-add', payload),
    getWorkbenchWindowState: () => ipcRenderer.invoke('workbench:window-state'),
    minimizeWorkbench: () => ipcRenderer.send('workbench:minimize'),
    toggleWorkbenchMaximize: () => ipcRenderer.send('workbench:toggle-maximize'),
    closeWorkbench: () => ipcRenderer.send('workbench:close'),
    onWorkbenchWindowState: (cb) => ipcRenderer.on('workbench:state', (_e, value) => cb(value)),
    onWorkbenchTaskPatch: (cb) => ipcRenderer.on('workbench:task-patch', (_e, value) => cb(value)),
    onWorkbenchTaskCreated: (cb) =>
      ipcRenderer.on('workbench:task-created', (_e, value) => cb(value)),
    onWorkbenchOpenTask: (cb) => ipcRenderer.on('workbench:open-task', (_e, value) => cb(value)),
    takePendingWorkbenchTask: () => ipcRenderer.invoke('workbench:take-pending-task'),
  };
}

module.exports = { createWorkbenchApi };
