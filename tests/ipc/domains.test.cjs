// 主进程 IPC 领域注册器测试：通道集合、sender 校验、关键副作用与返回格式。
const test = require('node:test');
const assert = require('node:assert/strict');

const { registerAiIpc } = require('../../electron/main/ipc/ai.cjs');
const { registerAppIpc } = require('../../electron/main/ipc/app.cjs');
const { registerFocusIpc } = require('../../electron/main/ipc/focus.cjs');
const { registerNoticeIpc } = require('../../electron/main/ipc/notice.cjs');
const { registerTrayMenuIpc } = require('../../electron/main/ipc/tray-menu.cjs');
const { registerUpdateIpc } = require('../../electron/main/ipc/update.cjs');
const { registerWeatherIpc } = require('../../electron/main/ipc/weather.cjs');
const { registerWidgetPluginsIpc } = require('../../electron/main/ipc/widget-plugins.cjs');
const { registerWidgetRepoIpc } = require('../../electron/main/ipc/widget-repo.cjs');
const { createIpcMain, eventFrom } = require('./helpers.cjs');

test('九个领域模块注册恰好 56 个 IPC 通道，无重复无遗漏', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const sender = {};
  const window = { webContents: sender, hide() {} };
  const senderIs = (event, win) => Boolean(win && event && event.sender === win.webContents);

  registerAiIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => window,
    getAiStore: () => null,
    getAiClient: () => null,
    aiPublicState: () => ({}),
  });
  registerAppIpc(ipcMain, {
    app: { getVersion: () => '0.0.0', quit() {} },
    shell: {},
    senderIs,
    getPanelWindow: () => window,
    workbenchForSender: () => null,
    externalLinkUrl: () => '',
  });
  registerFocusIpc(ipcMain, {
    focusForSender: () => false,
    getFocus: () => null,
    focusSnapshot: () => ({}),
    focusWidgetEntry: () => null,
    autoFocusIsland() {},
    broadcastFocusState() {},
    getCompanion: () => null,
  });
  registerNoticeIpc(ipcMain, {
    senderIs,
    getNoticeWindow: () => null,
    getBallWindow: () => null,
    getPanelWindow: () => window,
    onNoticeReady() {},
    getActiveNotice: () => null,
    setNoticeHitRect() {},
    clampNumber: (value) => value,
    finishActiveNotice() {},
    getReminders: () => null,
  });
  registerTrayMenuIpc(ipcMain, {
    trayMenuForSender: () => null,
    trayMenuState: () => null,
    runTrayMenuAction: () => false,
    hideTrayMenu() {},
  });
  registerUpdateIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => window,
    getUpdateWindow: () => null,
    getUpdater: () => null,
    setDeferredVersion() {},
    openUpdateWindow() {},
    shell: {},
    updaterConfig: {},
    runtimePaths: { logsDir: () => '' },
  });
  registerWeatherIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => window,
    getIslandWindow: () => null,
    getForecastWindow: () => null,
    forecastPayload: () => null,
    closeForecast() {},
    getSettings: () => ({}),
    saveSettings() {},
    getWeather: () => null,
    getLastWeatherState: () => null,
  });
  registerWidgetPluginsIpc(ipcMain, {
    widgetsForSender: () => null,
    widgetScreenForSender: () => null,
    widgetPluginHostForSender: () => false,
    widgetScreenPayload: () => null,
    hideWidgetScreen() {},
    openWidgetPluginFolder: () => false,
    getWidgetPluginRegistry: () => null,
    reloadWidgetPlugins: () => false,
    widgetSnapshot: () => ({}),
    createSampleWidgetPlugin: () => ({}),
    getWidgetStore: () => null,
    broadcastWidgetPluginData() {},
  });
  registerWidgetRepoIpc(ipcMain, {
    widgetsForSender: () => null,
    getWidgetRepoService: () => null,
    getWidgetsWindow: () => null,
    getWidgetStore: () => null,
    broadcastWidgetsChanged() {},
    dialog: {},
    clipboard: {},
    exportWidgetDevKit() {},
    widgetDevPrompt: () => '',
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'ai:clear-key',
    'ai:get-state',
    'ai:save-config',
    'ai:test',
    'app:info',
    'app:open-external',
    'focus:get',
    'focus:pause',
    'focus:resume',
    'focus:start',
    'focus:stop',
    'forecast:get',
    'forecast:select',
    'notice:get-state',
    'tray-menu:action',
    'tray-menu:get',
    'update:cancel-download',
    'update:check',
    'update:close-window',
    'update:download',
    'update:get-state',
    'update:install',
    'update:open-log',
    'update:open-page',
    'update:postpone-install',
    'update:skip',
    'weather:get',
    'weather:refresh',
    'widget-plugins:create-sample',
    'widget-plugins:open-folder',
    'widget-plugins:reload',
    'widget-repo:config-save',
    'widget-repo:credentials-test',
    'widget-repo:delete',
    'widget-repo:dev-kit-export',
    'widget-repo:dev-prompt-copy',
    'widget-repo:get',
    'widget-repo:install',
    'widget-repo:preview',
    'widget-repo:preview-close',
    'widget-repo:publish-begin',
    'widget-repo:publish-cancel',
    'widget-repo:publish-commit',
    'widget-repo:refresh',
    'widget-screen:get',
    'widgets:plugin-data-get',
    'widgets:plugin-data-remove',
    'widgets:plugin-data-set',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'app:quit',
    'forecast:close',
    'notice:closed',
    'notice:hit-rect',
    'notice:ready',
    'tray-menu:close',
    'update:open-window',
    'widget-screen:close',
  ]);
});

test('AI IPC 只允许设置面板，保存时清洗配置并保持密钥隔离', async () => {
  const { ipcMain, handles } = createIpcMain();
  const panel = { webContents: {} };
  let saved = null;
  const aiStore = {
    save(next, apiKey) {
      saved = { next, apiKey };
      return { ok: true };
    },
    clearKey() {
      return { ok: true };
    },
    runtime() {
      return {
        config: { baseUrl: 'https://api.deepseek.com', textModel: 'deepseek-chat' },
        apiKey: 'sk-test',
      };
    },
  };
  let tested = null;
  registerAiIpc(ipcMain, {
    senderIs: (event, win) => event.sender === win.webContents,
    getPanelWindow: () => panel,
    getAiStore: () => aiStore,
    getAiClient: () => ({
      test(input) {
        tested = input;
        return { ok: true, message: '连接成功' };
      },
    }),
    aiPublicState: () => ({ hasKey: true, ready: true }),
  });

  const attacker = eventFrom({});
  const owner = eventFrom(panel.webContents);
  assert.equal(handles.get('ai:get-state')(attacker), null);
  assert.deepEqual(handles.get('ai:save-config')(attacker, {}), { ok: false, message: '无权限' });
  assert.deepEqual(await handles.get('ai:test')(attacker), { ok: false, message: '无权限' });

  const invalid = handles.get('ai:save-config')(owner, { baseUrl: 'http://insecure.test' });
  assert.equal(invalid.ok, false);
  const result = handles.get('ai:save-config')(owner, {
    baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    enabled: true,
    consent: true,
    textModel: 'deepseek-chat',
    apiKey: 'sk-secret',
    unknownField: 'ignored',
  });
  assert.equal(result.ok, true);
  assert.equal(saved.apiKey, 'sk-secret');
  assert.equal(saved.next.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal('unknownField' in saved.next, false);
  assert.equal(saved.next.includeTaskContext, true);

  assert.equal(handles.get('ai:clear-key')(owner).ok, true);
  assert.deepEqual(await handles.get('ai:test')(owner), { ok: true, message: '连接成功' });
  assert.deepEqual(tested, {
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'sk-test',
    model: 'deepseek-chat',
  });
});

test('App IPC 只允许工作台与网络窗口打开白名单外链', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const panel = { webContents: {} };
  const workbench = { webContents: {} };
  const network = { webContents: {} };
  let quit = 0;
  const opened = [];
  registerAppIpc(ipcMain, {
    app: { getVersion: () => '0.2.14', quit: () => (quit += 1) },
    shell: {
      async openExternal(url) {
        opened.push(url);
      },
    },
    senderIs: (event, win) => event.sender === win.webContents,
    getPanelWindow: () => panel,
    workbenchForSender: (sender) => (sender === workbench.webContents ? workbench : null),
    getNetworkWindow: () => network,
    externalLinkUrl: (raw) => (/^https?:\/\//.test(raw) ? raw : ''),
  });

  assert.equal(handles.get('app:info')(eventFrom(workbench.webContents)), null);
  const info = handles.get('app:info')(eventFrom(panel.webContents));
  assert.equal(info.version, '0.2.14');
  assert.equal(info.electron, process.versions.electron);

  assert.equal(
    await handles.get('app:open-external')(eventFrom(panel.webContents), 'https://a.test'),
    false
  );
  assert.equal(
    await handles.get('app:open-external')(eventFrom(workbench.webContents), 'file:///x'),
    false
  );
  assert.equal(
    await handles.get('app:open-external')(eventFrom(workbench.webContents), 'https://a.test'),
    true
  );
  assert.equal(
    await handles.get('app:open-external')(eventFrom(network.webContents), 'file:///x'),
    false
  );
  assert.equal(
    await handles.get('app:open-external')(eventFrom(network.webContents), 'https://b.test'),
    true
  );
  assert.deepEqual(opened, ['https://a.test', 'https://b.test']);

  listeners.get('app:quit')(eventFrom(workbench.webContents));
  assert.equal(quit, 0);
  listeners.get('app:quit')(eventFrom(panel.webContents));
  assert.equal(quit, 1);
});

test('专注 IPC 校验来源并在启动、暂停、继续、结束时广播状态', () => {
  const { ipcMain, handles } = createIpcMain();
  let allowed = false;
  let companionNote = null;
  let broadcasts = 0;
  let autoIsland = 0;
  const focus = {
    start: (input) => ({ ok: true, input }),
    pause: () => ({ ok: true, action: 'pause' }),
    resume: () => ({ ok: true, action: 'resume' }),
    stop: (reason) => ({ ok: true, reason }),
  };
  registerFocusIpc(ipcMain, {
    focusForSender: () => allowed,
    getFocus: () => focus,
    focusSnapshot: () => ({ status: 'running' }),
    focusWidgetEntry: () => ({ config: { minutes: 35 } }),
    autoFocusIsland: () => (autoIsland += 1),
    broadcastFocusState: () => (broadcasts += 1),
    getCompanion: () => ({ noteFocusStart: (minutes) => (companionNote = minutes) }),
  });

  assert.equal(handles.get('focus:get')({}), null);
  allowed = true;
  assert.deepEqual(handles.get('focus:get')({}), { status: 'running' });
  assert.equal(handles.get('focus:start')({}).ok, true);
  assert.equal(autoIsland, 1);
  assert.equal(companionNote, 35);
  assert.equal(handles.get('focus:pause')({}).action, 'pause');
  assert.equal(handles.get('focus:resume')({}).action, 'resume');
  assert.equal(handles.get('focus:stop')({}).reason, 'stopped');
  assert.equal(broadcasts, 4);
});

test('更新 IPC 区分设置页与更新窗权限，关闭窗口会推迟自动安装', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const panel = { webContents: {} };
  const updateWin = {
    webContents: {},
    hidden: 0,
    hide() {
      this.hidden += 1;
    },
  };
  let deferred = '';
  let postponed = 0;
  let openedWindow = 0;
  const openedUrls = [];
  const updater = {
    getState: () => ({ phase: 'available', latest: { version: '1.2.3' } }),
    postponeAutoInstall: () => (postponed += 1),
    download: () => 'download',
  };
  registerUpdateIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getPanelWindow: () => panel,
    getUpdateWindow: () => updateWin,
    getUpdater: () => updater,
    setDeferredVersion: (version) => {
      deferred = version;
    },
    openUpdateWindow: () => (openedWindow += 1),
    shell: {
      openExternal: async (url) => openedUrls.push(url),
      openPath: async (target) => openedUrls.push(target),
    },
    updaterConfig: { releasePage: 'https://example.com/release' },
    runtimePaths: { logsDir: () => 'C:/logs' },
  });

  assert.equal(handles.get('update:get-state')(eventFrom({})), null);
  assert.equal(handles.get('update:get-state')(eventFrom(panel.webContents)).phase, 'available');
  assert.equal(handles.get('update:download')(eventFrom(panel.webContents)), null);
  assert.equal(handles.get('update:download')(eventFrom(updateWin.webContents)), 'download');
  assert.deepEqual(handles.get('update:close-window')(eventFrom(panel.webContents)), {
    ok: false,
  });
  assert.deepEqual(handles.get('update:close-window')(eventFrom(updateWin.webContents)), {
    ok: true,
  });
  assert.equal(deferred, '1.2.3');
  assert.equal(updateWin.hidden, 1);
  assert.equal(postponed, 1);
  listeners.get('update:open-window')(eventFrom(panel.webContents));
  assert.equal(openedWindow, 1);
  assert.equal(handles.get('update:open-page')(eventFrom(panel.webContents)).ok, true);
  assert.equal(handles.get('update:open-log')(eventFrom(panel.webContents)).ok, true);
  assert.deepEqual(openedUrls, ['https://example.com/release', 'C:/logs']);
});

test('天气、通知、托盘和组件插件注册器保持 sender 校验与副作用', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const panel = { webContents: {} };
  const forecast = { webContents: {} };
  const noticeWin = { webContents: {} };
  const widgetsWin = { webContents: {} };
  let settings = { islandWeatherRegions: [{ id: 'beijing' }], islandWeatherActive: 'shanghai' };
  let savedSettings = null;
  let refreshCount = 0;
  let ready = 0;
  let hitRect = null;
  let finished = null;
  const storeCalls = [];
  registerWeatherIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getPanelWindow: () => panel,
    getIslandWindow: () => null,
    getForecastWindow: () => forecast,
    forecastPayload: () => ({ open: true }),
    closeForecast() {},
    getSettings: () => settings,
    saveSettings: (next) => {
      savedSettings = next;
      settings = next;
    },
    getWeather: () => ({
      snapshot: () => ({ active: settings.islandWeatherActive }),
      refresh: async () => {
        refreshCount += 1;
      },
    }),
    getLastWeatherState: () => null,
  });
  assert.equal(handles.get('forecast:get')(eventFrom(panel.webContents)), null);
  assert.deepEqual(handles.get('forecast:get')(eventFrom(forecast.webContents)), { open: true });
  assert.equal(handles.get('forecast:select')(eventFrom(forecast.webContents), 'missing'), null);
  assert.deepEqual(handles.get('forecast:select')(eventFrom(forecast.webContents), 'beijing'), {
    active: 'beijing',
  });
  assert.equal(savedSettings.islandWeatherActive, 'beijing');
  assert.equal(handles.get('weather:refresh')(eventFrom(forecast.webContents)).active, 'beijing');
  assert.equal(refreshCount, 1);

  registerNoticeIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getNoticeWindow: () => noticeWin,
    getBallWindow: () => null,
    getPanelWindow: () => panel,
    onNoticeReady: () => (ready += 1),
    getActiveNotice: () => ({ target: 'bar' }),
    setNoticeHitRect: (rect) => (hitRect = rect),
    clampNumber: (value, min, max) => Math.max(min, Math.min(max, value)),
    finishActiveNotice: (id, reason) => (finished = { id, reason }),
    getReminders: () => ({ snapshot: () => ({ next: 5 }) }),
  });
  listeners.get('notice:ready')(eventFrom(noticeWin.webContents));
  assert.equal(ready, 1);
  listeners.get('notice:hit-rect')(eventFrom(noticeWin.webContents), {
    x: 1,
    y: 2,
    width: 500,
    height: 2,
  });
  assert.deepEqual(hitRect, { x: 1, y: 2, width: 200, height: 8 });
  listeners.get('notice:closed')(eventFrom(noticeWin.webContents), {
    id: 'n-1',
    reason: 'weird',
  });
  assert.deepEqual(finished, { id: 'n-1', reason: 'timeout' });
  assert.deepEqual(handles.get('notice:get-state')(eventFrom(panel.webContents)), { next: 5 });

  registerTrayMenuIpc(ipcMain, {
    trayMenuForSender: (sender) => (sender === widgetsWin.webContents ? widgetsWin : null),
    trayMenuState: () => ({ open: true }),
    runTrayMenuAction: (action) => {
      storeCalls.push(action);
      return true;
    },
    hideTrayMenu: () => storeCalls.push('hide'),
  });
  assert.equal(handles.get('tray-menu:get')(eventFrom(panel.webContents)), null);
  assert.deepEqual(handles.get('tray-menu:get')(eventFrom(widgetsWin.webContents)), {
    open: true,
  });
  assert.equal(handles.get('tray-menu:action')(eventFrom(widgetsWin.webContents), 'open'), true);
  listeners.get('tray-menu:close')(eventFrom(widgetsWin.webContents));
  assert.deepEqual(storeCalls, ['open', 'hide']);

  const pluginCalls = [];
  registerWidgetPluginsIpc(ipcMain, {
    widgetsForSender: (sender) => (sender === widgetsWin.webContents ? widgetsWin : null),
    widgetScreenForSender: () => null,
    widgetPluginHostForSender: (event) => event.sender === widgetsWin.webContents,
    widgetScreenPayload: () => null,
    hideWidgetScreen() {},
    openWidgetPluginFolder: () => {
      pluginCalls.push('open');
      return true;
    },
    getWidgetPluginRegistry: () => ({ root: 'C:/plugins' }),
    reloadWidgetPlugins: () => true,
    widgetSnapshot: () => ({ widgets: [] }),
    createSampleWidgetPlugin: () => ({ id: 'hello-widget' }),
    getWidgetStore: () => ({
      getPluginData: (id) => ({ id, value: 1 }),
      setPluginData: (id, key, value) => {
        pluginCalls.push(['set', id, key, value]);
        return { ok: true };
      },
      removePluginData: () => ({ ok: true }),
    }),
    broadcastWidgetPluginData: (id) => pluginCalls.push(['broadcast', id]),
  });
  assert.deepEqual(handles.get('widget-plugins:open-folder')(eventFrom(widgetsWin.webContents)), {
    ok: true,
    path: 'C:/plugins',
  });
  assert.deepEqual(
    handles.get('widgets:plugin-data-get')(eventFrom(widgetsWin.webContents), 'w1'),
    {
      ok: true,
      data: { id: 'w1', value: 1 },
    }
  );
  assert.deepEqual(
    handles.get('widgets:plugin-data-set')(eventFrom(widgetsWin.webContents), {
      id: 'w1',
      key: 'k',
      value: 2,
    }),
    { ok: true }
  );
  assert.deepEqual(pluginCalls, ['open', ['set', 'w1', 'k', 2], ['broadcast', 'w1']]);
});

test('组件仓库 IPC 校验来源，安装/删除联动刷新与清理实例', async () => {
  const { ipcMain, handles } = createIpcMain();
  const widgetsWin = { webContents: {} };
  const actions = [];
  const removed = [];
  const widgetStore = {
    get: () => ({
      widgets: [
        { id: 'w1', type: 'hello-widget' },
        { id: 'w2', type: 'other' },
      ],
    }),
    remove: (id) => removed.push(id),
    save: () => actions.push('save'),
  };
  const service = {
    getSnapshot: () => ({ repositories: [] }),
    install: async () => ({ ok: true, id: 'hello-widget' }),
    delete: async () => ({ ok: true }),
    beginPublish: async (folder) => ({ ok: true, folder }),
    commitPublish: async (token, options) => ({ ok: true, token, options }),
    cancelPublish: (token) => ({ ok: true, token }),
  };
  registerWidgetRepoIpc(ipcMain, {
    widgetsForSender: (sender) => (sender === widgetsWin.webContents ? widgetsWin : null),
    getWidgetRepoService: () => service,
    getWidgetsWindow: () => widgetsWin,
    getWidgetStore: () => widgetStore,
    broadcastWidgetsChanged: () => actions.push('broadcast'),
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: ['C:/plugins/hello-widget'] }),
    },
    clipboard: { writeText: (text) => actions.push(['copy', text]) },
    exportWidgetDevKit: async (dir) => ({ ok: true, dir }),
    widgetDevPrompt: () => 'prompt',
  });

  assert.equal(handles.get('widget-repo:get')(eventFrom({})), null);
  assert.deepEqual(handles.get('widget-repo:get')(eventFrom(widgetsWin.webContents)), {
    repositories: [],
  });
  assert.equal(
    (await handles.get('widget-repo:install')(eventFrom(widgetsWin.webContents), {})).ok,
    true
  );
  assert.equal(
    (
      await handles.get('widget-repo:delete')(eventFrom(widgetsWin.webContents), {
        id: 'hello-widget',
        removeInstances: true,
      })
    ).ok,
    true
  );
  assert.deepEqual(removed, ['w1']);
  assert.equal(actions.filter((item) => item === 'broadcast').length, 2);
  assert.equal(actions.includes('save'), true);
  assert.deepEqual(
    await handles.get('widget-repo:publish-begin')(eventFrom(widgetsWin.webContents)),
    { ok: true, folder: 'C:/plugins/hello-widget' }
  );
  assert.deepEqual(
    await handles.get('widget-repo:publish-commit')(eventFrom(widgetsWin.webContents), {
      token: 't1',
      allowForeign: true,
    }),
    { ok: true, token: 't1', options: { allowForeign: true } }
  );
  assert.deepEqual(handles.get('widget-repo:dev-prompt-copy')(eventFrom(widgetsWin.webContents)), {
    ok: true,
  });
  assert.deepEqual(actions.at(-1), ['copy', 'prompt']);
});
