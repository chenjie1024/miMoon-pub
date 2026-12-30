// 订阅方按字节提供用量，expire 使用 Unix 秒。缺失的额度不能当作余额为零。
function normalizeUsage(value) {
  if (!value || !Number.isSafeInteger(value.checkedAt) || value.checkedAt <= 0) return null;
  const bytes = (number) => (Number.isSafeInteger(number) && number >= 0 ? number : null);
  const upload = bytes(value.upload);
  const download = bytes(value.download);
  const total = bytes(value.total) || null;
  const expire = bytes(value.expire) && value.expire <= 8640000000000 ? value.expire : null;
  if (upload === null && download === null && !total && !expire) return null;
  return { upload, download, total, expire, checkedAt: value.checkedAt };
}

function parseSubscriptionUsage(headers) {
  const raw = headers?.get?.('subscription-userinfo') || headers?.get?.('x-amz-meta-subscription-userinfo');
  if (!raw) return null;
  const values = { checkedAt: Date.now() };
  for (const part of raw.split(';')) {
    const match = /^\s*(upload|download|total|expire)\s*=\s*(\d+(?:\.\d+)?)\s*$/i.exec(part);
    if (match) values[match[1].toLowerCase()] = Math.floor(Number(match[2]));
  }
  return normalizeUsage(values);
}

function describeUsage(usage) {
  if (!usage) return null;
  const { upload, download, total } = usage;
  const used = upload !== null && download !== null ? upload + download : null;
  const remaining = total && used !== null ? Math.max(0, total - used) : null;
  return { ...usage, used, remaining };
}

module.exports = { parseSubscriptionUsage, normalizeUsage, describeUsage };
