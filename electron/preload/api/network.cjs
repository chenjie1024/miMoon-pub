// 网络代理窗口相关的 preload API。

function createNetworkApi({ ipcRenderer }) {
  return {
    openNetwork: () => ipcRenderer.send('network:open'),
    onNetworkOverview: (cb) => {
      const handler = (_event, target) => cb(target);
      ipcRenderer.on('network:overview', handler);
      return () => ipcRenderer.removeListener('network:overview', handler);
    },
    getNetworkState: () => ipcRenderer.invoke('network:get-state'),
    networkDownloadCore: () => ipcRenderer.invoke('network:download-core'),
    networkCheckCoreUpdate: (force) =>
      ipcRenderer.invoke('network:check-core-update', force === true),
    networkUpgradeCore: () => ipcRenderer.invoke('network:upgrade-core'),
    networkAddProfile: (payload) => ipcRenderer.invoke('network:add-profile', payload),
    networkRefreshProfile: (profileId) => ipcRenderer.invoke('network:refresh-profile', profileId),
    networkRollbackProfile: (profileId) =>
      ipcRenderer.invoke('network:rollback-profile', profileId),
    networkSetProfileAutoUpdate: (profileId, patch) =>
      ipcRenderer.invoke('network:set-profile-auto-update', {
        profileId,
        enabled: patch && patch.enabled,
        intervalMinutes: patch && patch.intervalMinutes,
      }),
    networkQueryUsage: (profileId) => ipcRenderer.invoke('network:query-usage', profileId),
    networkSetUsageReminder: (patch) => ipcRenderer.invoke('network:set-usage-reminder', patch),
    networkRemoveProfile: (profileId) => ipcRenderer.invoke('network:remove-profile', profileId),
    networkSetActiveProfile: (profileId) =>
      ipcRenderer.invoke('network:set-active-profile', profileId),
    networkSetMode: (mode) => ipcRenderer.invoke('network:set-mode', mode),
    networkSelectProxy: (group, name) =>
      ipcRenderer.invoke('network:select-proxy', { group, name }),
    networkSetNodeFavorite: (name, favorite) =>
      ipcRenderer.invoke('network:set-node-favorite', { name, favorite }),
    networkUnfixProxy: (group) => ipcRenderer.invoke('network:unfix-proxy', group),
    networkTestProxy: (name) => ipcRenderer.invoke('network:test-proxy', name),
    networkTestCurrentProxy: () => ipcRenderer.invoke('network:test-current-proxy'),
    networkQueryIp: () => ipcRenderer.invoke('network:query-ip'),
    networkSetSystemProxy: (enabled) => ipcRenderer.invoke('network:set-system-proxy', enabled),
    networkSetTun: (enabled) => ipcRenderer.invoke('network:set-tun', enabled),
    networkSetTunStack: (stack) => ipcRenderer.invoke('network:set-tun-stack', stack),
    networkSetMixedPort: (port) => ipcRenderer.invoke('network:set-mixed-port', port),
    networkStart: (useFreePort) => ipcRenderer.invoke('network:start', useFreePort === true),
    networkStop: () => ipcRenderer.invoke('network:stop'),
    networkGetProxies: () => ipcRenderer.invoke('network:get-proxies'),
    networkGetConnections: () => ipcRenderer.invoke('network:get-connections'),
    networkCloseConnection: (id) => ipcRenderer.invoke('network:close-connection', id),
    networkCloseAllConnections: () => ipcRenderer.invoke('network:close-all-connections'),
    networkRunTest: () => ipcRenderer.invoke('network:run-test'),
    onNetworkState: (cb) => {
      const handler = (_event, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE network:state ' + String((error && error.stack) || error));
        }
      };
      ipcRenderer.on('network:state', handler);
      return () => ipcRenderer.removeListener('network:state', handler);
    },
    onNetworkTraffic: (cb) => {
      const handler = (_event, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE network:traffic ' + String((error && error.stack) || error));
        }
      };
      ipcRenderer.on('network:traffic', handler);
      return () => ipcRenderer.removeListener('network:traffic', handler);
    },
    networkMinimize: () => ipcRenderer.send('network:minimize'),
    networkClose: () => ipcRenderer.send('network:close'),
  };
}

module.exports = { createNetworkApi };
