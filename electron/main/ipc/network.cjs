// 网络代理 IPC：设置面板与简约卡可读取基本状态并快捷控制代理，订阅、内核及连接管理限独立网络窗口使用。

function registerNetworkIpc(ipcMain, deps) {
  const {
    senderIs,
    getNetworkWindow,
    getPanelWindow,
    getBallWindow,
    getIslandWidgetWindow,
    openNetworkWindow,
    getNetworkService,
  } = deps;

  const fromNetwork = (event) => senderIs(event, getNetworkWindow());
  const fromControls = (event) => fromNetwork(event) || senderIs(event, getPanelWindow());
  // 简约卡片只放行代理启停、系统代理、TUN 与查询出口 IP，其余订阅和内核管理仍只归网络窗口。
  const fromIslandCard = (event) => {
    const win = typeof getIslandWidgetWindow === 'function' ? getIslandWidgetWindow() : null;
    return Boolean(win) && senderIs(event, win);
  };

  ipcMain.on('network:open', (event) => {
    if (senderIs(event, getBallWindow()) || senderIs(event, getPanelWindow())) openNetworkWindow();
  });

  ipcMain.on('network:minimize', (event) => {
    const win = getNetworkWindow();
    if (senderIs(event, win)) win.minimize();
  });

  ipcMain.on('network:close', (event) => {
    const win = getNetworkWindow();
    if (senderIs(event, win)) win.close();
  });

  ipcMain.handle('network:get-state', (event) => {
    if (!fromControls(event)) return null;
    return getNetworkService().snapshot();
  });

  ipcMain.handle('network:download-core', (event) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().downloadCore();
  });

  ipcMain.handle('network:check-core-update', (event, force) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().checkCoreUpdate(force === true);
  });

  ipcMain.handle('network:upgrade-core', (event) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().upgradeCore();
  });

  ipcMain.handle('network:add-profile', (event, payload) => {
    if (!fromNetwork(event)) return null;
    const source = payload && typeof payload === 'object' ? payload : {};
    return getNetworkService().addProfile({
      name: typeof source.name === 'string' ? source.name : '',
      url: typeof source.url === 'string' ? source.url : '',
      yaml: typeof source.yaml === 'string' ? source.yaml : '',
    });
  });

  ipcMain.handle('network:refresh-profile', (event, profileId) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().refreshProfile(String(profileId || ''));
  });

  ipcMain.handle('network:rollback-profile', (event, profileId) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().rollbackProfile(String(profileId || ''));
  });

  ipcMain.handle('network:set-profile-auto-update', (event, payload) => {
    if (!fromNetwork(event)) return null;
    const source = payload && typeof payload === 'object' ? payload : {};
    const patch = {};
    if (source.enabled !== undefined) patch.enabled = source.enabled === true;
    if (source.intervalMinutes !== undefined)
      patch.intervalMinutes = Number(source.intervalMinutes);
    return getNetworkService().setProfileAutoUpdate(String(source.profileId || ''), patch);
  });

  ipcMain.handle('network:query-usage', (event, profileId) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().queryUsage(String(profileId || ''));
  });

  ipcMain.handle('network:set-usage-reminder', (event, payload) => {
    if (!fromNetwork(event)) return null;
    const source = payload && typeof payload === 'object' ? payload : {};
    const patch = {};
    if (source.enabled !== undefined) patch.enabled = source.enabled === true;
    if (source.thresholdPercent !== undefined)
      patch.thresholdPercent = Number(source.thresholdPercent);
    if (source.expireDays !== undefined) patch.expireDays = Number(source.expireDays);
    return getNetworkService().setUsageReminder(patch);
  });

  ipcMain.handle('network:remove-profile', (event, profileId) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().removeProfile(String(profileId || ''));
  });

  ipcMain.handle('network:set-active-profile', (event, profileId) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().setActiveProfile(String(profileId || ''));
  });

  ipcMain.handle('network:set-mode', (event, mode) => {
    if (!fromControls(event)) return null;
    return getNetworkService().setMode(String(mode || ''));
  });

  ipcMain.handle('network:select-proxy', (event, payload) => {
    if (!fromNetwork(event)) return null;
    const source = payload && typeof payload === 'object' ? payload : {};
    return getNetworkService().selectProxy(String(source.group || ''), String(source.name || ''));
  });

  ipcMain.handle('network:set-node-favorite', (event, payload) => {
    if (!fromNetwork(event)) return null;
    const source = payload && typeof payload === 'object' ? payload : {};
    return getNetworkService().setNodeFavorite(String(source.name || ''), source.favorite === true);
  });

  ipcMain.handle('network:unfix-proxy', (event, group) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().unfixProxy(String(group || ''));
  });

  ipcMain.handle('network:test-proxy', (event, name) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().testProxy(String(name || ''));
  });

  ipcMain.handle('network:test-current-proxy', (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    return getNetworkService().testCurrentProxy();
  });

  ipcMain.handle('network:query-ip', (event) => {
    if (!fromNetwork(event) && !fromIslandCard(event)) return null;
    return getNetworkService().queryIp();
  });

  ipcMain.handle('network:set-system-proxy', (event, enabled) => {
    if (!fromControls(event) && !fromIslandCard(event)) return null;
    return getNetworkService().setSystemProxy(enabled === true);
  });

  ipcMain.handle('network:set-tun', (event, enabled) => {
    if (!fromControls(event) && !fromIslandCard(event)) return null;
    return getNetworkService().setTun(enabled === true);
  });

  ipcMain.handle('network:set-tun-stack', (event, stack) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().setTunStack(String(stack || ''));
  });

  ipcMain.handle('network:set-mixed-port', (event, port) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().setMixedPort(port);
  });

  ipcMain.handle('network:start', (event, useFreePort) => {
    if (!fromControls(event) && !fromIslandCard(event)) return null;
    return getNetworkService().start(useFreePort === true);
  });

  ipcMain.handle('network:stop', (event) => {
    if (!fromControls(event) && !fromIslandCard(event)) return null;
    return getNetworkService().stop();
  });

  ipcMain.handle('network:run-test', (event) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().runNetworkTest();
  });

  ipcMain.handle('network:get-proxies', (event) => {
    if (!fromNetwork(event)) return { groups: [] };
    return getNetworkService().getProxies();
  });

  ipcMain.handle('network:get-connections', (event) => {
    if (!fromNetwork(event)) return { connections: [] };
    return getNetworkService().getConnections();
  });

  ipcMain.handle('network:close-connection', (event, id) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().closeConnection(String(id || ''));
  });

  ipcMain.handle('network:close-all-connections', (event) => {
    if (!fromNetwork(event)) return null;
    return getNetworkService().closeAllConnections();
  });
}

module.exports = { registerNetworkIpc };
