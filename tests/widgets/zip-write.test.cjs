// ZIP 写入器测试：与共享读取器往返、确定性输出、路径与重复条目拒绝。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { writeZipFile, buildZipBuffer } = require('../../electron/main/services/archive/zip-write.cjs');
const archive = require('../../electron/main/services/archive/zip.cjs');

test('写入的 ZIP 可被共享读取器读取', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-zipw-'));
  try {
    const zip = path.join(dir, 'a.zip');
    writeZipFile(zip, [
      { name: 'hello-widget/board.html', data: '<html>hi</html>' },
      { name: 'hello-widget/app.js', data: 'console.log(1);' },
    ]);
    const entries = await archive.readCentralDirectory(zip);
    assert.deepEqual(
      entries.map((entry) => entry.name).sort(),
      ['hello-widget/app.js', 'hello-widget/board.html']
    );
    const map = await archive.readEntries(zip, ['hello-widget/board.html']);
    assert.equal(map.get('hello-widget/board.html').toString('utf8'), '<html>hi</html>');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('同一组条目生成完全相同的 ZIP', () => {
  const entries = [
    { name: 'b.txt', data: 'b' },
    { name: 'a.txt', data: 'a' },
  ];
  const first = buildZipBuffer(entries).buffer;
  const second = buildZipBuffer(entries.slice().reverse()).buffer;
  assert.ok(first.equals(second));
});

test('拒绝重复条目、绝对路径与路径穿越', () => {
  assert.throws(
    () => buildZipBuffer([{ name: 'a.txt', data: 'a' }, { name: 'a.txt', data: 'b' }]),
    /重复/
  );
  assert.throws(() => buildZipBuffer([{ name: '/a.txt', data: 'a' }]), /绝对路径/);
  assert.throws(() => buildZipBuffer([{ name: 'a/../b.txt', data: 'a' }]), /\.\./);
});
