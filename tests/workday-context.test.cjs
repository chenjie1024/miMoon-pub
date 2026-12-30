// 工作日上下文测试：节假日、调休、默认跟进时段与日程冲突。
const test = require('node:test');
const assert = require('node:assert/strict');

const workday = require('../electron/main/services/workday-context.cjs');

test('国庆假期期间下一个工作日跳过假期，默认跟进落在真实工作日', () => {
  const context = workday.buildWorkdayContext({
    now: new Date(2026, 9, 2, 9, 0).getTime(),
    events: [],
    workStart: '09:00',
    workEnd: '18:00',
  });
  assert.equal(context.today, '2026-10-02');
  assert.equal(context.nextWorkday.day, '2026-10-08');
  assert.equal(context.defaultFollowup.day, '2026-10-08');
  assert.equal(context.workdays[0].day, '2026-10-08');
  assert.equal(context.workdays[0].kind, 'workday');
});

test('调休上班日按工作日处理，内置范围之外回退普通星期', () => {
  const makeup = workday.dayInfo(new Date(2026, 9, 10));
  assert.equal(makeup.day, '2026-10-10');
  assert.equal(makeup.isWorkday, true);
  assert.equal(makeup.kind, 'makeup-workday');

  const unknown = workday.dayInfo(new Date(2029, 0, 6));
  assert.equal(unknown.isWorkday, false);
  assert.equal(unknown.kind, 'unknown-holiday-data');
});

test('默认跟进时间避开已有日程，冲突检测能返回具体条目', () => {
  const events = [
    {
      day: '2026-10-08',
      start: '10:00',
      end: '10:30',
      title: '晨会',
      done: false,
    },
  ];
  const context = workday.buildWorkdayContext({
    now: new Date(2026, 9, 2, 9, 0).getTime(),
    events,
    workStart: '09:00',
    workEnd: '18:00',
  });
  assert.deepEqual(context.defaultFollowup, {
    day: '2026-10-08',
    start: '10:30',
    end: '11:00',
  });
  assert.equal(context.workdays[0].busy.length, 1);
  assert.deepEqual(
    workday.calendarConflicts('2026-10-08', '10:15', '10:45', events).map(
      (item) => item.title
    ),
    ['晨会']
  );
  assert.deepEqual(workday.calendarConflicts('2026-10-08', '11:00', '11:30', events), []);
});
