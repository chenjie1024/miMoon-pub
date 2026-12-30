// 订阅内容比较与自动更新排期纯函数：不访问网络或数据库，便于单测覆盖边界。

const {
  AUTO_UPDATE_MIN_MINUTES,
  AUTO_UPDATE_MAX_MINUTES,
  AUTO_UPDATE_DEFAULT_MINUTES,
} = require('./constants.cjs');

// 忽略 BOM、换行风格和首尾空白；订阅服务仅调整排版或增加空行时不重启内核。
function normalizeProfileContent(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function sameProfileContent(left, right) {
  return normalizeProfileContent(left) === normalizeProfileContent(right);
}

function validAutoInterval(value, fallback = AUTO_UPDATE_DEFAULT_MINUTES) {
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < AUTO_UPDATE_MIN_MINUTES || minutes > AUTO_UPDATE_MAX_MINUTES) {
    return fallback;
  }
  return minutes;
}

// 只在接受该值的按钮或录入路径里报错；配置清洗走 validAutoInterval 的默认值。
function assertAutoInterval(value) {
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < AUTO_UPDATE_MIN_MINUTES || minutes > AUTO_UPDATE_MAX_MINUTES) {
    throw new Error('自动更新间隔需在 15 分钟至 30 天之间');
  }
  return minutes;
}

// 上次检查必须在本次启用之后才算数；重新启用后重新计时。
function nextAutoUpdateAt(record) {
  if (!record || record.enabled !== true) return 0;
  const minutes = validAutoInterval(record.intervalMinutes);
  const base = Math.max(Number(record.lastCheckedAt) || 0, Number(record.enabledAt) || 0);
  if (!base) return 0;
  return base + minutes * 60 * 1000;
}

function isAutoUpdateDue(record, nowMs) {
  const next = nextAutoUpdateAt(record);
  return next > 0 && Number(nowMs) >= next;
}

// 自动更新只针对带来源地址的订阅；本地 YAML 没有可下载的新内容。
function pickDueAutoUpdates(profiles, settings, nowMs) {
  const records = (settings && settings.subscriptionAutoUpdate) || {};
  const result = [];
  for (const profile of Array.isArray(profiles) ? profiles : []) {
    if (!profile || profile.sourceType !== 'url' || !profile.sourceUrl) continue;
    const record = records[profile.id];
    if (isAutoUpdateDue(record, nowMs)) result.push({ profileId: profile.id, dueAt: nextAutoUpdateAt(record) });
  }
  return result.sort((left, right) => left.dueAt - right.dueAt || left.profileId.localeCompare(right.profileId));
}

// 排期需要取最近一次未来到期，而不是只取已经到期项：启用后、每次刷新成功后都要重新排下一次。
function nextScheduledAutoUpdate(profiles, settings) {
  const records = (settings && settings.subscriptionAutoUpdate) || {};
  let next = null;
  for (const profile of Array.isArray(profiles) ? profiles : []) {
    if (!profile || profile.sourceType !== 'url' || !profile.sourceUrl) continue;
    const dueAt = nextAutoUpdateAt(records[profile.id]);
    if (!dueAt) continue;
    if (!next || dueAt < next.dueAt || (dueAt === next.dueAt && profile.id.localeCompare(next.profileId) < 0)) {
      next = { profileId: profile.id, dueAt };
    }
  }
  return next;
}

module.exports = {
  normalizeProfileContent,
  sameProfileContent,
  validAutoInterval,
  assertAutoInterval,
  nextAutoUpdateAt,
  isAutoUpdateDue,
  pickDueAutoUpdates,
  nextScheduledAutoUpdate,
};
