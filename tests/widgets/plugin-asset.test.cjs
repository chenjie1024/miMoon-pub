// 插件静态资源路径测试：穿越、MIME、bridge 注入与体积限制。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  resolvePluginAsset,
  contentTypeFor,
  injectPluginBridge,
  sanitizePluginManifest,
  validatePluginAssets,
} = require('../../electron/main/services/widget-plugins/manifest.cjs');

test('协议资源只允许插件目录内的文件', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugin-'));
  try {
    fs.mkdirSync(path.join(root, 'assets'));
    fs.writeFileSync(path.join(root, 'assets', 'style.css'), 'body{}');
    fs.writeFileSync(path.join(root, 'index.html'), '<html></html>');
    fs.writeFileSync(path.join(path.dirname(root), 'secret.txt'), 'secret');

    const ok = resolvePluginAsset(root, '/assets/style.css');
    assert.equal(ok.ok, true);
    assert.equal(fs.readFileSync(ok.filePath, 'utf8'), 'body{}');
    assert.equal(resolvePluginAsset(root, 'index.html').ok, true);

    assert.equal(resolvePluginAsset(root, '../secret.txt').ok, false);
    assert.equal(resolvePluginAsset(root, '..%2Fsecret.txt').ok, false);
    assert.equal(resolvePluginAsset(root, '%2e%2e%2fsecret.txt').ok, false);
    assert.equal(resolvePluginAsset(root, '..\\secret.txt').ok, false);
    assert.equal(resolvePluginAsset(root, 'C:/secret.txt').ok, false);
    assert.equal(resolvePluginAsset(root, '').ok, false);
    assert.equal(resolvePluginAsset(root, 'missing.html').ok, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('MIME 白名单与 HTML 注入', () => {
  assert.match(contentTypeFor('a.html'), /text\/html/);
  assert.match(contentTypeFor('a.css'), /text\/css/);
  assert.match(contentTypeFor('a.js'), /javascript/);
  assert.match(contentTypeFor('a.svg'), /image\/svg/);
  assert.equal(contentTypeFor('a.exe'), '');
  assert.equal(contentTypeFor('a.txt'), '');

  const injected = injectPluginBridge('<html><head><meta charset="utf-8"></head><body></body></html>');
  assert.match(injected, /data-mimoon-bridge/);
  assert.ok(injected.indexOf('__mimoon/bridge.js') < injected.indexOf('<body>'));
});

test('图标超限会被资产校验拒绝', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-plugin-'));
  try {
    fs.writeFileSync(path.join(root, 'board.html'), '<html></html>');
    fs.writeFileSync(path.join(root, 'icon.svg'), Buffer.alloc(70 * 1024, 65));
    const manifest = sanitizePluginManifest(
      {
        apiVersion: 1,
        id: 'hello-widget',
        name: '示例',
        surfaces: ['board'],
        entries: { board: 'board.html' },
        icon: 'icon.svg',
      },
      'hello-widget'
    );
    assert.throws(() => validatePluginAssets(root, manifest), /64KB/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
