// 通用 ZIP 写入器：给在线组件仓库打插件包用。
// 只写 store / deflate，条目按名称排序、固定 1980 时间戳，保证同一文件夹生成稳定哈希。
// 读取仍走 archive/zip.cjs；这里不解析 ZIP。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { crc32 } = require('./zip.cjs');

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
const VERSION_NEEDED = 20;
const UTF8_FLAG = 0x0800;
// 1980-01-01 00:00:00，DOS 日期/时间的最小合法值。
const DOS_TIME = 0;
const DOS_DATE = 33;
const MAX_ENTRIES = 200;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;

// 统一构造带 code 的错误，调用方按 code 转成中文提示。
function zipWriteError(code, message) {
  return Object.assign(new Error(message), { code });
}

// ZIP 内部路径只允许正斜杠与安全分段；返回规范化文本。
function normalizeEntryName(name) {
  const text = String(name == null ? '' : name).replace(/\\/g, '/');
  if (!text || text.length > 255 || text.includes('\0')) {
    throw zipWriteError('invalid-name', 'ZIP 条目名不合法');
  }
  if (text.startsWith('/') || /^[a-zA-Z]:/.test(text)) {
    throw zipWriteError('invalid-name', 'ZIP 条目名不能是绝对路径');
  }
  const parts = text.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw zipWriteError('invalid-name', 'ZIP 条目名不能包含空段或 ..');
  }
  return parts.join('/');
}

// 写入单个缓冲区到指定位置；调用方保证长度正确。
function writeUInt32(buffer, offset, value) {
  buffer.writeUInt32LE(value >>> 0, offset);
}

// 把条目拼成完整 ZIP Buffer；返回 { buffer, entries }。
function buildZipBuffer(entries) {
  const list = Array.from(entries || []);
  if (!list.length) throw zipWriteError('empty', 'ZIP 至少需要一个文件');
  if (list.length > MAX_ENTRIES) throw zipWriteError('too-many', `ZIP 最多 ${MAX_ENTRIES} 个文件`);

  const seen = new Set();
  const prepared = [];
  let totalBytes = 0;
  for (const raw of list) {
    const name = normalizeEntryName(raw && raw.name);
    if (seen.has(name)) throw zipWriteError('duplicate', `ZIP 条目重复：${name}`);
    seen.add(name);
    const data = Buffer.isBuffer(raw && raw.data) ? raw.data : Buffer.from(raw && raw.data ? raw.data : '');
    if (data.length > MAX_FILE_BYTES) {
      throw zipWriteError('too-large', `ZIP 单文件超过 1MB：${name}`);
    }
    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_BYTES) throw zipWriteError('too-large', 'ZIP 总大小超过 5MB');
    prepared.push({ name, data });
  }
  prepared.sort((left, right) => left.name.localeCompare(right.name));

  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of prepared) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    let method = 8;
    let payload = zlib.deflateRawSync(entry.data, { level: 9 });
    if (payload.length >= entry.data.length) {
      method = 0;
      payload = entry.data;
    }

    const local = Buffer.alloc(30);
    writeUInt32(local, 0, LOCAL_SIGNATURE);
    local.writeUInt16LE(VERSION_NEEDED, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    writeUInt32(local, 14, crc);
    writeUInt32(local, 18, payload.length);
    writeUInt32(local, 22, entry.data.length);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    writeUInt32(central, 0, CENTRAL_SIGNATURE);
    central.writeUInt16LE(VERSION_NEEDED, 4);
    central.writeUInt16LE(VERSION_NEEDED, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    writeUInt32(central, 16, crc);
    writeUInt32(central, 20, payload.length);
    writeUInt32(central, 24, entry.data.length);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    writeUInt32(central, 38, 0);
    writeUInt32(central, 42, offset);

    localParts.push(local, nameBytes, payload);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + payload.length;
  }

  const centralOffset = offset;
  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  writeUInt32(eocd, 0, EOCD_SIGNATURE);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(prepared.length, 8);
  eocd.writeUInt16LE(prepared.length, 10);
  writeUInt32(eocd, 12, centralBuffer.length);
  writeUInt32(eocd, 16, centralOffset);
  eocd.writeUInt16LE(0, 20);

  return {
    buffer: Buffer.concat([...localParts, centralBuffer, eocd]),
    entries: prepared.map((entry) => ({ name: entry.name, size: entry.data.length })),
  };
}

// 写 ZIP 文件；先写 .part 再 rename，避免打包失败留下半截文件。
function writeZipFile(zipPath, entries) {
  const { buffer, entries: written } = buildZipBuffer(entries);
  const target = path.resolve(String(zipPath || ''));
  if (!target) throw zipWriteError('path', 'ZIP 输出路径为空');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const part = `${target}.part`;
  try {
    fs.writeFileSync(part, buffer);
    fs.renameSync(part, target);
  } catch (error) {
    try {
      fs.unlinkSync(part);
    } catch {
      // 清理失败不覆盖原始错误。
    }
    throw error;
  }
  return { path: target, size: buffer.length, entries: written };
}

module.exports = {
  MAX_ENTRIES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  normalizeEntryName,
  buildZipBuffer,
  writeZipFile,
};
