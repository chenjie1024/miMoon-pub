// 牛马倒计时：上班/下班时间、距离下班秒数、自动上岛与加班关心触发。
// 主进程与渲染进程共用同一套配置清洗与时间计算。

(function (root, factory) {
  const salary =
    typeof module === 'object' && module.exports
      ? require('./salary-timer.js')
      : root && root.MiSalaryTimer;
  const api = factory(salary);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiOvertimeCountdown = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (salary) {
  const GRACE_MINUTES = 10;
  const MAX_LEAD_MINUTES = 120;
  const MAX_CARE_TEXT = 60;
  const DEFAULT_COUNTDOWN_CONFIG = Object.freeze({
    workStart: '09:00',
    workEnd: '18:00',
    flexMinutes: 0,
    careText: '小牛马,还在加班吗?辛苦啦~',
    islandLeadMinutes: 5,
  });

  // 清洗提示文案：单行、限长。
  function careText(value) {
    const text = String(value == null ? '' : value)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_CARE_TEXT);
    return text || DEFAULT_COUNTDOWN_CONFIG.careText;
  }

  // 清洗倒计时配置；非法时间回退到默认时段，弹性设置与口粮共用同一套规则。
  function sanitizeConfig(input) {
    const source = input && typeof input === 'object' ? input : {};
    const work = salary.normalizeWorkSettings(source);
    let islandLeadMinutes = Math.round(Number(source.islandLeadMinutes));
    if (!Number.isFinite(islandLeadMinutes)) {
      islandLeadMinutes = DEFAULT_COUNTDOWN_CONFIG.islandLeadMinutes;
    }
    islandLeadMinutes = Math.max(0, Math.min(MAX_LEAD_MINUTES, islandLeadMinutes));
    return {
      workStart: work.workStart,
      workEnd: work.workEnd,
      flexMinutes: work.flexMinutes,
      careText: careText(source.careText),
      islandLeadMinutes,
    };
  }

  // 计算今天的实际上班/下班时间点；clockAt 为当天首次活动时间戳。
  function workTimes(config, nowInput, clockAt) {
    const normalized = sanitizeConfig(config);
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const times = salary.resolveWorkTimes(normalized, now, clockAt);
    return {
      config: normalized,
      start: times.start,
      end: times.end,
      durationSeconds: times.durationSeconds,
      startText: times.startText,
      endText: times.endText,
      flex: times.flex,
    };
  }

  // 把秒数格式化为 HH:mm:ss。
  function formatCountdown(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    return (
      String(hours).padStart(2, '0') +
      ':' +
      String(Math.floor((total % 3600) / 60)).padStart(2, '0') +
      ':' +
      String(total % 60).padStart(2, '0')
    );
  }

  // 计算今天的倒计时和状态。
  function countdownMetrics(config, nowInput, clockAt) {
    const times = workTimes(config, nowInput, clockAt);
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const remainingSeconds = Math.max(0, (times.end - now) / 1000);
    let status = 'working';
    if (now < times.start) status = 'before';
    else if (now >= times.end) status = 'after';
    const workedSeconds = Math.max(
      0,
      Math.min(times.durationSeconds, (now - times.start) / 1000)
    );
    return {
      ...times,
      now,
      status,
      remainingSeconds,
      remainingText: formatCountdown(remainingSeconds),
      workedSeconds,
      progress: times.durationSeconds
        ? Math.max(0, Math.min(1, workedSeconds / times.durationSeconds))
        : 0,
    };
  }

  // 自动上岛窗口：下班前 N 分钟内，且还没到下班时间。
  function autoIslandDue(config, nowInput, clockAt) {
    const times = workTimes(config, nowInput, clockAt);
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    const lead = times.config.islandLeadMinutes;
    if (!lead) return false;
    const target = times.end.getTime() - lead * 60000;
    return now.getTime() >= target && now.getTime() < times.end.getTime();
  }

  // 加班关心是否已到时间（下班 10 分钟后）。
  function careDue(config, nowInput, clockAt) {
    const times = workTimes(config, nowInput, clockAt);
    const now = nowInput instanceof Date ? nowInput : new Date(nowInput || Date.now());
    return now.getTime() >= times.end.getTime() + GRACE_MINUTES * 60000;
  }

  return {
    GRACE_MINUTES,
    MAX_LEAD_MINUTES,
    MAX_CARE_TEXT,
    DEFAULT_COUNTDOWN_CONFIG,
    sanitizeConfig,
    workTimes,
    formatCountdown,
    countdownMetrics,
    autoIslandDue,
    careDue,
  };
});
