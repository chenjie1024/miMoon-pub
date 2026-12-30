// 颜色工具：解析、混合、对比度与可读性校正。

(function () {
  // 将十六进制颜色解析为 RGB。
  function rgb(hex) {
    const value = hex.replace('#', '');
    const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
    const number = parseInt(full, 16);
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
  }

  // 将 RGB 值转换为十六进制颜色。
  function toHex([r, g, b]) {
    return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  }

  // 计算颜色的相对亮度。
  function luminance(hex) {
    const [r, g, b] = rgb(hex).map((value) => {
      const v = value / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // 计算两种颜色的对比度。
  function contrast(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  // 按比例混合两种颜色。
  function mix(a, b, t) {
    const ca = rgb(a);
    const cb = rgb(b);
    return toHex(ca.map((value, index) => value + (cb[index] - value) * t));
  }

  // 调整前景色以保证最低对比度。
  function ensureContrast(foreground, background, target = 4.5) {
    if (contrast(foreground, background) >= target) return foreground;
    const toward = luminance(background) > 0.4 ? '#000000' : '#ffffff';
    for (let step = 1; step <= 20; step += 1) {
      const candidate = mix(foreground, toward, step / 20);
      if (contrast(candidate, background) >= target) return candidate;
    }
    return toward;
  }

  window.MiColor = { ensureContrast, mix, luminance, contrast, rgb, toHex };
})();
