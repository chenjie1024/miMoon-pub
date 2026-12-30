// 网络代理窗口模板编译冒烟：确保网络视图在 Vue 全局构建下能正常注册与编译。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

function loadView(api = {}) {
  function decodeHtml(raw) {
    return raw
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
  }
  function makeElement() {
    let inner = '';
    let text = '';
    return {
      style: {},
      setAttribute() {},
      getContext: () => null,
      get innerHTML() {
        return inner;
      },
      set innerHTML(value) {
        inner = String(value);
        const attr = /^<div foo="([\s\S]*)">$/.exec(inner);
        if (attr) {
          this.children = [{ getAttribute: () => decodeHtml(attr[1]) }];
        }
        text = decodeHtml(inner.replace(/<[^>]*>/g, ''));
      },
      get textContent() {
        return text;
      },
    };
  }
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: {
      createElement: () => makeElement(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      documentElement: { dataset: {}, style: {} },
      body: { dataset: {} },
    },
    navigator: { userAgent: 'node' },
    mimoon: api,
    clearTimeout() {},
    clearInterval() {},
    setTimeout() {},
    setInterval() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  sandbox.Vue.onMounted = (fn) => { sandbox.mount = fn; };
  sandbox.Vue.onBeforeUnmount = (fn) => { sandbox.unmount = fn; };
  run('src/shared/system-monitor.js');
  run('src/features/settings/NetworkSettings.js');
  run('src/features/network/NetworkView.js');
  return sandbox;
}

test('NetworkView 注册到 window.MiNetworkView 且模板可编译', () => {
  const sandbox = loadView();
  assert.equal(typeof sandbox.MiNetworkView, 'object');
  assert.equal(typeof sandbox.MiNetworkView.setup, 'function');
  const compile = vm.runInContext('Vue.compile', sandbox);
  assert.equal(typeof compile(sandbox.MiNetworkView.template), 'function');
  const template = sandbox.MiNetworkView.template;
  assert.match(template, /检查更新/);
  assert.match(template, /upgradeCore/);
  assert.match(template, /updateAvailable/);
  assert.match(template, /core\.checkError/);
  assert.match(template, /country-flags\.svg/);
});

test('临时端口只用于本次启动，全局链路展示子组，改选非当前组需单独切换上级', async () => {
  const calls = [];
  const initial = { status: 'stopped', mode: 'global', portConflict: true, mixedPort: 7890 };
  const running = { ...initial, status: 'running', portConflict: false, runningPort: 18000, globalTarget: 'Main' };
  const groups = [
    { name: 'GLOBAL', now: 'Main', selectable: true, all: ['Main', 'Other', 'DIRECT'] },
    { name: 'Main', now: 'A', selectable: true, all: ['A', 'B'] },
    { name: 'Other', now: 'A', selectable: true, all: ['A', 'B'] },
  ];
  const sandbox = loadView({
    getNetworkState: async () => initial,
    networkStart: async (temporary) => { calls.push(temporary); return running; },
    networkGetProxies: async () => ({ groups }),
    networkSelectProxy: async (group, name) => {
      groups.find((g) => g.name === group).now = name;
      calls.push([group, name]);
      return { ...running, globalTarget: groups[0].now, routeVersion: calls.length };
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  await view.startProxy(true);
  assert.match(view.commandNote.value, /18000/);
  assert.equal(view.state.value.mixedPort, 7890);
  assert.match(view.heroDesc.value, /GLOBAL → Main/);
  await view.loadProxies();
  assert.equal(view.globalRoute.value.join('/'), 'GLOBAL/Main/A');
  assert.equal(view.inactiveParent(groups[1]), undefined);
  await view.chooseProxy(groups[2], 'B');
  assert.deepEqual(calls, [true, ['Other', 'B']]);
  assert.equal(view.globalRoute.value.join('/'), 'GLOBAL/Main/A');
  await view.chooseProxy(view.inactiveParent(groups[2]), 'Other');
  assert.equal(view.globalRoute.value.join('/'), 'GLOBAL/Other/B');
  sandbox.unmount();
});

test('全部测速限制 6 个并发并跨组去重，旧历史不能覆盖新结果，点击测试不会切换节点', async () => {
  let active = 0;
  let peak = 0;
  const calls = [];
  const names = Array.from({ length: 12 }, (_, i) => 'node-' + i);
  const sandbox = loadView({
    getNetworkState: async () => ({ status: 'running', mode: 'global' }),
    networkGetProxies: async () => ({
      groups: [{ name: 'AUTO', all: names }, { name: 'GLOBAL', type: 'Selector', all: names }],
      nodes: { 'node-0': { delay: 350, testedAt: 10 } },
    }),
    networkTestProxy: async (name) => {
      calls.push(name);
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      if (name === 'node-1') return { delay: null, error: '超时', testedAt: 20 };
      return { delay: 51, testedAt: 20 };
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  await view.loadProxies();
  assert.equal(view.groups.value[0].name, 'GLOBAL');
  assert.equal(view.delayText('node-0'), '350 ms');
  await view.testDelays([...names, ...names, 'REJECT']);
  assert.equal(peak, 6);
  assert.deepEqual(calls, names);
  await view.loadProxies();
  assert.equal(view.delayText('node-0'), '51 ms');
  assert.equal(view.delayText('node-1'), '超时');
  assert.equal(view.delayText('REJECT'), '不适用');
  assert.equal(view.delayTask.value, null);
});

test('托盘仪表盘切回已有窗口的概览，销毁视图时取消订阅', async () => {
  let overview;
  const sandbox = loadView({
    getNetworkState: async () => ({ status: 'stopped' }),
    onNetworkOverview(callback) {
      overview = callback;
      return () => { overview = null; };
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  view.tab.value = 'profiles';
  overview();
  assert.equal(view.tab.value, 'overview');
  overview('proxies');
  assert.equal(view.tab.value, 'proxies');
  overview();
  assert.equal(view.tab.value, 'overview');
  sandbox.unmount();
  assert.equal(overview, null);
});

test('单独刷新 IP 不触发下载测速，切换线路后丢弃迟到的 IP 和测速结果', async () => {
  let onState;
  let completeIp;
  let completeTest;
  const state = { status: 'running', activeProfileId: 'one', routeVersion: 1 };
  const sandbox = loadView({
    getNetworkState: async () => state,
    onNetworkState: (cb) => { onState = cb; },
    networkQueryIp: () => new Promise((resolve) => { completeIp = resolve; }),
    networkRunTest: () => new Promise((resolve) => { completeTest = resolve; }),
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  const first = view.refreshIp();
  assert.equal(completeTest, undefined);
  completeIp({ ip: '203.0.113.2', city: '东京' });
  await first;
  assert.equal(view.ipInfo.value.ip, '203.0.113.2');
  const second = view.runNetworkTest();
  onState({ ...state, routeVersion: 2 });
  completeIp({ ip: '203.0.113.3' });
  completeTest({ latencyMs: 12 });
  await second;
  assert.equal(view.ipInfo.value, null);
  assert.equal(view.testResult.value, null);
  assert.equal(view.testRunning.value, false);
});

test('设置快捷页启停、模式和接管操作共用网络快照，拒绝 TUN 授权时保持原状态', async () => {
  const initial = {
    core: { installed: true, version: 'v1.19.35' }, status: 'stopped', mode: 'rule', busy: false,
    profiles: [{ active: true, name: 'A', sourceType: 'url', usage: { remaining: 0 } }],
    tun: { enabled: false, admin: false }, systemProxy: false,
  };
  let onState;
  let detached = false;
  const sandbox = loadView({
    onNetworkState: (callback) => {
      onState = callback;
      return () => { detached = true; };
    },
    getNetworkState: async () => initial,
    networkStart: async (temporary) => ({ ...initial, status: 'running', runningPort: temporary ? 18000 : 7890 }),
    networkStop: async () => initial,
    networkSetMode: async (mode) => ({ ...initial, status: 'running', mode }),
    networkSetSystemProxy: async (enabled) => ({ ...initial, status: 'running', systemProxy: enabled }),
    networkSetTun: async () => { throw new Error('未获得管理员授权'); },
    networkTestCurrentProxy: async () => ({ node: 'HK 01', delay: 35 }),
  });
  assert.equal(typeof sandbox.Vue.compile(sandbox.MiNetworkSettings.template), 'function');
  const view = sandbox.MiNetworkSettings.setup({ visible: true });
  await sandbox.mount();
  assert.equal(view.ready.value, true);
  assert.equal(view.remaining.value, '0 B');
  await view.toggleRuntime();
  await sandbox.Vue.nextTick();
  assert.equal(view.running.value, true);
  assert.equal(view.delayText.value, '35 ms');
  await view.setMode('global');
  assert.equal(view.state.value.mode, 'global');
  await view.setSystemProxy(true);
  assert.equal(view.state.value.systemProxy, true);
  await view.setTun(true);
  assert.match(view.error.value, /未获得管理员授权/);
  assert.equal(view.state.value.tun.enabled, false);
  assert.equal(view.busy.value, false);
  await view.toggleRuntime();
  assert.equal(view.running.value, false);
  onState({ ...initial, portConflict: true });
  await view.startWithFreePort();
  assert.equal(view.state.value.runningPort, 18000);
  onState({ ...initial, profiles: [] });
  assert.equal(view.ready.value, false);
  assert.match(view.hint.value, /订阅/);
  sandbox.unmount();
  assert.ok(detached);
});

test('快捷页进入与切线各测一次，刷新不重入，隐藏或停止后不保留过期延迟', async () => {
  const initial = { status: 'running', activeProfileId: 'p1', mode: 'rule', routeVersion: 0 };
  const probes = [];
  let onState;
  const sandbox = loadView({
    getNetworkState: async () => initial,
    onNetworkState: (cb) => { onState = cb; },
    networkTestCurrentProxy: () => new Promise((resolve) => probes.push(resolve)),
  });
  const props = sandbox.Vue.reactive({ visible: true });
  const view = sandbox.MiNetworkSettings.setup(props);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await sandbox.mount();
  await tick();
  assert.equal(probes.length, 1);
  assert.equal(view.delayText.value, '测试中…');
  await view.refreshDelay();
  onState({ ...initial, systemProxy: true });
  await tick();
  assert.equal(probes.length, 1);
  const old = probes.shift();
  onState({ ...initial, routeVersion: 1 });
  await tick();
  probes.shift()({ node: 'HK 02', delay: 48 });
  old({ node: 'HK 01', delay: 300 });
  await tick();
  assert.equal(view.nodeName.value, 'HK 02');
  assert.equal(view.delayText.value, '48 ms');
  const refresh = view.refreshDelay();
  probes.shift()({ node: 'DIRECT', delay: 19 });
  await refresh;
  assert.equal(view.nodeName.value, '直连');
  assert.equal(view.delayText.value, '19 ms');
  onState({ ...initial, mode: 'direct', routeVersion: 2 });
  await tick();
  probes.shift()({ node: '', delay: null, error: '超时' });
  await tick();
  assert.equal(view.nodeName.value, '直连');
  assert.equal(view.delayText.value, '超时');
  onState({ ...initial, status: 'stopped' });
  await tick();
  assert.equal(view.delayText.value, '—');
  props.visible = false;
  onState(initial);
  await tick();
  assert.equal(probes.length, 0);
  sandbox.unmount();
});

test('订阅自动更新开关与间隔防重入，失败时回退控件状态', async () => {
  const baseProfile = {
    id: 'u1',
    name: '订阅 A',
    sourceType: 'url',
    active: true,
    canRollback: false,
    autoUpdate: { enabled: false, intervalMinutes: 1440, lastStatus: '', lastMessage: '' },
  };
  const initial = { status: 'stopped', activeProfileId: 'u1', profiles: [baseProfile] };
  let release;
  const calls = [];
  const sandbox = loadView({
    getNetworkState: async () => initial,
    networkSetProfileAutoUpdate: (profileId, patch) => {
      calls.push([profileId, patch]);
      return new Promise((resolve) => {
        release = () => resolve({
          ...initial,
          profiles: [{
            ...baseProfile,
            autoUpdate: { ...baseProfile.autoUpdate, ...patch, enabled: true, nextUpdateAt: Date.now() + 86400000 },
          }],
        });
      });
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  const profile = view.state.value.profiles[0];
  const input = { checked: true };
  const first = view.toggleAutoUpdate(profile, { target: input });
  assert.equal(view.profileBusyId.value, 'u1');
  const duplicateInput = { checked: true };
  await view.toggleAutoUpdate(profile, { target: duplicateInput });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'u1');
  assert.equal(calls[0][1].enabled, true);
  assert.equal(calls[0][1].intervalMinutes, 1440);
  assert.equal(duplicateInput.checked, false);
  release();
  await first;
  assert.equal(view.profileBusyId.value, '');
  assert.equal(view.state.value.profiles[0].autoUpdate.enabled, true);
  assert.ok(view.state.value.profiles[0].autoUpdate.nextUpdateAt > Date.now());
  assert.match(view.toast.value, /已开启自动更新/);

  const intervalCalls = [];
  const previousApi = sandbox.mimoon.networkSetProfileAutoUpdate;
  sandbox.mimoon.networkSetProfileAutoUpdate = async (profileId, patch) => {
    intervalCalls.push([profileId, patch]);
    return {
      ...initial,
      profiles: [{
        ...baseProfile,
        autoUpdate: { ...baseProfile.autoUpdate, ...patch, enabled: true, nextUpdateAt: Date.now() + 1800000 },
      }],
    };
  };
  const select = { value: '180' };
  await view.changeAutoUpdateInterval(view.state.value.profiles[0], { target: select });
  assert.equal(intervalCalls.length, 1);
  assert.equal(intervalCalls[0][0], 'u1');
  assert.equal(intervalCalls[0][1].enabled, true);
  assert.equal(intervalCalls[0][1].intervalMinutes, 180);
  assert.equal(view.state.value.profiles[0].autoUpdate.intervalMinutes, 180);
  assert.match(view.toast.value, /每3小时/);

  sandbox.mimoon.networkSetProfileAutoUpdate = async () => {
    throw new Error('自动更新设置保存失败');
  };
  const rollbackInput = { checked: false };
  await view.toggleAutoUpdate(view.state.value.profiles[0], { target: rollbackInput });
  assert.equal(rollbackInput.checked, true);
  assert.match(view.errorText.value, /自动更新设置保存失败/);
  assert.equal(view.profileBusyId.value, '');
  sandbox.mimoon.networkSetProfileAutoUpdate = previousApi;
  sandbox.unmount();
});

test('回滚只对可回滚订阅发起，成功刷新快照，防重入并展示失败原因', async () => {
  const rollbackProfile = {
    id: 'u1', name: '订阅 A', sourceType: 'url', canRollback: true,
    autoUpdate: { enabled: false, intervalMinutes: 1440 },
  };
  const failedProfile = {
    id: 'u2', name: '订阅 B', sourceType: 'url', canRollback: true,
    autoUpdate: { enabled: false, intervalMinutes: 1440 },
  };
  const initial = { status: 'stopped', profiles: [rollbackProfile, failedProfile] };
  const calls = [];
  let release;
  const sandbox = loadView({
    getNetworkState: async () => initial,
    networkRollbackProfile: (profileId) => {
      calls.push(profileId);
      if (profileId === 'u2') return Promise.reject(new Error('上一份配置已损坏，无法回滚'));
      return new Promise((resolve) => {
        release = () => resolve({
          ...initial,
          profiles: [{ ...rollbackProfile, canRollback: false }, failedProfile],
          lastRefresh: {
            profileId: 'u1', at: Date.now(), result: 'rollback',
            message: '已回滚到上一份配置，并热重载生效',
          },
        });
      });
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  const target = view.state.value.profiles[0];
  const first = view.rollbackProfile(target);
  await view.rollbackProfile(target);
  assert.deepEqual(calls, ['u1']);
  release();
  await first;
  assert.equal(view.state.value.profiles[0].canRollback, false);
  assert.equal(view.lastRefreshView.value.label, '最近回滚');
  assert.match(view.lastRefreshView.value.message, /并热重载生效/);
  assert.match(view.toast.value, /已回滚到上一份配置/);
  assert.equal(view.profileBusyId.value, '');

  await view.rollbackProfile({ ...target, canRollback: false });
  assert.deepEqual(calls, ['u1']);
  await view.rollbackProfile(view.state.value.profiles[1]);
  assert.deepEqual(calls, ['u1', 'u2']);
  assert.match(view.errorText.value, /上一份配置已损坏，无法回滚/);
  assert.equal(view.profileBusyId.value, '');
  sandbox.unmount();
});

test('订阅刷新按结果反馈，自动更新摘要与自定义间隔文案正确', async () => {
  const profile = {
    id: 'u1', name: '订阅 A', sourceType: 'url', active: true,
    autoUpdate: {
      enabled: true, intervalMinutes: 45, lastCheckedAt: Date.now() - 60000,
      lastStatus: 'updated', lastMethod: 'hot', lastMessage: '已通过热重载生效',
      nextUpdateAt: Date.now() + 45 * 60000,
    },
  };
  const initial = { status: 'stopped', activeProfileId: 'u1', profiles: [profile] };
  let resultToReturn = {
    ...initial,
    lastRefresh: {
      profileId: 'u1', at: Date.now(), result: 'hot',
      message: '订阅已更新，已通过内核热重载生效',
    },
  };
  const sandbox = loadView({
    getNetworkState: async () => initial,
    networkRefreshProfile: async () => resultToReturn,
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  await view.refreshProfile(view.state.value.profiles[0]);
  assert.match(view.toast.value, /已通过内核热重载生效/);
  assert.equal(view.lastRefreshView.value.label, '最近刷新');
  assert.equal(view.lastRefreshView.value.name, '订阅 A');
  assert.equal(view.state.value.profiles[0].autoUpdate.intervalMinutes, 45);
  const options = view.autoUpdateOptions(view.state.value.profiles[0].autoUpdate);
  assert.equal(options.length, 7);
  assert.ok(options.some((item) => item.minutes === 45 && item.label === '每45分钟'));
  assert.equal(view.autoUpdateStatusText({ lastStatus: 'updated', lastMethod: 'restart' }), '已更新（重启内核）');
  assert.equal(view.autoUpdateStatusText({ lastStatus: 'unchanged' }), '无变化');
  assert.equal(view.autoUpdateStatusText({ lastStatus: 'error' }), '失败');
  assert.equal(view.autoUpdateSummaryVisible({ enabled: false }), false);
  assert.equal(view.autoUpdateSummaryVisible({ enabled: false, lastCheckedAt: 1 }), true);
  assert.equal(view.formatNextUpdate(0), '尚未排期');
  assert.match(view.formatNextUpdate(Date.now() + 2 * 3600000 + 5 * 60000), /约 2 小时/);
  resultToReturn = {
    ...initial,
    lastRefresh: {
      profileId: 'u1', at: Date.now(), result: 'unchanged', message: '订阅内容无变化，已保留当前运行状态',
    },
  };
  await view.refreshProfile(view.state.value.profiles[0]);
  assert.match(view.toast.value, /订阅内容无变化/);
  resultToReturn = {
    ...initial,
    lastRefresh: {
      profileId: 'u1', at: Date.now(), result: 'restart', message: '订阅已更新，热重载未生效，已重启内核生效',
      hotError: '热重载超时',
    },
  };
  await view.refreshProfile(view.state.value.profiles[0]);
  assert.match(view.lastRefreshView.value.tip, /热重载超时/);
  const template = sandbox.MiNetworkView.template;
  assert.match(template, /p\.canRollback/);
  assert.match(template, /rollbackProfile\(p\)/);
  assert.match(template, /toggleAutoUpdate\(p, \$event\)/);
  assert.match(template, /changeAutoUpdateInterval\(p, \$event\)/);
  assert.match(template, /lastRefreshView/);
  sandbox.unmount();
});

test('节点排序、筛选、收藏与仅测搜索结果复用同一份节点选择', async () => {
  const initial = {
    status: 'running',
    mode: 'rule',
    activeProfileId: 'p1',
    busy: false,
    nodeQuick: { group: 'PROXY', current: 'N1', total: 4, hidden: 0, nodes: [] },
    nodePreferences: { favorites: ['N2'], recent: ['N3'] },
  };
  const tested = [];
  const favoriteCalls = [];
  const sandbox = loadView({
    getNetworkState: async () => initial,
    networkGetProxies: async () => ({
      groups: [
        { name: 'PROXY', type: 'Selector', selectable: true, now: 'N1', all: ['N3', 'N1', 'N2', 'DIRECT'] },
        { name: 'OTHER', type: 'Selector', selectable: true, now: 'N1', all: ['N1', 'N3'] },
        { name: 'AUTO', type: 'URLTest', selectable: false, now: 'N1', all: ['N1', 'N2', 'N3'] },
      ],
      nodes: {
        N1: { delay: 120, testedAt: 10 },
        N2: { delay: 80, testedAt: 10 },
        N3: { delay: null, error: '超时', testedAt: 10 },
      },
    }),
    networkSetNodeFavorite: async (name, favorite) => {
      favoriteCalls.push([name, favorite]);
      const favorites = favorite
        ? [name, ...initial.nodePreferences.favorites.filter((item) => item !== name)]
        : initial.nodePreferences.favorites.filter((item) => item !== name);
      return { ...initial, nodePreferences: { favorites, recent: [...initial.nodePreferences.recent] } };
    },
    networkTestProxy: async (name) => {
      tested.push(name);
      return { delay: 44, testedAt: 20 };
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  await view.loadProxies();
  const proxy = view.groups.value.find((group) => group.name === 'PROXY');

  assert.equal(view.effectiveRoute.value, 'PROXY → N1');
  assert.equal(view.isFavorite('N2'), true);
  assert.equal(view.isRecent('N3'), true);
  assert.equal(view.groupMembers(proxy).join(','), 'N3,N1,N2,DIRECT');
  assert.equal(view.delayText('N3'), '超时');

  view.proxySort.value = 'delay';
  assert.equal(view.groupMembers(proxy).join(','), 'N2,N1,N3,DIRECT');
  view.proxySort.value = 'name';
  assert.equal(view.groupMembers(proxy).join(','), 'DIRECT,N1,N2,N3');
  view.proxySort.value = 'original';
  view.hideUnavailable.value = true;
  assert.equal(view.groupMembers(proxy).join(','), 'N1,N2,DIRECT');
  assert.equal(view.groupMemberCount(proxy), 3);

  view.favoritesOnly.value = true;
  assert.equal(view.groupMembers(proxy).join(','), 'N2');
  assert.equal(view.filteredGroups.value.map((group) => group.name).join(','), 'PROXY,AUTO');
  view.favoritesOnly.value = false;
  view.hideUnavailable.value = false;

  view.proxyQuery.value = 'N2';
  assert.equal(view.searchTestNames.value.join(','), 'N2');
  assert.equal(view.emptyProxyText.value, '没有匹配的代理组或节点');
  const searched = await view.testSearchResults();
  assert.equal(searched.total, 1);
  assert.equal(tested.join(','), 'N2');
  assert.equal(view.delayText('N2'), '44 ms');
  assert.equal(view.delayTask.value, null);
  view.proxyQuery.value = '不存在的节点';
  assert.equal(view.filteredGroups.value.length, 0);
  assert.equal(view.emptyProxyText.value, '没有匹配的代理组或节点');
  view.proxyQuery.value = '';

  await view.toggleFavorite('N3');
  assert.equal(favoriteCalls.map((call) => call.join(':')).join(','), 'N3:true');
  assert.equal(view.isFavorite('N3'), true);
  assert.equal(view.favoritePending.has('N3'), false);
  sandbox.unmount();
});

test('一键选择低延迟节点只在用户触发后测速并选中最低可用节点', async () => {
  const initial = {
    status: 'running',
    mode: 'rule',
    activeProfileId: 'p1',
    busy: false,
    nodeQuick: { group: 'PROXY', current: 'N1', total: 3, hidden: 0, nodes: [] },
  };
  const calls = { test: [], select: [] };
  let selected = 'N1';
  const groups = () => [
    { name: 'PROXY', type: 'Selector', selectable: true, now: selected, all: ['N3', 'N1', 'N2', 'DIRECT'] },
    { name: 'AUTO', type: 'URLTest', selectable: false, now: 'N1', all: ['N1', 'N2', 'N3'] },
  ];
  const sandbox = loadView({
    getNetworkState: async () => initial,
    networkGetProxies: async () => ({ groups: groups(), nodes: {} }),
    networkTestProxy: async (name) => {
      calls.test.push(name);
      await new Promise((resolve) => setImmediate(resolve));
      return { delay: name === 'N1' ? 45 : name === 'N2' ? 60 : 90, testedAt: 30 };
    },
    networkSelectProxy: async (group, name) => {
      calls.select.push([group, name]);
      selected = name;
      return { ...initial, nodeQuick: { ...initial.nodeQuick, current: name } };
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  await view.loadProxies();
  let proxy = view.groups.value.find((group) => group.name === 'PROXY');
  const auto = view.groups.value.find((group) => group.name === 'AUTO');

  await view.selectFastest(auto);
  assert.equal(calls.test.length, 0);
  assert.equal(view.pickingGroups.size, 0);
  await view.selectFastest(proxy);
  assert.equal(calls.test.slice().sort().join(','), 'DIRECT,N1,N2,N3');
  assert.equal(calls.select.map((call) => call.join(':')).join(','), 'PROXY:N1');
  assert.equal(view.pickingGroups.size, 0);
  assert.match(view.toast.value, /低延迟节点「N1」· 45 ms/);
  proxy = view.groups.value.find((group) => group.name === 'PROXY');
  assert.equal(proxy.now, 'N1');
  assert.equal(view.effectiveRoute.value, 'PROXY → N1');
  sandbox.unmount();
});

test('推荐机场入口只打开固定推荐链接，失败时给出提示', async () => {
  const calls = [];
  let opened = true;
  const sandbox = loadView({
    getNetworkState: async () => ({ status: 'stopped' }),
    openExternal: async (url) => {
      calls.push(url);
      if (opened === 'throw') throw new Error('boom');
      return opened;
    },
  });
  const view = sandbox.MiNetworkView.setup();
  await sandbox.mount();
  assert.match(sandbox.MiNetworkView.template, /推荐机场/);
  assert.match(sandbox.MiNetworkView.template, /recommendedAirport\.name/);
  assert.equal(view.recommendedAirport.name, '悄咪咪');
  assert.equal(view.recommendedAirport.host, 'qiaomimi.de');
  assert.equal(view.recommendedAirport.url, 'https://qiaomimi.de/#/register?code=7zkShSN6');

  await view.openRecommendedAirport();
  assert.deepEqual(calls, ['https://qiaomimi.de/#/register?code=7zkShSN6']);
  assert.equal(view.recommendedOpening.value, false);
  assert.equal(view.toast.value, '');

  opened = false;
  await view.openRecommendedAirport();
  assert.match(view.toast.value, /无法打开浏览器/);
  view.toast.value = '';

  opened = 'throw';
  await view.openRecommendedAirport();
  assert.match(view.toast.value, /无法打开浏览器/);
  assert.equal(view.recommendedOpening.value, false);
  sandbox.unmount();
});

test('订阅页侧栏把推荐机场展示为独立的卡片', () => {
  const template = loadView().MiNetworkView.template;
  const css = fs.readFileSync(path.join(ROOT, 'src/features/network/network.css'), 'utf8');
  assert.match(template, /<aside class="nw-side">/);

  // 从某个 div 的起点向后数 div 嵌套层数，截出完整的顶层卡片，确保推荐内容不在添加订阅卡片内部。
  function readBlock(marker) {
    const begin = template.indexOf(marker);
    assert.ok(begin >= 0, '缺少模板标记：' + marker);
    const tagRe = /<div\b[^>]*>|<\/div>/g;
    tagRe.lastIndex = begin;
    let level = 0;
    let match;
    while ((match = tagRe.exec(template))) {
      level += match[0].startsWith('</div>') ? -1 : 1;
      if (level === 0) return template.slice(begin, tagRe.lastIndex);
    }
    assert.fail('未找到闭合的卡片：' + marker);
  }

  const addBlock = readBlock('<div class="nw-card nw-add-card">');
  const recommendBlock = readBlock('<div class="nw-card nw-recommend-card"');
  assert.doesNotMatch(addBlock, /推荐机场|recommendedAirport|openRecommendedAirport/);
  assert.match(recommendBlock, /<h2>推荐机场<\/h2>/);
  assert.match(recommendBlock, /recommendedAirport\.name/);
  assert.match(recommendBlock, /recommendedAirport\.host/);
  assert.match(recommendBlock, /openRecommendedAirport/);
  assert.match(recommendBlock, /由第三方运营，与 miMoon 无关/);
  assert.ok(template.indexOf(addBlock) < template.indexOf(recommendBlock));
  assert.equal((template.match(/aria-label="推荐机场"/g) || []).length, 1);

  assert.match(css, /\.nw-side\s*\{[^}]*position:\s*sticky;[^}]*top:\s*74px;[^}]*display:\s*grid;/s);
  assert.doesNotMatch(css, /\.nw-add-card\s*\{[^}]*position:\s*sticky;/s);
  assert.match(css, /\.nw-recommend-card\s*\{[^}]*border-color:\s*var\(--nw-accent-line\);/s);
});

test('网络代理窗口下拉框复用设置页歌词的可定制样式与主题弹层', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/features/network/network.css'), 'utf8');
  const template = loadView().MiNetworkView.template;
  assert.equal((template.match(/<select\b/g) || []).length, 2);
  assert.doesNotMatch(template, /class="nw-select"/);
  assert.match(css, /--nw-select-bg:\s*#f9fafc;/);
  assert.match(css, /--nw-select-bg:\s*#242a39;/);
  assert.match(css, /\.nw select,\s*\.nw select::picker\(select\)\s*\{\s*appearance:\s*base-select;\s*\}/);
  assert.match(css, /\.nw select:open\s*\{\s*border-color:\s*var\(--nw-accent\);\s*\}/);
  assert.match(css, /\.nw select::picker-icon\s*\{[^}]*transition:\s*rotate 150ms ease;/);
  assert.match(css, /\.nw select:open::picker-icon\s*\{\s*rotate:\s*180deg;\s*\}/);
  assert.match(css, /\.nw select::picker\(select\)\s*\{[^}]*padding:\s*5px;[^}]*border-radius:\s*12px;[^}]*background:\s*var\(--nw-select-bg\);/);
  assert.match(css, /\.nw select option:checked\s*\{[^}]*background:\s*var\(--nw-accent-soft\);[^}]*color:\s*var\(--nw-accent\);/);
  assert.match(css, /\.nw select option::checkmark\s*\{\s*color:\s*var\(--nw-accent\);\s*\}/);
  assert.doesNotMatch(css, /\.nw-auto-interval select\s*\{/);
  assert.doesNotMatch(css, /\.nw-select\s*\{/);
});

test('网络页签采用工作台优先级的玻璃分段与回弹滑块动画', () => {
  const template = loadView().MiNetworkView.template;
  const css = fs.readFileSync(path.join(ROOT, 'src/features/network/network.css'), 'utf8');
  const workbenchCss = fs.readFileSync(path.join(ROOT, 'src/features/workbench/workbench.css'), 'utf8');
  const navStart = template.indexOf('<nav class="nw-tabs"');
  const navEnd = template.indexOf('</nav>', navStart);
  assert.ok(navStart >= 0 && navEnd > navStart, '缺少网络页签导航');
  const nav = template.slice(navStart, navEnd);

  assert.match(nav, /:data-tab="tab"/);
  assert.match(nav, /aria-label="网络代理页面"/);
  assert.match(nav, /v-for="item in tabs"/);
  assert.match(nav, /:class="\{ active: tab === item\.id \}"/);
  assert.match(nav, /:aria-current="tab === item\.id \? 'page' : null"/);
  assert.match(nav, /item\.id === 'profiles' && state\.profiles\.length/);
  assert.match(nav, /<span class="nw-tabs-glider" aria-hidden="true"><\/span>/);
  assert.ok(nav.indexOf('v-for="item in tabs"') < nav.indexOf('class="nw-tabs-glider"'));
  assert.equal((template.match(/class="nw-tabs-glider"/g) || []).length, 1);

  function readRule(source, selector) {
    const start = source.indexOf(selector);
    assert.ok(start >= 0, '缺少样式规则：' + selector);
    const brace = source.indexOf('{', start);
    assert.ok(brace >= 0, '样式规则缺少声明块：' + selector);
    return source.slice(brace + 1, source.indexOf('}', brace));
  }

  const tabsRule = readRule(css, '.nw-tabs');
  assert.match(tabsRule, /position:\s*relative;/);
  assert.match(tabsRule, /display:\s*flex;/);
  assert.match(tabsRule, /overflow:\s*hidden;/);
  assert.match(tabsRule, /border-radius:\s*13px;/);
  assert.match(tabsRule, /background:\s*var\(--nw-tabs-bg\);/);
  assert.match(tabsRule, /box-shadow:\s*var\(--nw-tabs-shadow\);/);
  assert.match(tabsRule, /backdrop-filter:\s*blur\(12px\) saturate\(125%\);/);

  const buttonRule = readRule(css, '.nw-tabs button');
  assert.match(buttonRule, /flex:\s*1 1 0;/);
  assert.match(buttonRule, /transition:\s*color 300ms ease;/);
  const activeButtonRule = readRule(css, '.nw-tabs button.active');
  assert.match(activeButtonRule, /color:\s*var\(--nw-tabs-active-ink\);/);
  assert.match(activeButtonRule, /background:\s*transparent;/);
  assert.match(css, /--nw-tabs-bg:\s*rgba\(255, 255, 255, 0\.28\);/);
  assert.match(css, /--nw-tabs-bg:\s*rgba\(255, 255, 255, 0\.055\);/);

  const gliderRule = readRule(css, '.nw-tabs-glider');
  const bounce = 'cubic-bezier(0.37, 1.95, 0.66, 0.56)';
  assert.match(gliderRule, /width:\s*calc\(\(100% - 6px\) \/ 4\);/);
  assert.match(gliderRule, /transition:/);
  assert.ok(gliderRule.includes('transform 500ms ' + bounce));
  assert.match(gliderRule, /background 400ms ease-in-out/);
  assert.match(gliderRule, /box-shadow 400ms ease-in-out/);
  // 与工作台优先级选择器保持同一条回弹曲线，后续改其中一侧时测试会提醒同步。
  assert.ok(readRule(workbenchCss, '.mi-priority-glider').includes(bounce));

  for (const [id, shift] of [
    ['overview', null],
    ['profiles', 'translateX(100%)'],
    ['proxies', 'translateX(200%)'],
    ['connections', 'translateX(300%)'],
  ]) {
    const rule = readRule(css, `.nw-tabs[data-tab="${id}"] .nw-tabs-glider`);
    assert.match(rule, /background:\s*linear-gradient\(/);
    assert.match(rule, /box-shadow:/);
    if (shift) assert.ok(rule.includes('transform: ' + shift + ';'));
    else assert.doesNotMatch(rule, /transform:\s*translateX/);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*transition-duration:\s*0\.01ms !important;/);
});

test('订阅卡片提供流量与到期提醒开关和阈值输入', () => {
  const template = loadView().MiNetworkView.template;
  const css = fs.readFileSync(path.join(ROOT, 'src/features/network/network.css'), 'utf8');
  const start = template.indexOf('<div class="nw-reminder"');
  const end = template.indexOf('</div>', template.indexOf('nw-reminder-fields', start));
  assert.ok(start >= 0 && end > start, '缺少流量提醒区块');
  const reminder = template.slice(start, end);
  assert.match(reminder, /:class="\{ 'is-off': !state\.usageReminder\.enabled \}"/);
  assert.match(reminder, /@change="toggleUsageReminder"/);
  assert.match(reminder, /:checked="state\.usageReminder\.enabled"/);
  assert.match(reminder, /:disabled="reminderSaving"/);
  assert.match(reminder, /@change="changeReminderThreshold"/);
  assert.match(reminder, /@change="changeReminderExpireDays"/);
  assert.match(reminder, /不后台轮询/);
  assert.match(css, /\.nw-reminder-fields input\s*\{[^}]*width:\s*46px;/);
  assert.match(css, /\.nw-reminder-fields input:disabled\s*\{[^}]*opacity:\s*0\.5;/);
});
