// 应用图标最后兜底：无可用图标时，用纯色底 + 应用首字母/首字。
// 颜色由路径稳定生成，不做渐变，避免看起来像正式应用图标。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiAppIcon = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function hash(value) {
    let result = 0;
    for (const char of String(value || '')) {
      result = (result * 31 + char.codePointAt(0)) >>> 0;
    }
    return result;
  }

  // 中文取第一个字；拉丁字母/数字取首字母并大写。
  function fallbackText(name) {
    const text = String(name || '').trim();
    if (!text) return '?';
    const first = Array.from(text)[0];
    return /^[a-zA-Z0-9]$/.test(first) ? first.toUpperCase() : first;
  }

  // 纯色背景色，保持足够白字对比度。
  function fallbackBackground(value) {
    const hue = hash(value) % 360;
    return `hsl(${hue} 52% 46%)`;
  }

  function fallbackStyle(name, key) {
    return {
      background: fallbackBackground(key || name),
      color: '#fff',
    };
  }

  return {
    hash,
    fallbackText,
    fallbackBackground,
    fallbackStyle,
  };
});
