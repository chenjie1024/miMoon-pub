const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { extractZip } = require('../../electron/main/services/updater/zip.cjs');

// 生成一个最小 ZIP（store 或 deflate，可注入错误 CRC）。
function buildZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data || '');
    const compressed = entry.deflate ? zlib.deflateRawSync(data) : data;
    const method = entry.deflate ? 8 : 0;
    const crc = (zlib.crc32(data) >>> 0) + (entry.badCrc ? 1 : 0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, compressed);

    const item = Buffer.alloc(46);
    item.writeUInt32LE(0x02014b50, 0);
    item.writeUInt16LE(20, 4);
    item.writeUInt16LE(20, 6);
    item.writeUInt16LE(0, 8);
    item.writeUInt16LE(method, 10);
    item.writeUInt32LE(crc, 16);
    item.writeUInt32LE(compressed.length, 20);
    item.writeUInt32LE(data.length, 24);
    item.writeUInt16LE(name.length, 28);
    item.writeUInt32LE(offset, 42);
    central.push(item, name);

    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function tempFile(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-zip-'));
  const file = path.join(dir, 'test.zip');
  fs.writeFileSync(file, buffer);
  return { dir, file };
}

test('zip：解压 store 与 deflate 条目', async () => {
  const zip = buildZip([
    { name: 'miMoon.exe', data: 'exe' },
    { name: 'resources/app.asar', data: 'asar-content', deflate: true },
  ]);
  const { dir, file } = tempFile(zip);
  const output = path.join(dir, 'out');
  const result = await extractZip(file, output);
  assert.equal(result.installedSize, 3 + 12);
  assert.equal(fs.readFileSync(path.join(output, 'miMoon.exe'), 'utf8'), 'exe');
  assert.equal(fs.readFileSync(path.join(output, 'resources', 'app.asar'), 'utf8'), 'asar-content');
});

test('zip：拒绝路径穿越', async () => {
  const zip = buildZip([{ name: '../evil.txt', data: 'oops' }]);
  const { dir, file } = tempFile(zip);
  await assert.rejects(() => extractZip(file, path.join(dir, 'out')), /路径穿越/);
});

test('zip：拒绝 CRC 错误', async () => {
  const zip = buildZip([{ name: 'miMoon.exe', data: 'exe', badCrc: true }]);
  const { dir, file } = tempFile(zip);
  await assert.rejects(() => extractZip(file, path.join(dir, 'out')), /校验失败/);
});
