// 口粮计时器：月薪、上班时段与休息制度折算成每秒口粮。
// 主进程与渲染进程共用同一套清洗和计算规则，避免两端结果不一致。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiSalaryTimer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const REST_MODES = ['double', 'single', 'custom'];
  const MAX_SALARY = 10000000;
  const MAX_OFF_DATES = 180;
  const MAX_FLEX_MINUTES = 120;
  const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

  const DEFAULT_SALARY_CONFIG = Object.freeze({
    workStart: '09:00',
    workEnd: '18:00',
    // 弹性到岗：上班后允许顺延的分钟数，0 表示关闭。
    flexMinutes: 0,
    salary: 10000,
    restMode: 'double',
    // 自定义月休默认按周六、周日休息；用户可改成任意星期组合。
    restWeekdays: [0, 6],
    restDates: [],
    offDates: [],
  });

  const REST_MODE_LABELS = Object.freeze({
    double: '双休',
    single: '单休',
    custom: '自定义月休',
  });

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  // 解析 HH:MM 为分钟数；非法时间返回 null。
  function parseClock(value) {
    const match = CLOCK.exec(String(value == null ? '' : value).trim());
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  // 把分钟数格式化为 HH:MM。
  function formatClock(minutes) {
    const total = ((Math.round(Number(minutes) || 0) % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
  }

  // 清洗时间字符串，非法时返回回退值。
  function normalizeClock(value, fallback) {
    return parseClock(value) == null ? fallback : formatClock(parseClock(value));
  }

  // 生成本地时区的 YYYY-MM-DD。
  function dateKey(date) {
    const value = date instanceof Date ? date : new Date(date);
    return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
  }

  // 校验并解析 YYYY-MM-DD；非法返回 null。
  function parseDateKey(value) {
    const text = String(value == null ? '' : value).trim();
    const match = DATE_KEY.exec(text);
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

  // 返回某月的天数。
  function daysInMonth(date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  }

  // 判断是否周末（周六或周日）。
  function isWeekend(date) {
    const day = date.getDay();
    return day === 0 || day === 6;
  }

  // 判断某天是否属于休息日：手动休息日优先，其次按休息制度或自定义选择。
  function dayState(date, config) {
    const key = dateKey(date);
    if (Array.isArray(config && config.offDates) && config.offDates.includes(key)) {
      return 'off';
    }
    const mode = config && config.restMode;
    if (mode === 'double' && isWeekend(date)) return 'weekend';
    if (mode === 'single' && date.getDay() === 0) return 'weekend';
    if (mode === 'custom') {
      const weekdays = Array.isArray(config.restWeekdays) ? config.restWeekdays : [];
      const dates = Array.isArray(config.restDates) ? config.restDates : [];
      if (weekdays.includes(date.getDay()) || dates.includes(key)) return 'rest';
    }
    return 'work';
  }

  // 判断某天是否为工作日。
  function isWorkday(date, config) {
    return dayState(date, config) === 'work';
  }

  // 计算当月用于折算秒薪的工作日天数。
  function countWorkdays(date, config) {
    const mode = config && config.restMode;
    const total = daysInMonth(date);
    if (mode === 'double') {
      let count = 0;
      for (let day = 1; day <= total; day += 1) {
        const current = new Date(date.getFullYear(), date.getMonth(), day);
        if (!isWeekend(current)) count += 1;
      }
      return Math.max(1, count);
    }
    if (mode === 'single') {
      let count = 0;
      for (let day = 1; day <= total; day += 1) {
        const current = new Date(date.getFullYear(), date.getMonth(), day);
        if (current.getDay() !== 0) count += 1;
      }
      return Math.max(1, count);
    }
    const weekdays = new Set(
      Array.isArray(config.restWeekdays) ? config.restWeekdays : []
    );
    const dates = new Set(Array.isArray(config.restDates) ? config.restDates : []);
    let count = 0;
    for (let day = 1; day <= total; day += 1) {
      const current = new Date(date.getFullYear(), date.getMonth(), day);
      if (weekdays.has(current.getDay())) continue;
      if (dates.has(dateKey(current))) continue;
      count += 1;
    }
    return Math.max(1, count);
  }

  // 清洗每周固定休息的星期（0=周日，6=周六）。
  function sanitizeWeekdays(value) {
    if (!Array.isArray(value)) return [...DEFAULT_SALARY_CONFIG.restWeekdays];
    const seen = new Set();
    for (const raw of value) {
      const day = Number(raw);
      if (!Number.isInteger(day) || day < 0 || day > 6) continue;
      seen.add(day);
    }
    // 至少保留一天工作日，最多允许选择 6 个休息星期。
    return Array.from(seen)
      .sort((a, b) => a - b)
      .slice(0, 6);
  }

  // 清洗日期列表：去重、校验日期并限制数量。
  function sanitizeDateList(value, limit) {
    const seen = new Set();
    const list = [];
    for (const raw of Array.isArray(value) ? value : []) {
      const parsed = parseDateKey(raw);
      if (!parsed) continue;
      const key = dateKey(parsed);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(key);
    }
    list.sort();
    return list.slice(-limit);
  }

  // 清洗弹性分钟数：0–120，且窗口不越过下班、顺延后的下班不跨过当天。
  function sanitizeFlexMinutes(value, startMinutes, endMinutes) {
    let minutes = Math.round(Number(value));
    if (!Number.isFinite(minutes)) minutes = 0;
    minutes = Math.max(0, Math.min(MAX_FLEX_MINUTES, minutes));
    const dailyMinutes = Number(endMinutes) - Number(startMinutes);
    if (!Number.isFinite(dailyMinutes) || dailyMinutes <= 1) return 0;
    // 弹性窗口必须留出上班时段；顺延后的下班也不能被推到第二天。
    return Math.max(
      0,
      Math.min(minutes, dailyMinutes - 1, Math.max(0, 1439 - Number(endMinutes)))
    );
  }

  // 统一清洗上班时段与弹性设置，供口粮计时器和牛马倒计时共用。
  function normalizeWorkSettings(input) {
    const source = input && typeof input === 'object' ? input : {};
    let workStart = normalizeClock(source.workStart, DEFAULT_SALARY_CONFIG.workStart);
    let workEnd = normalizeClock(source.workEnd, DEFAULT_SALARY_CONFIG.workEnd);
    let startMinutes = parseClock(workStart);
    let endMinutes = parseClock(workEnd);
    if (startMinutes >= endMinutes) {
      workStart = DEFAULT_SALARY_CONFIG.workStart;
      workEnd = DEFAULT_SALARY_CONFIG.workEnd;
      startMinutes = parseClock(workStart);
      endMinutes = parseClock(workEnd);
    }
    return {
      workStart,
      workEnd,
      flexMinutes: sanitizeFlexMinutes(source.flexMinutes, startMinutes, endMinutes),
      startMinutes,
      endMinutes,
      dailyMinutes: endMinutes - startMinutes,
    };
  }

  // 清洗薪资配置：任何非法字段都回退到安全默认值。
  function sanitizeConfig(input) {
    const source = input && typeof input === 'object' ? input : {};
    const work = normalizeWorkSettings(source);

    let salary = Number(source.salary);
    if (!Number.isFinite(salary)) salary = DEFAULT_SALARY_CONFIG.salary;
    salary = Math.round(Math.max(0, Math.min(MAX_SALARY, salary)) * 100) / 100;

    const restMode = REST_MODES.includes(source.restMode)
      ? source.restMode
      : DEFAULT_SALARY_CONFIG.restMode;

    return {
      workStart: work.workStart,
      workEnd: work.workEnd,
      flexMinutes: work.flexMinutes,
      salary,
      restMode,
      restWeekdays: sanitizeWeekdays(source.restWeekdays),
      restDates: sanitizeDateList(source.restDates, 366),
      offDates: sanitizeDateList(source.offDates, MAX_OFF_DATES),
    };
  }

  // 计算一份配置在指定月份的折算结果。
  function ratesFor(config, date) {
    const normalized = sanitizeConfig(config);
    const current = date instanceof Date ? date : new Date(date);
    const start = parseClock(normalized.workStart);
    const end = parseClock(normalized.workEnd);
    const dailyMinutes = Math.max(1, end - start);
    const dailySeconds = dailyMinutes * 60;
    const workdays = countWorkdays(current, normalized);
    const perSecond = normalized.salary / (workdays * dailySeconds);
    const perDay = perSecond * dailySeconds;
    const monthDays = daysInMonth(current);
    return {
      config: normalized,
      workdays,
      restDays: Math.max(0, monthDays - workdays),
      dailyMinutes,
      dailySeconds,
      perSecond,
      perDay,
      monthDays,
    };
  }

  // 构造当天的 HH:MM 时间点。
  function localDateAt(date, minutes) {
    const total = Math.round(Number(minutes) || 0);
    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      Math.floor(total / 60),
      total % 60,
      0,
      0
    );
  }

  // 由已清洗的上班时段生成弹性窗口描述。
  function windowFromWork(work) {
    const windowMinutes = work.flexMinutes;
    return {
      enabled: windowMinutes > 0,
      minutes: windowMinutes,
      start: work.workStart,
      end: formatClock(work.startMinutes + windowMinutes),
      startMinutes: work.startMinutes,
      endMinutes: work.startMinutes + windowMinutes,
    };
  }

  // 计算弹性窗口；未启用时窗口起止相同。
  function flexWindow(config) {
    return windowFromWork(normalizeWorkSettings(config));
  }

  // 根据当天首次活动时间解析实际上下班时间：
  // 早于上班时间按上班时间，窗口内按实际分钟，晚于窗口按窗口末端封顶。
  function resolveWorkTimes(config, nowInput, clockAt) {
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const work = normalizeWorkSettings(config);
    const flex = windowFromWork(work);
    let startMinutes = work.startMinutes;
    let recorded = false;
    let capped = false;
    let clockValue = null;
    const at = Number(clockAt);
    if (flex.enabled && Number.isFinite(at) && at > 0) {
      const clockDate = new Date(at);
      // 记录只在同一天有效；跨天、时区变化后的旧记录直接忽略。
      if (dateKey(clockDate) === dateKey(now)) {
        const minutes = clockDate.getHours() * 60 + clockDate.getMinutes();
        startMinutes = Math.min(
          Math.max(minutes, work.startMinutes),
          flex.endMinutes
        );
        recorded = true;
        capped = minutes > flex.endMinutes;
        clockValue = Math.round(at);
      }
    }

    const endMinutes = startMinutes + work.dailyMinutes;
    return {
      start: localDateAt(now, startMinutes),
      end: localDateAt(now, endMinutes),
      startMinutes,
      endMinutes,
      durationSeconds: work.dailyMinutes * 60,
      startText: formatClock(startMinutes),
      endText: formatClock(endMinutes),
      work,
      recorded,
      shiftedMinutes: startMinutes - work.startMinutes,
      flex: {
        ...flex,
        recorded,
        capped,
        shiftedMinutes: startMinutes - work.startMinutes,
        clockAt: clockValue,
      },
    };
  }

  // 根据当前时间计算今日口粮、本月累计与今日状态。
  function computeMetrics(config, nowInput, clockAt) {
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const rates = ratesFor(config, now);
    const normalized = rates.config;
    const times = resolveWorkTimes(normalized, now, clockAt);
    const state = dayState(now, normalized);

    let status = 'rest';
    if (state === 'work') {
      if (now < times.start) status = 'before';
      else if (now >= times.end) status = 'after';
      else status = 'working';
    }

    let elapsedSeconds = 0;
    if (status === 'working') {
      elapsedSeconds = Math.max(0, Math.min(rates.dailySeconds, (now - times.start) / 1000));
    } else if (status === 'after') {
      elapsedSeconds = rates.dailySeconds;
    }
    const remainingSeconds =
      status === 'working' ? Math.max(0, (times.end - now) / 1000) : 0;
    const todayEarned = elapsedSeconds * rates.perSecond;

    // 本月累计：今天之前的完整工作日按全天，今天按已工作时长。
    let monthEarned = 0;
    const today = now.getDate();
    for (let day = 1; day <= today; day += 1) {
      if (day === today) {
        monthEarned += todayEarned;
        continue;
      }
      const current = new Date(now.getFullYear(), now.getMonth(), day);
      if (isWorkday(current, normalized)) monthEarned += rates.perDay;
    }

    return {
      ...rates,
      status,
      dayState: state,
      isWorkday: state === 'work',
      todayOff: state === 'off',
      plannedRest: state === 'rest' || state === 'weekend',
      isWeekendRest: state === 'weekend',
      start: times.start,
      end: times.end,
      startText: times.startText,
      endText: times.endText,
      flex: times.flex,
      recordedClockIn: times.recorded,
      shiftedMinutes: times.shiftedMinutes,
      elapsedSeconds,
      remainingSeconds,
      todayEarned,
      monthEarned,
      dayProgress: rates.dailySeconds
        ? Math.max(0, Math.min(1, elapsedSeconds / rates.dailySeconds))
        : 0,
      dateKey: dateKey(now),
    };
  }

  // 生成配置预览，供表单实时显示。
  function preview(config, nowInput) {
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const rates = ratesFor(config, now);
    return {
      config: rates.config,
      monthDays: rates.monthDays,
      workdays: rates.workdays,
      restDays: rates.restDays,
      dailyMinutes: rates.dailyMinutes,
      dailySeconds: rates.dailySeconds,
      perSecond: rates.perSecond,
      perDay: rates.perDay,
      flex: flexWindow(rates.config),
    };
  }

  // 把秒数格式化为「x 小时 y 分」。
  function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (hours <= 0) return `${minutes} 分钟`;
    if (minutes <= 0) return `${hours} 小时`;
    return `${hours} 小时 ${minutes} 分`;
  }

  return {
    REST_MODES,
    REST_MODE_LABELS,
    DEFAULT_SALARY_CONFIG,
    MAX_SALARY,
    MAX_FLEX_MINUTES,
    parseClock,
    formatClock,
    normalizeClock,
    dateKey,
    parseDateKey,
    daysInMonth,
    dayState,
    isWorkday,
    countWorkdays,
    sanitizeFlexMinutes,
    normalizeWorkSettings,
    sanitizeConfig,
    ratesFor,
    flexWindow,
    resolveWorkTimes,
    computeMetrics,
    preview,
    formatDuration,
  };
});
