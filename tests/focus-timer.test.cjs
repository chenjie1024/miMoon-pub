// 专注钟计算：配置清洗、剩余时间、进度与格式化。
const test = require('node:test');
const assert = require('node:assert/strict');

const timer = require('../src/shared/focus-timer.js');

test('配置清洗：非法值回退 25 分钟，时长夹在 5–120 分钟', () => {
  assert.deepEqual(timer.sanitizeConfig(null), { minutes: 25, autoIsland: true });
  assert.deepEqual(timer.sanitizeConfig({ minutes: 0 }), { minutes: 5, autoIsland: true });
  assert.deepEqual(timer.sanitizeConfig({ minutes: 999 }), { minutes: 120, autoIsland: true });
  assert.deepEqual(timer.sanitizeConfig({ minutes: '50' }), { minutes: 50, autoIsland: true });
  assert.deepEqual(timer.sanitizeConfig({ minutes: 25, autoIsland: false }), {
    minutes: 25,
    autoIsland: false,
  });
  assert.deepEqual(timer.sanitizeConfig({ minutes: 'abc' }), { minutes: 25, autoIsland: true });
});

test('剩余时间按毫秒转 mm:ss，到点归零', () => {
  assert.equal(timer.formatRemaining(25 * 60 * 1000), '25:00');
  assert.equal(timer.formatRemaining(61 * 1000), '01:01');
  assert.equal(timer.formatRemaining(200), '00:01');
  assert.equal(timer.formatRemaining(0), '00:00');
  assert.equal(timer.formatRemaining(65 * 60 * 1000), '01:05:00');
});

test('运行中按 endsAt 算剩余，暂停时取保存值', () => {
  const now = 1_800_000_000_000;
  const running = { status: 'running', endsAt: now + 90_000 };
  assert.equal(timer.remainingMs(running, now), 90_000);
  assert.equal(timer.remainingMs(running, now + 200_000), 0);
  assert.equal(timer.remainingMs({ status: 'paused', remainingMs: 42_000 }, now), 42_000);
  assert.equal(timer.remainingMs({ status: 'idle' }, now), 0);
  assert.equal(timer.remainingMs(null, now), 0);
});

test('进度从 0 走到 1，空闲时为 0', () => {
  const now = 1_800_000_000_000;
  const totalMs = 10 * 60 * 1000;
  const state = { status: 'running', totalMs, endsAt: now + totalMs / 2 };
  assert.equal(timer.progress(state, now), 0.5);
  assert.equal(timer.progress({ status: 'idle', totalMs }, now), 0);
  assert.equal(timer.progress({ status: 'running', totalMs: 0 }, now), 0);
});

test('到点判断只对运行中的一轮成立', () => {
  const now = 1_800_000_000_000;
  assert.equal(timer.isFinished({ status: 'running', endsAt: now }, now), true);
  assert.equal(timer.isFinished({ status: 'running', endsAt: now + 1 }, now), false);
  assert.equal(timer.isFinished({ status: 'paused', remainingMs: 0 }, now), false);
});

test('分钟数的中文写法', () => {
  assert.equal(timer.formatMinutes(25 * 60 * 1000), '25 分钟');
  assert.equal(timer.formatMinutes(60 * 60 * 1000), '1 小时');
  assert.equal(timer.formatMinutes(65 * 60 * 1000), '1 小时 5 分');
  assert.equal(timer.formatMinutes(0), '0 分钟');
});
