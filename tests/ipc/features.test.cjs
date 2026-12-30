// P3 IPC 领域测试：calendar / note / lyrics-now-playing 的通道集合、权限与副作用。
const test = require('node:test');
const assert = require('node:assert/strict');

const { registerCalendarIpc } = require('../../electron/main/ipc/calendar.cjs');
const { registerNoteIpc } = require('../../electron/main/ipc/note.cjs');
const { registerLyricsIpc } = require('../../electron/main/ipc/lyrics.cjs');
const { createIpcMain, eventFrom } = require('./helpers.cjs');

function windowWith(calls, name, extra = {}) {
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
    ...extra,
  };
}

test('calendar IPC：18 个通道、来源矩阵、store 副作用与桌面小窗补丁', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowWith(actions, 'ball');
  const island = windowWith(actions, 'island');
  const widgets = windowWith(actions, 'widgets');
  const brief = windowWith(actions, 'brief');
  const calendar = windowWith(actions, 'calendar');
  const desktop = windowWith(actions, 'desktop', {
    setAlwaysOnTop: (...args) => actions.push(['alwaysOnTop', ...args]),
  });
  const snapshot = { entries: [{ id: 'e1' }], tags: [], settings: {}, tasks: [] };
  let store = null;
  let saveInputs = [];
  let saveResult = { ok: true, entry: { id: 'new' } };
  let savedDesktop = null;
  let visible = true;
  let desktopSettings = { alwaysOnTop: true, clickThrough: false };
  registerCalendarIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    widgetsForSender: (sender) => (sender === widgets.webContents ? widgets : null),
    getBallWindow: () => ball,
    getIslandWindow: () => island,
    getCalendarBriefWindow: () => brief,
    getCalendarDesktopWindow: () => desktop,
    calendarForSender: (sender) => (sender === calendar.webContents ? calendar : null),
    calendarDesktopForSender: (sender) => (sender === desktop.webContents ? desktop : null),
    openCalendar: (day) => actions.push(['open', day]),
    calendarSnapshot: () => snapshot,
    calendarBriefPayload: () => ({ entries: [{ id: 'brief' }] }),
    closeCalendarBrief: () => actions.push('close-brief'),
    getCalendarStore: () => store,
    broadcastCalendarDesktopData: () => actions.push('desktop-data'),
    refreshCalendarBrief: () => actions.push('refresh-brief'),
    updateIslandSchedule: () => actions.push('island-schedule'),
    onCalendarReady: () => actions.push('ready'),
    toggleCalendarDesktop: () => actions.push('toggle-desktop'),
    calendarDesktopSettings: () => desktopSettings,
    calendarDesktopVisible: () => visible,
    saveCalendarDesktop: (next) => {
      savedDesktop = next;
      desktopSettings = { ...desktopSettings, ...next };
      return desktopSettings;
    },
    applyCalendarDesktopClickThrough: (value) => actions.push(['clickThrough', value]),
    hideCalendarDesktop: () => actions.push('hide-desktop'),
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'calendar-brief:entry-save',
    'calendar-brief:get',
    'calendar-desktop:get',
    'calendar-desktop:patch',
    'calendar:entry-delete',
    'calendar:entry-save',
    'calendar:get',
    'calendar:settings-save',
    'calendar:tags-save',
    'calendar:window-state',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'calendar-brief:close',
    'calendar-desktop:close',
    'calendar-desktop:toggle',
    'calendar:close',
    'calendar:minimize',
    'calendar:open',
    'calendar:ready',
    'calendar:toggle-maximize',
  ]);

  for (const win of [ball, island, widgets, desktop, brief]) {
    listeners.get('calendar:open')(eventFrom(win.webContents), { day: '2026-12-16' });
  }
  listeners.get('calendar:open')(eventFrom(calendar.webContents), { day: '2026-12-16' });
  listeners.get('calendar:open')(eventFrom(ball.webContents), { day: 'invalid' });
  assert.equal(actions.filter((item) => item[0] === 'open' && item[1] === '2026-12-16').length, 5);
  assert.deepEqual(actions.at(-1), ['open', '']);

  assert.equal(handles.get('calendar:get')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('calendar:get')(eventFrom(calendar.webContents)), snapshot);
  assert.deepEqual(handles.get('calendar:get')(eventFrom(desktop.webContents)), snapshot);

  assert.equal(handles.get('calendar-brief:get')(eventFrom(panelStub().webContents)), null);
  assert.deepEqual(handles.get('calendar-brief:get')(eventFrom(brief.webContents)), {
    entries: [{ id: 'brief' }],
  });
  listeners.get('calendar-brief:close')(eventFrom(brief.webContents));
  assert.equal(actions.includes('close-brief'), true);

  // 快速新建只接受摘要面板；store 未就绪或来源不符时直接拒绝。
  const briefPayload = { title: ' 晨会 ', day: '2026-12-29', start: '09:30' };
  assert.equal(
    handles.get('calendar-brief:entry-save')(eventFrom(panelStub().webContents), briefPayload),
    null
  );
  assert.deepEqual(
    handles.get('calendar-brief:entry-save')(eventFrom(brief.webContents), briefPayload),
    { ok: false, error: 'store' }
  );

  assert.deepEqual(handles.get('calendar:entry-save')(eventFrom(calendar.webContents), {}), {
    ...snapshot,
    error: 'store',
  });
  store = {
    saveEntry: (entry) => {
      saveInputs.push(entry);
      return saveResult;
    },
    deleteEntry: () => ({ ok: true }),
    saveTags: () => ({ ok: true }),
    saveSettings: () => ({ ok: true }),
  };
  actions.length = 0;
  assert.deepEqual(handles.get('calendar:entry-save')(eventFrom(calendar.webContents), {}), {
    ...snapshot,
    entry: { id: 'new' },
  });
  assert.deepEqual(actions, ['desktop-data', 'refresh-brief', 'island-schedule']);

  // 快速新建：强制最小日程字段并默认提前 5 分钟；显式 null 才是不提醒。
  const briefEntry = { id: 'brief-new', kind: 'event', title: '晨会' };
  saveResult = { ok: true, entry: briefEntry };
  saveInputs = [];
  actions.length = 0;
  assert.equal(
    handles.get('calendar-brief:entry-save')(eventFrom(calendar.webContents), briefPayload),
    null
  );
  assert.equal(saveInputs.length, 0);
  assert.deepEqual(
    handles.get('calendar-brief:entry-save')(eventFrom(brief.webContents), {
      ...briefPayload,
      id: 'evil',
      kind: 'diary',
      done: true,
      end: '10:00',
      body: '不应写入',
      tags: ['工作'],
    }),
    { ok: true, entry: briefEntry }
  );
  assert.deepEqual(saveInputs, [
    {
      kind: 'event',
      day: '2026-12-29',
      title: '晨会',
      start: '09:30',
      end: '',
      tags: [],
      remindBeforeMinutes: 5,
    },
  ]);
  assert.deepEqual(actions, ['desktop-data', 'refresh-brief', 'island-schedule']);

  for (const [minutes, expected] of [
    ['15', 15],
    [30, 30],
    [0, 0],
    [null, null],
  ]) {
    saveInputs = [];
    assert.equal(
      handles.get('calendar-brief:entry-save')(eventFrom(brief.webContents), {
        ...briefPayload,
        remindBeforeMinutes: minutes,
      }).ok,
      true
    );
    assert.equal(saveInputs[0].remindBeforeMinutes, expected);
  }

  saveInputs = [];
  actions.length = 0;
  for (const bad of [
    null,
    {},
    { ...briefPayload, title: '   ' },
    { ...briefPayload, day: '2026/12/29' },
    { ...briefPayload, start: '9:30' },
    { ...briefPayload, start: '24:00' },
    { ...briefPayload, remindBeforeMinutes: 'abc' },
    { ...briefPayload, remindBeforeMinutes: Number.NEGATIVE_INFINITY },
  ]) {
    assert.deepEqual(handles.get('calendar-brief:entry-save')(eventFrom(brief.webContents), bad), {
      ok: false,
      error: 'invalid',
    });
  }
  assert.equal(saveInputs.length, 0);
  assert.deepEqual(actions, []);

  saveResult = { ok: false, error: 'invalid-day' };
  assert.deepEqual(
    handles.get('calendar-brief:entry-save')(eventFrom(brief.webContents), briefPayload),
    { ok: false, error: 'invalid-day' }
  );
  saveResult = { ok: false };
  assert.deepEqual(
    handles.get('calendar-brief:entry-save')(eventFrom(brief.webContents), briefPayload),
    { ok: false, error: 'invalid' }
  );
  assert.deepEqual(actions, []);
  saveResult = { ok: true, entry: { id: 'new' } };

  actions.length = 0;
  assert.deepEqual(
    handles.get('calendar:tags-save')(eventFrom(calendar.webContents), []),
    snapshot
  );
  assert.deepEqual(actions, ['desktop-data', 'refresh-brief']);
  actions.length = 0;
  handles.get('calendar:settings-save')(eventFrom(calendar.webContents), { weekStart: 0 });
  assert.deepEqual(actions, ['desktop-data']);

  store.saveEntry = () => ({ ok: false, error: 'diary-exists' });
  actions.length = 0;
  assert.deepEqual(handles.get('calendar:entry-save')(eventFrom(calendar.webContents), {}), {
    ...snapshot,
    error: 'diary-exists',
  });
  assert.deepEqual(actions, []);

  assert.deepEqual(handles.get('calendar:window-state')(eventFrom(ball.webContents)), {
    maximized: false,
  });
  calendar.maximize();
  assert.deepEqual(handles.get('calendar:window-state')(eventFrom(calendar.webContents)), {
    maximized: true,
  });
  listeners.get('calendar:toggle-maximize')(eventFrom(calendar.webContents));
  assert.equal(calendar.maximized, false);
  listeners.get('calendar:minimize')(eventFrom(calendar.webContents));
  listeners.get('calendar:close')(eventFrom(calendar.webContents));
  assert.equal(calendar.minimized, 1);
  assert.equal(actions.includes('calendar:close'), true);
  listeners.get('calendar:ready')(eventFrom(calendar.webContents));
  assert.equal(actions.includes('ready'), true);

  listeners.get('calendar-desktop:toggle')(eventFrom(widgets.webContents));
  listeners.get('calendar-desktop:toggle')(eventFrom(ball.webContents));
  listeners.get('calendar-desktop:toggle')(eventFrom(island.webContents));
  assert.equal(actions.filter((item) => item === 'toggle-desktop').length, 2);
  assert.deepEqual(handles.get('calendar-desktop:get')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('calendar-desktop:get')(eventFrom(desktop.webContents)), {
    settings: { alwaysOnTop: true, clickThrough: false },
    visible: true,
  });
  const patched = handles.get('calendar-desktop:patch')(eventFrom(desktop.webContents), {
    alwaysOnTop: false,
    clickThrough: 1,
    ignored: true,
  });
  assert.deepEqual(patched, { alwaysOnTop: false, clickThrough: true });
  assert.deepEqual(savedDesktop, { alwaysOnTop: false, clickThrough: true });
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'alwaysOnTop'),
    [['alwaysOnTop', false, 'floating']]
  );
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'clickThrough'),
    [['clickThrough', true]]
  );
  listeners.get('calendar-desktop:close')(eventFrom(desktop.webContents));
  assert.equal(actions.includes('hide-desktop'), true);
  visible = false;
});

function panelStub() {
  return { webContents: {} };
}

test('note IPC：11 个通道、固定/取消、窗口设置与工作台同步', () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const workbench = windowWith(actions, 'workbench', {
    webContents: {
      sent: [],
      send(channel, payload) {
        this.sent.push([channel, payload]);
      },
    },
  });
  const note = windowWith(actions, 'note');
  const ball = windowWith(actions, 'ball');

  let noteState = {
    settings: {
      skin: 'glass',
      width: 336,
      height: 480,
      opacity: 0.94,
      alwaysOnTop: true,
      clickThrough: false,
      collapsed: false,
    },
    pinnedTaskIds: [],
    x: 10,
    y: 20,
    visible: false,
  };
  let workbenchState = {
    columns: [{ id: 'todo', title: '待办', enabled: true }],
    tasks: [
      { id: 'task-1', title: 'T1', status: 'todo', columnId: 'todo', subtasks: [] },
      { id: 'task-2', title: 'T2', status: 'todo', columnId: 'todo', subtasks: [] },
      {
        id: 'task-3',
        title: 'T3',
        status: 'todo',
        columnId: 'todo',
        subtasks: [{ id: 'sub-1', title: 'S1', status: 'todo' }],
      },
    ],
  };
  let storeSaves = 0;
  const store = {
    get: () => workbenchState,
    set: (next) => {
      workbenchState = next;
      return workbenchState;
    },
    save: () => {
      storeSaves += 1;
    },
  };
  let pendingTaskId = null;
  registerNoteIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    noteForSender: (sender) => (sender === note.webContents ? note : null),
    workbenchForSender: (sender) => (sender === workbench.webContents ? workbench : null),
    getWorkbenchWindow: () => workbench,
    getNoteWindow: () => note,
    getWorkbenchStore: () => store,
    getNoteState: () => noteState,
    setNoteState: (next) => {
      noteState = next;
    },
    pruneNotePins: () => actions.push('prune'),
    noteSnapshot: () => ({
      pinnedIds: [...noteState.pinnedTaskIds],
      settings: noteState.settings,
    }),
    broadcastNote: () => {
      actions.push('broadcast');
      return {
        pinnedIds: [...noteState.pinnedTaskIds],
        settings: noteState.settings,
      };
    },
    persistNote: () => actions.push('persist'),
    applyNoteWindow: () => actions.push('apply-window'),
    showNoteWindow: (visible) => actions.push(['show', visible]),
    focusNoteTask: (id) => actions.push(['focus', id]),
    toNoteTask: (task) => task,
    applyTaskStatus: (tasks, columns, taskId, columnId) => {
      const task = tasks.find((entry) => entry.id === taskId);
      if (!task) return null;
      task.columnId = columnId;
      task.status = columnId;
      return task;
    },
    applySubtaskStatus: (tasks, taskId, subtaskId, status) => {
      const task = tasks.find((entry) => entry.id === taskId);
      const subtask = task && task.subtasks.find((entry) => entry.id === subtaskId);
      if (!subtask) return null;
      subtask.status = status;
      return subtask;
    },
    createQuickTask: (tasks, columns, payload, now, id) => {
      if (!payload || !payload.title) return null;
      const task = { id, title: payload.title, status: 'todo', columnId: 'todo', subtasks: [] };
      tasks.push(task);
      return task;
    },
    taskPatch: (task) => (task ? { id: task.id, status: task.status } : null),
    maxPinned: 2,
    openNoteWindow: (visible) => actions.push(['open-note', visible]),
    closeNoteWindow: () => actions.push('close-note'),
    openWorkbench: () => actions.push('open-workbench'),
    deliverPendingWorkbenchTask: () => actions.push(['deliver', pendingTaskId]),
    setPendingTaskId: (id) => {
      pendingTaskId = id;
    },
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'note:create-task',
    'note:get',
    'note:open-task',
    'note:pin',
    'note:settings',
    'note:subtask-status',
    'note:task-status',
    'note:unpin',
    'note:window',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), ['note:close', 'note:open']);

  assert.equal(handles.get('note:get')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('note:get')(eventFrom(note.webContents)).pinnedIds, []);
  assert.equal(actions.includes('prune'), true);

  assert.equal(handles.get('note:pin')(eventFrom(note.webContents), 'task-1'), null);
  assert.equal(
    handles.get('note:pin')(eventFrom(workbench.webContents), 'missing').error,
    'missing'
  );
  assert.equal(
    handles.get('note:pin')(eventFrom(workbench.webContents), 'task-1').pinnedIds[0],
    'task-1'
  );
  assert.equal(
    handles.get('note:pin')(eventFrom(workbench.webContents), 'task-2').pinnedIds.length,
    2
  );
  assert.equal(handles.get('note:pin')(eventFrom(workbench.webContents), 'task-3').error, 'limit');
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'show'),
    [
      ['show', true],
      ['show', true],
    ]
  );
  assert.equal(actions.filter((item) => Array.isArray(item) && item[0] === 'focus').length, 2);

  const unpinned = handles.get('note:unpin')(eventFrom(note.webContents), 'task-1');
  assert.deepEqual(unpinned.pinnedIds, ['task-2']);
  assert.equal(handles.get('note:unpin')(eventFrom(ball.webContents), 'task-2'), null);

  assert.equal(handles.get('note:settings')(eventFrom(note.webContents), {}), null);
  const settingsUpdated = handles.get('note:settings')(eventFrom(workbench.webContents), {
    skin: 'paper',
    width: 400,
  });
  assert.equal(settingsUpdated.settings.skin, 'paper');
  assert.equal(settingsUpdated.settings.width, 400);
  assert.equal(actions.includes('apply-window'), true);

  const windowUpdated = handles.get('note:window')(eventFrom(note.webContents), {
    collapsed: 1,
    alwaysOnTop: 0,
    clickThrough: true,
    ignored: 'x',
  });
  assert.equal(windowUpdated.settings.collapsed, true);
  assert.equal(windowUpdated.settings.alwaysOnTop, false);
  assert.equal(windowUpdated.settings.clickThrough, true);
  assert.equal(handles.get('note:window')(eventFrom(workbench.webContents), {}), null);

  const statusResult = handles.get('note:task-status')(eventFrom(note.webContents), {
    taskId: 'task-2',
    columnId: 'done',
  });
  assert.equal(statusResult.pinnedIds.length, 1);
  assert.equal(workbenchState.tasks.find((task) => task.id === 'task-2').status, 'done');
  assert.deepEqual(workbench.webContents.sent.at(-1), [
    'workbench:task-patch',
    { id: 'task-2', status: 'done' },
  ]);

  handles.get('note:subtask-status')(eventFrom(note.webContents), {
    taskId: 'task-3',
    subtaskId: 'sub-1',
    status: 'done',
  });
  assert.equal(workbenchState.tasks[2].subtasks[0].status, 'done');
  assert.equal(storeSaves, 2);

  assert.equal(handles.get('note:create-task')(eventFrom(note.webContents), {}).error, 'invalid');
  const created = handles.get('note:create-task')(eventFrom(note.webContents), {
    title: '便签新任务',
  });
  assert.equal(created.error, undefined);
  assert.ok(created.pinnedIds.includes(created.createdTaskId));
  assert.deepEqual(actions.at(-1), ['focus', created.createdTaskId]);
  // 固定位已满时仍创建任务并通知工作台，但返回 limit 让用户知道未固定。
  const createdLimited = handles.get('note:create-task')(eventFrom(note.webContents), {
    title: '便签新任务 2',
  });
  assert.equal(createdLimited.error, 'limit');
  assert.ok(createdLimited.createdTaskId);
  assert.equal(workbench.webContents.sent.at(-1)[0], 'workbench:task-created');

  assert.equal(handles.get('note:open-task')(eventFrom(workbench.webContents), 'task-1'), null);
  assert.equal(handles.get('note:open-task')(eventFrom(note.webContents), 'task-1'), true);
  assert.equal(pendingTaskId, 'task-1');
  assert.deepEqual(actions.slice(-2), ['open-workbench', ['deliver', 'task-1']]);

  listeners.get('note:open')(eventFrom(workbench.webContents));
  listeners.get('note:open')(eventFrom(note.webContents));
  listeners.get('note:close')(eventFrom(note.webContents));
  listeners.get('note:close')(eventFrom(workbench.webContents));
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'open-note'),
    [['open-note', true]]
  );
  assert.equal(actions.filter((item) => item === 'close-note').length, 1);
});

test('lyrics IPC：16 个通道、卡片状态、媒体控制与错误隔离', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const island = windowWith(actions, 'island');
  const panel = windowWith(actions, 'panel');
  const nowPlaying = windowWith(actions, 'now-playing');
  const ball = windowWith(actions, 'ball');
  let settings = {
    lyricsCardPinned: false,
    lyricsOnlineMatch: false,
    lyricsCardPlayback: true,
  };
  let setCalls = 0;
  let commitCalls = 0;
  let lyricsService = {
    importFile: async (file) => ({ ok: true, file }),
    retry: async () => ({ ok: true, action: 'retry' }),
    searchCandidates: async (query) => ({ ok: true, query }),
    applyCandidate: (token) => ({ ok: true, token }),
    setOffset: (value) => ({ ok: true, value }),
    refreshSettings: (before) => actions.push(['refresh', before.lyricsOnlineMatch]),
    clearCache: () => ({ count: 2 }),
  };
  let dialogResult = { canceled: false, filePaths: ['C:/song.lrc'] };
  let toggleOk = true;
  let controlOk = true;
  const controlCalls = [];
  let dialogOpen = false;
  registerLyricsIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getIslandWindow: () => island,
    getPanelWindow: () => panel,
    getNowPlayingWindow: () => nowPlaying,
    getLyricsService: () => lyricsService,
    lyricsPayload: () => ({ line: 'hello' }),
    nowPlayingPayload: () => ({ line: 'hello', placement: 'manual' }),
    closeNowPlaying: (reason) => actions.push(['close-card', reason]),
    toggleNowPlaying: () => actions.push('toggle-card'),
    openLyricsMenu: async (payload) => actions.push(['menu', payload]),
    getSettings: () => settings,
    setSettings: (next) => {
      settings = next;
      setCalls += 1;
      return settings;
    },
    commitSettings: () => {
      commitCalls += 1;
    },
    markNowPlayingMoved: () => actions.push('moved'),
    setNowPlayingManual: (value) => actions.push(['manual', value]),
    setNowPlayingDialogOpen: (open) => {
      dialogOpen = open;
    },
    saveNowPlayingPosition: () => actions.push('save-position'),
    dialog: {
      showOpenDialog: async () => {
        assert.equal(dialogOpen, true);
        if (dialogResult === 'throw') throw new Error('dialog failed');
        return dialogResult;
      },
    },
    getMediaSource: () => 'netease',
    toggleMediaPlayback: async (source) => {
      actions.push(['toggle-playback', source]);
      return toggleOk;
    },
    controlMediaPlayback: async (source, command) => {
      controlCalls.push([source, command]);
      return controlOk;
    },
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'lyrics:apply-candidate',
    'lyrics:clear-cache',
    'lyrics:enable-online',
    'lyrics:get',
    'lyrics:import-pick',
    'lyrics:media-control',
    'lyrics:offset',
    'lyrics:retry',
    'lyrics:search',
    'lyrics:toggle-playback',
    'now-playing:get',
    'now-playing:pin',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'lyrics:menu',
    'lyrics:toggle-card',
    'now-playing:begin-drag',
    'now-playing:close',
  ]);

  assert.equal(handles.get('lyrics:get')(eventFrom(panel.webContents)), null);
  assert.deepEqual(handles.get('lyrics:get')(eventFrom(island.webContents)), { line: 'hello' });
  assert.deepEqual(handles.get('lyrics:get')(eventFrom(nowPlaying.webContents)), { line: 'hello' });
  assert.equal(handles.get('now-playing:get')(eventFrom(island.webContents)), null);
  assert.deepEqual(handles.get('now-playing:get')(eventFrom(nowPlaying.webContents)), {
    line: 'hello',
    placement: 'manual',
  });

  listeners.get('now-playing:close')(eventFrom(nowPlaying.webContents));
  listeners.get('now-playing:close')(eventFrom(island.webContents));
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'close-card'),
    [['close-card', 'ipc']]
  );

  listeners.get('now-playing:begin-drag')(eventFrom(nowPlaying.webContents));
  assert.equal(actions.includes('moved'), true);
  settings = { ...settings, lyricsCardPinned: true };
  const beforeMoved = actions.filter((item) => item === 'moved').length;
  listeners.get('now-playing:begin-drag')(eventFrom(nowPlaying.webContents));
  assert.equal(actions.filter((item) => item === 'moved').length, beforeMoved);
  settings = { ...settings, lyricsCardPinned: false };

  assert.deepEqual(handles.get('now-playing:pin')(eventFrom(island.webContents), true), {
    ok: false,
    error: 'denied',
  });
  assert.deepEqual(handles.get('now-playing:pin')(eventFrom(nowPlaying.webContents), true), {
    ok: true,
    pinned: true,
  });
  assert.equal(settings.lyricsCardPinned, true);
  assert.equal(setCalls, 1);
  assert.equal(commitCalls, 1);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'manual'),
    [['manual', true]]
  );
  assert.equal(actions.includes('save-position'), true);
  assert.deepEqual(handles.get('now-playing:pin')(eventFrom(nowPlaying.webContents), false), {
    ok: true,
    pinned: false,
  });

  listeners.get('lyrics:toggle-card')(eventFrom(island.webContents));
  listeners.get('lyrics:toggle-card')(eventFrom(nowPlaying.webContents));
  assert.equal(actions.filter((item) => item === 'toggle-card').length, 1);

  assert.deepEqual(await handles.get('lyrics:import-pick')(eventFrom(island.webContents)), {
    ok: false,
    error: 'denied',
  });
  assert.deepEqual(await handles.get('lyrics:import-pick')(eventFrom(nowPlaying.webContents)), {
    ok: true,
    file: 'C:/song.lrc',
  });
  assert.equal(dialogOpen, false);
  dialogResult = { canceled: true, filePaths: [] };
  assert.deepEqual(await handles.get('lyrics:import-pick')(eventFrom(nowPlaying.webContents)), {
    ok: false,
    error: 'cancelled',
  });
  dialogResult = 'throw';
  await assert.rejects(
    () => handles.get('lyrics:import-pick')(eventFrom(nowPlaying.webContents)),
    /dialog failed/
  );
  assert.equal(dialogOpen, false);

  assert.deepEqual(await handles.get('lyrics:retry')(eventFrom(nowPlaying.webContents)), {
    ok: true,
    action: 'retry',
  });
  assert.deepEqual(await handles.get('lyrics:search')(eventFrom(nowPlaying.webContents), null), {
    ok: true,
    query: {},
  });
  assert.deepEqual(handles.get('lyrics:apply-candidate')(eventFrom(nowPlaying.webContents), 123), {
    ok: true,
    token: '123',
  });
  assert.deepEqual(handles.get('lyrics:offset')(eventFrom(nowPlaying.webContents), 150), {
    ok: true,
    value: 150,
  });

  assert.deepEqual(handles.get('lyrics:enable-online')(eventFrom(nowPlaying.webContents)), {
    ok: true,
    enabled: true,
  });
  assert.equal(settings.lyricsOnlineMatch, true);
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'refresh'),
    [['refresh', false]]
  );
  const enableCalls = setCalls;
  handles.get('lyrics:enable-online')(eventFrom(nowPlaying.webContents));
  assert.equal(setCalls, enableCalls);

  settings = { ...settings, lyricsCardPlayback: false };
  assert.deepEqual(await handles.get('lyrics:toggle-playback')(eventFrom(nowPlaying.webContents)), {
    ok: false,
    error: 'disabled',
  });
  settings = { ...settings, lyricsCardPlayback: true };
  toggleOk = false;
  assert.deepEqual(await handles.get('lyrics:toggle-playback')(eventFrom(nowPlaying.webContents)), {
    ok: false,
    error: 'unavailable',
  });
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'toggle-playback'),
    [['toggle-playback', 'netease']]
  );

  controlOk = false;
  assert.deepEqual(
    await handles.get('lyrics:media-control')(eventFrom(island.webContents), 'previous'),
    { ok: false, error: 'unavailable' }
  );
  assert.deepEqual(
    await handles.get('lyrics:media-control')(eventFrom(nowPlaying.webContents), 'next'),
    { ok: false, error: 'unavailable' }
  );
  assert.deepEqual(
    await handles.get('lyrics:media-control')(eventFrom(panel.webContents), 'toggle'),
    { ok: false, error: 'denied' }
  );
  assert.deepEqual(controlCalls, [
    ['netease', 'previous'],
    ['netease', 'next'],
  ]);

  assert.deepEqual(handles.get('lyrics:clear-cache')(eventFrom(island.webContents)), {
    ok: false,
    error: 'denied',
  });
  assert.deepEqual(handles.get('lyrics:clear-cache')(eventFrom(panel.webContents)), {
    ok: true,
    stats: { count: 2 },
  });
  lyricsService = null;
  assert.deepEqual(await handles.get('lyrics:retry')(eventFrom(nowPlaying.webContents)), {
    ok: false,
    error: 'not-ready',
  });
  assert.deepEqual(handles.get('lyrics:clear-cache')(eventFrom(panel.webContents)), {
    ok: false,
    error: 'not-ready',
  });

  listeners.get('lyrics:menu')(eventFrom(island.webContents), { kind: 'lyrics' });
  listeners.get('lyrics:menu')(eventFrom(ball.webContents), { kind: 'lyrics' });
  await Promise.resolve();
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'menu'),
    [['menu', { kind: 'lyrics' }]]
  );
});
