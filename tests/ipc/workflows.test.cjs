// P2 IPC 领域测试：search / convert / workbench 的通道集合、权限与关键工作流。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { registerSearchIpc } = require('../../electron/main/ipc/search.cjs');
const { registerConvertIpc } = require('../../electron/main/ipc/convert.cjs');
const { registerWorkbenchIpc } = require('../../electron/main/ipc/workbench.cjs');
const {
  createWorkbenchStore,
  sanitizeWorkbenchState,
} = require('../../electron/main/services/workbench-store.cjs');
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
      calls.push(`${name}:maximize`);
    },
    unmaximize() {
      this.maximized = false;
      calls.push(`${name}:unmaximize`);
    },
    isMaximized() {
      return this.maximized;
    },
    close() {
      calls.push(`${name}:close`);
    },
  };
}

test('search IPC：11 个通道、来源校验、查询顺序与结果图标补全', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub(actions, 'ball');
  const workbench = windowStub(actions, 'workbench');
  const panel = windowStub(actions, 'panel');
  const search = windowStub(actions, 'search');
  search.isVisible = () => true;
  const scans = [];
  const companion = {
    beginScan(source) {
      scans.push(source);
      return () => scans.push('done');
    },
    stopScan: (source) => scans.push('stop:' + source),
  };
  const settings = { theme: 'dark', fileSearchHotkey: 'Ctrl+K' };
  const fileSearch = {
    status: () => ({ count: 2 }),
    query: (payload) => ({ files: [{ path: '/a', text: payload && payload.text }] }),
    openFile: async () => ({ ok: true }),
  };
  const appService = {
    ensureLoaded: async () => {},
    search: () => [{ id: 'app-1', path: 'C:/App.exe' }],
    open: async () => ({ ok: true }),
  };
  let currentFileSearch = fileSearch;
  let dialogResult = { canceled: false, filePaths: ['C:/docs'] };
  registerSearchIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getBallWindow: () => ball,
    getWorkbenchWindow: () => workbench,
    getPanelWindow: () => panel,
    getSearchWindow: () => search,
    getCompanion: () => companion,
    toggleSearchWindow: () => actions.push('toggle'),
    hideSearchWindow: () => actions.push('hide'),
    onSearchReady: () => actions.push('ready'),
    ensureFileSearchStarted: (options) => actions.push(options?.forceScan ? 'rebuild' : 'start'),
    markFileSearchUsed: () => actions.push('used'),
    getFileSearch: () => currentFileSearch,
    ensureAppSearch: () => appService,
    quickAppIcon: async (filePath) => `icon:${filePath}`,
    getSettings: () => settings,
    defaultFileSearchRoots: () => ['C:/Users/test'],
    openWorkbenchTaskFromSearch: (taskId) => taskId === 'exists',
    runSearchAction: (action) => action === 'workbench',
    dialog: {
      showOpenDialog: async () => dialogResult,
    },
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'search:action',
    'search:get-state',
    'search:open-app',
    'search:open-file',
    'search:open-task',
    'search:pick-root',
    'search:query',
    'search:rebuild',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), ['search:close', 'search:open', 'search:ready']);

  for (const win of [ball, workbench, panel, search]) {
    listeners.get('search:open')(eventFrom(win.webContents));
  }
  listeners.get('search:open')(eventFrom({}));
  assert.equal(actions.filter((item) => item === 'toggle').length, 4);
  listeners.get('search:close')(eventFrom(search.webContents));
  listeners.get('search:close')(eventFrom(panel.webContents));
  assert.equal(actions.filter((item) => item === 'hide').length, 1);
  listeners.get('search:ready')(eventFrom(search.webContents));
  listeners.get('search:ready')(eventFrom(panel.webContents));
  assert.equal(actions.filter((item) => item === 'ready').length, 1);

  assert.equal(handles.get('search:get-state')(eventFrom(ball.webContents)), null);
  const state = handles.get('search:get-state')(eventFrom(panel.webContents));
  assert.deepEqual(state, {
    status: { count: 2 },
    theme: 'dark',
    hotkey: 'Ctrl+K',
    defaults: ['C:/Users/test'],
  });
  assert.deepEqual(handles.get('search:get-state')(eventFrom(search.webContents)), state);
  assert.equal(actions.includes('start'), false);
  assert.equal(actions.includes('used'), false);

  assert.equal(
    await handles.get('search:query')(eventFrom(panel.webContents), { text: 'x' }),
    null
  );
  const queryResult = await handles.get('search:query')(eventFrom(search.webContents), {
    text: '周报',
  });
  assert.deepEqual(queryResult, {
    files: [{ path: '/a', text: '周报' }],
    apps: [{ id: 'app-1', path: 'C:/App.exe', icon: 'icon:C:/App.exe' }],
  });
  assert.deepEqual(actions.slice(-2), ['start', 'used']);

  assert.deepEqual(scans, ['local', 'done']);
  await handles.get('search:query')(eventFrom(search.webContents), { text: ' ' });
  assert.equal(scans.at(-1), 'stop:local');
  search.isVisible = () => false;
  await handles.get('search:query')(eventFrom(search.webContents), { text: 'late' });
  assert.equal(scans.length, 3);
  search.isVisible = () => true;

  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);
  appService.ensureLoaded = async () => {
    throw new Error('app search boom');
  };
  try {
    const degraded = await handles.get('search:query')(eventFrom(search.webContents), {
      text: 'a',
    });
    assert.equal(degraded.files.length, 1);
  } finally {
    console.error = originalError;
  }
  assert.equal(errors.length, 1);

  assert.deepEqual(await handles.get('search:open-app')(eventFrom(panel.webContents), {}), {
    ok: false,
    error: '无权限',
  });
  assert.deepEqual(await handles.get('search:open-app')(eventFrom(search.webContents), {}), {
    ok: true,
  });
  assert.equal(actions.filter((item) => item === 'hide').length, 2);
  assert.deepEqual(
    await handles.get('search:open-file')(eventFrom(search.webContents), { path: '/a' }),
    { ok: true }
  );
  assert.deepEqual(handles.get('search:open-task')(eventFrom(search.webContents), 'exists'), {
    ok: true,
  });
  assert.deepEqual(handles.get('search:open-task')(eventFrom(search.webContents), 'missing'), {
    ok: false,
    error: '任务不存在',
  });
  assert.deepEqual(handles.get('search:action')(eventFrom(search.webContents), 'workbench'), {
    ok: true,
  });
  assert.deepEqual(handles.get('search:action')(eventFrom(search.webContents), 'unknown'), {
    ok: false,
  });

  assert.deepEqual(await handles.get('search:pick-root')(eventFrom(ball.webContents)), {
    ok: false,
  });
  assert.deepEqual(await handles.get('search:pick-root')(eventFrom(panel.webContents)), {
    ok: true,
    path: 'C:/docs',
  });
  dialogResult = { canceled: true, filePaths: [] };
  assert.deepEqual(await handles.get('search:pick-root')(eventFrom(panel.webContents)), {
    ok: false,
  });

  const previous = actions.length;
  assert.deepEqual(handles.get('search:rebuild')(eventFrom(panel.webContents)), { count: 2 });
  assert.deepEqual(actions.slice(previous), ['rebuild']);

  currentFileSearch = null;
  assert.equal(handles.get('search:rebuild')(eventFrom(panel.webContents)), null);
  assert.deepEqual(await handles.get('search:open-file')(eventFrom(search.webContents), {}), {
    ok: false,
    error: '搜索服务未就绪',
  });
  assert.equal(handles.get('search:get-state')(eventFrom(panel.webContents)).status, null);
});

test('convert IPC：14 个通道、对话框、设置保存、输出校验与 codec 回传', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub(actions, 'ball');
  const panel = windowStub(actions, 'panel');
  const convert = windowStub(actions, 'convert');
  let settings = { convertQuality: 80, convertMaxEdge: 1600 };
  let snapshot = { ...settings };
  let saveCalls = 0;
  let dialogOptions = null;
  let dialogResult = { canceled: false, filePaths: ['C:/a.png'] };
  const shellCalls = [];
  const codecPending = new Map();
  let stateHandled = null;
  const service = {
    limits: { maxFiles: 20 },
    history: () => [{ id: 'job-1' }],
    inspect: async (paths) => ({ ok: true, items: paths, errors: [] }),
    start: async (payload, onState) => {
      onState({ phase: 'done', payload });
      return { ok: true, started: payload };
    },
    cancel: () => ({ ok: true, canceled: true }),
    isOutputPath: (target) => /^C:[\\/]out[\\/]/.test(target),
  };
  registerConvertIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getBallWindow: () => ball,
    getPanelWindow: () => panel,
    getConvertWindow: () => convert,
    openConvertWindow: () => actions.push('open'),
    ensureConvertService: () => service,
    convertSettingsSnapshot: () => snapshot,
    handleConvertState: (state) => {
      stateHandled = state;
    },
    getSettings: () => settings,
    saveSettings: (next) => {
      settings = next;
      snapshot = next;
      saveCalls += 1;
    },
    dialog: {
      showOpenDialog: async (owner, options) => {
        dialogOptions = options;
        return dialogResult;
      },
    },
    shell: {
      openPath: async (target) => {
        shellCalls.push(['openPath', target]);
        return target.endsWith('bad.pdf') ? 'open-failed' : '';
      },
      showItemInFolder: (target) => shellCalls.push(['reveal', target]),
    },
    codecPending,
    onConvertReady: () => actions.push('ready'),
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'convert:cancel',
    'convert:get-state',
    'convert:inspect',
    'convert:open-output',
    'convert:pick-files',
    'convert:pick-folder',
    'convert:reveal',
    'convert:start',
    'convert:update-settings',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'convert:close',
    'convert:codec-result',
    'convert:minimize',
    'convert:open',
    'convert:ready',
  ]);

  listeners.get('convert:open')(eventFrom(ball.webContents));
  listeners.get('convert:open')(eventFrom(panel.webContents));
  listeners.get('convert:open')(eventFrom(convert.webContents));
  assert.equal(actions.filter((item) => item === 'open').length, 2);

  assert.equal(handles.get('convert:get-state')(eventFrom(panel.webContents)), null);
  const state = handles.get('convert:get-state')(eventFrom(convert.webContents));
  assert.deepEqual(state.settings, snapshot);
  assert.deepEqual(state.limits, service.limits);
  assert.deepEqual(state.history, [{ id: 'job-1' }]);
  assert.equal(typeof state.catalog, 'object');

  assert.deepEqual(await handles.get('convert:inspect')(eventFrom(panel.webContents), []), {
    ok: false,
    error: '无权限',
  });
  assert.deepEqual(await handles.get('convert:inspect')(eventFrom(convert.webContents), ['C:/a']), {
    ok: true,
    items: ['C:/a'],
    errors: [],
  });

  const pickedFiles = await handles.get('convert:pick-files')(eventFrom(convert.webContents));
  assert.deepEqual(pickedFiles, { ok: true, items: ['C:/a.png'], errors: [] });
  assert.ok(dialogOptions.filters[0].extensions.length > 0);
  dialogResult = { canceled: true, filePaths: [] };
  assert.deepEqual(await handles.get('convert:pick-files')(eventFrom(convert.webContents)), {
    ok: false,
    canceled: true,
    items: [],
    errors: [],
  });

  dialogResult = { canceled: false, filePaths: ['C:/out'] };
  assert.deepEqual(await handles.get('convert:pick-folder')(eventFrom(convert.webContents)), {
    ok: true,
    path: 'C:/out',
  });
  assert.deepEqual(await handles.get('convert:pick-folder')(eventFrom(panel.webContents)), {
    ok: true,
    path: 'C:/out',
  });
  assert.deepEqual(await handles.get('convert:pick-folder')(eventFrom(ball.webContents)), {
    ok: false,
    error: '无权限',
  });

  const started = await handles.get('convert:start')(eventFrom(convert.webContents), {
    files: ['C:/a'],
  });
  assert.deepEqual(started, { ok: true, started: { files: ['C:/a'] } });
  assert.deepEqual(stateHandled, { phase: 'done', payload: { files: ['C:/a'] } });
  assert.deepEqual(handles.get('convert:cancel')(eventFrom(convert.webContents)), {
    ok: true,
    canceled: true,
  });

  assert.equal(handles.get('convert:update-settings')(eventFrom(panel.webContents), {}), null);
  const updated = handles.get('convert:update-settings')(eventFrom(convert.webContents), {
    convertQuality: 90,
    unknown: 1,
  });
  assert.equal(updated.convertQuality, 90);
  assert.equal('unknown' in updated, false);
  assert.equal(saveCalls, 1);
  assert.deepEqual(settings, { convertQuality: 90, convertMaxEdge: 1600 });

  assert.deepEqual(
    await handles.get('convert:open-output')(eventFrom(convert.webContents), 'C:/other/a.pdf'),
    { ok: false, error: '只能打开本次转换生成的文件' }
  );
  assert.deepEqual(
    await handles.get('convert:open-output')(eventFrom(convert.webContents), 'C:/out/a.pdf'),
    { ok: true }
  );
  assert.deepEqual(
    await handles.get('convert:open-output')(eventFrom(convert.webContents), 'C:/out/bad.pdf'),
    { ok: false, error: 'open-failed' }
  );
  assert.deepEqual(handles.get('convert:reveal')(eventFrom(convert.webContents), 'C:/out/a.pdf'), {
    ok: true,
  });
  assert.deepEqual(
    handles.get('convert:reveal')(eventFrom(convert.webContents), 'C:/other/a.pdf'),
    {
      ok: false,
      error: '只能定位本次转换生成的文件',
    }
  );
  assert.deepEqual(shellCalls, [
    ['openPath', path.resolve('C:/out/a.pdf')],
    ['openPath', path.resolve('C:/out/bad.pdf')],
    ['reveal', path.resolve('C:/out/a.pdf')],
  ]);

  listeners.get('convert:minimize')(eventFrom(convert.webContents));
  listeners.get('convert:minimize')(eventFrom(panel.webContents));
  listeners.get('convert:ready')(eventFrom(convert.webContents));
  listeners.get('convert:ready')(eventFrom(panel.webContents));
  listeners.get('convert:close')(eventFrom(convert.webContents));
  listeners.get('convert:close')(eventFrom(panel.webContents));
  assert.equal(convert.minimized, 1);
  assert.equal(actions.filter((item) => item === 'ready').length, 1);
  assert.equal(actions.filter((item) => item === 'convert:close').length, 1);

  let resolved = null;
  codecPending.set('task-1', { timer: undefined, resolve: (payload) => (resolved = payload) });
  listeners.get('convert:codec-result')(eventFrom(convert.webContents), {
    taskId: 'task-1',
    ok: true,
  });
  assert.deepEqual(resolved, { taskId: 'task-1', ok: true });
  assert.equal(codecPending.has('task-1'), false);
  listeners.get('convert:codec-result')(eventFrom(panel.webContents), { taskId: 'task-1' });
  assert.equal(codecPending.size, 0);
});

test('workbench IPC：14 个通道、校验、窗口控制、导出导入与单条新增', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ipc-workbench-'));
  const store = createWorkbenchStore(path.join(dir, 'mimoon.db'));
  store.load();
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub(actions, 'ball');
  const note = windowStub(actions, 'note');
  const workbench = windowStub(actions, 'workbench');
  const calendar = windowStub(actions, 'calendar');
  const panel = windowStub(actions, 'panel');
  const quickAddWin = windowStub(actions, 'quick-add');
  let pendingTaskId = 'pending-task';
  let pendingQuickCreate = true;
  const addedInputs = [];
  const savedCalls = [];
  let saveDialogResult = { canceled: false, filePath: path.join(dir, 'backup') };
  let openDialogResult = { canceled: false, filePaths: [] };
  registerWorkbenchIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getBallWindow: () => ball,
    getNoteWindow: () => note,
    calendarForSender: (sender) => (sender === calendar.webContents ? calendar : null),
    workbenchForSender: (sender) => (sender === workbench.webContents ? workbench : null),
    quickAddForSender: (event) => Boolean(event && event.sender === quickAddWin.webContents),
    getWorkbenchStore: () => store,
    sanitizeWorkbenchState,
    afterWorkbenchSaved: (before, saved) =>
      savedCalls.push({ before: before.tasks.length, saved: saved.tasks.length }),
    openWorkbench: () => actions.push('open-workbench'),
    openWorkbenchQuickCreate: () => actions.push('open-quick-create'),
    takePendingTaskId: () => {
      const value = pendingTaskId;
      pendingTaskId = null;
      return value;
    },
    takePendingQuickCreate: () => {
      const value = pendingQuickCreate;
      pendingQuickCreate = false;
      return value;
    },
    addTaskRecord: (input) => {
      addedInputs.push(input);
      return store.addTask(input);
    },
    app: {
      getPath: (key) => (key === 'documents' ? dir : dir),
      getVersion: () => '0.2.14',
    },
    dialog: {
      showSaveDialog: async () => saveDialogResult,
      showOpenDialog: async () => openDialogResult,
    },
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'workbench:export',
    'workbench:get',
    'workbench:import-apply',
    'workbench:import-pick',
    'workbench:take-pending-quick-create',
    'workbench:take-pending-task',
    'workbench:task-add',
    'workbench:update',
    'workbench:window-state',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'workbench:close',
    'workbench:minimize',
    'workbench:open',
    'workbench:quick-create',
    'workbench:toggle-maximize',
  ]);

  assert.equal(handles.get('workbench:get')(eventFrom(ball.webContents)), null);
  assert.equal(handles.get('workbench:get')(eventFrom(workbench.webContents)).tasks.length, 0);
  const beforeUpdate = store.get();
  const updated = handles.get('workbench:update')(eventFrom(workbench.webContents), {
    ...beforeUpdate,
    tags: [...beforeUpdate.tags, { id: 'tag-ipc', title: 'IPC' }],
  });
  assert.equal(
    updated.tags.some((tag) => tag.id === 'tag-ipc'),
    true
  );
  assert.equal(savedCalls.length, 1);
  assert.equal(handles.get('workbench:update')(eventFrom(ball.webContents), {}), null);

  for (const win of [ball, note, calendar]) {
    listeners.get('workbench:open')(eventFrom(win.webContents));
  }
  listeners.get('workbench:open')(eventFrom(panel.webContents));
  assert.equal(actions.filter((item) => item === 'open-workbench').length, 3);
  listeners.get('workbench:quick-create')(eventFrom(ball.webContents));
  listeners.get('workbench:quick-create')(eventFrom(panel.webContents));
  assert.equal(actions.filter((item) => item === 'open-quick-create').length, 1);

  assert.equal(handles.get('workbench:take-pending-task')(eventFrom(panel.webContents)), null);
  assert.equal(
    handles.get('workbench:take-pending-task')(eventFrom(workbench.webContents)),
    'pending-task'
  );
  assert.equal(handles.get('workbench:take-pending-task')(eventFrom(workbench.webContents)), null);
  assert.equal(
    handles.get('workbench:take-pending-quick-create')(eventFrom(workbench.webContents)),
    true
  );
  assert.equal(
    handles.get('workbench:take-pending-quick-create')(eventFrom(workbench.webContents)),
    false
  );

  assert.deepEqual(handles.get('workbench:window-state')(eventFrom(workbench.webContents)), {
    maximized: false,
  });
  workbench.maximize();
  assert.deepEqual(handles.get('workbench:window-state')(eventFrom(workbench.webContents)), {
    maximized: true,
  });
  listeners.get('workbench:toggle-maximize')(eventFrom(workbench.webContents));
  assert.equal(workbench.maximized, false);
  listeners.get('workbench:minimize')(eventFrom(workbench.webContents));
  listeners.get('workbench:close')(eventFrom(workbench.webContents));
  assert.equal(workbench.minimized, 1);
  assert.equal(actions.filter((item) => item === 'workbench:close').length, 1);

  const exported = await handles.get('workbench:export')(eventFrom(workbench.webContents));
  assert.equal(exported.ok, true);
  assert.equal(exported.path, path.join(dir, 'backup.json'));
  assert.equal(exported.count, store.get().tasks.length);
  const exportedPayload = JSON.parse(fs.readFileSync(exported.path, 'utf8'));
  assert.equal(exportedPayload.app.version, '0.2.14');
  assert.equal(exportedPayload.format, 'mimoon-workbench');
  saveDialogResult = { canceled: true };
  assert.deepEqual(await handles.get('workbench:export')(eventFrom(workbench.webContents)), {
    ok: false,
    canceled: true,
  });

  const task = sampleTask(store);
  const importPayload = {
    ...exportedPayload,
    tasks: [...exportedPayload.tasks, { ...task, id: 'task-imported', title: '导入任务' }],
  };
  const importFile = path.join(dir, 'import.json');
  fs.writeFileSync(importFile, JSON.stringify(importPayload));
  openDialogResult = { canceled: false, filePaths: [importFile] };
  const picked = await handles.get('workbench:import-pick')(eventFrom(workbench.webContents));
  assert.equal(picked.ok, true);
  assert.equal(picked.fileName, 'import.json');
  assert.equal(picked.summary.tasks, importPayload.tasks.length);
  const applied = handles.get('workbench:import-apply')(eventFrom(workbench.webContents), {
    token: picked.token,
    mode: 'merge',
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.summary.added, 1);
  assert.equal(
    store.get().tasks.some((entry) => entry.id === 'task-imported'),
    true
  );
  assert.deepEqual(
    handles.get('workbench:import-apply')(eventFrom(workbench.webContents), {
      token: picked.token,
      mode: 'merge',
    }),
    { ok: false, error: '导入已过期，请重新选择文件' }
  );

  const parsedAdd = handles.get('workbench:task-add')(eventFrom(quickAddWin.webContents), {
    text: '明天10点 见客户 #工作 !高',
  });
  assert.equal(parsedAdd.ok, true);
  assert.equal(parsedAdd.task.title, '见客户');
  assert.equal(parsedAdd.task.priority, 'high');
  assert.equal(addedInputs.at(-1).dueTime, '10:00');
  const directAdd = handles.get('workbench:task-add')(eventFrom(workbench.webContents), {
    title: '直接创建',
    due: '2026-12-20',
  });
  assert.equal(directAdd.ok, true);
  assert.equal(directAdd.task.title, '直接创建');
  assert.deepEqual(
    handles.get('workbench:task-add')(eventFrom(workbench.webContents), { title: '  ' }),
    { ok: false, error: 'title' }
  );
  assert.equal(
    handles.get('workbench:task-add')(eventFrom(ball.webContents), { title: 'x' }),
    null
  );
});

function sampleTask(store) {
  const added = store.addTask({ title: '示例任务', priority: 'normal' });
  assert.equal(added.ok, true);
  return added.task;
}
