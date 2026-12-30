// 小组件插件注册表测试：目录扫描、错误隔离、描述符与存储定义。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createWidgetPluginRegistry,
} = require('../../electron/main/services/widget-plugins/registry.cjs');

function manifest(extra = {}) {
  return {
    apiVersion: 1,
    id: 'hello-widget',
    name: '示例小组件',
    version: '1.0.0',
    surfaces: ['board', 'island', 'compact', 'screen'],
    entries: {
      board: 'board.html',
      island: 'island.html',
      compact: 'compact.html',
      screen: 'screen.html',
    },
    config: [{ key: 'title', label: '标题', type: 'text', default: '你好' }],
    ...extra,
  };
}

function writePlugin(root, folder, value, files = ['board.html', 'island.html', 'compact.html', 'screen.html']) {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'widget.json'),
    typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  );
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), '<html><head></head><body></body></html>');
  }
  return dir;
}

test('扫描合法插件并生成带 rev 的 URL 与存储定义', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugins-'));
  try {
    writePlugin(root, 'hello-widget', manifest({ icon: 'icon.svg' }));
    fs.writeFileSync(path.join(root, 'hello-widget', 'icon.svg'), '<svg></svg>');
    fs.writeFileSync(path.join(root, 'README.txt'), 'docs');
    const registry = createWidgetPluginRegistry({
      root,
      builtinTypes: ['focus', 'salary-timer'],
    });
    const snapshot = registry.load();
    assert.equal(snapshot.revision, 1);
    assert.equal(snapshot.plugins.length, 1);
    assert.equal(snapshot.errors.length, 0);
    const plugin = snapshot.plugins[0];
    assert.equal(plugin.source, 'plugin');
    assert.equal(plugin.name, '示例小组件');
    assert.equal(plugin.multiInstance, true);
    assert.match(plugin.entries.board, /^mimoon-plugin:\/\/hello-widget\/board\.html\?rev=1$/);
    assert.match(plugin.iconUrl, /^mimoon-plugin:\/\/hello-widget\/icon\.svg\?rev=1$/);
    const definition = registry.getDefinition('hello-widget');
    assert.equal(definition.source, 'plugin');
    assert.deepEqual(definition.sanitizeConfig({ title: '测试' }), { title: '测试' });
    assert.deepEqual(definition.sanitizeConfig({}), { title: '你好' });
    registry.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('坏清单、缺入口、id 不一致与内置冲突只产生错误项', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugins-'));
  try {
    writePlugin(root, 'hello-widget', manifest());
    writePlugin(root, 'bad-json', '{ nope');
    writePlugin(root, 'missing-entry', manifest({ id: 'missing-entry' }), ['board.html']);
    writePlugin(root, 'wrong-folder', manifest({ id: 'other-id' }));
    writePlugin(root, 'focus', manifest({ id: 'focus', name: '冲突' }));
    fs.mkdirSync(path.join(root, 'plain-folder'));
    const registry = createWidgetPluginRegistry({
      root,
      builtinTypes: ['focus'],
    });
    const snapshot = registry.load();
    assert.equal(snapshot.plugins.length, 1);
    assert.equal(snapshot.errors.length, 4);
    const folders = snapshot.errors.map((error) => error.folder).sort();
    assert.deepEqual(folders, ['bad-json', 'focus', 'missing-entry', 'wrong-folder']);
    assert.ok(snapshot.errors.every((error) => error.message));
    registry.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('重新扫描会递增版本并更新定义', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugins-'));
  try {
    writePlugin(root, 'hello-widget', manifest());
    const registry = createWidgetPluginRegistry({ root, builtinTypes: [] });
    assert.equal(registry.load().revision, 1);
    assert.equal(registry.getRevision(), 1);
    writePlugin(root, 'second-widget', manifest({ id: 'second-widget', name: '第二个' }));
    const second = registry.load();
    assert.equal(second.revision, 2);
    assert.equal(second.plugins.length, 2);
    assert.equal(registry.getDefinitions().length, 2);
    assert.match(second.plugins[0].entries.board, /\?rev=2$/);
    registry.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
