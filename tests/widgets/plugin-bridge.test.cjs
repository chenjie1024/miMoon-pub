// 插件 bridge 沙箱测试：初始化握手、storage 数据广播与 chip 队列。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const BRIDGE = fs.readFileSync(
  path.resolve(__dirname, '../../electron/assets/widget-plugin-runtime/bridge.js'),
  'utf8'
);

function createHarness() {
  const messages = [];
  const listeners = [];
  const parent = {
    postMessage: (message) => messages.push(message),
  };
  const document = {
    documentElement: { dataset: {}, style: {} },
    addEventListener() {},
    dispatchEvent() {},
  };
  const window = {
    parent,
    addEventListener(type, listener) {
      if (type === 'message') listeners.push(listener);
    },
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    queueMicrotask,
  };
  const sandbox = {
    window,
    document,
    console,
    Promise,
    CustomEvent: class CustomEvent {
      constructor(type) {
        this.type = type;
      }
    },
    setTimeout,
    clearTimeout,
    queueMicrotask,
  };
  vm.runInNewContext(BRIDGE, sandbox, { filename: 'bridge.js' });
  return {
    window,
    messages,
    send(data, source = parent) {
      for (const listener of listeners) listener({ source, data });
    },
  };
}

test('bridge 握手后暴露 API，并能在 storage 广播与 chip 之间传递', async () => {
  const harness = createHarness();
  assert.ok(harness.window.mimoonWidget);

  // 握手前 setChip 先缓存，init 后补发。
  harness.window.mimoonWidget.setChip({ text: '3', label: '今天的心情：3' });
  harness.send({
    type: 'mimoon:init',
    token: 'token-1',
    instance: { id: 'widget-1', pluginId: 'hello-widget', surface: 'island' },
    config: { title: '今天的心情' },
    theme: { mode: 'light', resolved: 'light' },
    hostVersion: 1,
  });
  await harness.window.mimoonWidget.ready;
  assert.equal(harness.window.mimoonWidget.instance.id, 'widget-1');
  assert.equal(harness.window.mimoonWidget.instance.pluginId, 'hello-widget');
  assert.equal(harness.window.mimoonWidget.instance.surface, 'island');
  assert.equal(harness.window.mimoonWidget.getConfig().title, '今天的心情');
  assert.ok(harness.messages.some((message) => message.type === 'mimoon:ready'));
  assert.ok(
    harness.messages.some(
      (message) => message.type === 'mimoon:chip' && message.chip.text === '3'
    )
  );

  const received = [];
  const stop = harness.window.mimoonWidget.onDataChange((data) => received.push(data));
  harness.send({ type: 'mimoon:data', token: 'token-1', data: { count: 4 } });
  assert.equal(received.length, 1);
  assert.equal(received[0].count, 4);
  stop();
  harness.send({ type: 'mimoon:data', token: 'token-1', data: { count: 5 } });
  assert.equal(received.length, 1);
});

test('bridge 忽略非父窗口与错误 token 的消息', () => {
  const harness = createHarness();
  harness.send(
    {
      type: 'mimoon:init',
      token: 'good',
      instance: { surface: 'board' },
      config: {},
      theme: {},
    },
    {}
  );
  assert.equal(harness.window.mimoonWidget.instance, null);
  harness.send({
    type: 'mimoon:init',
    token: 'good',
    instance: { surface: 'board' },
    config: {},
    theme: {},
  });
  assert.equal(harness.window.mimoonWidget.instance.surface, 'board');
  const received = [];
  harness.window.mimoonWidget.onDataChange((data) => received.push(data));
  harness.send({ type: 'mimoon:data', token: 'bad', data: { count: 9 } });
  assert.equal(received.length, 0);
});
