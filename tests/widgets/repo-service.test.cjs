// 在线组件仓库服务集成测试：双库刷新、预览、安装/删除与发布上传顺序。
// 网络用本地 HTTP 假 OSS；不依赖真实阿里云凭据。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createWidgetPluginRegistry } = require('../../electron/main/services/widget-plugins/registry.cjs');
const { createWidgetRepoStore } = require('../../electron/main/services/widget-repository/store.cjs');
const {
  createWidgetRepositoryService,
} = require('../../electron/main/services/widget-repository/service.cjs');
const publish = require('../../electron/main/services/widget-repository/publish.cjs');

function fakeCodec() {
  return {
    available: () => true,
    encrypt: (value) => 'enc:' + Buffer.from(String(value), 'utf8').toString('base64'),
    decrypt: (blob) => Buffer.from(String(blob).slice(4), 'base64').toString('utf8'),
  };
}

// 本地假 OSS：PUT /<bucket>/<key> 写入内存，GET /repo/<key> 公开读。
function createFakeOss() {
  const objects = new Map();
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      requests.push({ method: req.method, path: url.pathname });
      if (req.method === 'PUT') {
        const key = decodeURIComponent(url.pathname.replace(/^\/test-bucket\//, ''));
        const exists = objects.has(key);
        objects.set(key, {
          body,
          contentType: req.headers['content-type'] || '',
          cacheControl: req.headers['cache-control'] || '',
          acl: req.headers['x-oss-object-acl'] || '',
        });
        if (exists && req.headers['x-oss-forbid-overwrite'] === 'true') {
          res.writeHead(409);
          res.end('exists');
          return;
        }
        res.writeHead(200);
        res.end('ok');
        return;
      }
      if (req.method === 'DELETE') {
        const key = decodeURIComponent(url.pathname.replace(/^\/test-bucket\//, ''));
        objects.delete(key);
        res.writeHead(204);
        res.end();
        return;
      }
      const key = decodeURIComponent(url.pathname.replace(/^\/repo\//, ''));
      const object = objects.get(key);
      if (!object) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': object.contentType || 'application/octet-stream' });
      res.end(object.body);
    });
  });
  return { objects, requests, server };
}

function buildFixture(tmp, port) {
  const src = path.join(tmp, 'fixture-src', 'hello-widget');
  fs.mkdirSync(path.dirname(src), { recursive: true });
  fs.cpSync(path.resolve(__dirname, '../../electron/assets/widget-plugin-template'), src, { recursive: true });
  const report = publish.validatePublishFolder(src, {
    hostApiVersion: 1,
    builtinTypes: [],
    publisherName: '测试发布者',
  });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  const pkg = publish.buildPackage({
    folderPath: src,
    manifest: report.manifest,
    files: report.files,
    stagingDir: path.join(tmp, 'fixture-stage'),
  });
  const indexUrl = `http://127.0.0.1:${port}/repo/widgets/index.json`;
  const entry = publish.buildIndexEntry({
    manifest: report.manifest,
    packageInfo: pkg,
    media: {},
    indexUrl,
    publisherId: '11111111-1111-1111-1111-111111111111',
    publisherName: '测试发布者',
  });
  return { report, pkg, indexUrl, entry };
}

test('个人库与官方别名在快照中的合并', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-repo-alias-'));
  let store = null;
  let service = null;
  t.after(() => {
    try {
      if (service) service.close();
      else if (store) store.close();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  const root = path.join(tmp, 'plugins');
  const registry = createWidgetPluginRegistry({ root, builtinTypes: [] });
  registry.load();
  store = createWidgetRepoStore(path.join(tmp, 'mimoon.db'));
  service = createWidgetRepositoryService({
    registry,
    store,
    codec: fakeCodec(),
    root,
    stagingRoot: path.join(tmp, 'staging'),
    previewRoot: path.join(tmp, 'preview'),
    cacheFile: path.join(tmp, 'cache.json'),
    builtinTypes: [],
    allowInsecure: true,
    fetchImpl: async () => {
      throw new Error('should not fetch');
    },
    reloadPlugins: () => registry.load(),
  });

  const official = await service.saveConfig({
    indexUrl: 'https://mimoon.oss-cn-shanghai.aliyuncs.com/widgets/index.json',
    publisherName: '测试',
    ossEndpoint: 'oss-cn-shanghai.aliyuncs.com',
    ossBucket: 'mimoon',
    ossPrefix: 'widgets',
    accessKeyId: 'AK12345678',
    accessKeySecret: 'secret123',
  });
  assert.equal(official.ok, true, JSON.stringify(official.errors || official));
  assert.equal(official.snapshot.officialAlias, true);
  assert.equal(official.snapshot.officialWritable, true);
  assert.equal(official.snapshot.repositories.length, 1);
  assert.equal(official.snapshot.repositories[0].id, 'official');

  const custom = await service.saveConfig({
    indexUrl: 'https://example.com/plugins/index.json',
    publisherName: '测试',
    ossEndpoint: 'oss-cn-hangzhou.aliyuncs.com',
    ossBucket: 'test-bucket',
    ossPrefix: 'widgets',
  });
  assert.equal(custom.ok, true, JSON.stringify(custom.errors || custom));
  assert.equal(custom.snapshot.officialAlias, false);
  assert.equal(custom.snapshot.repositories.length, 2);
  assert.equal(custom.snapshot.repositories[1].id, 'personal');
});

test('双库刷新、预览、安装、删除与发布', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-repo-service-'));
  const fake = createFakeOss();
  let store = null;
  let service = null;
  let reopenedStore = null;
  let reopened = null;
  // 在任何可能失败的初始化之前注册清理，避免 server 泄漏导致测试挂住。
  t.after(() => {
    try {
      if (reopened) reopened.close();
      else if (reopenedStore) reopenedStore.close();
      if (service) service.close();
      else if (store) store.close();
    } finally {
      if (fake.server.listening) fake.server.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  await new Promise((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
  const port = fake.server.address().port;
  const fixture = buildFixture(tmp, port);
  fake.objects.set('widgets/index.json', {
    body: Buffer.from(JSON.stringify({ schema: 1, plugins: [fixture.entry] })),
    contentType: 'application/json',
  });
  fake.objects.set(
    `widgets/packages/hello-widget/1.0.0/hello-widget-1.0.0.zip`,
    { body: fs.readFileSync(fixture.pkg.zipPath), contentType: 'application/zip' }
  );

  const root = path.join(tmp, 'plugins');
  const registry = createWidgetPluginRegistry({ root, builtinTypes: [] });
  registry.load();
  const databasePath = path.join(tmp, 'mimoon.db');
  store = createWidgetRepoStore(databasePath);
  service = createWidgetRepositoryService({
    registry,
    store,
    codec: fakeCodec(),
    root,
    stagingRoot: path.join(tmp, 'staging'),
    previewRoot: path.join(tmp, 'preview'),
    cacheFile: path.join(tmp, 'cache.json'),
    builtinTypes: [],
    allowInsecure: true,
    fetchImpl: (url, init) => fetch(url, init),
    reloadPlugins: () => registry.load(),
  });

  const saved = await service.saveConfig({
    indexUrl: fixture.indexUrl,
    publisherName: '测试发布者',
    ossEndpoint: `http://127.0.0.1:${port}`,
    ossBucket: 'test-bucket',
    ossPrefix: 'widgets',
    accessKeyId: 'AK12345678',
    accessKeySecret: 'secret123',
  });
  assert.equal(saved.ok, true, JSON.stringify(saved.errors || saved));
  assert.equal(saved.snapshot.personalConfigured, true);

  // 重新打开服务时应从嵌套 oss 配置恢复端点、Bucket、前缀与 Secret。
  reopenedStore = createWidgetRepoStore(databasePath);
  reopened = createWidgetRepositoryService({
    registry,
    store: reopenedStore,
    codec: fakeCodec(),
    root,
    stagingRoot: path.join(tmp, 'staging-2'),
    previewRoot: path.join(tmp, 'preview-2'),
    cacheFile: path.join(tmp, 'cache-2.json'),
    builtinTypes: [],
    allowInsecure: true,
    fetchImpl: (url, init) => fetch(url, init),
    reloadPlugins: () => registry.load(),
  });
  const reopenedConfig = reopened.getConfig();
  assert.equal(reopenedConfig.personal.indexUrl, fixture.indexUrl);
  assert.equal(reopenedConfig.personal.oss.endpoint, `http://127.0.0.1:${port}`);
  assert.equal(reopenedConfig.personal.oss.bucket, 'test-bucket');
  assert.equal(reopenedConfig.personal.credentialsConfigured, true);
  reopened.close();
  reopened = null;
  reopenedStore = null;

  const refreshed = await service.refresh('personal');
  assert.equal(refreshed.ok, true);
  const personal = refreshed.snapshot.repositories.find((repo) => repo.id === 'personal');
  assert.ok(personal, '个人库应出现');
  assert.equal(personal.plugins.length, 1);
  assert.equal(personal.plugins[0].id, 'hello-widget');

  const previewed = await service.preview({ repoId: 'personal', id: 'hello-widget' });
  assert.equal(previewed.ok, true, JSON.stringify(previewed));
  assert.match(previewed.plugin.entries.board, /^mimoon-plugin:\/\/preview--hello-widget\//);

  const installed = await service.install({ repoId: 'personal', id: 'hello-widget' });
  assert.equal(installed.ok, true, JSON.stringify(installed));
  assert.ok(fs.existsSync(path.join(root, 'hello-widget', 'widget.json')));
  assert.equal(registry.getPlugin('hello-widget').id, 'hello-widget');

  const deleted = await service.delete({ id: 'hello-widget' });
  assert.equal(deleted.ok, true, JSON.stringify(deleted));
  assert.equal(fs.existsSync(path.join(root, 'hello-widget')), false);

  // 发布一个更高版本；服务应把包、媒体与索引都写入假 OSS。
  const bump = fixture.report;
  const raw = JSON.parse(fs.readFileSync(path.join(bump.folder, 'widget.json'), 'utf8'));
  raw.version = '1.1.0';
  fs.writeFileSync(path.join(bump.folder, 'widget.json'), JSON.stringify(raw, null, 2));
  const begun = await service.beginPublish(bump.folder);
  assert.equal(begun.ok, true, JSON.stringify(begun));
  assert.ok(begun.token);
  const committed = await service.commitPublish(begun.token, { allowForeign: true });
  assert.equal(committed.ok, true, JSON.stringify(committed));
  assert.ok(fake.objects.has('widgets/index.json'));
  const uploadedIndex = JSON.parse(fake.objects.get('widgets/index.json').body.toString('utf8'));
  const uploaded = uploadedIndex.plugins.find((item) => item.id === 'hello-widget');
  assert.equal(uploaded.version, '1.1.0');
  assert.ok(fake.objects.has('widgets/packages/hello-widget/1.1.0/hello-widget-1.1.0.zip'));
  assert.ok(fake.objects.has('widgets/media/hello-widget/1.1.0/README.md'));
  assert.ok(fake.objects.has('widgets/media/hello-widget/1.1.0/icon.svg'));
});
