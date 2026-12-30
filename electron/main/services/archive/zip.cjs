// 通用 ZIP 只读解析器：updater 与格式转换（DOCX/XLSX/PPTX/EPUB）共用。
// - 支持 store / deflate，以中央目录的大小为准（兼容 data descriptor）
// - 拒绝 zip64、加密、符号链接与路径穿越
// - 中央目录读入内存，条目数据按需 open/read（含 local header），不整包 readFile
// 不写 ZIP；写入能力不属于本模块。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ENTRIES = 5000;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

// CRC32 回退实现（Node 22+ 提供 zlib.crc32，旧运行时用查表实现）。
let crcTable = null;

function crc32Fallback(buffer) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      }
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = crcTable[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// 计算 CRC32。
function crc32(buffer) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buffer) >>> 0;
  return crc32Fallback(buffer);
}

// 统一构造带 code 的错误，调用方按 code 分支处理；message 固定为中文。
function zipError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

// 限制值缺省或非法时回退到默认；允许 Infinity（内部按需关闭整包上限）。
function resolveLimit(value, fallback) {
  return typeof value === 'number' && value >= 0 ? value : fallback;
}

// 把 ZIP 内条目名转换为安全的相对路径；非法时抛 code=invalid-path。
// 语义与 updater 原实现一致：返回 path.sep 分隔的相对路径，或 null。
function safeRelativePath(name) {
  const normalized = String(name || '').replace(/\\/g, '/');
  if (!normalized || normalized.includes('\u0000')) {
    throw zipError('invalid-path', 'ZIP 包含空文件名', { reason: 'empty' });
  }
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw zipError('invalid-path', 'ZIP 包含绝对路径', { reason: 'absolute' });
  }
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length) return null;
  if (parts.some((part) => part === '.' || part === '..')) {
    throw zipError('invalid-path', 'ZIP 包含路径穿越', { reason: 'traversal' });
  }
  return parts.join(path.sep);
}

// 在指定位置读取固定长度；读不满即视为截断。
async function readAt(handle, length, position) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  if (bytesRead !== length) {
    throw zipError('truncated', 'ZIP 文件被截断');
  }
  return buffer;
}

// 条目级读取：截断归入 corrupt-entry，避免泄露底层细节。
async function readEntryAt(handle, length, position) {
  try {
    return await readAt(handle, length, position);
  } catch (error) {
    if (error && error.code === 'truncated') {
      throw zipError('corrupt-entry', 'ZIP 条目损坏');
    }
    throw error;
  }
}

// 从文件尾部查找 EOCD。
async function readEocd(handle, fileSize) {
  if (fileSize < 22) {
    throw zipError('not-zip', '不是有效的 ZIP 文件');
  }
  const tailSize = Math.min(fileSize, 65557);
  const tail = await readAt(handle, tailSize, fileSize - tailSize);
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (tail.readUInt32LE(index) !== EOCD_SIGNATURE) continue;
    const commentLength = tail.readUInt16LE(index + 20);
    if (index + 22 + commentLength > tail.length) continue;
    const entries = tail.readUInt16LE(index + 10);
    const centralSize = tail.readUInt32LE(index + 12);
    const centralOffset = tail.readUInt32LE(index + 16);
    if (entries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw zipError('zip64', '不支持 ZIP64 格式');
    }
    return { entries, centralSize, centralOffset };
  }
  throw zipError('not-zip', '不是有效的 ZIP 文件');
}

// 在已打开的句柄上解析中央目录；maxTotalBytes 限制所有文件条目的声明解压总量。
async function readCentralDirectoryFromHandle(handle, fileSize, options) {
  const maxEntries = resolveLimit(options.maxEntries, MAX_ENTRIES);
  const maxTotalBytes = resolveLimit(options.maxTotalBytes, MAX_TOTAL_BYTES);
  const eocd = await readEocd(handle, fileSize);
  if (eocd.entries > maxEntries) {
    throw zipError('too-many-entries', 'ZIP 条目数量超出限制');
  }
  // 先做范围检查，避免按伪造的 centralSize 分配超大内存。
  if (eocd.centralOffset + eocd.centralSize > fileSize) {
    throw zipError('truncated', 'ZIP 文件被截断');
  }
  const directory = eocd.centralSize
    ? await readAt(handle, eocd.centralSize, eocd.centralOffset)
    : Buffer.alloc(0);
  const entries = [];
  let declaredTotal = 0;
  let offset = 0;
  for (let index = 0; index < eocd.entries; index += 1) {
    if (offset + 46 > directory.length || directory.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw zipError('corrupt-central', 'ZIP 中央目录损坏');
    }
    const versionMadeBy = directory.readUInt16LE(offset + 4);
    const flags = directory.readUInt16LE(offset + 8);
    const method = directory.readUInt16LE(offset + 10);
    const crc = directory.readUInt32LE(offset + 16);
    const compressedSize = directory.readUInt32LE(offset + 20);
    const size = directory.readUInt32LE(offset + 24);
    const nameLength = directory.readUInt16LE(offset + 28);
    const extraLength = directory.readUInt16LE(offset + 30);
    const commentLength = directory.readUInt16LE(offset + 32);
    const externalAttributes = directory.readUInt32LE(offset + 38);
    const localOffset = directory.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    const entryEnd = nameEnd + extraLength + commentLength;
    if (entryEnd > directory.length) {
      throw zipError('corrupt-central', 'ZIP 中央目录损坏');
    }
    const name = directory.toString('utf8', nameStart, nameEnd);

    if (flags & 0x0001) {
      throw zipError('encrypted', '不支持加密的 ZIP 条目');
    }
    if (method !== 0 && method !== 8) {
      throw zipError('unsupported-method', 'ZIP 使用了不支持的压缩方式');
    }
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      throw zipError('zip64', '不支持 ZIP64 格式');
    }
    const hostSystem = versionMadeBy >> 8;
    if (hostSystem === 3 && ((externalAttributes >>> 16) & 0xf000) === 0xa000) {
      throw zipError('symlink', 'ZIP 包含符号链接');
    }
    // 中央目录阶段就拒绝危险路径，避免调用方漏做校验；仅校验，不改变条目名。
    safeRelativePath(name);

    const directoryEntry = name.endsWith('/');
    if (!directoryEntry) {
      declaredTotal += size;
      if (declaredTotal > maxTotalBytes) {
        throw zipError('too-large', 'ZIP 解压后体积超出限制');
      }
    }
    entries.push({
      name,
      flags,
      method,
      crc: crc >>> 0,
      compressedSize,
      size,
      localOffset,
      directory: directoryEntry,
    });
    offset = entryEnd;
  }
  return entries;
}

// 解析中央目录：返回条目元数据数组，不解压数据。
// options: { maxEntries = 5000, maxTotalBytes = 2GB }
async function readCentralDirectory(zipPath, options = {}) {
  const handle = await fs.promises.open(zipPath, 'r');
  try {
    const stat = await handle.stat();
    return await readCentralDirectoryFromHandle(handle, stat.size, options);
  } finally {
    await handle.close();
  }
}

// 读取单个条目并解压，校验解压大小与 CRC；返回 Buffer。
// 错误 code：corrupt-entry / inflate-failed / crc-mismatch。
async function readEntryFromHandle(handle, entry) {
  if (!entry || typeof entry !== 'object') {
    throw zipError('corrupt-entry', 'ZIP 条目损坏');
  }
  if (!Number.isInteger(entry.localOffset) || entry.localOffset < 0) {
    throw zipError('corrupt-entry', 'ZIP 条目损坏');
  }
  if (entry.flags & 0x0001) {
    throw zipError('encrypted', '不支持加密的 ZIP 条目');
  }
  if (entry.method !== 0 && entry.method !== 8) {
    throw zipError('unsupported-method', 'ZIP 条目使用了不支持的压缩方式');
  }

  const localHeader = await readEntryAt(handle, 30, entry.localOffset);
  if (localHeader.readUInt32LE(0) !== LOCAL_SIGNATURE) {
    throw zipError('corrupt-entry', 'ZIP 条目损坏');
  }
  const nameLength = localHeader.readUInt16LE(26);
  const extraLength = localHeader.readUInt16LE(28);
  const dataOffset = entry.localOffset + 30 + nameLength + extraLength;
  const compressedSize = entry.compressedSize;
  if (!Number.isInteger(compressedSize) || compressedSize < 0) {
    throw zipError('corrupt-entry', 'ZIP 条目损坏');
  }

  // 先确认压缩数据落在文件范围内，避免为伪造的超大 compressedSize 分配内存。
  const stat = await handle.stat();
  if (dataOffset + compressedSize > stat.size) {
    throw zipError('corrupt-entry', 'ZIP 条目损坏');
  }

  const compressed = compressedSize
    ? await readEntryAt(handle, compressedSize, dataOffset)
    : Buffer.alloc(0);
  let content;
  if (entry.method === 8) {
    try {
      content = zlib.inflateRawSync(compressed);
    } catch {
      throw zipError('inflate-failed', 'ZIP 条目解压失败');
    }
  } else {
    content = compressed;
  }
  if (content.length !== entry.size || crc32(content) !== (entry.crc >>> 0)) {
    throw zipError('crc-mismatch', 'ZIP 条目校验失败');
  }
  return content;
}

// 读取单个条目并解压，校验 size 与 CRC；按需打开文件，finally 关闭句柄。
async function readEntry(zipPath, entry) {
  const handle = await fs.promises.open(zipPath, 'r');
  try {
    return await readEntryFromHandle(handle, entry);
  } finally {
    await handle.close();
  }
}

// 读取单个条目并按 UTF-8 解码为文本。
async function readEntryText(zipPath, entry) {
  const content = await readEntry(zipPath, entry);
  return content.toString('utf8');
}

// 批量读取条目：entries 可以是条目名数组、中央目录条目数组，或两者混合。
// 返回 Map<name, Buffer>；本次解压累计大小超过 maxTotalBytes 时抛 code=too-large。
async function readEntries(zipPath, entries, options = {}) {
  const requested = Array.isArray(entries) ? entries : [];
  const maxTotalBytes = resolveLimit(options.maxTotalBytes, MAX_TOTAL_BYTES);
  const handle = await fs.promises.open(zipPath, 'r');
  try {
    // 只有按名字读取时才需要中央目录；整包声明体积不限制本次子集读取。
    let directoryByName = null;
    if (requested.some((item) => typeof item === 'string')) {
      const stat = await handle.stat();
      const directory = await readCentralDirectoryFromHandle(handle, stat.size, {
        maxEntries: options.maxEntries,
        maxTotalBytes: Infinity,
      });
      directoryByName = new Map(directory.map((entry) => [entry.name, entry]));
    }
    const selected = requested.map((item) => {
      if (typeof item !== 'string') return item;
      const entry = directoryByName.get(item);
      if (!entry) {
        throw zipError('entry-not-found', `ZIP 中未找到条目：${item}`);
      }
      return entry;
    });

    let declaredTotal = 0;
    for (const entry of selected) {
      declaredTotal += Number(entry && entry.size) || 0;
    }
    if (declaredTotal > maxTotalBytes) {
      throw zipError('too-large', 'ZIP 解压后体积超出限制');
    }

    const result = new Map();
    let total = 0;
    for (const entry of selected) {
      const content = await readEntryFromHandle(handle, entry);
      total += content.length;
      if (total > maxTotalBytes) {
        throw zipError('too-large', 'ZIP 解压后体积超出限制');
      }
      result.set(entry.name, content);
    }
    return result;
  } finally {
    await handle.close();
  }
}

module.exports = {
  MAX_ENTRIES,
  safeRelativePath,
  crc32,
  readCentralDirectory,
  readEntry,
  readEntryText,
  readEntries,
};
