// 消息中心：把任务栏闪动 / 系统通知转换成“一个应用一个球”的活动列表。
// 规则：同一应用只保留一个球；新应用插到最左边，最多 5 个；超出时挤掉最靠近小球的旧球。
// 本模块不创建窗口，只维护状态；窗口与位置由主进程编排。

const { startMessageWatcher } = require('./message-watcher.cjs');
const { createNotificationSource } = require('./message-notify-source.cjs');
const { matchFlash } = require('./message-apps.cjs');
const { mergeActive } = require('../../../src/shared/message-layout.js');

const DEDUPE_MS = 900;

function createMessageService({
  getSettings,
  onActive,
  onStatus,
  onEvent,
  onError,
  // 监听实现由主进程注入（合并到 Windows 辅助进程后不再单独起 PowerShell）；
  // 不注入时退回模块自带的独立实现，方便单测与独立复用。
  startWatcher,
} = {}) {
  const startWatcherImpl = typeof startWatcher === 'function' ? startWatcher : startMessageWatcher;
  let active = [];
  let started = false;
  let watcher = null;
  let notifications = null;
  const lastEvent = new Map();
  let status = {
    watcher: 'stopped',
    notifications: 'stopped',
    detail: '',
  };

  // 读取当前启用的应用。
  function enabledApps() {
    const settings = getSettings() || {};
    return (settings.messageApps || []).filter((app) => app && app.enabled);
  }

  // 把活动列表转成普通对象，避免把内部引用交给窗口层。
  function activeSnapshot() {
    return active.map((item) => ({ ...item }));
  }

  // 推送活动列表。
  function emitActive() {
    if (typeof onActive === 'function') onActive(activeSnapshot());
  }

  // 推送监听状态；包含启用应用数与活动球数，设置页可直接显示。
  function emitStatus(extra) {
    const snapshot = {
      ...status,
      ...(extra || {}),
      enabledApps: enabledApps().length,
      activeCount: active.length,
    };
    if (typeof onStatus === 'function') onStatus(snapshot);
  }

  // 更新某一路状态。
  function setStatus(part, state, detail) {
    const clear = ['running', 'starting', 'stopped', 'disabled', 'idle', 'unsupported'].includes(
      state
    );
    const nextDetail = detail ? detail : clear ? '' : status.detail;
    if (part === 'watcher') {
      status = { ...status, watcher: state, detail: nextDetail };
    } else if (part === 'notifications') {
      status = { ...status, notifications: state, detail: nextDetail };
    }
    emitStatus();
  }

  // 找到一个启用的消息应用。
  function appById(appId) {
    return enabledApps().find((app) => app.id === appId) || null;
  }

  // 收到一条新消息：同应用合并，新应用排到最左。
  function receive(appId, source) {
    const settings = getSettings() || {};
    if (!settings.messageEnabled) return false;
    const app = appById(appId);
    if (!app) return false;
    const now = Date.now();
    const last = lastEvent.get(appId) || 0;
    if (now - last < DEDUPE_MS) return false;
    lastEvent.set(appId, now);

    const existed = active.some((item) => item.id === appId);
    active = mergeActive(active, appId, settings.messageMaxBalls || 5, now);
    emitActive();
    if (typeof onEvent === 'function') {
      onEvent({
        appId,
        name: app.name,
        kind: existed ? 'repeat' : 'new',
        source: source || 'unknown',
        active: activeSnapshot(),
      });
    }
    emitStatus();
    return true;
  }

  // 任务栏闪动：匹配配置里的应用。
  function handleFlash(event) {
    if (!event) return;
    const app = enabledApps().find((item) => matchFlash(item, event));
    if (app) receive(app.id, 'flash');
  }

  // 系统通知：通知来源已经匹配到应用 id。
  function handleNotification(payload) {
    if (!payload || !payload.appId) return;
    receive(payload.appId, payload.source || 'toast');
  }

  // 启动监听源。
  function startSources() {
    const settings = getSettings() || {};
    if (!settings.messageEnabled) {
      stopSources();
      status = { watcher: 'disabled', notifications: 'disabled', detail: '消息提醒已关闭' };
      emitStatus();
      return;
    }
    if (!enabledApps().length) {
      stopSources();
      status = { watcher: 'idle', notifications: 'idle', detail: '没有启用的应用' };
      emitStatus();
      return;
    }

    if (!watcher) {
      if (typeof startWatcherImpl !== 'function') {
        setStatus('watcher', 'unavailable', '消息监听未接线');
      } else {
        watcher = startWatcherImpl({
          onFlash: handleFlash,
          onStatus: (next) => {
            if (!next) return;
            setStatus('watcher', next.state, next.detail);
          },
        });
      }
    }
    if (!notifications) {
      notifications = createNotificationSource({
        getApps: enabledApps,
        onNotify: handleNotification,
        onStatus: (next) => {
          if (!next) return;
          setStatus('notifications', next.state, next.detail);
        },
      });
      notifications.start();
    }
    emitStatus();
  }

  // 停止监听源。
  function stopSources() {
    if (watcher) {
      watcher.stop();
      watcher = null;
    }
    if (notifications) {
      notifications.stop();
      notifications = null;
    }
  }

  // 根据当前设置启动/停止；应用列表变化时无需重启 ShellHook，匹配在事件发生时进行。
  function start() {
    if (started) return;
    started = true;
    startSources();
  }

  function stop() {
    started = false;
    stopSources();
    active = [];
    lastEvent.clear();
    emitActive();
    status = { watcher: 'stopped', notifications: 'stopped', detail: '' };
    emitStatus();
  }

  // 设置变更：关闭时清空；禁用/删除应用时剔除对应球。
  function update() {
    const settings = getSettings() || {};
    if (!settings.messageEnabled) {
      stopSources();
      active = [];
      lastEvent.clear();
      emitActive();
      status = { watcher: 'disabled', notifications: 'disabled', detail: '消息提醒已关闭' };
      emitStatus();
      return;
    }
    const allowed = new Set(enabledApps().map((app) => app.id));
    const limit = Math.max(1, Math.min(5, Number(settings.messageMaxBalls) || 5));
    const next = active.filter((item) => allowed.has(item.id)).slice(0, limit);
    if (next.length !== active.length) {
      active = next;
      emitActive();
    }
    if (!started) started = true;
    startSources();
  }

  // 点击消息球后清除该应用。
  function remove(appId) {
    const next = active.filter((item) => item.id !== appId);
    if (next.length === active.length) return false;
    active = next;
    lastEvent.delete(appId);
    emitActive();
    emitStatus();
    return true;
  }

  // 清空全部消息球（关闭提醒、进入截图等场景由主进程决定是否调用）。
  function clear() {
    if (!active.length) return false;
    active = [];
    lastEvent.clear();
    emitActive();
    emitStatus();
    return true;
  }

  // 设置页「测试」：模拟一次消息事件。
  function test(appId) {
    return receive(appId, 'test');
  }

  function getActive() {
    return activeSnapshot();
  }

  function getStatus() {
    return {
      ...status,
      enabledApps: enabledApps().length,
      activeCount: active.length,
    };
  }

  return {
    start,
    stop,
    update,
    remove,
    clear,
    test,
    getActive,
    getStatus,
    receive,
  };
}

module.exports = { createMessageService };
