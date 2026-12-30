// 网络代理简约卡片：模板可编译，并验证节点、IP、趋势图和代理开关的交互。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const glance = require('../../src/shared/network-glance.js');

const ROOT = path.resolve(__dirname, '../..');

function runningSnapshot(routeVersion = 2) {
  return {
    status: 'running',
    mode: 'rule',
    routeVersion,
    systemProxy: true,
    tun: { active: false, enabled: false, pending: false },
    nodeQuick: {
      group: 'PROXY',
      current: '香港 01',
      groups: [{ group: 'PROXY', current: '香港 01', nodes: [{ name: '香港 01', delay: 36 }] }],
    },
    traffic: {
      up: 1024,
      down: 2048,
      upTotal: 10,
      downTotal: 20,
      live: true,
      samples: [
        { at: 1, up: 100, down: 200 },
        { at: 2, up: 300, down: 900 },
      ],
    },
  };
}

function loadView(api) {
  function createStubElement() {
    let html = '';
    let attr = '';
    return {
      style: {},
      setAttribute() {},
      getAttribute: () => null,
      get innerHTML() {
        return html;
      },
      set innerHTML(value) {
        html = String(value);
        const match = /^<div foo="([\s\S]*)">$/.exec(html);
        attr = match
          ? match[1]
              .replace(/&quot;/g, '"')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&#39;/g, "'")
              .replace(/&amp;/g, '&')
          : '';
      },
      get children() {
        return [{ getAttribute: () => attr }];
      },
    };
  }
  const doc = {
    hidden: false,
    createElement: createStubElement,
    createElementNS: createStubElement,
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: { dataset: {}, style: {} },
    body: { dataset: {} },
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: doc,
    navigator: { userAgent: 'node' },
    mimoon: api,
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  const vue = vm.runInContext('Vue', sandbox);
  let mounted = null;
  let unmounted = null;
  sandbox.Vue = {
    ...vue,
    onMounted(callback) {
      mounted = callback;
    },
    onBeforeUnmount(callback) {
      unmounted = callback;
    },
  };
  run('src/shared/network-glance.js');
  run('src/features/island/IslandWidgetView.js');
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return { sandbox, run, flush, getMounted: () => mounted, getUnmounted: () => unmounted };
}

test('网络代理简约卡模板可编译，并把实际展示元素留在模板中', () => {
  const { sandbox } = loadView({});
  assert.equal(typeof sandbox.MiIslandWidgetView, 'object');
  assert.equal(typeof vm.runInContext('Vue.compile', sandbox)(sandbox.MiIslandWidgetView.template), 'function');
  const template = sandbox.MiIslandWidgetView.template;
  assert.match(template, /出口 IP/);
  assert.match(template, /实时流量趋势/);
  assert.match(template, /networkChart\.downLine/);
  assert.match(template, /networkChart\.upLine/);
  assert.match(template, /networkToggleText/);
  assert.match(template, /refreshExitIp/);
  assert.match(template, /toggleSystemProxy/);
  assert.match(template, /toggleTun/);
  assert.match(template, /networkOptionDisabled/);
});

test('简约卡显示真实节点和趋势，自动查询 IP，并能停止、重新开启代理', async () => {
  const calls = [];
  let ipCalls = 0;
  let resolveIp = null;
  const listeners = {};
  const api = {
    getIslandWidget: async () => ({
      settings: { theme: 'light' },
      widget: { id: 'net-1', type: 'network-proxy' },
      network: glance.summarize(runningSnapshot()),
    }),
    getFocus: async () => null,
    onSettings() {},
    onIslandWidgetState(callback) {
      listeners.widgetState = callback;
    },
    onFocusState() {},
    onSystemState() {},
    onNetworkState(callback) {
      listeners.networkState = callback;
    },
    onNetworkTraffic(callback) {
      listeners.networkTraffic = callback;
    },
    closeIslandWidget() {},
    networkQueryIp() {
      ipCalls += 1;
      return new Promise((resolve) => {
        resolveIp = resolve;
      });
    },
    async networkStop() {
      calls.push('stop');
      return { ...runningSnapshot(3), status: 'stopped', routeVersion: 3, traffic: {} };
    },
    async networkStart(useFreePort) {
      calls.push(['start', useFreePort]);
      return runningSnapshot(4);
    },
  };
  const { sandbox, run, flush, getMounted, getUnmounted } = loadView(api);
  run('src/shared/system-monitor.js');
  run('src/features/settings/NetworkSettings.js');
  sandbox.MiTheme = { apply() {}, resolve: () => 'light', onSystemChange: () => () => {} };
  const view = sandbox.MiIslandWidgetView.setup();
  await getMounted()();
  await flush();

  assert.equal(view.networkSummary.value.node, '香港 01');
  assert.equal(view.networkSummary.value.delayText, '36 ms');
  assert.equal(view.networkSummary.value.downText, '2.0 KB/s');
  assert.equal(view.networkChart.value.hasData, true);
  assert.equal(view.networkChart.value.count, 2);
  assert.equal(view.networkToggleText.value, '关闭代理');
  assert.equal(ipCalls, 1);
  assert.equal(view.ipLoading.value, true);
  resolveIp({ ip: '203.0.113.5', country: '香港', countryCode: 'HK', isp: '示例运营商' });
  await flush();
  assert.equal(view.ipInfo.value.ip, '203.0.113.5');
  assert.equal(view.ipLoading.value, false);
  assert.equal(view.ipError.value, '');

  listeners.networkTraffic({ up: 4096, down: 8192, samples: [{ at: 3, up: 1, down: 2 }] });
  await sandbox.Vue.nextTick();
  assert.equal(view.networkSummary.value.upText, '4.0 KB/s');
  assert.equal(view.networkChart.value.count, 1);

  await view.toggleNetworkProxy();
  assert.deepEqual(calls, ['stop']);
  assert.equal(view.networkSummary.value.running, false);
  assert.equal(view.networkToggleText.value, '开启代理');
  assert.equal(view.ipInfo.value, null);

  await view.toggleNetworkProxy();
  assert.deepEqual(calls[1], ['start', false]);
  assert.equal(view.networkSummary.value.running, true);
  assert.equal(view.networkToggleText.value, '关闭代理');
  assert.equal(ipCalls, 2);
  resolveIp({ ip: '198.51.100.9', country: '日本', countryCode: 'JP' });
  await flush();
  assert.equal(view.ipInfo.value.countryCode, 'JP');
  getUnmounted()();
});

test('开启失败会在卡片上给出可读错误，IP 查询失败时可以重试', async () => {
  let rejectStart = false;
  let failIp = true;
  let ipCalls = 0;
  const api = {
    getIslandWidget: async () => ({
      settings: { theme: 'light' },
      widget: { id: 'net-1', type: 'network-proxy' },
      network: glance.summarize({ ...runningSnapshot(1), status: 'stopped', traffic: {} }),
    }),
    getFocus: async () => null,
    onSettings() {},
    onIslandWidgetState() {},
    onFocusState() {},
    onSystemState() {},
    onNetworkState() {},
    onNetworkTraffic() {},
    closeIslandWidget() {},
    async networkQueryIp() {
      ipCalls += 1;
      if (failIp) throw new Error('Error: 出口 IP 查询失败');
      return { ip: '203.0.113.7' };
    },
    async networkStart() {
      if (rejectStart) throw new Error('Error: 端口被占用');
      return { ...runningSnapshot(2), routeVersion: 2 };
    },
    async networkStop() {},
  };
  const { sandbox, run, flush, getMounted, getUnmounted } = loadView(api);
  run('src/shared/system-monitor.js');
  run('src/features/settings/NetworkSettings.js');
  sandbox.MiTheme = { apply() {}, resolve: () => 'light', onSystemChange: () => () => {} };
  const view = sandbox.MiIslandWidgetView.setup();
  await getMounted()();
  await flush();
  assert.equal(ipCalls, 0);
  assert.equal(view.networkToggleText.value, '开启代理');
  assert.equal(view.networkOptionDisabled.value, true);

  rejectStart = true;
  await view.toggleNetworkProxy();
  assert.equal(view.networkError.value, '端口被占用');
  rejectStart = false;
  await view.toggleNetworkProxy();
  await flush();
  assert.equal(view.networkError.value, '');
  assert.equal(ipCalls, 1);
  assert.equal(view.ipError.value, '出口 IP 查询失败');
  assert.equal(view.ipInfo.value, null);
  failIp = false;
  await view.refreshExitIp();
  await flush();
  assert.equal(ipCalls, 2);
  assert.equal(view.ipInfo.value.ip, '203.0.113.7');
  assert.equal(view.ipError.value, '');
  getUnmounted()();
});

test('简约卡可快捷开关系统代理和 TUN 模式，待授权时点击会重试', async () => {
  const calls = [];
  const listeners = {};
  let failSystemProxy = false;
  let pendingTun = false;
  let current = {
    ...runningSnapshot(5),
    systemProxy: false,
    tun: { active: false, enabled: false, pending: false },
  };
  const api = {
    getIslandWidget: async () => ({
      settings: { theme: 'light' },
      widget: { id: 'net-1', type: 'network-proxy' },
      network: glance.summarize(current),
    }),
    getFocus: async () => null,
    onSettings() {},
    onIslandWidgetState(callback) {
      listeners.widgetState = callback;
    },
    onFocusState() {},
    onSystemState() {},
    onNetworkState(callback) {
      listeners.networkState = callback;
    },
    onNetworkTraffic() {},
    closeIslandWidget() {},
    async networkQueryIp() {
      return { ip: '203.0.113.9', country: '日本', countryCode: 'JP' };
    },
    async networkSetSystemProxy(enabled) {
      calls.push(['systemProxy', enabled]);
      if (failSystemProxy) {
        failSystemProxy = false;
        throw new Error('Error: 系统代理写入失败');
      }
      current = { ...current, systemProxy: enabled };
      return current;
    },
    async networkSetTun(enabled) {
      calls.push(['tun', enabled]);
      if (pendingTun) {
        pendingTun = false;
        current = { ...current, tun: { active: false, enabled: true, pending: true } };
        return current;
      }
      current = { ...current, tun: { active: enabled, enabled, pending: false } };
      return current;
    },
  };
  const { sandbox, run, flush, getMounted, getUnmounted } = loadView(api);
  run('src/shared/system-monitor.js');
  run('src/features/settings/NetworkSettings.js');
  sandbox.MiTheme = { apply() {}, resolve: () => 'light', onSystemChange: () => () => {} };
  const view = sandbox.MiIslandWidgetView.setup();
  await getMounted()();
  await flush();

  assert.equal(view.networkSystemProxyOn.value, false);
  assert.equal(view.networkTunOn.value, false);
  assert.equal(view.networkOptionDisabled.value, false);
  await view.toggleSystemProxy();
  assert.deepEqual(calls.at(-1), ['systemProxy', true]);
  assert.equal(view.networkSystemProxyOn.value, true);
  assert.equal(view.networkOptionBusy.value, '');
  await view.toggleSystemProxy();
  assert.deepEqual(calls.at(-1), ['systemProxy', false]);
  assert.equal(view.networkSystemProxyOn.value, false);

  await view.toggleTun();
  assert.deepEqual(calls.at(-1), ['tun', true]);
  assert.equal(view.networkTunOn.value, true);
  assert.equal(view.networkTunPending.value, false);
  assert.equal(view.networkTunText.value, 'TUN 模式');
  await view.toggleTun();
  assert.deepEqual(calls.at(-1), ['tun', false]);
  assert.equal(view.networkTunOn.value, false);

  pendingTun = true;
  await view.toggleTun();
  assert.equal(view.networkTunOn.value, true);
  assert.equal(view.networkTunPending.value, true);
  assert.equal(view.networkTunText.value, 'TUN 待授权');
  assert.equal(view.networkTunTitle.value, '等待管理员授权，点击重试');
  assert.equal(view.networkOptionDisabled.value, false);
  await view.toggleTun();
  assert.deepEqual(calls.at(-1), ['tun', true]);
  assert.equal(view.networkTunPending.value, false);
  assert.equal(view.networkTunText.value, 'TUN 模式');

  failSystemProxy = true;
  await view.toggleSystemProxy();
  assert.equal(view.networkError.value, '系统代理写入失败');
  assert.equal(view.networkOptionBusy.value, '');
  assert.equal(view.networkSystemProxyOn.value, false);
  await view.toggleSystemProxy();
  assert.equal(view.networkError.value, '');
  assert.equal(view.networkSystemProxyOn.value, true);

  listeners.networkState(glance.summarize({ ...current, status: 'stopped' }));
  await sandbox.Vue.nextTick();
  assert.equal(view.networkOptionDisabled.value, true);
  getUnmounted()();
});
