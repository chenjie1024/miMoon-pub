// 灵动岛通知、应用消息球与运行中程序选择窗口相关的 preload API。

function createNotificationsApi({ ipcRenderer }) {
  return {
    // 灵动岛通知。
    onNotice: (cb) => ipcRenderer.on('notice:show', (_e, value) => cb(value)),
    onNoticeSecondary: (cb) => ipcRenderer.on('notice:show-secondary', (_e, value) => cb(value)),
    onNoticeHide: (cb) => ipcRenderer.on('notice:hide', (_e, value) => cb(value)),
    noticeClosed: (payload) => ipcRenderer.send('notice:closed', payload),
    noticeReady: () => ipcRenderer.send('notice:ready'),
    setNoticeHitRect: (rect) => ipcRenderer.send('notice:hit-rect', rect),
    getNoticeState: () => ipcRenderer.invoke('notice:get-state'),
    onNoticeState: (cb) => ipcRenderer.on('notice:state', (_e, value) => cb(value)),
    // 消息球：应用扫描、设置状态与消息窗口动作。
    getMessageState: () => ipcRenderer.invoke('message:get-state'),
    scanMessageApps: () => ipcRenderer.invoke('message:scan'),
    testMessageApp: (id) => ipcRenderer.invoke('message:test', id),
    pickMessageApp: (appId) => ipcRenderer.invoke('message:pick-app', appId),
    removeMessageApp: (id) => ipcRenderer.invoke('message:remove-app', id),
    onMessageState: (cb) => ipcRenderer.on('message:state', (_e, value) => cb(value)),
    reportNoticeOrbs: (payload) => ipcRenderer.send('message:notice-orbs', payload),
    onMessage: (cb) => ipcRenderer.on('message:show', (_e, value) => cb(value)),
    messageReady: () => ipcRenderer.send('message:ready'),
    openMessageApp: (id) => ipcRenderer.send('message:open', id),
    dismissMessageApp: (id) => ipcRenderer.send('message:dismiss', id),
    // 运行中程序选择窗口：消息自定义 exe 与自动避让共用。
    exePickerReady: () => ipcRenderer.send('exe-picker:ready'),
    onExePickerState: (cb) => ipcRenderer.on('exe-picker:state', (_e, value) => cb(value)),
    exePickerSelect: (payload) => ipcRenderer.send('exe-picker:select', payload),
    exePickerCancel: () => ipcRenderer.send('exe-picker:cancel'),
    exePickerReload: () => ipcRenderer.send('exe-picker:reload'),
    exePickerBrowse: () => ipcRenderer.invoke('exe-picker:browse'),
    pickAvoidProcess: () => ipcRenderer.invoke('avoid:pick-process'),
  };
}

module.exports = { createNotificationsApi };
