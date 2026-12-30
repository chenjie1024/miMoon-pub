// 录屏列表：文件名白名单、路径逃逸拦截、列表排序以及重命名/删除行为。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  recordingName,
  recordingPath,
  listRecordings,
  renameRecording,
  removeRecording,
} = require('../electron/main/services/recording-library.cjs');

test('录屏文件名只保留单个 .webm 后缀，拦截非法字符与 Windows 保留名', () => {
  assert.equal(recordingName('周末录屏'), '周末录屏.webm');
  assert.equal(recordingName('  周末录屏.WEBM  '), '周末录屏.webm');
  assert.equal(recordingName(''), '');
  assert.equal(recordingName('   '), '');
  assert.equal(recordingName('.hidden'), '');
  assert.equal(recordingName('a/b'), '');
  assert.equal(recordingName('a\\b'), '');
  assert.equal(recordingName('a:b'), '');
  assert.equal(recordingName('trailing.'), '');
  assert.equal(recordingName('con'), '');
  assert.equal(recordingName('COM1'), '');
  assert.equal(recordingName('x'.repeat(121)), '');
});

test('录屏路径拒绝目录穿越，列表忽略临时文件与非视频文件并按时间倒序', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-library-'));
  try {
    assert.equal(recordingPath(dir, '../outside.webm'), null);
    assert.equal(recordingPath(dir, 'a/b.webm'), null);
    assert.equal(recordingPath(dir, '.webm'), null);
    const first = path.join(dir, 'first.webm');
    const second = path.join(dir, 'second.webm');
    fs.writeFileSync(first, 'first');
    fs.writeFileSync(second, 'second');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a video');
    fs.writeFileSync(path.join(dir, '.mimoon-temp.webm'), 'hidden');
    fs.mkdirSync(path.join(dir, 'folder.webm'));
    fs.utimesSync(first, new Date(1000), new Date(1000));
    fs.utimesSync(second, new Date(2000), new Date(2000));

    const list = await listRecordings(dir);
    assert.deepEqual(list.map((item) => item.name), ['second.webm', 'first.webm']);
    assert.equal(list[0].size, 6);
    assert.match(list[0].url, /^file:/);
    assert.deepEqual(await listRecordings(path.join(dir, 'absent')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('录屏可重命名与删除，重名、缺失与非法名称返回明确提示', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-recording-library-'));
  try {
    fs.writeFileSync(path.join(dir, 'old.webm'), 'old');
    fs.writeFileSync(path.join(dir, 'exists.webm'), 'exists');
    const renamed = await renameRecording(dir, 'old.webm', '新名字');
    assert.equal(renamed.ok, true);
    assert.equal(renamed.entry.name, '新名字.webm');
    assert.equal(fs.readFileSync(path.join(dir, '新名字.webm'), 'utf8'), 'old');
    assert.equal(fs.existsSync(path.join(dir, 'old.webm')), false);
    assert.equal((await renameRecording(dir, '新名字.webm', 'exists')).ok, false);
    assert.equal((await renameRecording(dir, '新名字.webm', '')).ok, false);
    assert.equal((await renameRecording(dir, 'missing.webm', 'x')).ok, false);
    assert.equal((await renameRecording(dir, 'exists.webm', 'exists.webm')).ok, true);
    assert.equal((await removeRecording(dir, '新名字.webm')).ok, true);
    assert.equal(fs.existsSync(path.join(dir, '新名字.webm')), false);
    assert.equal((await removeRecording(dir, '新名字.webm')).ok, false);
    assert.equal((await removeRecording(dir, '../outside.webm')).ok, false);
    assert.equal((await removeRecording(dir, 'exists.webm')).ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});
