// 小手几何：圆角按球径 1/4、胶囊按可见高度 1/2，以及贴边与侧边附件让位。

const test = require('node:test');
const assert = require('node:assert/strict');
const hands = require('../src/shared/ball-hands.js');

const round = {
  size: 36,
  ballShape: 'round',
  ballRadius: 78,
  handsEnabled: true,
};

const pill = {
  size: 36,
  ballShape: 'pill',
  pillWidth: 280,
  pillHeight: 180,
  pillRadius: 100,
  handsEnabled: true,
};

// 断言浮点值足够接近。
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
}

test('圆角外形：36px 球配 9px 小手，左右各 1px、顶边下移 1px', () => {
  const layout = hands.get(round);
  assert.equal(layout.enabled, true);
  assert.equal(layout.mode, 'round');
  near(layout.diameter, 9);
  near(layout.visible.width, 33.6);
  near(layout.visible.left, 1.2);
  near(layout.left.x, -8.8);
  near(layout.right.x, 35.8);
  near(layout.left.y, 19);
  near(layout.extent, 10);
  near(hands.screenInset(round), 10);
  near(hands.lateralOverflow(round, 18), 8.8);
  near(hands.clearance(round, 8, 18), 0.8);
});

test('胶囊外形：小手直径取可见高度的一半', () => {
  const layout = hands.get(pill);
  assert.equal(layout.mode, 'pill');
  near(layout.visible.width, 33.6);
  near(layout.visible.height, 21.6);
  near(layout.diameter, 10.8);
  near(layout.left.x, 1.2 - 1 - 10.8);
  near(layout.right.x, 34.8 + 1);
  near(layout.left.y, 19);
  near(layout.extent, 11.8);
  near(hands.screenInset(pill), 11.8);
  near(hands.clearance(pill, 8, 18), 2.6);
});

test('鼠标跟手：左手只在左下角小范围移动，最低到敲击线', () => {
  const inward = hands.followOffset(round, 999, 999);
  near(inward.x, 1 + 9 / 2);
  near(inward.y, 34.8 - 19);
  const outward = hands.followOffset(round, -999, -999);
  near(outward.x, -Math.max(2, 9 * 0.3));
  near(outward.y, 0);
  near(hands.followOffset(round, 0, 0).x, 0);
  near(hands.followOffset(round, 0, 0).y, 0);
});

test('鼠标移动跟手按移动方向与幅度取小位移', () => {
  const right = hands.followOffset(round, 9, 0, 18);
  near(right.x, (9 / 18) * (1 + 9 / 2));
  near(right.y, 0);
  const down = hands.followOffset(round, 0, 18, 18);
  near(down.x, 0);
  near(down.y, 34.8 - 19);
  const left = hands.followOffset(round, -18, 0, 18);
  near(left.x, -Math.max(2, 9 * 0.3));
  const up = hands.followOffset(round, 0, -18, 18);
  near(up.x, 0);
  near(up.y, 0);
});

test('关闭小手时不产生贴边或侧边让位', () => {
  const off = { ...round, handsEnabled: false };
  assert.equal(hands.screenInset(off), 0);
  assert.equal(hands.clearance(off, 8, 18), 0);
  near(hands.lateralOverflow(off, 18), 8.8);
});

test('贴边内让按小手外缘计算，随球径等比变化', () => {
  near(hands.screenInset({ ...round, size: 12 }), 4);
  near(hands.screenInset({ ...round, size: 140 }), 36);
  // 12px 球的小手仍在 8px 的侧边间距内，不需要再挪灵动岛。
  near(hands.clearance({ ...round, size: 12 }, 8, 6), 0);
  // 140px 球时小手明显超出布局半径。
  near(hands.clearance({ ...round, size: 140 }, 18, 70), 13.333333333333334);
});

test('球径被限制在 12–140px，胶囊宽高沿用球体限制', () => {
  near(hands.get({ ...round, size: 4 }).diameter, 3);
  near(hands.get({ ...round, size: 400 }).diameter, 35);
  const widePill = hands.get({ ...pill, pillWidth: 400, pillHeight: 40 });
  near(widePill.visible.width, (400 / 300) * 36);
  near(widePill.diameter, 2.4);
});

test('原版敲击线、跟随补偿和空格键帽共用球体可见底边', () => {
  const follow = { x: 2, y: 3 };
  for (const settings of [round, pill]) {
    const layout = hands.get(settings);
    near(hands.contact(layout, 'space').x, 18);
    for (const side of ['left', 'right']) {
      const anchor = hands.contact(layout, side);
      near(anchor.x, side === 'left' ? 9.6 : 26.4);
      near(anchor.y, settings === round ? 34.8 : 28.8);
      const frames = hands.strikeFrames(layout, side, follow);
      const [dx, dy] = frames[3].transform.match(/-?[\d.]+/g).map(Number);
      near(layout[side].x + layout.diameter / 2 + dx + (side === 'left' ? 2 : 0), anchor.x);
      near(layout[side].y + dy + (side === 'left' ? 3 : 0), anchor.y);
      near(frames[2].offset * hands.strikeTiming.duration, hands.keycapDelay);
      assert.equal(frames[0].transform, frames.at(-1).transform);
    }
  }
});
