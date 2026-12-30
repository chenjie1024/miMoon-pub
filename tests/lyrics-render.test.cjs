// 歌词渲染模板冒烟：岛上 chip/接管与正在播放卡片都要能被 Vue 编译器吃下。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const NAMED = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: '\u00a0' };

function decodeEntities(html) {
  return String(html).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    const named = NAMED[body.toLowerCase()];
    return named === undefined ? all : named;
  });
}

function createStubElement() {
  let html = '';
  let attr = '';
  return {
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    style: {},
    setAttribute() {},
    getAttribute() {
      return null;
    },
    appendChild() {},
    insertBefore() {},
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => null,
    getAnimations: () => [],
    set innerHTML(value) {
      html = String(value);
      const match = /^<div foo="([\s\S]*)">$/.exec(html);
      attr = match ? decodeEntities(match[1]) : '';
    },
    get innerHTML() {
      return html;
    },
    get textContent() {
      return decodeEntities(html);
    },
    get children() {
      return [{ getAttribute: () => attr }];
    },
  };
}

function createSandbox() {
  const doc = {
    createElement: createStubElement,
    createElementNS: createStubElement,
    createTextNode: () => ({}),
    createComment: () => ({}),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    documentElement: { dataset: {}, style: {} },
    body: { dataset: {} },
  };
  const sandbox = {
    console,
    document: doc,
    navigator: { userAgent: 'node' },
    screenX: 100,
    screenY: 100,
    screen: { availWidth: 1920, availHeight: 1040 },
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    setTimeout: (...args) => setTimeout(...args),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (...args) => setInterval(...args),
    clearInterval: (id) => clearInterval(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  run('src/shared/lyrics.js');
  return { sandbox, run };
}

test('岛上歌词、岛控制条与正在播放卡片模板可以编译', () => {
  const { sandbox, run } = createSandbox();
  run('src/features/island/IslandPill.js');
  run('src/features/island/IslandView.js');
  run('src/features/lyrics/NowPlayingView.js');
  assert.equal(typeof sandbox.window.MiIslandPill, 'object');
  assert.equal(typeof sandbox.window.MiIslandView, 'object');
  assert.equal(typeof sandbox.window.MiNowPlayingView, 'object');
  const compile = sandbox.Vue.compile;
  assert.equal(typeof compile(sandbox.window.MiIslandPill.template), 'function');
  assert.equal(typeof compile(sandbox.window.MiIslandView.template), 'function');
  assert.equal(typeof compile(sandbox.window.MiNowPlayingView.template), 'function');
});

test('播放时启用歌词和漏掉切歌广播后可恢复，旧快照不会覆盖新的歌词', async () => {
  const { sandbox, run } = createSandbox();
  let mount;
  const listeners = {};
  sandbox.Vue = {
    ...sandbox.Vue,
    onMounted(callback) { mount = callback; },
    onBeforeUnmount() {},
  };
  sandbox.MiTheme = { apply() {}, resolve: () => 'light', onSystemChange() {} };
  const snapshot = (key) => ({
    state: { track: { key }, transport: { playing: true }, lyrics: { status: 'synced' } },
  });
  let current = snapshot('first');
  sandbox.mimoon = {
    getIsland: async () => ({ settings: { lyricsEnabled: false }, state: { visible: true } }),
    getLyrics: async () => current,
  };
  for (const name of [
    'onSettings', 'onIslandState', 'onWeatherState', 'onIslandWidgets', 'onIslandSpeech',
    'onFocusState', 'onSystemState', 'onIslandSchedule', 'onLyricsState', 'onLyricsPosition',
  ]) {
    sandbox.mimoon[name] = (callback) => { listeners[name] = callback; };
  }
  run('src/features/island/IslandPill.js');
  run('src/features/island/IslandView.js');
  const view = sandbox.MiIslandView.setup();
  const flushed = () => new Promise((resolve) => setImmediate(resolve));
  await mount();
  listeners.onSettings({ lyricsEnabled: true });
  await flushed();
  assert.equal(view.lyrics.value.track.key, 'first');

  current = snapshot('second');
  listeners.onLyricsPosition({ key: 'second', playing: true, positionMs: 1200 });
  await flushed();
  assert.equal(view.lyrics.value.track.key, 'second');

  let resolveSnapshot;
  current = new Promise((resolve) => { resolveSnapshot = resolve; });
  listeners.onSettings({ lyricsMode: 'takeover' });
  await sandbox.Vue.nextTick();
  listeners.onLyricsState(snapshot('third'));
  resolveSnapshot(snapshot('second'));
  await flushed();
  assert.equal(view.lyrics.value.track.key, 'third');

  listeners.onIslandState({ visible: true, clientLyricsVisible: true });
  assert.equal(view.clientLyricsVisible.value, true);
  assert.equal(view.controlsEligible.value, false);
  listeners.onLyricsPosition({ key: 'third', playing: true, positionMs: 3600 });
  listeners.onIslandState({ visible: true, clientLyricsVisible: false });
  assert.equal(view.controlsEligible.value, true);
  assert.equal(view.lyrics.value.transport.positionMs, 3600);

  listeners.onSettings({ lyricsEnabled: false });
  await flushed();
  assert.equal(view.lyrics.value, null);
});

test('悬浮不移动时小工具继续刷新，隐藏金额和歌词接管时不泄露内容', () => {
  const { sandbox, run } = createSandbox();
  sandbox.Vue = { ...sandbox.Vue, onMounted() {}, onBeforeUnmount() {} };
  sandbox.setTimeout = () => 0;
  sandbox.MiSalaryTimer = { computeMetrics: () => ({ todayEarned: 85.21 }) };
  run('src/shared/system-monitor.js');
  run('src/features/island/IslandPill.js');
  const props = sandbox.Vue.reactive({
    settings: { islandCompact: true, islandHideSalary: true },
    widgets: [{ id: 'money', type: 'salary-timer' }, { id: 'sys', type: 'system-monitor' }],
    system: { memory: { percent: 42 } },
    lyrics: { track: { title: '演示' } },
  });
  const pill = sandbox.MiIslandPill.setup(props, { emit() {} });
  const salary = sandbox.Vue.computed(() => pill.hintFor(null, 'money'));
  const memory = sandbox.Vue.computed(() => pill.hintFor(null, 'sys'));
  assert.equal(salary.value.value, '••••');
  props.settings.islandHideSalary = false;
  assert.equal(salary.value.value, '85.21');
  assert.equal(memory.value.value, '42%');
  props.system.memory.percent = 73;
  assert.equal(memory.value.value, '73%');
  props.settings.lyricsEnabled = true;
  props.settings.lyricsMode = 'takeover';
  assert.equal(memory.value, null);
});

test('紧凑系统刻度环从正上方顺时针点亮，跟随主指标和采样更新', () => {
  const { sandbox, run } = createSandbox();
  sandbox.Vue = { ...sandbox.Vue, onMounted() {}, onBeforeUnmount() {} };
  run('src/shared/system-monitor.js');
  run('src/features/island/IslandPill.js');
  const props = sandbox.Vue.reactive({
    settings: { islandCompact: true },
    widgets: [{ id: 'sys', type: 'system-monitor', config: { primary: 'memory' } }],
    system: { memory: { percent: 25 }, cpu: { percent: 0 }, disk: null },
  });
  const pill = sandbox.MiIslandPill.setup(props, { emit() {} });
  const item = () => pill.widgetItems.value[0];
  const lit = () => item().ticks.filter((tick) => tick.active).length;
  assert.equal(item().ticks.length, 24);
  assert.equal(lit(), 6);
  assert.equal(item().ticks[0].angle, 0);
  assert.equal(item().ticks[6].angle, 90);
  assert.equal(item().ticks[6].active, false);
  props.widgets[0].config.primary = 'cpu';
  assert.equal(lit(), 0);
  props.system.cpu.percent = 73;
  assert.equal(lit(), 18);
  assert.equal(pill.hintFor(null, 'sys').value, '73%');
  assert.equal(item().level, 'warn');
  props.system.cpu.percent = 100;
  assert.equal(lit(), 24);
  assert.equal(item().level, 'danger');
  props.widgets[0].config.primary = 'disk';
  assert.equal(lit(), 0);
  assert.equal(item().level, 'idle');
  props.widgets[0].config.primary = 'gpu';
  props.system.gpu = { percent: 50 };
  assert.equal(lit(), 12);
  props.settings.islandCompact = false;
  assert.equal(item().ticks, null);
  props.widgets[0].config.primary = 'network';
  props.system.network = { up: 0, down: 1048576 };
  assert.equal(item().speed.down, '1.0 MB/s');
  props.settings.islandCompact = true;
  props.system.network.up = 512;
  assert.equal(item().speed.up, '512 B/s');
  assert.equal(pill.hintFor(null, 'sys').value, '↑ 512 B/s · ↓ 1.0 MB/s');
});

test('岛播放键等待请求完成，快速连点只发一次，失败有反馈且可重试', async () => {
  const { sandbox, run } = createSandbox();
  sandbox.Vue = { ...sandbox.Vue, onMounted() {}, onBeforeUnmount() {} };
  const calls = [];
  let finish;
  let unlock;
  sandbox.setTimeout = (fn) => { unlock = fn; };
  sandbox.mimoon = {
    getLyrics: async () => null,
    controlLyricsPlayback(action) {
      calls.push(action);
      return new Promise((resolve) => { finish = resolve; });
    },
  };
  run('src/features/island/IslandView.js');
  const view = sandbox.MiIslandView.setup();
  view.ready.value = true;
  view.visible.value = true;
  Object.assign(view.settings, { lyricsEnabled: true, lyricsMode: 'takeover' });
  view.lyrics.value = { track: { key: 'one' }, transport: { playing: true } };
  const first = view.controlMedia('previous');
  await view.controlMedia('next');
  assert.deepEqual(calls, ['previous']);
  assert.equal(unlock, undefined);
  finish({ ok: false });
  await first;
  assert.equal(view.mediaError.value, true);
  unlock();
  assert.equal(view.mediaError.value, false);
  for (const action of ['toggle', 'next']) {
    const pending = view.controlMedia(action);
    finish({ ok: true });
    await pending;
    unlock();
  }
  assert.deepEqual(calls, ['previous', 'toggle', 'next']);
  assert.equal(view.lyricsPlaying.value, true, '图标等待播放器回报');
  view.clientLyricsVisible.value = true;
  await view.controlMedia('next');
  assert.equal(calls.length, 3);
});
