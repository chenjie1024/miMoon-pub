// 订阅流量与到期提醒纯逻辑：只根据阈值和当前用量给出应提醒条件。
const test = require('node:test');
const assert = require('node:assert/strict');

const { evaluateUsageReminder } = require('../../electron/main/services/network/usage-reminder.cjs');

const NOW = Date.UTC(2026, 0, 1);
const DAY = 86400;
const PROFILE = { id: 'p1', name: '机场' };

test('剩余流量触及阈值时提醒，并给出可去重的条件标识', () => {
  const reminder = { enabled: true, thresholdPercent: 10, expireDays: 3 };
  const usage = { upload: 70, download: 20, total: 100, expire: null, checkedAt: 1 };
  const low = evaluateUsageReminder(reminder, PROFILE, usage, NOW);
  assert.equal(low.state.low, 10);
  assert.equal(low.state.expire, 0);
  assert.match(low.messages.low, /机场/);
  assert.match(low.messages.low, /10 B/);
  assert.match(low.messages.low, /10%/);

  const above = evaluateUsageReminder(reminder, PROFILE, { ...usage, upload: 68 }, NOW);
  assert.equal(above.state.low, 0);
  const missingTotal = evaluateUsageReminder(reminder, PROFILE, { ...usage, total: null }, NOW);
  assert.equal(missingTotal.state.low, 0);
  const missingDownload = evaluateUsageReminder(reminder, PROFILE, { ...usage, download: null }, NOW);
  assert.equal(missingDownload.state.low, 0);
});

test('临近或已过到期时间时提醒，到期时间作为去重标识', () => {
  const reminder = { enabled: true, thresholdPercent: 10, expireDays: 3 };
  const expiring = evaluateUsageReminder(
    reminder,
    PROFILE,
    { upload: null, download: null, total: null, expire: NOW / 1000 + 2 * DAY, checkedAt: 1 },
    NOW
  );
  assert.equal(expiring.state.expire, NOW / 1000 + 2 * DAY);
  assert.match(expiring.messages.expire, /2 天后到期/);

  const expired = evaluateUsageReminder(
    reminder,
    PROFILE,
    { upload: null, download: null, total: null, expire: NOW / 1000 - 10, checkedAt: 1 },
    NOW
  );
  assert.equal(expired.state.expire, NOW / 1000 - 10);
  assert.match(expired.messages.expire, /已于 .* 到期/);

  const far = evaluateUsageReminder(
    reminder,
    PROFILE,
    { upload: null, download: null, total: null, expire: NOW / 1000 + 4 * DAY, checkedAt: 1 },
    NOW
  );
  assert.equal(far.state.expire, 0);
});

test('关闭提醒或阈值为 0 时不生成任何条件', () => {
  const usage = { upload: 99, download: 0, total: 100, expire: NOW / 1000, checkedAt: 1 };
  const disabled = evaluateUsageReminder(
    { enabled: false, thresholdPercent: 10, expireDays: 3 },
    PROFILE,
    usage,
    NOW
  );
  assert.deepEqual(disabled.state, { low: 0, expire: 0 });
  const zero = evaluateUsageReminder(
    { enabled: true, thresholdPercent: 0, expireDays: 0 },
    PROFILE,
    usage,
    NOW
  );
  assert.deepEqual(zero.state, { low: 0, expire: 0 });
});
