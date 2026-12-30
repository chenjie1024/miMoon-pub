// Preload 兼容性测试：window.mimoon 的暴露键集合、IPC 路由与监听器清理行为不能回退。
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const path = require('node:path');

const { createPreloadApi } = require('../../electron/preload/api/index.cjs');

const PRELOAD_ENTRY = path.resolve(__dirname, '../../electron/preload/index.cjs');
const EXPECTED_KEY_COUNT = 391;
const EXPECTED_KEY_HASH = 'f17ff6ac571bdf30c598ec91c223d57aec6366d8e5e7270377943916972a092e';

function sortedKeyHash(api) {
  const keys = Object.keys(api).sort();
  return {
    count: keys.length,
    hash: crypto.createHash('sha256').update(keys.join('\n')).digest('hex'),
  };
}

// 加载真实 preload 入口，但用假 Electron 捕获 contextBridge 暴露的 API。
function loadPreload(search = '') {
  const previousWindow = global.window;
  const originalLoad = Module._load;
  let captured = null;
  const calls = [];
  const listeners = [];
  const ipcRenderer = {
    invoke: (...args) => {
      calls.push(['invoke', ...args]);
      return 'invoke-result';
    },
    send: (...args) => {
      calls.push(['send', ...args]);
      return 'send-result';
    },
    on: (channel, listener) => {
      listeners.push({ channel, listener });
      return 'on-result';
    },
    removeListener: (...args) => {
      calls.push(['removeListener', ...args]);
      return 'remove-result';
    },
  };
  Module._load = function load(request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: {
          exposeInMainWorld(name, api) {
            captured = { name, api };
          },
        },
        ipcRenderer,
        webUtils: { getPathForFile: () => '/mock/file.txt' },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  global.window = { location: { search } };
  try {
    delete require.cache[require.resolve(PRELOAD_ENTRY)];
    require(PRELOAD_ENTRY);
  } finally {
    Module._load = originalLoad;
    if (previousWindow === undefined) delete global.window;
    else global.window = previousWindow;
    delete require.cache[require.resolve(PRELOAD_ENTRY)];
  }
  return { captured, calls, listeners, ipcRenderer };
}

test('preload 入口暴露到 window.mimoon，391 个公开键与约定一致', () => {
  const { captured } = loadPreload('?window=settings');
  assert.ok(captured);
  assert.equal(captured.name, 'mimoon');
  assert.equal(captured.api.kind, 'settings');
  assert.deepEqual(sortedKeyHash(captured.api), {
    count: EXPECTED_KEY_COUNT,
    hash: EXPECTED_KEY_HASH,
  });

  const fallback = loadPreload('');
  assert.equal(fallback.captured.api.kind, 'ball');
});

test('领域工厂路由保持正确：invoke、send 与 payload 形态不变', () => {
  const calls = [];
  const ipcRenderer = {
    invoke: (...args) => {
      calls.push(['invoke', ...args]);
      return 'invoke-result';
    },
    send: (...args) => {
      calls.push(['send', ...args]);
      return 'send-result';
    },
    on: () => 'on-result',
    removeListener: () => {},
  };
  const api = createPreloadApi({
    ipcRenderer,
    webUtils: { getPathForFile: () => '/mock/file.txt' },
    kind: 'ball',
  });

  assert.equal(api.kind, 'ball');
  assert.equal(api.getSettings(), 'invoke-result');
  assert.deepEqual(calls.pop(), ['invoke', 'settings:get']);
  api.updateSettings({ size: 48 });
  assert.deepEqual(calls.pop(), ['invoke', 'settings:update', { size: 48 }]);

  api.openRecordingLibrary();
  assert.deepEqual(calls.pop(), ['invoke', 'recording:library-open']);
  api.recordingLibrary('rename', { name: 'a.webm', nextName: 'b.webm' });
  assert.deepEqual(calls.pop(), [
    'invoke',
    'recording:library',
    'rename',
    { name: 'a.webm', nextName: 'b.webm' },
  ]);
  api.pickRecordingDir();
  assert.deepEqual(calls.pop(), ['invoke', 'recording:pick-dir']);
  api.openRecordingDir();
  assert.deepEqual(calls.pop(), ['invoke', 'recording:open-dir']);

  api.setSideMenuOpen(true);
  assert.deepEqual(calls.pop(), ['send', 'ball:side-menu', true]);
  api.toggleSalaryVisibility();
  assert.deepEqual(calls.pop(), ['send', 'island-widget:toggle-salary']);

  api.updateWidget('widget-1', { flexMinutes: 15 });
  assert.deepEqual(calls.pop(), [
    'invoke',
    'widgets:update',
    { id: 'widget-1', config: { flexMinutes: 15 } },
  ]);
  api.installWidgetRepoPlugin('personal', 'hello-widget', { overwriteLocal: 1 });
  assert.deepEqual(calls.pop(), [
    'invoke',
    'widget-repo:install',
    { repoId: 'personal', id: 'hello-widget', overwriteLocal: true, switchSource: false },
  ]);
  api.openCalendar('2026-12-16');
  assert.deepEqual(calls.pop(), ['send', 'calendar:open', { day: '2026-12-16' }]);
  api.openCalendar();
  assert.deepEqual(calls.pop(), ['send', 'calendar:open', {}]);
  api.saveCalendarBriefEntry({
    day: '2026-12-29',
    title: '周会',
    start: '10:00',
    remindBeforeMinutes: 5,
  });
  assert.deepEqual(calls.pop(), [
    'invoke',
    'calendar-brief:entry-save',
    { day: '2026-12-29', title: '周会', start: '10:00', remindBeforeMinutes: 5 },
  ]);
  api.searchQuery('周报');
  assert.deepEqual(calls.pop(), ['invoke', 'search:query', { text: '周报' }]);
  api.convertOpenOutput('C:/out/report.pdf');
  assert.deepEqual(calls.pop(), ['invoke', 'convert:open-output', 'C:/out/report.pdf']);
  api.setNoteSubtaskStatus('task-1', 'sub-1', 'done');
  assert.deepEqual(calls.pop(), [
    'invoke',
    'note:subtask-status',
    { taskId: 'task-1', subtaskId: 'sub-1', status: 'done' },
  ]);
  assert.equal(api.networkRunTest(), 'invoke-result');
  assert.deepEqual(calls.pop(), ['invoke', 'network:run-test']);
  api.networkStart();
  assert.deepEqual(calls.pop(), ['invoke', 'network:start', false]);
  api.networkStart(true);
  assert.deepEqual(calls.pop(), ['invoke', 'network:start', true]);
  api.networkQueryUsage('p1');
  assert.deepEqual(calls.pop(), ['invoke', 'network:query-usage', 'p1']);
  api.networkTestProxy('日本 01');
  assert.deepEqual(calls.pop(), ['invoke', 'network:test-proxy', '日本 01']);
  api.networkTestCurrentProxy();
  assert.deepEqual(calls.pop(), ['invoke', 'network:test-current-proxy']);
  api.networkUnfixProxy('AUTO');
  assert.deepEqual(calls.pop(), ['invoke', 'network:unfix-proxy', 'AUTO']);
  api.networkQueryIp();
  assert.deepEqual(calls.pop(), ['invoke', 'network:query-ip']);
  assert.equal(api.networkCheckCoreUpdate(), 'invoke-result');
  assert.deepEqual(calls.pop(), ['invoke', 'network:check-core-update', false]);
  assert.equal(api.networkCheckCoreUpdate(true), 'invoke-result');
  assert.deepEqual(calls.pop(), ['invoke', 'network:check-core-update', true]);
  assert.equal(api.networkUpgradeCore(), 'invoke-result');
  assert.deepEqual(calls.pop(), ['invoke', 'network:upgrade-core']);
  assert.equal(api.getPathForFile({}), '/mock/file.txt');
});

test('事件监听保留原返回语义、清理函数与错误隔离', () => {
  const calls = [];
  const listeners = [];
  const ipcRenderer = {
    invoke: () => {},
    send: () => {},
    on: (channel, listener) => {
      listeners.push({ channel, listener });
      return 'emitter';
    },
    removeListener: (channel, listener) => {
      calls.push(['removeListener', channel, listener]);
    },
  };
  const api = createPreloadApi({
    ipcRenderer,
    webUtils: { getPathForFile: () => '' },
    kind: 'ball',
  });

  const received = [];
  assert.equal(
    api.onIslandState((value) => received.push(value)),
    'emitter'
  );
  listeners.at(-1).listener({}, { status: 'idle' });
  assert.deepEqual(received, [{ status: 'idle' }]);

  let cleaned = false;
  const off = api.onSystemState(() => {});
  assert.equal(typeof off, 'function');
  off();
  cleaned = calls.some((item) => item[0] === 'removeListener' && item[1] === 'system:state');
  assert.equal(cleaned, true);

  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);
  try {
    api.onWidgetRepoState(() => {
      throw new Error('boom');
    });
    assert.doesNotThrow(() => {
      listeners.at(-1).listener({}, { ok: false });
    });
  } finally {
    console.error = originalError;
  }
  assert.equal(errors.length, 1);
  assert.match(String(errors[0][0]), /^BRIDGE widget-repo:state /);

  let opened = 0;
  const offOverview = api.onNetworkOverview(() => {
    opened++;
  });
  const overview = listeners.at(-1);
  assert.equal(overview.channel, 'network:overview');
  overview.listener({});
  assert.equal(opened, 1);
  offOverview();
  assert.deepEqual(calls.at(-1), ['removeListener', 'network:overview', overview.listener]);

  const traffic = [];
  const offTraffic = api.onNetworkTraffic((sample) => traffic.push(sample));
  listeners.at(-1).listener({}, { up: 12, down: 34, samples: [] });
  assert.deepEqual(traffic, [{ up: 12, down: 34, samples: [] }]);
  assert.equal(typeof offTraffic, 'function');
  offTraffic();
  assert.equal(
    calls.some((item) => item[0] === 'removeListener' && item[1] === 'network:traffic'),
    true
  );

  const commands = [];
  const offCommand = api.onRecordingCommand((command) => commands.push(command));
  assert.equal(typeof offCommand, 'function');
  const commandListener = listeners.at(-1);
  assert.equal(commandListener.channel, 'recording:command');
  commandListener.listener({}, 'toggle');
  assert.deepEqual(commands, ['toggle']);
  offCommand();
  assert.deepEqual(calls.at(-1), ['removeListener', 'recording:command', commandListener.listener]);

  const inputs = [];
  const offInput = api.onRecordingInput((input) => inputs.push(input));
  assert.equal(typeof offInput, 'function');
  const inputListener = listeners.at(-1);
  assert.equal(inputListener.channel, 'recording:input');
  inputListener.listener({}, { kind: 'click', x: 10, y: 20 });
  assert.deepEqual(inputs, [{ kind: 'click', x: 10, y: 20 }]);
  offInput();
  assert.deepEqual(calls.at(-1), ['removeListener', 'recording:input', inputListener.listener]);
});
