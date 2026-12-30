// 节假日离线数据与倒计时测试：核对国务院通知里的星期与天数，防止手抄出错。
const test = require('node:test');
const assert = require('node:assert/strict');

const calendar = require('../../src/shared/calendar-date.js');
const holidays = require('../../src/shared/holidays.js');

// 官方通知里每个放假区间首日的星期，用来校验日期抄写是否出错。
const NOTICE_WEEKDAYS = {
  '2025-01-01': '周三',
  '2025-01-28': '周二',
  '2025-04-04': '周五',
  '2025-05-01': '周四',
  '2025-05-31': '周六',
  '2025-10-01': '周三',
  '2026-01-01': '周四',
  '2026-02-15': '周日',
  '2026-04-04': '周六',
  '2026-05-01': '周五',
  '2026-06-19': '周五',
  '2026-09-25': '周五',
  '2026-10-01': '周四',
  '2027-01-01': '周五',
  '2027-02-05': '周五',
  '2027-04-03': '周六',
  '2027-05-01': '周六',
  '2027-06-09': '周三',
  '2027-09-15': '周三',
  '2027-10-01': '周五',
};

// 通知里的调休上班日及其星期。
const NOTICE_WORKDAYS = {
  '2025-01-26': '周日',
  '2025-02-08': '周六',
  '2025-04-27': '周日',
  '2025-09-28': '周日',
  '2025-10-11': '周六',
  '2026-01-04': '周日',
  '2026-02-14': '周六',
  '2026-02-28': '周六',
  '2026-05-09': '周六',
  '2026-09-20': '周日',
  '2026-10-10': '周六',
  '2027-01-31': '周日',
  '2027-02-14': '周日',
  '2027-05-08': '周六',
  '2027-09-26': '周日',
  '2027-10-09': '周六',
};

test('放假区间首日的星期与官方通知一致', () => {
  for (const [key, weekday] of Object.entries(NOTICE_WEEKDAYS)) {
    assert.equal(calendar.weekdayLabel(key), weekday, `${key} 应为 ${weekday}`);
    assert.equal(holidays.isHoliday(key), true, `${key} 应为放假日`);
  }
});

test('调休上班日的星期与官方通知一致', () => {
  for (const [key, weekday] of Object.entries(NOTICE_WORKDAYS)) {
    assert.equal(calendar.weekdayLabel(key), weekday, `${key} 应为 ${weekday}`);
    assert.equal(holidays.isWorkday(key), true, `${key} 应为调休上班日`);
    assert.equal(holidays.isHoliday(key), false, `${key} 不应同时是放假日`);
  }
});

test('放假天数与通知一致', () => {
  const lengths = {};
  for (const range of holidays.ranges()) lengths[range.start] = range.totalDays;
  assert.equal(lengths['2025-01-28'], 8); // 春节 8 天
  assert.equal(lengths['2025-10-01'], 8); // 国庆中秋合并 8 天
  assert.equal(lengths['2026-02-15'], 9); // 春节 9 天
  assert.equal(lengths['2027-02-05'], 9);
  assert.equal(lengths['2027-06-09'], 1); // 端午逢周三，1 天
  assert.equal(lengths['2027-09-15'], 1);
  assert.equal(lengths['2026-10-01'], 7);
  assert.equal(lengths['2027-10-01'], 7);
});

test('同一天不会既放假又上班，区间不重叠', () => {
  for (const range of holidays.ranges()) {
    assert.equal(holidays.isWorkday(range.start), false);
  }
  const sorted = holidays.ranges().slice().sort((a, b) => (a.start < b.start ? -1 : 1));
  for (let index = 1; index < sorted.length; index += 1) {
    assert.ok(sorted[index].start > sorted[index - 1].end, '放假区间不应重叠');
  }
});

test('已内置年份为 2025–2027', () => {
  assert.deepEqual(holidays.supportedYears(), [2025, 2026, 2027]);
});

test('最近节假日：进行中、即将到来与数据未覆盖三种情况', () => {
  const during = holidays.nextHoliday('2026-10-02');
  assert.equal(during.state, 'during');
  assert.equal(during.name, '国庆节');
  assert.equal(during.dayIndex, 2);
  assert.equal(during.totalDays, 7);

  const upcoming = holidays.nextHoliday('2026-11-24');
  assert.equal(upcoming.state, 'upcoming');
  assert.equal(upcoming.name, '元旦');
  assert.equal(upcoming.start, '2027-01-01');
  assert.equal(upcoming.daysUntil, 38);

  const eve = holidays.nextHoliday('2026-09-30');
  assert.equal(eve.name, '国庆节');
  assert.equal(eve.daysUntil, 1);

  const unknown = holidays.nextHoliday('2027-12-31');
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.missingYear, 2028);
});

test('调休上班日不算最近节假日', () => {
  const result = holidays.nextHoliday('2026-02-13');
  assert.equal(result.name, '春节');
  assert.equal(result.daysUntil, 2);
});

test('发薪日倒计时：今天、本月未到、跨月与短月兜底', () => {
  const today = calendar.paydayOf('2026-11-15', 15);
  assert.equal(today.state, 'today');
  assert.equal(today.key, '2026-11-15');

  const later = calendar.paydayOf('2026-11-16', 15);
  assert.equal(later.state, 'upcoming');
  assert.equal(later.key, '2026-12-15');
  assert.equal(later.daysUntil, 29);

  const before = calendar.paydayOf('2026-11-24', 15);
  assert.equal(before.key, '2026-12-15');
  assert.equal(before.daysUntil, 21);

  // 12 月 31 日发薪，1 月 1 日看应为 1 月 31 日。
  const nextYear = calendar.paydayOf('2027-01-01', 31);
  assert.equal(nextYear.key, '2027-01-31');
  assert.equal(nextYear.daysUntil, 30);

  // 31 号发薪，2 月按当月最后一天兜底。
  const shortMonth = calendar.paydayOf('2026-02-01', 31);
  assert.equal(shortMonth.key, '2026-02-28');
  assert.equal(shortMonth.daysUntil, 27);
});

test('日期相差天数跨年、跨月都正确', () => {
  assert.equal(calendar.daysBetween('2026-11-24', '2027-01-01'), 38);
  assert.equal(calendar.daysBetween('2026-11-24', '2026-11-24'), 0);
  assert.equal(calendar.daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.equal(calendar.daysBetween('bad', '2026-01-01'), null);
});
