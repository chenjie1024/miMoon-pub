const test = require('node:test');
const assert = require('node:assert/strict');
const { createGestureGate } = require('../../electron/main/services/selection-gesture.cjs');

test('手势：拖选触发，单击不触发', () => {
  const gate = createGestureGate();
  gate.down({ x: 10, y: 10 }, 1000);
  assert.equal(gate.up({ x: 30, y: 40 }, 1100), 'drag');

  const single = createGestureGate();
  single.down({ x: 10, y: 10 }, 2000);
  assert.equal(single.up({ x: 10, y: 11 }, 2050), '');
});

test('手势：同一位置连点两次算双击', () => {
  const gate = createGestureGate();
  gate.down({ x: 10, y: 10 }, 1000);
  assert.equal(gate.up({ x: 10, y: 10 }, 1050), '');
  gate.down({ x: 10, y: 10 }, 1100);
  assert.equal(gate.up({ x: 10, y: 10 }, 1150), 'double');
});

test('手势：没有按下记录的抬起被忽略', () => {
  const gate = createGestureGate();
  assert.equal(gate.up({ x: 10, y: 10 }, 1000), '');
});

test('手势：间隔太久或位置差太远不算双击', () => {
  const gate = createGestureGate();
  gate.down({ x: 10, y: 10 }, 1000);
  gate.up({ x: 10, y: 10 }, 1050);
  gate.down({ x: 10, y: 10 }, 2000);
  assert.equal(gate.up({ x: 10, y: 10 }, 2050), '');

  const far = createGestureGate();
  far.down({ x: 10, y: 10 }, 3000);
  far.up({ x: 10, y: 10 }, 3050);
  far.down({ x: 60, y: 60 }, 3100);
  assert.equal(far.up({ x: 60, y: 60 }, 3150), '');
});
