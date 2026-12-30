// 截图选区几何测试：贴边吸附、八向缩放、移动与命中手柄。

const test = require('node:test');
const assert = require('node:assert/strict');

const geometry = require('../src/shared/shot-geometry.js');

const BOUNDS = { x: 0, y: 0, width: 1920, height: 1080 };

test('拖动到屏幕边缘时吸附成整屏', () => {
  const rect = geometry.normalizeSelection(
    { x: 12, y: 9 },
    { x: 1908, y: 1071 },
    BOUNDS,
    20
  );
  assert.deepEqual(rect, { x: 0, y: 0, width: 1920, height: 1080 });
});

test('结果面板在选区靠下时移到上方工具栏之上，底部不会超出屏幕', () => {
  const placement = geometry.panelPlacement({
    winWidth: 1000,
    winHeight: 800,
    selection: { x: 500, y: 600, width: 200, height: 100 },
    toolbar: { left: 300, top: 490, width: 400, height: 100 },
    width: 560,
    maxHeight: 360,
  });
  assert.equal(placement.mode, 'above-toolbar');
  assert.equal(placement.anchor, 'bottom');
  assert.equal(placement.bottom, 320);
  assert.equal(placement.maxHeight, 360);
  assert.ok(800 - placement.bottom - placement.maxHeight >= 12);
});

test('结果面板在选区靠上时移到下方工具栏之下', () => {
  const placement = geometry.panelPlacement({
    winWidth: 1000,
    winHeight: 800,
    selection: { x: 500, y: 50, width: 200, height: 150 },
    toolbar: { left: 300, top: 210, width: 400, height: 100 },
    width: 560,
    maxHeight: 360,
  });
  assert.equal(placement.mode, 'below-toolbar');
  assert.equal(placement.anchor, 'top');
  assert.equal(placement.top, 320);
  assert.equal(placement.maxHeight, 360);
  assert.ok(placement.top + placement.maxHeight <= 788);
});

test('选区和工具栏占满屏幕时结果面板退化为完整可见覆盖层', () => {
  const placement = geometry.panelPlacement({
    winWidth: 1000,
    winHeight: 800,
    selection: { x: 10, y: 12, width: 980, height: 776 },
    toolbar: { left: 200, top: 12, width: 600, height: 100 },
    width: 560,
    maxHeight: 360,
  });
  assert.equal(placement.mode, 'full-overlay');
  assert.equal(placement.anchor, 'top');
  assert.equal(placement.top, 12);
  assert.equal(placement.maxHeight, 776);
});

test('离边缘较远时保持原始选区并限制在画面内', () => {
  const rect = geometry.normalizeSelection(
    { x: 300, y: 260 },
    { x: 100, y: 100 },
    BOUNDS,
    10
  );
  assert.deepEqual(rect, { x: 100, y: 100, width: 200, height: 160 });

  const clamped = geometry.normalizeSelection(
    { x: 1800, y: 1000 },
    { x: 2400, y: 1500 },
    BOUNDS,
    0
  );
  assert.deepEqual(clamped, { x: 1800, y: 1000, width: 120, height: 80 });
});

test('八个方向缩放时对边保持不动', () => {
  const rect = { x: 100, y: 100, width: 200, height: 100 };
  assert.deepEqual(
    geometry.resizeSelection(rect, 'se', { x: 400, y: 300 }, BOUNDS, 10),
    { x: 100, y: 100, width: 300, height: 200 }
  );
  assert.deepEqual(
    geometry.resizeSelection(rect, 'nw', { x: 150, y: 150 }, BOUNDS, 10),
    { x: 150, y: 150, width: 150, height: 50 }
  );
  assert.deepEqual(
    geometry.resizeSelection(rect, 'e', { x: 250, y: 999 }, BOUNDS, 10),
    { x: 100, y: 100, width: 150, height: 100 }
  );
});

test('缩放到最小尺寸时不会翻转', () => {
  const rect = { x: 100, y: 100, width: 200, height: 100 };
  const resized = geometry.resizeSelection(rect, 'w', { x: 900, y: 150 }, BOUNDS, 20);
  assert.deepEqual(resized, { x: 280, y: 100, width: 20, height: 100 });
});

test('移动选区时整体限制在画面内', () => {
  const rect = { x: 100, y: 100, width: 200, height: 100 };
  assert.deepEqual(geometry.moveSelection(rect, 40, -30, BOUNDS), {
    x: 140,
    y: 70,
    width: 200,
    height: 100,
  });
  assert.deepEqual(geometry.moveSelection(rect, 5000, 0, BOUNDS), {
    x: 1720,
    y: 100,
    width: 200,
    height: 100,
  });
  assert.deepEqual(geometry.moveSelection(rect, 0, -5000, BOUNDS), {
    x: 100,
    y: 0,
    width: 200,
    height: 100,
  });
});

test('命中八个缩放手柄，选区内部不算手柄', () => {
  const rect = { x: 100, y: 100, width: 200, height: 100 };
  assert.equal(geometry.hitHandle(rect, { x: 100, y: 100 }, 10), 'nw');
  assert.equal(geometry.hitHandle(rect, { x: 200, y: 100 }, 10), 'n');
  assert.equal(geometry.hitHandle(rect, { x: 300, y: 200 }, 10), 'se');
  assert.equal(geometry.hitHandle(rect, { x: 300, y: 150 }, 10), 'e');
  assert.equal(geometry.hitHandle(rect, { x: 200, y: 150 }, 10), '');
  assert.equal(geometry.hitHandle(rect, { x: 500, y: 500 }, 10), '');
});

test('两个矩形取交集，没有交集返回 null', () => {
  assert.deepEqual(
    geometry.intersect(
      { x: 0, y: 0, width: 100, height: 100 },
      { x: 50, y: 20, width: 100, height: 40 }
    ),
    { x: 50, y: 20, width: 50, height: 40 }
  );
  assert.equal(
    geometry.intersect(
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 20, y: 20, width: 10, height: 10 }
    ),
    null
  );
});

// 标注度量：与渲染层相同的字体宽度估算，便于在单测里复现包围盒。
const measureText = (text, size) => String(text || '').length * size * 0.6;

test('标注包围盒覆盖笔画、文字与序号', () => {
  assert.deepEqual(
    geometry.annotationRect({ type: 'rect', x1: 10, y1: 20, x2: 110, y2: 70, width: 4 }),
    { x: 8, y: 18, width: 104, height: 54 }
  );

  const text = geometry.annotationRect(
    { type: 'text', x: 100, y: 100, text: 'abc', size: 20 },
    measureText
  );
  assert.ok(Math.abs(text.x - 94.4) < 1e-6);
  assert.ok(Math.abs(text.width - 47.2) < 1e-6);
  assert.ok(Math.abs(text.height - 32.6) < 1e-6);

  assert.deepEqual(
    geometry.annotationRect({ type: 'number', x: 50, y: 50, size: 28 }),
    { x: 36, y: 36, width: 28, height: 28 }
  );
});

test('标注手柄按类型区分：线用端点，文字用四角，其余八个方向', () => {
  assert.deepEqual(geometry.annotationHandles({ type: 'line' }), ['p1', 'p2']);
  assert.deepEqual(geometry.annotationHandles({ type: 'text' }), ['nw', 'ne', 'se', 'sw']);
  assert.deepEqual(geometry.annotationHandles({ type: 'number' }), ['nw', 'ne', 'se', 'sw']);
  assert.equal(geometry.annotationHandles({ type: 'rect' }).length, 8);
});

test('命中标注：矩形内部可选中，线条按距离命中', () => {
  const rect = { type: 'rect', x1: 0, y1: 0, x2: 100, y2: 50, width: 4 };
  assert.equal(geometry.hitAnnotation(rect, { x: 50, y: 25 }, 2), true);
  assert.equal(geometry.hitAnnotation(rect, { x: 105, y: 25 }, 2), false);

  const line = { type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, width: 4 };
  assert.equal(geometry.hitAnnotation(line, { x: 50, y: 4 }, 2), true);
  assert.equal(geometry.hitAnnotation(line, { x: 50, y: 5 }, 2), false);

  const ellipse = { type: 'ellipse', x1: 0, y1: 0, x2: 100, y2: 100, width: 4 };
  assert.equal(geometry.hitAnnotation(ellipse, { x: 50, y: 50 }, 2), true);
  assert.equal(geometry.hitAnnotation(ellipse, { x: 2, y: 2 }, 2), false);
});

test('命中标注手柄，线类只认两个端点', () => {
  const line = { type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, width: 2 };
  assert.equal(geometry.hitAnnotationHandle(line, { x: 2, y: 2 }, 8), 'p1');
  assert.equal(geometry.hitAnnotationHandle(line, { x: 99, y: 1 }, 8), 'p2');
  assert.equal(geometry.hitAnnotationHandle(line, { x: 50, y: 0 }, 8), '');

  const rect = { type: 'rect', x1: 0, y1: 0, x2: 100, y2: 50, width: 2 };
  assert.equal(geometry.hitAnnotationHandle(rect, { x: 100, y: 25 }, 8), 'e');
});

test('平移标注不改变尺寸，可重复从快照重算', () => {
  const base = { type: 'rect', x1: 0, y1: 0, x2: 100, y2: 50, width: 2 };
  const item = JSON.parse(JSON.stringify(base));
  geometry.translateAnnotation(item, base, 10, -5);
  assert.deepEqual(item, { type: 'rect', x1: 10, y1: -5, x2: 110, y2: 45, width: 2 });
  geometry.translateAnnotation(item, base, -20, 30);
  assert.deepEqual(item, { type: 'rect', x1: -20, y1: 30, x2: 80, y2: 80, width: 2 });

  const penBase = {
    type: 'pen',
    x1: 0,
    y1: 0,
    x2: 10,
    y2: 10,
    width: 2,
    points: [{ x: 0, y: 0 }, { x: 10, y: 10 }],
  };
  const pen = JSON.parse(JSON.stringify(penBase));
  geometry.translateAnnotation(pen, penBase, 5, 5);
  assert.deepEqual(pen.points, [{ x: 5, y: 5 }, { x: 15, y: 15 }]);
});

test('拖动线条端点只改一端，另一端保持不动', () => {
  const base = { type: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, width: 3 };
  const item = JSON.parse(JSON.stringify(base));
  geometry.moveAnnotationEndpoint(item, base, 'p2', { x: 160, y: -20 });
  assert.deepEqual(item, { type: 'arrow', x1: 0, y1: 0, x2: 160, y2: -20, width: 3 });
});

test('拖动缩放手柄把矩形拉长拉宽', () => {
  // 线宽为 0 时包围盒就等于矩形本身，映射关系最直观。
  const base = { type: 'rect', x1: 0, y1: 0, x2: 100, y2: 50, width: 0 };
  const item = JSON.parse(JSON.stringify(base));
  const from = geometry.annotationRect(base);
  assert.deepEqual(from, { x: 0, y: 0, width: 100, height: 50 });
  geometry.resizeAnnotation(item, base, 'se', from, { x: 0, y: 0, width: 200, height: 100 });
  assert.deepEqual(item, { type: 'rect', x1: 0, y1: 0, x2: 200, y2: 100, width: 0 });

  // 只拉宽：高度保持原样。
  const wide = JSON.parse(JSON.stringify(base));
  geometry.resizeAnnotation(wide, base, 'e', from, { x: 0, y: 0, width: 300, height: 50 });
  assert.deepEqual(wide, { type: 'rect', x1: 0, y1: 0, x2: 300, y2: 50, width: 0 });
});

test('缩放文字与序号改字号，尺寸限制在可用范围', () => {
  const textBase = { type: 'text', x: 100, y: 100, text: 'abc', size: 20 };
  const textFrom = geometry.annotationRect(textBase, measureText);
  const text = JSON.parse(JSON.stringify(textBase));
  geometry.resizeAnnotation(
    text,
    textBase,
    'se',
    textFrom,
    { x: textFrom.x, y: textFrom.y, width: textFrom.width * 2, height: textFrom.height * 2 },
    measureText
  );
  assert.ok(Math.abs(text.size - 40) < 1e-6);
  assert.ok(Math.abs(text.x - (textFrom.x + 40 * 0.28)) < 1e-6);

  const numberBase = { type: 'number', x: 100, y: 100, size: 28 };
  const numberFrom = geometry.annotationRect(numberBase);
  const number = JSON.parse(JSON.stringify(numberBase));
  geometry.resizeAnnotation(number, numberBase, 'se', numberFrom, {
    x: numberFrom.x,
    y: numberFrom.y,
    width: numberFrom.width * 2,
    height: numberFrom.height * 2,
  });
  assert.equal(number.size, 56);
  assert.deepEqual({ x: number.x, y: number.y }, { x: 114, y: 114 });
});
