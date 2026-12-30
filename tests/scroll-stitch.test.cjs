const test = require('node:test');
const assert = require('node:assert/strict');
const { displacement, extend } = require('../src/features/capture/scroll-stitch.js').MiScrollStitch;
function frame(dx, dy, fixed = false) {
  const width = 280,
    height = 230;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v =
        fixed && y < 24 ? 100 : Math.abs(Math.sin((x + dx) * 42 + (y + dy) * 377) * 100000) % 255;
      data.fill(v, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  return { width, height, data };
}
test('自动锁定单轴，支持正反向、固定表头及静止画面', () => {
  for (const [x, y] of [
    [0, 51],
    [0, -95],
    [68, 0],
    [-45, 0],
  ]) {
    const move = displacement(frame(0, 0, true), frame(x, y, true));
    assert.equal(move.axis, x ? 'x' : 'y');
    assert.equal(move.delta, x || y);
  }
  assert.equal(displacement(frame(0, 0), frame(0, 0)).delta, 0);
  assert.deepEqual(displacement(frame(0, 0), frame(41, 0), 'y'), { reason: 'drift', axis: 'y' });
  assert.deepEqual(displacement(frame(0, 0), frame(18, 23)), { reason: 'drift', axis: 'y' });
});
test('地图小幅斜拖可以校正，累计偏移超出容差时不再追加', () => {
  const start = frame(0, 0);
  assert.deepEqual(displacement(start, frame(3, 52)), {
    axis: 'y',
    delta: 52,
    drift: 3,
    center: 115,
  });
  assert.deepEqual(displacement(start, frame(-55, -3)), {
    axis: 'x',
    delta: -55,
    drift: -3,
    center: 140,
  });
  assert.deepEqual(displacement(start, frame(2, 50), 'y', 5), { axis: 'y', reason: 'drift' });
  assert.deepEqual(displacement(start, frame(0, 25), 'x'), { axis: 'x', reason: 'drift' });
  assert.deepEqual(displacement(start, start, 'x', -3), { axis: 'x', delta: 0, drift: -3 });
});
test('文档页只滚动中间正文时，位移和接缝避开静止的页头、侧栏', () => {
  const start = frame(0, 0);
  function scrollBody(delta) {
    const next = frame(0, delta);
    const { width, height, data } = next;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (y >= 86 && x >= 80 && x < 212) continue;
        const i = (y * width + x) * 4;
        data.set(start.data.subarray(i, i + 4), i);
      }
    }
    return next;
  }
  for (const delta of [38, -61]) {
    const move = displacement(start, scrollBody(delta));
    assert.equal(move.axis, 'y');
    assert.equal(move.delta, delta);
    assert.ok(move.center - Math.abs(delta) / 2 > 86);
  }
  // 正文只剩 14 像素重叠，不能因整屏仍有大量静止像素就判定匹配。
  assert.equal(displacement(start, scrollBody(130)), null);
});
test('横纵移动过快时返回原因，不提供可拼接位移', () => {
  const start = frame(0, 0);
  for (const [x, y] of [
    [225, 0],
    [-225, 0],
    [0, 186],
    [0, -186],
  ]) {
    assert.deepEqual(displacement(start, frame(x, y)), { reason: 'speed' });
  }
});
test('重复表格无法确定唯一接缝时暂停', () => {
  function rows(offset) {
    const image = frame(0, 0);
    const band = image.data.slice(0, 30 * image.width * 4);
    for (let y = 0; y < image.height; y++) {
      const target = y * image.width * 4;
      const source = ((y + offset) % 30) * image.width * 4;
      image.data.set(band.subarray(source, source + image.width * 4), target);
    }
    return image;
  }
  assert.deepEqual(displacement(rows(0), rows(12)), { reason: 'ambiguous' });
});
test('滚回旧区域不增加拼接长度，跨过起点才向前扩展', () => {
  let range = { position: 0, min: 0, max: 0 };
  for (const delta of [60, 40, -20, -50]) range = extend(range, delta);
  assert.deepEqual(range, { position: 30, min: 0, max: 100 });
  assert.deepEqual(extend(range, -40), { position: -10, min: -10, max: 100 });
});
