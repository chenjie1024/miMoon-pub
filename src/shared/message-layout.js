// 消息球布局：一个应用一个球，最多 5 个；新球排在最左/最上。
// 纯函数，主进程与渲染层共用，便于测试。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiMessageLayout = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_BALLS = 5;
  const DEFAULT_SIZE = 36;
  const DEFAULT_GAP = 8;
  const DEFAULT_ANCHOR_GAP = 8;
  // 窗口在球排布区四周留出的透明内边距，给平面阴影、hover 放大、红点/关闭按钮和入场位移留空间。
  // 渲染层的 .message-stage padding 必须与这个值一致，主进程通过 message:show.pad 下发。
  // 小于 16px 时球体阴影会被窗口边缘切成直角（看起来像方形阴影），不要改小。
  const MESSAGE_PAD = 18;

  // 把数值限制在区间内。
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // 按球数与尺寸计算消息窗口内容区域；窗口不额外留白。
  function rowMetrics(count, size, gap) {
    const total = clamp(Math.floor(Number(count) || 0), 0, MAX_BALLS);
    const diameter = clamp(Math.round(Number(size) || DEFAULT_SIZE), 18, 96);
    const spacing = clamp(Math.round(Number(gap) || DEFAULT_GAP), 0, 24);
    return {
      count: total,
      size: diameter,
      gap: spacing,
      width: total > 0 ? total * diameter + (total - 1) * spacing : 0,
      height: total > 0 ? diameter : 0,
    };
  }

  // 合并一条新消息：新应用放到最左边；已有应用保持位置，只更新脉冲时间。
  // list 的顺序就是显示顺序：index 0 最左/最上，最后一个最靠近小球。
  function mergeActive(list, id, max, now) {
    const limit = clamp(Math.floor(Number(max) || MAX_BALLS), 1, MAX_BALLS);
    const source = Array.isArray(list) ? list.filter((item) => item && item.id) : [];
    const appId = String(id || '').trim();
    if (!appId) return source.map((item) => ({ ...item }));
    const at = Number(now) || Date.now();
    const index = source.findIndex((item) => item.id === appId);
    if (index >= 0) {
      return source.map((item, itemIndex) =>
        itemIndex === index ? { ...item, pulsedAt: at } : { ...item }
      );
    }
    const next = [{ id: appId, at, pulsedAt: at }];
    for (const item of source) {
      next.push({ ...item });
      if (next.length >= limit) break;
    }
    return next;
  }

  // 选通知锚点：向左排时取最左边一条，向上排时取最上面一条。
  function pickAnchor(orbs, ball, direction) {
    const list = (Array.isArray(orbs) ? orbs : []).filter(
      (orb) =>
        orb &&
        Number.isFinite(Number(orb.x)) &&
        Number.isFinite(Number(orb.y)) &&
        Number.isFinite(Number(orb.r))
    );
    if (!list.length) return ball ? { ...ball } : null;
    const edge = (orb) => (direction === 'up' ? Number(orb.y) - Number(orb.r) : Number(orb.x) - Number(orb.r));
    let best = list[0];
    let bestEdge = edge(best);
    for (const orb of list.slice(1)) {
      const nextEdge = edge(orb);
      if (nextEdge < bestEdge) {
        best = orb;
        bestEdge = nextEdge;
      }
    }
    return { x: Number(best.x), y: Number(best.y), r: Number(best.r) };
  }

  // 计算消息窗口边界。direction 为 left：球向右排、窗口在小球/通知左侧；
  // direction 为 up：球向下排、窗口在小球/通知上方。
  function placeRow(options) {
    const source = options || {};
    const direction = source.direction === 'up' ? 'up' : 'left';
    const metrics = rowMetrics(source.count, source.size, source.gap);
    const anchorGap = clamp(
      Math.round(Number(source.anchorGap) || DEFAULT_ANCHOR_GAP),
      0,
      40
    );
    const area = source.workArea || { x: 0, y: 0, width: 1920, height: 1080 };
    const ball = source.ball || { x: 0, y: 0, r: 0 };
    const anchor = source.anchor || {
      x: Number(ball.x) || 0,
      y: Number(ball.y) || 0,
      r: Number(ball.r) || 0,
    };
    const ax = Number(anchor.x) || 0;
    const ay = Number(anchor.y) || 0;
    const ar = Math.max(0, Number(anchor.r) || 0);
    // rowMetrics 的 width 是横向总长度；向上排时把它作为纵向总长度。
    const width = direction === 'left' ? metrics.width : metrics.size;
    const height = direction === 'left' ? metrics.size : metrics.width;
    let x = 0;
    let y = 0;
    let flipped = false;
    let clipped = false;

    if (direction === 'left') {
      const right = ax - ar - anchorGap;
      x = right - width;
      y = ay - height / 2;
      if (x < area.x) {
        const rightSpace = area.x + area.width - (ax + ar + anchorGap);
        if (rightSpace >= width) {
          x = ax + ar + anchorGap;
          flipped = true;
        } else {
          x = area.x;
          clipped = true;
        }
      }
    } else {
      const bottom = ay - ar - anchorGap;
      y = bottom - height;
      x = ax - width / 2;
      if (y < area.y) {
        const belowSpace = area.y + area.height - (ay + ar + anchorGap);
        if (belowSpace >= height) {
          y = ay + ar + anchorGap;
          flipped = true;
        } else {
          y = area.y;
          clipped = true;
        }
      }
    }

    const minX = area.x;
    const maxX = area.x + Math.max(0, area.width - width);
    const minY = area.y;
    const maxY = area.y + Math.max(0, area.height - height);
    const placedX = clamp(Math.round(x), Math.round(minX), Math.round(maxX));
    const placedY = clamp(Math.round(y), Math.round(minY), Math.round(maxY));
    if (placedX !== Math.round(x) || placedY !== Math.round(y)) clipped = true;

    return {
      x: placedX,
      y: placedY,
      width,
      height,
      count: metrics.count,
      size: metrics.size,
      gap: metrics.gap,
      direction,
      anchor: { x: ax, y: ay, r: ar },
      flipped,
      clipped,
    };
  }

  // 计算第 index 个球的圆心（相对窗口）。
  function ballCenter(placed, index) {
    const size = Number(placed.size) || DEFAULT_SIZE;
    const gap = Number(placed.gap) || 0;
    const i = Math.max(0, Math.floor(Number(index) || 0));
    if (placed.direction === 'up') {
      return { x: size / 2, y: i * (size + gap) + size / 2 };
    }
    return { x: i * (size + gap) + size / 2, y: size / 2 };
  }

  // 命中测试：返回鼠标所在的球下标，未命中返回 -1。
  function hitTest(point, placed, padding) {
    if (!point || !placed || !placed.count) return -1;
    const px = Number(point.x);
    const py = Number(point.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return -1;
    const extra = clamp(Number(padding) || 0, 0, 12);
    const size = Number(placed.size) || DEFAULT_SIZE;
    const radius = size / 2 + extra;
    for (let index = 0; index < placed.count; index += 1) {
      const center = ballCenter(placed, index);
      const dx = px - (Number(placed.x) + center.x);
      const dy = py - (Number(placed.y) + center.y);
      if (Math.hypot(dx, dy) <= radius) return index;
    }
    return -1;
  }

  return {
    MAX_BALLS,
    MESSAGE_PAD,
    DEFAULT_SIZE,
    DEFAULT_GAP,
    DEFAULT_ANCHOR_GAP,
    rowMetrics,
    mergeActive,
    pickAnchor,
    placeRow,
    ballCenter,
    hitTest,
  };
});
