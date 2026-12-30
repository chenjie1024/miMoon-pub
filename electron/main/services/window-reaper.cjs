// 次要窗口关闭时仅隐藏，超时后销毁其渲染进程，再次打开时由各自的 ensure* 重建。
// 常驻的小球、灵动岛和避让条不参与回收。
const { WINDOW_REAP_IDLE_MS, WINDOW_REAP_WARM_IDLE_MS } = require('../constants.cjs');

const WINDOW_REAP_KINDS = new Set([
  'search',
  'settings',
  'update',
  'tray-menu',
  'pin-menu',
  'forecast',
  'calendar-brief',
  'calendar-desktop',
  'island-widget',
  'island-menu',
  'widget-screen',
  'quick-add',
  'now-playing',
  // 划词翻译的小球 10 秒没点就隐藏，隐藏久了同样回收（ensureWindow 会重建）。
  'translate',
]);
// 通知球 / 消息球随时可能弹出来，给更长的回收窗口，换来通知不延迟。
const WINDOW_REAP_WARM_KINDS = new Set(['notice', 'message']);

// 创建回收器；定时器可注入，方便测试。
function createWindowReaper(options = {}) {
  const defaultIdleMs = Math.max(1000, Math.round(Number(options.idleMs) || WINDOW_REAP_IDLE_MS));
  const setTimer = typeof options.setTimeout === 'function' ? options.setTimeout : setTimeout;
  const clearTimer =
    typeof options.clearTimeout === 'function' ? options.clearTimeout : clearTimeout;
  const onReap = typeof options.onReap === 'function' ? options.onReap : () => {};
  const entries = new Map();
  let disposed = false;

  // 取消某个窗口的回收计划。
  function disarm(win) {
    if (!win) return false;
    const entry = entries.get(win);
    if (!entry) return false;
    clearTimer(entry.timer);
    entries.delete(win);
    return true;
  }

  // 安排一次回收：idleMs 不传时用默认值；重复调用会重新计时。
  function arm(win, idleMs, label) {
    if (disposed || !win) return false;
    disarm(win);
    const wait =
      Number(idleMs) > 0 ? Math.max(1000, Math.round(Number(idleMs))) : defaultIdleMs;
    const timer = setTimer(() => {
      entries.delete(win);
      if (disposed) return;
      let destroyed = false;
      try {
        destroyed = typeof win.isDestroyed === 'function' ? win.isDestroyed() : false;
      } catch {
        destroyed = true;
      }
      if (destroyed) return;
      // 计时期间被重新显示过（show 会 disarm，这里再兜一次）就不要销毁。
      try {
        if (typeof win.isVisible === 'function' && win.isVisible()) return;
      } catch {
        return;
      }
      try {
        onReap(label || '', win);
      } catch {
        // 日志 / 统计失败不能挡住回收。
      }
      try {
        if (typeof win.destroy === 'function') win.destroy();
      } catch {
        // 窗口可能已经被别的路径关掉了。
      }
    }, wait);
    // 回收计时器不应该拖住进程退出。
    if (timer && typeof timer.unref === 'function') timer.unref();
    entries.set(win, { timer, idleMs: wait, label: label || '' });
    return true;
  }

  // 预热窗口可能从未显示，不能只依赖 hide 事件启动首次计时。
  function track(win) {
    win.webContents.once('did-finish-load', () => {
      if (disposed || win.isDestroyed()) return;
      const kind = /[?&]window=([a-z0-9-]+)/.exec(win.webContents.getURL())?.[1];
      const warm = WINDOW_REAP_WARM_KINDS.has(kind);
      if (!warm && !WINDOW_REAP_KINDS.has(kind)) return;
      const schedule = () => arm(win, warm ? WINDOW_REAP_WARM_IDLE_MS : defaultIdleMs, kind);
      win.on('hide', schedule);
      win.on('show', () => disarm(win));
      win.on('closed', () => forget(win));
      if (!win.isVisible()) schedule();
    });
  }

  // 窗口已经关闭：忘掉它的计划（定时器无需触发）。
  function forget(win) {
    return disarm(win);
  }

  // 退出应用前调用：清掉所有计划，避免退出过程中销毁窗口。
  function dispose() {
    disposed = true;
    for (const win of [...entries.keys()]) disarm(win);
  }

  return {
    track,
    arm,
    disarm,
    forget,
    dispose,
    size: () => entries.size,
  };
}

module.exports = { createWindowReaper };
