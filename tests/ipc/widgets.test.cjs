// P4 IPC 领域测试：widgets / quick-apps 的通道集合、边界与关键副作用。
const test = require('node:test');
const assert = require('node:assert/strict');

const { registerWidgetsIpc } = require('../../electron/main/ipc/widgets.cjs');
const { registerQuickAppsIpc } = require('../../electron/main/ipc/quick-apps.cjs');
const { createIpcMain, eventFrom } = require('./helpers.cjs');

function windowStub(calls, name) {
  return {
    webContents: {},
    minimized: 0,
    maximized: false,
    minimize() {
      this.minimized += 1;
      calls.push(`${name}:minimize`);
    },
    maximize() {
      this.maximized = true;
    },
    unmaximize() {
      this.maximized = false;
    },
    isMaximized() {
      return this.maximized;
    },
    close() {
      calls.push(`${name}:close`);
    },
    isDestroyed: () => false,
  };
}

test('widgets IPC：13 个通道、插件宿主权限、上岛/上屏与移除清理', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub(actions, 'ball');
  const widgets = windowStub(actions, 'widgets');
  const island = windowStub(actions, 'island');
  const islandWidget = windowStub(actions, 'island-widget');
  const screen = windowStub(actions, 'screen');
  let storeState = {
    widgets: [
      { id: 'salary', type: 'salary-timer', onIsland: false, onScreen: false, config: {} },
      { id: 'focus', type: 'focus-timer', onIsland: false, onScreen: false, config: {} },
      { id: 'quick', type: 'quick-apps', onIsland: false, onScreen: false, config: {} },
    ],
  };
  let storeSaves = 0;
  const store = {
    get: () => storeState,
    add: (type, config) => {
      const widget = { id: 'new', type, config, onIsland: false, onScreen: false };
      storeState.widgets.push(widget);
      return { ok: true, widget };
    },
    update: (id, config) => {
      const widget = storeState.widgets.find((entry) => entry.id === id);
      if (!widget) return { ok: false, error: 'missing' };
      widget.config = config;
      return { ok: true, widget };
    },
    setIsland: (id, onIsland) => {
      const widget = storeState.widgets.find((entry) => entry.id === id);
      if (!widget) return { ok: false, error: 'missing' };
      widget.onIsland = onIsland;
      return { ok: true, widget };
    },
    remove: (id) => {
      const index = storeState.widgets.findIndex((entry) => entry.id === id);
      if (index < 0) return { ok: false, error: 'missing' };
      storeState.widgets.splice(index, 1);
      return { ok: true };
    },
    save: () => {
      storeSaves += 1;
    },
    setScreen: (id, patch) => actions.push(['setScreen', id, patch]),
  };
  const destroyedScreen = {
    isDestroyed: () => false,
    destroy: () => actions.push('destroy-screen'),
  };
  const screenWins = new Map([['quick', destroyedScreen]]);
  const configWin = {
    webContents: {},
    isDestroyed: () => false,
    close: () => actions.push('close-config-win'),
  };
  let quickAppsWinId = 'quick';
  let islandWidgetId = 'quick';
  let quickAppsConfigId = 'quick';
  let focusAutoIslanded = true;
  let showResult = { ok: true };
  const focus = { stop: (reason) => actions.push(['focus-stop', reason]) };
  registerWidgetsIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    widgetsForSender: (sender) => (sender === widgets.webContents ? widgets : null),
    widgetScreenForSender: (sender) => (sender === screen.webContents ? screen : null),
    widgetPluginHostForSender: (event) =>
      event.sender === widgets.webContents || event.sender === island.webContents,
    systemForSender: (event) =>
      event.sender === widgets.webContents || event.sender === island.webContents,
    getBallWindow: () => ball,
    getIslandWidgetWindow: () => islandWidget,
    getWidgetStore: () => store,
    getSettings: () => ({ islandEnabled: true }),
    widgetSnapshot: () => ({ ...storeState, focusAutoIslanded }),
    currentSystemState: () => ({ memory: 42 }),
    openWidgets: () => actions.push('open-widgets'),
    widgetDefinition: (type) => ({
      surfaces: { island: type === 'salary-timer' || type === 'focus-timer' },
    }),
    focusWidgetEntry: () => ({ id: 'focus', config: {} }),
    setFocusAutoIslanded: (value) => {
      focusAutoIslanded = value;
    },
    getFocus: () => focus,
    getOvertimeWatch: () => ({ checkNow: () => actions.push('overtime-check') }),
    getWorkClock: () => ({
      checkNow: (reason) => actions.push(['work-clock-check', reason]),
      setManualClock: () => ({ ok: true, day: '2026-12-16', written: ['salary'] }),
    }),
    broadcastIslandWidgets: () => actions.push('broadcast-island'),
    broadcastWidgetsChanged: () => actions.push('broadcast-widgets'),
    broadcastWidgetScreens: () => actions.push('broadcast-screens'),
    syncSystemMonitor: () => actions.push('sync-system'),
    showWidgetScreen: () => showResult,
    hideWidgetScreen: () => showResult,
    widgetScreenWins: screenWins,
    quickAppsWidget: (id) => (id === 'quick' ? { id: 'quick' } : null),
    getQuickAppsWindowId: () => quickAppsWinId,
    closeQuickAppsWindow: () => {
      actions.push('close-quick-apps');
      quickAppsWinId = null;
    },
    getIslandWidgetId: () => islandWidgetId,
    closeIslandWidget: () => actions.push('close-island-widget'),
    getQuickAppsConfigId: () => quickAppsConfigId,
    getQuickAppsConfigWindow: () => configWin,
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'system:get',
    'widgets:add',
    'widgets:flex-clock',
    'widgets:get',
    'widgets:island',
    'widgets:remove',
    'widgets:screen',
    'widgets:update',
    'widgets:window-state',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'widgets:close',
    'widgets:minimize',
    'widgets:open',
    'widgets:toggle-maximize',
  ]);

  listeners.get('widgets:open')(eventFrom(ball.webContents));
  listeners.get('widgets:open')(eventFrom(screen.webContents));
  listeners.get('widgets:open')(eventFrom(island.webContents));
  assert.equal(actions.filter((item) => item === 'open-widgets').length, 2);
  assert.equal(handles.get('widgets:get')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('widgets:get')(eventFrom(widgets.webContents)).widgets.length, 3);
  assert.equal(handles.get('system:get')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('system:get')(eventFrom(island.webContents)), { memory: 42 });

  actions.length = 0;
  const added = handles.get('widgets:add')(eventFrom(widgets.webContents), {
    type: 'salary-timer',
    config: { salary: 10000 },
  });
  assert.equal(added.widget.id, 'new');
  assert.deepEqual(actions, [
    'broadcast-island',
    'broadcast-widgets',
    'sync-system',
    'overtime-check',
    ['work-clock-check', 'config'],
  ]);
  assert.equal(handles.get('widgets:add')(eventFrom(island.webContents), {}), null);

  actions.length = 0;
  assert.equal(
    handles.get('widgets:update')(eventFrom(island.webContents), {
      id: 'new',
      config: { salary: 12000 },
    }).widget.config.salary,
    12000
  );
  assert.deepEqual(actions, [
    'broadcast-island',
    'broadcast-widgets',
    'broadcast-screens',
    'overtime-check',
    ['work-clock-check', 'config'],
  ]);
  assert.equal(handles.get('widgets:update')(eventFrom(ball.webContents), {}), null);

  assert.equal(
    handles.get('widgets:island')(eventFrom(widgets.webContents), {
      id: 'focus',
      onIsland: true,
    }).widget.onIsland,
    true
  );
  assert.equal(focusAutoIslanded, false);
  assert.equal(
    handles.get('widgets:island')(eventFrom(widgets.webContents), {
      id: 'quick',
      onIsland: true,
    }).error,
    'surface'
  );

  assert.deepEqual(
    handles.get('widgets:flex-clock')(eventFrom(islandWidget.webContents), { at: 123 }),
    { ok: true, workClock: { day: '2026-12-16', written: ['salary'] } }
  );
  const boardClock = handles.get('widgets:flex-clock')(eventFrom(widgets.webContents), { at: 123 });
  assert.equal(boardClock.ok, true);
  assert.equal(boardClock.workClock.day, '2026-12-16');
  assert.ok(boardClock.widgets);
  assert.equal(handles.get('widgets:flex-clock')(eventFrom(ball.webContents), {}), null);

  assert.equal(
    handles.get('widgets:remove')(eventFrom(widgets.webContents), 'quick').removed,
    true
  );
  assert.equal(actions.includes('destroy-screen'), true);
  assert.equal(actions.includes('close-quick-apps'), true);
  assert.equal(actions.includes('close-island-widget'), true);
  assert.equal(actions.includes('close-config-win'), true);
  assert.equal(actions.includes('broadcast-island'), true);
  assert.equal(actions.includes('sync-system'), true);
  assert.equal(storeSaves, 4);
  focusAutoIslanded = true;
  handles.get('widgets:remove')(eventFrom(widgets.webContents), 'focus');
  assert.equal(focusAutoIslanded, false);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'focus-stop'),
    [['focus-stop', 'removed']]
  );

  assert.deepEqual(handles.get('widgets:window-state')(eventFrom(ball.webContents)), {
    maximized: false,
  });
  widgets.maximize();
  assert.deepEqual(handles.get('widgets:window-state')(eventFrom(widgets.webContents)), {
    maximized: true,
  });
  listeners.get('widgets:toggle-maximize')(eventFrom(widgets.webContents));
  assert.equal(widgets.maximized, false);
  listeners.get('widgets:minimize')(eventFrom(widgets.webContents));
  listeners.get('widgets:close')(eventFrom(widgets.webContents));
  assert.equal(widgets.minimized, 1);
  assert.equal(actions.includes('widgets:close'), true);

  showResult = { ok: true };
  assert.equal(
    handles.get('widgets:screen')(eventFrom(widgets.webContents), {
      id: 'salary',
      onScreen: true,
    }).widgets.length,
    2
  );
  showResult = { ok: false, error: 'limit' };
  assert.equal(
    handles.get('widgets:screen')(eventFrom(widgets.webContents), {
      id: 'salary',
      onScreen: true,
    }).error,
    'limit'
  );
  assert.equal(handles.get('widgets:screen')(eventFrom(ball.webContents), {}), null);
});

test('quick-apps IPC：11 个通道、应用打开分支、配置保存与窗口尺寸', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const widgets = windowStub(actions, 'widgets');
  const island = windowStub(actions, 'island');
  const islandWidget = windowStub(actions, 'island-widget');
  const quickApps = windowStub(actions, 'quick-apps');
  const configWin = windowStub(actions, 'config');
  const ball = windowStub(actions, 'ball');
  quickApps.setAlwaysOnTop = (...args) => actions.push(['alwaysOnTop', ...args]);
  let quickAppsWinId = 'quick-1';
  let configId = 'quick-1';
  let config = {
    folders: [
      {
        id: 'folder-1',
        name: '常用',
        apps: [
          { id: 'uri', name: '设置', path: 'ms-settings:display', source: 'system' },
          { id: 'wechat', name: '微信', path: 'C:/Apps/WeChat.exe', source: 'shortcut' },
          { id: 'running', name: '运行中', path: 'C:/Apps/Run.exe', source: 'running' },
          { id: 'exe', name: '工具', path: 'C:/Apps/tool.exe', source: 'shortcut' },
        ],
      },
    ],
    window: { width: 480, height: 520, topmost: true },
  };
  const widget = { id: 'quick-1', type: 'quick-apps', config };
  let storeSaves = 0;
  const store = {
    update: (id, next) => {
      if (id !== 'quick-1') return { ok: false, error: 'missing' };
      widget.config = next;
      return { ok: true, widget };
    },
    save: () => {
      storeSaves += 1;
    },
    setScreen: (id, patch) => actions.push(['setScreen', id, patch]),
  };
  let dialogResult = { canceled: false, filePaths: ['C:/Apps/tool.exe'] };
  let openPathResult = '';
  const shellCalls = [];
  const messageOpened = [];
  registerQuickAppsIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    widgetsForSender: (sender) => (sender === widgets.webContents ? widgets : null),
    quickAppsForSender: (sender) => (sender === quickApps.webContents ? quickApps : null),
    quickAppsConfigForSender: (sender) => (sender === configWin.webContents ? configWin : null),
    getIslandWindow: () => island,
    getIslandWidgetWindow: () => islandWidget,
    getQuickAppsWindow: () => quickApps,
    getQuickAppsConfigWindow: () => configWin,
    getQuickAppsWindowId: () => quickAppsWinId,
    getQuickAppsConfigId: () => configId,
    getWidgetStore: () => store,
    quickAppsWidget: (id) => (id === 'quick-1' ? widget : null),
    quickAppsSnapshot: (id) => ({ id, config: widget.config }),
    quickAppIcon: async (target) => `icon:${target}`,
    refreshQuickAppsIcons: async (id) => actions.push(['refresh-icons', id]),
    searchQuickAppCatalog: async (text) => [{ text }],
    openQuickAppsConfig: (id) => {
      actions.push(['open-config', id]);
      return { ok: true };
    },
    closeQuickAppsWindow: () => {
      actions.push('close-window');
      quickAppsWinId = null;
    },
    scheduleQuickAppsPersist: () => actions.push('schedule-persist'),
    sendQuickAppsState: () => actions.push('send-state'),
    broadcastWidgetsChanged: () => actions.push('broadcast-widgets'),
    broadcastIslandWidgets: () => actions.push('broadcast-island'),
    broadcastWidgetScreens: () => actions.push('broadcast-screens'),
    quickAppsHeader: 32,
    shell: {
      openExternal: async (target) => {
        shellCalls.push(['external', target]);
      },
      openPath: async (target) => {
        shellCalls.push(['path', target]);
        return openPathResult;
      },
    },
    messageApps: {
      openApp: async (app) => {
        messageOpened.push(app);
        return { ok: true, running: true };
      },
    },
    dialog: {
      showOpenDialog: async () => dialogResult,
    },
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'quick-apps:config-get',
    'quick-apps:config-save',
    'quick-apps:get',
    'quick-apps:open',
    'quick-apps:open-config',
    'quick-apps:pick',
    'quick-apps:resize',
    'quick-apps:search',
    'quick-apps:topmost',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), ['quick-apps:close', 'quick-apps:config-close']);

  assert.equal(handles.get('quick-apps:get')(eventFrom(ball.webContents)), null);
  assert.equal(handles.get('quick-apps:get')(eventFrom(quickApps.webContents)).id, 'quick-1');

  assert.deepEqual(await handles.get('quick-apps:open')(eventFrom(ball.webContents), {}), {
    ok: false,
    error: '无权限',
  });
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(widgets.webContents), { widgetId: 'missing' }),
    { ok: false, error: '组件不存在' }
  );
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(widgets.webContents), {
      widgetId: 'quick-1',
      appId: 'missing',
    }),
    { ok: false, error: '应用不在快捷应用中' }
  );
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(widgets.webContents), {
      widgetId: 'quick-1',
      appId: 'uri',
    }),
    { ok: true }
  );
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(island.webContents), {
      widgetId: 'quick-1',
      appId: 'wechat',
    }),
    { ok: true, running: true }
  );
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(islandWidget.webContents), {
      widgetId: 'quick-1',
      appId: 'running',
    }),
    { ok: true, running: true }
  );
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(quickApps.webContents), {
      widgetId: 'quick-1',
      appId: 'exe',
    }),
    { ok: true }
  );
  assert.deepEqual(shellCalls, [
    ['external', 'ms-settings:display'],
    ['path', 'C:/Apps/tool.exe'],
  ]);
  assert.deepEqual(
    messageOpened.map((app) => app.path),
    ['C:/Apps/WeChat.exe', 'C:/Apps/Run.exe']
  );
  openPathResult = 'launch failed';
  assert.deepEqual(
    await handles.get('quick-apps:open')(eventFrom(configWin.webContents), {
      widgetId: 'quick-1',
      appId: 'exe',
    }),
    { ok: false, error: 'launch failed' }
  );

  assert.deepEqual(handles.get('quick-apps:open-config')(eventFrom(ball.webContents), {}), {
    ok: false,
    error: '无权限',
  });
  assert.deepEqual(
    handles.get('quick-apps:open-config')(eventFrom(widgets.webContents), { id: 'quick-1' }),
    {
      ok: true,
    }
  );
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'open-config'),
    [['open-config', 'quick-1']]
  );

  assert.equal(await handles.get('quick-apps:config-get')(eventFrom(quickApps.webContents)), null);
  const configSnapshot = await handles.get('quick-apps:config-get')(
    eventFrom(configWin.webContents)
  );
  assert.equal(configSnapshot.id, 'quick-1');
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'refresh-icons'),
    [['refresh-icons', 'quick-1']]
  );

  actions.length = 0;
  const saved = await handles.get('quick-apps:config-save')(eventFrom(configWin.webContents), {
    config: {
      folders: [
        {
          id: 'folder-1',
          name: '常用',
          apps: [
            { id: 'a', name: 'A', path: 'C:/A.exe' },
            {
              id: 'b',
              name: 'B',
              path: 'C:/B.exe',
              iconCustom: true,
              icon: 'data:image/png;base64,AAAA',
            },
          ],
        },
      ],
    },
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.config.folders[0].apps[0].icon, 'icon:C:/A.exe');
  assert.equal(saved.config.folders[0].apps[1].icon, 'data:image/png;base64,AAAA');
  assert.deepEqual(actions, [
    'broadcast-widgets',
    'broadcast-island',
    'broadcast-screens',
    'send-state',
  ]);
  assert.equal(storeSaves, 1);

  assert.deepEqual(
    await handles.get('quick-apps:search')(eventFrom(quickApps.webContents), { text: 'x' }),
    []
  );
  assert.deepEqual(
    await handles.get('quick-apps:search')(eventFrom(configWin.webContents), { text: 'abc' }),
    [{ text: 'abc' }]
  );

  assert.deepEqual(await handles.get('quick-apps:pick')(eventFrom(quickApps.webContents)), {
    ok: false,
    error: '无权限',
  });
  assert.deepEqual(await handles.get('quick-apps:pick')(eventFrom(configWin.webContents)), {
    ok: true,
    app: {
      name: 'tool',
      path: 'C:/Apps/tool.exe',
      icon: 'icon:C:/Apps/tool.exe',
      source: 'shortcut',
    },
  });
  dialogResult = { canceled: true, filePaths: [] };
  assert.deepEqual(await handles.get('quick-apps:pick')(eventFrom(configWin.webContents)), {
    ok: false,
    canceled: true,
  });

  assert.equal(handles.get('quick-apps:topmost')(eventFrom(ball.webContents), true), null);
  assert.deepEqual(handles.get('quick-apps:topmost')(eventFrom(quickApps.webContents), true), {
    ok: true,
    topmost: true,
  });
  assert.equal(widget.config.window.topmost, true);
  assert.equal(actions.includes('send-state'), true);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'alwaysOnTop'),
    [['alwaysOnTop', true, 'floating']]
  );

  quickApps.x = 10;
  quickApps.y = 20;
  quickApps.getBounds = () => ({ x: 10, y: 20, width: 480, height: 520 });
  quickApps.setBounds = (bounds) => actions.push(['bounds', bounds]);
  assert.deepEqual(
    handles.get('quick-apps:resize')(eventFrom(quickApps.webContents), {
      width: 100,
      height: 100,
    }),
    { ok: true, width: 360, height: 292 }
  );
  assert.deepEqual(actions.filter((item) => Array.isArray(item) && item[0] === 'bounds').at(-1), [
    'bounds',
    { x: 10, y: 20, width: 360, height: 292 },
  ]);
  assert.equal(
    handles.get('quick-apps:resize')(eventFrom(quickApps.webContents), {
      width: 9999,
      height: 9999,
    }).width,
    720
  );
  assert.equal(actions.includes('schedule-persist'), true);

  actions.length = 0;
  listeners.get('quick-apps:close')(eventFrom(quickApps.webContents));
  assert.equal(actions.includes('close-window'), true);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'setScreen'),
    [['setScreen', 'quick-1', { visible: false }]]
  );
  assert.equal(actions.includes('broadcast-widgets'), true);
  assert.equal(quickAppsWinId, null);

  listeners.get('quick-apps:config-close')(eventFrom(quickApps.webContents));
  listeners.get('quick-apps:config-close')(eventFrom(configWin.webContents));
  assert.equal(actions.filter((item) => item === 'config:close').length, 1);
});
