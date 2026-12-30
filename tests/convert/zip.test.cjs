// 共享 ZIP 读取器测试：覆盖 store/deflate、各类拒绝分支、文本读取与中央目录字段。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const zip = require('../../electron/main/services/archive/zip.cjs');
const { buildZip, tempFile } = require('../helpers/zip-fixture.cjs');

// 写入临时 ZIP，并在用例结束后清理所在目录。
function makeTempFile(t, buffer) {
  const { dir, file } = tempFile(buffer);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

function makeZip(t, entries) {
  return makeTempFile(t, buildZip(entries));
}

// 把 EOCD 的中央目录大小改成 0xffffffff，模拟 zip64 标记。
function markZip64(buffer) {
  const patched = Buffer.from(buffer);
  const signature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const index = patched.lastIndexOf(signature);
  assert.notEqual(index, -1, '测试数据应包含 EOCD');
  patched.writeUInt32LE(0xffffffff, index + 12);
  return patched;
}

// 断言异步操作抛出指定 code 与中文提示。
async function assertZipError(promiseFactory, code, pattern) {
  await assert.rejects(promiseFactory, (error) => {
    assert.equal(error.code, code);
    if (pattern) assert.match(error.message, pattern);
    return true;
  });
}

test('zip：导出契约与上限常量', () => {
  assert.equal(zip.MAX_ENTRIES, 5000);
  for (const name of [
    'safeRelativePath',
    'crc32',
    'readCentralDirectory',
    'readEntry',
    'readEntryText',
    'readEntries',
  ]) {
    assert.equal(typeof zip[name], 'function', `${name} 应为函数`);
  }
  assert.equal(zip.crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(zip.safeRelativePath('a/b.txt'), path.join('a', 'b.txt'));
  assert.equal(zip.safeRelativePath('a\\b.txt'), path.join('a', 'b.txt'));
  assert.equal(zip.safeRelativePath('a/'), path.join('a'));
  assert.throws(() => zip.safeRelativePath(''), (error) => error.code === 'invalid-path');
  assert.throws(() => zip.safeRelativePath('../x'), (error) => error.code === 'invalid-path');
});

test('zip：读取 store 与 deflate 条目', async (t) => {
  const xml = '<w:document>你好</w:document>';
  const file = makeZip(t, [
    { name: 'word/document.xml', data: xml, deflate: true },
    { name: 'mimetype', data: 'application/epub+zip' },
  ]);

  const entries = await zip.readCentralDirectory(file);
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ['word/document.xml', 'mimetype'],
  );
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  assert.equal(byName.get('word/document.xml').method, 8);
  assert.equal(byName.get('mimetype').method, 0);

  assert.equal((await zip.readEntry(file, byName.get('word/document.xml'))).toString('utf8'), xml);
  assert.equal((await zip.readEntry(file, byName.get('mimetype'))).toString('utf8'), 'application/epub+zip');

  const byNames = await zip.readEntries(file, ['mimetype', 'word/document.xml']);
  assert.equal(byNames.get('mimetype').toString('utf8'), 'application/epub+zip');
  assert.equal(byNames.get('word/document.xml').toString('utf8'), xml);

  const byEntries = await zip.readEntries(file, entries);
  assert.equal(byEntries.size, 2);
  assert.equal(byEntries.get('word/document.xml').toString('utf8'), xml);
});

test('zip：CRC 错误时校验失败', async (t) => {
  const file = makeZip(t, [{ name: 'bad.bin', data: 'payload', badCrc: true }]);
  const [entry] = await zip.readCentralDirectory(file);
  await assertZipError(() => zip.readEntry(file, entry), 'crc-mismatch', /校验失败/);
});

test('zip：拒绝路径穿越条目', async (t) => {
  const file = makeZip(t, [{ name: '../evil.txt', data: 'oops' }]);
  await assertZipError(() => zip.readCentralDirectory(file), 'invalid-path', /路径穿越/);
});

test('zip：拒绝 zip64 标记', async (t) => {
  const file = makeTempFile(t, markZip64(buildZip([{ name: 'a.txt', data: 'a' }])));
  await assertZipError(() => zip.readCentralDirectory(file), 'zip64', /ZIP64/);
});

test('zip：拒绝加密条目', async (t) => {
  const file = makeZip(t, [{ name: 'secret.txt', data: 'secret', encrypted: true }]);
  await assertZipError(() => zip.readCentralDirectory(file), 'encrypted', /加密/);
});

test('zip：拒绝符号链接条目', async (t) => {
  const file = makeZip(t, [{ name: 'link', data: 'target', symlink: true }]);
  await assertZipError(() => zip.readCentralDirectory(file), 'symlink', /符号链接/);
});

test('zip：条目数超过上限被拒绝', async (t) => {
  const file = makeZip(t, [
    { name: 'a.txt', data: '1' },
    { name: 'b.txt', data: '2' },
    { name: 'c.txt', data: '3' },
  ]);
  await assertZipError(() => zip.readCentralDirectory(file, { maxEntries: 2 }), 'too-many-entries', /数量/);
});

test('zip：解压总量超过上限被拒绝', async (t) => {
  const file = makeZip(t, [
    { name: 'a.txt', data: '123456' },
    { name: 'b.txt', data: '12345678', deflate: true },
  ]);
  await assertZipError(() => zip.readCentralDirectory(file, { maxTotalBytes: 10 }), 'too-large', /体积/);
  await assertZipError(() => zip.readEntries(file, ['a.txt', 'b.txt'], { maxTotalBytes: 10 }), 'too-large', /体积/);
});

test('zip：readEntryText 按 UTF-8 返回文本', async (t) => {
  const text = '标题：miMoon 更新说明 📄';
  const file = makeZip(t, [{ name: 'doc.txt', data: text, deflate: true }]);
  const [entry] = await zip.readCentralDirectory(file);
  assert.equal(await zip.readEntryText(file, entry), text);
});

test('zip：中央目录返回完整字段与目录标记', async (t) => {
  const data = 'abc';
  const file = makeZip(t, [
    { name: 'a.txt', data },
    { name: 'folder/', directory: true },
    { name: 'b.txt', data: 'bb', deflate: true },
  ]);
  const entries = await zip.readCentralDirectory(file);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0], {
    name: 'a.txt',
    flags: 0,
    method: 0,
    crc: zip.crc32(Buffer.from(data)),
    compressedSize: 3,
    size: 3,
    localOffset: 0,
    directory: false,
  });
  assert.equal(entries[1].name, 'folder/');
  assert.equal(entries[1].directory, true);
  assert.equal(entries[1].size, 0);
  assert.equal(entries[2].method, 8);
  assert.ok(entries[2].localOffset > entries[1].localOffset, '后一个条目的本地头偏移应递增');
});
