// 日历简要面板：快速新建日程的默认值、提醒开关、校验、保存与关闭交互。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

function localTime(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

function baseState(overrides = {}) {
  return {
    today: '2026-12-29',
    tags: [{ id: 'tag-work', name: '工作', color: '#f3a23a' }],
    events: [
      {
        id: 'evt-1',
        day: '2026-12-29',
        title: '晨会',
        kind: 'event',
        start: '09:00',
        end: '',
        tags: ['tag-work'],
        done: false,
      },
    ],
    placement: 'below',
    settings: { theme: 'light', ballColor: 'white', eyeColor: '#1b1b22' },
    ...overrides,
  };
}

function createHarness(options = {}) {
  const RealDate = Date;
  const fixedNow = options.now;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0 && fixedNow !== undefined) super(fixedNow);
      else super(...args);
    }
    static now() {
      return fixedNow !== undefined ? new RealDate(fixedNow).getTime() : RealDate.now();
    }
  }
  const doc = {
    hidden: false,
    createElement: () => ({ style: {}, setAttribute() {}, getContext: () => null }),
    createElementNS: () => ({ style: {}, setAttribute() {}, getContext: () => null }),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: { dataset: {}, style: {} },
    body: { dataset: {} },
  };
  const timers = new Map();
  let nextTimer = 1;
  const windowListeners = new Map();
  const calls = { close: 0, open: [], save: [] };
  let stateCallback = null;
  let state = baseState(options.state);
  const api = {
    kind: 'calendar-brief',
    onCalendarBriefState(callback) {
      stateCallback = callback;
    },
    async getCalendarBrief() {
      return state;
    },
    closeCalendarBrief() {
      calls.close += 1;
    },
    openCalendar(day) {
      calls.open.push(day);
    },
    saveCalendarBriefEntry(payload) {
      // 跨 vm 上下文的对象原型不同，记录纯 JSON 载荷便于严格断言。
      calls.save.push(JSON.parse(JSON.stringify(payload)));
      if (options.save) return options.save(payload, calls.save.length);
      return Promise.resolve({ ok: true, entry: { id: 'evt-new', ...payload } });
    },
    ...(options.api || {}),
  };
  let mounted = null;
  let unmounted = null;
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: doc,
    navigator: { userAgent: 'node' },
    mimoon: api,
    Date: fixedNow !== undefined ? FakeDate : RealDate,
    setTimeout(callback, delay) {
      const id = nextTimer++;
      timers.set(id, {
        delay,
        callback() {
          timers.delete(id);
          callback();
        },
      });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    setInterval: () => 0,
    clearInterval() {},
    addEventListener(type, callback) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(callback);
    },
    removeEventListener(type, callback) {
      const list = windowListeners.get(type) || [];
      const index = list.indexOf(callback);
      if (index >= 0) list.splice(index, 1);
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  const vue = vm.runInContext('Vue', sandbox);
  sandbox.Vue = {
    ...vue,
    onMounted(callback) {
      mounted = callback;
    },
    onBeforeUnmount(callback) {
      unmounted = callback;
    },
  };
  run('src/shared/calendar-date.js');
  run('src/shared/holidays.js');
  run('src/shared/icons/heroicons.js');
  sandbox.MiTheme = { resolve: (theme) => (theme === 'dark' ? 'dark' : 'light') };
  sandbox.MiBallColors = {
    get: (color, theme) => ({
      top: theme === 'dark' ? '#4b5275' : '#ffffff',
      mid: theme === 'dark' ? '#2b3150' : '#efedf8',
      bottom: theme === 'dark' ? '#151a2c' : '#cfc9e4',
      rim: 'rgba(255,255,255,.32)',
      base: theme === 'dark' ? '#2b3150' : '#efedf8',
    }),
  };
  sandbox.MiColor = { ensureContrast: (foreground) => foreground };
  if (options.beforeLoad) options.beforeLoad(sandbox);
  run('src/features/calendar/CalendarBriefView.js');

  const flush = async () => {
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    await Promise.resolve();
  };
  async function mount() {
    const view = sandbox.MiCalendarBriefView.setup();
    await mounted();
    await flush();
    return view;
  }
  function emitState(next) {
    state = next;
    if (stateCallback) stateCallback(next);
  }
  function stubRefs(view) {
    const focused = [];
    const element = (name) => ({ focus() { focused.push(name); } });
    view.titleInput.value = element('title');
    view.timeInput.value = element('time');
    view.leadInput.value = element('lead');
    view.addButton.value = element('add');
    return focused;
  }
  function dispatch(type, event) {
    for (const callback of [...(windowListeners.get(type) || [])]) callback(event);
  }
  function pressEscape() {
    let prevented = 0;
    dispatch('keydown', {
      key: 'Escape',
      preventDefault() {
        prevented += 1;
      },
    });
    return prevented;
  }
  return {
    sandbox,
    run,
    api,
    calls,
    timers,
    flush,
    mount,
    stubRefs,
    emitState,
    dispatch,
    pressEscape,
    windowListeners,
    getMounted: () => mounted,
    getUnmounted: () => unmounted,
  };
}

test('日历简要面板模板可编译，底部有新建入口且时间输入不弹原生时间选择器', () => {
  const harness = createHarness();
  const view = harness.sandbox.MiCalendarBriefView;
  assert.equal(typeof view, 'object');
  assert.equal(typeof view.setup, 'function');
  const compile = vm.runInContext('Vue.compile', harness.sandbox);
  assert.equal(typeof compile(view.template), 'function');
  assert.match(view.template, /class="cb-add"[^>]*@click="openCompose"/);
  assert.match(view.template, /@submit\.prevent="save"/);
  assert.match(view.template, /role="switch"/);
  assert.match(view.template, /aria-label="提前提醒分钟数，默认 5 分钟"/);
  assert.match(view.template, /v-model="form\.remindBefore"/);
  assert.match(view.template, /aria-checked="form\.remind \? 'true' : 'false'"/);
  assert.match(view.template, /class="cb-date-step"/);

  const css = fs.readFileSync(path.join(ROOT, 'src/features/calendar/calendar-brief.css'), 'utf8');
  // 日历简要面板失焦会自动关闭，因此不提供原生时间弹层，只保留键盘输入。
  assert.match(
    css,
    /\.cb-time::-webkit-calendar-picker-indicator\s*\{\s*display:\s*none;\s*\}/
  );
  assert.match(css, /\.cb-foot\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*0\.88fr\)\s+minmax\(0,\s*1\.12fr\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.cb-compose\s*\{\s*animation:\s*none;\s*\}/);
  // 表单控件跟随卡片文字色取底色，按钮样式要压过 `.cb-card button` 的重置规则。
  assert.match(css, /\.cb-input\s*\{[^}]*background:\s*color-mix\(in srgb, currentColor 5%, transparent\);/);
  assert.match(css, /\.cb-card \.cb-btn-primary\s*\{[^}]*color:\s*#fff;/);
  assert.match(css, /\.cb-card \.cb-btn-ghost\s*\{[^}]*background:/);
});

test('表单与按钮在渲染后才挂上 ref，焦点仍能落到对应控件', async () => {
  const harness = createHarness({ now: localTime(2026, 12, 29, 9, 10) });
  const view = await harness.mount();
  const focused = [];

  // 打开表单时输入框尚未渲染，模拟 Vue 在本次 DOM 更新中才填充 ref。
  view.titleInput.value = null;
  view.openCompose();
  view.titleInput.value = { focus() { focused.push('title'); } };
  await harness.flush();
  assert.deepEqual(focused, ['title']);

  // 关闭表单后新建按钮重新出现，焦点应回到它。
  view.addButton.value = null;
  view.closeCompose();
  view.addButton.value = { focus() { focused.push('add'); } };
  await harness.flush();
  assert.deepEqual(focused, ['title', 'add']);
});

test('卡片原生控件配色随材质明暗变化，跟随小球时才使用主题明暗', async () => {
  const materialSettings = (theme, islandMaterial) => ({
    theme,
    islandMaterial,
    ballColor: 'pearl',
    eyeColor: '#1b1b22',
  });
  const harness = createHarness({
    now: localTime(2026, 12, 29, 9, 10),
    state: baseState({ settings: materialSettings('dark', 'milk') }),
  });
  const view = await harness.mount();
  assert.equal(view.cardStyle.value.colorScheme, 'light');

  harness.emitState(baseState({ settings: materialSettings('light', 'ink') }));
  assert.equal(view.cardStyle.value.colorScheme, 'dark');
  harness.emitState(baseState({ settings: materialSettings('dark', 'glass') }));
  assert.equal(view.cardStyle.value.colorScheme, 'light');
  harness.emitState(baseState({ settings: materialSettings('dark', 'ball') }));
  assert.equal(view.cardStyle.value.colorScheme, 'dark');
  harness.emitState(baseState({ settings: materialSettings('light', 'ball') }));
  assert.equal(view.cardStyle.value.colorScheme, 'light');
  harness.emitState(baseState({ settings: { theme: 'dark', ballColor: 'pearl', eyeColor: '#1b1b22' } }));
  assert.equal(view.cardStyle.value.colorScheme, 'dark');
});

test('打开新建表单默认排到下一个半小时，提醒默认提前 5 分钟且日期从今天起可调', async () => {
  const harness = createHarness({ now: localTime(2026, 12, 29, 21, 47) });
  const view = await harness.mount();
  const focused = harness.stubRefs(view);

  assert.equal(view.loading.value, false);
  assert.equal(view.today.value, '2026-12-29');
  assert.equal(view.week.value.length, 7);
  assert.equal(view.sections.value.length, 1);
  assert.equal(view.sections.value[0].items[0].title, '晨会');
  assert.equal(view.composeOpen.value, false);
  assert.equal(view.cardStyle.value.colorScheme, 'light');
  assert.ok(view.plusIcon.includes('<svg'));

  view.openCompose();
  assert.equal(view.composeOpen.value, true);
  assert.equal(view.form.title, '');
  assert.equal(view.form.day, '2026-12-29');
  assert.equal(view.form.start, '22:00');
  assert.equal(view.form.remind, true);
  assert.equal(view.form.remindBefore, '5');
  assert.equal(view.formError.value, '');
  assert.equal(view.canStepPrev.value, false);
  assert.equal(view.dayTitle.value, '今天');
  assert.equal(view.dayDateText.value, '12/29');
  await harness.flush();
  assert.deepEqual(focused, ['title']);

  view.stepDay(1);
  assert.equal(view.form.day, '2026-12-30');
  assert.equal(view.dayTitle.value, '明天');
  assert.equal(view.dayDateText.value, '12/30');
  assert.equal(view.canStepPrev.value, true);
  view.stepDay(1);
  assert.equal(view.form.day, '2026-12-31');
  assert.equal(view.dayTitle.value, '后天');
  assert.equal(view.dayDateText.value, '12/31');
  view.stepDay(-1);
  assert.equal(view.form.day, '2026-12-30');
  view.stepDay(-1);
  assert.equal(view.form.day, '2026-12-29');
  // 即使绕过禁用按钮继续往前，也不会把日期调到今天之前。
  view.stepDay(-1);
  assert.equal(view.form.day, '2026-12-29');
  assert.equal(view.canStepPrev.value, false);

  view.toggleRemind();
  assert.equal(view.form.remind, false);
  view.form.remindBefore = '';
  view.toggleRemind();
  assert.equal(view.form.remind, true);
  assert.equal(view.form.remindBefore, '5');
});

test('深夜打开新建表单默认落到次日 00:00，并默认开启提醒', async () => {
  const harness = createHarness({ now: localTime(2026, 12, 29, 23, 50) });
  const view = await harness.mount();
  view.openCompose();
  assert.equal(view.form.day, '2026-12-30');
  assert.equal(view.form.start, '00:00');
  assert.equal(view.dayTitle.value, '明天');
  assert.equal(view.form.remind, true);
  assert.equal(view.form.remindBefore, '5');
  assert.equal(view.canStepPrev.value, true);
  view.stepDay(-1);
  assert.equal(view.form.day, '2026-12-29');
  assert.equal(view.canStepPrev.value, false);
});

test('快速新建默认提前 5 分钟，可改分钟或关闭提醒，成功后关闭表单并提示', async () => {
  const harness = createHarness({ now: localTime(2026, 12, 29, 21, 47) });
  const view = await harness.mount();
  const focused = harness.stubRefs(view);

  view.openCompose();
  view.form.title = '  写周报  ';
  await view.save();
  assert.deepEqual(harness.calls.save, [
    { day: '2026-12-29', title: '写周报', start: '22:00', remindBeforeMinutes: 5 },
  ]);
  assert.equal(view.composeOpen.value, false);
  assert.equal(view.saving.value, false);
  assert.equal(view.formError.value, '');
  assert.equal(view.savedNotice.value, '已添加到日程');
  assert.equal(harness.timers.size, 1);
  assert.equal([...harness.timers.values()][0].delay, 2000);
  await harness.flush();
  assert.equal(focused.at(-1), 'add');

  // 提示 2 秒后自动消失；再次打开表单会重置默认值。
  [...harness.timers.values()][0].callback();
  assert.equal(view.savedNotice.value, '');
  assert.equal(harness.timers.size, 0);

  view.openCompose();
  assert.equal(view.form.remind, true);
  assert.equal(view.form.remindBefore, '5');
  view.form.title = '买咖啡';
  view.toggleRemind();
  await view.save();
  assert.deepEqual(harness.calls.save.at(-1), {
    day: '2026-12-29',
    title: '买咖啡',
    start: '22:00',
    remindBeforeMinutes: null,
  });

  view.openCompose();
  view.form.title = '项目评审';
  view.form.remindBefore = '30';
  await view.save();
  assert.equal(harness.calls.save.at(-1).remindBeforeMinutes, 30);

  view.openCompose();
  view.form.title = '准点响铃';
  view.form.remindBefore = '0';
  await view.save();
  assert.equal(harness.calls.save.at(-1).remindBeforeMinutes, 0);
  assert.equal(harness.calls.save.length, 4);
});

test('新建表单校验内容、日期、时间与提醒分钟数，错误不提交并聚焦对应输入', async () => {
  const harness = createHarness({ now: localTime(2026, 12, 29, 21, 47) });
  const view = await harness.mount();
  const focused = harness.stubRefs(view);

  view.openCompose();
  await view.save();
  assert.equal(view.formError.value, '请填写日程内容');
  assert.deepEqual(harness.calls.save, []);
  await harness.flush();
  assert.equal(focused.at(-1), 'title');

  view.form.title = '周会';
  view.form.day = '2026-02-30';
  await view.save();
  assert.equal(view.formError.value, '请选择有效的日期');
  view.form.day = '2026-12-28';
  await view.save();
  assert.equal(view.formError.value, '请选择今天或之后的日期');
  view.form.day = '2026-12-29';

  for (const start of ['', '9:30', '24:00', '12:60']) {
    view.form.start = start;
    await view.save();
    assert.equal(view.formError.value, '请选择开始时间');
  }
  assert.deepEqual(harness.calls.save, []);
  await harness.flush();
  assert.equal(focused.at(-1), 'time');
  view.form.start = '10:30';

  for (const minutes of ['', '-1', '1441', '1.5', 'abc']) {
    view.form.remindBefore = minutes;
    await view.save();
    assert.equal(view.formError.value, '提醒时间需为 0–1440 的整数分钟');
  }
  assert.deepEqual(harness.calls.save, []);
  await harness.flush();
  assert.equal(focused.at(-1), 'lead');

  // 输入变化时清掉旧错误；修正后能正常提交。
  view.clearFormError();
  assert.equal(view.formError.value, '');
  view.form.remindBefore = '15';
  view.form.title = '  复盘  ';
  await view.save();
  assert.deepEqual(harness.calls.save, [
    { day: '2026-12-29', title: '复盘', start: '10:30', remindBeforeMinutes: 15 },
  ]);
  assert.equal(view.composeOpen.value, false);

  // 旧版本没有快速新建 API 时停留在表单并给出说明。
  view.openCompose();
  view.form.title = '兼容旧版';
  const original = harness.api.saveCalendarBriefEntry;
  delete harness.api.saveCalendarBriefEntry;
  await view.save();
  assert.equal(view.composeOpen.value, true);
  assert.equal(view.formError.value, '当前版本暂不支持快速新建日程');
  harness.api.saveCalendarBriefEntry = original;
});

test('保存失败保留表单并显示对应错误，提交中忽略重复提交、取消、Esc 与失焦', async () => {
  let resolveSave = null;
  let saveHandler = null;
  const harness = createHarness({
    now: localTime(2026, 12, 29, 21, 47),
    save: (payload, count) => saveHandler(payload, count),
  });
  const view = await harness.mount();
  harness.stubRefs(view);

  for (const [result, message] of [
    [{ ok: false, error: 'invalid' }, '请检查日程内容、时间或提醒设置'],
    [{ ok: false, error: 'store' }, '保存失败，请稍后重试'],
    [{ ok: false, error: 'unknown' }, '保存失败，请重试'],
  ]) {
    saveHandler = () => Promise.resolve(result);
    view.openCompose();
    view.form.title = '会失败';
    await view.save();
    assert.equal(view.composeOpen.value, true);
    assert.equal(view.formError.value, message);
    assert.equal(view.saving.value, false);
  }

  saveHandler = () => Promise.reject(new Error('boom'));
  view.form.title = '抛错';
  await view.save();
  assert.equal(view.composeOpen.value, true);
  assert.equal(view.formError.value, '保存失败，请重试');
  assert.equal(view.saving.value, false);

  saveHandler = () =>
    new Promise((resolve) => {
      resolveSave = resolve;
    });
  view.form.title = '保存中';
  const pending = view.save();
  assert.equal(view.saving.value, true);
  assert.equal(harness.calls.save.length, 5);
  // 提交中再次保存、取消、Esc、失焦都不能打断或关闭当前表单。
  await view.save();
  assert.equal(harness.calls.save.length, 5);
  view.closeCompose();
  assert.equal(view.composeOpen.value, true);
  assert.equal(harness.pressEscape(), 0);
  assert.equal(view.composeOpen.value, true);
  harness.dispatch('blur', {});
  assert.equal(view.composeOpen.value, true);
  assert.equal(harness.calls.close, 0);

  resolveSave({ ok: true, entry: { id: 'evt-slow' } });
  await pending;
  assert.equal(view.saving.value, false);
  assert.equal(view.composeOpen.value, false);
  assert.equal(view.savedNotice.value, '已添加到日程');
});

test('Esc 先退出新建表单再关闭面板，失焦与卸载会清理状态和监听', async () => {
  const harness = createHarness({ now: localTime(2026, 12, 29, 21, 47) });
  const view = await harness.mount();
  assert.equal((harness.windowListeners.get('keydown') || []).length, 1);
  assert.equal((harness.windowListeners.get('blur') || []).length, 1);

  harness.pressEscape();
  assert.equal(harness.calls.close, 1);

  view.openCompose();
  view.form.title = '暂存内容';
  assert.equal(harness.pressEscape(), 1);
  assert.equal(view.composeOpen.value, false);
  assert.equal(harness.calls.close, 1);
  assert.equal(view.formError.value, '');

  view.openCompose();
  view.form.title = '被失焦清掉';
  harness.dispatch('blur', {});
  assert.equal(view.composeOpen.value, false);
  assert.equal(harness.calls.close, 1);

  // 主进程推送主题与日程更新后，卡片立即跟随深色与列表。
  harness.emitState(
    baseState({
      today: '2026-12-30',
      settings: { theme: 'dark', ballColor: 'white', eyeColor: '#1b1b22' },
      events: [],
    })
  );
  assert.equal(view.today.value, '2026-12-30');
  assert.equal(view.sections.value.length, 0);
  assert.equal(view.cardStyle.value.colorScheme, 'dark');

  // 点击日程打开完整日历并关闭简要面板；关闭按钮只关面板。
  view.openDay('2026-12-30');
  assert.deepEqual(harness.calls.open, ['2026-12-30']);
  assert.equal(harness.calls.close, 2);

  view.openCompose();
  view.form.title = '成功保存';
  await view.save();
  assert.equal(view.savedNotice.value, '已添加到日程');
  assert.equal(harness.timers.size, 1);
  view.close();
  assert.equal(harness.calls.close, 3);
  assert.equal(view.savedNotice.value, '');
  assert.equal(harness.timers.size, 0);

  view.openCompose();
  view.form.title = '待卸载';
  await view.save();
  assert.equal(harness.timers.size, 1);
  harness.getUnmounted()();
  assert.equal(harness.timers.size, 0);
  assert.equal((harness.windowListeners.get('keydown') || []).length, 0);
  assert.equal((harness.windowListeners.get('blur') || []).length, 0);
});
