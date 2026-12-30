// 截图选区几何：拖选、吸附屏幕边缘、八个方向缩放与移动。
// 坐标一律使用屏幕图像的物理像素，渲染层的 CSS 像素需要先乘以缩放比再调用这里。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiShotGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 把数值限制在区间内。
  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // 把矩形收进画面，宽高不超过画面本身。
  function clampRect(rect, bounds) {
    const width = Math.max(1, Math.min(Math.round(rect.width), bounds.width));
    const height = Math.max(1, Math.min(Math.round(rect.height), bounds.height));
    return {
      x: clamp(Math.round(rect.x), bounds.x, bounds.x + bounds.width - width),
      y: clamp(Math.round(rect.y), bounds.y, bounds.y + bounds.height - height),
      width,
      height,
    };
  }

  // 靠近画面边缘时吸附到边缘，便于一键截满整块屏幕。
  function snapEdge(value, min, max, snap) {
    if (!snap) return value;
    if (Math.abs(value - min) <= snap) return min;
    if (Math.abs(value - max) <= snap) return max;
    return value;
  }

  // 由拖拽起点和当前点生成选区；snap 为吸附距离（物理像素）。
  function normalizeSelection(start, current, bounds, snap) {
    const maxX = bounds.x + bounds.width;
    const maxY = bounds.y + bounds.height;
    // 先把两个端点收进画面，避免越界时整块选区被平移。
    const startX = clamp(start.x, bounds.x, maxX);
    const startY = clamp(start.y, bounds.y, maxY);
    const currentX = clamp(current.x, bounds.x, maxX);
    const currentY = clamp(current.y, bounds.y, maxY);
    const left = snapEdge(Math.min(startX, currentX), bounds.x, maxX, snap);
    const right = snapEdge(Math.max(startX, currentX), bounds.x, maxX, snap);
    const top = snapEdge(Math.min(startY, currentY), bounds.y, maxY, snap);
    const bottom = snapEdge(Math.max(startY, currentY), bounds.y, maxY, snap);
    return clampRect(
      { x: left, y: top, width: right - left, height: bottom - top },
      bounds
    );
  }

  // 按拖动的边或角缩放选区，对边保持不动。
  function resizeSelection(rect, handle, point, bounds, minSize) {
    const min = Math.max(1, Number(minSize) || 1);
    const name = String(handle || '');
    let left = rect.x;
    let top = rect.y;
    let right = rect.x + rect.width;
    let bottom = rect.y + rect.height;
    if (name.includes('w')) {
      left = clamp(Math.min(point.x, right - min), bounds.x, bounds.x + bounds.width);
    }
    if (name.includes('e')) {
      right = clamp(Math.max(point.x, left + min), bounds.x, bounds.x + bounds.width);
    }
    if (name.includes('n')) {
      top = clamp(Math.min(point.y, bottom - min), bounds.y, bounds.y + bounds.height);
    }
    if (name.includes('s')) {
      bottom = clamp(Math.max(point.y, top + min), bounds.y, bounds.y + bounds.height);
    }
    return clampRect(
      { x: left, y: top, width: right - left, height: bottom - top },
      bounds
    );
  }

  // 移动选区并保持在画面内。
  function moveSelection(rect, dx, dy, bounds) {
    return clampRect(
      { x: rect.x + dx, y: rect.y + dy, width: rect.width, height: rect.height },
      bounds
    );
  }

  // 判断点是否落在矩形内。
  function contains(rect, point) {
    return (
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height
    );
  }

  // 两个矩形取交集；没有交集时返回 null。
  function intersect(rect, other) {
    const left = Math.max(rect.x, other.x);
    const top = Math.max(rect.y, other.y);
    const right = Math.min(rect.x + rect.width, other.x + other.width);
    const bottom = Math.min(rect.y + rect.height, other.y + other.height);
    if (right - left < 1 || bottom - top < 1) return null;
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  // 命中八个缩放手柄之一；radius 为命中半径（物理像素）。
  function hitHandle(rect, point, radius) {
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    const candidates = [
      { name: 'nw', x: rect.x, y: rect.y },
      { name: 'n', x: rect.x + rect.width / 2, y: rect.y },
      { name: 'ne', x: right, y: rect.y },
      { name: 'e', x: right, y: rect.y + rect.height / 2 },
      { name: 'se', x: right, y: bottom },
      { name: 's', x: rect.x + rect.width / 2, y: bottom },
      { name: 'sw', x: rect.x, y: bottom },
      { name: 'w', x: rect.x, y: rect.y + rect.height / 2 },
    ];
    let best = '';
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const dx = point.x - candidate.x;
      const dy = point.y - candidate.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= radius && distance < bestDistance) {
        best = candidate.name;
        bestDistance = distance;
      }
    }
    return best;
  }

  // ---- 标注几何 ----
  // 标注与选区共用图片物理像素坐标。文字宽度依赖画布字体度量，由调用方传入 measureText(text, size)。
  const TEXT_PADDING = 0.28;
  const BOX_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  // 文字与序号只做等比缩放，四角足够；线的两端单独用 p1 / p2 手柄。
  const CORNER_HANDLES = ['nw', 'ne', 'se', 'sw'];
  const LINE_TYPES = Object.assign(Object.create(null), {
    line: true,
    arrow: true,
    highlight: true,
  });
  const MIN_TEXT_SIZE = 8;
  const MAX_TEXT_SIZE = 400;
  const MIN_BADGE_SIZE = 12;
  const MAX_BADGE_SIZE = 400;

  // 标注自身坐标整理成左上角 + 宽高（矩形 / 椭圆 / 马赛克）。
  function rectOf(item) {
    const x1 = Number(item.x1) || 0;
    const y1 = Number(item.y1) || 0;
    const x2 = Number(item.x2) || 0;
    const y2 = Number(item.y2) || 0;
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: Math.abs(y2 - y1),
    };
  }

  // 计算截图结果面板的安全落点：优先避开选区与工具栏，空间不足时换边或覆盖显示。
  // 返回 CSS 像素尺寸，anchor='bottom' 时使用 bottom 距离，anchor='top' 时使用 top。
  function panelPlacement(input) {
    const source = input && typeof input === 'object' ? input : {};
    const winWidth = Math.max(1, Number(source.winWidth) || 0);
    const winHeight = Math.max(1, Number(source.winHeight) || 0);
    const selection = source.selection || {};
    const toolbar = source.toolbar || {};
    const edge = Math.max(0, Number(source.edge) || 12);
    const gap = Math.max(0, Number(source.gap) || 10);
    const maxHeight = Math.max(
      80,
      Math.min(360, Number(source.maxHeight) || 360, winHeight - edge * 2)
    );
    const preferredSlot = Math.max(80, Math.min(180, maxHeight));
    const width = Math.max(
      1,
      Math.min(560, Math.max(160, winWidth - edge * 2), Number(source.width) || 560)
    );
    const selLeft = Number(selection.x) || 0;
    const selTop = Number(selection.y) || 0;
    const selWidth = Math.max(1, Number(selection.width) || 1);
    const selHeight = Math.max(1, Number(selection.height) || 1);
    const selBottom = selTop + selHeight;
    const barLeft = Number(toolbar.left) || edge;
    const barTop = Number(toolbar.top) || edge;
    const barWidth = Math.max(1, Number(toolbar.width) || width);
    const barHeight = Math.max(1, Number(toolbar.height) || 100);
    const barBottom = barTop + barHeight;
    const left = clamp(
      barLeft + barWidth / 2 - width / 2,
      edge,
      Math.max(edge, winWidth - width - edge)
    );

    const aboveStyle = (bottomEdge, available) => {
      const height = Math.max(1, Math.min(maxHeight, available));
      return {
        left,
        width,
        maxHeight: height,
        anchor: 'bottom',
        bottom: winHeight - bottomEdge,
        mode: 'above',
      };
    };
    const belowStyle = (topEdge, available) => {
      const height = Math.max(1, Math.min(maxHeight, available));
      return {
        left,
        width,
        maxHeight: height,
        anchor: 'top',
        top: topEdge,
        mode: 'below',
      };
    };

    const toolbarAbove = barBottom <= selTop + gap;
    const toolbarBelow = barTop >= selBottom - gap;
    const aboveSelectionBottom = selTop - gap;
    const belowSelectionTop = selBottom + gap;
    const aboveSelectionSpace = aboveSelectionBottom - edge;
    const belowSelectionSpace = winHeight - belowSelectionTop - edge;
    const aboveToolbarBottom = barTop - gap;
    const belowToolbarTop = barBottom + gap;
    const aboveToolbarSpace = aboveToolbarBottom - edge;
    const belowToolbarSpace = winHeight - belowToolbarTop - edge;

    if (toolbarBelow) {
      const primary = { mode: 'above-selection', side: 'above', space: aboveSelectionSpace };
      const secondary = { mode: 'below-toolbar', side: 'below', space: belowToolbarSpace };
      const chosen =
        primary.space >= preferredSlot
          ? primary
          : secondary.space > primary.space
            ? secondary
            : primary;
      if (chosen.side === 'below' && chosen.space >= 60) {
        return { ...belowStyle(belowToolbarTop, chosen.space), mode: chosen.mode };
      }
      if (primary.space >= 60) {
        return { ...aboveStyle(aboveSelectionBottom, primary.space), mode: primary.mode };
      }
    } else if (toolbarAbove) {
      const primary = { mode: 'below-selection', side: 'below', space: belowSelectionSpace };
      const secondary = { mode: 'above-toolbar', side: 'above', space: aboveToolbarSpace };
      const chosen =
        primary.space >= preferredSlot
          ? primary
          : secondary.space > primary.space
            ? secondary
            : primary;
      if (chosen.side === 'above' && chosen.space >= 60) {
        return { ...aboveStyle(aboveToolbarBottom, chosen.space), mode: chosen.mode };
      }
      if (primary.space >= 60) {
        return { ...belowStyle(belowSelectionTop, primary.space), mode: primary.mode };
      }
    }

    // 选区和工具栏占满大部分屏幕时，优先保证结果面板完整可见，允许覆盖选区。
    if (aboveSelectionSpace >= belowSelectionSpace && aboveSelectionSpace >= 60) {
      return { ...aboveStyle(aboveSelectionBottom, aboveSelectionSpace), mode: 'above-screen' };
    }
    if (belowSelectionSpace >= 60) {
      return { ...belowStyle(belowSelectionTop, belowSelectionSpace), mode: 'below-screen' };
    }
    return {
      left,
      width,
      maxHeight: Math.max(1, winHeight - edge * 2),
      anchor: 'top',
      top: edge,
      mode: 'full-overlay',
    };
  }

  // 线条类标注的笔画外扩：包围盒要罩住线宽，选择框才不会压住笔画。
  function inkPad(item) {
    const width = Math.max(0, Number(item.width) || 0);
    if (item.type === 'highlight') return width * 1.6;
    // 箭头头部向两侧张开约 1.8 倍线宽，包围盒多留一点，避免选择框切到箭头。
    if (item.type === 'arrow') return width * 2;
    if (item.type === 'rect' || item.type === 'ellipse') return width / 2;
    if (item.type === 'line' || item.type === 'pen') return width / 2;
    return 0;
  }

  // 文字标注的度量：绘制与命中共用同一套内边距 / 行高，避免选择框和字对不齐。
  function textBlock(item, measureText) {
    const size = Math.max(1, Number(item.size) || 20);
    const pad = size * TEXT_PADDING;
    const text = String(item.text || '');
    const textWidth = measureText
      ? Number(measureText(text, size)) || 0
      : text.length * size * 0.6;
    return {
      pad,
      width: textWidth + pad * 2,
      height: size * 1.35 + pad,
    };
  }

  // 标注包围盒：用于选择框、拖动边界与命中。
  function annotationRect(item, measureText) {
    const type = String(item.type || '');
    if (type === 'text') {
      const block = textBlock(item, measureText);
      const pad = block.pad;
      return {
        x: Number(item.x) - pad,
        y: Number(item.y) - pad * 0.7,
        width: block.width,
        height: block.height,
      };
    }
    if (type === 'number') {
      const size = Math.max(1, Number(item.size) || 28);
      return {
        x: Number(item.x) - size / 2,
        y: Number(item.y) - size / 2,
        width: size,
        height: size,
      };
    }
    if (type === 'pen') {
      const points = Array.isArray(item.points) ? item.points : [];
      if (!points.length) {
        const fallback = rectOf(item);
        return fallback;
      }
      let left = points[0].x;
      let top = points[0].y;
      let right = points[0].x;
      let bottom = points[0].y;
      for (const point of points) {
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        top = Math.min(top, point.y);
        bottom = Math.max(bottom, point.y);
      }
      const pad = inkPad(item);
      return {
        x: left - pad,
        y: top - pad,
        width: right - left + pad * 2,
        height: bottom - top + pad * 2,
      };
    }
    const rect = rectOf(item);
    const pad = inkPad(item);
    return {
      x: rect.x - pad,
      y: rect.y - pad,
      width: rect.width + pad * 2,
      height: rect.height + pad * 2,
    };
  }

  // 选中标注后显示哪些手柄：线类只有两个端点，文字 / 序号四角，其余八个方向。
  function annotationHandles(item) {
    const type = String(item.type || '');
    if (LINE_TYPES[type]) return ['p1', 'p2'];
    if (type === 'text' || type === 'number') return CORNER_HANDLES;
    return BOX_HANDLES;
  }

  // 手柄中心坐标；文字包围盒需要同一套度量。
  function annotationHandlePoint(item, handle, measureText) {
    const name = String(handle || '');
    if (name === 'p1' || name === 'p2') {
      return {
        x: Number(name === 'p1' ? item.x1 : item.x2) || 0,
        y: Number(name === 'p1' ? item.y1 : item.y2) || 0,
      };
    }
    const rect = annotationRect(item, measureText);
    let x = rect.x + rect.width / 2;
    let y = rect.y + rect.height / 2;
    if (name.includes('w')) x = rect.x;
    else if (name.includes('e')) x = rect.x + rect.width;
    if (name.includes('n')) y = rect.y;
    else if (name.includes('s')) y = rect.y + rect.height;
    return { x, y };
  }

  // 命中标注手柄，返回最近的一个。
  function hitAnnotationHandle(item, point, radius, measureText) {
    const limit = Math.max(1, Number(radius) || 1);
    let best = '';
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const handle of annotationHandles(item)) {
      const center = annotationHandlePoint(item, handle, measureText);
      const distance = Math.hypot(point.x - center.x, point.y - center.y);
      if (distance <= limit && distance < bestDistance) {
        best = handle;
        bestDistance = distance;
      }
    }
    return best;
  }

  // 点到线段的距离。
  function pointSegmentDistance(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = dx * dx + dy * dy;
    if (length <= 0) return Math.hypot(point.x - start.x, point.y - start.y);
    let t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / length;
    t = clamp(t, 0, 1);
    return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
  }

  // 判断点是否点在矩形内（可外扩 tolerance）。
  function insideRect(rect, point, tolerance) {
    const pad = Math.max(0, Number(tolerance) || 0);
    return (
      point.x >= rect.x - pad &&
      point.x <= rect.x + rect.width + pad &&
      point.y >= rect.y - pad &&
      point.y <= rect.y + rect.height + pad
    );
  }

  // 命中标注：未填充的形状按包围盒 / 椭圆内部算，线类按到线段的距离算。
  function hitAnnotation(item, point, tolerance, measureText) {
    const type = String(item.type || '');
    const tol = Math.max(0, Number(tolerance) || 0);
    const width = Math.max(1, Number(item.width) || 1);
    if (LINE_TYPES[type]) {
      const start = { x: Number(item.x1) || 0, y: Number(item.y1) || 0 };
      const end = { x: Number(item.x2) || 0, y: Number(item.y2) || 0 };
      const half = type === 'highlight' ? width * 1.6 : width / 2;
      return pointSegmentDistance(point, start, end) <= tol + half;
    }
    if (type === 'pen') {
      const points = Array.isArray(item.points) ? item.points : [];
      const half = width / 2;
      if (points.length === 1) {
        return (
          Math.hypot(point.x - points[0].x, point.y - points[0].y) <= tol + half
        );
      }
      for (let index = 1; index < points.length; index += 1) {
        if (pointSegmentDistance(point, points[index - 1], points[index]) <= tol + half) {
          return true;
        }
      }
      return false;
    }
    if (type === 'ellipse') {
      const rect = rectOf(item);
      const radiusX = Math.max(0.5, rect.width / 2);
      const radiusY = Math.max(0.5, rect.height / 2);
      const centerX = rect.x + radiusX;
      const centerY = rect.y + radiusY;
      const nx = (point.x - centerX) / (radiusX + tol);
      const ny = (point.y - centerY) / (radiusY + tol);
      return nx * nx + ny * ny <= 1;
    }
    // 矩形 / 马赛克 / 文字 / 序号：包围盒内部即可选中，比只认描边更好点。
    return insideRect(annotationRect(item, measureText), point, tol);
  }

  // 平移标注：以拖动开始时的快照为基准，避免反复拖动累积误差。
  function translateAnnotation(item, base, dx, dy) {
    const origin = base || item;
    const moveX = Number(dx) || 0;
    const moveY = Number(dy) || 0;
    if (typeof origin.x1 === 'number') {
      item.x1 = origin.x1 + moveX;
      item.y1 = origin.y1 + moveY;
    }
    if (typeof origin.x2 === 'number') {
      item.x2 = origin.x2 + moveX;
      item.y2 = origin.y2 + moveY;
    }
    if (Array.isArray(origin.points)) {
      item.points = origin.points.map((point) => ({
        x: point.x + moveX,
        y: point.y + moveY,
      }));
    }
    if (typeof origin.x === 'number') {
      item.x = origin.x + moveX;
      item.y = origin.y + moveY;
    }
  }

  // 拖动端点：只改线的起点或终点，另一头保持不动。
  function moveAnnotationEndpoint(item, base, handle, point) {
    if (!base) return;
    if (handle === 'p1') {
      item.x1 = point.x;
      item.y1 = point.y;
      return;
    }
    if (handle === 'p2') {
      item.x2 = point.x;
      item.y2 = point.y;
    }
  }

  // 按包围盒缩放标注：形状按比例映射坐标，文字 / 序号换算字号并保持对角锚点。
  function resizeAnnotation(item, base, handle, from, to, measureText) {
    if (!base || !from || !to) return;
    const name = String(handle || '');
    const widthScale = from.width > 0 ? to.width / from.width : 1;
    const heightScale = from.height > 0 ? to.height / from.height : 1;
    const type = String(item.type || '');
    if (type === 'text') {
      const ratio = Math.max(widthScale, heightScale);
      const size = clamp(
        (Number(base.size) || 20) * ratio,
        MIN_TEXT_SIZE,
        MAX_TEXT_SIZE
      );
      const block = textBlock({ text: base.text, size }, measureText);
      const left = name.includes('w') ? to.x + to.width - block.width : to.x;
      const top = name.includes('n') ? to.y + to.height - block.height : to.y;
      item.size = size;
      item.x = left + block.pad;
      item.y = top + block.pad * 0.7;
      return;
    }
    if (type === 'number') {
      const ratio = Math.max(widthScale, heightScale);
      const size = clamp(
        (Number(base.size) || 28) * ratio,
        MIN_BADGE_SIZE,
        MAX_BADGE_SIZE
      );
      const left = name.includes('w') ? to.x + to.width - size : to.x;
      const top = name.includes('n') ? to.y + to.height - size : to.y;
      item.size = size;
      item.x = left + size / 2;
      item.y = top + size / 2;
      return;
    }
    const mapX = (value) => to.x + ((Number(value) || 0) - from.x) * widthScale;
    const mapY = (value) => to.y + ((Number(value) || 0) - from.y) * heightScale;
    if (typeof base.x1 === 'number') {
      item.x1 = mapX(base.x1);
      item.y1 = mapY(base.y1);
    }
    if (typeof base.x2 === 'number') {
      item.x2 = mapX(base.x2);
      item.y2 = mapY(base.y2);
    }
    if (Array.isArray(base.points)) {
      item.points = base.points.map((point) => ({
        x: mapX(point.x),
        y: mapY(point.y),
      }));
    }
  }

  return {
    normalizeSelection,
    resizeSelection,
    moveSelection,
    panelPlacement,
    contains,
    intersect,
    hitHandle,
    annotationRect,
    annotationHandles,
    annotationHandlePoint,
    hitAnnotationHandle,
    hitAnnotation,
    translateAnnotation,
    moveAnnotationEndpoint,
    resizeAnnotation,
  };
});
