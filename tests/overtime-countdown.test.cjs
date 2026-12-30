// 牛马倒计时时间规则测试。
const test = require('node:test');
const assert = require('node:assert/strict');

const overtime = require('../src/shared/overtime-countdown.js');

function config(extra = {}) {
  return overtime.sanitizeConfig({
    workStart: '09:00',
    workEnd: '18:00',
    careText: '小牛马,还在加班吗?辛苦啦~',
    islandLeadMinutes: 5,
    ...extra,
  });
}

test('倒计时配置清洗与格式化', () => {
  const normalized = config({ careText: ' 加油\n小牛马 ', islandLeadMinutes: 99 });
  assert.equal(normalized.workStart, '09:00');
  assert.equal(normalized.workEnd, '18:00');
  assert.equal(normalized.careText, '加油 小牛马');
  assert.equal(normalized.islandLeadMinutes, 99);
  assert.equal(overtime.formatCountdown(0), '00:00:00');
  assert.equal(overtime.formatCountdown(59), '00:00:59');
  assert.equal(overtime.formatCountdown(3661), '01:01:01');
  assert.equal(overtime.formatCountdown(8 * 3600 + 5 * 60 + 9), '08:05:09');
});

test('非法时间回退默认时段', () => {
  const normalized = overtime.sanitizeConfig({
    workStart: '18:00',
    workEnd: '09:00',
    islandLeadMinutes: -5,
  });
  assert.equal(normalized.workStart, '09:00');
  assert.equal(normalized.workEnd, '18:00');
  assert.equal(normalized.islandLeadMinutes, 0);
});

test('距离下班倒计时按秒计算', () => {
  const before = overtime.countdownMetrics(config(), new Date(2026, 10, 23, 8, 0, 0));
  assert.equal(before.status, 'before');
  assert.equal(before.remainingText, '10:00:00');

  const working = overtime.countdownMetrics(config(), new Date(2026, 10, 23, 17, 55, 9));
  assert.equal(working.status, 'working');
  assert.equal(working.remainingText, '00:04:51');
  assert.ok(working.progress > 0.9);

  const after = overtime.countdownMetrics(config(), new Date(2026, 10, 23, 18, 10, 0));
  assert.equal(after.status, 'after');
  assert.equal(after.remainingText, '00:00:00');
  assert.equal(after.remainingSeconds, 0);
});

test('下班前 N 分钟自动上岛窗口', () => {
  const base = config({ islandLeadMinutes: 5 });
  assert.equal(overtime.autoIslandDue(base, new Date(2026, 10, 23, 17, 54, 59)), false);
  assert.equal(overtime.autoIslandDue(base, new Date(2026, 10, 23, 17, 55, 0)), true);
  assert.equal(overtime.autoIslandDue(base, new Date(2026, 10, 23, 17, 59, 59)), true);
  assert.equal(overtime.autoIslandDue(base, new Date(2026, 10, 23, 18, 0, 0)), false);
  assert.equal(overtime.autoIslandDue(config({ islandLeadMinutes: 0 }), new Date(2026, 10, 23, 17, 59)), false);
});

test('下班 10 分钟后才触发加班关心', () => {
  const base = config();
  assert.equal(overtime.careDue(base, new Date(2026, 10, 23, 18, 9, 59)), false);
  assert.equal(overtime.careDue(base, new Date(2026, 10, 23, 18, 10, 0)), true);
  assert.equal(overtime.careDue(base, new Date(2026, 10, 23, 23, 59, 59)), true);
  // 第二天早上不是当天加班关心时间。
  assert.equal(overtime.careDue(base, new Date(2026, 10, 24, 8, 0, 0)), false);
});

test('自定义关心文案清洗并保留', () => {
  const normalized = overtime.sanitizeConfig({ careText: '  辛苦啦，喝口水吧  ' });
  assert.equal(normalized.careText, '辛苦啦，喝口水吧');
  const long = overtime.sanitizeConfig({ careText: 'a'.repeat(200) });
  assert.equal(long.careText.length, overtime.MAX_CARE_TEXT);
});

test('弹性到岗顺延倒计时、自动上岛与加班关心', () => {
  const base = config({ flexMinutes: 30 });
  const clockAt = new Date(2026, 10, 23, 9, 21, 0).getTime();

  const working = overtime.countdownMetrics(
    base,
    new Date(2026, 10, 23, 9, 21, 30),
    clockAt
  );
  assert.equal(working.status, 'working');
  assert.equal(working.startText, '09:21');
  assert.equal(working.endText, '18:21');
  assert.equal(working.flex.shiftedMinutes, 21);
  assert.equal(working.remainingText, '08:59:30');

  // 自动上岛窗口跟着顺延到 18:16–18:21。
  assert.equal(
    overtime.autoIslandDue(base, new Date(2026, 10, 23, 18, 15, 59), clockAt),
    false
  );
  assert.equal(
    overtime.autoIslandDue(base, new Date(2026, 10, 23, 18, 16, 0), clockAt),
    true
  );
  assert.equal(
    overtime.autoIslandDue(base, new Date(2026, 10, 23, 18, 21, 0), clockAt),
    false
  );

  // 加班关心在顺延后的 18:31 触发。
  assert.equal(overtime.careDue(base, new Date(2026, 10, 23, 18, 30, 59), clockAt), false);
  assert.equal(overtime.careDue(base, new Date(2026, 10, 23, 18, 31, 0), clockAt), true);

  // 超过弹性窗口按 09:30 封顶，下班 18:30。
  const late = overtime.countdownMetrics(
    base,
    new Date(2026, 10, 23, 9, 50, 0),
    new Date(2026, 10, 23, 9, 45, 0).getTime()
  );
  assert.equal(late.startText, '09:30');
  assert.equal(late.endText, '18:30');
  assert.equal(late.flex.capped, true);
});
