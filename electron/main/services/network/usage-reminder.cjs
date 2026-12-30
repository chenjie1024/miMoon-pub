// 订阅流量与到期提醒：纯函数根据当前用量和提醒设置算出应提醒的条件。
// 这里不写数据库也不发通知，是否已经提醒过由 service 结合持久化状态判断。

const { describeUsage } = require('./subscription-usage.cjs');

const DAY_MS = 24 * 60 * 60 * 1000;

function formatBytes(value) {
  const size = Math.max(0, Number(value) || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(expire) {
  return new Date(expire * 1000).toLocaleDateString('zh-CN');
}

function normalizeSettings(reminder) {
  const source = reminder && typeof reminder === 'object' ? reminder : {};
  const threshold = Number(source.thresholdPercent);
  const expireDays = Number(source.expireDays);
  return {
    enabled: source.enabled !== false,
    thresholdPercent: Number.isFinite(threshold) ? Math.min(100, Math.max(0, Math.floor(threshold))) : 10,
    expireDays: Number.isFinite(expireDays) ? Math.min(30, Math.max(0, Math.floor(expireDays))) : 3,
  };
}

function lowTrafficMessage(profile, usage, threshold) {
  const percent = Math.min(100, Math.round((usage.remaining / usage.total) * 1000) / 10);
  return `订阅「${profile.name}」剩余流量偏低：仅剩 ${formatBytes(usage.remaining)}（${percent}%，提醒阈值 ${threshold}%）`;
}

function expiryMessage(profile, expire, now) {
  const left = expire * 1000 - now;
  const date = formatDate(expire);
  if (left <= 0) return `订阅「${profile.name}」已于 ${date} 到期`;
  const days = Math.ceil(left / DAY_MS);
  return `订阅「${profile.name}」将在 ${days} 天后到期（${date}）`;
}

// state 里的 low 用阈值作提醒标识，expire 用到期时间作标识。
// 条件持续存在时标识不变，service 因此不会每次刷新都重复提醒；条件恢复后值归零，下次可重新提醒。
function evaluateUsageReminder(reminder, profile, usage, now = Date.now()) {
  const settings = normalizeSettings(reminder);
  const state = { low: 0, expire: 0 };
  const messages = { low: '', expire: '' };
  if (!settings.enabled || !profile || !usage) return { state, messages };
  const described = describeUsage(usage);
  if (!described) return { state, messages };
  if (
    settings.thresholdPercent > 0 &&
    described.total &&
    described.remaining !== null &&
    described.remaining * 100 <= settings.thresholdPercent * described.total
  ) {
    state.low = settings.thresholdPercent;
    messages.low = lowTrafficMessage(profile, described, settings.thresholdPercent);
  }
  if (
    settings.expireDays > 0 &&
    described.expire &&
    described.expire * 1000 - now <= settings.expireDays * DAY_MS
  ) {
    state.expire = described.expire;
    messages.expire = expiryMessage(profile, described.expire, now);
  }
  return { state, messages };
}

module.exports = { evaluateUsageReminder, formatBytes };
