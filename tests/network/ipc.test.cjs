const test = require('node:test');
const assert = require('node:assert/strict');
const { registerNetworkIpc } = require('../../electron/main/ipc/network.cjs');
const { registerTrayMenuIpc, trayNetworkState } = require('../../electron/main/ipc/tray-menu.cjs');
const { createIpcMain, eventFrom } = require('../ipc/helpers.cjs');

test('设置可测当前线路，单节点测速、出口 IP、恢复自动和流量查询只对网络窗口与简约卡开放', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const ball = {}, panel = {}, network = {}, islandCard = {};
  let opened = 0;
  const service = {
    queryIp: () => 'ip',
    queryUsage: (id) => 'usage:' + id,
    refreshProfile: (id) => 'refresh:' + id,
    rollbackProfile: (id) => 'rollback:' + id,
    setProfileAutoUpdate: (id, patch) =>
      'auto:' + id + ':' + JSON.stringify({ enabled: patch.enabled, intervalMinutes: patch.intervalMinutes }),
    setUsageReminder: (patch) => 'reminder:' + JSON.stringify(patch),
    testProxy: (name) => 'delay:' + name,
    testCurrentProxy: () => 'current',
    unfixProxy: (group) => 'auto:' + group,
    snapshot: () => 'snapshot',
    start: (useFreePort) => useFreePort ? 'temporary' : 'start',
    stop: () => 'stop',
    setMode: (mode) => 'mode:' + mode,
    setSystemProxy: (enabled) => 'system:' + enabled,
    setTun: (enabled) => 'tun:' + enabled,
  };
  registerNetworkIpc(ipcMain, {
    senderIs: (event, target) => event.sender === target,
    getNetworkWindow: () => network,
    getPanelWindow: () => panel,
    getBallWindow: () => ball,
    getIslandWidgetWindow: () => islandCard,
    openNetworkWindow: () => { opened++; },
    getNetworkService: () => service,
  });
  for (const sender of [ball, panel, {}]) listeners.get('network:open')(eventFrom(sender));
  assert.equal(opened, 2);
  const probe = handles.get('network:test-current-proxy');
  assert.equal(probe(eventFrom(panel)), 'current');
  for (const sender of [ball, network, {}]) assert.equal(probe(eventFrom(sender)), null);
  for (const [channel, arg, result] of [
    ['network:get-state', undefined, 'snapshot'],
    ['network:start', undefined, 'start'],
    ['network:start', true, 'temporary'],
    ['network:start', 'true', 'start'],
    ['network:stop', undefined, 'stop'],
    ['network:set-mode', 'global', 'mode:global'],
    ['network:set-system-proxy', true, 'system:true'],
    ['network:set-tun', false, 'tun:false'],
  ]) {
    const handler = handles.get(channel);
    assert.equal(handler(eventFrom(panel), arg), result);
    assert.equal(handler(eventFrom(network), arg), result);
    assert.equal(handler(eventFrom(ball), arg), null);
    assert.equal(
      handler(eventFrom(islandCard), arg),
      ['network:start', 'network:stop', 'network:set-system-proxy', 'network:set-tun'].includes(channel)
        ? result
        : null
    );
    assert.equal(handler(eventFrom({}), arg), null);
  }
  for (const [channel, arg, result] of [
    ['network:query-ip', undefined, 'ip'],
    ['network:test-proxy', 'HK 01', 'delay:HK 01'],
    ['network:unfix-proxy', 'AUTO', 'auto:AUTO'],
    ['network:query-usage', 'p1', 'usage:p1'],
    ['network:refresh-profile', 'p1', 'refresh:p1'],
    ['network:rollback-profile', 'p1', 'rollback:p1'],
  ]) {
    const handler = handles.get(channel);
    assert.equal(handler(eventFrom(panel), arg), null);
    assert.equal(handler(eventFrom(ball), arg), null);
    assert.equal(handler(eventFrom(network), arg), result);
    assert.equal(handler(eventFrom(islandCard), arg), channel === 'network:query-ip' ? result : null);
  }
  for (const channel of ['network:download-core', 'network:remove-profile', 'network:close-all-connections']) {
    assert.equal(handles.get(channel)(eventFrom(panel)), null);
  }
  const setAuto = handles.get('network:set-profile-auto-update');
  assert.equal(
    setAuto(eventFrom(network), {
      profileId: 'p1',
      enabled: true,
      intervalMinutes: '60',
      unknown: 'ignored',
    }),
    'auto:p1:{"enabled":true,"intervalMinutes":60}'
  );
  assert.equal(
    setAuto(eventFrom(network), { profileId: 'p2', enabled: 'true' }),
    'auto:p2:{"enabled":false}'
  );
  assert.equal(setAuto(eventFrom(network), null), 'auto::{}');
  for (const sender of [ball, panel, {}]) {
    assert.equal(setAuto(eventFrom(sender), { profileId: 'p1', enabled: true }), null);
  }
  const setReminder = handles.get('network:set-usage-reminder');
  assert.equal(
    setReminder(eventFrom(network), {
      enabled: false,
      thresholdPercent: '15',
      expireDays: 7,
      unknown: 'ignored',
      notified: { p1: { low: 10 } },
    }),
    'reminder:{"enabled":false,"thresholdPercent":15,"expireDays":7}'
  );
  assert.equal(setReminder(eventFrom(network), null), 'reminder:{}');
  for (const sender of [ball, panel, {}]) {
    assert.equal(setReminder(eventFrom(sender), { enabled: true }), null);
  }
});

test('托盘只显示必要状态，网络控制只接受可见托盘窗口的有效选择', async () => {
  const { ipcMain, handles } = createIpcMain();
  let visible = true;
  const tray = { isVisible: () => visible };
  const calls = [];
  let proxyReads = 0;
  const state = {
    status: 'stopped', busy: false, mode: 'rule', systemProxy: false, activeProfileId: 'p1',
    core: { installed: true, error: 'secret' },
    tun: { enabled: false, pending: false, admin: false },
    profiles: [{ id: 'p1', name: '订阅一', sourceHost: 'secret', usage: { remaining: 42 } }, { id: 'p2', name: '订阅二' }],
    lastError: '内核错误 secret',
    nodeQuick: {
      group: 'PROXY',
      current: '香港 01',
      total: 2,
      hidden: 0,
      nodes: [
        { name: '香港 01', current: true, delay: 36, favorite: true, recent: true },
        { name: '日本 02', current: false, delay: 52, favorite: false, recent: false },
      ],
    },
  };
  const service = {
    start() { calls.push('start'); state.status = 'running'; return state; },
    stop() { calls.push('stop'); state.status = 'stopped'; },
    setSystemProxy(value) { calls.push(['system', value]); state.systemProxy = value; },
    setTun(value) {
      calls.push(['tun', value]);
      if (!state.tun.admin) throw new Error('未获得管理员授权，secret');
      state.tun.enabled = value;
    },
    setMode(value) { calls.push(['mode', value]); state.mode = value; },
    setActiveProfile(id) { calls.push(['profile', id]); state.activeProfileId = id; },
    snapshot: () => state,
    getProxies() {
      proxyReads += 1;
      return Promise.resolve();
    },
    selectProxy(group, name) {
      calls.push(['node', group, name]);
      state.nodeQuick.current = name;
      for (const node of state.nodeQuick.nodes) node.current = node.name === name;
    },
  };
  registerTrayMenuIpc(ipcMain, {
    trayMenuForSender: (sender) => sender === tray ? tray : null,
    trayMenuState: () => ({ network: trayNetworkState(state) }),
    getNetworkService: () => service,
    hideTrayMenu: () => { visible = false; calls.push('hide'); },
    openNetworkWindow: () => ({ webContents: { send: (event) => calls.push(event) } }),
  });
  const invoke = (network, value, sender = tray, extra = {}) =>
    handles.get('tray-menu:action')(eventFrom(sender), { network, value, ...extra });
  const { network } = await handles.get('tray-menu:get')(eventFrom(tray));
  assert.doesNotMatch(JSON.stringify(network), /secret|usage/);
  assert.deepEqual(network.profiles[0], { id: 'p1', name: '订阅一' });
  assert.equal(network.nodeQuick.group, 'PROXY');
  assert.deepEqual(network.nodeQuick.nodes.map((node) => node.name), ['香港 01', '日本 02']);
  assert.equal(trayNetworkState({ ...state, runningPort: 18000 }).runningPort, 18000);
  assert.match(trayNetworkState({ ...state, portConflict: true }).error, /端口冲突/);
  assert.equal(await invoke('start', null, {}), false);
  assert.equal(await invoke('system-proxy', true), false);
  assert.equal(await invoke('mode', 'invalid'), false);
  assert.equal(await invoke('profile', 'missing'), false);
  assert.equal(await invoke('tun', 'true'), false);
  assert.equal(await invoke('download-core'), false);
  assert.equal(await invoke('node', '日本 02', tray, { group: 'PROXY' }), false);
  state.busy = true;
  assert.equal(await invoke('start'), false);
  state.busy = false;
  assert.deepEqual(calls, []);
  assert.equal(await invoke('start'), true);
  await handles.get('tray-menu:get')(eventFrom(tray));
  assert.equal(proxyReads, 1);
  assert.equal(await invoke('system-proxy', true), true);
  assert.equal(await invoke('tun', true), false);
  assert.equal(state.tun.enabled, false);
  state.tun.admin = true;
  assert.equal(await invoke('tun', true), true);
  assert.equal(state.systemProxy, true);
  assert.equal(await invoke('tun', true), false);
  state.tun.pending = true;
  assert.equal(await invoke('tun', true), true);
  assert.equal(await invoke('mode', 'global'), true);
  assert.equal(await invoke('profile', 'p2'), true);
  assert.equal(await invoke('profile', 'p2'), false);
  assert.equal(await invoke('node', '日本 02', tray, { group: 'OTHER' }), false);
  assert.equal(await invoke('node', '不存在的节点', tray, { group: 'PROXY' }), false);
  assert.equal(await invoke('node', '日本 02', {}, { group: 'PROXY' }), false);
  assert.equal(await invoke('node', '日本 02', tray, { group: 'PROXY' }), true);
  assert.equal(state.nodeQuick.current, '日本 02');
  assert.equal(await invoke('stop'), true);
  assert.ok(visible);
  assert.equal(await invoke('dashboard'), true);
  assert.equal(await invoke('start'), false);
  assert.deepEqual(calls, ['start', ['system', true], ['tun', true], ['tun', true], ['tun', true],
    ['mode', 'global'], ['profile', 'p2'], ['node', 'PROXY', '日本 02'], 'stop', 'hide', 'network:overview']);
});

test('托盘多组快切按组选节点、按组刷新延迟，更多节点打开代理页', async () => {
  const { ipcMain, handles } = createIpcMain();
  let visible = true;
  const tray = { isVisible: () => visible };
  const calls = [];
  const group = (name, currentNode, nodes) => ({
    group: name,
    current: currentNode,
    total: nodes.length,
    hidden: 0,
    nodes: nodes.map((node) => ({
      name: node,
      current: node === currentNode,
      delay: node === currentNode ? 36 : 52,
      favorite: false,
      recent: false,
    })),
  });
  const quick = {
    ...group('PROXY', 'A1', ['A1', 'A2']),
    groups: [group('PROXY', 'A1', ['A1', 'A2']), group('GAME', 'B1', ['B1', 'B2'])],
  };
  const state = {
    status: 'running',
    busy: false,
    mode: 'rule',
    systemProxy: false,
    activeProfileId: 'p1',
    core: { installed: true },
    tun: { enabled: false, pending: false, admin: false },
    profiles: [{ id: 'p1', name: '订阅一' }],
    nodeQuick: quick,
  };
  const service = {
    snapshot: () => state,
    getProxies: () => Promise.resolve(),
    selectProxy(groupName, nodeName) {
      calls.push(['node', groupName, nodeName]);
      quick.current = nodeName;
    },
    refreshNodeDelays(groupName) {
      calls.push(['refresh', groupName]);
      return Promise.resolve(state);
    },
  };
  registerTrayMenuIpc(ipcMain, {
    trayMenuForSender: (sender) => (sender === tray ? tray : null),
    trayMenuState: () => ({ network: trayNetworkState(state) }),
    getNetworkService: () => service,
    hideTrayMenu: () => {
      visible = false;
      calls.push(['hide']);
    },
    openNetworkWindow: () => ({
      webContents: { send: (...args) => calls.push(['send', ...args]) },
    }),
  });
  const invoke = (network, value, extra = {}) =>
    handles.get('tray-menu:action')(eventFrom(tray), { network, value, ...extra });
  const { network } = await handles.get('tray-menu:get')(eventFrom(tray));
  assert.deepEqual(
    network.nodeQuick.groups.map((item) => item.group),
    ['PROXY', 'GAME']
  );

  assert.equal(await invoke('node', 'B2', { group: 'GAME' }), true);
  assert.equal(await invoke('node', 'A2', { group: 'OTHER' }), false);
  assert.equal(await invoke('node', 'A2', { group: 'GAME' }), false);
  assert.equal(await invoke('refresh-delays', 'GAME'), true);
  assert.equal(await invoke('refresh-delays', 'UNKNOWN'), false);
  assert.equal(await invoke('refresh-delays', 123), false);
  assert.equal(await invoke('refresh-delays'), true);
  assert.equal(await invoke('refresh-delays', 'PROXY'), true);

  assert.equal(await invoke('dashboard', undefined, { target: 'proxies' }), true);
  visible = true;
  assert.equal(await invoke('dashboard'), true);
  assert.deepEqual(calls, [
    ['node', 'GAME', 'B2'],
    ['refresh', 'GAME'],
    ['refresh', 'PROXY'],
    ['refresh', 'PROXY'],
    ['hide'],
    ['send', 'network:overview', 'proxies'],
    ['hide'],
    ['send', 'network:overview'],
  ]);
});

test('托盘动作读取服务最新快照，首次打开菜单后即可切换节点和刷新延迟', async () => {
  const { ipcMain, handles } = createIpcMain();
  const tray = { isVisible: () => true };
  const calls = [];
  const group = {
    group: 'PROXY',
    current: 'A1',
    total: 2,
    hidden: 0,
    nodes: [
      { name: 'A1', current: true, delay: 36, favorite: false, recent: false },
      { name: 'A2', current: false, delay: 52, favorite: false, recent: false },
    ],
  };
  const freshState = {
    status: 'running',
    busy: false,
    mode: 'rule',
    systemProxy: false,
    activeProfileId: 'p1',
    core: { installed: true },
    tun: { enabled: false, pending: false, admin: false },
    profiles: [{ id: 'p1', name: '订阅一' }],
    nodeQuick: { ...group, groups: [group] },
  };
  const staleState = { ...freshState, nodeQuick: null };
  const service = {
    snapshot: () => freshState,
    getProxies: () => Promise.resolve(),
    selectProxy(groupName, nodeName) {
      calls.push(['node', groupName, nodeName]);
    },
    refreshNodeDelays(groupName) {
      calls.push(['refresh', groupName]);
      return Promise.resolve(freshState);
    },
  };
  registerTrayMenuIpc(ipcMain, {
    trayMenuForSender: (sender) => (sender === tray ? tray : null),
    // 模拟 onChange 尚未触发时，主进程缓存里仍是旧的空 nodeQuick 快照。
    trayMenuState: () => ({ network: trayNetworkState(staleState) }),
    getNetworkService: () => service,
    hideTrayMenu() {},
    openNetworkWindow: () => ({ webContents: { send() {} } }),
  });
  const invoke = (network, value, extra = {}) =>
    handles.get('tray-menu:action')(eventFrom(tray), { network, value, ...extra });

  const opened = await handles.get('tray-menu:get')(eventFrom(tray));
  assert.equal(opened.network.nodeQuick.groups.length, 1);
  assert.equal(await invoke('node', 'A2', { group: 'PROXY' }), true);
  assert.equal(await invoke('refresh-delays', 'PROXY'), true);
  assert.deepEqual(calls, [
    ['node', 'PROXY', 'A2'],
    ['refresh', 'PROXY'],
  ]);
});
