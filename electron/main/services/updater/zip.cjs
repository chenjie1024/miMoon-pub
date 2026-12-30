// 更新包 ZIP 解压：ZIP 解析与单条目解压已抽到 services/archive/zip.cjs。
// 本文件保留 updater 原有的公开导出与“更新包”措辞，避免提权切换等调用方受影响。

const fs = require('fs');
const path = require('path');

const archive = require('../archive/zip.cjs');

// Electron 的 fs 会把任何 .asar 路径当成虚拟目录；更新包里恰好有 resources/app.asar，
// 直接用 fs.writeFile 会抛 “Invalid package”。写盘必须绕过 asar 补丁。
let writeFs = fs;
try {
  writeFs = require('original-fs');
} catch {
  writeFs = fs;
}
const writePromises = writeFs.promises || null;

async function makeDirectory(dir) {
  if (writePromises && writePromises.mkdir) await writePromises.mkdir(dir, { recursive: true });
  else writeFs.mkdirSync(dir, { recursive: true });
}

async function writeFileRaw(file, data) {
  if (writePromises && writePromises.writeFile) await writePromises.writeFile(file, data);
  else writeFs.writeFileSync(file, data);
}

const MAX_ENTRIES = archive.MAX_ENTRIES;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;

// 共享模块使用通用 ZIP 文案；updater 对外继续返回旧的中文提示。
const LEGACY_MESSAGES = {
  'not-zip': '不是有效的 ZIP 文件',
  truncated: 'ZIP 文件被截断',
  zip64: '不支持 ZIP64 更新包',
  'too-many-entries': '更新包文件数量异常',
  'corrupt-central': 'ZIP 中央目录损坏',
  encrypted: '不支持加密的更新包',
  'unsupported-method': '更新包使用了不支持的压缩方式',
  symlink: '更新包包含符号链接',
  'corrupt-entry': 'ZIP 条目损坏',
  'inflate-failed': 'ZIP 条目解压失败',
  'crc-mismatch': 'ZIP 条目校验失败',
  'too-large': '更新包解压后体积异常',
};

// 把共享模块的错误转回 updater 旧提示；未收录的 code 原样抛出。
function legacyError(error) {
  if (!error || typeof error.code !== 'string') return error;
  let message = LEGACY_MESSAGES[error.code];
  if (error.code === 'invalid-path') {
    const reason = error.reason === 'absolute' ? '绝对路径' : error.reason === 'traversal' ? '路径穿越' : '空文件名';
    message = `更新包包含${reason}`;
  }
  if (!message || message === error.message) return error;
  const wrapped = new Error(message);
  wrapped.code = error.code;
  wrapped.cause = error;
  return wrapped;
}

// 沿用原语义：返回安全相对路径或 null，非法时抛错。
function safeRelativePath(name) {
  try {
    return archive.safeRelativePath(name);
  } catch (error) {
    throw legacyError(error);
  }
}

// 读取更新包中央目录；条目元数据结构由共享模块定义。
async function readCentralDirectory(zipPath) {
  try {
    return await archive.readCentralDirectory(zipPath, {
      maxEntries: MAX_ENTRIES,
      // 总量校验留给 extractZip，保持“先比对清单大小、再判断上限”的旧顺序。
      maxTotalBytes: Infinity,
    });
  } catch (error) {
    throw legacyError(error);
  }
}

// 解压整个 ZIP 到目标目录。
// options: { expectedInstalledSize, onProgress, shouldCancel }
async function extractZip(zipPath, destination, options = {}) {
  const entries = await readCentralDirectory(zipPath);
  const files = entries.filter((entry) => !entry.directory);
  const installedSize = files.reduce((sum, entry) => sum + entry.size, 0);
  if (options.expectedInstalledSize && installedSize !== options.expectedInstalledSize) {
    throw Object.assign(new Error('更新包解压大小与清单不一致'), { code: 'size-mismatch' });
  }
  if (installedSize > MAX_TOTAL_BYTES) {
    throw Object.assign(new Error('更新包解压后体积异常'), { code: 'too-large' });
  }

  const root = path.resolve(destination);
  let processed = 0;
  await makeDirectory(root);
  for (const entry of entries) {
    const relative = safeRelativePath(entry.name);
    if (!relative) continue;
    const target = path.join(root, relative);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
      throw Object.assign(new Error('更新包条目越界'), { code: 'invalid-path' });
    }
    if (entry.directory) {
      await makeDirectory(target);
      continue;
    }
    if (options.shouldCancel && options.shouldCancel()) {
      throw Object.assign(new Error('更新已取消'), { code: 'cancelled' });
    }

    // 共享模块按条目打开/读取并解压，内部 finally 关闭句柄。
    let content;
    try {
      content = await archive.readEntry(zipPath, entry);
    } catch (error) {
      throw legacyError(error);
    }

    await makeDirectory(path.dirname(target));
    await writeFileRaw(target, content);
    processed += content.length;
    if (typeof options.onProgress === 'function') {
      options.onProgress({ processed, total: installedSize });
    }
  }
  return { files: files.length, installedSize };
}

module.exports = {
  MAX_ENTRIES,
  crc32: archive.crc32,
  safeRelativePath,
  readCentralDirectory,
  extractZip,
};
