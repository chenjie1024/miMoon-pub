// 日历共享规则测试：月份矩阵、日期校验、期间聚合。
const test = require('node:test');
const assert = require('node:assert/strict');

const calendar = require('../../src/shared/calendar-date.js');

test('月份矩阵固定 42 格，且补齐相邻月份日期', () => {
  const cells = calendar.monthGrid(2026, 11, 1);
  assert.equal(cells.length, 42);
  // 2026-11-01 是周日，周一起始时前面补 6 天（10-26 起）。
  assert.equal(cells[0].key, '2026-10-26');
  assert.equal(cells[0].inMonth, false);
  assert.equal(cells[6].key, '2026-11-01');
  assert.equal(cells[6].inMonth, true);
  assert.equal(cells[41].key, '2026-12-06');
  assert.equal(cells.filter((cell) => cell.inMonth).length, 30);
});

test('周日起始时表头与首格一起前移', () => {
  assert.deepEqual(calendar.weekdayHeaders(1), ['一', '二', '三', '四', '五', '六', '日']);
  assert.deepEqual(calendar.weekdayHeaders(0), ['日', '一', '二', '三', '四', '五', '六']);
  const cells = calendar.monthGrid(2026, 11, 0);
  assert.equal(cells[0].key, '2026-11-01');
});

test('日期校验拦下越界日期', () => {
  assert.equal(calendar.isValidKey('2026-11-24'), true);
  assert.equal(calendar.isValidKey('2028-02-29'), true);
  assert.equal(calendar.isValidKey('2026-02-29'), false);
  assert.equal(calendar.isValidKey('2026-02-31'), false);
  assert.equal(calendar.isValidKey('2026-13-01'), false);
  assert.equal(calendar.isValidKey('2026-1-1'), false);
  assert.equal(calendar.parseKey('2026-11-24').getDate(), 24);
});

test('按月平移自动跨年，天数按闰年正确', () => {
  assert.deepEqual(calendar.shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(calendar.shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.equal(calendar.daysInMonth(2026, 2), 28);
  assert.equal(calendar.daysInMonth(2028, 2), 29);
  assert.equal(calendar.formatMonth(2026, 11), '2026 年 11 月');
  assert.equal(calendar.formatDay('2026-11-24'), '11 月 24 日');
  assert.equal(calendar.weekdayLabel('2026-11-24'), '周二');
});

test('按月 / 按年区间与标题', () => {
  const month = calendar.rangeOf({ scope: 'month', year: 2026, month: 2 });
  assert.equal(month.from, '2026-02-01');
  assert.equal(month.to, '2026-02-28');
  assert.equal(calendar.rangeLabel(month), '2026 年 2 月');

  const year = calendar.rangeOf({ scope: 'year', year: 2026 });
  assert.equal(year.from, '2026-01-01');
  assert.equal(year.to, '2026-12-31');
  assert.equal(calendar.rangeLabel(year), '2026 年');

  const next = calendar.shiftPeriod({ scope: 'month', year: 2026, month: 12 }, 1);
  assert.deepEqual(next, { scope: 'month', year: 2027, month: 1 });
  assert.deepEqual(calendar.shiftPeriod({ scope: 'year', year: 2026 }, -1), {
    scope: 'year',
    year: 2025,
  });
});

test('标签筛选：未选时全通过，选中时命中任意一个', () => {
  const entry = { tags: ['tag-a'] };
  assert.equal(calendar.matchesTags(entry, []), true);
  assert.equal(calendar.matchesTags(entry, ['tag-a']), true);
  assert.equal(calendar.matchesTags(entry, ['tag-b']), false);
  assert.equal(calendar.matchesTags({}, ['tag-a']), false);
});

test('按天分组：日记单独存放，日程按开始时间排序', () => {
  const map = calendar.groupByDay([
    { id: 'e2', day: '2026-11-24', kind: 'event', start: '18:00' },
    { id: 'd1', day: '2026-11-24', kind: 'diary' },
    { id: 'e1', day: '2026-11-24', kind: 'event', start: '09:00' },
    { id: 'e3', day: '2026-11-24', kind: 'event', start: '' },
  ]);
  const bucket = map.get('2026-11-24');
  assert.equal(bucket.diary.id, 'd1');
  assert.deepEqual(
    bucket.events.map((item) => item.id),
    ['e1', 'e2', 'e3']
  );
});

test('统计聚合：天数按不重复日期计，标签计数可跨月', () => {
  const tags = [
    { id: 'tag-work', name: '工作', color: 'violet' },
    { id: 'tag-life', name: '日常', color: 'blue' },
  ];
  const entries = [
    { day: '2026-11-02', kind: 'diary', tags: ['tag-work'] },
    { day: '2026-11-02', kind: 'event', tags: ['tag-work'], done: true },
    { day: '2026-11-03', kind: 'diary', tags: ['tag-work', 'tag-life'] },
    { day: '2026-11-04', kind: 'event', tags: [], done: false },
    { day: '2026-12-01', kind: 'diary', tags: ['tag-life'] },
  ];

  const month = calendar.summarize(entries, tags, { scope: 'month', year: 2026, month: 11 });
  assert.equal(month.totalDays, 3);
  assert.equal(month.diaryCount, 2);
  assert.equal(month.eventCount, 2);
  assert.equal(month.doneEventCount, 1);
  assert.equal(month.untagged.days, 1);
  assert.equal(month.untagged.entries, 1);
  const work = month.tags.find((row) => row.id === 'tag-work');
  assert.equal(work.days, 2);
  assert.equal(work.entries, 3);
  const life = month.tags.find((row) => row.id === 'tag-life');
  assert.equal(life.days, 1);

  const year = calendar.summarize(entries, tags, { scope: 'year', year: 2026 });
  assert.equal(year.totalDays, 4);
  assert.equal(year.diaryCount, 3);
  assert.equal(year.tags.find((row) => row.id === 'tag-life').days, 2);
});
