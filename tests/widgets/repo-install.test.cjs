// 安装器测试：下载校验、原子替换、本地冲突、更新与删除/预览。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const publish = require('../../electron/main/services/widget-repository/publish.cjs');
const installer = require('../../electron/main/services/widget-repository/install.cjs');

function makeFixture(tmp, version = '1.0.0') {
  const dir = path.join(tmp, `src-${version}`, 'hello-widget');
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(path.resolve(__dirname, '../../electron/assets/widget-plugin-template'), dir, {
    recursive: true,
  });
  const manifestPath = path.join(dir, 'widget.json');
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  raw.version = version;
  fs.writeFileSync(manifestPath, JSON.stringify(raw, null, 2));
  const report = publish.validatePublishFolder(dir, { hostApiVersion: 1, builtinTypes: [] });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  const pkg = publish.buildPackage({
    folderPath: dir,
    manifest: report.manifest,
    files: report.files,
    stagingDir: path.join(tmp, `stage-${version}`),
  });
  return { dir, report, pkg, manifest: report.manifest };
}

function startFileServer(file) {
  const data = fs.readFileSync(file);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-length': data.length });
    res.end(data);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function entryFor(pkg, port) {
  return {
    id: 'hello-widget',
    package: {
      url: `http://127.0.0.1:${port}/plugin.zip`,
      size: pkg.size,
      sha256: pkg.sha256,
    },
  };
}

test('安装、更新、删除与本地冲突', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-install-'));
  const first = makeFixture(tmp, '1.0.0');
  const second = makeFixture(tmp, '1.1.0');
  const serverOne = await startFileServer(first.pkg.zipPath);
  const serverTwo = await startFileServer(second.pkg.zipPath);
  t.after(() => {
    serverOne.server.close();
    serverTwo.server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const root = path.join(tmp, 'plugins');
  const stagingRoot = path.join(tmp, 'staging');
  const previewRoot = path.join(tmp, 'preview');

  const installed = await installer.installFromEntry({
    root,
    entry: entryFor(first.pkg, serverOne.port),
    repoId: 'official',
    stagingRoot,
    hostApiVersion: 1,
    builtinTypes: [],
  });
  assert.equal(installed.ok, true, JSON.stringify(installed));
  const installedManifest = JSON.parse(
    fs.readFileSync(path.join(root, 'hello-widget', 'widget.json'), 'utf8')
  );
  assert.equal(installedManifest.version, '1.0.0');

  const updated = await installer.installFromEntry({
    root,
    entry: entryFor(second.pkg, serverTwo.port),
    repoId: 'official',
    existingInstall: { repoId: 'official' },
    stagingRoot,
    hostApiVersion: 1,
    builtinTypes: [],
  });
  assert.equal(updated.ok, true, JSON.stringify(updated));
  const updatedManifest = JSON.parse(
    fs.readFileSync(path.join(root, 'hello-widget', 'widget.json'), 'utf8')
  );
  assert.equal(updatedManifest.version, '1.1.0');

  const deleted = installer.deletePlugin({ root, id: 'hello-widget' });
  assert.equal(deleted.ok, true, JSON.stringify(deleted));
  assert.equal(fs.existsSync(path.join(root, 'hello-widget')), false);

  // 已从官方安装时，切到个人库需要显式 switchSource。
  await assert.rejects(
    installer.installFromEntry({
      root,
      entry: entryFor(first.pkg, serverOne.port),
      repoId: 'personal',
      existingInstall: { repoId: 'official' },
      stagingRoot,
      hostApiVersion: 1,
      builtinTypes: [],
    }),
    (error) => error.code === 'source-conflict'
  );
  const switched = await installer.installFromEntry({
    root,
    entry: entryFor(first.pkg, serverOne.port),
    repoId: 'personal',
    existingInstall: { repoId: 'official' },
    switchSource: true,
    stagingRoot,
    hostApiVersion: 1,
    builtinTypes: [],
  });
  assert.equal(switched.ok, true, JSON.stringify(switched));

  // 本地同名目录存在，未确认时拒绝覆盖。
  installer.deletePlugin({ root, id: 'hello-widget' });
  fs.mkdirSync(path.join(root, 'hello-widget'), { recursive: true });
  await assert.rejects(
    installer.installFromEntry({
      root,
      entry: entryFor(first.pkg, serverOne.port),
      repoId: 'personal',
      stagingRoot,
      hostApiVersion: 1,
      builtinTypes: [],
    }),
    (error) => error.code === 'local-conflict'
  );
  const overwritten = await installer.installFromEntry({
    root,
    entry: entryFor(first.pkg, serverOne.port),
    repoId: 'personal',
    overwriteLocal: true,
    stagingRoot,
    hostApiVersion: 1,
    builtinTypes: [],
  });
  assert.equal(overwritten.ok, true, JSON.stringify(overwritten));

  // 预览写入独立缓存，不写插件根。
  const before = fs.readFileSync(path.join(root, 'hello-widget', 'widget.json'), 'utf8');
  const preview = await installer.previewFromEntry({
    entry: entryFor(second.pkg, serverTwo.port),
    repoId: 'personal',
    previewRoot,
    stagingRoot,
    hostApiVersion: 1,
    builtinTypes: [],
  });
  assert.equal(preview.ok, true, JSON.stringify(preview));
  assert.ok(preview.root.includes('personal--hello-widget'));
  assert.equal(fs.readFileSync(path.join(root, 'hello-widget', 'widget.json'), 'utf8'), before);
});

test('哈希不匹配时拒绝安装且不覆盖已有目录', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-install-'));
  const fixture = makeFixture(tmp, '1.0.0');
  const server = await startFileServer(fixture.pkg.zipPath);
  t.after(() => {
    server.server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const root = path.join(tmp, 'plugins');
  const badEntry = entryFor(fixture.pkg, server.port);
  badEntry.package.sha256 = 'b'.repeat(64);
  await assert.rejects(
    installer.installFromEntry({
      root,
      entry: badEntry,
      repoId: 'official',
      stagingRoot: path.join(tmp, 'staging'),
      hostApiVersion: 1,
      builtinTypes: [],
    }),
    (error) => error.code === 'download'
  );
  assert.equal(fs.existsSync(path.join(root, 'hello-widget')), false);
});
