// 消息球布局：新应用插到最左，按通知球/小球锚点排序，并限制在屏幕工作区。

const test = require('node:test');
const assert = require('node:assert/strict');

const layout = require('../src/shared/message-layout.js');

test('新应用插到最左边，同一应用保持位置并只更新脉冲时间', () => {
  let list = [];
  list = layout.mergeActive(list, 'feishu', 5, 1000);
  list = layout.mergeActive(list, 'wechat', 5, 2000);
  assert.deepEqual(list.map((item) => item.id), ['wechat', 'feishu']);
  assert.equal(list[1].pulsedAt, 1000);

  list = layout.mergeActive(list, 'feishu', 5, 3000);
  assert.deepEqual(list.map((item) => item.id), ['wechat', 'feishu']);
  assert.equal(list[1].pulsedAt, 3000);
  assert.equal(list[0].pulsedAt, 2000);
});

test('最多保留 5 个应用，超出时挤掉最靠近小球的旧球', () => {
  let list = [];
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    list = layout.mergeActive(list, id, 5, 100);
  }
  assert.deepEqual(list.map((item) => item.id), ['e', 'd', 'c', 'b', 'a']);
  list = layout.mergeActive(list, 'f', 5, 200);
  assert.deepEqual(list.map((item) => item.id), ['f', 'e', 'd', 'c', 'b']);
});

test('行尺寸按球数与间距计算，空列表为 0', () => {
  assert.deepEqual(layout.rowMetrics(0, 36, 8), {
    count: 0,
    size: 36,
    gap: 8,
    width: 0,
    height: 0,
  });
  assert.deepEqual(layout.rowMetrics(3, 36, 8), {
    count: 3,
    size: 36,
    gap: 8,
    width: 124,
    height: 36,
  });
  assert.equal(layout.rowMetrics(99, 1000, 99).count, 5);
  assert.equal(layout.rowMetrics(99, 1000, 99).size, 96);
});

test('窗口内边距给平面阴影和悬停放大留足空间', () => {
  // 阴影 blur 10px + offset 4px ≈ 14px，悬停外圈再加 5px；小于 16px 容易被窗口切成直角阴影。
  assert.ok(layout.MESSAGE_PAD >= 16, 'MESSAGE_PAD 不能小于 16，否则球体阴影会变成方形');
});

test('向左排时取最左边一条通知球，向上排时取最上面一条', () => {
  const ball = { x: 960, y: 40, r: 18 };
  const orbs = [
    { x: 800, y: 80, r: 20 },
    { x: 700, y: 120, r: 22 },
  ];
  assert.deepEqual(layout.pickAnchor(orbs, ball, 'left'), { x: 700, y: 120, r: 22 });
  assert.deepEqual(layout.pickAnchor(orbs, ball, 'up'), { x: 800, y: 80, r: 20 });
  assert.deepEqual(layout.pickAnchor([], ball, 'left'), ball);
});

test('消息球排在小球/通知球左侧，并垂直对齐', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const ball = { x: 960, y: 40, r: 18 };
  const placed = layout.placeRow({
    direction: 'left',
    anchor: ball,
    ball,
    count: 3,
    size: 36,
    gap: 8,
    anchorGap: 8,
    workArea: area,
  });
  assert.equal(placed.width, 124);
  assert.equal(placed.height, 36);
  assert.equal(placed.x, 810);
  assert.equal(placed.y, 22);
  assert.equal(placed.direction, 'left');

  const notice = { x: 900, y: 100, r: 22 };
  const fromNotice = layout.placeRow({
    direction: 'left',
    anchor: notice,
    ball,
    count: 2,
    size: 36,
    gap: 8,
    anchorGap: 8,
    workArea: area,
  });
  assert.equal(fromNotice.x, 900 - 22 - 8 - 80);
  assert.equal(fromNotice.y, 100 - 18);
});

test('侧边小球向上排，空间不足时翻到下方或夹紧', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const ball = { x: 30, y: 540, r: 18 };
  const placed = layout.placeRow({
    direction: 'up',
    anchor: ball,
    ball,
    count: 2,
    size: 36,
    gap: 8,
    anchorGap: 8,
    workArea: area,
  });
  assert.equal(placed.x, 12);
  assert.equal(placed.y, 540 - 18 - 8 - 80);
  assert.equal(placed.direction, 'up');

  const topBall = { x: 960, y: 100, r: 18 };
  const flipped = layout.placeRow({
    direction: 'up',
    anchor: topBall,
    ball: topBall,
    count: 2,
    size: 36,
    gap: 8,
    anchorGap: 8,
    workArea: area,
  });
  assert.equal(flipped.y, 100 + 18 + 8);
  assert.equal(flipped.flipped, true);
});

test('左侧空间不足时翻到右侧，仍不足时夹紧到工作区', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const ball = { x: 30, y: 540, r: 18 };
  const flipped = layout.placeRow({
    direction: 'left',
    anchor: ball,
    ball,
    count: 3,
    size: 36,
    gap: 8,
    anchorGap: 8,
    workArea: area,
  });
  assert.equal(flipped.flipped, true);
  assert.equal(flipped.x, 30 + 18 + 8);

  const narrow = layout.placeRow({
    direction: 'left',
    anchor: { x: 40, y: 100, r: 18 },
    ball: { x: 40, y: 100, r: 18 },
    count: 5,
    size: 36,
    gap: 8,
    anchorGap: 8,
    workArea: { x: 0, y: 0, width: 100, height: 100 },
  });
  assert.equal(narrow.x, 0);
  assert.equal(narrow.clipped, true);
});

test('命中测试只命中球体，不命中间距', () => {
  const placed = {
    x: 100,
    y: 100,
    width: 124,
    height: 36,
    count: 3,
    size: 36,
    gap: 8,
    direction: 'left',
  };
  assert.equal(layout.hitTest({ x: 118, y: 118 }, placed, 0), 0);
  assert.equal(layout.hitTest({ x: 162, y: 118 }, placed, 0), 1);
  assert.equal(layout.hitTest({ x: 206, y: 118 }, placed, 0), 2);
  assert.equal(layout.hitTest({ x: 140, y: 118 }, placed, 0), -1);
  assert.equal(layout.hitTest({ x: 140, y: 118 }, placed, 3), -1);
});
