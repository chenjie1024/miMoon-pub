// 网络代理编排服务：管理订阅、mihomo 子进程、REST 控制器、系统代理与 TUN 提权。
// 服务不依赖窗口；通过 onChange 广播快照，由入口负责发送给渲染层。

const fs = require('node:fs');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const {
  MODES,
  TUN_STACKS,
  SYSTEM_PROXY_BYPASS,
  SUBSCRIPTION_USER_AGENT,
  SUBSCRIPTION_TIMEOUT_MS,
  MAX_CONFIG_BYTES,
  CORE_VERSION,
  CORE_VERSION_CHECK_INTERVAL_MS,
  NETWORK_DELAY_URL,
  NETWORK_DELAY_TIMEOUT_MS,
  SPEED_TEST_URL,
  SPEED_TEST_TIMEOUT_MS,
  MAX_NODE_RECENT,
  TRAY_QUICK_NODE_LIMIT,
  TRAY_QUICK_GROUP_LIMIT,
} = require('./constants.cjs');
const { createNetworkStore, validMixedPort } = require('./store.cjs');
const { buildRuntimeConfig, parseProfile, safeHttpUrl } = require('./config.cjs');
const { createControllerClient, chooseGlobalTarget } = require('./controller.cjs');
const { createCoreManager } = require('./core.cjs');
const { createSystemProxyAdapter, isBackupApplied } = require('./system-proxy.cjs');
const { isAdmin, writeElevationScripts, launchElevatedLauncher } = require('./elevation.cjs');
const { createTrafficSampler, emptyTrafficSnapshot } = require('./traffic.cjs');
const { measureDownloadSpeed } = require('./speed-test.cjs');
const { parseSubscriptionUsage, describeUsage } = require('./subscription-usage.cjs');
const { evaluateUsageReminder } = require('./usage-reminder.cjs');
const {
  sameProfileContent,
  nextAutoUpdateAt,
  pickDueAutoUpdates,
  nextScheduledAutoUpdate,
  assertAutoInterval,
} = require('./subscription-update.cjs');
const { AUTO_UPDATE_DEFAULT_MINUTES } = require('./constants.cjs');
const { queryExitIp, measureRouteLatency } = require('./ip-info.cjs');
const { compareVersions } = require('./core-release.cjs');

function messageOf(error) {
  return String((error && error.message) || error || '未知错误');
}

function isNewerCoreVersion(latest, current) {
  try {
    return compareVersions(latest, current) > 0;
  } catch {
    return false;
  }
}

const LOCAL_POLICY_NAMES = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'COMPATIBLE', 'PASS', 'PASS-RULE']);
const NODE_DELAY_REFRESH_CONCURRENCY = 6;

function nodePreferencesFor(settings) {
  const current = settings.nodePreferences[settings.activeProfileId] || {};
  return {
    favorites: [...(current.favorites || [])],
    recent: [...(current.recent || [])],
  };
}

// 托盘快切只列真实节点：组名会造成自选循环，内置策略也不是代理线路。
function quickGroupFor(groups, mode) {
  const usable = groups.filter((group) => Array.isArray(group.all) && group.all.length);
  if (!usable.length) return null;
  if (mode === 'global') {
    const global = groups.find((group) => group.name === 'GLOBAL');
    const selected = global && groups.find((group) => group.name === global.now);
    if (selected && selected.selectable && Array.isArray(selected.all) && selected.all.length) {
      return selected;
    }
    if (global && global.selectable && Array.isArray(global.all) && global.all.length) return global;
  }
  return (
    usable.find((group) => group.name !== 'GLOBAL' && group.selectable) ||
    usable.find((group) => group.selectable) ||
    usable[0]
  );
}

function buildQuickGroup(group, groupNames, handle, favorites, recent) {
  const all = [];
  const seen = new Set();
  for (const raw of group.all || []) {
    const name = String(raw || '');
    if (!name || groupNames.has(name) || LOCAL_POLICY_NAMES.has(name) || seen.has(name)) continue;
    seen.add(name);
    all.push(name);
  }
  if (!all.length) return null;
  const ordered = [];
  const add = (name) => {
    if (all.includes(name) && !ordered.includes(name)) ordered.push(name);
  };
  for (const name of all) if (favorites.includes(name)) add(name);
  for (const name of recent) add(name);
  if (group.now) add(group.now);
  for (const name of all) add(name);
  const shown = ordered.slice(0, TRAY_QUICK_NODE_LIMIT);
  return {
    group: group.name,
    current: group.now || '',
    total: all.length,
    hidden: Math.max(0, all.length - shown.length),
    nodes: shown.map((name) => {
      const rawDelay = Number(handle.nodes && handle.nodes[name] && handle.nodes[name].delay);
      return {
        name,
        current: group.now === name,
        delay: Number.isFinite(rawDelay) && rawDelay > 0 ? Math.round(rawDelay) : null,
        favorite: favorites.includes(name),
        recent: recent.includes(name),
      };
    }),
  };
}

function buildNodeQuick(handle, settings, running) {
  if (!running || !handle || handle.profileId !== settings.activeProfileId) return null;
  const groups = Array.isArray(handle.proxyGroups) ? handle.proxyGroups : [];
  const primary = quickGroupFor(groups, settings.mode);
  if (!primary) return null;
  const groupNames = new Set(groups.map((item) => item.name));
  const prefs = settings.nodePreferences[handle.profileId] || {};
  const favorites = Array.isArray(prefs.favorites) ? prefs.favorites : [];
  const recent = Array.isArray(prefs.recent) ? prefs.recent : [];
  const primaryQuick = buildQuickGroup(primary, groupNames, handle, favorites, recent);
  if (!primaryQuick) return null;
  const items = [primaryQuick];
  for (const group of groups) {
    if (items.length >= TRAY_QUICK_GROUP_LIMIT) break;
    if (group === primary || group.name === 'GLOBAL' || !group.selectable) continue;
    if (!Array.isArray(group.all) || !group.all.length) continue;
    const item = buildQuickGroup(group, groupNames, handle, favorites, recent);
    if (item) items.push(item);
  }
  // 顶层字段保持主组，兼容旧消费者；新增 groups 供托盘展示所有可选代理组。
  return { ...primaryQuick, groups: items };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // 环境不支持时退化为无等待。
  }
}

function defaultFindFreePort(preferred = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(preferred, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function fetchSubscription(url, fetchImpl, { usageOnly = false, signal } = {}) {
  const timeout = AbortSignal.timeout(SUBSCRIPTION_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let current = safeHttpUrl(url, '订阅');
  for (let hop = 0; hop <= 4; hop += 1) {
    let response;
    try {
      response = await fetchImpl(current, {
        redirect: 'manual',
        signal: requestSignal,
        headers: { 'User-Agent': SUBSCRIPTION_USER_AGENT, Accept: '*/*' },
      });
    } catch {
      if (timeout.aborted) throw new Error('订阅请求超时，请重试');
      if (signal?.aborted) throw new Error('订阅查询已取消');
      throw new Error('订阅下载失败，请检查网络或订阅地址');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers && response.headers.get && response.headers.get('location');
      await response.body?.cancel?.();
      if (!location) throw new Error('订阅跳转缺少目标地址');
      if (hop === 4) throw new Error('订阅重定向次数过多');
      if (!URL.canParse(location, current)) throw new Error('订阅跳转地址无效');
      current = safeHttpUrl(new URL(location, current).toString(), '订阅跳转');
      continue;
    }
    const usage = parseSubscriptionUsage(response.headers);
    // 部分订阅不支持 HEAD。沿用 GET，在收到响应头后立即停止下载配置。
    if (!response.ok || usageOnly) {
      await response.body?.cancel?.();
      if (!response.ok) throw new Error(`订阅下载失败：HTTP ${response.status}`);
      return { usage };
    }
    const declared = Number(response.headers && response.headers.get && response.headers.get('content-length'));
    if (declared > MAX_CONFIG_BYTES) {
      await response.body?.cancel?.();
      throw new Error('订阅配置超过 4MB 上限');
    }
    const chunks = [];
    let total = 0;
    const reader = response.body && typeof response.body.getReader === 'function' ? response.body.getReader() : null;
    try {
      for (;;) {
        const { done, value } = reader ? await reader.read() : { value: await response.arrayBuffer() };
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > MAX_CONFIG_BYTES) {
          await reader?.cancel();
          break;
        }
        chunks.push(chunk);
        if (!reader) break;
      }
    } catch {
      throw new Error(timeout.aborted ? '订阅请求超时，请重试' : '订阅下载中断，请重试');
    }
    if (total > MAX_CONFIG_BYTES) throw new Error('订阅配置超过 4MB 上限');
    return { rawYaml: Buffer.concat(chunks).toString('utf8'), usage };
  }
  throw new Error('订阅下载失败');
}

function createNetworkService(options = {}) {
  const store = options.store || createNetworkStore(options.db || options.storePath);
  const userDataPath = options.userDataPath;
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const coreManager = options.coreManager || createCoreManager({ userDataPath, fetchImpl });
  const systemProxy = options.systemProxy || createSystemProxyAdapter();
  const controllerFactory = options.controllerFactory || createControllerClient;
  const findFreePort = options.findFreePort || defaultFindFreePort;
  const spawnProcess = options.spawn || spawn;
  const launchElevation = options.launchElevated || launchElevatedLauncher;
  const trafficFactory = options.createTrafficSampler || createTrafficSampler;
  const measureSpeed = options.measureDownloadSpeed || measureDownloadSpeed;
  const lookupIp = options.queryExitIp || queryExitIp;
  const measureLatency = options.measureRouteLatency || measureRouteLatency;
  const timeoutMs = Number(options.readyTimeoutMs) || 20000;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const showUsageNotice = typeof options.showNotice === 'function' ? options.showNotice : () => false;
  const scheduleTimer = typeof options.setTimeout === 'function' ? options.setTimeout : setTimeout;
  const cancelTimer = typeof options.clearTimeout === 'function' ? options.clearTimeout : clearTimeout;
  let admin = options.adminOverride !== undefined ? options.adminOverride === true : isAdmin();
  let status = 'stopped';
  let portConflict = false;
  let runtime = null;
  let lastError = '';
  let lastRefresh = null;
  let autoUpdateTimer = null;
  let busy = false;
  let busyLabel = '';
  let disposed = false;
  let systemProxyActive = false;
  let downloading = false;
  let downloadProgress = 0;
  let downloadTotal = 0;
  let coreError = '';
  let coreDetectedVersion = '';
  let coreLatest = null;
  let coreChecking = false;
  let coreCheckError = '';
  let coreLastCheckedAt = 0;
  let operationChain = Promise.resolve();
  let activeTest = null;
  let activeDelayRefresh = null;
  const usageRequests = new Map();

  function currentSettings() {
    return store.getSettings();
  }

  function activeProfileFor(settings) {
    if (!settings.activeProfileId) return null;
    return store.getProfile(settings.activeProfileId);
  }

  function safeProfiles(settings) {
    return store.listProfiles().map((item) => {
      let sourceHost = '';
      if (item.sourceType === 'url') {
        try {
          sourceHost = new URL(item.sourceUrl).hostname;
        } catch {
          sourceHost = '';
        }
      }
      const loadedCount = runtime?.profileId === item.id ? runtime.loadedCount : null;
      const auto = settings.subscriptionAutoUpdate[item.id] || null;
      const autoUpdate = auto
        ? { ...auto, nextUpdateAt: nextAutoUpdateAt(auto) }
        : {
            enabled: false,
            intervalMinutes: AUTO_UPDATE_DEFAULT_MINUTES,
            enabledAt: 0,
            lastCheckedAt: 0,
            lastUpdatedAt: 0,
            lastStatus: '',
            lastMethod: '',
            lastMessage: '',
            nextUpdateAt: 0,
          };
      return {
        id: item.id,
        name: item.name,
        sourceType: item.sourceType,
        sourceHost,
        nodeCount: loadedCount ?? (item.nodeCount || null),
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        active: item.id === settings.activeProfileId,
        usage: describeUsage(settings.subscriptionUsage[item.id]),
        autoUpdate,
        canRollback: item.hasPrevious === true,
        revisionSavedAt: item.revisionSavedAt || 0,
      };
    });
  }

  function snapshot() {
    const settings = currentSettings();
    const info = coreManager.info();
    const coreVersion = info.installed
      ? String(coreDetectedVersion || info.version || CORE_VERSION)
      : CORE_VERSION;
    return {
      status,
      busy: busy || downloading,
      busyLabel,
      core: {
        installed: info.installed,
        version: coreVersion,
        size: info.size,
        downloading,
        progress: downloadProgress,
        total: downloadTotal,
        error: coreError,
        checking: coreChecking,
        checkError: coreCheckError,
        latestVersion: coreLatest ? coreLatest.version : '',
        updateAvailable: Boolean(
          info.installed && coreLatest && isNewerCoreVersion(coreLatest.version, coreVersion)
        ),
        lastCheckedAt: coreLastCheckedAt,
      },
      profiles: safeProfiles(settings),
      activeProfileId: settings.activeProfileId,
      mode: settings.mode,
      globalTarget: settings.mode === 'global' ? runtime?.globalTarget || '' : '',
      nodePreferences: nodePreferencesFor(settings),
      usageReminder: {
        enabled: settings.usageReminder.enabled,
        thresholdPercent: settings.usageReminder.thresholdPercent,
        expireDays: settings.usageReminder.expireDays,
      },
      nodeQuick: buildNodeQuick(runtime, settings, status === 'running'),
      mixedPort: settings.mixedPort,
      portConflict,
      systemProxy: settings.systemProxy,
      systemProxyActive,
      tun: {
        enabled: settings.tunEnabled,
        active: Boolean(runtime && runtime.effectiveTun),
        stack: settings.tunStack,
        admin,
        pending: settings.tunEnabled && !admin && !(runtime && runtime.effectiveTun),
      },
      runningPort: status === 'running' && runtime ? runtime.ports.mixedPort : 0,
      routeVersion: runtime ? runtime.routeVersion : 0,
      traffic: runtime && runtime.traffic ? runtime.traffic.snapshot() : emptyTrafficSnapshot(),
      lastRefresh,
      lastError: lastError,
    };
  }

  function emit() {
    if (disposed) return;
    try {
      onChange(snapshot());
    } catch (error) {
      console.error('network state callback failed', error);
    }
  }

  function publishTraffic(traffic) {
    if (disposed || typeof options.onTraffic !== 'function') return;
    try {
      options.onTraffic(traffic);
    } catch (error) {
      console.error('network traffic callback failed', error);
    }
  }

  function startTrafficSampler(handle, secret) {
    // 只有入口显式传入 onTraffic 时才启动采样器；单元测试不必建立真实 WebSocket。
    if (typeof options.onTraffic !== 'function') return;
    try {
      const sampler = trafficFactory({
        host: '127.0.0.1',
        port: handle.ports.controllerPort,
        secret,
        onSnapshot: (traffic) => {
          if (disposed || runtime !== handle) return;
          publishTraffic(traffic);
        },
      });
      handle.traffic = sampler;
      sampler.start();
    } catch (error) {
      console.warn('start network traffic sampler failed', error && error.message);
    }
  }

  function stopTrafficSampler(handle) {
    if (!handle || !handle.traffic) return;
    try {
      handle.traffic.stop();
    } catch {}
    handle.traffic = null;
  }

  function cancelNetworkTest(handle) {
    handle?.diagnostics.abort();
    if (activeTest === handle?.diagnostics.signal) activeTest = null;
  }

  function changeRoute(handle) {
    cancelNetworkTest(handle);
    handle.diagnostics = new AbortController();
    handle.routeVersion += 1;
  }

  function enqueue(label, task) {
    if (disposed) return Promise.reject(new Error('网络代理服务已关闭'));
    const run = operationChain.then(async () => {
      if (disposed) throw new Error('网络代理服务已关闭');
      busy = true;
      busyLabel = label;
      lastError = '';
      emit();
      let failure = null;
      try {
        await task();
      } catch (error) {
        lastError = messageOf(error);
        failure = error instanceof Error ? error : new Error(lastError);
      } finally {
        busy = false;
        busyLabel = '';
        emit();
      }
      if (failure) throw failure;
      // task 内部调用 snapshot() 时 busy 仍为 true；必须等 finally 清理后再返回，
      // 否则渲染层收到的返回值会把刚结束的忙碌态写回去，导致按钮永久禁用。
      return snapshot();
    });
    operationChain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  function logDetail(max = 320) {
    const logs = coreManager.readLogs(4000);
    const text = `${logs.stderr || ''}\n${logs.stdout || ''}`.trim();
    if (!text) return '';
    return text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-2)
      .join(' · ')
      .slice(0, max);
  }

  function clearSystemProxyRecord() {
    store.saveSettings({ systemProxy: false, proxyBackup: null });
    systemProxyActive = false;
  }

  function restoreOwnedProxy(backup, rollback = false) {
    const actual = systemProxy.snapshot();
    if (!isBackupApplied(backup, actual)) {
      // applyProxy 先写启用标志。若第二步写地址失败，只有原地址未变时才撤销第一步。
      if (rollback && actual.ProxyEnable.value === '1' && backup.ProxyEnable.value !== '1' &&
          actual.ProxyServer.exists === backup.ProxyServer.exists && actual.ProxyServer.value === backup.ProxyServer.value) {
        systemProxy.restoreProxy({ ProxyEnable: backup.ProxyEnable });
      }
      return;
    }
    const restore = { ProxyEnable: backup.ProxyEnable, ProxyServer: backup.ProxyServer };
    if (actual.ProxyOverride?.exists && actual.ProxyOverride.value === backup.applied.ProxyOverride) {
      restore.ProxyOverride = backup.ProxyOverride;
    }
    systemProxy.restoreProxy(restore);
  }

  function markSystemProxyApplied(settings, handle) {
    const actual = systemProxy.snapshot();
    const owned = isBackupApplied(settings.proxyBackup, actual);
    // 切订阅或 TUN 重启沿用本次端口。外部程序已接管时不抢回，绕过列表也不重复写。
    if (systemProxyActive) {
      if (!owned) clearSystemProxyRecord();
      return;
    }
    const backup = owned ? settings.proxyBackup : actual;
    const applied = {
      ProxyEnable: 1,
      ProxyServer: `127.0.0.1:${handle.ports.mixedPort}`,
      ProxyOverride: SYSTEM_PROXY_BYPASS,
    };
    try {
      systemProxy.applyProxy(handle.ports.mixedPort, SYSTEM_PROXY_BYPASS);
      store.saveSettings({ systemProxy: true, proxyBackup: { ...backup, applied } });
    } catch (error) {
      try {
        restoreOwnedProxy({ ...actual, applied }, true);
      } catch (restoreError) {
        store.saveSettings({ systemProxy: false, proxyBackup: { ...backup, applied } });
        throw new Error(`设置系统代理失败：${messageOf(error)}；回滚失败：${messageOf(restoreError)}`);
      }
      throw new Error(`设置系统代理失败：${messageOf(error)}`);
    }
    systemProxyActive = true;
  }

  function restoreSystemProxyToDisabled() {
    const { proxyBackup: backup, systemProxy: enabled } = currentSettings();
    try {
      if (backup) restoreOwnedProxy(backup);
      if (enabled || backup || systemProxyActive) clearSystemProxyRecord();
      return { ok: true };
    } catch (error) {
      // 已停止时只保留恢复记录，避免下次启动把上次的接管意图带到新端口。
      if (!runtime) {
        systemProxyActive = false;
        if (enabled) store.saveSettings({ systemProxy: false });
      }
      return { ok: false, message: messageOf(error) };
    }
  }

  async function chooseMixedPort(preferred) {
    portConflict = false;
    try {
      return await findFreePort(preferred);
    } catch (error) {
      if (preferred && ['EADDRINUSE', 'EACCES'].includes(error.code)) {
        portConflict = true;
        throw new Error(`混合端口 ${preferred} 已被占用或被系统保留，请更换端口后重试。`);
      }
      throw new Error(`检查混合端口失败：${messageOf(error)}`);
    }
  }

  async function findInternalPort(...excluded) {
    for (let i = 0; i < 5; i++) {
      const port = await findFreePort();
      if (!excluded.includes(port)) return port;
    }
    throw new Error('无法分配独立的控制器或 DNS 端口，请重试');
  }

  async function verifyMixedPort(handle) {
    const expected = handle.ports.mixedPort;
    let config;
    try {
      config = await handle.controller.getConfigs();
    } catch (error) {
      throw new Error(`无法确认内核混合端口 ${expected}：${messageOf(error)}`);
    }
    if (handle !== runtime || handle.exitInfo) throw new Error('内核已退出，无法确认混合端口');
    if (!expected || config?.['mixed-port'] !== expected) {
      portConflict = true;
      throw new Error(`内核未确认监听混合端口 ${expected}，请检查端口占用或更换端口。`);
    }
  }

  async function waitForController(handle) {
    const deadline = Date.now() + (handle.elevated ? Math.max(timeoutMs, 25000) : timeoutMs);
    for (;;) {
      if (handle.spawnError) throw new Error(`mihomo 内核无法启动：${messageOf(handle.spawnError)}`);
      if (handle.exitInfo) {
        const code = handle.exitInfo.code;
        const detail = logDetail();
        throw new Error(`mihomo 内核提前退出${code == null ? '' : `（${code}）`}${detail ? `：${detail}` : ''}`);
      }
      try {
        await handle.controller.version();
        return;
      } catch {}
      if (Date.now() > deadline) {
        const detail = logDetail();
        throw new Error(`mihomo 内核启动超时${detail ? `：${detail}` : '，请检查端口占用或配置'}`);
      }
      await sleep(200);
    }
  }

  async function waitChildExit(child, waitMs) {
    if (!child || child.exitCode !== null || child.signalCode) return true;
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        child.removeListener('exit', onExit);
        resolve(value);
      };
      const onExit = () => finish(true);
      const timer = setTimeout(() => finish(false), waitMs);
      child.once('exit', onExit);
    });
  }

  function onRuntimeExit(handle, code, signal) {
    handle.exitInfo = { code, signal };
    if (handle.stopping || runtime !== handle) return;
    if (status === 'starting') return;
    cancelNetworkTest(handle);
    stopTrafficSampler(handle);
    runtime = null;
    status = 'error';
    lastError = `mihomo 内核意外退出${code == null ? '' : `（${code}）`}`;
    const result = restoreSystemProxyToDisabled();
    if (!result.ok) lastError += `；恢复系统代理失败：${result.message}`;
    emit();
  }

  function spawnDirectRuntime(handle) {
    const paths = coreManager.paths;
    fs.writeFileSync(paths.logPath, '');
    fs.writeFileSync(paths.errorLogPath, '');
    const outFd = fs.openSync(paths.logPath, 'a');
    const errFd = fs.openSync(paths.errorLogPath, 'a');
    let child;
    try {
      child = spawnProcess(paths.exePath, ['-d', paths.runtimeDir, '-f', paths.configPath], {
        cwd: paths.runtimeDir,
        windowsHide: true,
        stdio: ['ignore', outFd, errFd],
      });
    } finally {
      try {
        fs.closeSync(outFd);
      } catch {}
      try {
        fs.closeSync(errFd);
      } catch {}
    }
    handle.child = child;
    handle.pid = child.pid || null;
    handle.elevated = false;
    child.once('error', (error) => {
      handle.spawnError = error;
    });
    child.once('exit', (code, signal) => onRuntimeExit(handle, code, signal));
  }

  async function ensureGlobalSelection(handle, settings) {
    const proxies = await getProxies();
    if (proxies.error) throw new Error(`无法确认全局线路：${proxies.error}`);
    const saved = settings.selections[handle.profileId]?.GLOBAL;
    const target = chooseGlobalTarget(proxies, saved, handle.defaultPolicy);
    if (target !== handle.globalTarget) {
      await handle.controller.selectProxy('GLOBAL', target);
      handle.globalTarget = target;
    }
  }

  // 启动与热重载后都靠同一份已保存的选择恢复线路，避免两条路径的规则逐渐分叉。
  async function replayRuntimeSelections(handle, settings) {
    for (const [group, name] of Object.entries(settings.selections[handle.profileId] || {})) {
      if (group === 'GLOBAL' && settings.mode === 'global') continue;
      try {
        await handle.controller.selectProxy(group, name);
      } catch (error) {
        if (handle.exitInfo) throw error;
        console.warn('network proxy selection could not be restored', messageOf(error));
      }
    }
    if (settings.mode === 'global') await ensureGlobalSelection(handle, settings);
    else if (handle.providerNames.size) await getProxies();
  }

  function runtimeConfigFor(handle, rawYaml, settings) {
    return buildRuntimeConfig(rawYaml, {
      profileId: handle.profileId,
      mixedPort: handle.ports.mixedPort,
      controllerPort: handle.ports.controllerPort,
      dnsPort: handle.ports.dnsPort,
      secret: handle.secret,
      mode: settings.mode,
      tunStack: settings.tunStack,
      tunEnabled: handle.effectiveTun,
    });
  }

  // 热重载成功后 mihomo 会按新配置重建组，必须同步服务对组/提供者的认知。
  function adoptBuiltRuntime(handle, built) {
    handle.providerNames = new Set(Object.keys(built.config['proxy-providers'] || {}));
    handle.staticCount = built.summary.proxyCount;
    handle.loadedCount = null;
      handle.defaultPolicy = built.config.rules
      .find((rule) => /^(MATCH|FINAL)\s*,/i.test(rule))
      ?.split(',')[1]
      .trim();
    handle.globalTarget = '';
    handle.proxyGroups = null;
  }

  // 原地热重载：先写临时文件再原子替换，随后让 mihomo 从磁盘重新加载配置。
  async function hotReloadRuntime(handle, rawYaml) {
    const built = runtimeConfigFor(handle, rawYaml, currentSettings());
    const paths = coreManager.paths;
    const tempPath = `${paths.configPath}.reload-${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tempPath, built.text, 'utf8');
    try {
      fs.renameSync(tempPath, paths.configPath);
    } catch (error) {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {}
      throw error;
    }
    await handle.controller.reloadConfig(paths.configPath);
    adoptBuiltRuntime(handle, built);
    changeRoute(handle);
    await replayRuntimeSelections(handle, currentSettings());
    await verifyMixedPort(handle);
    return built;
  }

  async function startRuntimeLocked(settings, opts = {}) {
    if (runtime) return;
    if (!coreManager.info().installed) throw new Error('尚未下载 mihomo 内核，请先下载内核');
    const profile = activeProfileFor(settings);
    if (!profile) throw new Error('请先添加并启用一份订阅配置');
    const allowElevation = opts.allowElevation !== false;
    const wantsTun = settings.tunEnabled && admin;
    const needsElevation = settings.tunEnabled && !admin && allowElevation;
    const effectiveTun = wantsTun || needsElevation;
    const mixedPort = await chooseMixedPort(opts.mixedPort ?? settings.mixedPort);
    const controllerPort = await findInternalPort(mixedPort);
    const dnsPort = await findInternalPort(mixedPort, controllerPort);
    const secret = crypto.randomBytes(18).toString('hex');
    const built = buildRuntimeConfig(profile.rawYaml, {
      profileId: profile.id,
      mixedPort,
      controllerPort,
      dnsPort,
      secret,
      mode: settings.mode,
      tunStack: settings.tunStack,
      tunEnabled: effectiveTun,
    });
    coreManager.ensureDirs();
    const paths = coreManager.paths;
    fs.writeFileSync(paths.configPath, built.text, 'utf8');
    fs.writeFileSync(paths.logPath, '');
    fs.writeFileSync(paths.errorLogPath, '');
    for (const file of [paths.pidFile, paths.stopFile, paths.elevationErrorPath]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {}
    }
    const controller = controllerFactory({ host: '127.0.0.1', port: controllerPort, secret });
    const handle = {
      controller,
      secret,
      diagnostics: new AbortController(),
      routeVersion: 0,
      ports: { mixedPort, controllerPort, dnsPort },
      effectiveTun,
      elevated: false,
      launcherStarted: false,
      child: null,
      pid: null,
      stopping: false,
      exitInfo: null,
      spawnError: null,
      profileId: profile.id,
      providerNames: new Set(Object.keys(built.config['proxy-providers'] || {})),
      staticCount: built.summary.proxyCount,
      proxyGroups: null,
      defaultPolicy: built.config.rules.find((rule) => /^(MATCH|FINAL)\s*,/i.test(rule))?.split(',')[1].trim(),
    };
    runtime = handle;
    status = 'starting';
    emit();
    try {
      if (needsElevation) {
        handle.elevated = true;
        const scripts = writeElevationScripts({
          exePath: paths.exePath,
          runtimeDir: paths.runtimeDir,
          configPath: paths.configPath,
          logPath: paths.logPath,
          errorFile: paths.errorLogPath,
          elevationErrorFile: paths.elevationErrorPath,
          pidFile: paths.pidFile,
          stopFile: paths.stopFile,
          helperPath: paths.helperPath,
          launcherPath: paths.launcherPath,
          parentPid: process.pid,
        });
        try {
          await launchElevation(scripts.launcherPath, { timeoutMs: 45000 });
          handle.launcherStarted = true;
        } catch (error) {
          const elevationDetail = coreManager.readElevationError();
          throw new Error(elevationDetail || messageOf(error));
        }
        // helper 的 PID 文件在 mihomo 拉起后立即写入；实际 PID 供展示和排查。
        await waitForController(handle);
        try {
          handle.pid = Number(fs.readFileSync(paths.pidFile, 'utf8').trim()) || null;
        } catch {}
      } else {
        spawnDirectRuntime(handle);
        await waitForController(handle);
      }
      // 回放后再广播运行态，避免窗口在旧选择上开始测试。
      await replayRuntimeSelections(handle, settings);
      // 控制器就绪并不代表 mixed-port 绑定成功，预检后仍可能被其他进程抢占。
      await verifyMixedPort(handle);
      if (settings.systemProxy) markSystemProxyApplied(settings, handle);
      status = 'running';
      emit();
      startTrafficSampler(handle, secret);
    } catch (error) {
      cancelNetworkTest(handle);
      stopTrafficSampler(handle);
      if (runtime === handle) runtime = null;
      handle.stopping = true;
      await cleanupHandle(handle, { live: true });
      status = 'error';
      lastError = messageOf(error);
      emit();
      throw error;
    }
  }

  async function cleanupHandle(handle, opts = {}) {
    if (!handle) return;
    handle.stopping = true;
    if (handle.elevated) {
      const paths = coreManager.paths;
      if (handle.launcherStarted || opts.live) {
        try {
          fs.writeFileSync(paths.stopFile, '1', 'utf8');
        } catch {}
        const deadline = Date.now() + 6000;
        while (Date.now() < deadline && fs.existsSync(paths.pidFile)) await sleep(150);
      }
      try {
        fs.rmSync(paths.stopFile, { force: true });
        fs.rmSync(paths.pidFile, { force: true });
      } catch {}
      return;
    }
    const child = handle.child;
    if (!child) return;
    if (child.exitCode !== null || child.signalCode) return;
    try {
      child.kill();
    } catch {}
    const exited = await waitChildExit(child, 2500);
    if (!exited) {
      try {
        child.kill('SIGKILL');
      } catch {}
      await waitChildExit(child, 1000);
    }
  }

  async function stopRuntimeLocked(opts = {}) {
    const handle = runtime;
    if (handle) {
      cancelNetworkTest(handle);
      stopTrafficSampler(handle);
      runtime = null;
      handle.stopping = true;
      status = 'stopping';
      emit();
      if (handle.effectiveTun) {
        try {
          await handle.controller.patchConfigs({ tun: { enable: false } });
        } catch {}
      }
      await cleanupHandle(handle, { live: true });
    }
    if (opts.restoreProxy) {
      const result = restoreSystemProxyToDisabled();
      if (!result.ok) lastError = `服务已停止，但恢复系统代理失败：${result.message}`;
    }
    status = opts.nextStatus || 'stopped';
    emit();
  }

  // 修改影响运行配置的设置：保存 → 重启 → 失败时回滚并尝试恢复旧配置。
  async function applySettingWithRestart(patch, rollbackFn) {
    const before = currentSettings();
    const wasUsingTun = Boolean(runtime && runtime.effectiveTun);
    store.saveSettings(patch);
    if (!runtime) {
      emit();
      return;
    }
    const mixedPort = runtime.ports.mixedPort;
    await stopRuntimeLocked({ restoreProxy: false, nextStatus: 'starting' });
    try {
      await startRuntimeLocked(currentSettings(), { allowElevation: true, mixedPort });
    } catch (error) {
      try {
        if (rollbackFn) rollbackFn(before);
        else store.saveSettings(before);
      } catch {}
      let rolledBack = false;
      // 先按旧运行态恢复：原本没有生效 TUN 时不重复弹 UAC，原本已提权则允许重新授权，失败再退化为普通权限。
      const allowElevation = wasUsingTun;
      try {
        await startRuntimeLocked(currentSettings(), { allowElevation, mixedPort });
        rolledBack = Boolean(runtime);
      } catch {
        if (allowElevation) {
          try {
            await startRuntimeLocked(currentSettings(), { allowElevation: false, mixedPort });
            rolledBack = Boolean(runtime);
          } catch {}
        }
      }
      if (!rolledBack) {
        status = 'error';
        const result = restoreSystemProxyToDisabled();
        if (!result.ok) throw new Error(`${messageOf(error)}；恢复系统代理失败：${result.message}`);
      }
      throw error;
    }
  }

  function requireRuntime() {
    if (!runtime || status !== 'running') throw new Error('网络代理服务尚未启动');
    return runtime;
  }

  async function start(useFreePort) {
    if (runtime) return;
    const settings = currentSettings();
    const mixedPort = useFreePort === true ? 0 : settings.mixedPort;
    await startRuntimeLocked(settings, { mixedPort });
  }

  async function stop() {
    await stopRuntimeLocked({ restoreProxy: true, nextStatus: 'stopped' });
    // 停掉内核后 TUN 已随进程消失，不能把开关留成“已开启但等待启动”。
    store.saveSettings({ tunEnabled: false });
    return snapshot();
  }

  async function bootstrap() {
    if (options.adminOverride === undefined) admin = isAdmin();
    const settings = currentSettings();
    if (settings.activeProfileId && !store.getProfile(settings.activeProfileId)) {
      store.saveSettings({ activeProfileId: '' });
    }
    // 启动时只修复上次异常退出留下的系统代理，不在用户没有开启代理时自动启动内核。
    const result = restoreSystemProxyToDisabled();
    store.saveSettings({ systemProxy: false, tunEnabled: false });
    systemProxyActive = false;
    if (!result.ok) {
      status = 'error';
      lastError = `恢复上次的系统代理失败：${result.message}`;
    }
    emit();
    for (const [id, usage] of Object.entries(currentSettings().subscriptionUsage)) {
      checkUsageReminder(id, usage);
    }
    scheduleAutoUpdates();
  }

  async function addProfile(input = {}) {
    const hasYaml = typeof input.yaml === 'string' && input.yaml.trim();
    if (!hasYaml && !(typeof input.url === 'string' && input.url.trim())) {
      throw new Error('请粘贴 Clash / Mihomo YAML 配置，或填写订阅地址');
    }
    let rawYaml = hasYaml ? input.yaml : '';
    let usage = null;
    let sourceUrl = '';
    let sourceType = 'yaml';
    let derivedName = '';
    if (!hasYaml) {
      sourceUrl = safeHttpUrl(input.url.trim(), '订阅');
      sourceType = 'url';
      try {
        derivedName = new URL(sourceUrl).hostname;
      } catch {
        derivedName = '';
      }
      ({ rawYaml, usage } = await fetchSubscription(sourceUrl, fetchImpl));
    }
    const parsed = parseProfile(rawYaml);
    if (coreManager.info().installed && typeof coreManager.validateConfig === 'function') {
      await coreManager.validateConfig(rawYaml);
    }
    const name = String(input.name || '').trim().slice(0, 80) || derivedName || `订阅 ${store.countProfiles() + 1}`;
    const now = Date.now();
    const record = store.addProfile({
      id: crypto.randomUUID(),
      name,
      sourceType,
      sourceUrl,
      rawYaml,
      nodeCount: parsed.summary.proxyCount,
      createdAt: now,
      updatedAt: now,
    });
    const settings = currentSettings();
    if (!settings.activeProfileId || usage) {
      const saved = store.saveSettings({
        activeProfileId: settings.activeProfileId || record.id,
        subscriptionUsage: { ...settings.subscriptionUsage, [record.id]: usage },
      });
      if (usage) checkUsageReminder(record.id, saved.subscriptionUsage[record.id]);
    }
    emit();
    return snapshot();
  }

  function onlineProfile(profileId) {
    const profile = store.getProfile(profileId);
    if (!profile) throw new Error('订阅不存在');
    if (profile.sourceType !== 'url' || !profile.sourceUrl) throw new Error('手动 YAML 配置无法在线刷新');
    return profile;
  }

  function saveUsage(id, usage) {
    const saved = store.saveSettings({
      subscriptionUsage: { ...currentSettings().subscriptionUsage, [id]: usage },
    });
    checkUsageReminder(id, saved.subscriptionUsage[id]);
  }

  // 已提醒条件保存在设置里；只有通知确实展示成功才写入，避免通知队列忙时永久漏提醒。
  function checkUsageReminder(profileId, usage) {
    const settings = currentSettings();
    const reminder = settings.usageReminder;
    if (!reminder.enabled || !usage) return;
    const profile = store.getProfile(profileId);
    if (!profile) return;
    const plan = evaluateUsageReminder(reminder, profile, usage, now());
    const previous = reminder.notified[profileId] || {};
    const next = {};
    let changed = false;
    for (const kind of ['low', 'expire']) {
      const target = plan.state[kind];
      if (!target) {
        if (previous[kind]) changed = true;
        continue;
      }
      if (previous[kind] === target) {
        next[kind] = target;
        continue;
      }
      let shown = false;
      try {
        shown =
          showUsageNotice({
            id: `network-reminder-${profileId}-${kind}-${now()}`,
            type: 'network',
            message: plan.messages[kind],
            autoDismissMs: 7000,
            noticeSide: 'right',
          }) === true;
      } catch (error) {
        console.error('show network usage reminder failed', error);
      }
      if (shown) {
        next[kind] = target;
        changed = true;
      } else if (previous[kind]) {
        next[kind] = previous[kind];
      }
    }
    if (!changed) return;
    const notified = { ...reminder.notified };
    if (next.low || next.expire) notified[profileId] = next;
    else delete notified[profileId];
    store.saveSettings({ usageReminder: { ...reminder, notified } });
  }

  function setUsageReminder(patch = {}) {
    const current = currentSettings().usageReminder;
    const next = { ...current };
    if (patch.enabled !== undefined) next.enabled = patch.enabled === true;
    if (patch.thresholdPercent !== undefined) next.thresholdPercent = Number(patch.thresholdPercent);
    if (patch.expireDays !== undefined) next.expireDays = Number(patch.expireDays);
    // 关闭或重新启用都清空已提醒状态，重新启用后才能再次提醒当前已满足的条件。
    if (!next.enabled || current.enabled !== next.enabled) next.notified = {};
    store.saveSettings({ usageReminder: next });
    const saved = currentSettings().usageReminder;
    if (saved.enabled) {
      for (const [id, usage] of Object.entries(currentSettings().subscriptionUsage)) {
        checkUsageReminder(id, usage);
      }
    }
    emit();
    return snapshot();
  }

  // 自动更新记录随首次启用创建；手动刷新只更新已有记录，不让普通订阅平白多出字段。
  function setAutoRecord(profileId, patch) {
    const settings = currentSettings();
    const current = settings.subscriptionAutoUpdate[profileId];
    if (!current) return false;
    store.saveSettings({
      subscriptionAutoUpdate: {
        ...settings.subscriptionAutoUpdate,
        [profileId]: { ...current, ...patch },
      },
    });
    return true;
  }

  function scheduleAutoUpdates() {
    if (autoUpdateTimer !== null) {
      cancelTimer(autoUpdateTimer);
      autoUpdateTimer = null;
    }
    if (disposed) return;
    let next = null;
    try {
      next = nextScheduledAutoUpdate(store.listProfiles(), currentSettings());
    } catch (error) {
      console.error('schedule subscription auto updates failed', error);
      return;
    }
    if (!next) return;
    const delay = Math.max(1000, next.dueAt - now());
    autoUpdateTimer = scheduleTimer(() => {
      autoUpdateTimer = null;
      runAutoUpdates();
    }, delay);
    if (autoUpdateTimer && typeof autoUpdateTimer.unref === 'function') autoUpdateTimer.unref();
  }

  function runAutoUpdates() {
    if (disposed) return;
    let due = [];
    try {
      due = pickDueAutoUpdates(store.listProfiles(), currentSettings(), now());
    } catch (error) {
      console.error('read due subscription auto updates failed', error);
      return;
    }
    if (!due.length) {
      scheduleAutoUpdates();
      return;
    }
    // 到期任务依次入队，避免同时更新多份订阅时互相争抢重启与设置写入。
    let chain = Promise.resolve();
    for (const { profileId } of due) {
      chain = chain
        .then(() => enqueue('正在自动更新订阅', () => refreshProfile(profileId, { automatic: true })))
        .catch(() => {});
    }
    chain.then(scheduleAutoUpdates, scheduleAutoUpdates);
  }

  async function queryUsage(profileId) {
    const profile = onlineProfile(profileId);
    if (usageRequests.has(profileId)) throw new Error('正在查询该订阅的流量');
    const controller = new AbortController();
    usageRequests.set(profileId, controller);
    try {
      const { usage } = await fetchSubscription(profile.sourceUrl, fetchImpl, {
        usageOnly: true,
        signal: controller.signal,
      });
      if (controller.signal.aborted || store.getProfile(profileId)?.updatedAt !== profile.updatedAt) {
        throw new Error('订阅已变更，请重新查询');
      }
      saveUsage(profileId, usage);
      emit();
      return snapshot();
    } finally {
      usageRequests.delete(profileId);
    }
  }

  async function refreshProfile(profileId, refreshOptions = {}) {
    const automatic = refreshOptions.automatic === true;
    const profile = onlineProfile(profileId);
    if (automatic) {
      const record = currentSettings().subscriptionAutoUpdate[profile.id];
      if (!record || record.enabled !== true) return snapshot();
    }
    usageRequests.get(profileId)?.abort();
    try {
      const { rawYaml, usage } = await fetchSubscription(profile.sourceUrl, fetchImpl);
      const checkedAt = now();
      // 下载期间队列阻止其它写操作；这里再确认一次，防止订阅被外部状态变化后继续落盘。
      const latest = onlineProfile(profile.id);
      if (sameProfileContent(latest.rawYaml, rawYaml)) {
        saveUsage(latest.id, usage);
        setAutoRecord(latest.id, {
          lastCheckedAt: checkedAt,
          lastStatus: 'unchanged',
          lastMethod: 'none',
          lastMessage: '订阅内容无变化，已跳过校验与内核重启',
        });
        lastRefresh = {
          profileId: latest.id,
          at: checkedAt,
          result: 'unchanged',
          message: '订阅内容无变化，已保留当前运行状态',
        };
        emit();
        return snapshot();
      }
      const parsed = parseProfile(rawYaml);
      if (coreManager.info().installed && typeof coreManager.validateConfig === 'function') {
        await coreManager.validateConfig(rawYaml);
      }
      const target = onlineProfile(latest.id);
      const previous = { rawYaml: target.rawYaml, nodeCount: target.nodeCount };
      const previousRevision =
        typeof store.getRevision === 'function' ? store.getRevision(target.id) : null;
      if (typeof store.saveRevision === 'function') {
        store.saveRevision(target.id, {
          rawYaml: previous.rawYaml,
          nodeCount: previous.nodeCount,
          savedAt: checkedAt,
        });
      }
      store.updateProfile(target.id, { rawYaml, nodeCount: parsed.summary.proxyCount });
      saveUsage(target.id, usage);
      const handle = runtime && runtime.profileId === target.id ? runtime : null;
      if (handle) {
        let hotError = '';
        try {
          await hotReloadRuntime(handle, rawYaml);
          setAutoRecord(target.id, {
            lastCheckedAt: checkedAt,
            lastUpdatedAt: checkedAt,
            lastStatus: 'updated',
            lastMethod: 'hot',
            lastMessage: '已通过热重载生效',
          });
          lastRefresh = {
            profileId: target.id,
            at: checkedAt,
            result: 'hot',
            message: '订阅已更新，已通过内核热重载生效',
          };
          emit();
          return snapshot();
        } catch (error) {
          hotError = messageOf(error);
        }
        if (runtime === handle) {
          try {
            await applySettingWithRestart({}, () => {
              store.updateProfile(target.id, previous);
            });
          } catch (error) {
            try {
              if (previousRevision && typeof store.saveRevision === 'function') {
                store.saveRevision(target.id, previousRevision);
              } else if (typeof store.clearRevision === 'function') {
                store.clearRevision(target.id);
              }
            } catch {}
            throw error;
          }
          setAutoRecord(target.id, {
            lastCheckedAt: checkedAt,
            lastUpdatedAt: checkedAt,
            lastStatus: 'updated',
            lastMethod: 'restart',
            lastMessage: '热重载未生效，已重启内核生效',
          });
          lastRefresh = {
            profileId: target.id,
            at: checkedAt,
            result: 'restart',
            message: '订阅已更新，热重载未生效，已重启内核生效',
            hotError,
          };
          emit();
          return snapshot();
        }
        // 热重载期间内核已自行退出：配置已保存，但不能声称重启成功。
        setAutoRecord(target.id, {
          lastCheckedAt: checkedAt,
          lastUpdatedAt: checkedAt,
          lastStatus: 'updated',
          lastMethod: 'saved',
          lastMessage: '订阅已更新并保存；内核已停止，下次启动生效',
        });
        lastRefresh = {
          profileId: target.id,
          at: checkedAt,
          result: 'saved',
          message: '订阅已更新并保存；内核已停止，下次启动生效',
        };
        emit();
        return snapshot();
      }
      setAutoRecord(target.id, {
        lastCheckedAt: checkedAt,
        lastUpdatedAt: checkedAt,
        lastStatus: 'updated',
        lastMethod: 'saved',
        lastMessage: '订阅已更新并保存，下次启动生效',
      });
      lastRefresh = {
        profileId: target.id,
        at: checkedAt,
        result: 'saved',
        message: '订阅已更新并保存，下次启动生效',
      };
      emit();
      return snapshot();
    } catch (error) {
      const finishedAt = now();
      const message = messageOf(error);
      setAutoRecord(profile.id, {
        lastCheckedAt: finishedAt,
        lastStatus: 'error',
        lastMethod: 'none',
        lastMessage: message,
      });
      lastRefresh = { profileId: profile.id, at: finishedAt, result: 'error', message };
      emit();
      throw error;
    }
  }

  async function rollbackProfile(profileId) {
    const id = String(profileId || '');
    const profile = id ? store.getProfile(id) : null;
    if (!profile) throw new Error('订阅不存在');
    const revision = typeof store.getRevision === 'function' ? store.getRevision(profile.id) : null;
    if (!revision) throw new Error('没有可回滚的上一份配置');
    let parsed;
    try {
      parsed = parseProfile(revision.rawYaml);
    } catch (error) {
      throw new Error(`上一份配置已损坏，无法回滚：${messageOf(error)}`);
    }
    if (coreManager.info().installed && typeof coreManager.validateConfig === 'function') {
      await coreManager.validateConfig(revision.rawYaml);
    }
    const target = store.getProfile(profile.id);
    if (!target) throw new Error('订阅不存在');
    const before = { rawYaml: target.rawYaml, nodeCount: target.nodeCount };
    store.updateProfile(target.id, {
      rawYaml: revision.rawYaml,
      nodeCount: revision.nodeCount || parsed.summary.proxyCount,
    });
    const handle = runtime && runtime.profileId === target.id ? runtime : null;
    let method = 'saved';
    let hotError = '';
    try {
      if (handle) {
        try {
          await hotReloadRuntime(handle, revision.rawYaml);
          method = 'hot';
        } catch (error) {
          hotError = messageOf(error);
          if (runtime === handle) {
            await applySettingWithRestart({}, () => {
              store.updateProfile(target.id, before);
            });
            method = 'restart';
          }
        }
      }
      if (typeof store.clearRevision === 'function') store.clearRevision(target.id);
      const checkedAt = now();
      lastRefresh = {
        profileId: target.id,
        at: checkedAt,
        result: 'rollback',
        message:
          method === 'hot'
            ? '已回滚到上一份配置，并热重载生效'
            : method === 'restart'
              ? '已回滚到上一份配置，并重启内核生效'
              : '已回滚到上一份配置，下次启动生效',
        hotError,
      };
      emit();
      return snapshot();
    } catch (error) {
      lastRefresh = { profileId: target.id, at: now(), result: 'error', message: messageOf(error) };
      emit();
      throw error;
    }
  }

  async function setProfileAutoUpdate(profileId, input = {}) {
    const profile = store.getProfile(String(profileId || ''));
    if (!profile) throw new Error('订阅不存在');
    if (profile.sourceType !== 'url' || !profile.sourceUrl) {
      throw new Error('本地 YAML 配置不支持自动更新');
    }
    const patch = input && typeof input === 'object' ? input : {};
    const settings = currentSettings();
    const existing = settings.subscriptionAutoUpdate[profile.id];
    const enabled =
      patch.enabled === undefined ? existing?.enabled === true : patch.enabled === true;
    const intervalMinutes =
      patch.intervalMinutes === undefined
        ? existing?.intervalMinutes ?? AUTO_UPDATE_DEFAULT_MINUTES
        : assertAutoInterval(patch.intervalMinutes);
    const record = existing
      ? { ...existing }
      : {
          enabled: false,
          intervalMinutes: AUTO_UPDATE_DEFAULT_MINUTES,
          enabledAt: 0,
          lastCheckedAt: 0,
          lastUpdatedAt: 0,
          lastStatus: '',
          lastMethod: '',
          lastMessage: '',
        };
    record.enabled = enabled;
    record.intervalMinutes = intervalMinutes;
    if (enabled && !existing?.enabled) record.enabledAt = now();
    if (!enabled) record.enabledAt = 0;
    store.saveSettings({
      subscriptionAutoUpdate: {
        ...settings.subscriptionAutoUpdate,
        [profile.id]: record,
      },
    });
    emit();
    return snapshot();
  }

  async function removeProfile(profileId) {
    const profile = store.getProfile(profileId);
    if (!profile) throw new Error('订阅不存在');
    usageRequests.get(profile.id)?.abort();
    if (runtime?.profileId === profile.id) await stopRuntimeLocked({ restoreProxy: true, nextStatus: 'stopped' });
    const {
      activeProfileId,
      selections,
      subscriptionUsage,
      subscriptionAutoUpdate,
      nodePreferences,
      usageReminder,
    } = currentSettings();
    delete selections[profile.id];
    delete subscriptionUsage[profile.id];
    delete subscriptionAutoUpdate[profile.id];
    delete nodePreferences[profile.id];
    delete usageReminder.notified[profile.id];
    store.saveSettings({
      activeProfileId: activeProfileId === profile.id ? '' : activeProfileId,
      selections,
      subscriptionUsage,
      subscriptionAutoUpdate,
      nodePreferences,
      usageReminder,
    });
    store.removeProfile(profile.id);
    emit();
    return snapshot();
  }

  async function setActiveProfile(profileId) {
    const id = String(profileId || '');
    if (id && !store.getProfile(id)) throw new Error('订阅不存在');
    if (!id) throw new Error('请选择一份订阅配置');
    if (currentSettings().activeProfileId === id) return snapshot();
    await applySettingWithRestart({ activeProfileId: id });
    return snapshot();
  }

  async function setMode(mode) {
    if (!MODES.includes(mode)) throw new Error('代理模式无效');
    const handle = runtime;
    if (handle) {
      if (mode === 'global') await ensureGlobalSelection(handle, currentSettings());
      await handle.controller.patchConfigs({ mode });
      changeRoute(handle);
      handle.proxyGroups = null;
    }
    store.saveSettings({ mode });
    emit();
    return snapshot();
  }

  async function selectProxy(group, name, automatic = false) {
    const handle = requireRuntime();
    if (!group || (!automatic && !name)) throw new Error('代理组或节点为空');
    if (automatic) await handle.controller.unfixProxy(group);
    else await handle.controller.selectProxy(group, name);
    if (group === 'GLOBAL') handle.globalTarget = name;
    changeRoute(handle);
    const { selections, nodePreferences } = currentSettings();
    const choices = { ...selections[handle.profileId] };
    let recent = nodePreferences[handle.profileId]?.recent || [];
    if (automatic) {
      delete choices[group];
      handle.proxyGroups = null;
    } else {
      choices[group] = name;
      if (Array.isArray(handle.proxyGroups)) {
        const cached = handle.proxyGroups.find((item) => item.name === group);
        if (cached) cached.now = name;
      }
      recent = [name, ...recent.filter((item) => item !== name)].slice(0, MAX_NODE_RECENT);
    }
    selections[handle.profileId] = choices;
    store.saveSettings(
      automatic
        ? { selections }
        : {
            selections,
            nodePreferences: {
              ...nodePreferences,
              [handle.profileId]: {
                favorites: [...(nodePreferences[handle.profileId]?.favorites || [])],
                recent,
              },
            },
          }
    );
    emit();
    return snapshot();
  }

  // 收藏只改本地偏好，不要求内核正在运行；停用状态下也能提前整理节点。
  async function setNodeFavorite(name, favorite) {
    const clean = String(name || '').trim().slice(0, 160);
    if (!clean) throw new Error('节点名称不能为空');
    const settings = currentSettings();
    const profileId = settings.activeProfileId;
    if (!profileId) throw new Error('请先启用一份订阅配置');
    const current = settings.nodePreferences[profileId] || { favorites: [], recent: [] };
    let favorites = [...(current.favorites || [])];
    if (favorite === true) favorites = [clean, ...favorites.filter((item) => item !== clean)];
    else favorites = favorites.filter((item) => item !== clean);
    store.saveSettings({
      nodePreferences: {
        ...settings.nodePreferences,
        [profileId]: { favorites, recent: [...(current.recent || [])] },
      },
    });
    emit();
    return snapshot();
  }

  async function setSystemProxy(enabled) {
    if (enabled === true) {
      const handle = requireRuntime();
      await verifyMixedPort(handle);
      markSystemProxyApplied(currentSettings(), handle);
    } else {
      const result = restoreSystemProxyToDisabled();
      if (!result.ok) throw new Error(`恢复系统代理失败：${result.message}`);
    }
    emit();
    return snapshot();
  }

  async function setTun(enabled) {
    const flag = enabled === true;
    await applySettingWithRestart({ tunEnabled: flag });
    return snapshot();
  }

  async function setTunStack(stack) {
    if (!TUN_STACKS.includes(stack)) throw new Error('TUN 协议栈无效');
    if (runtime && runtime.effectiveTun) await applySettingWithRestart({ tunStack: stack });
    else {
      store.saveSettings({ tunStack: stack });
      emit();
    }
    return snapshot();
  }

  async function setMixedPort(port) {
    const valid = validMixedPort(port, 0);
    if (!valid) throw new Error('混合端口需在 1024–65535 之间');
    if (runtime) throw new Error('请先停止网络代理服务，再修改混合端口');
    store.saveSettings({ mixedPort: valid });
    portConflict = false;
    emit();
    return snapshot();
  }

  // 检查更新只读取版本并广播状态，不占用操作队列；否则慢网络会阻塞停止代理等操作。
  async function checkCoreUpdate(force) {
    if (coreChecking) return snapshot();
    if (
      force !== true &&
      coreLastCheckedAt > 0 &&
      Date.now() - coreLastCheckedAt < CORE_VERSION_CHECK_INTERVAL_MS
    ) {
      return snapshot();
    }
    coreChecking = true;
    coreCheckError = '';
    emit();
    try {
      const info = coreManager.info();
      if (info.installed && typeof coreManager.detectVersion === 'function') {
        try {
          const version = await coreManager.detectVersion();
          if (version) coreDetectedVersion = String(version);
        } catch (error) {
          coreCheckError = messageOf(error);
        }
      }
      try {
        const release = await coreManager.fetchLatestRelease();
        if (!release || !release.version) throw new Error('最新内核信息无效');
        coreLatest = release;
        coreLastCheckedAt = Date.now();
      } catch (error) {
        coreCheckError = coreCheckError
          ? `${coreCheckError}；${messageOf(error)}`
          : messageOf(error);
      }
    } catch (error) {
      coreCheckError = messageOf(error);
    } finally {
      coreChecking = false;
      emit();
    }
    return snapshot();
  }

  async function installCore(release) {
    if (downloading) return snapshot();
    coreError = '';
    downloading = true;
    downloadProgress = 0;
    downloadTotal = 0;
    emit();
    try {
      await coreManager.download((progress) => {
        downloadProgress = progress.received;
        downloadTotal = progress.total;
        emit();
      }, release || undefined);
      downloadProgress = downloadTotal;
      const installed = coreManager.info();
      coreDetectedVersion = String(installed.version || (release && release.version) || CORE_VERSION);
      return snapshot();
    } catch (error) {
      coreError = messageOf(error);
      throw error;
    } finally {
      downloading = false;
      emit();
    }
  }

  async function downloadCore() {
    if (runtime) throw new Error('请先停止网络代理服务，再重新下载内核');
    if (downloading) return snapshot();
    return installCore(coreLatest);
  }

  async function upgradeCore() {
    if (runtime) throw new Error('请先停止网络代理服务，再升级内核');
    if (coreChecking) throw new Error('正在检查内核更新，请稍后再试');
    const info = coreManager.info();
    if (!info.installed) throw new Error('请先下载 mihomo 内核');
    if (!coreLatest) throw new Error('请先检查内核更新');
    const current = String(coreDetectedVersion || info.version || CORE_VERSION);
    if (!isNewerCoreVersion(coreLatest.version, current)) throw new Error('当前已是最新版本');
    if (downloading) return snapshot();
    return installCore(coreLatest);
  }

  async function getProxies() {
    const handle = runtime;
    if (!handle) return { groups: [] };
    const routeVersion = handle.routeVersion;
    try {
      const result = await handle.controller.proxies(handle.providerNames.size > 0);
      if (handle !== runtime || routeVersion !== handle.routeVersion) return { groups: [] };
      // /proxies 只带内核自己的历史；服务主动测得的更新结果不能被迟来的轮询冲掉。
      const previousNodes = handle.nodes;
      if (previousNodes) {
        for (const [name, node] of Object.entries(result.nodes || {})) {
          const previous = previousNodes[name];
          if (previous && Number(previous.testedAt) > Number(node.testedAt)) {
            node.delay = previous.delay;
            node.testedAt = previous.testedAt;
          }
        }
      }
      handle.nodes = result.nodes;
      handle.proxyGroups = result.groups;
      handle.globalTarget = result.groups.find((group) => group.name === 'GLOBAL')?.now;
      if (handle.providerNames.size) {
        let count = handle.staticCount;
        for (const node of Object.values(result.nodes)) {
          if (handle.providerNames.has(node.provider)) count++;
        }
        if (count !== handle.loadedCount) {
          handle.loadedCount = count;
          if (status === 'running') emit();
        }
      }
      return result;
    } catch (error) {
      return { groups: [], error: messageOf(error) };
    }
  }

  function delayError(error) {
    return /超时|timeout|timed out|504/i.test(messageOf(error)) ? '超时' : '失败';
  }

  async function testCurrentProxy() {
    const handle = requireRuntime();
    const { signal } = handle.diagnostics;
    let node = '';
    let delay = null;
    let error = '';
    try {
      delay = await measureLatency({
        proxyPort: handle.ports.mixedPort,
        signal,
        onConnected(port) {
          // 节点名称是附加信息，控制器读取失败不应丢掉已经测出的延迟。
          node = handle.controller.connectionNode(port, signal).catch(() => '');
        },
      });
    } catch (reason) {
      error = delayError(reason);
    }
    const name = await node;
    return signal.aborted ? null : { node: name, delay, error };
  }

  async function testProxy(name) {
    const handle = requireRuntime();
    if (!handle.nodes || !Object.hasOwn(handle.nodes, name)) throw new Error('节点不存在，请刷新列表');
    const { provider } = handle.nodes[name];
    const { signal } = handle.diagnostics;
    const routeVersion = handle.routeVersion;
    let result = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { delay } = await handle.controller.delay(
          name,
          NETWORK_DELAY_URL,
          NETWORK_DELAY_TIMEOUT_MS,
          provider,
          signal
        );
        if (!signal.aborted) result = { delay, testedAt: Date.now() };
        break;
      } catch (error) {
        if (signal.aborted) break;
        // 单次超时可能只是抖动：仅对超时自动重试一次，失败次数不会无限累积。
        if (attempt === 0 && delayError(error) === '超时') continue;
        // 批量测速中单个节点超时是普通结果，避免 Electron 为每个失败的 IPC 打印堆栈。
        result = { delay: null, error: delayError(error), testedAt: Date.now() };
        break;
      }
    }
    if (result && handle === runtime && handle.routeVersion === routeVersion) {
      // 网络页的测速和托盘共用同一份节点缓存；写回后托盘摘要与节点行才能立即显示延迟。
      const node = handle.nodes && handle.nodes[name];
      if (node) {
        node.delay = result.delay != null ? result.delay : null;
        node.testedAt = result.testedAt;
      }
      emit();
    }
    return result;
  }

  // 托盘快切只刷新当前展示的节点；全部走同一个 controller.delay，避免绕过超时重试与取消信号。
  async function refreshNodeDelays(groupName) {
    if (activeDelayRefresh) throw new Error('节点测速正在进行中');
    const handle = requireRuntime();
    const routeVersion = handle.routeVersion;
    const quick = buildNodeQuick(handle, currentSettings(), true);
    const groupList = quick ? (Array.isArray(quick.groups) ? quick.groups : [quick]) : [];
    const target = groupName
      ? groupList.find((item) => item.group === groupName)
      : groupList.find((item) => item.group === quick?.group) || groupList[0];
    if (!target) throw new Error(groupName ? '代理组不存在或已变化' : '暂无可测速的节点');
    const names = target.nodes.map((node) => node.name);
    if (!names.length) throw new Error('暂无可测速的节点');
    const token = {};
    activeDelayRefresh = token;
    try {
      let cursor = 0;
      const worker = async () => {
        while (cursor < names.length) {
          const name = names[cursor];
          cursor += 1;
          let result = null;
          try {
            result = await testProxy(name);
          } catch {
            // 运行状态在测速中途发生变化时直接丢弃结果，不把旧线路延迟写回去。
          }
          if (!result || handle !== runtime || handle.routeVersion !== routeVersion) continue;
          const node = handle.nodes && handle.nodes[name];
          if (node) node.delay = result.delay != null ? result.delay : null;
        }
      };
      const workerCount = Math.min(NODE_DELAY_REFRESH_CONCURRENCY, names.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      if (handle === runtime && handle.routeVersion === routeVersion && !disposed) emit();
      return snapshot();
    } finally {
      if (activeDelayRefresh === token) activeDelayRefresh = null;
    }
  }

  async function queryIp() {
    const handle = requireRuntime();
    const { signal } = handle.diagnostics;
    const info = await lookupIp({ proxyPort: handle.ports.mixedPort, signal });
    signal.throwIfAborted();
    return info;
  }

  function getConnections() {
    if (!runtime) return Promise.resolve({ connections: [] });
    return runtime.controller.connections().catch((error) => ({ connections: [], error: messageOf(error) }));
  }

  async function closeConnection(id) {
    const handle = requireRuntime();
    if (!id) throw new Error('连接标识为空');
    await handle.controller.closeConnection(id);
    emit();
    return snapshot();
  }

  async function closeAllConnections() {
    await requireRuntime().controller.closeAllConnections();
    emit();
    return snapshot();
  }

  // 网络测试独立于操作队列，不能阻塞用户点击“停止代理”。
  async function runNetworkTest() {
    if (activeTest) throw new Error('网络测试正在进行中');
    const handle = requireRuntime();
    const { signal } = handle.diagnostics;
    activeTest = signal;
    const startedAt = Date.now();
    const result = {
      testedAt: startedAt,
      latencyMs: null,
      latencyError: '',
      latencyGroup: { global: 'GLOBAL', direct: 'DIRECT', rule: '规则分流' }[currentSettings().mode],
      downloadMbps: null,
      downloadBytes: 0,
      downloadSeconds: 0,
      downloadPartial: false,
      speedError: '',
    };
    try {
      try {
        result.latencyMs = await measureLatency({ proxyPort: handle.ports.mixedPort, signal });
      } catch (error) {
        result.latencyError = signal.aborted ? '网络测试已取消' : messageOf(error);
      }
      if (signal.aborted || runtime !== handle) {
        if (!result.latencyError) result.latencyError = '网络测试已取消';
        result.speedError = '网络测试已取消';
        return result;
      }
      try {
        const measured = await measureSpeed({
          proxyPort: handle.ports.mixedPort,
          url: SPEED_TEST_URL,
          timeoutMs: SPEED_TEST_TIMEOUT_MS,
          signal,
        });
        result.downloadBytes = measured.bytes;
        result.downloadSeconds = Math.round(measured.durationMs) / 1000;
        result.downloadMbps = Math.round(measured.mbps * 100) / 100;
        result.downloadPartial = measured.partial === true;
      } catch (error) {
        result.speedError = signal.aborted ? '网络测试已取消' : messageOf(error);
      }
      result.testedAt = Date.now();
      return result;
    } finally {
      if (activeTest === signal) activeTest = null;
    }
  }

  function disposeSync() {
    if (disposed) return;
    if (autoUpdateTimer !== null) {
      cancelTimer(autoUpdateTimer);
      autoUpdateTimer = null;
    }
    for (const request of usageRequests.values()) request.abort();
    const handle = runtime;
    runtime = null;
    cancelNetworkTest(handle);
    stopTrafficSampler(handle);
    status = 'stopped';
    try {
      const result = restoreSystemProxyToDisabled();
      if (!result.ok) console.warn('restore system proxy during quit failed', result.message);
      systemProxyActive = false;
      store.saveSettings({ systemProxy: false, tunEnabled: false });
    } catch (error) {
      console.warn('dispose network proxy failed', error);
    }
    if (handle) {
      handle.stopping = true;
      if (handle.elevated) {
        try {
          fs.writeFileSync(coreManager.paths.stopFile, '1', 'utf8');
        } catch {}
        const deadline = Date.now() + 1200;
        while (Date.now() < deadline && fs.existsSync(coreManager.paths.pidFile)) sleepSync(100);
      } else if (handle.child && handle.child.exitCode === null) {
        try {
          handle.child.kill();
        } catch {}
      }
    }
    disposed = true;
    operationChain = Promise.resolve();
  }

  const service = {
    store,
    coreManager,
    systemProxy,
    snapshot,
    bootstrap: () => enqueue('正在初始化网络代理', bootstrap),
    downloadCore: () => enqueue('正在下载 mihomo 内核', downloadCore),
    checkCoreUpdate,
    upgradeCore: () => enqueue('正在升级 mihomo 内核', upgradeCore),
    addProfile: (input) => enqueue('正在添加订阅', () => addProfile(input)),
    refreshProfile: (profileId) =>
      enqueue('正在刷新订阅', () => refreshProfile(profileId)).finally(scheduleAutoUpdates),
    rollbackProfile: (profileId) =>
      enqueue('正在回滚订阅配置', () => rollbackProfile(profileId)).finally(scheduleAutoUpdates),
    setProfileAutoUpdate: (profileId, patch) =>
      enqueue('正在保存自动更新设置', () => setProfileAutoUpdate(profileId, patch)).finally(
        scheduleAutoUpdates
      ),
    setUsageReminder: (patch) => enqueue('正在保存流量提醒设置', () => setUsageReminder(patch)),
    queryUsage,
    removeProfile: (profileId) =>
      enqueue('正在删除订阅', () => removeProfile(profileId)).finally(scheduleAutoUpdates),
    setActiveProfile: (profileId) => enqueue('正在切换订阅', () => setActiveProfile(profileId)),
    setMode: (mode) => enqueue('正在切换代理模式', () => setMode(mode)),
    selectProxy: (group, name) => enqueue('正在切换节点', () => selectProxy(group, name)),
    setNodeFavorite: (name, favorite) =>
      enqueue('正在保存节点收藏', () => setNodeFavorite(name, favorite)),
    unfixProxy: (group) => enqueue('正在恢复自动选择', () => selectProxy(group, '', true)),
    setSystemProxy: (enabled) => enqueue('正在设置系统代理', () => setSystemProxy(enabled)),
    setTun: (enabled) => enqueue('正在设置 TUN 模式', () => setTun(enabled)),
    setTunStack: (stack) => enqueue('正在切换 TUN 协议栈', () => setTunStack(stack)),
    setMixedPort: (port) => enqueue('正在修改混合端口', () => setMixedPort(port)),
    start: (useFreePort) => enqueue('正在启动网络代理', () => start(useFreePort)),
    stop: () => enqueue('正在停止网络代理', stop),
    getProxies,
    testCurrentProxy,
    testProxy,
    refreshNodeDelays,
    queryIp,
    getConnections,
    runNetworkTest,
    closeConnection: (id) => enqueue('正在关闭连接', () => closeConnection(id)),
    closeAllConnections: () => enqueue('正在关闭全部连接', closeAllConnections),
    disposeSync,
  };
  return service;
}

module.exports = { createNetworkService, fetchSubscription };
