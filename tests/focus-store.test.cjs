// 专注会话存储：活动会话、完成历史与今日统计。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createFocusStore } = require('../electron/main/services/focus-store.cjs');
const { dayKey } = require('../electron/main/services/water-store.cjs');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-focus-'));
  return path.join(dir, 'mimoon.db');
}

function session(overrides = {}) {
  const now = Date.now();
  return {
    sessionId: 'focus-test',
    status: 'running',
    minutes: 25,
    totalMs: 25 * 60 * 1000,
    startedAt: now,
    endsAt: now + 25 * 60 * 1000,
    remainingMs: 0,
    day: dayKey(),
    ...overrides,
  };
}

test('进行中的专注写入后可以读回，重启后仍能找到', () => {
  const file = tempFile();
  const store = createFocusStore(file);
  const state = session();
  assert.equal(store.saveActive(state), true);
  const active = store.loadActive();
  assert.equal(active.sessionId, 'focus-test');
  assert.equal(active.status, 'running');
  assert.equal(active.plannedMs, 25 * 60 * 1000);
  assert.equal(active.state.minutes, 25);
  store.close();

  const reopened = createFocusStore(file);
  const restored = reopened.loadActive();
  assert.equal(restored.sessionId, 'focus-test');
  assert.equal(restored.status, 'running');
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('结束一轮后计入今日完成，中途结束不计入', () => {
  const file = tempFile();
  const store = createFocusStore(file);
  const first = session({ sessionId: 'focus-a' });
  store.saveActive(first);
  store.finish(first, { status: 'done', focusedMs: first.totalMs });

  const second = session({ sessionId: 'focus-b' });
  store.saveActive(second);
  store.finish(second, { status: 'stopped', focusedMs: 3 * 60 * 1000 });

  assert.equal(store.loadActive(), null);
  const stats = store.stats(dayKey());
  assert.equal(stats.sessions, 1);
  assert.equal(stats.focusedMs, 25 * 60 * 1000);
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('暂停状态的会话也能恢复', () => {
  const file = tempFile();
  const store = createFocusStore(file);
  const paused = session({ sessionId: 'focus-paused', status: 'paused', remainingMs: 12 * 60 * 1000 });
  store.saveActive(paused);
  const active = store.loadActive();
  assert.equal(active.status, 'paused');
  assert.equal(active.state.remainingMs, 12 * 60 * 1000);
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
