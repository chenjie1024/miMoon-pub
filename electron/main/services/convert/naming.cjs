// 输出命名：清洗文件名、避开 Windows 保留名、用独占创建保证永不覆盖已有文件。
// 转换只写新文件；失败时删除自己创建的那个文件，不碰用户原文件。

const fs = require('fs');
const path = require('path');

const MAX_ATTEMPTS = 1000;
const MAX_PATH_CHARS = 250;
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
// 文件名里不能出现的字符；控制字符也一并清掉。
const INVALID_CHARS = /[\u0000-\u001f<>:"/\\|?*]/g;

// 清洗文件名主体：去非法字符、去首尾点/空格、避开保留名、控制长度。
function sanitizeBase(value) {
  let base = String(value == null ? '' : value)
    .replace(INVALID_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '');
  if (!base) base = 'converted';
  if (RESERVED_NAME.test(base)) base = '_' + base;
  return base.slice(0, 120);
}

// 扩展名只允许字母数字，避免把用户输入拼进输出路径。
function normalizeOutputExt(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12);
}

// 保证完整路径不超过 Windows 常见上限；超长时优先截断文件名主体。
function fitBase(dir, base, ext) {
  let safe = base;
  const suffix = `.${ext}`;
  while (safe.length > 1 && path.join(dir, safe + suffix).length > MAX_PATH_CHARS) {
    safe = safe.slice(0, -1);
  }
  return safe || 'converted';
}

// 返回第 index 个候选文件名（0 为原名）。
function candidateName(base, ext, index) {
  return index === 0 ? `${base}.${ext}` : `${base} (${index}).${ext}`;
}

// 独占写入：EEXIST 时换下一个序号，其它写入错误清理后抛出。
async function writeUniqueFile({ dir, base, ext, buffer, fsImpl = fs }) {
  const targetDir = path.resolve(String(dir || ''));
  const outputExt = normalizeOutputExt(ext);
  if (!outputExt) {
    const error = new Error('目标格式无效');
    error.code = 'invalid-target';
    throw error;
  }
  const safeBase = fitBase(targetDir, sanitizeBase(base), outputExt);
  for (let index = 0; index < MAX_ATTEMPTS; index += 1) {
    const name = candidateName(safeBase, outputExt, index);
    const target = path.join(targetDir, name);
    let handle = null;
    try {
      handle = await fsImpl.promises.open(target, 'wx');
    } catch (error) {
      if (error && error.code === 'EEXIST') continue;
      const failure = new Error(`无法写入 ${name}，请检查目录权限`);
      failure.code = 'write-denied';
      failure.cause = error;
      throw failure;
    }
    try {
      await handle.writeFile(buffer);
      await handle.close();
      return target;
    } catch (error) {
      try {
        await handle.close();
      } catch {
        // 关闭失败时仍尝试删除半成品。
      }
      try {
        await fsImpl.promises.unlink(target);
      } catch {
        // 删除失败不影响把错误报给用户。
      }
      const failure = new Error(`写入 ${name} 失败，请检查磁盘空间`);
      failure.code = 'write-failed';
      failure.cause = error;
      throw failure;
    }
  }
  const failure = new Error('同名文件过多，请更换输出目录或文件名');
  failure.code = 'too-many-conflicts';
  throw failure;
}

module.exports = {
  MAX_ATTEMPTS,
  sanitizeBase,
  normalizeOutputExt,
  candidateName,
  writeUniqueFile,
};
