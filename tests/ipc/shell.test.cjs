// 桌面壳交互 IPC 测试：ball / bar 与 island / quick-add。
const test = require('node:test');
const assert = require('node:assert/strict');

const { registerBallIpc } = require('../../electron/main/ipc/ball.cjs');
const { registerIslandIpc } = require('../../electron/main/ipc/island.cjs');
const { createIpcMain, eventFrom } = require('./helpers.cjs');

function windowStub(webContents = {}) {
  return {
    webContents,
    isDestroyed: () => false,
    isVisible: () => false,
    minimize() {},
    maximize() {},
    unmaximize() {},
    isMaximized: () => false,
    close() {},
  };
}

test('ball / bar IPC：11 个通道、拖拽状态机、避让与右键菜单', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub();
  const panel = windowStub();
  const bar = windowStub();
  const bounds = { x: 100, y: 200, width: 300, height: 300 };
  ball.getBounds = () => bounds;
  const positions = [];
  ball.setPosition = (x, y) => positions.push([x, y]);
  let panelVisible = false;
  panel.isVisible = () => panelVisible;
  let mediaState = { playing: true };
  let mediaStatus = { state: 'playing' };
  let dragStart = null;
  let draggingBall = false;
  let islandDragHidden = false;
  let throwFast = false;
  const settings = { size: 36 };
  registerBallIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getBallWindow: () => ball,
    getPanelWindow: () => panel,
    getBarWindow: () => bar,
    getSettings: () => settings,
    setInteractive: (value) => actions.push(['interactive', value]),
    getMediaState: () => mediaState,
    getMediaStatus: () => mediaStatus,
    getDraggingBall: () => draggingBall,
    setSideMenuOpen: (open) => actions.push(['side-menu', open]),
    getDragStart: () => dragStart,
    setDragStart: (value) => {
      dragStart = value;
    },
    setDraggingBall: (value) => {
      draggingBall = value;
    },
    setIslandDragHidden: (value) => {
      islandDragHidden = value;
    },
    stopBallThrow: () => actions.push('stop-throw'),
    startBallThrow: (motion) => {
      actions.push(['throw', motion]);
      return throwFast;
    },
    snapAfterDrag: () => actions.push('snap'),
    cancelActiveNotice: (reason) => actions.push(['cancel-notice', reason]),
    hideMessageWindow: () => actions.push('hide-message'),
    syncIsland: () => actions.push('sync-island'),
    emitBallAlignment: () => actions.push('align'),
    updateMessageWindow: () => actions.push('update-message'),
    wakeReminders: () => actions.push('wake-reminders'),
    clearAvoidPaused: () => actions.push('clear-paused'),
    pauseAvoidForCurrent: () => actions.push('pause-for-current'),
    exitAvoid: () => actions.push('exit-avoid'),
    openTrayMenu: async (source) => actions.push(['menu', source]),
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'ball:drag-end',
    'ball:drag-start',
    'ball:music-state',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'ball:align-request',
    'ball:context-menu',
    'ball:drag-cancel',
    'ball:drag-move',
    'ball:interactive',
    'ball:pointer-leave',
    'ball:side-menu',
    'bar:activate',
  ]);

  listeners.get('ball:interactive')(eventFrom(ball.webContents), true);
  listeners.get('ball:interactive')(eventFrom(bar.webContents), true);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'interactive'),
    [['interactive', true]]
  );

  assert.deepEqual(handles.get('ball:music-state')(eventFrom(bar.webContents)), {
    playing: false,
    source: '',
  });
  assert.deepEqual(handles.get('ball:music-state')(eventFrom(ball.webContents)), {
    playing: true,
    watcher: 'playing',
  });
  mediaState = { playing: false };
  mediaStatus = { state: 'paused' };
  assert.deepEqual(handles.get('ball:music-state')(eventFrom(ball.webContents)), {
    playing: false,
    watcher: 'paused',
  });

  panelVisible = true;
  listeners.get('ball:pointer-leave')(eventFrom(ball.webContents));
  assert.equal(actions.includes('clear-paused'), false);
  panelVisible = false;
  listeners.get('ball:pointer-leave')(eventFrom(ball.webContents));
  listeners.get('ball:pointer-leave')(eventFrom(bar.webContents));
  assert.equal(actions.filter((item) => item === 'clear-paused').length, 1);
  listeners.get('ball:align-request')(eventFrom(ball.webContents));
  listeners.get('ball:align-request')(eventFrom(bar.webContents));
  assert.equal(actions.filter((item) => item === 'align').length, 1);
  listeners.get('ball:side-menu')(eventFrom(bar.webContents), true);
  listeners.get('ball:side-menu')(eventFrom(ball.webContents), true);
  listeners.get('ball:side-menu')(eventFrom(ball.webContents), false);
  assert.deepEqual(
    actions.filter((item) => item[0] === 'side-menu'),
    [
      ['side-menu', true],
      ['side-menu', false],
    ]
  );

  assert.equal(handles.get('ball:drag-start')(eventFrom(bar.webContents)), null);
  actions.length = 0;
  assert.deepEqual(handles.get('ball:drag-start')(eventFrom(ball.webContents)), bounds);
  assert.deepEqual(dragStart, bounds);
  assert.equal(islandDragHidden, false);
  assert.deepEqual(actions, [
    'stop-throw',
    ['cancel-notice', 'cancelled'],
    'hide-message',
    'align',
  ]);

  listeners.get('ball:drag-move')(eventFrom(ball.webContents), { dx: 12.4, dy: -8.6 });
  assert.equal(draggingBall, true);
  assert.equal(islandDragHidden, true);
  assert.deepEqual(actions.slice(-2), ['sync-island', 'align']);
  assert.deepEqual(positions.at(-1), [112, 191]);
  listeners.get('ball:drag-move')(eventFrom(ball.webContents), { dx: 'bad', dy: 1 });
  assert.equal(positions.length, 1);
  listeners.get('ball:drag-move')(eventFrom(bar.webContents), { dx: 1, dy: 1 });
  assert.equal(positions.length, 1);

  actions.length = 0;
  throwFast = true;
  assert.deepEqual(handles.get('ball:drag-end')(eventFrom(ball.webContents), 'fast'), settings);
  assert.equal(dragStart, null);
  assert.equal(draggingBall, false);
  assert.deepEqual(actions, [['throw', 'fast']]);

  actions.length = 0;
  throwFast = false;
  handles.get('ball:drag-start')(eventFrom(ball.webContents));
  actions.length = 0;
  assert.deepEqual(handles.get('ball:drag-end')(eventFrom(ball.webContents), null), settings);
  assert.equal(islandDragHidden, false);
  assert.deepEqual(actions, [
    ['throw', null],
    'snap',
    'sync-island',
    'update-message',
    'wake-reminders',
  ]);

  actions.length = 0;
  handles.get('ball:drag-start')(eventFrom(ball.webContents));
  listeners.get('ball:drag-cancel')(eventFrom(ball.webContents));
  assert.equal(dragStart, null);
  assert.equal(draggingBall, false);
  assert.equal(islandDragHidden, false);
  assert.deepEqual(actions.slice(-2), ['sync-island', 'update-message']);

  actions.length = 0;
  listeners.get('ball:context-menu')(eventFrom(ball.webContents));
  listeners.get('ball:context-menu')(eventFrom(bar.webContents));
  listeners.get('bar:activate')(eventFrom(bar.webContents));
  listeners.get('bar:activate')(eventFrom(ball.webContents));
  assert.deepEqual(actions, [['menu', 'ball'], 'pause-for-current', 'exit-avoid']);
});

test('island / quick-add IPC：18 个通道、状态同步、菜单动作与快捷输入', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub();
  const island = windowStub();
  const islandMenu = windowStub();
  const islandWidget = windowStub();
  const quickAddWin = windowStub();
  let measuredWidth = 100;
  let speech = 'hello';
  let schedule = [{ id: 's1' }];
  let menuKind = 'widget';
  let menuWidgetId = 'w1';
  let focus = {
    start: (input) => {
      actions.push(['focus-start', input]);
      return { ok: true };
    },
  };
  let focusEntry = { config: { minutes: 25 } };
  const settings = { theme: 'dark', islandEnabled: true };
  const lyricsPayload = { line: 'lrc' };
  const companion = { noteFocusStart: (minutes) => actions.push(['focus-note', minutes]) };
  registerIslandIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    quickAddForSender: (event) => Boolean(event && event.sender === quickAddWin.webContents),
    getIslandWindow: () => island,
    getIslandMenuWindow: () => islandMenu,
    getIslandWidgetWindow: () => islandWidget,
    getSettings: () => settings,
    getWeather: () => ({ snapshot: () => ({ temp: 20 }) }),
    getLastWeatherState: () => null,
    toggleSalaryVisibility: () => actions.push('toggle-salary'),
    getIslandMeasuredWidth: () => measuredWidth,
    setIslandMeasuredWidth: (value) => {
      measuredWidth = value;
    },
    getIslandSpeech: () => speech,
    getIslandSchedule: () => schedule,
    getIslandMenuKind: () => menuKind,
    getIslandMenuWidgetId: () => menuWidgetId,
    getFocus: () => focus,
    islandStateSnapshot: () => ({ visible: true }),
    islandWidgetList: () => [{ id: 'w1' }],
    focusSnapshot: () => ({ status: 'idle' }),
    currentSystemState: () => ({ cpu: 10 }),
    lyricsPayload: () => lyricsPayload,
    quickAddPayload: () => ({ theme: 'dark' }),
    islandMenuPayload: () => ({ kind: menuKind }),
    islandWidgetPayload: () => ({ id: 'w1' }),
    setIslandInteractive: (value) => actions.push(['island-interactive', value]),
    toggleForecast: () => actions.push('toggle-forecast'),
    toggleCalendarBrief: () => actions.push('toggle-calendar'),
    toggleIslandWidget: (id) => actions.push(['toggle-widget', id]),
    clearIslandSpeech: (reason) => actions.push(['clear-speech', reason]),
    toggleQuickAdd: () => actions.push('toggle-quick-add'),
    closeQuickAdd: () => actions.push('close-quick-add'),
    showSearchWindow: (prefill) => actions.push(['show-search', prefill]),
    focusWidgetEntry: () => focusEntry,
    autoFocusIsland: () => actions.push('auto-focus-island'),
    broadcastFocusState: () => actions.push('broadcast-focus'),
    getCompanion: () => companion,
    addTaskRecord: (parsed) => {
      actions.push(['add-task', parsed.title]);
      return { ok: true, task: { id: 'task-1', title: parsed.title } };
    },
    sayIsland: (text, options) => actions.push(['say', text, options]),
    openIslandWidgetMenu: async (payload) => actions.push(['widget-menu', payload]),
    closeIslandWidgetMenu: () => actions.push('close-widget-menu'),
    openNowPlaying: async () => actions.push('open-now-playing'),
    disableLyricsFromIsland: () => {
      actions.push('disable-lyrics');
      return true;
    },
    openIslandWidget: async (id) => actions.push(['open-widget', id]),
    removeIslandWidget: (id) => {
      actions.push(['remove-widget', id]);
      return id === 'w1';
    },
    closeIslandWidget: () => actions.push('close-island-widget'),
    syncIsland: () => actions.push('sync-island'),
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'island-menu:action',
    'island-menu:get',
    'island-widget:get',
    'island:get',
    'quick-add:get',
    'quick-add:submit',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'island-menu:close',
    'island-widget:close',
    'island-widget:toggle-salary',
    'island:calendar-toggle',
    'island:forecast-toggle',
    'island:interactive',
    'island:quick-add-toggle',
    'island:speech-dismiss',
    'island:widget-menu',
    'island:widget-toggle',
    'island:width',
    'quick-add:close',
  ]);

  assert.equal(handles.get('island:get')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('island:get')(eventFrom(island.webContents)), {
    settings,
    state: { visible: true },
    weather: { temp: 20 },
    widgets: [{ id: 'w1' }],
    speech: 'hello',
    focus: { status: 'idle' },
    schedule: [{ id: 's1' }],
    system: { cpu: 10 },
    lyrics: lyricsPayload,
  });

  const toggleSalary = listeners.get('island-widget:toggle-salary');
  toggleSalary(eventFrom(ball.webContents));
  toggleSalary(eventFrom(island.webContents));
  assert.deepEqual(actions, []);
  toggleSalary(eventFrom(islandWidget.webContents));
  assert.deepEqual(actions, ['toggle-salary']);

  listeners.get('island:interactive')(eventFrom(island.webContents), 1);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'island-interactive'),
    [['island-interactive', true]]
  );
  listeners.get('island:width')(eventFrom(island.webContents), 200);
  assert.equal(measuredWidth, 200);
  listeners.get('island:width')(eventFrom(island.webContents), 200);
  listeners.get('island:width')(eventFrom(island.webContents), 20);
  listeners.get('island:width')(eventFrom(island.webContents), 9999);
  assert.equal(measuredWidth, 4000);

  listeners.get('island:forecast-toggle')(eventFrom(island.webContents));
  listeners.get('island:calendar-toggle')(eventFrom(island.webContents));
  listeners.get('island:widget-toggle')(eventFrom(island.webContents), 'w1');
  listeners.get('island:speech-dismiss')(eventFrom(island.webContents));
  listeners.get('island:quick-add-toggle')(eventFrom(island.webContents));
  assert.equal(actions.includes('toggle-forecast'), true);
  assert.equal(actions.includes('toggle-calendar'), true);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'toggle-widget'),
    [['toggle-widget', 'w1']]
  );
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'clear-speech'),
    [['clear-speech', 'dismissed']]
  );
  assert.equal(actions.includes('toggle-quick-add'), true);

  assert.equal(handles.get('quick-add:get')(eventFrom(island.webContents)), null);
  assert.deepEqual(handles.get('quick-add:get')(eventFrom(quickAddWin.webContents)), {
    theme: 'dark',
  });
  listeners.get('quick-add:close')(eventFrom(quickAddWin.webContents));
  assert.equal(actions.includes('close-quick-add'), true);

  assert.equal(handles.get('quick-add:submit')(eventFrom(island.webContents), 'x'), null);
  assert.deepEqual(handles.get('quick-add:submit')(eventFrom(quickAddWin.webContents), ''), {
    ok: false,
    error: 'empty',
  });
  assert.deepEqual(handles.get('quick-add:submit')(eventFrom(quickAddWin.webContents), '/f 报表'), {
    ok: true,
    kind: 'search',
  });
  assert.deepEqual(actions.at(-1), ['show-search', '报表']);

  focusEntry = null;
  assert.equal(
    handles.get('quick-add:submit')(eventFrom(quickAddWin.webContents), '/t 25').error,
    'focus-widget'
  );
  focusEntry = { config: { minutes: 25 } };
  focus = { start: () => ({ ok: false, error: 'busy' }) };
  assert.deepEqual(handles.get('quick-add:submit')(eventFrom(quickAddWin.webContents), '/t 25'), {
    ok: false,
    error: 'busy',
    message: '已经有一轮专注在进行',
  });
  focus = {
    start: (input) => {
      actions.push(['focus-start', input]);
      return { ok: true };
    },
  };
  assert.deepEqual(handles.get('quick-add:submit')(eventFrom(quickAddWin.webContents), '/t 25'), {
    ok: true,
    kind: 'focus',
  });
  assert.equal(actions.includes('auto-focus-island'), true);
  assert.equal(actions.includes('broadcast-focus'), true);
  assert.equal(actions.filter((item) => Array.isArray(item) && item[0] === 'focus-note').length, 1);

  const parsedTask = handles.get('quick-add:submit')(
    eventFrom(quickAddWin.webContents),
    '明天10点 见客户 #工作 !高'
  );
  assert.equal(parsedTask.ok, true);
  assert.equal(parsedTask.kind, 'task');
  assert.equal(parsedTask.task.title, '见客户');
  assert.equal(
    actions.some((item) => Array.isArray(item) && item[0] === 'say' && item[1] === '记下了。'),
    true
  );

  listeners.get('island:widget-menu')(eventFrom(island.webContents), { id: 'w1' });
  listeners.get('island:widget-menu')(eventFrom(ball.webContents), { id: 'w1' });
  await Promise.resolve();
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'widget-menu'),
    [['widget-menu', { id: 'w1' }]]
  );

  assert.equal(handles.get('island-menu:get')(eventFrom(island.webContents)), null);
  assert.deepEqual(handles.get('island-menu:get')(eventFrom(islandMenu.webContents)), {
    kind: 'widget',
  });
  listeners.get('island-menu:close')(eventFrom(islandMenu.webContents));
  assert.equal(actions.includes('close-widget-menu'), true);

  actions.length = 0;
  menuKind = 'lyrics';
  assert.deepEqual(handles.get('island-menu:action')(eventFrom(islandMenu.webContents), 'open'), {
    ok: true,
  });
  assert.deepEqual(actions, ['close-widget-menu', 'open-now-playing']);
  actions.length = 0;
  assert.deepEqual(handles.get('island-menu:action')(eventFrom(islandMenu.webContents), 'remove'), {
    ok: true,
  });
  assert.deepEqual(actions, ['close-widget-menu', 'disable-lyrics']);
  actions.length = 0;
  menuKind = 'widget';
  assert.deepEqual(handles.get('island-menu:action')(eventFrom(islandMenu.webContents), 'open'), {
    ok: true,
  });
  assert.deepEqual(actions, ['close-widget-menu', ['open-widget', 'w1']]);
  actions.length = 0;
  assert.deepEqual(handles.get('island-menu:action')(eventFrom(islandMenu.webContents), 'remove'), {
    ok: true,
  });
  assert.deepEqual(actions, ['close-widget-menu', ['remove-widget', 'w1']]);

  assert.equal(handles.get('island-widget:get')(eventFrom(island.webContents)), null);
  assert.deepEqual(handles.get('island-widget:get')(eventFrom(islandWidget.webContents)), {
    id: 'w1',
  });
  listeners.get('island-widget:close')(eventFrom(islandWidget.webContents));
  assert.equal(actions.includes('close-island-widget'), true);
});
