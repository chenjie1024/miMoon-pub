// 两个方向都估算位移，但成图只沿首次确定的轴延伸。
(function (root) {
  // 上一次接受的 ImageData 在下一次比对时仍是同一帧，释放帧时一并释放特征。
  const signatures = new WeakMap();
  function luminance(data, i) {
    return (data[i] + 2 * data[i + 1] + data[i + 2]) >> 2;
  }

  // 网页的滚动区域可能只占选区的一部分。避开边缘滚动条，用正文变化范围来匹配和选接缝。
  function movingArea(first, next) {
    const { width, height, data } = first;
    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20000)));
    let count = 0;
    let left = width,
      right = 0,
      top = height,
      bottom = 0;
    const threshold = (width * height * 0.003) / (step * step);
    const inset = Math.min(16, Math.floor(Math.min(width, height) * 0.025));
    for (let y = inset; y < height - inset; y += step) {
      for (let x = inset; x < width - inset; x += step) {
        const i = (y * width + x) * 4;
        const diff = Math.abs(luminance(data, i) - luminance(next.data, i));
        if (diff <= 14) continue;
        count++;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + step);
        bottom = Math.max(bottom, y + step);
      }
    }
    if (count <= threshold) return null;
    // 按块向外取整，让相邻帧复用同一范围，同时保留文字周围的空白。
    left = Math.floor((left - inset) / 32) * 32;
    top = Math.floor((top - inset) / 32) * 32;
    right = Math.min(width, Math.ceil((right + inset) / 32) * 32);
    bottom = Math.min(height, Math.ceil((bottom + inset) / 32) * 32);
    return { left, top, width: right - left, height: bottom - top };
  }

  // 将局部边缘强度分别投影到行、列。拖动时即使有少量侧移，主轴上的特征仍在。
  function signature(frame, area) {
    const { left, top, width, height } = area;
    const cached = signatures.get(frame);
    if (
      cached &&
      cached.top === top &&
      cached.left === left &&
      cached.cols.length === width &&
      cached.rows.length === height
    )
      return cached;
    const { data } = frame;
    const gray = new Uint8Array(width * height);
    const cols = new Uint32Array(width);
    const rows = new Uint32Array(height);
    for (let y = 0; y < height; y++) {
      let strength = 0;
      const row = (y + top) * frame.width + left;
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const v = luminance(data, (row + x) * 4);
        gray[i] = v;
        if (!x || !y) continue;
        const edge = Math.abs(v - gray[i - 1]) + Math.abs(v - gray[i - width]);
        cols[x] += edge;
        strength += edge;
      }
      rows[y] = strength;
    }
    const result = { left, top, gray, cols, rows };
    signatures.set(frame, result);
    return result;
  }

  // 先用相邻行（列）的差分相关度找候选，再用实际像素排除重复表格、固定栏等干扰。
  function candidates(a, b) {
    const size = a.length;
    const limit = Math.floor(size * 0.9);
    const scores = [];
    for (let delta = -limit; delta <= limit; delta++) {
      if (!delta) continue;
      const overlap = size - Math.abs(delta);
      const margin = Math.floor(Math.min(size * 0.12, overlap * 0.22));
      const start = Math.max(0, -delta) + margin + 2;
      const end = Math.min(size, size - delta) - margin;
      const step = Math.max(1, Math.floor((end - start) / 320));
      let dot = 0,
        aa = 0,
        bb = 0;
      for (let i = start; i < end; i += step) {
        const j = i + delta;
        const u = a[j] - a[j - 1];
        const v = b[i] - b[i - 1];
        dot += u * v;
        aa += u * u;
        bb += v * v;
      }
      if (dot > 0) scores.push({ delta, score: dot / Math.sqrt(aa * bb) });
    }
    scores.sort((a, b) => b.score - a.score);
    return [0, ...scores.slice(0, 7).map((item) => item.delta)];
  }

  function similarity(a, b, width, height, dx, dy) {
    const w = width - Math.abs(dx);
    const h = height - Math.abs(dy);
    const mx = Math.floor(Math.min(width * 0.1, w * 0.2));
    const my = Math.floor(Math.min(height * 0.12, h * 0.2));
    const x0 = Math.max(0, -dx) + mx;
    const y0 = Math.max(0, -dy) + my;
    const stepX = Math.max(1, Math.floor(w / 110));
    const stepY = Math.max(1, Math.floor(h / 110));
    const offset = dy * width + dx;
    let before = 0,
      after = 0,
      evidence = 0;
    // 错开相邻采样点，避免刚好只采到表格线或地图网格的相同位置。
    for (let y = y0, row = 0; y <= y0 + h - 2 * my - stepY; y += stepY, row++) {
      for (let x = x0 + (row % stepX), col = 0; x < x0 + w - 2 * mx; x += stepX, col++) {
        const i = (y + (col % stepY)) * width + x;
        const diff = Math.abs(a[i] - b[i]);
        // 静止背景不提供位移证据，忽略文字抗锯齿产生的小幅色差。
        if (diff < 14 && Math.abs(a[i + offset] - b[i + offset]) < 14) continue;
        evidence++;
        before += Math.max(0, diff - 8);
        after += Math.max(0, Math.abs(a[i + offset] - b[i]) - 8);
      }
    }
    return evidence >= 16 && before > 0 ? 1 - after / before : 0;
  }

  function match(a, b) {
    const width = a.cols.length;
    const height = a.rows.length;
    const xs = candidates(a.cols, b.cols);
    const ys = candidates(a.rows, b.rows);
    const matches = [];
    function check(dx, dy) {
      if (!dx && !dy) return;
      // 两个方向都偏移很远时，角落里的一小块同色区域不足以证明对齐。
      if ((width - Math.abs(dx)) * (height - Math.abs(dy)) < width * height * 0.14) return;
      const score = similarity(a.gray, b.gray, width, height, dx, dy);
      if (score > 0.5) matches.push({ dx, dy, score });
    }
    for (const dx of xs) {
      for (const dy of ys) check(dx, dy);
    }
    // 大幅平移可能让另一轴的投影变化。仅在没有精确匹配时，沿最强候选搜索附近的侧移。
    if (!matches.some((m) => m.score > 0.99)) {
      const radius = Math.min(32, Math.floor(Math.min(width, height) / 5));
      for (let shift = -radius; shift <= radius; shift++) {
        if (ys[1] && !xs.includes(shift)) check(shift, ys[1]);
        if (xs[1] && !ys.includes(shift)) check(xs[1], shift);
      }
    }
    matches.sort((a, b) => b.score - a.score);
    const best = matches[0];
    if (!best || best.score < 0.78) return null;
    const second = matches.find(
      (m) => Math.abs(m.dx - best.dx) > 2 || Math.abs(m.dy - best.dy) > 2
    );
    // 重复行可能整体很相似，最优位置的残差还应明显小于其他行。
    if (
      second &&
      (best.score - second.score < 0.015 || 1 - best.score > (1 - second.score) * 0.2)
    ) {
      return { reason: 'ambiguous' };
    }

    return best;
  }

  function displacement(first, next, axis, drift = 0) {
    const { width, height } = first;
    if (width !== next.width || height !== next.height) return null;
    const area = movingArea(first, next);
    if (!area) return { delta: 0, axis, drift };
    const best = match(signature(first, area), signature(next, area));
    if (!best || best.reason) return best;
    const direction = axis || (Math.abs(best.dx) > Math.abs(best.dy) ? 'x' : 'y');
    const horizontal = direction === 'x';
    const delta = horizontal ? best.dx : best.dy;
    const shift = drift + (horizontal ? best.dy : best.dx);
    // 相对起始选区限制累计侧移，避免连续小幅斜拖使长图越来越窄。
    const tolerance = Math.max(3, Math.min(16, Math.round((horizontal ? height : width) * 0.02)));
    if (Math.abs(shift) > tolerance) return { reason: 'drift', axis: direction };
    // 起拖时的细微斜向抖动还不能判断用户想往哪边拖。
    if (!axis && Math.abs(delta) < 2 * Math.abs(shift)) return { delta: 0, axis, drift };
    const length = horizontal ? area.width : area.height;
    if (Math.abs(delta) > length * 0.76) return { reason: 'speed' };
    const center = (horizontal ? area.left : area.top) + length / 2;
    return { axis: direction, delta, drift: shift, center };
  }
  function extend(range, delta) {
    const position = range.position + delta;
    return { position, min: Math.min(range.min, position), max: Math.max(range.max, position) };
  }
  root.MiScrollStitch = { displacement, extend };
})(typeof window === 'undefined' ? module.exports : window);
