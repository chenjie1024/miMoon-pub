// 划词手势判定：只有拖选或双击才去读选区。
// 每次点击都调 UIA 会明显拖慢前台应用，所以先用鼠标位移与连击节奏做一次廉价过滤。

function createGestureGate({ dragThreshold = 4, doubleClickMs = 380, doubleClickDistance = 6 } = {}) {
  let down = null;
  let lastUp = null;

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  return {
    down(point, time = Date.now()) {
      down = { x: point.x, y: point.y, time };
    },
    // 返回 'drag' / 'double' / ''，空字符串表示这次点击不像是选文本。
    // 没有按下记录时（例如按下被用来收起面板）直接忽略，避免把一次普通点击当成拖选。
    up(point, time = Date.now()) {
      const start = down;
      down = null;
      if (!start) return '';
      const moved = distance(point, start);
      const isDouble =
        Boolean(lastUp) &&
        time - lastUp.time <= doubleClickMs &&
        distance(point, lastUp) <= doubleClickDistance;
      lastUp = { x: point.x, y: point.y, time };
      if (moved >= dragThreshold) return 'drag';
      if (isDouble) return 'double';
      return '';
    },
    reset() {
      down = null;
      lastUp = null;
    },
  };
}

module.exports = { createGestureGate };
