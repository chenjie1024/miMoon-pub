// 插件协议处理测试：路径、CSP、bridge 注入与错误响应。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createPluginProtocolHandler,
} = require('../../electron/main/services/widget-plugins/protocol.cjs');

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-protocol-'));
  const pluginDir = path.join(root, 'hello-widget');
  fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, 'board.html'),
    '<html><head><meta charset="utf-8"></head><body>hi</body></html>'
  );
  fs.writeFileSync(path.join(pluginDir, 'assets', 'style.css'), 'body{}');
  fs.writeFileSync(path.join(pluginDir, 'unknown.exe'), 'x');
  const bridge = path.join(root, 'bridge.js');
  fs.writeFileSync(bridge, 'window.__bridge = 1;');
  const registry = {
    root,
    getPlugin: (id) => (id === 'hello-widget' ? { id: 'hello-widget' } : null),
  };
  const handler = createPluginProtocolHandler({ registry, bridgeFile: bridge });
  return { root, handler };
}

test('HTML 响应带 CSP 并注入 bridge，静态资源按 MIME 返回', async () => {
  const { root, handler } = setup();
  try {
    const page = await handler({
      method: 'GET',
      url: 'mimoon-plugin://hello-widget/board.html?rev=3',
    });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    assert.match(page.headers.get('content-security-policy'), /frame-src 'none'/);
    const html = await page.text();
    assert.match(html, /__mimoon\/bridge\.js/);

    const css = await handler({
      method: 'GET',
      url: 'mimoon-plugin://hello-widget/assets/style.css',
    });
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    assert.equal(await css.text(), 'body{}');

    const bridge = await handler({
      method: 'GET',
      url: 'mimoon-plugin://hello-widget/__mimoon/bridge.js',
    });
    assert.equal(bridge.status, 200);
    assert.equal(await bridge.text(), 'window.__bridge = 1;');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('预览 host 从独立目录加载，并注入同一个 bridge', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-preview-'));
  const previewRoot = path.join(root, 'preview--hello-widget');
  fs.mkdirSync(previewRoot, { recursive: true });
  fs.writeFileSync(
    path.join(previewRoot, 'board.html'),
    '<html><head></head><body>preview</body></html>'
  );
  const bridge = path.join(root, 'bridge.js');
  fs.writeFileSync(bridge, 'window.__bridge = 1;');
  const registry = { root: path.join(root, 'installed'), getPlugin: () => null };
  const handler = createPluginProtocolHandler({
    registry,
    previewRegistry: {
      getPreview: (id) => (id === 'hello-widget' ? { root: previewRoot, plugin: { id } } : null),
    },
    bridgeFile: bridge,
  });
  try {
    const page = await handler({
      method: 'GET',
      url: 'mimoon-plugin://preview--hello-widget/board.html',
    });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /preview/);
    assert.match(html, /__mimoon\/bridge\.js/);
    const bridgeResponse = await handler({
      method: 'GET',
      url: 'mimoon-plugin://preview--hello-widget/__mimoon/bridge.js',
    });
    assert.equal(await bridgeResponse.text(), 'window.__bridge = 1;');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('未知插件、越界路径、未知 MIME 与非 GET 被拒绝', async () => {
  const { root, handler } = setup();
  try {
    const missing = await handler({
      method: 'GET',
      url: 'mimoon-plugin://other-widget/board.html',
    });
    assert.equal(missing.status, 404);

    const traversal = await handler({
      method: 'GET',
      url: 'mimoon-plugin://hello-widget/../secret.txt',
    });
    assert.equal(traversal.status, 404);

    const unknown = await handler({
      method: 'GET',
      url: 'mimoon-plugin://hello-widget/unknown.exe',
    });
    assert.equal(unknown.status, 404);

    const post = await handler({
      method: 'POST',
      url: 'mimoon-plugin://hello-widget/board.html',
    });
    assert.equal(post.status, 405);

    const head = await handler({
      method: 'HEAD',
      url: 'mimoon-plugin://hello-widget/board.html',
    });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
