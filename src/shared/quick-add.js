// 一句话记下：把「明天10点 见客户 #工作 !高」解析成任务字段，
// 也负责 /f 搜索与 /t 专注两个命令。主进程与渲染层共用同一份实现。
//
// 约束：
// - 只认「空白分隔的 token」，避免把标题里的普通数字误判成时间；
// - 日期 / 时间 / 标签 / 优先级只从 token 上剥离，剩下的原样拼回标题；
// - 日期统一写成 YYYY-MM-DD，时间统一写成 HH:mm，方便直接写进任务。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiQuickAdd = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MIN_FOCUS_MINUTES = 5;
  const MAX_FOCUS_MINUTES = 120;
  const DEFAULT_FOCUS_MINUTES = 25;

  const WEEKDAY_INDEX = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
  const PRIORITY_ALIASES = {
    高: 'high',
    急: 'high',
    high: 'high',
    中: 'normal',
    normal: 'normal',
    低: 'low',
    low: 'low',
  };
  const MERIDIEMS = new Set(['上午', '中午', '下午', '晚上', '凌晨']);

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function dateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  // 周一 = 1，周日 = 7。
  function isoWeekday(date) {
    return date.getDay() === 0 ? 7 : date.getDay();
  }

  // 生成一个真实存在的日期；非法月日返回 null（2026-02-31 不合法）。
  function makeDate(year, month, day) {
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

  // 明确写了月日时，如果今年已经过去，按明年的同一天处理。
  function futureOrNextYear(year, month, day, now) {
    const date = makeDate(year, month, day);
    if (!date) return null;
    if (date < startOfDay(now)) {
      return makeDate(year + 1, month, day);
    }
    return date;
  }

  // 解析时间片段：10点 / 10:30 / 下午3点半 / 晚上8点。
  // 返回 { hour, minute } 或 null。
  function parseTime(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    const match = /^(上午|中午|下午|晚上|凌晨)?(\d{1,2})(?:点|:|时)(半|\d{1,2})?分?$/.exec(text);
    if (!match) return null;
    let hour = Number(match[2]);
    let minute = 0;
    if (match[3] === '半') minute = 30;
    else if (match[3]) minute = Number(match[3]);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    if (minute > 59) return null;
    const meridiem = match[1] || '';
    if (meridiem === '下午' || meridiem === '晚上') {
      if (hour < 12) hour += 12;
    } else if (meridiem === '中午') {
      if (hour < 11) hour += 12;
    } else if (meridiem === '凌晨' || meridiem === '上午') {
      if (hour === 12) hour = 0;
    }
    if (hour > 23) return null;
    return { hour, minute };
  }

  // 解析日期片段（不含时间），返回 Date 或 null。
  function parseDate(raw, now) {
    const text = String(raw || '').trim();
    if (!text) return null;
    if (text === '今天') return startOfDay(now);
    if (text === '明天') return addDays(now, 1);
    if (text === '后天') return addDays(now, 2);
    if (text === '大后天') return addDays(now, 3);

    let match = /^(?:周|星期)([一二三四五六日天])$/.exec(text);
    if (match) {
      const target = WEEKDAY_INDEX[match[1]];
      let offset = target - isoWeekday(now);
      if (offset < 0) offset += 7;
      return addDays(now, offset);
    }

    match = /^下周([一二三四五六日天])$/.exec(text);
    if (match) {
      const target = WEEKDAY_INDEX[match[1]];
      const toMonday = (8 - isoWeekday(now)) % 7 || 7;
      return addDays(now, toMonday + target - 1);
    }

    match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    if (match) {
      return makeDate(Number(match[1]), Number(match[2]), Number(match[3]));
    }

    match = /^(\d{1,2})月(\d{1,2})[日号]$/.exec(text);
    if (match) {
      return futureOrNextYear(now.getFullYear(), Number(match[1]), Number(match[2]), now);
    }

    match = /^(\d{1,2})\/(\d{1,2})$/.exec(text);
    if (match) {
      return futureOrNextYear(now.getFullYear(), Number(match[1]), Number(match[2]), now);
    }

    return null;
  }

  // 匹配 token 开头最长的时间片段；剩下的部分才是标题。
  const TIME_PREFIX = /^((?:上午|中午|下午|晚上|凌晨)?\d{1,2}(?:点|:|时)(?:半|\d{1,2})?分?)/;

  // 「10点见客户」这种时间后面直接跟标题的写法。
  function splitTimePrefix(token) {
    const match = TIME_PREFIX.exec(token);
    if (!match) return null;
    const time = parseTime(match[1]);
    if (!time) return null;
    const rest = token.slice(match[1].length);
    return rest ? { time, rest } : null;
  }

  // 把「日期+时间」粘在一起的 token 拆开：明天10点 / 周五下午3点。
  function splitDatePrefix(token, now) {
    if (!token) return null;
    const match =
      /^(今天|明天|后天|大后天|周[一二三四五六日天]|星期[一二三四五六日天]|下周[一二三四五六日天]|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\d{1,2}[日号]|\d{1,2}\/\d{1,2})(.+)$/.exec(
        token
      );
    if (!match) return null;
    const date = parseDate(match[1], now);
    if (!date) return null;
    const rest = match[2];
    // 「明天10点见客户」：时间后面还粘着标题。
    const timePrefix = splitTimePrefix(rest);
    if (timePrefix) return { date, time: timePrefix.time, rest: timePrefix.rest };
    const timeOnly = parseTime(rest);
    if (timeOnly) return { date, time: timeOnly, rest: '' };
    // 数字开头但不像时间（如「明天25点」）：不要吞掉日期，整段留给标题。
    if (/^\d/.test(rest)) return null;
    return { date, time: null, rest };
  }

  function clampFocusMinutes(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return DEFAULT_FOCUS_MINUTES;
    return clamp(Math.round(number), MIN_FOCUS_MINUTES, MAX_FOCUS_MINUTES);
  }

  // 命令：/f 搜索、/t 专注。其余 / 开头的内容按普通任务处理。
  function parseCommand(text) {
    const source = String(text || '').trim();
    if (/^\/f(?:\s|$)/i.test(source)) {
      return {
        kind: 'search',
        query: source.replace(/^\/f\s*/i, '').trim(),
      };
    }
    if (/^\/t(?:\s|$)/i.test(source)) {
      const rest = source.replace(/^\/t\s*/i, '').trim();
      return {
        kind: 'focus',
        minutes: clampFocusMinutes(rest === '' ? DEFAULT_FOCUS_MINUTES : rest),
      };
    }
    return null;
  }

  // 主解析入口。now 可注入，便于单测“今天/明天”。
  function parse(text, options = {}) {
    const raw = String(text == null ? '' : text);
    const source = raw.replace(/\s+/g, ' ').trim();
    const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
    const base = {
      raw,
      title: '',
      due: '',
      dueTime: '',
      priority: 'normal',
      tags: [],
      query: '',
      minutes: DEFAULT_FOCUS_MINUTES,
      matched: { date: false, time: false, priority: false, tags: false },
    };
    if (!source) return { ...base, kind: 'empty' };

    const command = parseCommand(source);
    if (command) return { ...base, ...command };

    const tokens = source.split(' ');
    const titleTokens = [];
    const tags = [];
    let date = null;
    let time = null;
    let priority = '';
    let matchedPriority = false;

    for (const token of tokens) {
      if (!token) continue;
      if (token.startsWith('#') && token.length > 1) {
        const tag = token.slice(1).replace(/[，,。.]+$/, '').slice(0, 20);
        if (tag) tags.push(tag);
        continue;
      }
      if (token.startsWith('!') && token.length > 1) {
        const value = PRIORITY_ALIASES[token.slice(1).toLowerCase()] || PRIORITY_ALIASES[token.slice(1)];
        if (value) {
          priority = value;
          matchedPriority = true;
          continue;
        }
      }
      const prefixed = splitDatePrefix(token, now);
      if (prefixed) {
        date = prefixed.date;
        if (prefixed.time) time = prefixed.time;
        if (prefixed.rest) titleTokens.push(prefixed.rest);
        continue;
      }
      const onlyDate = parseDate(token, now);
      if (onlyDate) {
        date = onlyDate;
        continue;
      }
      const timePrefixed = splitTimePrefix(token);
      if (timePrefixed) {
        time = timePrefixed.time;
        if (timePrefixed.rest) titleTokens.push(timePrefixed.rest);
        continue;
      }
      const onlyTime = parseTime(token);
      if (onlyTime) {
        time = onlyTime;
        continue;
      }
      titleTokens.push(token);
    }

    // 只写了时间（例如「10点 见客户」）时按今天处理。
    if (!date && time) date = startOfDay(now);

    const uniqueTags = [];
    for (const tag of tags) {
      if (!uniqueTags.includes(tag)) uniqueTags.push(tag);
    }

    return {
      ...base,
      kind: 'task',
      title: titleTokens.join(' ').trim().slice(0, 200),
      due: date ? dateKey(date) : '',
      dueTime: time ? `${pad2(time.hour)}:${pad2(time.minute)}` : '',
      priority: priority || 'normal',
      tags: uniqueTags.slice(0, 8),
      matched: {
        date: Boolean(date),
        time: Boolean(time),
        priority: matchedPriority,
        tags: uniqueTags.length > 0,
      },
    };
  }

  return {
    MIN_FOCUS_MINUTES,
    MAX_FOCUS_MINUTES,
    DEFAULT_FOCUS_MINUTES,
    parse,
    parseDate,
    parseTime,
  };
});
