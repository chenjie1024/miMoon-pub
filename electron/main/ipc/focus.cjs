// 专注钟 IPC：只允许小工具看板、上岛简略窗口与灵动岛发起，时长读组件配置。

const focusTimer = require('../../../src/shared/focus-timer.js');

function registerFocusIpc(ipcMain, deps) {
  const {
    focusForSender,
    getFocus,
    focusSnapshot,
    focusWidgetEntry,
    autoFocusIsland,
    broadcastFocusState,
    getCompanion,
  } = deps;

  ipcMain.handle('focus:get', (event) => {
    if (!focusForSender(event)) return null;
    return focusSnapshot();
  });

  ipcMain.handle('focus:start', (event) => {
    if (!focusForSender(event)) return null;
    const focus = getFocus();
    if (!focus) return { ok: false, error: 'service' };
    const entry = focusWidgetEntry();
    if (!entry) return { ok: false, error: 'missing' };
    const config = focusTimer.sanitizeConfig(entry.config);
    const result = focus.start({ minutes: config.minutes });
    if (!result.ok) return result;
    // 自动上岛 → 广播新状态（胶囊出现专注芯片）→ 再说“开始专注”。
    autoFocusIsland();
    broadcastFocusState();
    const companion = getCompanion();
    if (companion) companion.noteFocusStart(config.minutes);
    return { ok: true, state: focusSnapshot() };
  });

  ipcMain.handle('focus:pause', (event) => {
    if (!focusForSender(event)) return null;
    const focus = getFocus();
    if (!focus) return { ok: false, error: 'service' };
    const result = focus.pause();
    broadcastFocusState();
    return result;
  });

  ipcMain.handle('focus:resume', (event) => {
    if (!focusForSender(event)) return null;
    const focus = getFocus();
    if (!focus) return { ok: false, error: 'service' };
    const result = focus.resume();
    broadcastFocusState();
    return result;
  });

  ipcMain.handle('focus:stop', (event) => {
    if (!focusForSender(event)) return null;
    const focus = getFocus();
    if (!focus) return { ok: false, error: 'service' };
    const result = focus.stop('stopped');
    broadcastFocusState();
    return result;
  });
}

module.exports = { registerFocusIpc };
