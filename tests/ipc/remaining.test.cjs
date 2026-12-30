// 剩余 IPC 领域测试：settings / message / pin。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { registerSettingsIpc } = require('../../electron/main/ipc/settings.cjs');
const { registerMessageIpc } = require('../../electron/main/ipc/message.cjs');
const { registerPinIpc } = require('../../electron/main/ipc/pin.cjs');
const { createIpcMain, eventFrom } = require('./helpers.cjs');

function windowStub(calls, name) {
  return {
    webContents: {
      sent: [],
      send(channel, payload) {
        this.sent.push([channel, payload]);
      },
    },
    hidden: 0,
    isDestroyed: () => false,
    hide() {
      this.hidden += 1;
    },
    show() {},
    close() {
      calls.push(`${name}:close`);
    },
    isMaximized: () => false,
  };
}

test('settings IPC：6 个通道、设置更新副作用、窗口生命周期与翻译凭据', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const ball = windowStub(actions, 'ball');
  const panel = windowStub(actions, 'panel');
  const nowPlaying = windowStub(actions, 'now-playing');
  const bar = windowStub(actions, 'bar');
  const picker = windowStub(actions, 'picker');
  const capture = windowStub(actions, 'capture');
  let ballWindow = ball;
  let settings = {
    position: 'left',
    size: 36,
    ballMargin: 6,
    handsEnabled: false,
    ballShape: 'circle',
    pillWidth: 80,
    pillHeight: 28,
    avoidAll: true,
    avoidApps: [],
    avoidCustom: [],
    avoidEnabled: true,
    barColor: '#000000',
    lyricsEnabled: true,
    lyricsOnlineMatch: false,
    lyricsMode: 'chip',
    ballMusicDance: true,
    ballExpressionEnabled: true,
    explorerConvert: true,
    shotHotkey: 'Ctrl+A',
    pinHotkey: 'Ctrl+B',
    shotMouseButton: null,
    pinMouseButton: null,
    fileSearchHotkey: 'Ctrl+K',
    fileSearchRoots: ['C:/a'],
    noticeWaterEnabled: true,
    noticeSedentaryEnabled: true,
    messageEnabled: true,
    messageMaxBalls: 5,
    messageApps: [],
    ballColor: '#111111',
    theme: 'dark',
    translateAppId: 'app',
    translateKeyEnc: 'enc',
    translateSecretEnc: 'enc',
  };
  let avoidActive = true;
  let fileSearchStarted = true;
  let activeNotice = { type: 'water' };
  let activeNoticeSecondary = null;
  let avoidPausedFor = null;
  let lastForeground = null;
  let shortcuts = {
    status: () => ({ ok: true }),
    apply: () => actions.push('shortcuts-apply'),
    setRecording: (kind) => {
      actions.push(['recording', kind]);
      return { ok: true };
    },
  };
  const lyricsService = {
    refreshSettings: (before) => actions.push(['lyrics-refresh', before.lyricsEnabled]),
    getSnapshot: () => ({ line: 'x' }),
  };
  const weather = { update: () => actions.push('weather-update') };
  const reminders = {
    update: () => actions.push('reminders-update'),
    wake: () => actions.push('reminders-wake'),
  };
  const messageService = { update: () => actions.push('message-update') };
  const translateBridge = {
    saveCredentials: (payload) => ({ ok: true, saved: payload }),
    onSettingsChanged: (next) => actions.push(['translate-settings', next.size]),
  };
  const companion = { notePanel: (open) => actions.push(['companion-panel', open]) };
  registerSettingsIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getBallWindow: () => ballWindow,
    getPanelWindow: () => panel,
    getNowPlayingWindow: () => nowPlaying,
    getSettings: () => settings,
    updateSettings: (patch) => {
      settings = { ...settings, ...(patch || {}) };
      actions.push('settings-set');
      return settings;
    },
    saveSettings: () => actions.push('settings-save'),
    sideForPanel: () => 'left',
    getTranslateBridge: () => translateBridge,
    placeBall: () => actions.push('place-ball'),
    isAvoidActive: () => avoidActive,
    clearAvoidPaused: () => {
      avoidPausedFor = null;
      actions.push('clear-avoid-paused');
    },
    exitAvoid: () => {
      avoidActive = false;
      actions.push('exit-avoid');
    },
    getBarWindow: () => bar,
    broadcast: () => actions.push('broadcast'),
    emitBallAlignment: () => actions.push('emit-align'),
    syncIsland: () => actions.push('sync-island'),
    syncWindowsHelper: () => actions.push('sync-helper'),
    getLyricsService: () => lyricsService,
    broadcastLyrics: (snapshot) => actions.push(['broadcast-lyrics', snapshot]),
    syncMediaWatcher: () => actions.push('sync-media'),
    syncNeteaseProgress: () => actions.push('sync-netease'),
    closeNowPlaying: (reason) => actions.push(['close-now-playing', reason]),
    isNowPlayingOpen: () => true,
    lyricsWindow: () => true,
    nowPlayingPayload: () => ({ line: 'x' }),
    syncExplorerMenu: (enabled) => actions.push(['explorer-menu', enabled]),
    getShortcuts: () => shortcuts,
    getFileSearch: () => ({ setRoots: async (roots) => actions.push(['set-roots', roots]) }),
    isFileSearchStarted: () => fileSearchStarted,
    getWeather: () => weather,
    getReminders: () => reminders,
    getActiveNotice: () => activeNotice,
    getActiveNoticeSecondary: () => activeNoticeSecondary,
    cancelActiveNotice: (reason) => {
      activeNotice = null;
      actions.push(['cancel-notice', reason]);
    },
    getMessageService: () => messageService,
    updateMessageWindow: () => actions.push('update-message'),
    scanMessageApps: async () => actions.push('scan-messages'),
    sendMessageState: () => actions.push('send-message-state'),
    broadcastNoticeState: () => actions.push('broadcast-notice'),
    openSettings: () => {
      actions.push('open-settings');
      return Promise.resolve();
    },
    setBallExploded: (value) => actions.push(['exploded', value]),
    getCompanion: () => companion,
    getPickerWindow: () => picker,
    closeExePicker: (value) => actions.push(['close-picker', value]),
    getAvoidPausedFor: () => avoidPausedFor,
    getLastForeground: () => lastForeground,
    onForeground: (foreground) => actions.push(['foreground', foreground]),
    captureEntryForSender: (sender) => (sender === capture.webContents ? { win: capture } : null),
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'settings:get',
    'settings:update',
    'translate:settings-credentials',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'settings:close',
    'settings:closed',
    'settings:open',
  ]);

  assert.equal(handles.get('settings:get')(eventFrom(bar.webContents)), null);
  const snapshot = handles.get('settings:get')(eventFrom(panel.webContents));
  assert.equal(snapshot.side, 'left');
  assert.equal(snapshot.hasTranslateCredentials, true);
  ballWindow = null;
  assert.equal(handles.get('settings:get')(eventFrom(nowPlaying.webContents)).side, 'right');
  ballWindow = ball;

  assert.deepEqual(handles.get('translate:settings-credentials')(eventFrom(ball.webContents), {}), {
    ok: false,
    message: '无权限',
  });
  assert.deepEqual(
    handles.get('translate:settings-credentials')(eventFrom(panel.webContents), { appId: 'x' }),
    { ok: true, saved: { appId: 'x' } }
  );

  actions.length = 0;
  const result = handles.get('settings:update')(eventFrom(panel.webContents), {
    size: 48,
    barColor: '#222222',
    lyricsEnabled: false,
    lyricsMode: 'takeover',
    ballMusicDance: false,
    explorerConvert: false,
    shotHotkey: 'Ctrl+1',
    fileSearchRoots: ['C:/b'],
    noticeWaterEnabled: false,
    messageEnabled: false,
    ballColor: '#333333',
    ballMenuItems: ['openSearch', 'openNetwork', 'openSettings'],
  });
  assert.equal(result.size, 48);
  for (const expected of [
    'settings-set',
    'place-ball',
    'settings-save',
    'broadcast',
    'emit-align',
    'sync-island',
    'sync-helper',
    'sync-media',
    'sync-netease',
    'update-message',
    'send-message-state',
    'broadcast-notice',
  ]) {
    assert.ok(actions.includes(expected), `缺少副作用 ${expected}`);
  }
  assert.deepEqual(bar.webContents.sent, [['bar:enter', { color: '#222222' }]]);
  assert.ok(actions.some((item) => Array.isArray(item) && item[0] === 'translate-settings'));
  assert.ok(actions.includes('shortcuts-apply'));
  assert.ok(actions.some((item) => Array.isArray(item) && item[0] === 'cancel-notice'));
  assert.ok(actions.includes('message-update'));
  assert.ok(actions.some((item) => Array.isArray(item) && item[0] === 'close-now-playing'));
  assert.ok(actions.some((item) => Array.isArray(item) && item[0] === 'set-roots'));

  settings = { ...settings, avoidEnabled: true, avoidAll: true, messageEnabled: true };
  avoidActive = true;
  actions.length = 0;
  const beforeUnauthorized = settings;
  assert.equal(
    handles.get('settings:update')(eventFrom(ball.webContents), { size: 99 }),
    beforeUnauthorized
  );
  assert.deepEqual(actions, []);
  actions.length = 0;
  settings = {
    ...settings,
    recordingShowMouse: false,
    recordingShowKeys: false,
    recordingMouseEffect: 'ripple',
  };
  const beforeCapture = settings;
  const captureUpdate = handles.get('settings:update')(eventFrom(capture.webContents), {
    recordingShowMouse: true,
    recordingMouseEffect: 'circle',
    recordingShowKeys: true,
    size: 77,
    lyricsEnabled: false,
  });
  assert.equal(captureUpdate.recordingShowMouse, true);
  assert.equal(captureUpdate.recordingMouseEffect, 'circle');
  assert.equal(captureUpdate.recordingShowKeys, true);
  assert.equal(captureUpdate.size, beforeCapture.size, '录屏窗口不能修改其它设置');
  assert.equal(captureUpdate.lyricsEnabled, beforeCapture.lyricsEnabled);
  assert.ok(actions.includes('settings-save') && actions.includes('broadcast'));
  actions.length = 0;
  handles.get('settings:update')(eventFrom(panel.webContents), { avoidAll: false });
  assert.equal(actions[0], 'settings-set');
  assert.ok(!actions.includes('emit-align'), '菜单没有变化时不应重新发对齐');
  assert.ok(actions.includes('clear-avoid-paused'));
  assert.ok(actions.includes('exit-avoid'));
  assert.ok(actions.indexOf('clear-avoid-paused') < actions.indexOf('exit-avoid'));

  listeners.get('settings:open')(eventFrom(panel.webContents));
  listeners.get('settings:open')(eventFrom(ball.webContents));
  assert.equal(actions.filter((item) => item === 'open-settings').length, 1);
  listeners.get('settings:close')(eventFrom(ball.webContents));
  listeners.get('settings:close')(eventFrom(panel.webContents));
  assert.equal(panel.webContents.sent.at(-1)[0], 'settings:leave');
  assert.ok(
    actions.some((item) => Array.isArray(item) && item[0] === 'exploded' && item[1] === false)
  );

  actions.length = 0;
  activeNotice = null;
  avoidPausedFor = 'proc';
  lastForeground = { process: 'chrome' };
  listeners.get('settings:closed')(eventFrom(ball.webContents));
  listeners.get('settings:closed')(eventFrom(panel.webContents));
  assert.deepEqual(actions, [
    ['companion-panel', false],
    ['recording', null],
    ['exploded', false],
    ['close-picker', null],
    'sync-island',
    'reminders-wake',
    'clear-avoid-paused',
    ['foreground', { process: 'chrome' }],
    'update-message',
    'broadcast-notice',
  ]);
  assert.equal(panel.hidden, 1);
});

test('message IPC：15 个通道、应用扫描/添加/移除与程序选择器', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ipc-message-'));
  const exePath = path.join(dir, 'Tool.exe');
  fs.writeFileSync(exePath, '');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const panel = windowStub(actions, 'panel');
  const message = windowStub(actions, 'message');
  const ball = windowStub(actions, 'ball');
  const picker = windowStub(actions, 'picker');
  let settings = {
    messageApps: [{ id: 'wechat', name: '微信', path: '', enabled: true, custom: false }],
  };
  let appsCache = [{ id: 'wechat', name: '微信', path: '' }];
  let pickerResult = { path: exePath, name: 'Tool', process: 'tool' };
  let dialogResult = { canceled: false, filePaths: [exePath] };
  const service = {
    test: (id) => id === 'wechat',
    update: () => actions.push('service-update'),
    remove: (id) => actions.push(['service-remove', id]),
  };
  registerMessageIpc(ipcMain, {
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getPanelWindow: () => panel,
    getMessageWindow: () => message,
    getBallWindow: () => ball,
    getPickerWindow: () => picker,
    getMessageService: () => service,
    getMessageAppsCache: () => appsCache,
    messageStateSnapshot: () => ({ enabled: true, active: [] }),
    updateMessageWindow: () => actions.push('update-message'),
    sendMessageState: () => actions.push('send-state'),
    scanMessageApps: async (force) => actions.push(['scan', force]),
    getSettings: () => settings,
    updateSettings: (next) => {
      settings = next;
      actions.push('settings-update');
      return settings;
    },
    messageApps: {
      samePath: (a, b) => a.toLowerCase() === b.toLowerCase(),
      normalizePath: (value) => value.toLowerCase(),
    },
    openExePicker: async (options) => {
      actions.push(['open-picker', options]);
      return typeof pickerResult === 'function' ? pickerResult(options) : pickerResult;
    },
    closeExePicker: (value) => actions.push(['close-picker', value]),
    sendPickerState: () => actions.push('send-picker-state'),
    reloadPicker: () => actions.push('reload-picker'),
    openMessageApp: async (id) => actions.push(['open-message-app', id]),
    dismissMessageApp: (id) => actions.push(['dismiss-message-app', id]),
    dialog: { showOpenDialog: async () => dialogResult },
    clampNumber: (value, min, max) => Math.max(min, Math.min(max, value)),
    setMessageNoticeOrbs: (value) => actions.push(['notice-orbs', value]),
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'avoid:pick-process',
    'exe-picker:browse',
    'message:get-state',
    'message:pick-app',
    'message:remove-app',
    'message:scan',
    'message:test',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'exe-picker:cancel',
    'exe-picker:ready',
    'exe-picker:reload',
    'exe-picker:select',
    'message:dismiss',
    'message:notice-orbs',
    'message:open',
    'message:ready',
  ]);

  assert.equal(handles.get('message:get-state')(eventFrom(ball.webContents)), null);
  assert.deepEqual(handles.get('message:get-state')(eventFrom(panel.webContents)), {
    enabled: true,
    active: [],
    apps: [{ id: 'wechat', name: '微信', path: '' }],
  });
  assert.deepEqual(await handles.get('message:scan')(eventFrom(panel.webContents)), {
    apps: [{ id: 'wechat', name: '微信', path: '' }],
    state: { enabled: true, active: [] },
  });
  assert.equal(handles.get('message:test')(eventFrom(panel.webContents), 'wechat').ok, true);
  assert.equal(handles.get('message:test')(eventFrom(ball.webContents), 'wechat'), null);

  assert.deepEqual(await handles.get('message:pick-app')(eventFrom(ball.webContents), ''), {
    ok: false,
  });
  assert.deepEqual(await handles.get('message:pick-app')(eventFrom(panel.webContents), 'missing'), {
    ok: false,
    reason: 'missing',
  });
  pickerResult = null;
  assert.deepEqual(await handles.get('message:pick-app')(eventFrom(panel.webContents), 'wechat'), {
    ok: false,
    reason: 'cancelled',
  });
  pickerResult = { path: exePath, name: 'Tool' };
  const added = await handles.get('message:pick-app')(eventFrom(panel.webContents), 'wechat');
  assert.equal(added.ok, true);
  assert.equal(added.settings.messageApps[0].path, exePath);
  assert.ok(actions.includes('service-update'));
  assert.ok(actions.some((item) => Array.isArray(item) && item[0] === 'scan' && item[1] === true));

  settings = {
    messageApps: [
      ...settings.messageApps,
      { id: 'custom-1', name: '自定义', path: exePath, enabled: true, custom: true },
    ],
  };
  assert.deepEqual(
    await handles.get('message:remove-app')(eventFrom(panel.webContents), 'wechat'),
    { ok: false, reason: 'preset' }
  );
  const removed = await handles.get('message:remove-app')(eventFrom(panel.webContents), 'custom-1');
  assert.equal(removed.ok, true);
  assert.equal(
    settings.messageApps.some((app) => app.id === 'custom-1'),
    false
  );

  listeners.get('exe-picker:ready')(eventFrom(picker.webContents));
  listeners.get('exe-picker:ready')(eventFrom(panel.webContents));
  assert.equal(actions.filter((item) => item === 'send-picker-state').length, 1);
  listeners.get('exe-picker:reload')(eventFrom(picker.webContents));
  listeners.get('exe-picker:reload')(eventFrom(panel.webContents));
  assert.equal(actions.filter((item) => item === 'reload-picker').length, 1);
  listeners.get('exe-picker:select')(eventFrom(picker.webContents), { path: 'relative.exe' });
  const beforeSelect = actions.length;
  listeners.get('exe-picker:select')(eventFrom(picker.webContents), {
    path: exePath,
    name: ' Tool\nName ',
    process: 'Tool.exe',
  });
  assert.deepEqual(actions[beforeSelect], [
    'close-picker',
    { path: exePath, name: 'Tool Name', process: 'tool' },
  ]);
  listeners.get('exe-picker:cancel')(eventFrom(picker.webContents));
  assert.deepEqual(actions.at(-1), ['close-picker', null]);

  assert.deepEqual(await handles.get('exe-picker:browse')(eventFrom(picker.webContents)), {
    path: exePath,
    name: 'Tool',
    process: 'tool',
  });
  dialogResult = { canceled: true, filePaths: [] };
  assert.equal(await handles.get('exe-picker:browse')(eventFrom(picker.webContents)), null);
  pickerResult = { path: exePath, process: 'tool' };
  assert.deepEqual(await handles.get('avoid:pick-process')(eventFrom(panel.webContents)), {
    ok: true,
    name: 'tool',
    path: exePath,
  });
  assert.deepEqual(
    actions.filter((item) => Array.isArray(item) && item[0] === 'open-picker').at(-1),
    ['open-picker', { title: '选择要避让的窗口', mode: 'windows' }]
  );
  listenerCalls(actions, listeners, ball, message);
});

function listenerCalls(actions, listeners, ball, message) {
  listeners.get('message:ready')(eventFrom(message.webContents));
  listeners.get('message:open')(eventFrom(message.webContents), 'wechat');
  listeners.get('message:dismiss')(eventFrom(message.webContents), 'wechat');
  listeners.get('message:notice-orbs')(eventFrom(ball.webContents), {
    primary: { x: 1.2, y: 2.6, r: 200 },
    secondary: { x: 'bad' },
  });
  assert.deepEqual(actions.slice(-5, -1), [
    'update-message',
    ['open-message-app', 'wechat'],
    ['dismiss-message-app', 'wechat'],
    ['notice-orbs', { primary: { x: 1, y: 3, r: 160 }, secondary: null }],
  ]);
  assert.equal(actions.at(-1), 'update-message');
}

test('pin IPC：12 个通道、拖拽、缩放透明度、复制保存与菜单', async () => {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const pinWindow = {
    webContents: {},
    destroyed: false,
    bounds: { x: 10, y: 20, width: 100, height: 120 },
    isDestroyed() {
      return this.destroyed;
    },
    getBounds() {
      return this.bounds;
    },
    setPosition(x, y) {
      actions.push(['position', x, y]);
    },
  };
  const pin = { id: 'pin-1', zoom: 1, win: pinWindow };
  let pinDrag = null;
  let menuOpen = 0;
  let menuHidden = 0;
  const manager = {
    initPayload: (target) => ({ id: target.id, image: 'data' }),
    snapshot: (target) => ({ id: target.id, zoom: target.zoom }),
    setZoom: (id, zoom) => {
      actions.push(['set-zoom', id, zoom]);
      pin.zoom = zoom;
      return { id, zoom };
    },
    adjustOpacity: (id, delta) => {
      actions.push(['opacity', id, delta]);
      return { id, opacity: delta };
    },
    close: (id) => actions.push(['close', id]),
    copy: async (id) => {
      actions.push(['copy', id]);
      return true;
    },
    saveAs: (id) => {
      actions.push(['save-as', id]);
      return { ok: true };
    },
    menuState: () => ({ pinId: 'pin-1' }),
  };
  registerPinIpc(ipcMain, {
    pinForSender: (sender) => (sender === pinWindow.webContents ? pin : null),
    getPins: () => manager,
    getPinDrag: () => pinDrag,
    setPinDrag: (value) => {
      pinDrag = value;
    },
    clampPinDrag: (bounds) => ({ ...bounds, x: Math.max(0, bounds.x), y: Math.max(0, bounds.y) }),
    openPinMenu: async (id) => {
      menuOpen += 1;
      actions.push(['menu', id]);
    },
    pinMenuForSender: (sender) => (sender === pinWindow.webContents ? pin : null),
    runPinMenuAction: (action) => {
      actions.push(['menu-action', action]);
      return action === 'copy';
    },
    hidePinMenu: () => {
      menuHidden += 1;
    },
  });

  assert.deepEqual([...handles.keys()].sort(), [
    'pin-menu:action',
    'pin-menu:get',
    'pin:adjust',
    'pin:copy',
    'pin:drag-start',
    'pin:init',
    'pin:save-as',
  ]);
  assert.deepEqual([...listeners.keys()].sort(), [
    'pin-menu:close',
    'pin:close',
    'pin:drag-end',
    'pin:drag-move',
    'pin:menu',
  ]);

  assert.equal(handles.get('pin:init')(eventFrom({})), null);
  assert.deepEqual(handles.get('pin:init')(eventFrom(pinWindow.webContents)), {
    id: 'pin-1',
    image: 'data',
  });
  const drag = handles.get('pin:drag-start')(eventFrom(pinWindow.webContents));
  assert.deepEqual(drag, pinWindow.bounds);
  assert.ok(pinDrag);
  listeners.get('pin:drag-move')(eventFrom(pinWindow.webContents), { dx: 5.4, dy: -50 });
  assert.deepEqual(actions.at(-1), ['position', 15, 0]);
  listeners.get('pin:drag-move')(eventFrom({}), { dx: 1, dy: 1 });
  listeners.get('pin:drag-end')(eventFrom(pinWindow.webContents));
  assert.equal(pinDrag, null);

  const adjusted = handles.get('pin:adjust')(eventFrom(pinWindow.webContents), {
    zoomFactor: 1.5,
    opacityDelta: -0.2,
  });
  assert.deepEqual(adjusted, { id: 'pin-1', opacity: -0.2 });
  assert.equal(pin.zoom, 1.5);
  listeners.get('pin:menu')(eventFrom(pinWindow.webContents));
  await Promise.resolve();
  assert.equal(menuOpen, 1);
  listeners.get('pin:close')(eventFrom(pinWindow.webContents));
  assert.equal(await handles.get('pin:copy')(eventFrom(pinWindow.webContents)), true);
  assert.deepEqual(handles.get('pin:save-as')(eventFrom(pinWindow.webContents)), { ok: true });
  assert.deepEqual(handles.get('pin:save-as')(eventFrom({})), { ok: false });

  assert.equal(handles.get('pin-menu:get')(eventFrom({})), null);
  assert.deepEqual(handles.get('pin-menu:get')(eventFrom(pinWindow.webContents)), {
    pinId: 'pin-1',
  });
  assert.equal(handles.get('pin-menu:action')(eventFrom({}), 'copy'), false);
  assert.equal(handles.get('pin-menu:action')(eventFrom(pinWindow.webContents), 'copy'), true);
  listeners.get('pin-menu:close')(eventFrom(pinWindow.webContents));
  assert.equal(menuHidden, 1);
});
