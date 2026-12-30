// 前台窗口轮询器的输出解析：前台窗口 JSON、hover 矩形、鼠标事件三类行互不串台。

const test = require('node:test');
const assert = require('node:assert/strict');
const { dispatchLine } = require('../electron/main/services/foreground-watcher.cjs');

function collector() {
  const events = [];
  return {
    events,
    handlers: {
      onChange: (info) => events.push(['change', info]),
      onMouse: (button, phase) => events.push(['mouse', button, phase]),
      onHover: (hover) => events.push(['hover', hover]),
      onPointer: (event) => events.push(['pointer', event]),
    },
  };
}

test('前台窗口 JSON 交给 onChange，空对象表示读不到前台，其余坏行被丢弃', () => {
  const { events, handlers } = collector();
  const payload = {
    name: 'Code',
    path: 'C:\\Code.exe',
    title: 'main.js',
    className: 'Chrome_WidgetWin_1',
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    monitor: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  assert.equal(dispatchLine(JSON.stringify(payload), handlers), true);
  assert.deepEqual(events[0], ['change', payload]);

  assert.equal(dispatchLine('{}', handlers), true);
  assert.deepEqual(events[1], ['change', null]);
  assert.equal(dispatchLine('{"path":"C:\\\\x.exe"}', handlers), true);
  assert.equal(dispatchLine('garbage', handlers), true);
  assert.equal(dispatchLine('', handlers), false);
  assert.equal(dispatchLine(null, handlers), false);
  assert.equal(events.length, 2);
});

test('hover 行解析成矩形，空对象表示没有命中窗口', () => {
  const { events, handlers } = collector();
  dispatchLine('HOVER {"x":10,"y":20,"width":300,"height":200,"cursorX":50,"cursorY":60}', handlers);
  dispatchLine('HOVER {}', handlers);
  dispatchLine('HOVER {broken', handlers);
  assert.deepEqual(events[0], [
    'hover',
    { x: 10, y: 20, width: 300, height: 200, cursorX: 50, cursorY: 60 },
  ]);
  assert.deepEqual(events[1], ['hover', null]);
  assert.deepEqual(events[2], ['hover', null]);
});

test('鼠标行分成侧键、左键与滚轮，诊断文本不外泄', () => {
  const { events, handlers } = collector();
  dispatchLine('MOUSE xbutton1 down', handlers);
  dispatchLine('MOUSE left down 120 240', handlers);
  dispatchLine('MOUSE left up 120 240', handlers);
  dispatchLine('MOUSE right down 125 220', handlers);
  dispatchLine('MOUSE wheel', handlers);
  dispatchLine('MOUSE hook failed', handlers);
  assert.deepEqual(events, [
    ['mouse', 'xbutton1', 'down'],
    ['pointer', { type: 'left', phase: 'down', x: 120, y: 240 }],
    ['pointer', { type: 'left', phase: 'up', x: 120, y: 240 }],
    ['pointer', { type: 'right', phase: 'down', x: 125, y: 220 }],
    ['pointer', { type: 'wheel' }],
  ]);
});

test('回调缺失时解析不会抛错', () => {
  assert.doesNotThrow(() => dispatchLine('MOUSE wheel'));
  assert.doesNotThrow(() => dispatchLine('HOVER {}', {}));
  assert.doesNotThrow(() => dispatchLine('{"name":"x"}', {}));
});
