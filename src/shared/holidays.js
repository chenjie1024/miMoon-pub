// 中国法定节假日离线数据：2025–2027 年国务院办公厅放假安排（含调休上班日）。
// 纯离线、不联网；新增年份时在这里补一段，其余逻辑无需改动。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./calendar-date.js'));
  } else {
    root.MiHolidays = factory(root.MiCalendar);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (calendar) {
  // 每年一段：ranges 为放假区间，workdays 为调休上班日。
  // 来源：中国政府网《国务院办公厅关于 XXXX 年部分节假日安排的通知》。
  const YEARS = {
    2025: {
      source: '国办发明电〔2024〕12号',
      ranges: [
        { name: '元旦', start: '2025-01-01', end: '2025-01-01' },
        { name: '春节', start: '2025-01-28', end: '2025-02-04' },
        { name: '清明节', start: '2025-04-04', end: '2025-04-06' },
        { name: '劳动节', start: '2025-05-01', end: '2025-05-05' },
        { name: '端午节', start: '2025-05-31', end: '2025-06-02' },
        { name: '国庆节、中秋节', start: '2025-10-01', end: '2025-10-08' },
      ],
      workdays: ['2025-01-26', '2025-02-08', '2025-04-27', '2025-09-28', '2025-10-11'],
    },
    2026: {
      source: '国办发明电〔2025〕7号',
      ranges: [
        { name: '元旦', start: '2026-01-01', end: '2026-01-03' },
        { name: '春节', start: '2026-02-15', end: '2026-02-23' },
        { name: '清明节', start: '2026-04-04', end: '2026-04-06' },
        { name: '劳动节', start: '2026-05-01', end: '2026-05-05' },
        { name: '端午节', start: '2026-06-19', end: '2026-06-21' },
        { name: '中秋节', start: '2026-09-25', end: '2026-09-27' },
        { name: '国庆节', start: '2026-10-01', end: '2026-10-07' },
      ],
      workdays: [
        '2026-01-04',
        '2026-02-14',
        '2026-02-28',
        '2026-05-09',
        '2026-09-20',
        '2026-10-10',
      ],
    },
    2027: {
      source: '国办发明电〔2026〕10号',
      ranges: [
        { name: '元旦', start: '2027-01-01', end: '2027-01-03' },
        { name: '春节', start: '2027-02-05', end: '2027-02-13' },
        { name: '清明节', start: '2027-04-03', end: '2027-04-05' },
        { name: '劳动节', start: '2027-05-01', end: '2027-05-05' },
        { name: '端午节', start: '2027-06-09', end: '2027-06-09' },
        { name: '中秋节', start: '2027-09-15', end: '2027-09-15' },
        { name: '国庆节', start: '2027-10-01', end: '2027-10-07' },
      ],
      workdays: ['2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09'],
    },
  };

  // 日期 -> { isHoliday, isWorkday, name, dayIndex, totalDays } 的索引。
  const dayIndex = new Map();
  // 所有放假日历区间，按开始日期排序，用于「最近节假日」。
  const ranges = [];

  // 展开一个放假区间。
  function expandRange(range) {
    const days = [];
    let key = range.start;
    let guard = 0;
    while (key <= range.end && guard < 60) {
      days.push(key);
      key = calendar.addDays(key, 1);
      guard += 1;
    }
    return days;
  }

  // 模块加载时一次性建索引：数据量小，查询全走 Map。
  for (const [yearKey, data] of Object.entries(YEARS)) {
    const year = Number(yearKey);
    for (const range of data.ranges) {
      const days = expandRange(range);
      ranges.push({
        name: range.name,
        start: range.start,
        end: range.end,
        year,
        totalDays: days.length,
      });
      days.forEach((key, index) => {
        dayIndex.set(key, {
          isHoliday: true,
          isWorkday: false,
          name: range.name,
          start: range.start,
          end: range.end,
          year,
          dayIndex: index + 1,
          totalDays: days.length,
        });
      });
    }
    for (const key of data.workdays) {
      if (dayIndex.has(key)) continue;
      dayIndex.set(key, {
        isHoliday: false,
        isWorkday: true,
        name: '调休上班',
        start: key,
        end: key,
        year,
        dayIndex: 0,
        totalDays: 0,
      });
    }
  }
  ranges.sort((left, right) => (left.start < right.start ? -1 : left.start > right.start ? 1 : 0));

  // 已内置的年份，升序。
  function supportedYears() {
    return Object.keys(YEARS)
      .map(Number)
      .sort((left, right) => left - right);
  }

  // 某天的节假日信息；普通日期返回 null。
  function holidayOf(key) {
    return dayIndex.get(String(key || '')) || null;
  }

  // 是否法定节假日（放假日）。
  function isHoliday(key) {
    const info = holidayOf(key);
    return Boolean(info && info.isHoliday);
  }

  // 是否调休上班日。
  function isWorkday(key) {
    const info = holidayOf(key);
    return Boolean(info && info.isWorkday);
  }

  // 最近的节假日：正在进行时返回假期进度，否则返回下一个假期与天数。
  // 数据未覆盖时返回 state: 'unknown'，界面据此提示「需更新数据」而不是乱算。
  function nextHoliday(fromKey) {
    const key = String(fromKey || '');
    const current = holidayOf(key);
    if (current && current.isHoliday) {
      return { state: 'during', daysUntil: 0, ...current };
    }
    const next = ranges.find((range) => range.start > key);
    if (!next) {
      return {
        state: 'unknown',
        name: '',
        daysUntil: null,
        missingYear: Number(key.slice(0, 4)) + 1,
      };
    }
    return {
      state: 'upcoming',
      daysUntil: calendar.daysBetween(key, next.start),
      ...next,
    };
  }

  return {
    YEARS,
    supportedYears,
    holidayOf,
    isHoliday,
    isWorkday,
    nextHoliday,
    ranges: () => ranges.slice(),
  };
});
