// 自绘托盘菜单 IPC：读取状态、执行动作与关闭。

const { MODES } = require('../services/network/constants.cjs');

// 托盘不需要订阅来源、连接详情或内核日志，错误详情留在仪表盘。
function trayNetworkState(snapshot) {
  const { status, busy, mode, core, systemProxy, tun, activeProfileId, profiles, lastError } =
    snapshot;
  let error = '';
  if (snapshot.portConflict) error = '混合端口冲突，请在仪表盘更换端口';
  else if (lastError)
    error = /管理员授权/.test(lastError) ? '未获得管理员授权' : '操作失败，请查看仪表盘';
  return {
    status,
    busy,
    mode,
    runningPort: snapshot.runningPort,
    systemProxy,
    activeProfileId,
    error,
    installed: core.installed,
    tun: { enabled: tun.enabled, pending: tun.pending, admin: tun.admin },
    profiles: profiles.map(({ id, name }) => ({ id, name })),
    // 每个代理组最多带 24 个展示节点（最多 12 组）；完整列表仍在网络仪表盘里。
    nodeQuick: snapshot.nodeQuick || null,
  };
}

async function runNetworkAction(service, state, action) {
  const { network, value } = action && typeof action === 'object' ? action : {};
  if (!state || state.busy) return false;
  const running = state.status === 'running';
  const ready = state.installed && state.activeProfileId;
  try {
    switch (network) {
      case 'start':
        if (running || !ready) return false;
        await service.start();
        break;
      case 'stop':
        if (!running) return false;
        await service.stop();
        break;
      case 'system-proxy':
        if (typeof value !== 'boolean' || value === state.systemProxy || (value && !running))
          return false;
        await service.setSystemProxy(value);
        break;
      case 'tun':
        if (typeof value !== 'boolean' || (value && !ready)) return false;
        if (value === state.tun.enabled && !(running && state.tun.pending)) return false;
        await service.setTun(value);
        break;
      case 'mode':
        if (!MODES.includes(value) || value === state.mode) return false;
        await service.setMode(value);
        break;
      case 'profile':
        if (value === state.activeProfileId || !state.profiles.some((item) => item.id === value))
          return false;
        await service.setActiveProfile(value);
        break;
      case 'node': {
        const quick = state.nodeQuick;
        const groups = quick
          ? Array.isArray(quick.groups) && quick.groups.length
            ? quick.groups
            : [quick]
          : [];
        const group = groups.find((item) => item.group === action.group);
        if (!running || typeof value !== 'string' || !group) return false;
        if (!group.nodes.some((node) => node.name === value)) return false;
        await service.selectProxy(group.group, value);
        break;
      }
      case 'refresh-delays': {
        const quick = state.nodeQuick;
        if (!running || !quick) return false;
        const groups = Array.isArray(quick.groups) && quick.groups.length ? quick.groups : [quick];
        let groupName = quick.group;
        if (value !== undefined && value !== null) {
          if (typeof value !== 'string' || !groups.some((item) => item.group === value)) {
            return false;
          }
          groupName = value;
        }
        if (typeof service.refreshNodeDelays !== 'function') return false;
        await service.refreshNodeDelays(groupName);
        break;
      }
      default:
        return false;
    }
    return true;
  } catch {
    // 网络服务会广播回滚后的状态和错误，避免把完整快照或原始异常传给托盘。
    return false;
  }
}

function registerTrayMenuIpc(ipcMain, deps) {
  const {
    trayMenuForSender,
    trayMenuState,
    runTrayMenuAction,
    hideTrayMenu,
    getNetworkService,
    openNetworkWindow,
  } = deps;

  ipcMain.handle('tray-menu:get', (event) => {
    if (!trayMenuForSender(event.sender)) return null;
    const service = typeof getNetworkService === 'function' ? getNetworkService() : null;
    if (
      service &&
      typeof service.snapshot === 'function' &&
      typeof service.getProxies === 'function' &&
      service.snapshot().status === 'running'
    ) {
      try {
        // 首次打开托盘时补读控制器，节点快切无需等待下一次状态广播。
        // 未运行或没有注入网络服务时仍保持同步返回，不改变既有托盘菜单的读取契约。
        return Promise.resolve(service.getProxies())
          .catch(() => {})
          .then(() => ({ ...trayMenuState(), network: trayNetworkState(service.snapshot()) }));
      } catch {}
    }
    return trayMenuState();
  });

  ipcMain.handle('tray-menu:action', (event, action) => {
    const win = trayMenuForSender(event.sender);
    if (!win) return false;
    if (action && typeof action === 'object') {
      if (!win.isVisible()) return false;
      if (action.network === 'dashboard') {
        hideTrayMenu();
        if (action.target === 'proxies')
          openNetworkWindow().webContents.send('network:overview', 'proxies');
        else openNetworkWindow().webContents.send('network:overview');
        return true;
      }
      const service = getNetworkService();
      if (!action.network) return false;
      // trayNetwork 只在 onChange 时更新；打开菜单时补读 /proxies 后要立即使用最新快照，
      // 否则首次打开会拿旧快照把节点切换或刷新延迟判成无效，延迟也无从写回托盘。
      const state =
        service && typeof service.snapshot === 'function'
          ? trayNetworkState(service.snapshot())
          : trayMenuState().network;
      return runNetworkAction(service, state, action);
    }
    return runTrayMenuAction(String(action || ''));
  });

  ipcMain.on('tray-menu:close', (event) => {
    if (trayMenuForSender(event.sender)) hideTrayMenu();
  });
}

module.exports = { registerTrayMenuIpc, trayNetworkState };
