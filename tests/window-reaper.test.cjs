// 隐藏窗口回收器：隐藏满 idleMs 才销毁；显示 / 关闭 / 退出都会取消计划。

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWindowReaper } = require('../electron/main/services/window-reaper.cjs');

// 可控时钟：只跑到期定时器，不依赖真实时间。
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    setTimeout(fn, ms) {
      const id = ++seq;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      now += ms;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= now)
        .sort((left, right) => left[1].at - right[1].at);
      for (const [id, timer] of due) {
        if (!timers.has(id)) continue;
        timers.delete(id);
        timer.fn();
      }
    },
    pending: () => timers.size,
  };
}

// 最小 BrowserWindow 替身：只需要事件与销毁状态。
function fakeWindow(kind) {
  const handlers = new Map();
  const state = { destroyed: false, visible: false, destroyCalls: 0 };
  return {
    state,
    webContents: {
      getURL: () => 'file:///index.html?window=' + kind,
      once: (event, callback) => {
        assert.equal(event, 'did-finish-load');
        callback();
      },
    },
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(handler);
    },
    emit(name) {
      for (const handler of handlers.get(name) || []) handler();
    },
    isDestroyed: () => state.destroyed,
    isVisible: () => state.visible,
    destroy() {
      state.destroyCalls += 1;
      state.destroyed = true;
      state.visible = false;
    },
  };
}

function makeReaper(options = {}) {
  const timers = fakeTimers();
  const reaped = [];
  const reaper = createWindowReaper({
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    onReap: (kind, win) => reaped.push({ kind, win }),
    ...options,
  });
  return { reaper, timers, reaped };
}

test('隐藏满 idleMs 后销毁窗口并回调', () => {
  const { reaper, timers, reaped } = makeReaper();
  const win = fakeWindow();
  assert.equal(reaper.arm(win, 5000, 'search'), true);
  timers.advance(4999);
  assert.equal(win.state.destroyCalls, 0);
  timers.advance(1);
  assert.equal(win.state.destroyCalls, 1);
  assert.equal(reaped.length, 1);
  assert.equal(reaped[0].kind, 'search');
  assert.equal(reaper.size(), 0);
});

test('启动时预热的通知没有显示过也会回收，常用通知比普通窗口多保留一段时间', () => {
  const { reaper, timers } = makeReaper();
  const notice = fakeWindow('notice');
  const settings = fakeWindow('settings');
  reaper.track(notice);
  reaper.track(settings);
  reaper.track(fakeWindow('island'));
  reaper.track(fakeWindow('ball'));
  assert.equal(reaper.size(), 2);
  timers.advance(119999);
  assert.equal(settings.state.destroyCalls, 0);
  timers.advance(1);
  assert.equal(settings.state.destroyCalls, 1);
  assert.equal(notice.state.destroyCalls, 0);
  timers.advance(179999);
  assert.equal(notice.state.destroyCalls, 0);
  timers.advance(1);
  assert.equal(notice.state.destroyCalls, 1);
  assert.equal(reaper.size(), 0);
});

test('初次加载时已显示的窗口与再次打开的窗口都不回收，关闭后清掉计时器', () => {
  const { reaper, timers } = makeReaper({ idleMs: 5000 });
  const win = fakeWindow('search');
  win.state.visible = true;
  reaper.track(win);
  assert.equal(timers.pending(), 0);
  win.state.visible = false;
  win.emit('hide');
  timers.advance(4500);
  win.state.visible = true;
  win.emit('show');
  assert.equal(timers.pending(), 0);
  timers.advance(1000);
  assert.equal(win.state.destroyCalls, 0);
  win.state.visible = false;
  win.emit('hide');
  win.emit('closed');
  assert.equal(reaper.size(), 0);
});

test('显示窗口会取消计划，不会误销毁', () => {
  const { reaper, timers } = makeReaper();
  const win = fakeWindow();
  reaper.arm(win, 5000, 'settings');
  win.emit('show');
  reaper.disarm(win);
  timers.advance(60000);
  assert.equal(win.state.destroyCalls, 0);
});

test('窗口关闭（forget）后清掉计划', () => {
  const { reaper, timers } = makeReaper();
  const win = fakeWindow();
  reaper.arm(win, 5000, 'update');
  reaper.forget(win);
  assert.equal(reaper.size(), 0);
  timers.advance(60000);
  assert.equal(win.state.destroyCalls, 0);
});

test('计时期间窗口又变可见时不销毁（兜底）', () => {
  const { reaper, timers } = makeReaper();
  const win = fakeWindow();
  reaper.arm(win, 5000, 'forecast');
  win.state.visible = true;
  timers.advance(5000);
  assert.equal(win.state.destroyCalls, 0);
});

test('已经销毁的窗口不会再销毁一次', () => {
  const { reaper, timers } = makeReaper();
  const win = fakeWindow();
  reaper.arm(win, 5000, 'tray-menu');
  win.state.destroyed = true;
  timers.advance(5000);
  assert.equal(win.state.destroyCalls, 0);
});

test('重复隐藏会重新计时', () => {
  const { reaper, timers } = makeReaper();
  const win = fakeWindow();
  reaper.arm(win, 5000, 'quick-add');
  timers.advance(4000);
  reaper.arm(win, 5000, 'quick-add');
  timers.advance(4000);
  assert.equal(win.state.destroyCalls, 0);
  timers.advance(1000);
  assert.equal(win.state.destroyCalls, 1);
});

test('不传 idleMs 时用默认值', () => {
  const { reaper, timers } = makeReaper({ idleMs: 8000 });
  const win = fakeWindow();
  reaper.arm(win, 0, 'notice');
  timers.advance(7999);
  assert.equal(win.state.destroyCalls, 0);
  timers.advance(1);
  assert.equal(win.state.destroyCalls, 1);
});

test('dispose 清空计划，退出过程中不再销毁', () => {
  const { reaper, timers } = makeReaper();
  const win = fakeWindow();
  reaper.arm(win, 5000, 'message');
  reaper.dispose();
  assert.equal(reaper.size(), 0);
  assert.equal(timers.pending(), 0);
  timers.advance(60000);
  assert.equal(win.state.destroyCalls, 0);
});

test('非法参数被忽略', () => {
  const { reaper } = makeReaper();
  assert.equal(reaper.arm(null), false);
  assert.equal(reaper.disarm(null), false);
  assert.equal(reaper.forget(undefined), false);
  assert.equal(reaper.size(), 0);
});
