const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// 录屏文件名是用户可以改的：只保留单个 .webm 后缀，并拦截 Windows 保留字符/设备名。
const INVALID_NAME = /[<>:"/\\|?*\u0000-\u001f]/;
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function recordingName(input) {
  let base = typeof input === 'string' ? input.trim() : '';
  if (/\.webm$/i.test(base)) base = base.slice(0, -5).trim();
  if (
    !base ||
    base.length > 120 ||
    base.startsWith('.') ||
    /[. ]$/.test(base) ||
    INVALID_NAME.test(base) ||
    RESERVED_NAME.test(base)
  ) {
    return '';
  }
  return base + '.webm';
}

// 列表里的名称来自磁盘，必须原样核对路径，不能接受任何目录分隔符或穿越片段。
function recordingPath(directory, name) {
  if (typeof directory !== 'string' || !directory) return null;
  if (
    typeof name !== 'string' ||
    !name ||
    name !== path.basename(name) ||
    !/\.webm$/i.test(name) ||
    name.startsWith('.') ||
    INVALID_NAME.test(name) ||
    RESERVED_NAME.test(name)
  ) {
    return null;
  }
  const root = path.resolve(directory);
  const target = path.resolve(root, name);
  return path.dirname(target) === root ? target : null;
}

async function describe(directory, name) {
  const target = recordingPath(directory, name);
  if (!target) return null;
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return null;
    return {
      name,
      size: stat.size,
      time: stat.mtimeMs,
      url: pathToFileURL(target).href,
    };
  } catch {
    return null;
  }
}

async function listRecordings(directory) {
  if (typeof directory !== 'string' || !directory) return [];
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const list = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.') || !/\.webm$/i.test(entry.name)) continue;
    const item = await describe(directory, entry.name);
    if (item) list.push(item);
  }
  return list.sort((a, b) => b.time - a.time || a.name.localeCompare(b.name));
}

async function renameRecording(directory, name, nextName) {
  const from = recordingPath(directory, name);
  if (!from) return { ok: false, error: '文件名无效' };
  const targetName = recordingName(nextName);
  if (!targetName) return { ok: false, error: '文件名无效，请换一个名称' };
  try {
    const stat = await fs.stat(from);
    if (!stat.isFile()) return { ok: false, error: '录屏文件不存在' };
  } catch {
    return { ok: false, error: '录屏文件不存在' };
  }
  if (targetName === name) {
    const item = await describe(directory, name);
    return item ? { ok: true, entry: item } : { ok: false, error: '录屏文件不存在' };
  }
  const to = recordingPath(directory, targetName);
  if (!to) return { ok: false, error: '文件名无效，请换一个名称' };
  if (targetName.toLowerCase() !== name.toLowerCase()) {
    try {
      await fs.stat(to);
      return { ok: false, error: '已存在同名录屏，请换一个名称' };
    } catch {
      // 目标不存在：继续重命名。
    }
  }
  try {
    await fs.rename(from, to);
  } catch (error) {
    if (error.code === 'ENOENT') return { ok: false, error: '录屏文件不存在' };
    return { ok: false, error: '重命名失败，请检查文件是否被占用' };
  }
  const item = await describe(directory, targetName);
  return item ? { ok: true, entry: item } : { ok: true };
}

async function removeRecording(directory, name) {
  const target = recordingPath(directory, name);
  if (!target) return { ok: false, error: '文件名无效' };
  try {
    await fs.rm(target);
    return { ok: true };
  } catch (error) {
    if (error.code === 'ENOENT') return { ok: false, error: '录屏文件不存在' };
    return { ok: false, error: '删除失败，请检查文件是否被占用' };
  }
}

module.exports = {
  recordingName,
  recordingPath,
  listRecordings,
  renameRecording,
  removeRecording,
};
