// 专注钟：配置清洗、剩余时间与进度计算。
// 主进程的专注服务与渲染层（胶囊、看板、简略卡片）共用同一份实现，避免两边算法漂移。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiFocusTimer = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MIN_MINUTES = 5;
  const MAX_MINUTES = 120;
  const DEFAULT_FOCUS_CONFIG = Object.freeze({
    minutes: 25,
    // 开始专注时自动把专注钟放上灵动岛，结束时自动收起。
    autoIsland: true,
  });

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // 只保留整数分钟，夹在可读范围内；非法值回退默认 25 分钟。
  function sanitizeConfig(input) {
    const source = input && typeof input === 'object' ? input : {};
    const raw = Math.round(Number(source.minutes));
    const minutes = Number.isFinite(raw)
      ? clamp(raw, MIN_MINUTES, MAX_MINUTES)
      : DEFAULT_FOCUS_CONFIG.minutes;
    return {
      minutes,
      autoIsland: source.autoIsland !== false,
    };
  }

  // 剩余时间统一按毫秒处理：运行中看 endsAt，暂停时看保存的剩余值。
  function remainingMs(state, nowInput) {
    if (!state || typeof state !== 'object') return 0;
    if (state.status === 'running') {
      const now = Number(nowInput);
      const endsAt = Number(state.endsAt);
      if (!Number.isFinite(now) || !Number.isFinite(endsAt)) return 0;
      return Math.max(0, endsAt - now);
    }
    if (state.status === 'paused') {
      return Math.max(0, Number(state.remainingMs) || 0);
    }
    return 0;
  }

  // 向上取整到秒：还剩 0.2 秒也显示 00:01，真正到点才归零。
  function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = (value) => String(value).padStart(2, '0');
    if (hours > 0) return pad(hours) + ':' + pad(minutes) + ':' + pad(seconds);
    return pad(minutes) + ':' + pad(seconds);
  }

  // 本轮进度 0–1；空闲时返回 0，方便胶囊画空环。
  function progress(state, nowInput) {
    if (!state || typeof state !== 'object') return 0;
    const total = Math.max(0, Number(state.totalMs) || 0);
    if (!total) return 0;
    if (state.status === 'idle') return 0;
    const left = remainingMs(state, nowInput);
    return clamp(1 - left / total, 0, 1);
  }

  // 把毫秒说成“25 分钟”“1 小时 5 分”，用于文案与统计。
  function formatMinutes(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 60000));
    if (total < 60) return total + ' 分钟';
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    return rest ? hours + ' 小时 ' + rest + ' 分' : hours + ' 小时';
  }

  // 判断一轮是否已经到点（服务每秒 tick 与恢复会话时共用）。
  function isFinished(state, nowInput) {
    return Boolean(
      state && state.status === 'running' && remainingMs(state, nowInput) <= 0
    );
  }

  return {
    MIN_MINUTES,
    MAX_MINUTES,
    DEFAULT_FOCUS_CONFIG,
    sanitizeConfig,
    remainingMs,
    formatRemaining,
    progress,
    formatMinutes,
    isFinished,
  };
});
