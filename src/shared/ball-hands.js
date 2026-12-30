// 悬浮球两侧小手的几何：圆角外形按球径 1/4，胶囊外形按可见高度 1/2。
// 同一套计算供球体渲染、设置页预览与主进程贴边 / 侧边附件布局共用。
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiBallHands = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const VIEW = 300;
  const GAP = 1;
  const OFFSET = 1;
  const BASE_HAND = 9;
  // 小手只有 9px 左右时原球体描边会细到看不见，按小球直径等比加重。
  const RIM_RATIO = 0.42 / BASE_HAND;
  const RING_RATIO = 0.55 / BASE_HAND;
  const INNER_RADIUS = 50 - (1.05 / BASE_HAND) * 100 - ((0.55 / BASE_HAND) * 100) / 2;

  const FALLBACK_SHAPE = { x: 10, y: 10, width: 280, height: 280, rx: 140, ry: 140 };

  // 取球体外形；渲染层用全局 MiBallShape，主进程通过 require 复用同一份。
  function shapeOf(settings) {
    const api =
      (root && root.MiBallShape) ||
      (typeof require === 'function' ? require('./ball-shape.js') : null);
    return api && typeof api.get === 'function' ? api.get(settings) : FALLBACK_SHAPE;
  }

  // 计算小手定位。坐标相对球体 SVG 盒子左上角，盒子尺寸等于 settings.size。
  function get(settings) {
    const source = settings || {};
    const size = Math.max(12, Math.min(140, Number(source.size) || 36));
    const shape = shapeOf(source);
    const factor = size / VIEW;
    const visible = {
      left: Number(shape.x) * factor,
      top: Number(shape.y) * factor,
      width: Number(shape.width) * factor,
      height: Number(shape.height) * factor,
    };
    visible.right = visible.left + visible.width;
    visible.bottom = visible.top + visible.height;
    const centerX = visible.left + visible.width / 2;
    const centerY = visible.top + visible.height / 2;
    const pill = source.ballShape === 'pill';
    // 圆角外形按球径 1/4；胶囊按屏幕上可见高度的一半。
    const diameter = pill ? visible.height / 2 : size / 4;
    const top = centerY + OFFSET;
    const left = {
      x: visible.left - GAP - diameter,
      y: top,
      width: diameter,
      height: diameter,
    };
    const right = {
      x: visible.right + GAP,
      y: top,
      width: diameter,
      height: diameter,
    };

    return {
      enabled: Boolean(source.handsEnabled),
      mode: pill ? 'pill' : 'round',
      size,
      shape,
      visible,
      visibleHalfWidth: visible.width / 2,
      visibleHalfHeight: visible.height / 2,
      centerX,
      centerY,
      diameter,
      gap: GAP,
      offset: OFFSET,
      extent: GAP + diameter,
      top,
      left,
      right,
      rim: RIM_RATIO * diameter,
      ring: RING_RATIO * diameter,
      innerRadius: INNER_RADIUS,
    };
  }

  // 小手外缘超出给定布局半径的距离；用于贴边与灵动岛 / 消息球让位。
  function lateralOverflow(settings, radius) {
    const layout = get(settings);
    const base = Number.isFinite(Number(radius)) ? Number(radius) : layout.size / 2;
    return Math.max(0, layout.visibleHalfWidth + layout.extent - base);
  }

  // 侧边附件需要额外让出的距离：只补足到原间距之外，避免 36px 圆角下白挪。
  function clearance(settings, baseGap, radius) {
    if (!get(settings).enabled) return 0;
    const gap = Math.max(0, Number(baseGap) || 0);
    return Math.max(0, lateralOverflow(settings, radius) - gap);
  }

  // 贴左 / 右屏边时整组向内让出的距离。
  function screenInset(settings) {
    const layout = get(settings);
    return layout.enabled ? layout.extent : 0;
  }

  // 鼠标移动时左手在悬浮球左下角的小范围跟手：
  // 最内侧到球体可见左边缘，最低到手顶贴住敲击线；上方不跟，避免离开左下角。
  function followOffset(settings, dx, dy, reference = 220) {
    const layout = get(settings);
    const reach = Math.max(1, Number(reference) || 220);
    const rawX = Number(dx);
    const rawY = Number(dy);
    const nx = Math.min(1, Math.max(-1, Number.isFinite(rawX) ? rawX / reach : 0));
    const ny = Math.min(1, Math.max(-1, Number.isFinite(rawY) ? rawY / reach : 0));
    const maxIn = 1 + layout.diameter / 2;
    const maxOut = Math.max(2, layout.diameter * 0.3);
    const maxDown = Math.max(0, layout.visible.bottom - layout.left.y);
    return {
      x: nx < 0 ? nx * maxOut : nx * maxIn,
      y: Math.max(0, ny) * maxDown,
    };
  }

  // 手顶接触球的可见底边，键帽和敲击共用这个锚点。
  function contact(layout, side) {
    const fraction = side === 'space' ? 0.5 : side === 'left' ? 0.25 : 0.75;
    return { x: layout.visible.left + layout.visible.width * fraction, y: layout.visible.bottom };
  }

  function strikeFrames(layout, side, follow = { x: 0, y: 0 }) {
    const target = contact(layout, side);
    const dx = target.x - layout[side].x - layout.diameter / 2 - (side === 'left' ? follow.x : 0);
    const dy = target.y - layout[side].y - (side === 'left' ? follow.y : 0);
    function frame(offset, x, y, scale, easing = 'linear') {
      const transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale})`;
      return { offset, transform, easing };
    }
    return [
      frame(0, 0, 0, 1),
      frame(0.1, -dx * 0.06, -dy * 0.06 - 3, 1.02, 'cubic-bezier(.3,0,.6,1)'),
      frame(0.3, dx, dy, '1.06, 0.94', 'cubic-bezier(.2,.7,.3,1)'),
      frame(0.36, dx, dy, 1, 'cubic-bezier(.16,1.4,.3,1)'),
      frame(0.64, -dx * 0.09, -dy * 0.09, 1.02),
      frame(0.8, dx * 0.025, dy * 0.025, 1),
      frame(1, 0, 0, 1),
    ];
  }

  return {
    get,
    contact,
    strikeFrames,
    strikeTiming: { duration: 560, easing: 'linear', fill: 'both' },
    keycapDelay: 168,
    lateralOverflow,
    clearance,
    screenInset,
    followOffset,
    GAP,
    OFFSET,
    VIEW,
  };
});
