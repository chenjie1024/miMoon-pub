// 口粮计时器计算规则测试。
const test = require('node:test');
const assert = require('node:assert/strict');

const salary = require('../src/shared/salary-timer.js');

function config(extra = {}) {
  return salary.sanitizeConfig({
    workStart: '09:00',
    workEnd: '18:00',
    salary: 21000,
    restMode: 'double',
    restWeekdays: [0, 6],
    restDates: [],
    offDates: [],
    ...extra,
  });
}

test('时间解析与格式化', () => {
  assert.equal(salary.parseClock('09:30'), 570);
  assert.equal(salary.parseClock('9:05'), 545);
  assert.equal(salary.parseClock('24:00'), null);
  assert.equal(salary.parseClock('ab:cd'), null);
  assert.equal(salary.formatClock(0), '00:00');
  assert.equal(salary.formatClock(545), '09:05');
  assert.equal(salary.formatClock(1439), '23:59');
});

test('非法配置回退到安全默认值', () => {
  const normalized = salary.sanitizeConfig({
    workStart: '18:00',
    workEnd: '09:00',
    salary: -100,
    restMode: 'unknown',
    restWeekdays: [0, 6, 8, 3.5, 0],
    restDates: ['2026-11-23', '2026-11-23', 'bad-date'],
    offDates: ['2026-11-23', '2026-11-23', 'bad-date'],
  });
  assert.equal(normalized.workStart, '09:00');
  assert.equal(normalized.workEnd, '18:00');
  assert.equal(normalized.salary, 0);
  assert.equal(normalized.restMode, 'double');
  assert.deepEqual(normalized.restWeekdays, [0, 6]);
  assert.deepEqual(normalized.restDates, ['2026-11-23']);
  assert.deepEqual(normalized.offDates, ['2026-11-23']);

  // 缺少选择时默认按周末休息；最多只能选 6 个休息星期。
  assert.deepEqual(salary.sanitizeConfig({}).restWeekdays, [0, 6]);
  assert.deepEqual(
    salary.sanitizeConfig({ restWeekdays: [0, 1, 2, 3, 4, 5, 6] }).restWeekdays,
    [0, 1, 2, 3, 4, 5]
  );
});

test('当月工作日按休息制度折算', () => {
  const november = new Date(2026, 10, 1);
  assert.equal(salary.countWorkdays(november, config({ restMode: 'double' })), 21);
  assert.equal(salary.countWorkdays(november, config({ restMode: 'single' })), 25);
  assert.equal(
    salary.countWorkdays(november, config({ restMode: 'custom', restWeekdays: [0, 6] })),
    21
  );
  assert.equal(
    salary.countWorkdays(november, config({ restMode: 'custom', restWeekdays: [0] })),
    25
  );
  assert.equal(
    salary.countWorkdays(
      november,
      config({ restMode: 'custom', restWeekdays: [1, 3] })
    ),
    21
  );
  // 固定周末休息 + 额外指定 11 月 23 日休息，工作日再减一天。
  assert.equal(
    salary.countWorkdays(
      november,
      config({ restMode: 'custom', restWeekdays: [0, 6], restDates: ['2026-11-23'] })
    ),
    20
  );
  // 指定日期与固定星期重叠时只扣一次。
  assert.equal(
    salary.countWorkdays(
      november,
      config({ restMode: 'custom', restWeekdays: [1], restDates: ['2026-11-23'] })
    ),
    25
  );
});

test('每秒口粮按当月工作日与每日工时折算', () => {
  const rates = salary.ratesFor(config({ salary: 21000 }), new Date(2026, 10, 23));
  assert.equal(rates.workdays, 21);
  assert.equal(rates.dailyMinutes, 540);
  assert.equal(rates.dailySeconds, 32400);
  assert.ok(Math.abs(rates.perSecond - 21000 / (21 * 32400)) < 1e-12);
  assert.ok(Math.abs(rates.perDay - 1000) < 1e-9);
});

test('今日状态与已赚口粮按上班时段推进', () => {
  const base = config({ salary: 21000 });

  const before = salary.computeMetrics(base, new Date(2026, 10, 23, 8, 30));
  assert.equal(before.status, 'before');
  assert.equal(before.todayEarned, 0);

  const working = salary.computeMetrics(base, new Date(2026, 10, 23, 10, 0));
  assert.equal(working.status, 'working');
  assert.ok(Math.abs(working.todayEarned - working.perSecond * 3600) < 1e-9);
  assert.ok(working.monthEarned > 0);

  const after = salary.computeMetrics(base, new Date(2026, 10, 23, 19, 0));
  assert.equal(after.status, 'after');
  assert.ok(Math.abs(after.todayEarned - after.perDay) < 1e-9);
});

test('双休周末不累计，月末累计等于月薪', () => {
  const base = config({ salary: 21000 });
  const saturday = salary.computeMetrics(base, new Date(2026, 10, 28, 10, 0));
  assert.equal(saturday.status, 'rest');
  assert.equal(saturday.dayState, 'weekend');
  assert.equal(saturday.todayEarned, 0);

  const endOfMonth = salary.computeMetrics(base, new Date(2026, 10, 30, 23, 0));
  assert.ok(Math.abs(endOfMonth.monthEarned - 21000) < 1e-9);
});

test('手动休息日暂停当天计时并扣减当月累计', () => {
  const base = config({ salary: 21000, offDates: ['2026-11-23'] });
  const monday = salary.computeMetrics(base, new Date(2026, 10, 23, 10, 0));
  assert.equal(monday.status, 'rest');
  assert.equal(monday.todayOff, true);
  assert.equal(monday.todayEarned, 0);

  const normal = salary.computeMetrics(
    config({ salary: 21000 }),
    new Date(2026, 10, 23, 10, 0)
  );
  assert.ok(normal.todayEarned > 0);
  assert.ok(normal.monthEarned > monday.monthEarned);
});

test('自定义月休按勾选的星期和具体日期休息', () => {
  const weekend = config({ restMode: 'custom', restWeekdays: [0, 6] });
  const saturday = salary.computeMetrics(weekend, new Date(2026, 10, 28, 10, 0));
  assert.equal(saturday.status, 'rest');
  assert.equal(saturday.plannedRest, true);

  const weekdayOff = config({ restMode: 'custom', restWeekdays: [1, 3] });
  assert.equal(
    salary.computeMetrics(weekdayOff, new Date(2026, 10, 25, 10, 0)).status,
    'rest'
  );
  assert.equal(
    salary.computeMetrics(weekdayOff, new Date(2026, 10, 24, 10, 0)).status,
    'working'
  );

  // 指定日期休息，即使不是固定休息星期。
  const dateOff = config({
    restMode: 'custom',
    restWeekdays: [0, 6],
    restDates: ['2026-11-24'],
  });
  assert.equal(
    salary.computeMetrics(dateOff, new Date(2026, 10, 24, 10, 0)).status,
    'rest'
  );

  // 手动「今天休息」仍然可以在工作日额外暂停。
  const manual = config({
    restMode: 'custom',
    restWeekdays: [0, 6],
    offDates: ['2026-11-24'],
  });
  const manualMetrics = salary.computeMetrics(manual, new Date(2026, 10, 24, 10, 0));
  assert.equal(manualMetrics.status, 'rest');
  assert.equal(manualMetrics.todayOff, true);
});

test('单休周日休息、周六上班', () => {
  const base = config({ restMode: 'single' });
  const sunday = salary.computeMetrics(base, new Date(2026, 10, 29, 10, 0));
  const saturday = salary.computeMetrics(base, new Date(2026, 10, 28, 10, 0));
  assert.equal(sunday.status, 'rest');
  assert.equal(saturday.status, 'working');
});

test('表单预览返回折算信息', () => {
  // 固定到 2026 年 11 月，避免测试随着当前月份变化（12 月有 31 天）。
  const preview = salary.preview(config({ salary: 21000 }), new Date(2026, 10, 15, 10, 0));
  assert.equal(preview.monthDays, 30);
  assert.equal(preview.workdays, 21);
  assert.equal(preview.restDays, 9);
  assert.equal(preview.dailyMinutes, 540);
  assert.ok(preview.perSecond > 0);
  assert.ok(preview.perDay > 0);
  assert.equal(preview.flex.enabled, false);
  assert.equal(salary.formatDuration(3600), '1 小时');
  assert.equal(salary.formatDuration(3660), '1 小时 1 分');
  assert.equal(salary.formatDuration(120), '2 分钟');
});

test('弹性时间清洗与窗口', () => {
  const normalized = config({ flexMinutes: 30 });
  assert.equal(normalized.flexMinutes, 30);
  assert.deepEqual(salary.flexWindow(normalized), {
    enabled: true,
    minutes: 30,
    start: '09:00',
    end: '09:30',
    startMinutes: 540,
    endMinutes: 570,
  });

  // 非法值回退 0，负数/超大值被夹取，窗口不能越过下班时间。
  assert.equal(salary.sanitizeFlexMinutes(undefined, 540, 1080), 0);
  assert.equal(salary.sanitizeFlexMinutes(-30, 540, 1080), 0);
  assert.equal(salary.sanitizeFlexMinutes(999, 540, 1080), salary.MAX_FLEX_MINUTES);
  assert.equal(salary.sanitizeFlexMinutes(30, 540, 560), 19);
  assert.equal(salary.sanitizeFlexMinutes(60, 540, 545), 4);
});

test('弹性到岗按实际分钟顺延下班', () => {
  const base = config({ salary: 21000, flexMinutes: 30 });
  const clockAt = new Date(2026, 10, 23, 9, 21, 10).getTime();

  const working = salary.computeMetrics(
    base,
    new Date(2026, 10, 23, 9, 21, 30),
    clockAt
  );
  assert.equal(working.status, 'working');
  assert.equal(working.startText, '09:21');
  assert.equal(working.endText, '18:21');
  assert.equal(working.flex.recorded, true);
  assert.equal(working.flex.capped, false);
  assert.equal(working.flex.shiftedMinutes, 21);
  assert.ok(Math.abs(working.elapsedSeconds - 30) < 1e-9);

  const beforeShiftEnd = salary.computeMetrics(
    base,
    new Date(2026, 10, 23, 18, 0, 0),
    clockAt
  );
  assert.equal(beforeShiftEnd.status, 'working');
  assert.ok(Math.abs(beforeShiftEnd.remainingSeconds - 21 * 60) < 1e-9);

  const after = salary.computeMetrics(
    base,
    new Date(2026, 10, 23, 18, 21, 0),
    clockAt
  );
  assert.equal(after.status, 'after');
  assert.ok(Math.abs(after.todayEarned - after.perDay) < 1e-9);
  // 每日工时与每秒口粮不因弹性而改变。
  assert.equal(after.dailyMinutes, 540);
});

test('超过弹性窗口封顶到窗口末端', () => {
  const base = config({ salary: 21000, flexMinutes: 30 });
  const clockAt = new Date(2026, 10, 23, 9, 45, 0).getTime();
  const metrics = salary.computeMetrics(
    base,
    new Date(2026, 10, 23, 9, 50, 0),
    clockAt
  );
  assert.equal(metrics.startText, '09:30');
  assert.equal(metrics.endText, '18:30');
  assert.equal(metrics.flex.capped, true);
  assert.equal(metrics.flex.shiftedMinutes, 30);
});

test('早到、关闭弹性与跨天记录都退回标准时间', () => {
  const flex = config({ salary: 21000, flexMinutes: 30 });
  const early = new Date(2026, 10, 23, 8, 50, 0).getTime();
  const earlyMetrics = salary.computeMetrics(
    flex,
    new Date(2026, 10, 23, 10, 0, 0),
    early
  );
  assert.equal(earlyMetrics.startText, '09:00');
  assert.equal(earlyMetrics.endText, '18:00');
  assert.equal(earlyMetrics.flex.shiftedMinutes, 0);

  const clockAt = new Date(2026, 10, 23, 9, 21, 0).getTime();
  const disabled = salary.computeMetrics(
    config({ salary: 21000, flexMinutes: 0 }),
    new Date(2026, 10, 23, 10, 0, 0),
    clockAt
  );
  assert.equal(disabled.startText, '09:00');
  assert.equal(disabled.endText, '18:00');

  // 昨天的记录不影响今天。
  const nextDay = salary.computeMetrics(
    flex,
    new Date(2026, 10, 24, 10, 0, 0),
    clockAt
  );
  assert.equal(nextDay.startText, '09:00');
  assert.equal(nextDay.flex.recorded, false);
});
