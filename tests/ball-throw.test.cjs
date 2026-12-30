// 悬浮球投掷惯性：位置范围与逐帧物理是纯函数，单独测。
// 拖动实测在 app 里，这里守住“范围与吸附同源”和“一定会停下”两条不变量。
const test = require('node:test');
const assert = require('node:assert/strict');

const layout = require('../electron/main/services/window-layout.cjs');

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const SETTINGS = { size: 36, ballMargin: 3, position: 'free', ballShape: 'round' };
const SAFE_RANGE = { minX: 0, maxX: 1000, minY: 0, maxY: 1000 };

test('positionRange 与 boundsForPosition 的夹取是同一套边距', () => {
  const range = layout.positionRange(SETTINGS, WORK_AREA);
  const low = layout.boundsForPosition({ ...SETTINGS, x: -99999, y: -99999 }, WORK_AREA);
  const high = layout.boundsForPosition({ ...SETTINGS, x: 99999, y: 99999 }, WORK_AREA);
  assert.equal(low.x, Math.round(range.minX));
  assert.equal(low.y, Math.round(range.minY));
  assert.equal(high.x, Math.round(range.maxX));
  assert.equal(high.y, Math.round(range.maxY));
});

test('范围外沿正好让小球贴住工作区边距，不会甩出屏幕', () => {
  const range = layout.positionRange(SETTINGS, WORK_AREA);
  const left = layout.ballEdges({ x: range.minX, y: 500 }, SETTINGS);
  const right = layout.ballEdges({ x: range.maxX, y: 500 }, SETTINGS);
  const top = layout.ballEdges({ x: 500, y: range.minY }, SETTINGS);
  const bottom = layout.ballEdges({ x: 500, y: range.maxY }, SETTINGS);
  const margin = SETTINGS.ballMargin;
  assert.ok(left.left >= WORK_AREA.x + margin - 0.5, '左边界外沿 ' + left.left);
  assert.ok(right.right <= WORK_AREA.x + WORK_AREA.width - margin + 0.5, '右边界外沿 ' + right.right);
  assert.ok(top.top >= WORK_AREA.y + margin - 0.5, '上边界外沿 ' + top.top);
  assert.ok(
    bottom.bottom <= WORK_AREA.y + WORK_AREA.height - margin + 0.5,
    '下边界外沿 ' + bottom.bottom
  );
});

test('开小手时范围按小手宽度内让，和贴边吸附保持一致', () => {
  const plain = layout.positionRange(SETTINGS, WORK_AREA);
  const hands = layout.positionRange({ ...SETTINGS, handsEnabled: true }, WORK_AREA);
  assert.ok(hands.minX > plain.minX, '左边界应内让');
  assert.ok(hands.maxX < plain.maxX, '右边界应内让');
});

test('stepThrow：前进、摩擦衰减、撞边反弹并损耗', () => {
  const free = layout.stepThrow({ x: 500, y: 500, vx: 10, vy: 0 }, SAFE_RANGE);
  assert.equal(free.x, 510);
  assert.equal(free.y, 500);
  assert.ok(free.vx < 10 && free.vx > 0, '摩擦应让速度变小');
  assert.equal(free.bounced, false);

  const right = layout.stepThrow({ x: 995, y: 500, vx: 20, vy: 0 }, SAFE_RANGE, {
    restitution: 0.5,
    friction: 1,
  });
  assert.equal(right.x, 1000);
  assert.equal(right.vx, -10, '撞右边应反向并损耗一半');
  assert.equal(right.bounced, true);

  const top = layout.stepThrow({ x: 500, y: 2, vx: 0, vy: -10 }, SAFE_RANGE, {
    restitution: 0.5,
    friction: 1,
  });
  assert.equal(top.y, 0);
  assert.equal(top.vy, 5);
});

test('抛出去一定会停下，且停在允许范围内', () => {
  const range = layout.positionRange(SETTINGS, WORK_AREA);
  let state = { x: 900, y: 400, vx: 40, vy: 8 };
  let frames = 0;
  while (frames < 600 && Math.hypot(state.vx, state.vy) > 0.35) {
    state = layout.stepThrow(state, range);
    frames += 1;
  }
  assert.ok(frames > 10, '不该一帧就停：' + frames);
  assert.ok(frames < 600, '600 帧内必须停下：' + frames);
  assert.ok(state.x >= range.minX && state.x <= range.maxX, 'x 越界：' + state.x);
  assert.ok(state.y >= range.minY && state.y <= range.maxY, 'y 越界：' + state.y);
});
