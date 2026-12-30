// 小球外形几何：供球体、设置预览与灵动岛布局共用。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiBallShape = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  // 返回 300×300 视口内的球体外形矩形。
  function getBallShape(settings) {
    const source = settings || {};
    if (source.ballShape === 'pill') {
      const width = clamp(Number(source.pillWidth) || 280, 40, 400);
      const height = clamp(Number(source.pillHeight) || 180, 40, 280);
      const percent = clamp(Number(source.pillRadius) || 0, 0, 100);
      const radius = (Math.min(width, height) / 2) * (percent / 100);
      return {
        x: (300 - width) / 2,
        y: (300 - height) / 2,
        width,
        height,
        rx: radius,
        ry: radius,
      };
    }
    const percent = clamp(Number(source.ballRadius) || 0, 0, 100);
    const corner = (140 * percent) / 100;
    return { x: 10, y: 10, width: 280, height: 280, rx: corner, ry: corner };
  }

  return { get: getBallShape };
});

