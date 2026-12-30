// 规范化 JSON：递归按键名排序后序列化。
// 签名与验签都基于同一份规范化文本，镜像改空白、BOM 或键序不会影响校验。

// 将值转成稳定的 JSON 文本。
function canonicalize(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return JSON.stringify(value);
  if (type === 'number') {
    if (!Number.isFinite(value)) throw new Error('canonical JSON 不支持非有限数字');
    return JSON.stringify(value);
  }
  if (type === 'object') {
    const keys = Object.keys(value).sort();
    const parts = keys.map((key) => {
      const item = value[key];
      if (item === undefined) throw new Error('canonical JSON 不支持 undefined');
      return `${JSON.stringify(key)}:${canonicalize(item)}`;
    });
    return `{${parts.join(',')}}`;
  }
  throw new Error(`canonical JSON 不支持 ${type}`);
}

// 对外入口：返回 UTF-8 可编码的规范化字符串。
function canonicalJson(value) {
  return canonicalize(value);
}

module.exports = {
  canonicalJson,
};
