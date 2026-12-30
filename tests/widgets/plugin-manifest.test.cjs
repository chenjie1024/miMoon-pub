// 小组件插件清单校验测试：字段、配置清洗与入口路径。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  sanitizePluginManifest,
  sanitizePluginConfig,
  injectPluginBridge,
  validatePluginAssets,
} = require('../../electron/main/services/widget-plugins/manifest.cjs');

function baseManifest(extra = {}) {
  return {
    apiVersion: 1,
    id: 'hello-widget',
    name: '示例小组件',
    version: '1.0.0',
    description: '示例描述',
    author: 'miMoon',
    surfaces: ['board', 'island', 'compact', 'screen'],
    entries: {
      board: 'board.html',
      island: 'island.html',
      compact: 'compact.html',
      screen: 'screen.html',
    },
    screen: { width: 320, height: 260 },
    config: [
      { key: 'title', label: '标题', type: 'text', default: '你好', maxLength: 20 },
      {
        key: 'tone',
        label: '语气',
        type: 'select',
        default: 'calm',
        options: [
          { value: 'calm', label: '平静' },
          { value: 'happy', label: '开心' },
        ],
      },
      { key: 'count', label: '数量', type: 'number', default: 3, min: 0, max: 10 },
      { key: 'remind', label: '提醒', type: 'boolean', default: true },
      { key: 'time', label: '时间', type: 'time', default: '09:30' },
    ],
    ...extra,
  };
}

test('合法清单被规范化，surfaces 数组与默认值可用', () => {
  const manifest = sanitizePluginManifest(baseManifest(), 'hello-widget', {
    builtinTypes: ['focus'],
  });
  assert.equal(manifest.id, 'hello-widget');
  assert.equal(manifest.name, '示例小组件');
  assert.deepEqual(manifest.surfaces, {
    board: true,
    island: true,
    compact: true,
    screen: true,
  });
  assert.equal(manifest.entries.board, 'board.html');
  assert.equal(manifest.boardHeight, 220);
  assert.equal(manifest.island.width, 96);
  assert.equal(manifest.screen.width, 320);
  assert.equal(manifest.multiInstance, true);
  assert.equal(manifest.configFields.length, 5);
  assert.equal(manifest.configFields[0].maxLength, 20);
});

test('id、文件夹名、内置类型与 apiVersion 非法时拒绝', () => {
  assert.throws(
    () => sanitizePluginManifest(baseManifest({ id: 'Hello' }), 'Hello'),
    /id 不合法/
  );
  assert.throws(
    () => sanitizePluginManifest(baseManifest(), 'other-folder'),
    /文件夹名一致/
  );
  assert.throws(
    () => sanitizePluginManifest(baseManifest({ id: 'focus' }), 'focus', { builtinTypes: ['focus'] }),
    /内置组件冲突/
  );
  assert.throws(
    () => sanitizePluginManifest(baseManifest({ apiVersion: 2 }), 'hello-widget'),
    /需要更新/
  );
  assert.throws(
    () => sanitizePluginManifest(baseManifest({ name: '' }), 'hello-widget'),
    /name/
  );
});

test('island 必须搭配 compact，入口路径拒绝穿越', () => {
  assert.throws(
    () =>
      sanitizePluginManifest(
        baseManifest({
          surfaces: ['board', 'island'],
          entries: { board: 'board.html', island: 'island.html' },
        }),
        'hello-widget'
      ),
    /compact/
  );
  assert.throws(
    () =>
      sanitizePluginManifest(
        baseManifest({
          entries: { ...baseManifest().entries, board: '../board.html' },
        }),
        'hello-widget'
      ),
    /安全的/
  );
  assert.throws(
    () =>
      sanitizePluginManifest(
        baseManifest({
          entries: { ...baseManifest().entries, board: 'C:/board.html' },
        }),
        'hello-widget'
      ),
    /安全的/
  );
});

test('配置字段重复、类型非法与 select 无选项时报错', () => {
  assert.throws(
    () =>
      sanitizePluginManifest(
        baseManifest({
          config: [
            { key: 'a', label: 'A', type: 'text' },
            { key: 'a', label: 'A2', type: 'text' },
          ],
        }),
        'hello-widget'
      ),
    /重复/
  );
  assert.throws(
    () =>
      sanitizePluginManifest(
        baseManifest({ config: [{ key: 'a', label: 'A', type: 'color' }] }),
        'hello-widget'
      ),
    /不支持/
  );
  assert.throws(
    () =>
      sanitizePluginManifest(
        baseManifest({ config: [{ key: 'a', label: 'A', type: 'select', options: [] }] }),
        'hello-widget'
      ),
    /至少需要一个选项/
  );
});

test('插件配置按字段清洗：截断、夹取、白名单与默认值', () => {
  const manifest = sanitizePluginManifest(baseManifest(), 'hello-widget');
  const config = sanitizePluginConfig(manifest.configFields, {
    title: '  ' + 'x'.repeat(50) + '  ',
    tone: 'bogus',
    count: 999,
    remind: 'yes',
    time: '25:00',
    unknown: 'drop',
  });
  assert.equal(config.title, 'x'.repeat(20));
  assert.equal(config.tone, 'calm');
  assert.equal(config.count, 10);
  assert.equal(config.remind, false);
  assert.equal(config.time, '09:30');
  assert.equal('unknown' in config, false);

  // 空配置得到全部默认值；textarea 保留换行。
  const defaults = sanitizePluginConfig(manifest.configFields, {});
  assert.equal(defaults.title, '你好');
  assert.equal(defaults.tone, 'calm');
  assert.equal(defaults.count, 3);
  assert.equal(defaults.remind, true);
});

test('入口与图标资产必须存在，图标体积受限', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugin-assets-'));
  try {
    const manifest = sanitizePluginManifest(
      baseManifest({
        surfaces: ['board'],
        entries: { board: 'board.html' },
        icon: 'icon.svg',
      }),
      'hello-widget'
    );
    fs.writeFileSync(path.join(dir, 'board.html'), '<html></html>');
    fs.writeFileSync(path.join(dir, 'icon.svg'), '<svg></svg>');
    assert.equal(validatePluginAssets(dir, manifest), null);

    fs.rmSync(path.join(dir, 'icon.svg'));
    assert.throws(() => validatePluginAssets(dir, manifest), /icon/);

    const manifestNoIcon = sanitizePluginManifest(
      baseManifest({ surfaces: ['board'], entries: { board: 'missing.html' } }),
      'hello-widget'
    );
    assert.throws(() => validatePluginAssets(dir, manifestNoIcon), /文件不存在/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('内置示例模板是合法插件', () => {
  const templateRoot = path.resolve(__dirname, '../../electron/assets/widget-plugin-template');
  const raw = JSON.parse(fs.readFileSync(path.join(templateRoot, 'widget.json'), 'utf8'));
  const manifest = sanitizePluginManifest(raw, 'hello-widget');
  assert.equal(manifest.surfaces.board, true);
  assert.equal(manifest.surfaces.screen, true);
  assert.equal(validatePluginAssets(templateRoot, manifest), null);
});

test('HTML 注入 bridge 与透明背景且不重复', () => {
  const once = injectPluginBridge('<html><head><title>x</title></head><body></body></html>');
  assert.match(once, /__mimoon\/bridge\.js/);
  assert.match(once, /background:transparent/);
  const twice = injectPluginBridge(once);
  assert.equal((twice.match(/__mimoon\/bridge\.js/g) || []).length, 1);
});
