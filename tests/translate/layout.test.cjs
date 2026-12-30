const test = require('node:test');
const assert = require('node:assert/strict');
const { computeBallBounds, computePanelBounds } = require('../../electron/main/services/translate-layout.cjs');

test('小球落点：没有选区矩形时贴着光标右下，并扣掉窗口留白', () => {
  const bounds = computeBallBounds({
    cursor: { x: 100, y: 200 },
    rect: null,
    up: null,
    scale: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    size: 40,
    inset: 3,
  });
  assert.deepEqual(bounds, { x: 100, y: 200 });
});

test('小球落点：按选区右下角换算，物理像素按缩放比折算', () => {
  const bounds = computeBallBounds({
    cursor: { x: 100, y: 100 },
    rect: { left: 80, top: 60, right: 300, bottom: 200 },
    up: { x: 290, y: 190 },
    scale: 2,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    size: 40,
    inset: 3,
  });
  assert.deepEqual(bounds, { x: 105, y: 105 });
});

test('小球落点：选区矩形异常时不会被甩远', () => {
  const bounds = computeBallBounds({
    cursor: { x: 500, y: 500 },
    rect: { left: 0, top: 0, right: 1900, bottom: 1000 },
    up: { x: 500, y: 500 },
    scale: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    size: 40,
    inset: 3,
  });
  assert.deepEqual(bounds, { x: 500, y: 500 });
});

test('小球落点：选区矩形偏移过大时不采纳，仍贴着光标', () => {
  const bounds = computeBallBounds({
    cursor: { x: 150, y: 60 },
    rect: { left: 40, top: 20, right: 215, bottom: 100 },
    up: { x: 150, y: 60 },
    scale: 1,
    workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    size: 40,
    inset: 3,
  });
  assert.deepEqual(bounds, { x: 150, y: 60 });
});

test('小球落点：贴边时翻到光标左上且不出工作区', () => {
  const workArea = { x: 0, y: 0, width: 400, height: 300 };
  const bounds = computeBallBounds({
    cursor: { x: 380, y: 280 },
    rect: { left: 100, top: 100, right: 390, bottom: 290 },
    up: { x: 380, y: 280 },
    scale: 2,
    workArea,
    size: 40,
    inset: 3,
  });
  assert.ok(bounds.x >= 2);
  assert.ok(bounds.y >= 2);
  assert.ok(bounds.x + 40 <= workArea.width - 2);
  assert.ok(bounds.y + 40 <= workArea.height - 2);
});

test('面板落点：从球下方展开并夹在工作区内', () => {
  const bounds = computePanelBounds({
    anchor: { x: 700, y: 500 },
    workArea: { x: 0, y: 0, width: 800, height: 600 },
    width: 360,
    height: 268,
    ballSize: 40,
  });
  assert.ok(bounds.x >= 8);
  assert.ok(bounds.y >= 8);
  assert.ok(bounds.x + 360 <= 800 - 8);
  assert.ok(bounds.y + 268 <= 600 - 8);
});
