// 截图、贴图与贴图右键菜单相关的 preload API。

function createCaptureApi({ ipcRenderer }) {
  return {
    // 截图与贴图：入口、快捷键录制与状态。
    exportSteps: (data) => ipcRenderer.invoke('steps:export', data),
    polishStep: (text) => ipcRenderer.invoke('steps:polish', text),
    recordingWindows: () => ipcRenderer.invoke('recording:windows'),
    prepareRecording: (options) => ipcRenderer.invoke('recording:prepare', options),
    recordingControl: (action, data) => ipcRenderer.invoke('recording:control', action, data),
    onRecordingPointer: (cb) => {
      const listener = (_event, point) => cb(point);
      ipcRenderer.on('recording:pointer', listener);
      return () => ipcRenderer.removeListener('recording:pointer', listener);
    },
    onRecordingCommand: (cb) => {
      const listener = (_event, command) => cb(command);
      ipcRenderer.on('recording:command', listener);
      return () => ipcRenderer.removeListener('recording:command', listener);
    },
    onRecordingInput: (cb) => {
      const listener = (_event, input) => cb(input);
      ipcRenderer.on('recording:input', listener);
      return () => ipcRenderer.removeListener('recording:input', listener);
    },
    openRecordingLibrary: () => ipcRenderer.invoke('recording:library-open'),
    recordingLibrary: (action, payload) => ipcRenderer.invoke('recording:library', action, payload),
    openShotHistory: () => ipcRenderer.invoke('shot-history:open'),
    shotHistory: (action, id) => ipcRenderer.invoke('shot-history:action', action, id),
    startShot: () => ipcRenderer.invoke('shot:start'),
    pinClipboard: () => ipcRenderer.invoke('shot:pin-clipboard'),
    getShotState: () => ipcRenderer.invoke('shot:state'),
    pickShotDir: () => ipcRenderer.invoke('shot:pick-dir'),
    openShotDir: () => ipcRenderer.invoke('shot:open-dir'),
    pickRecordingDir: () => ipcRenderer.invoke('recording:pick-dir'),
    openRecordingDir: () => ipcRenderer.invoke('recording:open-dir'),
    setShotRecording: (kind) => ipcRenderer.invoke('shot:recording', kind),
    onShotStatus: (cb) => ipcRenderer.on('shot:status', (_e, value) => cb(value)),
    onShotMouseCapture: (cb) => ipcRenderer.on('shot:mouse-capture', (_e, value) => cb(value)),
    // 截图覆盖层：读取冻结画面、锁定显示器、导出与取消。
    getShotCapture: () => ipcRenderer.invoke('shot:capture-info'),
    shotChoose: (payload) => ipcRenderer.invoke('shot:choose', payload),
    shotReady: () => ipcRenderer.send('shot:ready'),
    shotComplete: (payload) => ipcRenderer.invoke('shot:complete', payload),
    shotOcr: (payload) => ipcRenderer.invoke('shot:ocr', payload),
    shotCopyText: (text) => ipcRenderer.invoke('shot:copy-text', text),
    shotOcrCancel: () => ipcRenderer.send('shot:ocr-cancel'),
    shotInspect: (payload) => ipcRenderer.invoke('shot:inspect', payload),
    shotInspectCancel: () => ipcRenderer.send('shot:inspect-cancel'),
    shotApplyAction: (payload) => ipcRenderer.invoke('shot:apply-action', payload),
    shotPreviewAction: (payload) => ipcRenderer.invoke('shot:preview-action', payload),
    shotCancel: () => ipcRenderer.send('shot:cancel'),
    onShotAction: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('shot:action', listener);
      return () => ipcRenderer.removeListener('shot:action', listener);
    },
    onShotHover: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('shot:hover', listener);
      return () => ipcRenderer.removeListener('shot:hover', listener);
    },
    // 贴图窗口：拖动、缩放、透明度与保存。
    getPin: () => ipcRenderer.invoke('pin:init'),
    pinDragStart: () => ipcRenderer.invoke('pin:drag-start'),
    pinDragMove: (dx, dy) => ipcRenderer.send('pin:drag-move', { dx, dy }),
    pinDragEnd: () => ipcRenderer.send('pin:drag-end'),
    pinAdjust: (patch) => ipcRenderer.invoke('pin:adjust', patch),
    pinMenu: () => ipcRenderer.send('pin:menu'),
    pinClose: () => ipcRenderer.send('pin:close'),
    pinCopy: () => ipcRenderer.invoke('pin:copy'),
    pinSaveAs: () => ipcRenderer.invoke('pin:save-as'),
    // 贴图右键菜单。
    getPinMenuState: () => ipcRenderer.invoke('pin-menu:get'),
    onPinMenuState: (cb) => ipcRenderer.on('pin-menu:state', (_e, value) => cb(value)),
    pinMenuAction: (action) => ipcRenderer.invoke('pin-menu:action', action),
    closePinMenu: () => ipcRenderer.send('pin-menu:close'),
  };
}

module.exports = { createCaptureApi };
