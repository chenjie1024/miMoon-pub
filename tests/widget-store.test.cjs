// 小工具看板存储测试。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DatabaseSync } = require('node:sqlite');
const { createWidgetStore } = require('../electron/main/services/widget-store.cjs');
const { BUILTIN_WIDGETS } = require('../electron/main/services/widget-plugins/builtin.cjs');

// 测试用插件定义：模拟注册表注入给存储层的结构。
function pluginDefinition(extra = {}) {
  return {
    type: 'hello-widget',
    source: 'plugin',
    name: '示例小组件',
    multiInstance: true,
    surfaces: { board: true, island: true, compact: true, screen: true },
    sanitizeConfig(value) {
      const source = value && typeof value === 'object' ? value : {};
      return { title: String(source.title || '你好').trim().slice(0, 20) };
    },
    ...extra,
  };
}

function tempDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-widgets-'));
  return path.join(dir, 'mimoon.db');
}

test('添加、读取、更新和移除口粮计时器', () => {
  const file = tempDatabase();
  const store = createWidgetStore(file);
  store.load();
  assert.deepEqual(store.get().widgets, []);

  const added = store.add('salary-timer', {
    workStart: '08:30',
    workEnd: '17:30',
    salary: 12000,
    restMode: 'custom',
    restWeekdays: [0, 3, 6],
    restDates: ['2026-11-24'],
  });
  assert.equal(added.ok, true);
  assert.equal(added.widget.type, 'salary-timer');
  assert.equal(added.widget.config.workStart, '08:30');
  assert.equal(added.widget.config.restMode, 'custom');
  assert.deepEqual(added.widget.config.restWeekdays, [0, 3, 6]);
  assert.deepEqual(added.widget.config.restDates, ['2026-11-24']);
  assert.equal(added.widget.onIsland, false);

  const onIsland = store.setIsland(added.widget.id, true);
  assert.equal(onIsland.ok, true);
  assert.equal(onIsland.widget.onIsland, true);
  store.save();

  const duplicate = store.add('salary-timer', {});
  assert.deepEqual(duplicate, { ok: false, error: 'exists' });

  const updated = store.update(added.widget.id, { ...added.widget.config, salary: 15000 });
  assert.equal(updated.ok, true);
  assert.equal(updated.widget.config.salary, 15000);
  store.save();

  const missing = store.update('widget-missing', {});
  assert.deepEqual(missing, { ok: false, error: 'missing' });

  const removed = store.remove(added.widget.id);
  assert.deepEqual(removed, { ok: true });
  store.save();
  assert.deepEqual(store.get().widgets, []);

  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('重启后自动读取已配置的小组件', () => {
  const file = tempDatabase();
  const first = createWidgetStore(file);
  first.load();
  const added = first.add('salary-timer', {
    workStart: '09:00',
    workEnd: '18:00',
    salary: 21000,
    restMode: 'custom',
    restWeekdays: [0],
    restDates: ['2026-11-24'],
    offDates: ['2026-11-23'],
  });
  assert.equal(added.ok, true);
  assert.equal(first.setIsland(added.widget.id, true).ok, true);
  first.save();
  first.close();

  const second = createWidgetStore(file);
  second.load();
  const widgets = second.get().widgets;
  assert.equal(widgets.length, 1);
  assert.equal(widgets[0].type, 'salary-timer');
  assert.equal(widgets[0].config.salary, 21000);
  assert.equal(widgets[0].config.restMode, 'custom');
  assert.deepEqual(widgets[0].config.restWeekdays, [0]);
  assert.deepEqual(widgets[0].config.restDates, ['2026-11-24']);
  assert.deepEqual(widgets[0].config.offDates, ['2026-11-23']);
  assert.equal(widgets[0].onIsland, true);
  second.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('未知组件类型和损坏配置被忽略', () => {
  const file = tempDatabase();
  const store = createWidgetStore(file);
  store.load();
  assert.deepEqual(store.add('unknown-widget', {}), { ok: false, error: 'type' });
  assert.deepEqual(store.add('salary-timer', null).ok, true);
  assert.equal(store.get().widgets.length, 1);
  store.save();
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('牛马倒计时与口粮计时器可同时存在并清洗配置', () => {
  const file = tempDatabase();
  const store = createWidgetStore(file);
  store.load();
  const salary = store.add('salary-timer', { salary: 10000 });
  const countdown = store.add('overtime-countdown', {
    workStart: '09:00',
    workEnd: '18:00',
    careText: ' 辛苦啦 ',
    islandLeadMinutes: 5,
  });
  assert.equal(salary.ok, true);
  assert.equal(countdown.ok, true);
  assert.equal(store.get().widgets.length, 2);
  assert.equal(countdown.widget.config.careText, '辛苦啦');
  assert.equal(countdown.widget.config.islandLeadMinutes, 5);
  assert.equal(countdown.widget.onIsland, false);
  store.save();
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('旧版 widgets 表自动补 on_island 列并保留组件', () => {
  const file = tempDatabase();
  const now = Date.now();
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE widgets (
      widget_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      config_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  db.prepare(`
    INSERT INTO widgets (widget_id, type, config_json, sort_order, created_at, updated_at)
    VALUES ('widget-old', 'salary-timer', '{}', 0, ?, ?)
  `).run(now, now);
  db.close();

  const store = createWidgetStore(file);
  store.load();
  const widget = store.get().widgets[0];
  assert.equal(widget.id, 'widget-old');
  assert.equal(widget.onIsland, false);
  assert.equal(store.setIsland('widget-old', true).ok, true);
  store.save();
  store.close();

  const reopened = createWidgetStore(file);
  reopened.load();
  assert.equal(reopened.get().widgets[0].onIsland, true);
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('系统监控作为组件：主指标被清洗，默认内存', () => {
  const file = tempDatabase();
  const store = createWidgetStore(file);
  store.load();

  const added = store.add('system-monitor', { primary: 'cpu' });
  assert.equal(added.ok, true);
  assert.equal(added.widget.type, 'system-monitor');
  assert.deepEqual(added.widget.config, { primary: 'cpu' });
  assert.equal(added.widget.onIsland, false);

  assert.deepEqual(store.add('system-monitor', { primary: 'memory' }), {
    ok: false,
    error: 'exists',
  });

  const fallback = store.update(added.widget.id, { primary: 'bogus' });
  assert.equal(fallback.ok, true);
  assert.deepEqual(fallback.widget.config, { primary: 'memory' });

  store.setIsland(added.widget.id, true);
  store.save();
  store.close();

  const reopened = createWidgetStore(file);
  reopened.load();
  const widget = reopened.get().widgets[0];
  assert.equal(widget.type, 'system-monitor');
  assert.deepEqual(widget.config, { primary: 'memory' });
  assert.equal(widget.onIsland, true);
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('专注钟作为第三种组件：配置被清洗且同类只能一个', () => {
  const file = tempDatabase();
  const store = createWidgetStore(file);
  store.load();

  const added = store.add('focus', { minutes: 999, autoIsland: false });
  assert.equal(added.ok, true);
  assert.equal(added.widget.type, 'focus');
  assert.equal(added.widget.config.minutes, 120);
  assert.equal(added.widget.config.autoIsland, false);

  assert.deepEqual(store.add('focus', { minutes: 25 }), { ok: false, error: 'exists' });

  const fallback = store.update(added.widget.id, { minutes: 'abc' });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.widget.config.minutes, 25);
  assert.equal(fallback.widget.config.autoIsland, true);

  store.setIsland(added.widget.id, true);
  store.save();
  store.close();

  const reopened = createWidgetStore(file);
  reopened.load();
  const widget = reopened.get().widgets[0];
  assert.equal(widget.type, 'focus');
  assert.equal(widget.config.minutes, 25);
  assert.equal(widget.onIsland, true);
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('插件定义可多实例，内置仍单实例', () => {
  const file = tempDatabase();
  const definitions = [...BUILTIN_WIDGETS, pluginDefinition()];
  const store = createWidgetStore(file, { definitions });
  store.load();
  const first = store.add('hello-widget', { title: '第一个' });
  const second = store.add('hello-widget', { title: '第二个' });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.notEqual(first.widget.id, second.widget.id);
  assert.equal(first.widget.onScreen, false);
  assert.deepEqual(first.widget.screen, { x: null, y: null });
  assert.deepEqual(store.add('salary-timer', {}).ok, true);
  assert.deepEqual(store.add('salary-timer', {}), { ok: false, error: 'exists' });
  store.save();
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('插件配置在上屏状态与窗口位置后持久化', () => {
  const file = tempDatabase();
  const definitions = [...BUILTIN_WIDGETS, pluginDefinition()];
  const store = createWidgetStore(file, { definitions });
  store.load();
  const added = store.add('hello-widget', {});
  const screen = store.setScreen(added.widget.id, { visible: true, x: 1200, y: 80 });
  assert.equal(screen.ok, true);
  assert.equal(screen.widget.onScreen, true);
  assert.deepEqual(screen.widget.screen, { x: 1200, y: 80 });
  store.save();
  store.close();

  const reopened = createWidgetStore(file, { definitions });
  reopened.load();
  const widget = reopened.get().widgets[0];
  assert.equal(widget.onScreen, true);
  assert.deepEqual(widget.screen, { x: 1200, y: 80 });
  assert.equal(reopened.setScreen(widget.id, { visible: false }).widget.onScreen, false);
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('插件私有 KV 读写、配额与删除实例清理', () => {
  const file = tempDatabase();
  const definitions = [...BUILTIN_WIDGETS, pluginDefinition()];
  const store = createWidgetStore(file, { definitions });
  store.load();
  const added = store.add('hello-widget', {});
  const id = added.widget.id;

  assert.deepEqual(store.setPluginData(id, 'count', 3), { ok: true });
  assert.deepEqual(store.setPluginData(id, 'mood', { text: '平静' }), { ok: true });
  assert.deepEqual(store.getPluginData(id), { count: 3, mood: { text: '平静' } });
  assert.deepEqual(store.setPluginData(id, '../bad', 1), { ok: false, error: 'key' });
  assert.deepEqual(store.setPluginData(id, 'huge', 'x'.repeat(17 * 1024)), {
    ok: false,
    error: 'value',
  });
  const builtin = store.add('salary-timer', {});
  assert.deepEqual(store.setPluginData(builtin.widget.id, 'x', 1), {
    ok: false,
    error: 'type',
  });
  assert.deepEqual(store.setPluginData('widget-missing', 'x', 1), {
    ok: false,
    error: 'missing',
  });
  assert.deepEqual(store.removePluginData(id, 'count'), { ok: true });
  assert.deepEqual(store.getPluginData(id), { mood: { text: '平静' } });

  store.remove(id);
  assert.deepEqual(store.getPluginData(id), {});
  store.save();
  store.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('插件暂时缺失时保留实例，恢复定义后重新清洗配置', () => {
  const file = tempDatabase();
  const definitions = [...BUILTIN_WIDGETS, pluginDefinition()];
  const first = createWidgetStore(file, { definitions });
  first.load();
  const added = first.add('hello-widget', { title: '保留我' });
  first.setScreen(added.widget.id, { visible: true, x: 20, y: 30 });
  first.save();
  first.close();

  // 插件目录暂时失效：未知类型不再被 load 丢掉，配置按通用 JSON 保留。
  const missing = createWidgetStore(file);
  missing.load();
  assert.equal(missing.get().widgets.length, 1);
  assert.equal(missing.get().widgets[0].type, 'hello-widget');
  assert.deepEqual(missing.get().widgets[0].config, { title: '保留我' });
  assert.equal(missing.get().widgets[0].onScreen, true);
  missing.save();
  missing.close();

  // 插件恢复：注入定义后重新读取，配置按插件字段清洗。
  const restored = createWidgetStore(file, { definitions });
  restored.load();
  assert.equal(restored.get().widgets[0].config.title, '保留我');
  restored.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('旧表补全 on_screen 与位置列', () => {
  const file = tempDatabase();
  const now = Date.now();
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE widgets (
      widget_id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      config_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      on_island INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.prepare(`
    INSERT INTO widgets (widget_id, type, config_json, sort_order, created_at, updated_at, on_island)
    VALUES ('widget-old', 'salary-timer', '{}', 0, ?, ?, 1)
  `).run(now, now);
  db.close();

  const store = createWidgetStore(file);
  store.load();
  const widget = store.get().widgets[0];
  assert.equal(widget.onIsland, true);
  assert.equal(widget.onScreen, false);
  assert.deepEqual(widget.screen, { x: null, y: null });
  assert.equal(store.setScreen('widget-old', { visible: true, x: 10, y: 20 }).ok, true);
  store.save();
  store.close();

  const reopened = createWidgetStore(file);
  reopened.load();
  assert.equal(reopened.get().widgets[0].onScreen, true);
  assert.deepEqual(reopened.get().widgets[0].screen, { x: 10, y: 20 });
  reopened.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('弹性到岗记录持久化、校验与删除清理', () => {
  const file = tempDatabase();
  const first = createWidgetStore(file);
  first.load();
  const added = first.add('salary-timer', { flexMinutes: 30 });
  const id = added.widget.id;
  const day = '2026-11-23';
  const at = new Date(2026, 10, 23, 9, 21, 10).getTime();

  assert.equal(first.getFlexClock(id, day), null);
  assert.deepEqual(first.setFlexClock(id, day, at), { ok: true });
  assert.equal(first.getFlexClock(id, day), at);
  assert.deepEqual(first.setFlexClock(id, 'bad-day', at), { ok: false, error: 'day' });
  assert.deepEqual(first.setFlexClock(id, day, -1), { ok: false, error: 'at' });
  assert.deepEqual(first.setFlexClock('widget-missing', day, at), {
    ok: false,
    error: 'missing',
  });
  first.save();
  first.close();

  const second = createWidgetStore(file);
  second.load();
  assert.equal(second.getFlexClock(id, day), at);
  assert.deepEqual(second.remove(id), { ok: true });
  assert.equal(second.getFlexClock(id, day), null);
  second.save();
  second.close();
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
