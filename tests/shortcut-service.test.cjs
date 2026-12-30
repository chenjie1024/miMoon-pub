// 全局快捷键服务：录屏快捷键注册、应用内重复冲突与其他程序占用。

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// 内存版全局快捷键：taken 同时模拟本应用与其他程序占用的组合。
function createShortcutMock(blocked = []) {
  const callbacks = new Map();
  const taken = new Set(blocked);
  return {
    callbacks,
    taken,
    globalShortcut: {
      register(key, callback) {
        if (taken.has(key)) return false;
        taken.add(key);
        callbacks.set(key, callback);
        return true;
      },
      unregister(key) {
        taken.delete(key);
        callbacks.delete(key);
      },
      isRegistered(key) {
        return taken.has(key);
      },
    },
  };
}

// 服务在加载时解构 electron，必须在 require 的瞬间替换模块。
function loadShortcutService(globalShortcut) {
  const original = Module._load;
  const modulePath = require.resolve('../electron/main/services/shortcuts.cjs');
  try {
    Module._load = function (name, ...rest) {
      if (name === 'electron') return { globalShortcut };
      return original.call(this, name, ...rest);
    };
    delete require.cache[modulePath];
    return require(modulePath).createShortcutService;
  } finally {
    delete require.cache[modulePath];
    Module._load = original;
  }
}

function baseSettings(overrides = {}) {
  return {
    shotHotkey: 'Alt+Shift+A',
    pinHotkey: 'Alt+Shift+V',
    fileSearchHotkey: 'Ctrl+K',
    recordingHotkey: 'Ctrl+Alt+R',
    recordingPauseHotkey: 'Ctrl+Alt+P',
    recordingStopHotkey: 'Ctrl+Alt+S',
    shotMouseButton: '',
    pinMouseButton: '',
    ...overrides,
  };
}

function setup(options = {}) {
  const mock = createShortcutMock(options.blocked);
  const createShortcutService = loadShortcutService(mock.globalShortcut);
  const actions = [];
  const statuses = [];
  let settings = baseSettings(options.settings);
  const service = createShortcutService({
    getSettings: () => settings,
    onAction: (action) => actions.push(action),
    onMouseCaptured: () => {},
    onStatus: (status) => statuses.push(status),
    isBusy: options.isBusy,
  });
  return {
    service,
    mock,
    actions,
    statuses,
    setSettings: (next) => {
      settings = next;
    },
  };
}

test('默认录屏与暂停/停止快捷键随其余动作一起注册并触发', async () => {
  const { service, mock, actions } = setup();
  const status = service.apply();
  assert.deepEqual(Object.keys(status.registered).sort(), [
    'pin',
    'recording',
    'recordingPause',
    'recordingStop',
    'search',
    'shot',
  ]);
  assert.equal(status.registered.recording.kind, 'keyboard');
  assert.equal(status.registered.recording.accelerator, 'Ctrl+Alt+R');
  assert.equal(status.registered.recording.ok, true);
  assert.equal(status.registered.recordingPause.ok, true);
  assert.equal(status.registered.recordingPause.accelerator, 'Ctrl+Alt+P');
  assert.equal(status.registered.recordingStop.ok, true);
  assert.equal(status.registered.recordingStop.accelerator, 'Ctrl+Alt+S');
  assert.ok(mock.callbacks.has('Ctrl+Alt+R'));
  assert.ok(mock.callbacks.has('Ctrl+Alt+P'));
  assert.ok(mock.callbacks.has('Ctrl+Alt+S'));
  mock.callbacks.get('Ctrl+Alt+R')();
  await new Promise((resolve) => setTimeout(resolve, 380));
  mock.callbacks.get('Ctrl+Alt+P')();
  await new Promise((resolve) => setTimeout(resolve, 380));
  mock.callbacks.get('Ctrl+Alt+S')();
  assert.deepEqual(actions, ['recording', 'recordingPause', 'recordingStop']);
  service.dispose();
});

test('录屏快捷键与已有动作重复时先占者生效，后者明确报出冲突动作', () => {
  const { service, mock, actions } = setup({ settings: { recordingHotkey: 'Alt+Shift+A' } });
  const status = service.apply();
  assert.equal(status.registered.shot.ok, true);
  assert.equal(status.registered.recording.ok, false);
  assert.equal(status.registered.recording.kind, 'keyboard');
  assert.match(status.registered.recording.error, /截图/);
  assert.match(status.registered.recording.error, /重复/);
  assert.ok(mock.callbacks.has('Alt+Shift+A'));
  assert.equal(mock.callbacks.size, 5);
  mock.callbacks.get('Alt+Shift+A')();
  assert.deepEqual(actions, ['shot']);
  service.dispose();
});

test('录屏快捷键被其他程序占用时显示占用错误，不影响其他动作', () => {
  const { service, mock } = setup({ blocked: ['Ctrl+Alt+R'] });
  const status = service.apply();
  assert.equal(status.registered.recording.ok, false);
  assert.equal(status.registered.recording.error, '无法注册，可能已被其他程序或系统占用');
  assert.equal(status.registered.shot.ok, true);
  assert.equal(mock.callbacks.has('Ctrl+Alt+R'), false);
  service.dispose();
});

test('录制新的快捷键时注销全部全局快捷键，退出录制后按新绑定恢复', () => {
  const { service, mock, setSettings } = setup();
  service.apply();
  assert.equal(mock.callbacks.size, 6);
  const paused = service.setRecording('recording');
  assert.equal(mock.callbacks.size, 0);
  assert.equal(paused.registered.recording.error, '录制中');
  setSettings(baseSettings({ recordingHotkey: 'Ctrl+Shift+R' }));
  const resumed = service.setRecording(null);
  assert.equal(resumed.registered.recording.ok, true);
  assert.equal(resumed.registered.recording.accelerator, 'Ctrl+Shift+R');
  assert.ok(mock.callbacks.has('Ctrl+Shift+R'));
  assert.equal(mock.callbacks.has('Ctrl+Alt+R'), false);
  service.dispose();
});

test('截图会话进行中时录屏快捷键不会重复触发', () => {
  const { service, mock, actions } = setup({
    isBusy: (action) => action === 'recording',
  });
  service.apply();
  mock.callbacks.get('Ctrl+Alt+R')();
  assert.deepEqual(actions, []);
  service.dispose();
});

test('暂停/继续与停止录屏快捷键与已有动作冲突时明确报出冲突动作', () => {
  const { service, mock } = setup({
    settings: { recordingStopHotkey: 'Ctrl+Alt+P' },
  });
  const status = service.apply();
  assert.equal(status.registered.recordingPause.ok, true);
  assert.equal(status.registered.recordingStop.ok, false);
  assert.equal(status.registered.recordingStop.kind, 'keyboard');
  assert.match(status.registered.recordingStop.error, /暂停\/继续录屏/);
  assert.equal(mock.callbacks.has('Ctrl+Alt+P'), true);
  assert.equal(mock.callbacks.has('Ctrl+Alt+S'), false);
  service.dispose();
});
