// 网络代理编排服务：启动停止、模式/节点/系统代理、TUN 提权与回滚、异常退出后的清理。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const yaml = require('../../vendor/js-yaml.min.js');

const { createNetworkService } = require('../../electron/main/services/network/service.cjs');
const { createNetworkStore } = require('../../electron/main/services/network/store.cjs');
const {
  SYSTEM_PROXY_BYPASS,
  NETWORK_DELAY_URL,
  NETWORK_DELAY_TIMEOUT_MS,
  SPEED_TEST_URL,
  SPEED_TEST_TIMEOUT_MS,
} = require('../../electron/main/services/network/constants.cjs');

const PROFILE_YAML = [
  'proxies:',
  '  - name: HK 01',
  '    type: ss',
  '    server: example.com',
  '    port: 443',
  '    cipher: aes-128-gcm',
  '    password: secret',
  'proxy-groups:',
  '  - name: PROXY',
  '    type: select',
  '    proxies:',
  '      - HK 01',
  '      - DIRECT',
  'rules:',
  '  - MATCH,PROXY',
].join('\n');

const UPDATED_YAML = [
  'proxies:',
  '  - name: HK 02',
  '    type: ss',
  '    server: example.org',
  '    port: 8443',
  '    cipher: aes-128-gcm',
  '    password: secret',
  'proxy-groups:',
  '  - name: PROXY',
  '    type: select',
  '    proxies:',
  '      - HK 02',
  '      - DIRECT',
  'rules:',
  '  - MATCH,PROXY',
].join('\n');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function emptyProxyState() {
  return {
    ProxyEnable: { exists: true, type: 'DWORD', value: '0' },
    ProxyServer: { exists: false, type: 'SZ', value: '' },
    ProxyOverride: { exists: false, type: 'SZ', value: '' },
  };
}

function makeHarness(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-service-'));
  const store = createNetworkStore();
  const snapshots = [];
  const notices = [];
  const calls = { patch: [], select: [], unfix: [], delay: [], close: [], closeAll: 0, reload: [] };
  const controllerInfos = [];
  const completed = [];
  const launchCalls = [];
  const spawnCalls = [];
  const proxyCalls = [];
  let proxyState = emptyProxyState();
  let port = 18000;

  const runtimeDir = path.join(dir, 'runtime');
  const paths = {
    exePath: path.join(dir, 'bin', 'mihomo.exe'),
    runtimeDir,
    configPath: path.join(runtimeDir, 'config.yaml'),
    logPath: path.join(runtimeDir, 'mihomo.stdout.log'),
    errorLogPath: path.join(runtimeDir, 'mihomo.stderr.log'),
    pidFile: path.join(runtimeDir, 'elevated.pid'),
    stopFile: path.join(runtimeDir, 'elevated.stop'),
    helperPath: path.join(runtimeDir, 'elevated-helper.ps1'),
    launcherPath: path.join(runtimeDir, 'elevated-launcher.ps1'),
    elevationErrorPath: path.join(runtimeDir, 'elevated-error.log'),
  };
  const coreManager = {
    paths,
    ensureDirs() {
      fs.mkdirSync(runtimeDir, { recursive: true });
    },
    info() {
      return {
        installed: options.installed !== false,
        path: paths.exePath,
        version: 'v1.19.35',
        size: options.installed === false ? 0 : 123,
      };
    },
    readLogs() {
      return { stdout: '', stderr: '' };
    },
    readElevationError() {
      return '';
    },
  };
  const systemProxy = {
    snapshot: () => clone(proxyState),
    applyProxy(applyPort, bypass) {
      proxyCalls.push({ type: 'apply', port: applyPort, bypass });
      proxyState = {
        ProxyEnable: { exists: true, type: 'DWORD', value: '1' },
        ProxyServer: { exists: true, type: 'SZ', value: `127.0.0.1:${applyPort}` },
        ProxyOverride: { exists: true, type: 'SZ', value: bypass },
      };
    },
    restoreProxy(backup) {
      proxyCalls.push({ type: 'restore', backup: clone(backup) });
      const next = clone(proxyState);
      for (const key of Object.keys(next)) {
        const item = backup[key];
        if (!item) continue;
        next[key] = { exists: item.exists === true, type: item.type, value: item.value };
      }
      proxyState = next;
    },
  };

  const controllerFactory = (info) => {
    controllerInfos.push(info);
    const config = yaml.load(fs.readFileSync(paths.configPath, 'utf8'));
    const groups = clone(options.proxyGroups || [
      { name: 'PROXY', type: 'Selector', now: 'HK 01', all: ['HK 01', 'DIRECT'], selectable: true },
      { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'REJECT', 'HK 01', 'PROXY'], selectable: true },
    ]);
    return {
      async getConfigs() {
        if (options.configError) throw new Error('控制器不可用');
        return { 'mixed-port': Object.hasOwn(options, 'reportedPort') ? options.reportedPort : config['mixed-port'] };
      },
      async version() {
        if (options.failVersionAttempts > 0) {
          options.failVersionAttempts -= 1;
          throw new Error('controller not ready');
        }
        if (options.failVersion) throw new Error('controller not ready');
        return { version: 'v1.19.35' };
      },
      async selectProxy(group, name) {
        calls.select.push([group, name]);
        const item = groups.find((g) => g.name === group);
        if (item) item.now = name;
      },
      async unfixProxy(group) {
        calls.unfix.push(group);
      },
      async delay(group, url, timeoutMs) {
        calls.delay.push([group, url, timeoutMs]);
        if (Array.isArray(options.delayFailures) && options.delayFailures.length) {
          const failure = options.delayFailures.shift();
          if (failure) throw failure;
        }
        return { delay: options.delayMs === undefined ? 42 : options.delayMs };
      },
      async patchConfigs(patch) {
        calls.patch.push(patch);
      },
      async reloadConfig(configPath) {
        calls.reload.push(configPath);
        if (options.reloadError) throw new Error(options.reloadError);
      },
      async connectionNode(port) {
        if (port === 41000) return 'HK 01';
        throw new Error('无法读取连接');
      },
      async proxies() {
        return {
          groups: clone(groups),
          // 每次读取都模拟内核返回的新对象，避免测速写回缓存时直接改到下次响应。
          nodes: clone(options.nodes || { 'HK 01': { provider: '' } }),
        };
      },
      async connections() {
        return {
          connections: [
            { id: 'id-1', host: 'example.com', network: 'tcp', chains: ['PROXY'], upload: 1, download: 2 },
          ],
        };
      },
      async closeConnection(id) {
        calls.close.push(id);
      },
      async closeAllConnections() {
        calls.closeAll += 1;
      },
    };
  };

  const fakeSpawn = (exe, args, spawnOptions) => {
    const child = new EventEmitter();
    child.pid = 9000 + spawnCalls.length;
    child.exitCode = null;
    child.signalCode = null;
    child.kill = (signal) => {
      child.signalCode = signal || 'SIGTERM';
      child.exitCode = 0;
      child.emit('exit', null, child.signalCode);
      return true;
    };
    spawnCalls.push({ exe, args, spawnOptions, child });
    return child;
  };

  const service = createNetworkService({
    store,
    userDataPath: dir,
    onChange: (snapshot) => snapshots.push(snapshot),
    showNotice: (notice) => {
      notices.push(notice);
      return options.showNotice ? options.showNotice(notice) : true;
    },
    onTraffic: options.onTraffic,
    createTrafficSampler: options.createTrafficSampler,
    measureDownloadSpeed: options.measureDownloadSpeed,
    measureRouteLatency: options.measureRouteLatency || (async () => 38),
    queryExitIp: options.queryExitIp,
    fetchImpl: options.fetchImpl,
    coreManager,
    systemProxy,
    controllerFactory,
    findFreePort: options.findFreePort || (async (preferred) => preferred || port++),
    spawn: fakeSpawn,
    launchElevated: async (launcherPath) => {
      launchCalls.push(launcherPath);
      if (options.denyElevation) throw new Error('未获得管理员授权，无法启用 TUN 模式');
    },
    adminOverride: options.admin === true,
    readyTimeoutMs: options.readyTimeoutMs || 500,
    now: options.now,
    setTimeout: options.setTimeout,
    clearTimeout: options.clearTimeout,
  });

  return {
    dir,
    store,
    service,
    snapshots,
    notices,
    calls,
    controllerInfos,
    launchCalls,
    spawnCalls,
    proxyCalls,
    paths,
    coreManager,
    options,
    setProxyState(value) {
      proxyState = clone(value);
    },
    cleanup() {
      service.disposeSync();
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function appliedBackup(port = 7890) {
  return {
    ProxyEnable: { exists: true, type: 'DWORD', value: '0' },
    ProxyServer: { exists: true, type: 'SZ', value: 'corp:8080' },
    ProxyOverride: { exists: false, type: 'SZ', value: '' },
    applied: { ProxyEnable: 1, ProxyServer: `127.0.0.1:${port}`, ProxyOverride: SYSTEM_PROXY_BYPASS },
  };
}

function appliedProxyState(backup) {
  return {
    ProxyEnable: { exists: true, type: 'DWORD', value: '1' },
    ProxyServer: { exists: true, type: 'SZ', value: backup.applied.ProxyServer },
    ProxyOverride: { exists: true, type: 'SZ', value: backup.applied.ProxyOverride },
  };
}

async function waitUntil(check, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('等待测试条件超时');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('混合端口被占用时不启动，手动换用的空闲端口仅在本次运行生效', async (t) => {
  let occupied = true;
  let next = 18000;
  const h = makeHarness({
    admin: true,
    findFreePort: async (port) => {
      if (occupied && port === 7890) throw Object.assign(new Error('occupied'), { code: 'EADDRINUSE' });
      return port || next++;
    },
  });
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  await assert.rejects(h.service.start(), /7890.*占用/);
  assert.equal(h.service.snapshot().portConflict, true);
  assert.equal(h.spawnCalls.length, 0);
  assert.equal(h.proxyCalls.length, 0);
  const state = await h.service.start(true);
  assert.equal(state.runningPort, 18000);
  assert.equal(state.portConflict, false);
  assert.equal(h.store.getSettings().mixedPort, 7890);
  await h.service.setSystemProxy(true);
  assert.equal(h.proxyCalls[0].port, state.runningPort);
  assert.equal((await h.service.setTun(true)).runningPort, state.runningPort);
  await h.service.stop();
  occupied = false;
  assert.equal((await h.service.start()).runningPort, 7890);
});

test('控制器可访问但实际端口为零、缺失、不匹配或无法读取，均不得宣布运行或接管代理', async (t) => {
  for (const options of [{ reportedPort: 0 }, { reportedPort: undefined }, { reportedPort: 8888 }, { configError: true }]) {
    const h = makeHarness(options);
    t.after(h.cleanup);
    await h.service.addProfile({ yaml: PROFILE_YAML });
    h.store.saveSettings({ systemProxy: true });
    await assert.rejects(h.service.start(), /混合端口/);
    assert.equal(h.snapshots.some((item) => item.status === 'running'), false);
    assert.equal(h.service.snapshot().runningPort, 0);
    assert.equal(h.proxyCalls.length, 0);
    assert.equal(h.spawnCalls.at(-1).child.exitCode, 0);
  }
});

test('启用系统代理前再次核对运行端口', async (t) => {
  const options = {};
  const h = makeHarness(options);
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  await h.service.start();
  options.reportedPort = 0;
  await assert.rejects(h.service.setSystemProxy(true), /混合端口/);
  assert.equal(h.proxyCalls.length, 0);
});

test('首次全局优先选择代理组，切订阅或重启保留各自手选的 DIRECT 和 REJECT', async (t) => {
  const h = makeHarness();
  t.after(h.cleanup);
  const first = (await h.service.addProfile({ yaml: PROFILE_YAML })).activeProfileId;
  const second = (await h.service.addProfile({ yaml: PROFILE_YAML })).profiles[1].id;
  await h.service.start();
  const selected = async () => (await h.service.getProxies()).groups.find((g) => g.name === 'GLOBAL').now;
  await h.service.setMode('global');
  assert.equal(await selected(), 'PROXY');
  await h.service.selectProxy('GLOBAL', 'DIRECT');
  await h.service.setMode('rule');
  await h.service.setMode('global');
  assert.equal(await selected(), 'DIRECT');
  await h.service.setActiveProfile(second);
  assert.equal(await selected(), 'PROXY');
  await h.service.selectProxy('GLOBAL', 'REJECT');
  await h.service.stop();
  await h.service.start();
  assert.equal(await selected(), 'REJECT');
  await h.service.setActiveProfile(first);
  assert.equal(await selected(), 'DIRECT');
});

test('全局默认选择避开已直连的子组，保留子组选择并直接使用节点', async (t) => {
  const h = makeHarness();
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  await h.service.start();
  await h.service.selectProxy('PROXY', 'DIRECT');
  await h.service.setMode('global');
  assert.deepEqual(h.calls.select, [['PROXY', 'DIRECT'], ['GLOBAL', 'HK 01']]);
});

test('仅含代理集合时未启动显示动态获取，启动后统计实际加载的节点', async (t) => {
  const h = makeHarness({ nodes: { A: { provider: 'Pool' }, B: { provider: 'Pool' }, DIRECT: { provider: '' } } });
  t.after(h.cleanup);
  const state = await h.service.addProfile({ yaml: 'proxy-providers:\n  Pool: {type: http, url: https://example.org/pool}' });
  assert.equal(state.profiles[0].nodeCount, null);
  assert.equal((await h.service.start()).profiles[0].nodeCount, 2);
  assert.equal((await h.service.stop()).profiles[0].nodeCount, null);
});

test('关闭开关、停止、意外退出、应用退出都保留外部接管的系统代理', async (t) => {
  for (const finish of [
    (h) => h.service.setSystemProxy(false),
    (h) => h.service.stop(),
    (h) => h.spawnCalls.at(-1).child.kill(),
    (h) => h.service.disposeSync(),
  ]) {
    const h = makeHarness();
    t.after(h.cleanup);
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    await h.service.setSystemProxy(true);
    const external = appliedProxyState(appliedBackup(9999));
    h.setProxyState(external);
    await finish(h);
    assert.deepEqual(h.service.systemProxy.snapshot(), external);
    assert.equal(h.store.getSettings().proxyBackup, null);
    assert.deepEqual(h.proxyCalls.map((call) => call.type), ['apply']);
  }
});

test('只修改绕过列表时，重启内核和最终恢复均保留外部列表', async (t) => {
  const h = makeHarness({ admin: true });
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  await h.service.start();
  await h.service.setSystemProxy(true);
  const external = h.service.systemProxy.snapshot();
  external.ProxyOverride.value = 'new.lan';
  h.setProxyState(external);
  await h.service.setTun(true);
  assert.equal(h.service.systemProxy.snapshot().ProxyOverride.value, 'new.lan');
  await h.service.stop();
  assert.deepEqual(h.service.systemProxy.snapshot(), { ...emptyProxyState(), ProxyOverride: external.ProxyOverride });
});

test('恢复前读取失败提示错误并保留备份，下次启动仍可恢复', async (t) => {
  const h = makeHarness();
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  await h.service.start();
  await h.service.setSystemProxy(true);
  const snapshot = h.service.systemProxy.snapshot;
  h.service.systemProxy.snapshot = () => { throw new Error('读取失败'); };
  await h.service.stop();
  assert.match(h.service.snapshot().lastError, /读取失败/);
  assert.equal(h.service.snapshot().systemProxy, false);
  assert.equal(h.service.snapshot().systemProxyActive, false);
  assert.ok(h.store.getSettings().proxyBackup);
  assert.equal(h.proxyCalls.length, 1);
  h.service.systemProxy.snapshot = snapshot;
  await h.service.bootstrap();
  assert.equal(h.store.getSettings().proxyBackup, null);
  assert.deepEqual(snapshot(), emptyProxyState());
});

test('手动关闭失败保留备份，外部修改启用状态后切换订阅不重新接管', async (t) => {
  const h = makeHarness();
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  const next = (await h.service.addProfile({ yaml: PROFILE_YAML })).profiles[1];
  await h.service.start();
  await h.service.setSystemProxy(true);
  const adapter = h.service.systemProxy;
  const snapshot = adapter.snapshot;
  adapter.snapshot = () => { throw new Error('读取失败'); };
  await assert.rejects(h.service.setSystemProxy(false), /读取失败/);
  assert.equal(h.service.snapshot().systemProxyActive, true);
  assert.ok(h.store.getSettings().proxyBackup);
  adapter.snapshot = snapshot;
  const external = snapshot();
  external.ProxyEnable.value = '0';
  h.setProxyState(external);
  const state = await h.service.setActiveProfile(next.id);
  assert.equal(state.systemProxy, false);
  assert.equal(state.systemProxyActive, false);
  assert.equal(h.store.getSettings().proxyBackup, null);
  assert.deepEqual(snapshot(), external);
  assert.deepEqual(h.proxyCalls.map((call) => call.type), ['apply']);
});

test('接管中途失败只回滚已写入的值，其他程序后来设置的地址不会被覆盖', async (t) => {
  const h = makeHarness();
  t.after(h.cleanup);
  await h.service.addProfile({ yaml: PROFILE_YAML });
  await h.service.start();
  const adapter = h.service.systemProxy;
  const partial = emptyProxyState();
  partial.ProxyEnable.value = '1';
  adapter.applyProxy = () => {
    h.setProxyState(partial);
    throw new Error('写地址失败');
  };
  await assert.rejects(h.service.setSystemProxy(true), /写地址失败/);
  assert.deepEqual(adapter.snapshot(), emptyProxyState());
  assert.deepEqual(Object.keys(h.proxyCalls[0].backup), ['ProxyEnable']);

  const external = appliedProxyState(appliedBackup(9988));
  adapter.applyProxy = () => {
    h.setProxyState(external);
    throw new Error('写绕过列表失败');
  };
  await assert.rejects(h.service.setSystemProxy(true), /写绕过列表失败/);
  assert.deepEqual(adapter.snapshot(), external);
  assert.equal(h.proxyCalls.length, 1);
});

test('添加订阅、启动、切换模式与节点、系统代理与停止的完整生命周期', async () => {
  const h = makeHarness({ admin: false });
  try {
    let snap = await h.service.bootstrap();
    assert.equal(snap.status, 'stopped');
    assert.equal(snap.profiles.length, 0);

    snap = await h.service.addProfile({ name: '机场', yaml: PROFILE_YAML });
    assert.equal(snap.profiles.length, 1);
    assert.equal(snap.profiles[0].sourceHost, '');
    assert.equal(snap.profiles[0].nodeCount, 1);
    assert.equal(Object.hasOwn(snap.profiles[0], 'sourceUrl'), false);
    const id = snap.activeProfileId;
    assert.ok(id);

    snap = await h.service.start();
    assert.equal(snap.status, 'running');
    assert.equal(snap.runningPort, 7890);
    assert.equal(snap.tun.active, false);
    assert.equal(h.launchCalls.length, 0);
    assert.equal(h.spawnCalls.length, 1);
    const runtimeConfig = fs.readFileSync(h.paths.configPath, 'utf8');
    assert.match(runtimeConfig, /mixed-port: 7890/);
    assert.match(runtimeConfig, /external-controller: 127\.0\.0\.1:/);
    assert.doesNotMatch(runtimeConfig, /^tun:/m);

    await h.service.setMode('global');
    assert.deepEqual(h.calls.patch.at(-1), { mode: 'global' });
    assert.equal(h.store.getSettings().mode, 'global');

    await h.service.selectProxy('PROXY', 'HK 01');
    assert.deepEqual(h.calls.select.at(-1), ['PROXY', 'HK 01']);
    assert.deepEqual(h.store.getSettings().selections[id], { PROXY: 'HK 01' });

    snap = await h.service.setSystemProxy(true);
    assert.equal(snap.systemProxyActive, true);
    assert.equal(snap.systemProxy, true);
    assert.equal(h.proxyCalls.filter((item) => item.type === 'apply').length, 1);
    assert.equal(h.store.getSettings().proxyBackup.applied.ProxyServer, '127.0.0.1:7890');

    snap = await h.service.getProxies();
    assert.equal(snap.groups[0].name, 'PROXY');
    snap = await h.service.getConnections();
    assert.equal(snap.connections[0].id, 'id-1');
    await h.service.closeConnection('id-1');
    assert.deepEqual(h.calls.close, ['id-1']);
    await h.service.closeAllConnections();
    assert.equal(h.calls.closeAll, 1);
    await assert.rejects(() => h.service.setMixedPort(7891), /请先停止网络代理服务/);

    snap = await h.service.stop();
    assert.equal(snap.status, 'stopped');
    assert.equal(snap.systemProxy, false);
    assert.equal(snap.systemProxyActive, false);
    assert.equal(h.store.getSettings().proxyBackup, null);
    assert.ok(h.proxyCalls.some((item) => item.type === 'restore'));

    snap = await h.service.setMixedPort(7891);
    assert.equal(snap.mixedPort, 7891);
  } finally {
    h.cleanup();
  }
});

test('非管理员开启 TUN：用户拒绝授权时回滚到普通运行态且不重复弹窗', async () => {
  const h = makeHarness({ admin: false, denyElevation: true });
  try {
    await h.service.addProfile({ name: '待授权', yaml: PROFILE_YAML });
    let snap = await h.service.start();
    assert.equal(snap.status, 'running');
    assert.equal(snap.tun.active, false);

    await assert.rejects(() => h.service.setTun(true), /未获得管理员授权/);
    snap = h.service.snapshot();
    assert.equal(h.launchCalls.length, 1);
    assert.equal(snap.status, 'running');
    assert.equal(snap.tun.enabled, false);
    assert.equal(snap.tun.active, false);
    assert.equal(snap.tun.pending, false);
    assert.match(snap.lastError, /未获得管理员授权/);
  } finally {
    h.cleanup();
  }
});

test('非管理员启用 TUN：授权后以提权重启，切换协议栈需要再次提权', async () => {
  const h = makeHarness({ admin: false });
  try {
    await h.service.addProfile({ name: 'TUN', yaml: PROFILE_YAML });
    await h.service.start();
    let snap = await h.service.setTun(true);
    assert.equal(snap.status, 'running');
    assert.equal(snap.tun.active, true);
    assert.equal(snap.tun.pending, false);
    assert.equal(h.launchCalls.length, 1);
    let runtimeConfig = fs.readFileSync(h.paths.configPath, 'utf8');
    assert.match(runtimeConfig, /^tun:/m);
    assert.match(runtimeConfig, /enable: true/);
    assert.match(runtimeConfig, /stack: system/);
    assert.equal(h.controllerInfos.at(-1).secret.length >= 24, true);
    assert.ok(fs.existsSync(h.paths.helperPath));
    assert.ok(fs.existsSync(h.paths.launcherPath));

    snap = await h.service.setTunStack('gvisor');
    assert.equal(snap.tun.stack, 'gvisor');
    assert.equal(snap.tun.active, true);
    assert.equal(h.launchCalls.length, 2);
    runtimeConfig = fs.readFileSync(h.paths.configPath, 'utf8');
    assert.match(runtimeConfig, /stack: gvisor/);

    snap = await h.service.stop();
    assert.equal(snap.status, 'stopped');
    assert.equal(snap.tun.enabled, false);
    assert.equal(snap.tun.active, false);
    assert.equal(snap.tun.pending, false);
  } finally {
    h.cleanup();
  }
});

test('bootstrap 只恢复遗留系统代理，不自动启动内核，并清理一次性运行开关', async () => {
  const h = makeHarness({ admin: false });
  try {
    await h.service.addProfile({ name: '已保存', yaml: PROFILE_YAML });
    const backup = appliedBackup(7890);
    h.store.saveSettings({ systemProxy: true, proxyBackup: backup, tunEnabled: true, mode: 'global' });
    h.setProxyState(appliedProxyState(backup));
    const snap = await h.service.bootstrap();
    assert.equal(snap.status, 'stopped');
    assert.equal(h.spawnCalls.length, 0);
    assert.equal(h.launchCalls.length, 0);
    assert.equal(snap.systemProxy, false);
    assert.equal(snap.systemProxyActive, false);
    assert.equal(snap.tun.enabled, false);
    assert.equal(snap.tun.pending, false);
    assert.equal(h.store.getSettings().proxyBackup, null);
    assert.equal(h.store.getSettings().mode, 'global');
    assert.ok(h.proxyCalls.some((item) => item.type === 'restore'));
  } finally {
    h.cleanup();
  }
});

test('bootstrap 发现系统代理被其他程序改过时只清备份，不覆盖当前值', async () => {
  const h = makeHarness({ admin: false });
  try {
    const backup = appliedBackup(7890);
    h.store.saveSettings({ systemProxy: true, proxyBackup: backup });
    const external = appliedProxyState(backup);
    external.ProxyServer.value = '127.0.0.1:9999';
    h.setProxyState(external);
    const snap = await h.service.bootstrap();
    assert.equal(snap.status, 'stopped');
    assert.equal(snap.systemProxy, false);
    assert.equal(h.store.getSettings().proxyBackup, null);
    assert.equal(h.proxyCalls.some((item) => item.type === 'restore'), false);
  } finally {
    h.cleanup();
  }
});

test('退出清理会关闭一次性 TUN 开关，下次启动不会继续显示为已启用', async () => {
  const h = makeHarness({ admin: false });
  try {
    await h.service.addProfile({ name: 'TUN', yaml: PROFILE_YAML });
    await h.service.start();
    const snap = await h.service.setTun(true);
    assert.equal(snap.tun.active, true);
    h.service.disposeSync();
    assert.equal(h.store.getSettings().tunEnabled, false);
    assert.equal(h.store.getSettings().systemProxy, false);
    assert.equal(h.store.getSettings().proxyBackup, null);
  } finally {
    h.cleanup();
  }
});

test('队列返回的快照在 finally 之后生成，启动与停止完成时不会残留 busy', async () => {
  const h = makeHarness({ admin: false });
  try {
    const boot = await h.service.bootstrap();
    assert.equal(boot.busy, false);
    await h.service.addProfile({ name: '队列回归', yaml: PROFILE_YAML });

    const started = await h.service.start();
    assert.equal(started.status, 'running');
    assert.equal(started.busy, false);
    assert.equal(started.busyLabel, '');
    assert.equal(h.snapshots.at(-1).busy, false);

    const stopped = await h.service.stop();
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.busy, false);
    assert.equal(stopped.busyLabel, '');
    assert.equal(stopped.tun.enabled, false);
    assert.equal(h.snapshots.at(-1).busy, false);

    const ported = await h.service.setMixedPort(7891);
    assert.equal(ported.mixedPort, 7891);
    assert.equal(ported.busy, false);
  } finally {
    h.cleanup();
  }
});

test('运行中采集实时流量并推送给入口，停止后采样器被销毁', async () => {
  const traffic = [];
  let sampler = null;
  let samplerConfig = null;
  const h = makeHarness({
    onTraffic: (value) => traffic.push(value),
    createTrafficSampler: (config) => {
      samplerConfig = config;
      let samples = [];
      let live = false;
      sampler = {
        started: false,
        stopped: false,
        start() {
          this.started = true;
          live = true;
          samples = [{ at: 1, up: 100, down: 200 }];
          config.onSnapshot({
            up: 100,
            down: 200,
            upTotal: 1000,
            downTotal: 2000,
            live: true,
            samples,
          });
        },
        stop() {
          this.stopped = true;
          live = false;
        },
        snapshot() {
          return { up: 100, down: 200, upTotal: 1000, downTotal: 2000, live, samples };
        },
      };
      return sampler;
    },
  });
  try {
    await h.service.addProfile({ name: '采样', yaml: PROFILE_YAML });
    const started = await h.service.start();
    assert.equal(sampler.started, true);
    assert.equal(samplerConfig.host, '127.0.0.1');
    assert.equal(samplerConfig.port, h.controllerInfos.at(-1).port);
    assert.equal(samplerConfig.secret, h.controllerInfos.at(-1).secret);
    assert.ok(traffic.length >= 1);
    assert.equal(traffic.at(-1).down, 200);
    assert.equal(started.traffic.live, true);
    assert.equal(started.traffic.samples.length, 1);

    const stopped = await h.service.stop();
    assert.equal(sampler.stopped, true);
    assert.equal(stopped.traffic.live, false);
    assert.deepEqual(stopped.traffic.samples, []);
    const count = traffic.length;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(traffic.length, count);
  } finally {
    h.cleanup();
  }
});

test('当前线路只探测 204，读不到节点不丢延迟，切线时丢弃旧结果', async () => {
  const probes = [];
  const h = makeHarness({
    measureRouteLatency: (params) => new Promise((resolve, reject) => probes.push({ ...params, resolve, reject })),
    queryExitIp: () => assert.fail('不应查询 IP'),
    measureDownloadSpeed: () => assert.fail('不应下载测速文件'),
  });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    for (const [port, node] of [[41000, 'HK 01'], [42000, '']]) {
      const test = h.service.testCurrentProxy();
      const probe = probes.shift();
      assert.equal(probe.proxyPort, 7890);
      probe.onConnected(port);
      probe.resolve(37);
      assert.deepEqual(await test, { node, delay: 37, error: '' });
    }
    const timeout = h.service.testCurrentProxy();
    probes.shift().reject(new Error('测试请求超时'));
    assert.deepEqual(await timeout, { node: '', delay: null, error: '超时' });
    const cancelled = h.service.testCurrentProxy();
    const probe = probes.shift();
    await h.service.setMode('global');
    assert.equal(probe.signal.aborted, true);
    probe.resolve(79);
    assert.equal(await cancelled, null);
  } finally {
    h.cleanup();
  }
});

test('网络测试先测延迟再经本地代理测速并返回可序列化结果', async () => {
  let measuredParams = null;
  let latencyParams = null;
  const h = makeHarness({
    measureRouteLatency: async (params) => {
      latencyParams = params;
      return 38;
    },
    measureDownloadSpeed: async (params) => {
      measuredParams = params;
      return { bytes: 1048576, durationMs: 2500, mbps: 3.3554432, partial: false, firstByteMs: 60 };
    },
  });
  try {
    await h.service.addProfile({ name: '测速', yaml: PROFILE_YAML });
    await h.service.start();
    const result = await h.service.runNetworkTest();
    assert.equal(result.latencyGroup, '规则分流');
    assert.equal(result.latencyMs, 38);
    assert.equal(latencyParams.proxyPort, 7890);
    assert.equal(h.calls.delay.length, 0);
    assert.equal(result.latencyError, '');
    assert.equal(result.speedError, '');
    assert.equal(result.downloadBytes, 1048576);
    assert.equal(result.downloadSeconds, 2.5);
    assert.equal(result.downloadMbps, 3.36);
    assert.equal(result.downloadPartial, false);
    assert.equal(measuredParams.proxyPort, 7890);
    assert.equal(measuredParams.url, SPEED_TEST_URL);
    assert.equal(measuredParams.timeoutMs, SPEED_TEST_TIMEOUT_MS);
    assert.equal(measuredParams.signal.aborted, false);
  } finally {
    h.cleanup();
  }
});

test('网络测试不占用操作队列，停止代理会取消测速并返回取消结果', async () => {
  let entered;
  const enteredPromise = new Promise((resolve) => {
    entered = resolve;
  });
  const h = makeHarness({
    measureDownloadSpeed: ({ signal }) =>
      new Promise((resolve, reject) => {
        entered();
        const cancel = () => {
          const error = new Error('网络测试已取消');
          error.code = 'NETWORK_TEST_ABORTED';
          reject(error);
        };
        if (signal.aborted) cancel();
        else signal.addEventListener('abort', cancel, { once: true });
      }),
  });
  try {
    await h.service.addProfile({ name: '取消', yaml: PROFILE_YAML });
    await h.service.start();
    const pending = h.service.runNetworkTest();
    await enteredPromise;
    await assert.rejects(() => h.service.runNetworkTest(), /网络测试正在进行中/);

    const begin = Date.now();
    const stopped = await h.service.stop();
    assert.equal(stopped.status, 'stopped');
    assert.ok(Date.now() - begin < 1000, '停止代理不应等待测速自然结束');
    const result = await pending;
    assert.equal(result.downloadMbps, null);
    assert.equal(result.speedError, '网络测试已取消');
    assert.equal(h.service.snapshot().status, 'stopped');
  } finally {
    h.cleanup();
  }
});

test('单节点测速不切线路，固定选择按订阅回放，恢复自动后不再回放', async () => {
  const h = makeHarness();
  try {
    const first = await h.service.addProfile({ yaml: PROFILE_YAML });
    const second = await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    assert.equal((await h.service.testProxy('HK 01')).delay, 42);
    assert.deepEqual(h.calls.delay, [['HK 01', NETWORK_DELAY_URL, NETWORK_DELAY_TIMEOUT_MS]]);
    assert.deepEqual(h.calls.select, []);
    await assert.rejects(h.service.testProxy('不存在'), /节点不存在/);
    await h.service.selectProxy('AUTO', 'HK 01');
    await h.service.setActiveProfile(second.profiles[1].id);
    assert.equal(h.calls.select.length, 1);
    await h.service.setActiveProfile(first.activeProfileId);
    assert.equal(h.calls.select.length, 2);
    await h.service.unfixProxy('AUTO');
    assert.deepEqual(h.calls.unfix, ['AUTO']);
    assert.deepEqual(h.store.getSettings().selections, {});
    await h.service.stop();
    await h.service.start();
    assert.equal(h.calls.select.length, 2);
  } finally {
    h.cleanup();
  }
});

test('切换模式或节点时取消旧 IP 查询，延迟失败不影响下载结果', async () => {
  const pending = [];
  const h = makeHarness({
    queryExitIp: ({ proxyPort, signal }) => new Promise((resolve) => pending.push({ proxyPort, signal, resolve })),
    measureRouteLatency: async () => { throw new Error('探测超时'); },
    measureDownloadSpeed: async () => ({ bytes: 65536, durationMs: 1000, mbps: 0.52 }),
  });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    for (const update of [() => h.service.setMode('global'), () => h.service.selectProxy('GLOBAL', 'HK 01')]) {
      const query = h.service.queryIp();
      const { proxyPort, signal, resolve } = pending.shift();
      assert.equal(proxyPort, 7890);
      const before = h.service.snapshot().routeVersion;
      await update();
      assert.ok(h.service.snapshot().routeVersion > before);
      assert.ok(signal.aborted);
      resolve({ ip: '203.0.113.1' });
      await assert.rejects(query, { name: 'AbortError' });
    }
    const result = await h.service.runNetworkTest();
    assert.equal(result.latencyGroup, 'GLOBAL');
    assert.match(result.latencyError, /超时/);
    assert.equal(result.downloadMbps, 0.52);
  } finally {
    h.cleanup();
  }
});

test('订阅重定向后读取用量，查余额不下载正文或重启内核，失败保留上次结果', async () => {
  let cancelled = false;
  const responses = [
    new Response(null, { status: 302, headers: { location: '/subscription' } }),
    new Response(PROFILE_YAML, { headers: { 'Subscription-Userinfo': 'upload=1; download=2; total=10' } }),
    new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      headers: { 'subscription-userinfo': 'download=6; total=10; upload=1' },
    }),
    new Response(null, { status: 403 }),
    new Response(PROFILE_YAML),
  ];
  const h = makeHarness({
    fetchImpl: async (_url, params) => {
      assert.equal(params.redirect, 'manual');
      assert.ok(params.signal instanceof AbortSignal);
      return responses.shift();
    },
  });
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/sub?key=private' });
    const id = added.activeProfileId;
    assert.equal(added.profiles[0].usage.remaining, 7);
    assert.ok(!JSON.stringify(added).includes('private'));
    await h.service.start();
    const result = await h.service.queryUsage(id);
    assert.equal(result.profiles[0].usage.remaining, 3);
    assert.equal(result.profiles[0].updatedAt, added.profiles[0].updatedAt);
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(h.spawnCalls.length, 1);
    assert.equal(cancelled, true);
    await assert.rejects(h.service.queryUsage(id), /403/);
    assert.equal(h.service.snapshot().profiles[0].usage.remaining, 3);
    await h.service.stop();
    assert.equal((await h.service.refreshProfile(id)).profiles[0].usage, null);
    await h.service.removeProfile(id);
    assert.deepEqual(h.store.getSettings().subscriptionUsage, {});
  } finally {
    h.cleanup();
  }
});

test('流量与到期提醒成功展示后去重，用量恢复、关闭提醒后可重新触发', async () => {
  let now = Date.UTC(2026, 0, 1);
  const expire = Math.floor(now / 1000) + 2 * 86400;
  let header = `upload=94; download=5; total=100; expire=${expire}`;
  const h = makeHarness({
    now: () => now,
    fetchImpl: async () =>
      new Response(PROFILE_YAML, { headers: { 'Subscription-Userinfo': header } }),
  });
  try {
    const id = (await h.service.addProfile({ url: 'https://sub.example/list' })).activeProfileId;
    assert.equal(h.notices.length, 2);
    assert.equal(h.notices[0].type, 'network');
    assert.equal(h.notices[0].autoDismissMs, 7000);
    assert.match(h.notices[0].message, /剩余流量偏低/);
    assert.match(h.notices[1].message, /2 天后到期/);
    assert.deepEqual(h.store.getSettings().usageReminder.notified[id], { low: 10, expire });

    await h.service.queryUsage(id);
    assert.equal(h.notices.length, 2);
    now += 1000;
    header = `upload=10; download=10; total=100; expire=${expire}`;
    await h.service.queryUsage(id);
    assert.equal(h.notices.length, 2);
    assert.deepEqual(h.store.getSettings().usageReminder.notified[id], { expire });

    const disabled = await h.service.setUsageReminder({ enabled: false });
    assert.deepEqual(disabled.usageReminder, { enabled: false, thresholdPercent: 10, expireDays: 3 });
    assert.deepEqual(h.store.getSettings().usageReminder.notified, {});
    header = `upload=94; download=5; total=100; expire=${expire}`;
    await h.service.queryUsage(id);
    assert.equal(h.notices.length, 2);

    const enabled = await h.service.setUsageReminder({ enabled: true });
    assert.deepEqual(enabled.usageReminder, { enabled: true, thresholdPercent: 10, expireDays: 3 });
    assert.equal(h.notices.length, 4);
    assert.match(h.notices[2].message, /剩余流量偏低/);
    assert.match(h.notices[3].message, /2 天后到期/);

    await h.service.removeProfile(id);
    assert.deepEqual(h.store.getSettings().usageReminder.notified, {});
  } finally {
    h.cleanup();
  }
});

test('提醒通知队列未接收时不记为已提醒，下一次用量刷新会重试', async () => {
  let accept = false;
  const h = makeHarness({
    showNotice: () => accept,
    fetchImpl: async () =>
      new Response(PROFILE_YAML, {
        headers: { 'Subscription-Userinfo': 'upload=96; download=0; total=100' },
      }),
  });
  try {
    const id = (await h.service.addProfile({ url: 'https://sub.example/list' })).activeProfileId;
    assert.equal(h.notices.length, 1);
    assert.deepEqual(h.store.getSettings().usageReminder.notified, {});
    accept = true;
    await h.service.queryUsage(id);
    assert.equal(h.notices.length, 2);
    assert.deepEqual(h.store.getSettings().usageReminder.notified[id], { low: 10 });
    await h.service.queryUsage(id);
    assert.equal(h.notices.length, 2);
  } finally {
    h.cleanup();
  }
});

test('删除订阅会取消尚未完成的用量请求，禁止查询本地 YAML', async () => {
  let requests = 0;
  const h = makeHarness({
    fetchImpl: async (_url, { signal }) => {
      if (++requests === 1) return new Response(PROFILE_YAML);
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
  });
  try {
    const { activeProfileId } = await h.service.addProfile({ url: 'https://sub.example' });
    const pending = assert.rejects(h.service.queryUsage(activeProfileId), /取消/);
    await assert.rejects(h.service.queryUsage(activeProfileId), /正在查询/);
    await h.service.removeProfile(activeProfileId);
    await pending;
    const local = await h.service.addProfile({ yaml: PROFILE_YAML });
    await assert.rejects(h.service.queryUsage(local.activeProfileId), /手动 YAML/);
    assert.equal(requests, 2);
  } finally {
    h.cleanup();
  }
});

test('内核自动检测：读取本地 exe 版本并查询最新 Release，非强制检查在 10 分钟内复用结果', async () => {
  const h = makeHarness({ installed: true });
  try {
    let detectCalls = 0;
    let releaseCalls = 0;
    let coreInfo = { installed: true, path: h.paths.exePath, version: 'v1.19.35', size: 123 };
    h.coreManager.info = () => coreInfo;
    h.coreManager.detectVersion = async () => {
      detectCalls += 1;
      return 'v1.19.35';
    };
    h.coreManager.fetchLatestRelease = async () => {
      releaseCalls += 1;
      return {
        version: 'v1.19.36',
        zipUrl:
          'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-windows-amd64-v1.19.36.zip',
        zipSize: 1024,
        zipSha256: 'a'.repeat(64),
      };
    };

    const checked = await h.service.checkCoreUpdate(false);
    assert.equal(checked.core.checking, false);
    assert.equal(checked.core.version, 'v1.19.35');
    assert.equal(checked.core.latestVersion, 'v1.19.36');
    assert.equal(checked.core.updateAvailable, true);
    assert.equal(checked.core.checkError, '');
    assert.equal(detectCalls, 1);
    assert.equal(releaseCalls, 1);
    assert.ok(checked.core.lastCheckedAt > 0);
    assert.ok(h.snapshots.some((item) => item.core.checking === true));

    const throttled = await h.service.checkCoreUpdate(false);
    assert.equal(throttled.core.latestVersion, 'v1.19.36');
    assert.equal(detectCalls, 1);
    assert.equal(releaseCalls, 1);

    await h.service.checkCoreUpdate(true);
    assert.equal(detectCalls, 2);
    assert.equal(releaseCalls, 2);
  } finally {
    h.cleanup();
  }
});

test('内核检测失败不阻塞代理状态：本地探测错误可见，最新版本检查仍继续并展示更新', async () => {
  const h = makeHarness({ installed: true });
  try {
    h.coreManager.info = () => ({
      installed: true,
      path: h.paths.exePath,
      version: 'v1.19.35',
      size: 123,
    });
    h.coreManager.detectVersion = async () => {
      throw new Error('无法读取 mihomo 版本：执行失败');
    };
    h.coreManager.fetchLatestRelease = async () => ({
      version: 'v1.19.36',
      zipUrl:
        'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-windows-amd64-v1.19.36.zip',
      zipSize: 1024,
      zipSha256: 'a'.repeat(64),
    });

    let checked = await h.service.checkCoreUpdate(true);
    assert.equal(checked.core.checking, false);
    assert.match(checked.core.checkError, /无法读取 mihomo 版本/);
    assert.equal(checked.core.latestVersion, 'v1.19.36');
    assert.equal(checked.core.updateAvailable, true);

    h.coreManager.fetchLatestRelease = async () => {
      throw new Error('检查 mihomo 更新失败：所有 API 源均失败');
    };
    checked = await h.service.checkCoreUpdate(true);
    assert.equal(checked.core.checking, false);
    assert.match(checked.core.checkError, /所有 API 源均失败/);
    assert.equal(h.service.snapshot().status, 'stopped');
  } finally {
    h.cleanup();
  }
});

test('升级内核必须先检查更新且停止代理，安装后更新本地版本并清空 updateAvailable', async () => {
  const h = makeHarness({ installed: true });
  try {
    let coreInfo = { installed: true, path: h.paths.exePath, version: 'v1.19.35', size: 123 };
    h.coreManager.info = () => coreInfo;
    h.coreManager.detectVersion = async () => coreInfo.version;
    const release = {
      version: 'v1.19.36',
      zipUrl:
        'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-windows-amd64-v1.19.36.zip',
      zipSize: 1024,
      zipSha256: 'a'.repeat(64),
    };
    h.coreManager.fetchLatestRelease = async () => release;
    let downloadCalls = 0;
    let receivedRelease = null;
    h.coreManager.download = async (onProgress, target) => {
      downloadCalls += 1;
      receivedRelease = target;
      onProgress({ received: 25, total: 1024 });
      onProgress({ received: 1024, total: 1024 });
      coreInfo = { ...coreInfo, version: target.version };
      return coreInfo;
    };

    await assert.rejects(() => h.service.upgradeCore(), /请先检查内核更新/);
    await h.service.addProfile({ name: '升级', yaml: PROFILE_YAML });
    await h.service.checkCoreUpdate(true);
    await h.service.start();
    await assert.rejects(() => h.service.upgradeCore(), /请先停止网络代理服务，再升级内核/);
    await h.service.stop();

    const upgraded = await h.service.upgradeCore();
    assert.equal(downloadCalls, 1);
    assert.deepEqual(receivedRelease, release);
    assert.equal(upgraded.core.downloading, false);
    assert.equal(upgraded.core.version, 'v1.19.36');
    assert.equal(upgraded.core.latestVersion, 'v1.19.36');
    assert.equal(upgraded.core.updateAvailable, false);
    assert.equal(upgraded.core.progress, 1024);
    assert.equal(upgraded.core.total, 1024);
    assert.equal(upgraded.busy, false);
    assert.equal(upgraded.busyLabel, '');
    assert.equal(h.snapshots.at(-1).busy, false);
  } finally {
    h.cleanup();
  }
});

test('首次下载在检查到新版后按 Release 元数据安装；下载失败会记录 core.error 并释放 busy', async () => {
  const h = makeHarness({ installed: false });
  try {
    h.coreManager.info = () => ({
      installed: false,
      path: '',
      version: 'v1.19.35',
      size: 0,
    });
    const release = {
      version: 'v1.19.36',
      zipUrl:
        'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-windows-amd64-v1.19.36.zip',
      zipSize: 1024,
      zipSha256: 'a'.repeat(64),
    };
    h.coreManager.fetchLatestRelease = async () => release;
    let receivedRelease = null;
    h.coreManager.download = async (_onProgress, target) => {
      receivedRelease = target;
      throw new Error('内核下载失败：网络不可用');
    };
    await h.service.checkCoreUpdate(true);
    await assert.rejects(() => h.service.downloadCore(), /网络不可用/);
    assert.deepEqual(receivedRelease, release);
    const failed = h.service.snapshot();
    assert.equal(failed.busy, false);
    assert.equal(failed.busyLabel, '');
    assert.equal(failed.core.downloading, false);
    assert.match(failed.core.error, /网络不可用/);
    assert.equal(failed.core.updateAvailable, false);
  } finally {
    h.cleanup();
  }
});

test('订阅内容无变化时跳过预检与内核重启，只更新流量和最近检查结果', async () => {
  let current = PROFILE_YAML;
  const h = makeHarness({
    fetchImpl: async () =>
      new Response(current, {
        headers: { 'Subscription-Userinfo': 'upload=1; download=2; total=10' },
      }),
  });
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/one' });
    const id = added.activeProfileId;
    const before = h.store.getProfile(id);
    await h.service.start();
    let validateCalls = 0;
    h.coreManager.validateConfig = async () => {
      validateCalls += 1;
      return { ok: true };
    };
    current = `\uFEFF${PROFILE_YAML.replace(/\n/g, '\r\n')}\r\n\r\n`;
    const result = await h.service.refreshProfile(id);
    assert.equal(result.lastRefresh.result, 'unchanged');
    assert.equal(result.lastRefresh.profileId, id);
    assert.equal(result.profiles[0].usage.remaining, 7);
    assert.equal(result.busy, false);
    assert.equal(validateCalls, 0);
    assert.equal(h.calls.reload.length, 0);
    assert.equal(h.spawnCalls.length, 1);
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(h.store.getProfile(id).updatedAt, before.updatedAt);
    assert.equal(h.store.getRevision(id), null);
    assert.equal(result.profiles[0].canRollback, false);
  } finally {
    h.cleanup();
  }
});

test('订阅变化时先预检并热重载，保留该订阅的节点选择且不重启内核', async () => {
  let current = PROFILE_YAML;
  const h = makeHarness({
    fetchImpl: async () => new Response(current),
  });
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/hot' });
    const id = added.activeProfileId;
    await h.service.start();
    await h.service.selectProxy('PROXY', 'HK 01');
    const validateCalls = [];
    h.coreManager.validateConfig = async (text) => {
      validateCalls.push(text);
      return { ok: true };
    };
    current = UPDATED_YAML;
    const result = await h.service.refreshProfile(id);

    assert.equal(validateCalls.length, 1);
    assert.equal(validateCalls[0], UPDATED_YAML);
    assert.equal(h.calls.reload.length, 1);
    assert.equal(h.calls.reload[0], h.paths.configPath);
    assert.equal(h.spawnCalls.length, 1);
    assert.equal(h.controllerInfos.length, 1);
    assert.equal(h.service.snapshot().status, 'running');
    assert.equal(result.lastRefresh.result, 'hot');
    assert.equal(h.store.getProfile(id).rawYaml, UPDATED_YAML);
    assert.equal(h.store.getRevision(id).rawYaml, PROFILE_YAML);
    assert.equal(result.profiles[0].canRollback, true);
    assert.ok(result.profiles[0].revisionSavedAt > 0);
    const built = yaml.load(fs.readFileSync(h.paths.configPath, 'utf8'));
    assert.deepEqual(built.proxies.map((item) => item.name), ['HK 02']);
    assert.deepEqual(h.calls.select.filter(([group]) => group === 'PROXY').at(-1), ['PROXY', 'HK 01']);
  } finally {
    h.cleanup();
  }
});

test('热重载失败时自动回退为重启内核，订阅原文与回滚副本保持一致', async () => {
  let current = PROFILE_YAML;
  const h = makeHarness({ fetchImpl: async () => new Response(current) });
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/restart' });
    const id = added.activeProfileId;
    await h.service.start();
    h.coreManager.validateConfig = async () => ({ ok: true });
    h.options.reloadError = '配置重载失败';
    current = UPDATED_YAML;
    const result = await h.service.refreshProfile(id);

    assert.equal(result.lastRefresh.result, 'restart');
    assert.match(result.lastRefresh.hotError, /配置重载失败/);
    assert.equal(result.lastRefresh.message, '订阅已更新，热重载未生效，已重启内核生效');
    assert.equal(h.calls.reload.length, 1);
    assert.equal(h.spawnCalls.length, 2);
    assert.equal(h.controllerInfos.length, 2);
    assert.equal(result.status, 'running');
    assert.equal(h.store.getProfile(id).rawYaml, UPDATED_YAML);
    assert.equal(h.store.getRevision(id).rawYaml, PROFILE_YAML);
    assert.equal(result.profiles[0].canRollback, true);
    const built = yaml.load(fs.readFileSync(h.paths.configPath, 'utf8'));
    assert.deepEqual(built.proxies.map((item) => item.name), ['HK 02']);
  } finally {
    h.cleanup();
  }
});

test('热重载和新内核都失败时恢复上一份订阅并重启旧配置，随后仍可再次刷新', async () => {
  let current = PROFILE_YAML;
  const h = makeHarness({
    fetchImpl: async () => new Response(current),
    readyTimeoutMs: 80,
  });
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/fail' });
    const id = added.activeProfileId;
    await h.service.start();
    h.coreManager.validateConfig = async () => ({ ok: true });
    h.options.reloadError = '配置重载失败';
    h.options.failVersionAttempts = 2;
    current = UPDATED_YAML;
    await assert.rejects(() => h.service.refreshProfile(id), /内核启动超时/);

    assert.equal(h.calls.reload.length, 1);
    assert.equal(h.spawnCalls.length, 3);
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(h.store.getRevision(id), null);
    assert.equal(h.calls.select.length, 0);
    const failed = h.service.snapshot();
    assert.equal(failed.status, 'running');
    assert.equal(failed.lastRefresh.result, 'error');
    assert.match(failed.lastError, /内核启动超时/);
    assert.equal(failed.busy, false);
    assert.equal(failed.profiles[0].canRollback, false);

    h.options.reloadError = '';
    const recovered = await h.service.refreshProfile(id);
    assert.equal(recovered.lastRefresh.result, 'hot');
    assert.equal(h.store.getProfile(id).rawYaml, UPDATED_YAML);
    assert.equal(h.store.getRevision(id).rawYaml, PROFILE_YAML);
    assert.equal(recovered.profiles[0].canRollback, true);
    assert.equal(h.spawnCalls.length, 3);
  } finally {
    h.cleanup();
  }
});

test('回滚到上一份可用配置后热重载生效，热重载失败回退重启，损坏副本不会改动当前订阅', async () => {
  let current = PROFILE_YAML;
  const h = makeHarness({ fetchImpl: async () => new Response(current) });
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/rollback' });
    const id = added.activeProfileId;
    await h.service.start();
    h.coreManager.validateConfig = async () => ({ ok: true });
    current = UPDATED_YAML;
    await h.service.refreshProfile(id);
    assert.equal(h.store.getProfile(id).rawYaml, UPDATED_YAML);
    assert.equal(h.calls.reload.length, 1);

    const rolledBack = await h.service.rollbackProfile(id);
    assert.equal(rolledBack.lastRefresh.result, 'rollback');
    assert.equal(rolledBack.lastRefresh.message, '已回滚到上一份配置，并热重载生效');
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(h.store.getRevision(id), null);
    assert.equal(rolledBack.profiles[0].canRollback, false);
    assert.equal(h.calls.reload.length, 2);
    assert.equal(h.spawnCalls.length, 1);
    assert.deepEqual(
      yaml.load(fs.readFileSync(h.paths.configPath, 'utf8')).proxies.map((item) => item.name),
      ['HK 01']
    );

    h.store.saveRevision(id, { rawYaml: 'proxies: []', nodeCount: 0, savedAt: 123 });
    await assert.rejects(() => h.service.rollbackProfile(id), /上一份配置已损坏/);
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(h.store.getRevision(id).rawYaml, 'proxies: []');
    h.store.clearRevision(id);

    current = UPDATED_YAML;
    await h.service.refreshProfile(id);
    assert.equal(h.store.getRevision(id).rawYaml, PROFILE_YAML);
    h.options.reloadError = '回滚时热重载失败';
    const restarted = await h.service.rollbackProfile(id);
    assert.equal(restarted.lastRefresh.result, 'rollback');
    assert.equal(restarted.lastRefresh.message, '已回滚到上一份配置，并重启内核生效');
    assert.match(restarted.lastRefresh.hotError, /回滚时热重载失败/);
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(restarted.profiles[0].canRollback, false);
    assert.equal(h.spawnCalls.length, 2);
    assert.equal(h.controllerInfos.length, 2);
  } finally {
    h.cleanup();
  }
});

test('自动更新设置只作用于 URL 订阅，校验间隔、取消旧排期，并在到期时后台刷新', async () => {
  let clock = 1_000_000;
  let current = PROFILE_YAML;
  let fetchCalls = 0;
  const timers = [];
  const h = makeHarness({
    now: () => clock,
    setTimeout: (fn, delay) => {
      timers.push({ fn, delay, cleared: false });
      return timers.length - 1;
    },
    clearTimeout: (id) => {
      if (timers[id]) timers[id].cleared = true;
    },
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response(current);
    },
  });
  const activeTimer = () => timers.filter((item) => !item.cleared).at(-1);
  try {
    const added = await h.service.addProfile({ url: 'https://sub.example/auto' });
    const id = added.activeProfileId;
    const local = await h.service.addProfile({ yaml: PROFILE_YAML });
    const localId = local.profiles.at(-1).id;
    await assert.rejects(
      () => h.service.setProfileAutoUpdate(localId, { enabled: true }),
      /本地 YAML/
    );
    await assert.rejects(
      () => h.service.setProfileAutoUpdate(id, { enabled: true, intervalMinutes: 5 }),
      /自动更新间隔/
    );
    await assert.rejects(
      () => h.service.setProfileAutoUpdate(id, { enabled: true, intervalMinutes: 1.5 }),
      /自动更新间隔/
    );

    const enabled = await h.service.setProfileAutoUpdate(id, { enabled: true });
    let record = enabled.profiles.find((item) => item.id === id).autoUpdate;
    assert.equal(record.enabled, true);
    assert.equal(record.intervalMinutes, 1440);
    assert.equal(record.enabledAt, clock);
    assert.equal(record.nextUpdateAt, clock + 1440 * 60 * 1000);
    assert.equal(activeTimer().delay, 1440 * 60 * 1000);

    const firstTimer = activeTimer();
    const rescheduled = await h.service.setProfileAutoUpdate(id, { intervalMinutes: 30 });
    record = rescheduled.profiles.find((item) => item.id === id).autoUpdate;
    assert.equal(record.intervalMinutes, 30);
    assert.equal(record.enabledAt, clock);
    assert.equal(firstTimer.cleared, true);
    assert.equal(activeTimer().delay, 30 * 60 * 1000);

    clock += 30 * 60 * 1000;
    activeTimer().fn();
    await waitUntil(() => h.store.getSettings().subscriptionAutoUpdate[id]?.lastCheckedAt === clock);
    await waitUntil(() => Boolean(activeTimer() && !activeTimer().cleared));
    record = h.store.getSettings().subscriptionAutoUpdate[id];
    assert.equal(record.lastStatus, 'unchanged');
    assert.equal(record.lastMethod, 'none');
    assert.equal(record.lastCheckedAt, clock);
    assert.equal(h.store.getProfile(id).rawYaml, PROFILE_YAML);
    assert.equal(h.spawnCalls.length, 0);
    const afterUnchanged = activeTimer();
    assert.equal(afterUnchanged.delay, 30 * 60 * 1000);

    current = UPDATED_YAML;
    clock += 30 * 60 * 1000;
    activeTimer().fn();
    await waitUntil(() => h.store.getProfile(id).rawYaml === UPDATED_YAML);
    await waitUntil(() => h.store.getSettings().subscriptionAutoUpdate[id]?.lastStatus === 'updated');
    record = h.store.getSettings().subscriptionAutoUpdate[id];
    assert.equal(record.lastMethod, 'saved');
    assert.equal(record.lastCheckedAt, clock);
    assert.equal(record.lastUpdatedAt, clock);
    assert.equal(activeTimer() !== afterUnchanged, true);
    assert.equal(fetchCalls, 3);

    const pendingTimer = activeTimer();
    const disabled = await h.service.setProfileAutoUpdate(id, { enabled: false });
    record = disabled.profiles.find((item) => item.id === id).autoUpdate;
    assert.equal(record.enabled, false);
    assert.equal(record.enabledAt, 0);
    assert.equal(record.nextUpdateAt, 0);
    assert.equal(pendingTimer.cleared, true);
    clock += 60 * 60 * 1000;
    pendingTimer.fn();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(fetchCalls, 3);

    await h.service.removeProfile(id);
    assert.equal(Object.hasOwn(h.store.getSettings().subscriptionAutoUpdate, id), false);
  } finally {
    h.cleanup();
  }
});

test('单节点测速仅对超时自动重试一次，其他失败直接返回', async () => {
  const h = makeHarness({ delayFailures: [new Error('请求超时'), null] });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();

    const retried = await h.service.testProxy('HK 01');
    assert.equal(retried.delay, 42);
    assert.equal(retried.error, undefined);
    assert.equal(h.calls.delay.length, 2);
    assert.equal(h.calls.select.length, 0);

    h.options.delayFailures = [new Error('timeout'), new Error('timed out')];
    const timedOut = await h.service.testProxy('HK 01');
    assert.equal(timedOut.delay, null);
    assert.equal(timedOut.error, '超时');
    assert.equal(h.calls.delay.length, 4);

    h.options.delayFailures = [new Error('HTTP 502')];
    const failed = await h.service.testProxy('HK 01');
    assert.equal(failed.delay, null);
    assert.equal(failed.error, '失败');
    assert.equal(h.calls.delay.length, 5);
  } finally {
    h.cleanup();
  }
});

test('收藏、最近使用与托盘节点快切按订阅隔离，自动选择不写入最近使用', async () => {
  const groups = [
    { name: 'Auto', type: 'URLTest', now: 'HK 01', all: ['HK 01', 'HK 02', 'HK 03'], selectable: false },
    { name: 'PROXY', type: 'Selector', now: 'HK 01', all: ['HK 01', 'HK 02', 'HK 03', 'DIRECT'], selectable: true },
    { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'REJECT', 'HK 01', 'HK 02', 'HK 03', 'PROXY'], selectable: true },
  ];
  const nodes = {
    'HK 01': { provider: '', delay: 36.4 },
    'HK 02': { provider: '', delay: 52 },
    'HK 03': { provider: '' },
  };
  const h = makeHarness({ proxyGroups: groups, nodes });
  try {
    const first = await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    let snap = h.service.snapshot();
    assert.equal(snap.nodeQuick.group, 'PROXY');
    assert.equal(snap.nodeQuick.current, 'HK 01');
    assert.equal(snap.nodeQuick.total, 3);
    assert.equal(snap.nodeQuick.hidden, 0);
    assert.deepEqual(
      snap.nodeQuick.nodes.map((node) => [node.name, node.current, node.delay, node.favorite, node.recent]),
      [
        ['HK 01', true, 36, false, false],
        ['HK 02', false, 52, false, false],
        ['HK 03', false, null, false, false],
      ]
    );

    await assert.rejects(() => h.service.setNodeFavorite('  ', true), /节点名称不能为空/);
    let next = await h.service.setNodeFavorite('HK 03', true);
    assert.deepEqual(next.nodePreferences.favorites, ['HK 03']);
    assert.deepEqual(next.nodeQuick.nodes.map((node) => node.name), ['HK 03', 'HK 01', 'HK 02']);
    next = await h.service.setNodeFavorite('HK 03', true);
    assert.deepEqual(next.nodePreferences.favorites, ['HK 03']);
    await h.service.setNodeFavorite('HK 02', true);
    next = await h.service.setNodeFavorite('HK 02', true);
    assert.deepEqual(next.nodePreferences.favorites, ['HK 02', 'HK 03']);
    next = await h.service.setNodeFavorite('HK 02', false);
    assert.deepEqual(next.nodePreferences.favorites, ['HK 03']);
    assert.deepEqual(next.nodeQuick.nodes.map((node) => node.name), ['HK 03', 'HK 01', 'HK 02']);

    next = await h.service.selectProxy('PROXY', 'HK 02');
    assert.deepEqual(next.nodePreferences.recent, ['HK 02']);
    assert.equal(next.nodeQuick.current, 'HK 02');
    assert.deepEqual(
      next.nodeQuick.nodes.map((node) => [node.name, node.current, node.favorite, node.recent]),
      [
        ['HK 03', false, true, false],
        ['HK 02', true, false, true],
        ['HK 01', false, false, false],
      ]
    );
    next = await h.service.selectProxy('PROXY', 'HK 03');
    assert.deepEqual(next.nodePreferences.recent, ['HK 03', 'HK 02']);
    assert.equal(next.nodeQuick.nodes.find((node) => node.name === 'HK 03').favorite, true);
    assert.equal(next.nodeQuick.nodes.find((node) => node.name === 'HK 03').recent, true);

    // 重启时回放上次手选节点只应改变当前节点，不能把它重新推到最近使用最前。
    await h.service.stop();
    await h.service.start();
    await h.service.getProxies();
    assert.deepEqual(h.store.getSettings().nodePreferences[first.activeProfileId].recent, ['HK 03', 'HK 02']);
    assert.equal(h.service.snapshot().nodeQuick.current, 'HK 03');

    await h.service.unfixProxy('PROXY');
    assert.deepEqual(h.store.getSettings().nodePreferences[first.activeProfileId].recent, ['HK 03', 'HK 02']);
    const second = await h.service.addProfile({ yaml: PROFILE_YAML });
    const secondId = second.profiles.find((profile) => profile.id !== first.activeProfileId).id;
    await h.service.setActiveProfile(secondId);
    await h.service.getProxies();
    snap = h.service.snapshot();
    assert.deepEqual(snap.nodePreferences, { favorites: [], recent: [] });
    assert.equal(snap.nodeQuick.nodes.every((node) => !node.favorite && !node.recent), true);
    assert.deepEqual(h.store.getSettings().nodePreferences[first.activeProfileId].favorites, ['HK 03']);
  } finally {
    h.cleanup();
  }
});

test('托盘节点快切过滤代理组与策略项，收藏节点优先展示且只列前 24 项', async () => {
  const names = Array.from({ length: 26 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`);
  const groups = [
    { name: 'Auto', type: 'URLTest', now: names[0], all: names, selectable: false },
    { name: 'PROXY', type: 'Selector', now: names[0], all: [...names, 'DIRECT', 'Auto'], selectable: true },
    { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'REJECT', ...names, 'PROXY'], selectable: true },
  ];
  const nodes = Object.fromEntries(names.map((name, index) => [name, { provider: '', delay: 30 + index }]));
  const h = makeHarness({ proxyGroups: groups, nodes });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    let snap = h.service.snapshot();
    assert.equal(snap.nodeQuick.group, 'PROXY');
    assert.equal(snap.nodeQuick.total, 26);
    assert.equal(snap.nodeQuick.nodes.length, 24);
    assert.equal(snap.nodeQuick.hidden, 2);
    assert.equal(snap.nodeQuick.nodes.some((node) => node.name === 'DIRECT' || node.name === 'Auto'), false);

    await h.service.setNodeFavorite(names[25], true);
    snap = h.service.snapshot();
    assert.equal(snap.nodeQuick.nodes[0].name, names[25]);
    assert.equal(snap.nodeQuick.nodes[0].favorite, true);
    assert.equal(snap.nodeQuick.nodes[0].delay, 55);
    assert.equal(snap.nodeQuick.nodes.length, 24);
    assert.equal(snap.nodeQuick.hidden, 2);
    assert.equal(snap.nodeQuick.nodes.some((node) => node.name === names[24]), false);
    assert.equal(snap.nodeQuick.nodes.some((node) => node.name === names[23]), false);
    assert.equal(snap.nodeQuick.nodes.some((node) => node.name === names[22]), true);
  } finally {
    h.cleanup();
  }
});

test('托盘快切优先主组并按原序列出可选代理组，跳过 GLOBAL、自动组与纯策略组', async () => {
  const names = ['N1', 'N2', 'N3'];
  const groups = [
    { name: 'AUTO', type: 'URLTest', now: 'N1', all: names, selectable: false },
    { name: 'PROXY', type: 'Selector', now: 'N1', all: ['N1', 'N2', 'DIRECT'], selectable: true },
    { name: 'GAME', type: 'Selector', now: 'N2', all: ['N2', 'N3', 'AUTO'], selectable: true },
    { name: 'POLICY', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'REJECT'], selectable: true },
    { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'PROXY', 'GAME'], selectable: true },
  ];
  const nodes = {
    N1: { provider: '', delay: 36.4 },
    N2: { provider: '', delay: 52 },
    N3: { provider: '', delay: 68 },
  };
  const h = makeHarness({ proxyGroups: groups, nodes });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    const quick = h.service.snapshot().nodeQuick;
    assert.deepEqual(quick.groups.map((group) => group.group), ['PROXY', 'GAME']);
    assert.equal(quick.group, 'PROXY');
    assert.equal(quick.current, 'N1');
    assert.equal(quick.groups[0].nodes[0].delay, 36);
    assert.deepEqual(
      quick.groups[1].nodes.map((node) => [node.name, node.current, node.delay]),
      [
        ['N2', true, 52],
        ['N3', false, 68],
      ]
    );
  } finally {
    h.cleanup();
  }
});

test('托盘快切最多展示 12 个代理组，主组始终排在第一', async () => {
  const groups = [
    { name: 'AUTO', type: 'URLTest', now: '节点 1', all: ['节点 1', '节点 2'], selectable: false },
    ...Array.from({ length: 14 }, (_, index) => ({
      name: `组${String(index + 1).padStart(2, '0')}`,
      type: 'Selector',
      now: '节点 1',
      all: ['节点 1', '节点 2'],
      selectable: true,
    })),
    { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', '组01'], selectable: true },
  ];
  const h = makeHarness({
    proxyGroups: groups,
    nodes: { '节点 1': { provider: '' }, '节点 2': { provider: '' } },
  });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    const quick = h.service.snapshot().nodeQuick;
    assert.equal(quick.group, '组01');
    assert.equal(quick.groups.length, 12);
    assert.deepEqual(
      quick.groups.map((group) => group.group),
      Array.from({ length: 12 }, (_, index) => `组${String(index + 1).padStart(2, '0')}`)
    );
  } finally {
    h.cleanup();
  }
});

test('托盘刷新节点延迟按指定组测速并写回快照，默认只刷新主组节点', async () => {
  const groups = [
    { name: 'AUTO', type: 'URLTest', now: 'HK 01', all: ['HK 01', 'HK 02', 'G1', 'G2'], selectable: false },
    { name: 'PROXY', type: 'Selector', now: 'HK 01', all: ['HK 01', 'HK 02'], selectable: true },
    { name: 'GAME', type: 'Selector', now: 'G1', all: ['G1', 'G2'], selectable: true },
    { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'PROXY', 'GAME'], selectable: true },
  ];
  const nodes = {
    'HK 01': { provider: '', delay: 11 },
    'HK 02': { provider: '' },
    G1: { provider: '' },
    G2: { provider: '' },
  };
  const h = makeHarness({ proxyGroups: groups, nodes, delayMs: 77 });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    let snap = h.service.snapshot();
    assert.deepEqual(snap.nodeQuick.groups.map((group) => group.group), ['PROXY', 'GAME']);
    assert.deepEqual(
      snap.nodeQuick.groups[1].nodes.map((node) => node.delay),
      [null, null]
    );

    snap = await h.service.refreshNodeDelays('GAME');
    assert.equal(h.calls.delay.length, 2);
    assert.deepEqual(h.calls.delay.map(([name]) => name).sort(), ['G1', 'G2']);
    assert.deepEqual(snap.nodeQuick.groups[1].nodes.map((node) => node.delay), [77, 77]);
    assert.deepEqual(snap.nodeQuick.groups[0].nodes.map((node) => node.delay), [11, null]);

    snap = await h.service.refreshNodeDelays();
    assert.equal(h.calls.delay.length, 4);
    assert.deepEqual(h.calls.delay.slice(2).map(([name]) => name).sort(), ['HK 01', 'HK 02']);
    assert.deepEqual(snap.nodeQuick.groups[0].nodes.map((node) => node.delay), [77, 77]);
    assert.deepEqual(snap.nodeQuick.groups[1].nodes.map((node) => node.delay), [77, 77]);

    await assert.rejects(() => h.service.refreshNodeDelays('UNKNOWN'), /代理组不存在或已变化/);
    await assert.rejects(() => h.service.refreshNodeDelays('GLOBAL'), /代理组不存在或已变化/);
    assert.equal(h.calls.select.length, 0);
  } finally {
    h.cleanup();
  }
});

test('单节点测速写回共享节点缓存，迟到的列表轮询不覆盖，失败会清除旧延迟', async () => {
  const groups = [
    { name: 'PROXY', type: 'Selector', now: 'HK 01', all: ['HK 01', 'HK 02'], selectable: true },
    { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'PROXY'], selectable: true },
  ];
  const nodes = {
    'HK 01': { provider: '', delay: null, testedAt: 0 },
    'HK 02': { provider: '', delay: 10, testedAt: 1 },
  };
  const h = makeHarness({ proxyGroups: groups, nodes, delayMs: 77 });
  try {
    await h.service.addProfile({ yaml: PROFILE_YAML });
    await h.service.start();
    await h.service.getProxies();
    let snap = h.service.snapshot();
    assert.deepEqual(
      snap.nodeQuick.nodes.map((node) => node.delay),
      [null, 10]
    );

    const tested = await h.service.testProxy('HK 01');
    assert.equal(tested.delay, 77);
    snap = h.service.snapshot();
    assert.deepEqual(
      snap.nodeQuick.nodes.map((node) => node.delay),
      [77, 10]
    );
    assert.equal(h.snapshots.at(-1).nodeQuick.nodes[0].delay, 77);

    // 内核 /proxies 还没产生这次测速的历史：迟到的列表轮询不能覆盖为 null。
    await h.service.getProxies();
    snap = h.service.snapshot();
    assert.equal(snap.nodeQuick.nodes[0].delay, 77);
    assert.equal(snap.nodeQuick.nodes[1].delay, 10);

    // 主动测速失败后必须清掉旧延迟，避免继续展示已经过期的成功值。
    h.options.nodes['HK 01'] = { provider: '', delay: 77, testedAt: 1 };
    h.options.delayFailures = [new Error('HTTP 502')];
    const failed = await h.service.testProxy('HK 01');
    assert.equal(failed.delay, null);
    assert.equal(h.service.snapshot().nodeQuick.nodes[0].delay, null);
    await h.service.getProxies();
    assert.equal(h.service.snapshot().nodeQuick.nodes[0].delay, null);

    // 内核后来真的产生了更新的历史时，仍以内核返回的新延迟为准。
    h.options.nodes['HK 01'] = {
      provider: '',
      delay: 63,
      testedAt: Date.now() + 60 * 1000,
    };
    await h.service.getProxies();
    assert.equal(h.service.snapshot().nodeQuick.nodes[0].delay, 63);
  } finally {
    h.cleanup();
  }
});
