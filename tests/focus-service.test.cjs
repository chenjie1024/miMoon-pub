// 专注钟服务：开始 / 暂停 / 继续 / 到点 / 中途结束 / 重启恢复。
const test = require('node:test');
const assert = require('node:assert/strict');

const { createFocusService } = require('../electron/main/services/focus.cjs');

const DAY = '2026-11-26';

// 假存储 + 假时钟 + 可控的 setInterval。
function harness() {
  let now = new Date(2026, 10, 26, 9, 0, 0).getTime();
  let timerFn = null;
  const store = {
    active: null,
    finished: [],
    todayStats: { day: DAY, sessions: 3, focusedMs: 75 * 60 * 1000 },
    saveActive(state) {
      this.active = state;
      return true;
    },
    finish(state, result) {
      this.finished.push({ sessionId: state.sessionId, ...result });
      this.active = null;
      return true;
    },
    stats() {
      return this.todayStats;
    },
    loadActive() {
      return this.active;
    },
    close() {},
  };
  const states = [];
  const ends = [];
  const service = createFocusService({
    store,
    now: () => now,
    onState: (state) => states.push(state),
    onEnd: (summary) => ends.push(summary),
    setInterval: (fn) => {
      timerFn = fn;
      return 1;
    },
    clearInterval: () => {
      timerFn = null;
    },
  });
  return {
    service,
    store,
    states,
    ends,
    advance(ms) {
      now += ms;
    },
    tick() {
      if (timerFn) timerFn();
    },
    get runningTimer() {
      return timerFn !== null;
    },
  };
}

test('开始一轮专注：写入活动会话并启动 1 秒心跳', () => {
  const h = harness();
  const result = h.service.start({ minutes: 25 });
  assert.equal(result.ok, true);
  assert.equal(result.state.status, 'running');
  assert.equal(result.state.remainingMs, 25 * 60 * 1000);
  assert.equal(result.state.remainingText, '25:00');
  assert.equal(h.store.active.status, 'running');
  assert.equal(h.runningTimer, true);
  assert.equal(h.service.isActive(), true);

  const again = h.service.start({ minutes: 5 });
  assert.equal(again.ok, false);
  assert.equal(again.error, 'busy');
});

test('暂停后剩余时间冻结，继续后按新的 endsAt 走', () => {
  const h = harness();
  h.service.start({ minutes: 25 });
  h.advance(5 * 60 * 1000);
  const paused = h.service.pause();
  assert.equal(paused.ok, true);
  assert.equal(paused.state.status, 'paused');
  assert.equal(paused.state.remainingMs, 20 * 60 * 1000);
  assert.equal(h.runningTimer, false);

  h.advance(3 * 60 * 1000);
  assert.equal(h.service.snapshot().remainingMs, 20 * 60 * 1000);
  assert.ok(Math.abs(h.service.snapshot().progress - 0.2) < 1e-9);

  const resumed = h.service.resume();
  assert.equal(resumed.ok, true);
  assert.equal(resumed.state.status, 'running');
  assert.equal(resumed.state.remainingMs, 20 * 60 * 1000);
  assert.equal(h.runningTimer, true);
});

test('到点自动完成：记完成一轮，并回调 summary', () => {
  const h = harness();
  h.service.start({ minutes: 5 });
  h.advance(5 * 60 * 1000);
  h.tick();
  assert.equal(h.service.snapshot().status, 'idle');
  assert.equal(h.store.finished.length, 1);
  assert.equal(h.store.finished[0].status, 'done');
  assert.equal(h.store.finished[0].focusedMs, 5 * 60 * 1000);
  assert.equal(h.ends.length, 1);
  assert.equal(h.ends[0].completed, true);
  assert.equal(h.ends[0].minutes, 5);
  assert.equal(h.states.at(-1).status, 'idle');
});

test('中途结束：只记实际专注时长，不算完成', () => {
  const h = harness();
  h.service.start({ minutes: 25 });
  h.advance(7 * 60 * 1000);
  const result = h.service.stop('stopped');
  assert.equal(result.ok, true);
  assert.equal(h.ends.length, 1);
  assert.equal(h.ends[0].completed, false);
  assert.equal(h.ends[0].focusedMs, 7 * 60 * 1000);
  assert.equal(h.store.finished[0].status, 'stopped');
  assert.equal(h.runningTimer, false);
});

test('重启恢复：未到点继续跑，已过点静默补记完成', () => {
  const h = harness();
  const startedAt = new Date(2026, 10, 26, 8, 0, 0).getTime();
  h.store.active = {
    sessionId: 'focus-restored',
    startedAt,
    plannedMs: 25 * 60 * 1000,
    status: 'running',
    state: {
      minutes: 25,
      day: DAY,
      startedAt,
      endsAt: new Date(2026, 10, 26, 8, 20, 0).getTime(),
    },
  };
  // 当前是 09:00，已经过点。
  const restored = h.service.restore();
  assert.equal(restored.restored, 'completed');
  assert.equal(h.store.finished.length, 1);
  assert.equal(h.store.finished[0].status, 'done');
  assert.equal(h.ends.length, 0);
  assert.equal(h.service.snapshot().status, 'idle');
});

test('重启恢复：关闭超过 6 小时才回来，只记提前结束，不虚增完成', () => {
  const h = harness();
  const startedAt = new Date(2026, 10, 25, 8, 0, 0).getTime();
  h.store.active = {
    sessionId: 'focus-stale',
    startedAt,
    plannedMs: 25 * 60 * 1000,
    status: 'running',
    state: {
      minutes: 25,
      day: '2026-11-25',
      startedAt,
      endsAt: new Date(2026, 10, 25, 8, 25, 0).getTime(),
    },
  };
  const restored = h.service.restore();
  assert.equal(restored.restored, 'stopped');
  assert.equal(h.store.finished.length, 1);
  assert.equal(h.store.finished[0].status, 'stopped');
  assert.equal(h.ends.length, 0);
});

test('重启恢复：暂停中的一轮保持暂停，等用户继续', () => {
  const h = harness();
  const startedAt = new Date(2026, 10, 26, 8, 0, 0).getTime();
  h.store.active = {
    sessionId: 'focus-paused',
    startedAt,
    plannedMs: 25 * 60 * 1000,
    status: 'paused',
    state: {
      minutes: 25,
      day: DAY,
      startedAt,
      endsAt: 0,
      remainingMs: 12 * 60 * 1000,
    },
  };
  const restored = h.service.restore();
  assert.equal(restored.restored, 'paused');
  assert.equal(h.service.snapshot().remainingMs, 12 * 60 * 1000);
  assert.equal(h.runningTimer, false);
  const resumed = h.service.resume();
  assert.equal(resumed.state.status, 'running');
  assert.equal(resumed.state.remainingMs, 12 * 60 * 1000);
});
