// 通知的纯几何计算：球/白条边缘、分离方向、通知球与信息胶囊位置。
// 不依赖 Vue 与 DOM，方便在 demo 页与真实窗口里复用。

(function (root) {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const smoothstep = (t) => {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  };
  const DROP_DURATION_MS = 1080;

  // 毫秒时间轴让实播、慢放和定帧共享轨迹。液滴先成形再拉长，颈部收细后释放。
  function dropFrame(ms) {
    const grow = smoothstep(ms / 450);
    const launch = smoothstep((ms - 310) / 350);
    const pinch = smoothstep((ms - 305) / 260);
    const after = Math.max(0, ms - 530);
    const damping = Math.exp(-after / 165) * (1 - smoothstep((after - 350) / 200));
    const rebound = Math.sin(after / 56) * damping * smoothstep(after / 90);
    return {
      progress: 0.58 * grow + 0.42 * launch + 0.15 * rebound,
      scale: 0.14 + 0.76 * grow + 0.1 * launch,
      stretch: 0.12 * pinch * (1 - smoothstep(after / 120)) - 0.12 * rebound,
      pinch,
      neckOpacity: smoothstep(ms / 125) * (1 - smoothstep((ms - 515) / 80)),
      attached: ms < 460,
      settled: ms >= DROP_DURATION_MS,
    };
  }

  const UNIT = {
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 },
  };
  const PERP = {
    left: { x: 0, y: 1 },
    right: { x: 0, y: -1 },
    up: { x: 1, y: 0 },
    down: { x: -1, y: 0 },
  };

  // 读取小球在当前尺寸下的可视几何；shape 是 300 视口坐标。
  function ballAnchor(settings, stage) {
    const source = settings || {};
    const shape = root.MiBallShape
      ? root.MiBallShape.get(source)
      : { x: 10, y: 10, width: 280, height: 280, rx: 140, ry: 140 };
    const scale = clamp(Number(source.size) || 36, 12, 140) / 300;
    return {
      x: (stage && stage.width ? stage.width : 300) / 2,
      y: (stage && stage.height ? stage.height : 300) / 2,
      halfW: (shape.width / 2) * scale,
      halfH: (shape.height / 2) * scale,
      rx: shape.rx * scale,
      ry: shape.ry * scale,
      size: clamp(Number(source.size) || 36, 12, 140),
    };
  }

  // 圆角矩形在切线偏移 offset 处的边界坐标。
  // axis 为 left/right 时 offset 沿 y；为 up/down 时 offset 沿 x。
  function roundedEdge(anchor, axis, offset) {
    const a = Math.max(0, anchor.halfW);
    const b = Math.max(0, anchor.halfH);
    const c = Math.max(0, Math.min(anchor.rx, anchor.ry, a, b));
    const horizontal = axis === 'left' || axis === 'right';
    const along = Math.abs(offset);
    const limit = (horizontal ? b : a) - c;
    const sign = axis === 'left' || axis === 'up' ? -1 : 1;
    let outer = horizontal ? a : b;
    if (along > limit && c > 0) {
      const rem = along - limit;
      if (rem > c) return null;
      outer = outer - c + Math.sqrt(Math.max(0, c * c - rem * rem));
    } else if (along > limit && c === 0) {
      return null;
    }
    if (horizontal) {
      return { x: anchor.x + sign * outer, y: anchor.y + offset };
    }
    return { x: anchor.x + offset, y: anchor.y + sign * outer };
  }

  // 计算球体边缘上的两个颈部基点。
  function neckBase(anchor, dir, baseHalf) {
    if (dir === 'left' || dir === 'right') {
      const top = roundedEdge(anchor, dir, -baseHalf);
      const bottom = roundedEdge(anchor, dir, baseHalf);
      const center = roundedEdge(anchor, dir, 0);
      if (!top || !bottom || !center) return null;
      return { top, bottom, center };
    }
    const left = roundedEdge(anchor, dir, -baseHalf);
    const right = roundedEdge(anchor, dir, baseHalf);
    const center = roundedEdge(anchor, dir, 0);
    if (!left || !right || !center) return null;
    return { top: left, bottom: right, center };
  }

  // 计算可用空间：球边缘到屏幕/舞台边界的距离。
  function roomFor(anchor, dir, stage, visible) {
    const left = Math.max(0, visible ? visible.left : 0);
    const top = Math.max(0, visible ? visible.top : 0);
    const right = Math.min(stage.width, visible ? visible.right : stage.width);
    const bottom = Math.min(stage.height, visible ? visible.bottom : stage.height);
    const stageLeft = 0;
    const stageTop = 0;
    const stageRight = stage.width;
    const stageBottom = stage.height;
    if (dir === 'left') {
      return {
        screen: anchor.x - anchor.halfW - left,
        stage: anchor.x - anchor.halfW - stageLeft,
        withinScreen: anchor.x - anchor.halfW >= left,
      };
    }
    if (dir === 'right') {
      return {
        screen: right - (anchor.x + anchor.halfW),
        stage: stageRight - (anchor.x + anchor.halfW),
        withinScreen: anchor.x + anchor.halfW <= right,
      };
    }
    if (dir === 'up') {
      return {
        screen: anchor.y - anchor.halfH - top,
        stage: anchor.y - anchor.halfH - stageTop,
        withinScreen: anchor.y - anchor.halfH >= top,
      };
    }
    return {
      screen: bottom - (anchor.y + anchor.halfH),
      stage: stageBottom - (anchor.y + anchor.halfH),
      withinScreen: anchor.y + anchor.halfH <= bottom,
    };
  }

  // 通知球半径：与主体小球保持同样大小；极端尺寸仍由可用空间兜底。
  function orbRadius(settings) {
    return clamp((Number(settings && settings.size) || 36) / 2, 6, 70);
  }

  // 选择分离方向并给出通知球位置；空间不足时自动缩小间隙/球径。
  function placeOrb({ anchor, stage, visible, preferred, settings, fixedDir }) {
    const preferredList = fixedDir
      ? [fixedDir]
      : Array.isArray(preferred) && preferred.length
        ? preferred
        : ['left', 'up', 'down', 'right'];
    let radius = orbRadius(settings);
    let gap = 20;
    const candidates = preferredList.map((dir) => ({
      dir,
      ...roomFor(anchor, dir, stage, visible),
    }));
    const fits = candidates.filter(
      (entry) => entry.screen >= radius * 2 + gap + 4 && entry.stage >= radius * 2 + gap + 4
    );
    let picked = fits[0];
    if (!picked) {
      picked = candidates.slice().sort((a, b) => {
        const roomA = Math.min(a.screen, a.stage);
        const roomB = Math.min(b.screen, b.stage);
        return roomB - roomA;
      })[0];
    }
    const room = Math.max(0, Math.min(picked.screen, picked.stage));
    if (room < radius * 2 + gap) {
      radius = clamp((room - 4) / 2, 14, radius);
      gap = clamp(room - radius * 2, 2, gap);
    }

    const unit = UNIT[picked.dir];
    const perp = PERP[picked.dir];
    const offset = (picked.dir === 'left' || picked.dir === 'right' ? anchor.halfW : anchor.halfH) + gap + radius;
    const orb = {
      x: anchor.x + unit.x * offset,
      y: anchor.y + unit.y * offset,
      r: radius,
    };

    // 贴边的球窗口可能只有部分在屏幕内；把通知球轻推到可见区，同时保留斜向的脖子。
    const visibleLeft = Math.max(0, visible ? visible.left : 0);
    const visibleTop = Math.max(0, visible ? visible.top : 0);
    const visibleRight = Math.min(stage.width, visible ? visible.right : stage.width);
    const visibleBottom = Math.min(stage.height, visible ? visible.bottom : stage.height);
    const minX = visibleLeft + radius + 4;
    const maxX = visibleRight - radius - 4;
    const minY = visibleTop + radius + 4;
    const maxY = visibleBottom - radius - 4;
    if (minX <= maxX) orb.x = clamp(orb.x, minX, maxX);
    else orb.x = clamp(orb.x, radius + 4, stage.width - radius - 4);
    if (minY <= maxY) orb.y = clamp(orb.y, minY, maxY);
    else orb.y = clamp(orb.y, radius + 4, stage.height - radius - 4);

    // 让球体边缘与通知球之间的连线方向作为实际分离方向。
    const baseCenter = fixedDir
      ? { x: anchor.x + unit.x * 0, y: anchor.y + unit.y * 0 }
      : roundedEdge(anchor, picked.dir, 0) || {
          x: anchor.x,
          y: anchor.y,
        };
    let vx = orb.x - baseCenter.x;
    let vy = orb.y - baseCenter.y;
    const length = Math.hypot(vx, vy) || 1;
    vx /= length;
    vy /= length;

    return {
      dir: picked.dir,
      unit,
      perp,
      orb,
      gap,
      baseCenter,
      axis: { x: vx, y: vy },
      baseHalf: clamp(radius * 0.62, 5, 12),
      endHalf: clamp(radius * 0.42, 4, 8),
    };
  }

  // 计算信息胶囊的位置；返回侧别、最大宽度与参考顶部。
  function placeInfo({ orb, stage, visible, dir, height = 34, gap = 6 }) {
    const topLimit = Math.max(0, visible ? visible.top : 0);
    const bottomLimit = Math.min(stage.height, visible ? visible.bottom : stage.height);
    const above = orb.y - orb.r - gap - topLimit - 4;
    const below = bottomLimit - 4 - orb.y - orb.r - gap;
    const preferUp = dir === 'up';
    const useUp = preferUp ? above >= height || above > below : below < height && above > below;
    const side = useUp ? 'up' : 'down';
    const maxHeight = Math.max(34, useUp ? above : below);
    const actualHeight = Math.min(height, maxHeight);
    const referenceTop = useUp ? orb.y - orb.r - gap - actualHeight : orb.y + orb.r + gap;
    const left = Math.max(0, visible ? visible.left : 0);
    const right = Math.min(stage.width, visible ? visible.right : stage.width);
    const maxWidth = Math.min(280, right - left - 12);
    return { side, height: actualHeight, gap, referenceTop, maxWidth, maxHeight };
  }

  // 生成完整布局。
  function buildLayout(options) {
    const stage = options.stage || { width: 300, height: 300 };
    const visible = options.visible || {
      left: 0,
      top: 0,
      right: stage.width,
      bottom: stage.height,
    };
    const settings = options.settings || {};
    let anchor;
    let fixedDir = options.fixedDir || null;
    let barRect = options.barRect || null;
    if (options.mode === 'bar' && barRect) {
      const edge = options.barEdge || 'top';
      fixedDir = edge === 'top' ? 'down' : edge === 'bottom' ? 'up' : edge === 'left' ? 'right' : 'left';
      const horizontal = edge === 'top' || edge === 'bottom';
      const faceX = horizontal
        ? barRect.x + barRect.width / 2
        : edge === 'left'
          ? barRect.x + barRect.width
          : barRect.x;
      const faceY = horizontal
        ? edge === 'top'
          ? barRect.y + barRect.height
          : barRect.y
        : barRect.y + barRect.height / 2;
      anchor = {
        x: faceX,
        y: faceY,
        halfW: horizontal ? barRect.width / 2 : 0,
        halfH: horizontal ? 0 : barRect.height / 2,
        rx: 0,
        ry: 0,
        size: clamp(Number(settings.size) || 36, 12, 140),
      };
    } else {
      anchor = options.anchor || ballAnchor(settings, stage);
    }
    const placed = placeOrb({
      anchor,
      stage,
      visible,
      preferred: options.preferred,
      settings,
      fixedDir,
    });
    const info = placeInfo({
      orb: placed.orb,
      stage,
      visible,
      dir: placed.dir,
    });
    return {
      mode: options.mode || 'ball',
      stage,
      visible,
      anchor,
      barRect,
      barEdge: options.barEdge || null,
      ...placed,
      info,
    };
  }

  // 生成液滴/脖子路径。pinch 为 0..1，1 表示完全断开。
  // baseBulge 让球面在出口处形成表面张力鼓包，使脖子像从球里融出来。
  function neckPath(layout, pinch = 0, endGap = 0, baseBulge = 0) {
    const p = clamp(pinch, 0, 1);
    const baseHalf = layout.baseHalf * (1 - 0.68 * p);
    const base = neckBase(layout.anchor, layout.dir, baseHalf);
    if (!base) return null;
    const orb = layout.orb;
    const axis = layout.axis;
    const perp = { x: -axis.y, y: axis.x };
    const edgeCenter = {
      x: orb.x - axis.x * orb.r,
      y: orb.y - axis.y * orb.r,
    };
    const baseCenter = {
      x: (base.top.x + base.bottom.x) / 2,
      y: (base.top.y + base.bottom.y) / 2,
    };
    const dist = Math.max(1, Math.hypot(edgeCenter.x - baseCenter.x, edgeCenter.y - baseCenter.y));
    const endHalf = Math.min(layout.endHalf * (1 - p * 0.88), orb.r * 0.94);
    // 脖子端点落在通知球的圆周上，而不是球前的一条切线：
    // 这样脖子填充与球体填充可以共用同一块平面，球体初期真正“长在脖子上”。
    const facing = { x: -axis.x, y: -axis.y };
    const along = Math.sqrt(Math.max(0, orb.r * orb.r - endHalf * endHalf));
    // 基点按屏幕坐标排序，端点按轴的法线排序。两边必须同向，避免液桥交叉。
    const swap = layout.dir === 'right' || layout.dir === 'up';
    const topBase = swap ? base.bottom : base.top;
    const bottomBase = swap ? base.top : base.bottom;
    const topEnd = {
      x: orb.x + facing.x * along + perp.x * endHalf + axis.x * endGap,
      y: orb.y + facing.y * along + perp.y * endHalf + axis.y * endGap,
    };
    const bottomEnd = {
      x: orb.x + facing.x * along - perp.x * endHalf + axis.x * endGap,
      y: orb.y + facing.y * along - perp.y * endHalf + axis.y * endGap,
    };
    // 液桥的两侧向中心收腰，形成 )( 形，而不是向外鼓成 () 形。
    const waist = 0.62 + p * 0.62;
    const topC1 = {
      x: topBase.x + axis.x * dist * 0.38 - perp.x * baseHalf * waist,
      y: topBase.y + axis.y * dist * 0.38 - perp.y * baseHalf * waist,
    };
    const topC2 = {
      x: topEnd.x - axis.x * dist * 0.3 - perp.x * endHalf * waist,
      y: topEnd.y - axis.y * dist * 0.3 - perp.y * endHalf * waist,
    };
    const bottomC1 = {
      x: bottomBase.x + axis.x * dist * 0.38 + perp.x * baseHalf * waist,
      y: bottomBase.y + axis.y * dist * 0.38 + perp.y * baseHalf * waist,
    };
    const bottomC2 = {
      x: bottomEnd.x - axis.x * dist * 0.3 + perp.x * endHalf * waist,
      y: bottomEnd.y - axis.y * dist * 0.3 + perp.y * endHalf * waist,
    };
    const fmt = (point) => `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
    const baseMid = {
      x: (topBase.x + bottomBase.x) / 2 + axis.x * Math.max(0, baseBulge),
      y: (topBase.y + bottomBase.y) / 2 + axis.y * Math.max(0, baseBulge),
    };
    // 通知球还是脖子的一部分：用一段绕球体远侧的圆弧把脖子和球连成
    // 同一个填充轮廓，而不是一个独立的圆形叠在脖子上。
    const radius = orb.r.toFixed(2);
    const arc = ` A ${radius} ${radius} 0 1 0 ${fmt(bottomEnd)}`;
    const arcPath = `M ${fmt(topEnd)}${arc}`;
    const path =
      `M ${fmt(topBase)} C ${fmt(topC1)} ${fmt(topC2)} ${fmt(topEnd)}${arc} ` +
      `C ${fmt(bottomC2)} ${fmt(bottomC1)} ${fmt(bottomBase)} ` +
      `Q ${fmt(baseMid)} ${fmt(topBase)} Z`;
    const topRim = `M ${fmt(topBase)} C ${fmt(topC1)} ${fmt(topC2)} ${fmt(topEnd)}`;
    const bottomRim =
      `M ${fmt(bottomBase)} C ${fmt(bottomC1)} ${fmt(bottomC2)} ${fmt(bottomEnd)}`;
    const rim = `${topRim} ${bottomRim}`;
    return {
      path,
      rim,
      arc: arcPath,
      topEnd,
      bottomEnd,
      baseCenter: base.center,
      edgeCenter,
    };
  }

  // 文字胶囊沿用通知球的分离轨迹，液滴脱离后再横向舒展。
  function infoDropFrame(progress, orb, capsule) {
    const ms = progress * DROP_DURATION_MS;
    const frame = dropFrame(ms);
    const dir = capsule.side === 'down' ? 1 : -1;
    const spread = smoothstep((ms - 435) / 470);
    const diameter = clamp(orb.r * 1.35, 10, 26) * frame.scale;
    const drop = {
      x: lerp(orb.x, capsule.x, Math.min(1, frame.progress)),
      y: lerp(orb.y + dir * orb.r * 0.72, capsule.y, frame.progress),
      width: lerp(diameter / (1 + frame.stretch), capsule.width, spread),
      height: lerp(diameter * (1 + frame.stretch), capsule.height, spread),
    };
    return {
      dx: drop.x - capsule.x,
      dy: drop.y - capsule.y,
      sx: drop.width / capsule.width,
      sy: drop.height / capsule.height,
      round: 50 * (1 - spread),
      stem: frame.neckOpacity > 0 ? infoStemPath(orb, drop, capsule.side, frame.pinch) : '',
      stemOpacity: frame.neckOpacity,
      settled: frame.settled,
    };
  }

  function infoStemPath(orb, drop, side, pinch) {
    const dir = side === 'down' ? 1 : -1;
    const startY = orb.y + dir * (orb.r - 1.5);
    const endY = drop.y - dir * drop.height * 0.36;
    if ((endY - startY) * dir < 1) return '';
    const sx = orb.x;
    const ex = drop.x;
    const vx = ex - sx;
    const vy = endY - startY;
    const len = Math.hypot(vx, vy) || 1;
    const nx = -vy / len;
    const ny = vx / len;
    const w0 = Math.min(orb.r * 0.26, 7) * (1 - pinch * 0.82);
    const w1 = Math.min(drop.width * 0.34, 9) * (1 - pinch * 0.88);
    const waist = 0.48 * (1 - pinch * 0.8);
    const fmt = (x, y) => `${x.toFixed(2)} ${y.toFixed(2)}`;
    const a1 = { x: sx + nx * w0, y: startY + ny * w0 };
    const a2 = { x: sx - nx * w0, y: startY - ny * w0 };
    const b1 = { x: ex + nx * w1, y: endY + ny * w1 };
    const b2 = { x: ex - nx * w1, y: endY - ny * w1 };
    const c11 = {
      x: sx + vx * 0.32 + nx * w0 * waist,
      y: startY + vy * 0.32 + ny * w0 * waist,
    };
    const c12 = {
      x: sx + vx * 0.68 + nx * w1 * waist,
      y: startY + vy * 0.68 + ny * w1 * waist,
    };
    const c21 = {
      x: sx + vx * 0.32 - nx * w0 * waist,
      y: startY + vy * 0.32 - ny * w0 * waist,
    };
    const c22 = {
      x: sx + vx * 0.68 - nx * w1 * waist,
      y: startY + vy * 0.68 - ny * w1 * waist,
    };
    return (
      `M ${fmt(a1.x, a1.y)} C ${fmt(c11.x, c11.y)} ${fmt(c12.x, c12.y)} ${fmt(b1.x, b1.y)} ` +
      `L ${fmt(b2.x, b2.y)} C ${fmt(c22.x, c22.y)} ${fmt(c21.x, c21.y)} ${fmt(a2.x, a2.y)} Z`
    );
  }

  root.MiLiquidMath = {
    clamp,
    lerp,
    easeInOut,
    smoothstep,
    dropFrame,
    UNIT,
    PERP,
    ballAnchor,
    roundedEdge,
    neckBase,
    roomFor,
    orbRadius,
    placeOrb,
    placeInfo,
    buildLayout,
    neckPath,
    infoDropFrame,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
