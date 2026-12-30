// 网络代理自动上岛：运行态与停止/异常态的稳定切换，以及手动上岛状态的收敛。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createNetworkIslandSync } = require('../../electron/main/services/network/island-sync.cjs');

function makeFixture(initialOnIsland = false) {
  const widgets = [
    { id: 'net', type: 'network-proxy', onIsland: initialOnIsland },
    { id: 'salary', type: 'salary-timer', onIsland: true },
  ];
  const state = { saves: 0, changed: 0, failSet: false };
  const store = {
    get: () => ({ widgets }),
    setIsland(id, value) {
      if (state.failSet) return { ok: false, error: 'missing' };
      const target = widgets.find((widget) => widget.id === id);
      if (!target) return { ok: false, error: 'missing' };
      target.onIsland = Boolean(value);
      return { ok: true, widget: target };
    },
    save: () => {
      state.saves += 1;
    },
  };
  const sync = createNetworkIslandSync({
    getWidgetStore: () => store,
    onChanged: () => {
      state.changed += 1;
    },
  });
  return { widgets, state, sync };
}

test('网络代理自动上岛：只在稳定状态切换，跳过开始与停止中的过渡态', () => {
  const fixture = makeFixture(false);
  const network = fixture.widgets.find((widget) => widget.id === 'net');

  assert.equal(fixture.sync.sync({ status: 'starting' }), false);
  assert.equal(network.onIsland, false);
  assert.equal(fixture.sync.sync({ status: 'running' }), true);
  assert.equal(network.onIsland, true);
  assert.equal(fixture.state.saves, 1);
  assert.equal(fixture.state.changed, 1);

  // 同一状态的重复 snapshot（测速、busy 变化）不重复写库和广播。
  assert.equal(fixture.sync.sync({ status: 'running', busy: true }), false);
  assert.equal(network.onIsland, true);
  assert.equal(fixture.state.saves, 1);

  assert.equal(fixture.sync.sync({ status: 'stopping' }), false);
  assert.equal(network.onIsland, true);
  assert.equal(fixture.sync.sync({ status: 'stopped' }), true);
  assert.equal(network.onIsland, false);
  assert.equal(fixture.state.saves, 2);
  assert.equal(fixture.state.changed, 2);
  assert.equal(fixture.widgets.find((widget) => widget.id === 'salary').onIsland, true);
});

test('网络代理自动上岛：启动前手动上岛也会在停止或异常时自动下岛', () => {
  const fixture = makeFixture(true);
  const network = fixture.widgets.find((widget) => widget.id === 'net');

  assert.equal(fixture.sync.sync({ status: 'stopped' }), true);
  assert.equal(network.onIsland, false);
  assert.equal(fixture.sync.sync({ status: 'starting' }), false);
  assert.equal(fixture.sync.sync({ status: 'error' }), false);

  fixture.state.saves = 0;
  assert.equal(fixture.sync.sync({ status: 'running' }), true);
  assert.equal(network.onIsland, true);
  assert.equal(fixture.state.saves, 1);
  assert.equal(fixture.sync.sync({ status: 'error' }), true);
  assert.equal(network.onIsland, false);
  assert.equal(fixture.state.saves, 2);
});

test('网络代理自动上岛：没有网络代理组件或写库失败时不广播', () => {
  const fixture = makeFixture(false);
  fixture.widgets.splice(0, 1);
  assert.equal(fixture.sync.sync({ status: 'running' }), false);
  assert.equal(fixture.state.changed, 0);

  const second = makeFixture(false);
  second.state.failSet = true;
  assert.equal(second.sync.sync({ status: 'running' }), false);
  assert.equal(second.state.saves, 0);
  assert.equal(second.state.changed, 0);
});

test('主入口在 network:state 变化时接入自动上岛同步', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../electron/main/index.cjs'), 'utf8');
  assert.match(source, /const \{ createNetworkIslandSync \} = require\('\.\/services\/network\/island-sync\.cjs'\);/);
  assert.match(source, /networkIslandSync\.sync\(snapshot\);/);
});
