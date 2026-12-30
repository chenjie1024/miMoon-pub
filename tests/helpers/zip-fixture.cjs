// 测试用 ZIP 构造器：生成最小可读的 store / deflate 压缩包。
// 仅用于读取器测试，不追求写出生产级 ZIP；支持路径、目录条目与错误注入。

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

// CRC32：优先用内置实现，旧运行时回退到位运算版本。
function crc32(buffer) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer) >>> 0;
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// entries:
//   name        条目名（目录条目以 / 结尾或 directory:true）
//   data        string | Buffer
//   deflate     是否 deflate 压缩（method=8）
//   directory   是否目录条目
//   badCrc      写入错误 CRC（用于校验失败测试）
//   encrypted   置加密标志位
//   symlink     用 Unix 属性标记符号链接
//   method      显式指定压缩方式，覆盖 deflate 推断
//   flags       直接指定通用标志位
function buildZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(String(entry.name), 'utf8');
    const directory = entry.directory === true || String(entry.name).endsWith('/');
    const data = directory ? Buffer.alloc(0) : Buffer.from(entry.data === undefined ? '' : entry.data);
    const method = entry.method !== undefined ? entry.method : entry.deflate ? 8 : 0;
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = (crc32(data) + (entry.badCrc ? 1 : 0)) >>> 0;
    const flags = entry.flags !== undefined ? entry.flags : entry.encrypted ? 0x0001 : 0;
    const versionMadeBy = entry.versionMadeBy !== undefined ? entry.versionMadeBy : entry.symlink ? (3 << 8) | 20 : 20;
    const externalAttributes = entry.externalAttributes !== undefined
      ? entry.externalAttributes >>> 0
      : entry.symlink
        ? (0xa1ff << 16) >>> 0
        : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);

    const item = Buffer.alloc(46);
    item.writeUInt32LE(0x02014b50, 0);
    item.writeUInt16LE(versionMadeBy, 4);
    item.writeUInt16LE(20, 6);
    item.writeUInt16LE(flags, 8);
    item.writeUInt16LE(method, 10);
    item.writeUInt32LE(crc, 16);
    item.writeUInt32LE(compressed.length, 20);
    item.writeUInt32LE(data.length, 24);
    item.writeUInt16LE(name.length, 28);
    item.writeUInt32LE(externalAttributes, 38);
    item.writeUInt32LE(offset, 42);

    locals.push(local, name, compressed);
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

// 写入系统临时目录，返回 { dir, file }；调用方负责删除 dir。
function tempFile(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-zip-'));
  const file = path.join(dir, 'test.zip');
  fs.writeFileSync(file, buffer);
  return { dir, file };
}

module.exports = {
  buildZip,
  tempFile,
};
