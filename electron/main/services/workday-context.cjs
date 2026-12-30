// 工作日与日程上下文：按本机时间、现有节假日数据和日历事件，给 Agent 提供真实排期依据。
// 这里只做确定性计算，不读写数据库，也不依赖窗口层。

const holidays = require('../../../src/shared/holidays.js');

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DEFAULT_WORK_START = '09:00';
const DEFAULT_WORK_END = '18:00';

// 把本地日期格式化成 YYYY-MM-DD。
function dayKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 校验 HH:MM，非法时回退默认值。
function clock(value, fallback) {
  const text = String(value || '').trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : fallback;
}

// 把 HH:MM 转成分钟数。
function minutesOf(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

// 把分钟数转回 HH:MM。
function clockOf(minutes) {
  const safe = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutes)));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(
    2,
    '0'
  )}`;
}

// 判断一天是工作日、节假日还是调休上班日；超出内置范围时按星期回退。
function dayInfo(date) {
  const key = dayKey(date);
  const info = holidays.holidayOf(key);
  const weekday = date.getDay();
  if (info && info.isHoliday) {
    return {
      day: key,
      weekday: WEEKDAYS[weekday],
      isWorkday: false,
      kind: 'holiday',
      label: info.name || '法定节假日',
    };
  }
  if (info && info.isWorkday) {
    return {
      day: key,
      weekday: WEEKDAYS[weekday],
      isWorkday: true,
      kind: 'makeup-workday',
      label: info.name ? `${info.name}调休上班` : '调休上班',
    };
  }
  if (info) {
    return {
      day: key,
      weekday: WEEKDAYS[weekday],
      isWorkday: weekday >= 1 && weekday <= 5,
      kind: 'holiday-data',
      label: info.name || '',
    };
  }
  const covered = holidays.supportedYears().includes(date.getFullYear());
  const isWorkday = weekday >= 1 && weekday <= 5;
  return {
    day: key,
    weekday: WEEKDAYS[weekday],
    isWorkday,
    kind: covered ? 'workday' : 'unknown-holiday-data',
    label: isWorkday ? '' : '周末',
  };
}

// 清洗未来 14 天内的日程，忽略已完成与无开始时间的条目。
function upcomingEvents(events, today, horizonDay) {
  const list = [];
  for (const item of Array.isArray(events) ? events : []) {
    if (!item || item.done) continue;
    const day = String(item.day || '');
    if (!day || day < today || day > horizonDay) continue;
    const start = clock(item.start, '');
    if (!start) continue;
    const end = clock(item.end, '');
    list.push({
      day,
      start,
      end: end && end >= start ? end : clockOf(minutesOf(start) + 30),
      title: String(item.title || '').trim().slice(0, 120),
    });
  }
  return list.sort((left, right) =>
    `${left.day} ${left.start}`.localeCompare(`${right.day} ${right.start}`)
  );
}

// 判断两个时间段是否重叠；结束时间缺失时按 30 分钟处理。
function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  const leftStart = minutesOf(aStart);
  const rightStart = minutesOf(bStart);
  if (leftStart == null || rightStart == null) return false;
  const leftEnd = minutesOf(aEnd) ?? leftStart + 30;
  const rightEnd = minutesOf(bEnd) ?? rightStart + 30;
  return leftStart < rightEnd && leftEnd > rightStart;
}

// 找出指定日期时间与已有日程的冲突。
function calendarConflicts(day, start, end, events) {
  const matches = [];
  for (const item of Array.isArray(events) ? events : []) {
    if (!item || item.done || String(item.day || '') !== String(day || '')) continue;
    if (intervalsOverlap(start, end, item.start, item.end)) {
      matches.push({
        day: String(item.day),
        start: String(item.start || ''),
        end: String(item.end || ''),
        title: String(item.title || '').trim().slice(0, 120),
      });
    }
    if (matches.length >= 4) break;
  }
  return matches;
}

// 给一个工作日挑选默认跟进时段，优先 10:00 并避开已有日程。
function pickFollowupSlot(workday, preferredStart = '10:00') {
  if (!workday || !Array.isArray(workday.busy)) return null;
  const startMinute = minutesOf(preferredStart) ?? 10 * 60;
  const endMinute = Math.max(startMinute + 30, minutesOf(workday.workEnd) ?? 18 * 60);
  for (let minute = startMinute; minute + 30 <= endMinute; minute += 30) {
    const start = clockOf(minute);
    const end = clockOf(minute + 30);
    const conflict = workday.busy.some((item) =>
      intervalsOverlap(start, end, item.start, item.end)
    );
    if (!conflict) return { day: workday.day, start, end };
  }
  return { day: workday.day, start: clockOf(startMinute), end: clockOf(startMinute + 30) };
}

// 构造发给 Agent 的工作日、忙碌区间与默认跟进时间。
function buildWorkdayContext(input = {}) {
  const now = Number(input.now) || Date.now();
  const date = new Date(now);
  const today = dayKey(date);
  const horizonDate = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 13);
  const horizonDay = dayKey(horizonDate);
  const events = upcomingEvents(input.events, today, horizonDay);
  const workStart = clock(input.workStart, DEFAULT_WORK_START);
  const workEnd = clock(input.workEnd, DEFAULT_WORK_END);
  const safeStart = workStart < workEnd ? workStart : DEFAULT_WORK_START;
  const safeEnd = workStart < workEnd ? workEnd : DEFAULT_WORK_END;
  const workdays = [];

  for (let offset = 0; offset <= 30 && workdays.length < 10; offset += 1) {
    const current = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
    const info = dayInfo(current);
    if (!info.isWorkday) continue;
    workdays.push({
      ...info,
      workStart: safeStart,
      workEnd: safeEnd,
      busy: events
        .filter((event) => event.day === info.day)
        .map((event) => ({ start: event.start, end: event.end, title: event.title })),
    });
  }

  const tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
  const tomorrowInfo = dayInfo(tomorrow);
  const nextWorkday =
    workdays.find((item) => item.day >= tomorrowInfo.day) || workdays[0] || null;
  return {
    today,
    localTime: `${String(date.getHours()).padStart(2, '0')}:${String(
      date.getMinutes()
    ).padStart(2, '0')}`,
    weekday: WEEKDAYS[date.getDay()],
    workHours: { start: safeStart, end: safeEnd },
    nextWorkday: nextWorkday
      ? { day: nextWorkday.day, weekday: nextWorkday.weekday, label: nextWorkday.label }
      : null,
    defaultFollowup: nextWorkday ? pickFollowupSlot(nextWorkday) : null,
    workdays,
    upcomingEvents: events,
    holidayDataYears: holidays.supportedYears(),
  };
}

module.exports = {
  dayInfo,
  calendarConflicts,
  buildWorkdayContext,
};
