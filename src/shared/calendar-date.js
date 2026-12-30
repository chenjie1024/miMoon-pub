// 日历共享规则：月份矩阵、日期文案、标签筛选与统计聚合。
// 同一份文件在渲染层挂到 window.MiCalendar，在 Node 侧可 require，供测试复用。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MiCalendar = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
  const WEEKDAY_LABEL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const DAY_KEYS = /^(\d{4})-(\d{2})-(\d{2})$/;
  // 月历固定 6 行，避免切换月份时格子数量跳动。
  const CELL_COUNT = 42;
  const SCOPES = ['month', 'year'];

  // 补齐两位数字，日期键与时间都用它。
  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  // 拼出 YYYY-MM-DD，month 从 1 开始。
  function makeKey(year, month, day) {
    return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  // 解析日期键；越界日期（如 2026-02-31）返回 null，避免脏数据进入日历。
  function parseKey(key) {
    const match = DAY_KEYS.exec(String(key || ''));
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(year, month - 1, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  // 判断是否为合法日期键。
  function isValidKey(key) {
    return parseKey(key) !== null;
  }

  // 把 Date 转成日期键。
  function keyOfDate(date) {
    const target = date instanceof Date ? date : new Date();
    return makeKey(target.getFullYear(), target.getMonth() + 1, target.getDate());
  }

  // 今天的日期键。
  function todayKey(now) {
    return keyOfDate(now instanceof Date ? now : new Date());
  }

  // 某个月的天数；month 从 1 开始。
  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  // 星期序号：0 为周日，6 为周六。
  function weekdayOfKey(key) {
    const date = parseKey(key);
    return date ? date.getDay() : 0;
  }

  // 星期文案，如「周二」。
  function weekdayLabel(key) {
    return WEEKDAY_LABEL[weekdayOfKey(key)];
  }

  // 按周起始日轮转的星期短标签，用于表头。
  function weekdayHeaders(weekStart) {
    const start = weekStart === 0 ? 0 : 1;
    const list = [];
    for (let index = 0; index < 7; index += 1) {
      list.push(WEEKDAY_SHORT[(start + index) % 7]);
    }
    return list;
  }

  // 月份平移，自动跨年。
  function shiftMonth(year, month, delta) {
    const base = new Date(year, month - 1 + Number(delta || 0), 1);
    return { year: base.getFullYear(), month: base.getMonth() + 1 };
  }

  // 月份矩阵：始终返回 42 个格子，包含上月与下月补齐日期。
  function monthGrid(year, month, weekStart) {
    const start = weekStart === 0 ? 0 : 1;
    const firstWeekday = new Date(year, month - 1, 1).getDay();
    const offset = (firstWeekday - start + 7) % 7;
    const cells = [];
    for (let index = 0; index < CELL_COUNT; index += 1) {
      const date = new Date(year, month - 1, 1 - offset + index);
      const cellYear = date.getFullYear();
      const cellMonth = date.getMonth() + 1;
      cells.push({
        key: makeKey(cellYear, cellMonth, date.getDate()),
        day: date.getDate(),
        month: cellMonth,
        year: cellYear,
        inMonth: cellYear === year && cellMonth === month,
        weekday: date.getDay(),
      });
    }
    return cells;
  }

  // 「2026 年 11 月」这类月份标题。
  function formatMonth(year, month) {
    return `${year} 年 ${month} 月`;
  }

  // 「11 月 24 日」这类日期标题。
  function formatDay(key) {
    const date = parseKey(key);
    if (!date) return '';
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  }

  // 把时间段转换成日期键区间；统计与筛选都以它为准。
  function rangeOf(period) {
    const scope = period && SCOPES.includes(period.scope) ? period.scope : 'month';
    const year = Number(period && period.year) || new Date().getFullYear();
    if (scope === 'year') {
      return { scope, year, from: makeKey(year, 1, 1), to: makeKey(year, 12, 31) };
    }
    const month = Math.min(12, Math.max(1, Number(period && period.month) || 1));
    return {
      scope,
      year,
      month,
      from: makeKey(year, month, 1),
      to: makeKey(year, month, daysInMonth(year, month)),
    };
  }

  // 时间段标题：年视图只显示年份。
  function rangeLabel(period) {
    const range = rangeOf(period);
    return range.scope === 'year' ? `${range.year} 年` : formatMonth(range.year, range.month);
  }

  // 期间平移：年视图按年，月视图按月。
  function shiftPeriod(period, delta) {
    const range = rangeOf(period);
    if (range.scope === 'year') return { scope: 'year', year: range.year + Number(delta || 0) };
    const next = shiftMonth(range.year, range.month, delta);
    return { scope: 'month', year: next.year, month: next.month };
  }

  // 判断条目是否落在区间内。
  function inRange(entry, range) {
    const day = String((entry && entry.day) || '');
    return day >= range.from && day <= range.to;
  }

  // 标签筛选：未选标签时不过滤，选了标签则命中任意一个即可。
  function matchesTags(entry, tagIds) {
    const filter = Array.isArray(tagIds) ? tagIds : [];
    if (!filter.length) return true;
    const tags = Array.isArray(entry && entry.tags) ? entry.tags : [];
    return tags.some((id) => filter.includes(id));
  }

  // 按天分组，渲染月历格与当日面板都从这里取数据。
  function groupByDay(entries) {
    const map = new Map();
    for (const entry of Array.isArray(entries) ? entries : []) {
      const day = String((entry && entry.day) || '');
      if (!day) continue;
      const bucket = map.get(day) || { diary: null, events: [] };
      if (entry.kind === 'diary') {
        if (!bucket.diary) bucket.diary = entry;
      } else {
        bucket.events.push(entry);
      }
      map.set(day, bucket);
    }
    for (const bucket of map.values()) {
      bucket.events.sort((left, right) => {
        const leftStart = String(left.start || '99:99');
        const rightStart = String(right.start || '99:99');
        if (leftStart !== rightStart) return leftStart < rightStart ? -1 : 1;
        return Number(left.createdAt || 0) - Number(right.createdAt || 0);
      });
    }
    return map;
  }

  // 汇总一个时间段内的记录与标签占比。
  function summarize(entries, tags, period) {
    const range = rangeOf(period);
    const tagList = Array.isArray(tags) ? tags : [];
    const rows = new Map();
    for (const tag of tagList) {
      rows.set(tag.id, {
        id: tag.id,
        name: tag.name,
        color: tag.color,
        days: new Set(),
        entries: 0,
      });
    }
    const untagged = { days: new Set(), entries: 0 };
    const allDays = new Set();
    let diaryCount = 0;
    let eventCount = 0;
    let doneEventCount = 0;

    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!inRange(entry, range)) continue;
      const day = String(entry.day || '');
      allDays.add(day);
      if (entry.kind === 'diary') diaryCount += 1;
      else {
        eventCount += 1;
        if (entry.done) doneEventCount += 1;
      }
      const entryTags = Array.isArray(entry.tags) ? entry.tags : [];
      const known = entryTags.filter((id) => rows.has(id));
      if (!known.length) {
        untagged.days.add(day);
        untagged.entries += 1;
      }
      for (const id of known) {
        const row = rows.get(id);
        row.days.add(day);
        row.entries += 1;
      }
    }

    const tagRows = Array.from(rows.values())
      .map((row) => ({
        id: row.id,
        name: row.name,
        color: row.color,
        days: row.days.size,
        entries: row.entries,
      }))
      .sort((left, right) => {
        if (right.entries !== left.entries) return right.entries - left.entries;
        return tagList.findIndex((tag) => tag.id === left.id) -
          tagList.findIndex((tag) => tag.id === right.id);
      });

    return {
      range,
      label: rangeLabel(range),
      totalDays: allDays.size,
      diaryCount,
      eventCount,
      doneEventCount,
      tags: tagRows,
      untagged: { days: untagged.days.size, entries: untagged.entries },
    };
  }

  // 日期加减天数，供「今天 / 明天」这类快捷按钮使用。
  function addDays(key, days) {
    const date = parseKey(key) || new Date();
    date.setDate(date.getDate() + Number(days || 0));
    return keyOfDate(date);
  }

  // 两个日期键相差的天数；用 UTC 计算，跨时区/夏令时都不会差一天。
  function daysBetween(fromKey, toKey) {
    const from = parseKey(fromKey);
    const to = parseKey(toKey);
    if (!from || !to) return null;
    const start = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const end = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((end - start) / 86400000);
  }

  // 下一个发薪日：每月固定日，遇到短月按当月最后一天。
  // 返回 { state: 'today'|'upcoming', key, daysUntil }。
  function paydayOf(fromKey, dayOfMonth) {
    const from = parseKey(fromKey);
    if (!from) return null;
    const day = Math.min(31, Math.max(1, Math.round(Number(dayOfMonth) || 1)));
    const year = from.getFullYear();
    const month = from.getMonth() + 1;
    const clampDay = (targetYear, targetMonth) => Math.min(day, daysInMonth(targetYear, targetMonth));
    const current = makeKey(year, month, clampDay(year, month));
    if (current === fromKey) return { state: 'today', key: current, daysUntil: 0 };
    if (current > fromKey) {
      return { state: 'upcoming', key: current, daysUntil: daysBetween(fromKey, current) };
    }
    const next = shiftMonth(year, month, 1);
    const key = makeKey(next.year, next.month, clampDay(next.year, next.month));
    return { state: 'upcoming', key, daysUntil: daysBetween(fromKey, key) };
  }

  return {
    WEEKDAY_SHORT,
    WEEKDAY_LABEL,
    CELL_COUNT,
    pad2,
    makeKey,
    parseKey,
    isValidKey,
    keyOfDate,
    todayKey,
    daysInMonth,
    weekdayOfKey,
    weekdayLabel,
    weekdayHeaders,
    shiftMonth,
    monthGrid,
    formatMonth,
    formatDay,
    rangeOf,
    rangeLabel,
    shiftPeriod,
    inRange,
    matchesTags,
    groupByDay,
    summarize,
    addDays,
    daysBetween,
    paydayOf,
  };
});
