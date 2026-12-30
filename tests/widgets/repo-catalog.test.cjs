// 在线组件库索引测试：条目校验、同源/路径限制、去重、404/304 与请求超时。
const test = require('node:test');
const assert = require('node:assert/strict');

const catalog = require('../../electron/main/services/widget-repository/catalog.cjs');

const INDEX_URL = 'https://example.com/widgets/index.json';
const SHA = 'a'.repeat(64);

function entry(extra = {}) {
  return {
    id: 'hello-widget',
    name: '示例',
    version: '1.0.0',
    description: '描述',
    author: '作者',
    tags: ['示例'],
    apiVersion: 1,
    surfaces: { board: true, island: true, compact: true, screen: false },
    multiInstance: true,
    publisherId: '11111111-1111-1111-1111-111111111111',
    publisherName: '发布者',
    package: {
      url: 'https://example.com/widgets/packages/hello-widget/1.0.0/hello-widget-1.0.0.zip',
      sha256: SHA,
      size: 1234,
    },
    iconUrl: 'https://example.com/widgets/media/hello-widget/1.0.0/icon.svg',
    previewUrl: '',
    readmeUrl: 'https://example.com/widgets/media/hello-widget/1.0.0/README.md',
    ...extra,
  };
}

test('合法索引被规范化，URL 保持同源目录', () => {
  const normalized = catalog.normalizeIndex(
    { schema: 1, plugins: [entry()] },
    { indexUrl: INDEX_URL }
  );
  assert.equal(normalized.plugins.length, 1);
  assert.equal(normalized.plugins[0].id, 'hello-widget');
  assert.equal(normalized.plugins[0].surfaces.screen, false);
  assert.match(normalized.plugins[0].package.url, /^https:\/\/example\.com\/widgets\/packages\//);
});

test('版本重复时保留最高版本', () => {
  const normalized = catalog.normalizeIndex(
    {
      schema: 1,
      plugins: [entry(), entry({ version: '1.2.0' }), entry({ version: '1.0.1' })],
    },
    { indexUrl: INDEX_URL }
  );
  assert.equal(normalized.plugins.length, 1);
  assert.equal(normalized.plugins[0].version, '1.2.0');
});

test('非法 schema、跨源 URL、越界路径与坏哈希被拒绝', () => {
  assert.throws(
    () => catalog.normalizeIndex({ schema: 2, plugins: [] }, { indexUrl: INDEX_URL }),
    /不受支持/
  );
  assert.throws(
    () =>
      catalog.normalizeIndex(
        {
          schema: 1,
          plugins: [
            entry({
              package: { ...entry().package, url: 'https://evil.example/widgets/x.zip' },
            }),
          ],
        },
        { indexUrl: INDEX_URL }
      ),
    /同源/
  );
  assert.throws(
    () =>
      catalog.normalizeIndex(
        {
          schema: 1,
          plugins: [
            entry({
              package: { ...entry().package, url: 'https://example.com/other/x.zip' },
            }),
          ],
        },
        { indexUrl: INDEX_URL }
      ),
    /索引目录/
  );
  const badHash = catalog.normalizeIndex(
    {
      schema: 1,
      plugins: [entry({ package: { ...entry().package, sha256: 'bad' } })],
    },
    { indexUrl: INDEX_URL }
  );
  assert.equal(badHash.plugins.length, 0);

  const badMedia = catalog.normalizeIndex(
    {
      schema: 1,
      plugins: [entry({ iconUrl: 'https://evil.example/icon.png' })],
    },
    { indexUrl: INDEX_URL }
  );
  assert.equal(badMedia.plugins.length, 1);
  assert.equal(badMedia.plugins[0].iconUrl, '');
});

test('fetchIndex 支持 200、304 与 404 空库', async () => {
  const ok = await catalog.fetchIndex({
    indexUrl: INDEX_URL,
    fetchImpl: async () => new Response(JSON.stringify({ schema: 1, plugins: [entry()] }), {
      status: 200,
      headers: { etag: 'v1' },
    }),
  });
  assert.equal(ok.initialized, true);
  assert.equal(ok.index.plugins.length, 1);
  assert.equal(ok.etag, 'v1');

  const notModified = await catalog.fetchIndex({
    indexUrl: INDEX_URL,
    etag: 'v1',
    fetchImpl: async () => ({ status: 304, headers: { get: () => '' } }),
  });
  assert.equal(notModified.notModified, true);

  const missing = await catalog.fetchIndex({
    indexUrl: INDEX_URL,
    fetchImpl: async () => new Response('not found', { status: 404 }),
  });
  assert.equal(missing.initialized, false);
  assert.equal(missing.index.plugins.length, 0);
});

test('坏 JSON 与超时给出明确错误码', async () => {
  await assert.rejects(
    catalog.fetchIndex({
      indexUrl: INDEX_URL,
      fetchImpl: async () => new Response('{', { status: 200 }),
    }),
    (error) => error.code === 'invalid-json'
  );
  await assert.rejects(
    catalog.fetchIndex({
      indexUrl: INDEX_URL,
      timeoutMs: 20,
      fetchImpl: (url, init) =>
        new Promise((resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    }),
    (error) => error.code === 'timeout'
  );
});
