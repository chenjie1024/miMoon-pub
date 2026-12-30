// 纯净模式：设置持久化、托盘入口与主进程自动窗口拦截。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSettingsStore } = require('../electron/main/services/settings-store.cjs');
const { createTrayMenuController } = require('../electron/main/services/tray-menu-controller.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function removeTempDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
}

// 顶部函数的源码片段：用于锁定入口里不便直接 require 的窗口编排分支。
function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `缺少函数 ${name}`);
  const end = source.indexOf('\n}', start);
  return source.slice(start, end);
}

test('纯净模式默认关闭，仅接受布尔值并能跨启动持久化', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-pure-mode-'));
  const dbPath = path.join(dir, 'mimoon.db');
  const legacyPath = path.join(dir, 'settings.json');
  try {
    const first = createSettingsStore(dbPath, legacyPath);
    try {
      const initial = first.load();
      assert.equal(initial.pureMode, false);
      assert.equal(first.set({ ...initial, pureMode: 1 }).pureMode, false);
      assert.equal(first.set({ ...initial, pureMode: 'true' }).pureMode, false);
      const saved = first.set({ ...initial, pureMode: true });
      assert.equal(saved.pureMode, true);
      first.save();
    } finally {
      first.close();
    }
    const second = createSettingsStore(dbPath, legacyPath);
    try {
      assert.equal(second.load().pureMode, true);
    } finally {
      second.close();
    }
  } finally {
    removeTempDir(dir);
  }
});

// 托盘控制器依赖的 Electron 对象用最小替身；只验证入口与动作，不拉起真实托盘。
function makeTrayHarness() {
  const calls = [];
  let pure = false;
  const sent = [];
  const windowState = { visible: false };
  const win = {
    webContents: {
      once(event, callback) {
        if (event === 'did-finish-load') callback();
      },
      isLoadingMainFrame: () => false,
      send(channel, payload) {
        sent.push({ channel, payload });
      },
    },
    on() {},
    isDestroyed: () => false,
    isVisible: () => windowState.visible,
    hide() {
      windowState.visible = false;
    },
    setBounds() {},
    show() {
      windowState.visible = true;
    },
    focus() {},
  };
  class FakeTray {
    constructor() {
      FakeTray.current = this;
      this.handlers = {};
    }
    setToolTip() {}
    on(event, handler) {
      this.handlers[event] = handler;
    }
    destroy() {}
  }
  const controller = createTrayMenuController({
    app: {
      isPackaged: true,
      getLoginItemSettings: () => ({ openAtLogin: false }),
      setLoginItemSettings() {},
    },
    screen: {
      getCursorScreenPoint: () => ({ x: 1000, y: 1040 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    },
    Tray: FakeTray,
    nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
    createTrayMenuWindow: () => win,
    preload: 'preload.cjs',
    indexPath: 'index.html',
    iconPath: 'icon.ico',
    rootDir: ROOT,
    windowWidth: 280,
    windowHeight: 400,
    windowMargin: 12,
    getSettings: () => ({ pureMode: pure }),
    isNoteOpen: () => false,
    getNoteClickThrough: () => false,
    getUpdaterState: () => null,
    getNetworkState: () => null,
    actions: {
      workbench: () => calls.push('workbench'),
      'pure-mode': () => {
        pure = !pure;
        calls.push('pure-mode');
      },
    },
  });
  return { controller, calls, sent, windowState, tray: () => FakeTray.current, setPure: (next) => { pure = next; } };
}

test('纯净模式下托盘左键仍打开工作台，右键仍打开菜单并携带开关状态', async () => {
  const harness = makeTrayHarness();
  harness.controller.create();
  harness.setPure(true);

  harness.tray().handlers.click();
  harness.tray().handlers.click();
  assert.deepEqual(harness.calls, ['workbench', 'workbench']);

  harness.tray().handlers['right-click']();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(harness.windowState.visible, true, '右键应打开托盘菜单');
  assert.equal(harness.controller.state().pureMode, true);
  const stateEvent = harness.sent.find((entry) => entry.channel === 'tray-menu:state');
  assert.equal(stateEvent.payload.pureMode, true);

  assert.equal(harness.controller.runAction('pure-mode'), true);
  assert.deepEqual(harness.calls, ['workbench', 'workbench', 'pure-mode']);
  assert.equal(harness.controller.state().pureMode, false);
  assert.equal(harness.windowState.visible, false, '执行动作后应收起菜单');
  harness.controller.dispose();
});

test('主入口在设置更新与托盘动作中统一处理纯净模式进入与退出', () => {
  const index = read('electron/main/index.cjs');
  const settingsIpc = read('electron/main/ipc/settings.cjs');
  assert.match(index, /registerSettingsIpc\(ipcMain, \{[\s\S]*?handlePureModeChange,/);
  assert.match(settingsIpc, /handlePureModeChange\(before, settings, \{ fromPanel \}\)/);
  assert.match(index, /'pure-mode': togglePureMode/);
  const handle = functionSource(index, 'handlePureModeChange');
  assert.match(handle, /if \(wasPure === isPure\) return;/);
  assert.match(handle, /pureModeEpoch \+= 1/);
  assert.match(handle, /hideAllWindowsForPureMode\(keepWindow\)/);
  assert.match(handle, /resumeAfterPureMode\(\)/);
  assert.match(index, /'browser-window-focus'[\s\S]*?lastFocusedAppWindow = win/);
  assert.match(
    handle,
    /\[focused, lastFocusedAppWindow\]\.find\(\(win\) => pureModeKeepableWindow\(win\) && win\.isVisible\(\)\)/
  );
});

test('退出纯净模式只恢复自动窗口，并保留快捷入口与待恢复的更新窗口', () => {
  const index = read('electron/main/index.cjs');
  const resume = functionSource(index, 'resumeAfterPureMode');
  assert.match(resume, /restoreWidgetScreens\(\)/);
  assert.match(resume, /if \(noteState\.visible\) showNoteWindow\(false\)/);
  assert.match(resume, /if \(updateHiddenByPureMode\) \{ updateHiddenByPureMode = false; openUpdateWindow\(true\); \}/);
  assert.match(resume, /pin\.win\.showInactive\(\)/);
  assert.match(resume, /if \(reminders\) reminders\.wake\(\)/);

  const toggle = functionSource(index, 'togglePureMode');
  assert.match(toggle, /store\.save\(\)/);
  assert.match(toggle, /translateBridge\.onSettingsChanged\(settings\)/);
  assert.match(toggle, /broadcast\(\); trayMenu\.update\(\)/);
});

test('纯净模式下自动窗口与后台恢复入口均被拦截，手动入口不受影响', () => {
  const index = read('electron/main/index.cjs');
  assert.match(functionSource(index, 'islandVisible'), /if \(settings\.pureMode === true\) return false;/);
  assert.match(functionSource(index, 'showNotice'), /if \(settings\.pureMode === true\) return false;/);
  assert.match(functionSource(index, 'showBarNotice'), /if \(settings\.pureMode === true\) return;/);
  assert.match(functionSource(index, 'messageWindowBlocked'), /if \(settings\.pureMode === true\) return true;/);
  assert.match(functionSource(index, 'restoreWidgetScreens'), /if \(settings\.pureMode === true\) return;/);
  assert.match(functionSource(index, 'openUpdateWindow'), /if \(settings\.pureMode === true && auto\) \{/);
  assert.match(functionSource(index, 'openSettings'), /const openEpoch = pureModeEpoch;/);

  assert.match(index, /settings\.pureMode !== true &&\s*calendarStore &&\s*calendarStore\.get\(\)\.settings\.desktop\.visible/);
  assert.match(index, /settings\.pureMode !== true &&\s*noteState\.visible/);
  assert.match(index, /if \(settings\.pureMode === true\) return;\s*if \(avoidActive\)/);
  assert.match(functionSource(index, 'syncIsland'), /closeNowPlaying\('pure-mode'\)/);
});
