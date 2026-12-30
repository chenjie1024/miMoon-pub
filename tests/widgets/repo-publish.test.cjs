// 发布校验与打包测试：README/版本要求、单顶层 ZIP、确定性哈希与索引合并。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const publish = require('../../electron/main/services/widget-repository/publish.cjs');
const { writeZipFile } = require('../../electron/main/services/archive/zip-write.cjs');

function makePlugin(tmp, name = 'hello-widget') {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.resolve(__dirname, '../../electron/assets/widget-plugin-template'), dir, {
    recursive: true,
  });
  return dir;
}

test('模板可以发布，包只有一个顶层目录且哈希稳定', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-publish-'));
  try {
    const dir = makePlugin(tmp);
    const report = publish.validatePublishFolder(dir, {
      hostApiVersion: 1,
      builtinTypes: [],
      publisherName: '测试',
    });
    assert.equal(report.ok, true, JSON.stringify(report.errors));
    const first = publish.buildPackage({
      folderPath: dir,
      manifest: report.manifest,
      files: report.files,
      stagingDir: path.join(tmp, 'stage-1'),
    });
    const second = publish.buildPackage({
      folderPath: dir,
      manifest: report.manifest,
      files: report.files,
      stagingDir: path.join(tmp, 'stage-2'),
    });
    assert.equal(first.sha256, second.sha256);
    const inspected = await publish.inspectZipPackage(first.zipPath, 'hello-widget');
    assert.equal(inspected.topLevel, 'hello-widget');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('缺 README、预发布版本、文件夹名不一致被拒绝', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-publish-'));
  try {
    const dir = makePlugin(tmp);
    fs.unlinkSync(path.join(dir, 'README.md'));
    const noReadme = publish.validatePublishFolder(dir, { hostApiVersion: 1, builtinTypes: [] });
    assert.equal(noReadme.ok, false);
    assert.ok(noReadme.errors.some((item) => item.code === 'readme'));

    const second = makePlugin(tmp, 'second-widget');
    const manifestPath = path.join(second, 'widget.json');
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    raw.id = 'second-widget';
    raw.version = '1.0.0-beta.1';
    fs.writeFileSync(manifestPath, JSON.stringify(raw));
    const prerelease = publish.validatePublishFolder(second, { hostApiVersion: 1, builtinTypes: [] });
    assert.equal(prerelease.ok, false);
    assert.ok(prerelease.errors.some((item) => item.code === 'version'));

    const wrongFolder = makePlugin(tmp, 'wrong-folder');
    const wrongManifest = JSON.parse(fs.readFileSync(path.join(wrongFolder, 'widget.json'), 'utf8'));
    wrongManifest.id = 'hello-widget';
    fs.writeFileSync(path.join(wrongFolder, 'widget.json'), JSON.stringify(wrongManifest));
    const mismatch = publish.validatePublishFolder(wrongFolder, { hostApiVersion: 1, builtinTypes: [] });
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.errors.some((item) => /文件夹名一致/.test(item.message)));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ZIP 顶层目录不唯一时拒绝', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-publish-'));
  try {
    const zip = path.join(tmp, 'bad.zip');
    writeZipFile(zip, [
      { name: 'a/x.html', data: 'a' },
      { name: 'b/y.html', data: 'b' },
    ]);
    await assert.rejects(publish.inspectZipPackage(zip, 'a'), /顶层/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('索引合并与版本规则', () => {
  const entry = (version, sha = 'a'.repeat(64)) => ({
    id: 'hello-widget',
    version,
    package: { sha256: sha },
    publisherId: 'p1',
  });
  assert.equal(publish.checkPublishVersion('1.0.0', null).ok, true);
  assert.equal(publish.checkPublishVersion('1.0.0', entry('1.0.0')).kind, 'same-version');
  assert.equal(publish.checkPublishVersion('1.1.0', entry('1.0.0')).ok, true);
  assert.equal(publish.checkPublishVersion('0.9.0', entry('1.0.0')).ok, false);
  const merged = publish.mergeIndexEntry(
    { schema: 1, plugins: [{ id: 'other', version: '1.0.0' }] },
    entry('1.2.0')
  );
  assert.deepEqual(merged.plugins.map((item) => item.id), ['hello-widget', 'other']);
});
