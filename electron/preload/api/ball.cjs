// 悬浮球、拖拽、避让条与情感事件相关的 preload API。

function createBallApi({ ipcRenderer }) {
  return {
    setInteractive: (value) => ipcRenderer.send('ball:interactive', value),
    notifyBallLeave: () => ipcRenderer.send('ball:pointer-leave'),
    dragStart: () => ipcRenderer.invoke('ball:drag-start'),
    dragMove: (dx, dy) => ipcRenderer.send('ball:drag-move', { dx, dy }),
    // motion 是松手速度（像素/秒）；够快时主进程会继续滑行并反弹，否则照常吸附。
    dragEnd: (motion) => ipcRenderer.invoke('ball:drag-end', motion || null),
    dragCancel: () => ipcRenderer.send('ball:drag-cancel'),
    onBallAvoidEnter: (cb) => ipcRenderer.on('ball:avoid-enter', () => cb()),
    onBallAvoidExit: (cb) => ipcRenderer.on('ball:avoid-exit', () => cb()),
    onBallAlign: (cb) => ipcRenderer.on('ball:align', (_e, value) => cb(value)),
    requestAlign: () => ipcRenderer.send('ball:align-request'),
    setSideMenuOpen: (open) => ipcRenderer.send('ball:side-menu', open),
    onBallExplode: (cb) => ipcRenderer.on('ball:explode', () => cb()),
    onBallAssemble: (cb) => ipcRenderer.on('ball:assemble', () => cb()),
    onBallEmerge: (cb) => ipcRenderer.on('ball:emerge', (_e, value) => cb(value)),
    onBallGaze: (cb) => ipcRenderer.on('ball:gaze', (_e, value) => cb(value)),
    onBallKeyPulse: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('ball:key-pulse', listener);
      return () => ipcRenderer.removeListener('ball:key-pulse', listener);
    },
    // 情绪事件：主进程只发事件名，表情由小球自己的状态机决定。
    onBallEmotion: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('ball:emotion', listener);
      return () => ipcRenderer.removeListener('ball:emotion', listener);
    },
    // 锁屏 / 睡眠：球停下来不再排帧，解锁后恢复。
    onBallPower: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('ball:power', listener);
      return () => ipcRenderer.removeListener('ball:power', listener);
    },
    // 右键球：打开应用菜单（与托盘共用同一个自绘菜单窗口）。
    openBallMenu: () => ipcRenderer.send('ball:context-menu'),
    onBarEnter: (cb) => ipcRenderer.on('bar:enter', (_e, value) => cb(value)),
    onBarLeave: (cb) => ipcRenderer.on('bar:leave', () => cb()),
    activateBar: () => ipcRenderer.send('bar:activate'),
  };
}

module.exports = { createBallApi };
