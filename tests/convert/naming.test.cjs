// 输出命名：清洗、保留名、冲突后缀与永不覆盖。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const naming = require('../../electron/main/services/convert/naming.cjs');

function withTempDir(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-naming-'));
  return Promise.resolve()
    .then(() => callback(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }));
}

test('文件名清洗：非法字符、首尾点与保留名', () => {
  assert.equal(naming.sanitizeBase('a<b>:c?.txt'), 'a b c .txt');
  assert.equal(naming.sanitizeBase('  name.  '), 'name');
  assert.equal(naming.sanitizeBase('CON'), '_CON');
  assert.equal(naming.sanitizeBase(''), 'converted');
  assert.equal(naming.sanitizeBase('a'.repeat(300)).length, 120);
  assert.equal(naming.normalizeOutputExt('.JPG'), 'jpg');
  assert.equal(naming.normalizeOutputExt('../x'), 'x');
});

test('同名输出自动加序号，绝不覆盖', async () => {
  await withTempDir(async (dir) => {
    const first = await naming.writeUniqueFile({
      dir,
      base: 'note',
      ext: 'txt',
      buffer: Buffer.from('one'),
    });
    assert.equal(path.basename(first), 'note.txt');

    const second = await naming.writeUniqueFile({
      dir,
      base: 'note',
      ext: 'txt',
      buffer: Buffer.from('two'),
    });
    assert.equal(path.basename(second), 'note (1).txt');
    assert.equal(fs.readFileSync(first, 'utf8'), 'one');
    assert.equal(fs.readFileSync(second, 'utf8'), 'two');
  });
});

test('转换同名格式时不会覆盖源文件', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'photo.png');
    fs.writeFileSync(source, 'source-bytes');
    const output = await naming.writeUniqueFile({
      dir,
      base: 'photo',
      ext: 'png',
      buffer: Buffer.from('converted-bytes'),
    });
    assert.equal(path.basename(output), 'photo (1).png');
    assert.equal(fs.readFileSync(source, 'utf8'), 'source-bytes');
  });
});

test('目录不可写时给出写失败原因', async () => {
  await withTempDir(async (dir) => {
    const missing = path.join(dir, 'missing-dir');
    await assert.rejects(
      () => naming.writeUniqueFile({ dir: missing, base: 'a', ext: 'txt', buffer: Buffer.from('x') }),
      (error) => error.code === 'write-denied'
    );
  });
});

test('超长文件名会被截断到可用路径长度', async () => {
  await withTempDir(async (dir) => {
    const output = await naming.writeUniqueFile({
      dir,
      base: 'x'.repeat(500),
      ext: 'txt',
      buffer: Buffer.from('x'),
    });
    assert.ok(path.join(dir, path.basename(output)).length <= 250);
    assert.equal(fs.readFileSync(output, 'utf8'), 'x');
  });
});
