// 小工具共享纯模型测试：草稿、插件元数据、展示格式与字段配置边界。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

function loadModels() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for (const relative of [
    'src/features/widgets/WidgetsOptions.js',
    'src/features/widgets/WidgetsHelpers.js',
  ]) {
    const file = path.join(ROOT, relative);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: relative });
  }
  return {
    options: sandbox.window.MiWidgetsOptions,
    helpers: sandbox.window.MiWidgetsHelpers,
  };
}

const { options, helpers } = loadModels();

test('默认草稿每次返回独立的数组与配置对象', () => {
  const first = helpers.defaultDraft();
  const second = helpers.defaultDraft();
  assert.equal(first.workStart, '09:00');
  assert.deepEqual(Array.from(first.restWeekdays), [0, 6]);
  first.restWeekdays.push(1);
  first.restDates.push('2026-12-16');
  first.pluginConfig.demo = true;
  assert.deepEqual(Array.from(second.restWeekdays), [0, 6]);
  assert.deepEqual(Array.from(second.restDates), []);
  assert.deepEqual({ ...second.pluginConfig }, {});
  assert.deepEqual(Array.from(options.DEFAULT_DRAFT.restWeekdays), [0, 6]);
});

test('金额、工时与弹性后缀保持展示格式', () => {
  assert.equal(helpers.formatNumber(12345.678, 2), '12,345.68');
  assert.equal(helpers.formatNumber('bad', 2), '0.00');
  assert.equal(helpers.formatHours(0), '0 小时');
  assert.equal(helpers.formatHours(125), '2 小时 5 分');
  assert.equal(helpers.formatHours(-10), '0 小时');
  assert.equal(helpers.flexSuffix({ flexMinutes: 30 }), ' · 弹性 30 分钟');
  assert.equal(helpers.flexSuffix({ flexMinutes: 0 }), '');
});

test('插件展示面按固定顺序生成标签与摘要', () => {
  const plugin = { surfaces: { island: true, board: true, screen: true } };
  assert.deepEqual(Array.from(helpers.pluginSurfaceLabels(plugin)), ['看板', '上岛', '上屏']);
  assert.deepEqual(Array.from(helpers.pluginSurfaceLabels(null)), []);
  assert.equal(helpers.pluginSurfaceText(plugin), '看板 / 上岛 / 上屏');
  assert.equal(helpers.pluginSurfaceText({}), '仅看板');
  assert.equal(helpers.surfaceLabel('compact'), '简约窗口');
  assert.equal(helpers.surfaceLabel('custom'), 'custom');
});

test('插件默认配置、提交配置与字段校验共用同一份字段定义', () => {
  const fields = [
    { key: 'name', label: '名称', required: true, default: 'demo' },
    { key: 'count', label: '数量', type: 'number', min: 1, max: 3, default: 2 },
    { key: 'note', label: '说明', default: 'x' },
  ];
  assert.deepEqual(
    { ...helpers.pluginDefaultConfig(fields) },
    {
      name: 'demo',
      count: 2,
      note: 'x',
    }
  );
  assert.deepEqual(
    { ...helpers.buildPluginConfig(fields, { name: 'demo', count: 2, ignored: true }) },
    { name: 'demo', count: 2, note: undefined }
  );
  assert.equal(helpers.validatePluginDraft(fields, { name: '', count: 2 }), '请填写「名称」');
  assert.equal(
    helpers.validatePluginDraft(fields, { name: 'demo', count: 0 }),
    '「数量」不能小于 1'
  );
  assert.equal(
    helpers.validatePluginDraft(fields, { name: 'demo', count: 4 }),
    '「数量」不能大于 3'
  );
  assert.equal(helpers.validatePluginDraft(fields, { name: 'demo', count: 2 }), '');
});

test('专注钟配置会补齐默认值并夹在 5–120 分钟', () => {
  assert.deepEqual({ ...helpers.buildFocusConfig({}) }, { minutes: 25, autoIsland: true });
  assert.deepEqual(
    { ...helpers.buildFocusConfig({ focusMinutes: 1 }) },
    {
      minutes: 5,
      autoIsland: true,
    }
  );
  assert.deepEqual(
    { ...helpers.buildFocusConfig({ focusMinutes: 999, focusAutoIsland: false }) },
    { minutes: 120, autoIsland: false }
  );
});
