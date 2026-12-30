// 实时流量采样器：WebSocket 鉴权 URL、样本归一化、历史截断与断线重连。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createTrafficSampler,
  emptyTrafficSnapshot,
  normalizeTrafficSample,
} = require('../../electron/main/services/network/traffic.cjs');

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.closed = false;
    FakeSocket.instances.push(this);
  }

  close() {
    this.closed = true;
  }
}
FakeSocket.instances = [];

test('流量采样器携带编码后的秘钥连接 /traffic，归一化样本并只保留最近 60 个', () => {
  FakeSocket.instances = [];
  let clock = 1000;
  const published = [];
  const sampler = createTrafficSampler({
    port: 9090,
    secret: 'a b&c',
    WebSocketImpl: FakeSocket,
    now: () => {
      clock += 1000;
      return clock;
    },
    onSnapshot: (value) => published.push(value),
    maxSamples: 3,
    retryMs: 10,
  });
  try {
    sampler.start();
    sampler.start();
    assert.equal(FakeSocket.instances.length, 1);
    assert.equal(FakeSocket.instances[0].url, 'ws://127.0.0.1:9090/traffic?token=a%20b%26c');
    assert.equal(sampler.snapshot().live, false);
    assert.equal(published.length, 0);

    const ws = FakeSocket.instances[0];
    ws.onopen({});
    assert.equal(sampler.snapshot().live, true);
    assert.equal(published.at(-1).live, true);

    ws.onmessage({ data: 'not json' });
    ws.onmessage({ data: JSON.stringify({ up: 5, down: 7 }) });
    assert.equal(published.length, 1);

    const send = (up, down, upTotal, downTotal) =>
      ws.onmessage({ data: JSON.stringify({ up, down, upTotal, downTotal }) });
    send(10, 20, 100, 200);
    send(4, 8, 104, 208);
    send(3, 2, 107, 210);
    send(1, 9, 108, 219);
    const snap = sampler.snapshot();
    assert.equal(snap.samples.length, 3);
    assert.deepEqual(snap.samples.map((item) => item.down), [8, 2, 9]);
    assert.equal(snap.up, 1);
    assert.equal(snap.downTotal, 219);
    assert.equal(snap.samples.at(-1).at, 6000);

    send(-1, -5, 108, 219);
    assert.equal(sampler.snapshot().up, 0);
    assert.equal(sampler.snapshot().down, 0);
    assert.equal(published.at(-1).down, 0);

    sampler.stop();
    assert.equal(ws.closed, true);
    assert.equal(ws.onclose, null);
    assert.equal(sampler.snapshot().live, false);
    assert.equal(sampler.snapshot().samples.length, 3);
  } finally {
    sampler.stop();
  }
});

test('流量样本拒绝缺少总数的结构，空快照不共享数组', () => {
  assert.equal(normalizeTrafficSample({ up: 1, down: 2 }, 10), null);
  assert.equal(normalizeTrafficSample(null, 10), null);
  assert.deepEqual(normalizeTrafficSample({ up: 1, down: 2, upTotal: 3, downTotal: 4 }, 10), {
    at: 10,
    up: 1,
    down: 2,
    upTotal: 3,
    downTotal: 4,
  });
  const a = emptyTrafficSnapshot();
  const b = emptyTrafficSnapshot();
  a.samples.push({ at: 1, up: 2, down: 3 });
  assert.equal(b.samples.length, 0);
  assert.throws(() => createTrafficSampler({ port: 0 }), /端口无效/);
});

test('流量采样器断线后自动重连，停止后清除计时器且不再连接', async () => {
  FakeSocket.instances = [];
  const sampler = createTrafficSampler({
    port: 9091,
    secret: 'probe',
    WebSocketImpl: FakeSocket,
    retryMs: 60,
    onSnapshot: () => {},
  });
  try {
    sampler.start();
    const first = FakeSocket.instances[0];
    first.onopen({});
    assert.equal(sampler.snapshot().live, true);
    first.onclose({ code: 1006 });
    assert.equal(sampler.snapshot().live, false);
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(FakeSocket.instances.length, 2);

    sampler.stop();
    assert.equal(FakeSocket.instances[1].closed, true);
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(FakeSocket.instances.length, 2);
  } finally {
    sampler.stop();
  }
});
