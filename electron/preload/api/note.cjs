// 独立任务便签窗口相关的 preload API。

function createNoteApi({ ipcRenderer }) {
  return {
    getNoteState: () => ipcRenderer.invoke('note:get'),
    pinNoteTask: (taskId) => ipcRenderer.invoke('note:pin', taskId),
    unpinNoteTask: (taskId) => ipcRenderer.invoke('note:unpin', taskId),
    updateNoteSettings: (patch) => ipcRenderer.invoke('note:settings', patch),
    setNoteTaskStatus: (taskId, columnId) =>
      ipcRenderer.invoke('note:task-status', { taskId, columnId }),
    setNoteSubtaskStatus: (taskId, subtaskId, status) =>
      ipcRenderer.invoke('note:subtask-status', { taskId, subtaskId, status }),
    createNoteTask: (payload) => ipcRenderer.invoke('note:create-task', payload),
    setNoteWindow: (patch) => ipcRenderer.invoke('note:window', patch),
    openNote: () => ipcRenderer.send('note:open'),
    closeNote: () => ipcRenderer.send('note:close'),
    openNoteTask: (taskId) => ipcRenderer.invoke('note:open-task', taskId),
    onNoteChanged: (cb) => ipcRenderer.on('note:changed', (_e, value) => cb(value)),
    onNoteFocus: (cb) => ipcRenderer.on('note:focus', (_e, value) => cb(value)),
  };
}

module.exports = { createNoteApi };
