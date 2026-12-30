// 专注钟服务：开始 / 暂停 / 继续 / 结束，按墙钟时间计算剩余，重启后可恢复。
// 不直接操作窗口；状态变化通过 onState 广播，结束通过 onEnd 交给主进程做庆祝与上岛收尾。

const crypto = require('crypto');
const focusTimer = require('../../../src/shared/focus-timer.js');
const { dayKey } = require('./water-store.cjs');

const TICK_MS = 1000;
// 应用关闭超过这个时间才回来，不再把那一轮算作完成（避免虚增专注统计）。
const RESTORE_GRACE_MS = 6 * 60 * 60 * 1000;

// 空闲状态：没有正在进行的专注。
function idleState() {
  return {
    status: 'idle',
    sessionId: '',
    minutes: focusTimer.DEFAULT_FOCUS_CONFIG.minutes,
    totalMs: 0,
    startedAt: 0,
    endsAt: 0,
    remainingMs: 0,
    day: dayKey(),
  };
}

function createFocusService(options = {}) {
  const store = options.store || null;
  const now =
    typeof options.now === 'function' ? options.now : () => Date.now();
  const onState = typeof options.onState === 'function' ? options.onState : null;
  const onEnd = typeof options.onEnd === 'function' ? options.onEnd : null;
  const setIntervalImpl =
    typeof options.setInterval === 'function' ? options.setInterval : setInterval;
  const clearIntervalImpl =
    typeof options.clearInterval === 'function' ? options.clearInterval : clearInterval;

  let state = idleState();
  let stats = { day: dayKey(), sessions: 0, focusedMs: 0 };
  let timer = null;

  function refreshStats() {
    if (!store) return;
    try {
      const next = store.stats(dayKey(new Date(now())));
      stats = {
        day: next.day,
        sessions: Number(next.sessions) || 0,
        focusedMs: Number(next.focusedMs) || 0,
      };
    } catch (error) {
      console.error('read focus stats failed', error);
    }
  }

  // 当前剩余毫秒；运行中按墙钟算，暂停时取保存值。
  function remaining() {
    return focusTimer.remainingMs(state, now());
  }

  // 对外快照：胶囊与看板只认这一份结构。
  function snapshot() {
    return {
      status: state.status,
      sessionId: state.sessionId,
      minutes: state.minutes,
      totalMs: state.totalMs,
      remainingMs: remaining(),
      remainingText: focusTimer.formatRemaining(remaining()),
      progress: focusTimer.progress(state, now()),
      todayMs: stats.focusedMs,
      todaySessions: stats.sessions,
      endsAt: state.endsAt,
    };
  }

  function emit() {
    if (onState) onState(snapshot());
  }

  function stopTicker() {
    if (timer == null) return;
    clearIntervalImpl(timer);
    timer = null;
  }

  function startTicker() {
    stopTicker();
    timer = setIntervalImpl(tick, TICK_MS);
  }

  // 到点：把整轮记成已完成，再交给主进程收尾。
  function finishCompleted() {
    const at = now();
    const summary = {
      completed: true,
      minutes: state.minutes,
      focusedMs: state.totalMs,
      sessionId: state.sessionId,
      day: state.day,
    };
    if (store) {
      store.finish(state, { status: 'done', focusedMs: state.totalMs }, at);
    }
    state = idleState();
    state.day = dayKey(new Date(at));
    refreshStats();
    stopTicker();
    emit();
    if (onEnd) onEnd(summary);
  }

  // 中途结束：只记实际专注时长，不计入今日完成轮次。
  function finishStopped(reason) {
    const at = now();
    const focusedMs = Math.max(0, state.totalMs - remaining());
    const summary = {
      completed: false,
      minutes: state.minutes,
      focusedMs,
      sessionId: state.sessionId,
      day: state.day,
      reason: String(reason || 'stopped'),
    };
    if (store) {
      store.finish(state, { status: summary.reason, focusedMs }, at);
    }
    state = idleState();
    state.day = dayKey(new Date(at));
    stopTicker();
    emit();
    if (onEnd) onEnd(summary);
  }

  // 每秒推进：到点收尾，否则广播剩余时间。
  function tick() {
    if (state.status !== 'running') return;
    if (remaining() <= 0) {
      finishCompleted();
      return;
    }
    emit();
  }

  function persist() {
    if (!store) return;
    store.saveActive(state, now());
  }

  // 开始一轮专注；同一时间只允许一轮。
  function start(configInput) {
    if (state.status !== 'idle') {
      return { ok: false, error: 'busy', state: snapshot() };
    }
    const config = focusTimer.sanitizeConfig(configInput);
    const at = now();
    const totalMs = config.minutes * 60000;
    state = {
      status: 'running',
      sessionId: 'focus-' + crypto.randomUUID(),
      minutes: config.minutes,
      totalMs,
      startedAt: at,
      endsAt: at + totalMs,
      remainingMs: totalMs,
      day: dayKey(new Date(at)),
    };
    refreshStats();
    persist();
    startTicker();
    emit();
    return { ok: true, state: snapshot(), config };
  }

  function pause() {
    if (state.status !== 'running') return { ok: false, error: 'idle', state: snapshot() };
    const rest = remaining();
    if (rest <= 0) {
      finishCompleted();
      return { ok: true, state: snapshot() };
    }
    state = {
      ...state,
      status: 'paused',
      endsAt: 0,
      remainingMs: rest,
    };
    stopTicker();
    persist();
    emit();
    return { ok: true, state: snapshot() };
  }

  function resume() {
    if (state.status !== 'paused') return { ok: false, error: 'idle', state: snapshot() };
    const rest = Math.max(0, Number(state.remainingMs) || 0);
    if (rest <= 0) {
      finishCompleted();
      return { ok: true, state: snapshot() };
    }
    state = {
      ...state,
      status: 'running',
      endsAt: now() + rest,
      remainingMs: 0,
    };
    persist();
    startTicker();
    emit();
    return { ok: true, state: snapshot() };
  }

  // 用户主动结束；已完成的那部分仍写进历史。
  function stop(reason = 'stopped') {
    if (state.status === 'idle') return { ok: false, error: 'idle', state: snapshot() };
    finishStopped(reason);
    return { ok: true, state: snapshot() };
  }

  // 启动时恢复上一次未结束的会话。
  function restore() {
    refreshStats();
    if (!store) {
      emit();
      return { restored: 'none', state: snapshot() };
    }
    let active = null;
    try {
      active = store.loadActive();
    } catch (error) {
      console.error('restore focus failed', error);
    }
    if (!active) {
      emit();
      return { restored: 'none', state: snapshot() };
    }
    const restoredState = active.state || {};
    state = {
      status: active.status === 'paused' ? 'paused' : 'running',
      sessionId: active.sessionId,
      minutes: Math.max(1, Math.round(Number(restoredState.minutes) || 25)),
      totalMs: Math.max(0, Number(active.plannedMs) || 0),
      startedAt: Number(active.startedAt) || 0,
      endsAt: Number(restoredState.endsAt) || 0,
      remainingMs: Math.max(0, Number(restoredState.remainingMs) || 0),
      day: String(restoredState.day || dayKey(new Date(active.startedAt || now()))),
    };
    if (state.status === 'running' && remaining() <= 0) {
      const lateMs = now() - Number(state.endsAt);
      // 关闭很久后才回来（超过 6 小时）：只补记「提前结束」，不凭空算一轮完成。
      if (lateMs > RESTORE_GRACE_MS) {
        if (store) {
          store.finish(state, { status: 'stopped', focusedMs: state.totalMs }, now());
        }
        state = idleState();
        refreshStats();
        emit();
        return { restored: 'stopped', state: snapshot() };
      }
      // 应用关闭期间刚好到点：静默记完成，不补播庆祝。
      if (store) {
        store.finish(state, { status: 'done', focusedMs: state.totalMs }, now());
      }
      state = idleState();
      refreshStats();
      emit();
      return { restored: 'completed', state: snapshot() };
    }
    if (state.status === 'paused') {
      // 暂停恢复后剩余时间保持不变，等用户点继续。
      state.remainingMs = Math.max(0, Number(restoredState.remainingMs) || state.totalMs);
      emit();
      return { restored: 'paused', state: snapshot() };
    }
    persist();
    startTicker();
    emit();
    return { restored: 'running', state: snapshot() };
  }

  function isActive() {
    return state.status !== 'idle';
  }

  function dispose() {
    stopTicker();
  }

  return {
    start,
    pause,
    resume,
    stop,
    restore,
    tick,
    isActive,
    snapshot,
    dispose,
    get state() {
      return state;
    },
  };
}

module.exports = { createFocusService, idleState };
