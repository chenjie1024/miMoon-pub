// 安装目录校验：路径规范化、真实可写性探测、失败原因分类与磁盘枚举。
// 判定原则：不按盘符、系统目录或中文路径写死限制；只要当前进程能在目标父目录建目录就允许安装。
// 安装时会在目标旁边创建 "<dir>.install-<时间戳>" 暂存目录再改名，所以只需要“能建文件夹”，
// 不能用“写临时文件”来探测——C 盘根等位置的 ACL 允许建文件夹但不允许建文件。

const fs = require('fs');
const path = require('path');
const { localAppData, localDataDir, appDataDir } = require('../runtime/paths.cjs');

// 暂存目录会在安装目录后面追加 ".install-<13 位时间戳>"，卸载与更新脚本还是 PowerShell 5.1，
// 对 MAX_PATH 要留足余量：超过提示线给警告，超过上限直接拒绝，避免复制到一半才失败。
const WARN_PATH_LENGTH = 150;
const MAX_PATH_LENGTH = 190;

// Windows 目录名非法字符与保留设备名；盘符后的冒号单独处理。
const INVALID_CHARS = /[<>:"|?*\u0000-\u001f]/;
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// 默认按用户安装位置，与旧 NSIS 安装器的默认目录保持一致。
function defaultInstallDir() {
  return path.join(localAppData(), 'Programs', 'miMoon');
}

// 判断 child 是否位于 parent 之内（含相等）。
function isSubPath(parent, child) {
  if (!parent || !child) return false;
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// 判断两个路径是否指向同一位置。
function isSamePath(left, right) {
  if (!left || !right) return false;
  const normalize = (value) =>
    path
      .resolve(String(value))
      .replace(/[\\/]+$/, '')
      .toLowerCase();
  return normalize(left) === normalize(right);
}

// 找到最近一个已经存在的祖先目录，用于磁盘与权限探测。
function nearestExistingDir(target) {
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

// 路径所在的卷根（盘符根或 UNC 共享根）。
function driveRootOf(dir) {
  const value = path.resolve(String(dir || ''));
  return path.parse(value).root;
}

// 卷根是否存在：盘符不存在或移动磁盘未接入时，后续 mkdir 只会抛 ENOENT，无法区分原因。
function driveReady(dir) {
  const root = driveRootOf(dir);
  return Boolean(root) && fs.existsSync(root);
}

// 读取磁盘可用空间（字节）；无法读取时返回 null。
function freeSpace(dir) {
  try {
    const stat = fs.statfsSync(nearestExistingDir(dir));
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return null;
  }
}

// 展开 %NAME% 形式的环境变量；未知变量保持原样，交给后续路径校验报错。
function expandEnvironment(value) {
  return String(value).replace(/%([^%]+)%/g, (match, name) => {
    const wanted = String(name).trim().toLowerCase();
    const key = Object.keys(process.env).find((item) => item.toLowerCase() === wanted);
    return key ? String(process.env[key]) : match;
  });
}

// 去掉首尾成对的引号（含中文引号）：用户常从聊天记录里连引号一起复制路径。
function stripQuotes(value) {
  const pairs = [
    ['"', '"'],
    ["'", "'"],
    ['“', '”'],
    ['‘', '’'],
    ['「', '」'],
  ];
  let text = String(value).trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [open, close] of pairs) {
      if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
        text = text.slice(1, -1).trim();
        changed = true;
      }
    }
  }
  return text;
}

// 去掉多余的 \\?\ 长路径前缀：后续统一按普通绝对路径处理，界面展示也更干净。
function stripLongPathPrefix(value) {
  const text = String(value);
  if (/^\\\\\?\\UNC\\/i.test(text)) return `\\\\${text.slice(8)}`;
  if (/^\\\\\?\\/i.test(text)) return text.slice(4);
  return text;
}

// 去掉末尾多余的分隔符，但保留盘符根（C:\）自身的反斜杠。
function stripTrailingSeparators(value) {
  const root = path.parse(value).root;
  let out = value;
  while (out.length > root.length && /[\\/]$/.test(out)) out = out.slice(0, -1);
  return out;
}

// 把用户输入整理成绝对路径；不合法时返回稳定错误码，方便界面逐条提示。
function normalizeInstallDir(input) {
  const raw = typeof input === 'string' ? input : '';
  const text = stripLongPathPrefix(stripQuotes(expandEnvironment(raw)));
  if (!text) return { code: 'empty', message: '请选择安装目录' };
  if (!path.isAbsolute(text)) {
    return { code: 'relative', message: '请输入完整路径，例如 D:\\miMoon' };
  }
  const resolved = stripTrailingSeparators(path.resolve(text));
  if (path.parse(resolved).root === resolved) {
    return {
      dir: resolved,
      code: 'root',
      message: '不能直接安装到磁盘根目录',
      hint: '请在盘符后加一层文件夹，例如 D:\\miMoon。',
    };
  }
  const withoutDrive = resolved.replace(/^[a-zA-Z]:/, '');
  if (INVALID_CHARS.test(withoutDrive)) {
    return {
      dir: resolved,
      code: 'invalid-path',
      message: '路径中不能包含 < > : " | ? * 等字符',
    };
  }
  const segments = withoutDrive.split(/[\\/]+/).filter(Boolean);
  if (segments.some((segment) => RESERVED_NAMES.test(segment))) {
    return {
      dir: resolved,
      code: 'invalid-path',
      message: '路径中使用了 Windows 保留名称（如 CON、NUL）',
    };
  }
  if (resolved.length > MAX_PATH_LENGTH) {
    return {
      dir: resolved,
      code: 'path-too-long',
      message: `安装路径过长（${resolved.length} 个字符，建议 ${WARN_PATH_LENGTH} 个字符以内）`,
      hint: '请换一个层级更浅、名字更短的文件夹。',
    };
  }
  return { dir: resolved };
}

// 系统目录只用于给出更准确的提示，不再作为硬限制。
function systemRoots() {
  const keys = ['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData'];
  const roots = [];
  for (const key of keys) {
    const value = process.env[key];
    if (value) roots.push(value);
  }
  return roots;
}

// 判断目录是否落在系统目录下：仅用于“需要管理员权限”“自动更新要提权”这类提示。
function isUnderSystemDir(dir) {
  const value = path.resolve(String(dir || ''));
  if (systemRoots().some((root) => isSubPath(root, value))) return true;
  // 其它盘上的同名系统目录（Windows / Program Files / ProgramData）同样按系统目录提示。
  return /^[a-z]:[\\/](windows|program files( \(x86\))?|programdata)([\\/]|$)/i.test(value);
}

// 检查路径上已存在的每一级父目录是否都是文件夹；中间有一段是文件时提前给出明确提示。
function findFileSegment(dir) {
  const value = path.resolve(String(dir || ''));
  const root = path.parse(value).root;
  const chain = [];
  let current = path.dirname(value);
  while (current && current !== root) {
    chain.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const candidate = chain[index];
    try {
      if (!fs.existsSync(candidate)) continue;
      if (!fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      // 读不到状态时交给后续写入探测判断。
    }
  }
  return '';
}

// 探测父目录能否创建目录：安装时会在目标旁边建暂存目录并改名，只需要“能建文件夹”。
// 不要改成写文件探测，否则 C 盘根等位置会被误判成没有写入权限。
function probeDirectoryWritable(dir) {
  const parent = path.dirname(path.resolve(String(dir || '')));
  const probe = path.join(
    parent,
    `.mimoon-probe-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );
  try {
    // 已存在的父目录不要再 mkdir：Windows 对卷根执行 CreateDirectory 会返回 EPERM，
    // 递归 mkdir("C:\\") 会误判失败；父目录缺失时才需要创建。
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
    fs.mkdirSync(probe);
    fs.rmSync(probe, { recursive: true, force: true });
    return { ok: true };
  } catch (error) {
    try {
      fs.rmSync(probe, { recursive: true, force: true });
    } catch {
      // 探测目录可能根本没建出来。
    }
    return { ok: false, error };
  }
}

// 把底层 fs 错误翻译成界面能区分的错误码：盘符不存在、需要管理员、只读、空间不足等。
function classifyFsError(error, dir) {
  const code = String((error && error.code) || '').toUpperCase();
  const detail = String((error && error.message) || '')
    .replace(/^[A-Z]+:\s*/, '')
    .trim();
  const target = String(dir || '');
  const root = driveRootOf(target);
  const writableHint =
    '请选择当前用户可写的文件夹；若开启了 Windows 安全中心的“受控文件夹访问”，需要把 miMoon 加入允许列表。';
  if ((code === 'ENOENT' || code === 'ENOTFOUND') && !driveReady(target)) {
    return {
      code: 'no-drive',
      message: `找不到 ${root || '目标'} 磁盘`,
      hint: '请确认该磁盘已连接（移动硬盘 / U 盘要先接入），或换一个安装位置。',
    };
  }
  if (code === 'EACCES' || code === 'EPERM') {
    if (isUnderSystemDir(target)) {
      return {
        code: 'need-admin',
        message: '没有写入权限：该位置需要管理员权限',
        hint: '右键安装程序 → 以管理员身份运行；或改选用户文件夹（例如 D:\\miMoon）。',
      };
    }
    return {
      code: 'not-writable',
      message: '没有写入权限，请换一个目录',
      hint: writableHint,
    };
  }
  if (code === 'EROFS') {
    return { code: 'read-only', message: '该位置是只读磁盘，无法写入', hint: '请换一个可写磁盘。' };
  }
  if (code === 'ENOTDIR') {
    return {
      code: 'invalid-path',
      message: '路径中间有一段是文件，不是文件夹',
      hint: '请检查路径中的每一级文件夹是否存在。',
    };
  }
  if (code === 'ENOSPC') {
    return {
      code: 'no-space',
      message: '磁盘剩余空间不足',
      hint: '请清理磁盘后重试，或换一个剩余空间更大的位置。',
    };
  }
  if (code === 'ENAMETOOLONG') {
    return {
      code: 'path-too-long',
      message: '安装路径过长，系统无法创建目录',
      hint: '请换一个层级更浅、名字更短的文件夹。',
    };
  }
  if (code === 'EINVAL' || code === 'EILSEQ') {
    return {
      code: 'invalid-path',
      message: detail ? `路径不可用：${detail}` : '路径不可用，请检查文件夹名',
      hint: '避免使用 < > : " | ? * 等字符，也不要使用 CON、NUL 等保留名称。',
    };
  }
  if (code === 'EBUSY') {
    return {
      code: 'target-locked',
      message: `目标目录被占用${detail ? `：${detail}` : ''}`,
      hint: '请关闭资源管理器窗口或占用该目录的程序后重试。',
    };
  }
  return {
    code: 'not-writable',
    message: `没有写入权限${detail ? `（${detail}）` : ''}`,
    hint: writableHint,
  };
}

// 安装位置相关的警告：不阻断安装，只在界面提示风险。
function installWarnings(dir) {
  const warnings = [];
  if (isUnderSystemDir(dir)) {
    warnings.push('系统目录需要管理员权限才能写入；安装后自动更新可能要求再次以管理员身份运行安装程序。');
  }
  if (/^\\\\/.test(dir) && !/^\\\\\?\\/.test(dir)) {
    warnings.push('网络位置：快捷方式与自动更新可能不可用，Windows 也可能拦截从网络运行的 exe。');
  }
  if (dir.length > WARN_PATH_LENGTH) {
    warnings.push(`安装路径较长（${dir.length} 个字符），建议保持在 ${WARN_PATH_LENGTH} 个字符以内。`);
  }
  return warnings;
}

// 列出本机存在的磁盘及可用空间；安装向导用它展示“可以装到哪些盘”。
function listDrives() {
  if (process.platform !== 'win32') return [];
  const drives = [];
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZAB') {
    const root = `${letter}:\\`;
    try {
      if (!fs.existsSync(root)) continue;
    } catch {
      continue;
    }
    const free = freeSpace(root);
    drives.push({ root, free: Number.isFinite(free) ? free : null, freeText: formatBytes(free || 0) });
  }
  return drives;
}

// 校验安装目录，返回结构化结果而不是直接抛错，方便界面逐条提示。
function validateInstallDir(dir, options = {}) {
  const normalized = normalizeInstallDir(dir);
  if (normalized.code) {
    return {
      ok: false,
      code: normalized.code,
      message: normalized.message,
      hint: normalized.hint || '',
      dir: normalized.dir || '',
    };
  }
  const resolved = normalized.dir;

  if (isSubPath(appDataDir(), resolved)) {
    return {
      ok: false,
      code: 'appdata',
      message: '不能安装到用户数据目录（任务与设置保存在这里）',
      hint: `请换一个文件夹，例如 ${defaultInstallDir()}。`,
      dir: resolved,
    };
  }
  if (isSubPath(localDataDir(), resolved)) {
    return {
      ok: false,
      code: 'cachedir',
      message: '不能安装到 miMoon 的缓存目录（卸载时会一起删除）',
      hint: '请换一个独立文件夹，例如 D:\\miMoon。',
      dir: resolved,
    };
  }

  const sourceDir = options.sourceDir ? path.resolve(options.sourceDir) : '';
  if (sourceDir && !isSamePath(sourceDir, resolved)) {
    if (isSubPath(sourceDir, resolved)) {
      return {
        ok: false,
        code: 'nested',
        message: '安装目录不能位于解压目录内部',
        dir: resolved,
      };
    }
    if (isSubPath(resolved, sourceDir)) {
      return {
        ok: false,
        code: 'nested',
        message: '安装目录不能包含解压目录',
        dir: resolved,
      };
    }
  }

  if (!driveReady(resolved)) {
    return {
      ok: false,
      code: 'no-drive',
      message: `找不到 ${driveRootOf(resolved)} 磁盘`,
      hint: '请确认该磁盘已连接（移动硬盘 / U 盘要先接入），或换一个安装位置。',
      dir: resolved,
    };
  }

  // Windows 对“父路径是文件”只返回 ENOENT，会误导成没有权限；这里先明确区分。
  if (findFileSegment(resolved)) {
    return {
      ok: false,
      code: 'invalid-path',
      message: '路径中间有一段是文件，不是文件夹',
      hint: '请检查路径中的每一级文件夹是否存在。',
      dir: resolved,
    };
  }

  const probe = probeDirectoryWritable(resolved);
  if (!probe.ok) {
    const info = classifyFsError(probe.error, resolved);
    return { ok: false, code: info.code, message: info.message, hint: info.hint, dir: resolved };
  }

  let exists = false;
  try {
    exists = fs.existsSync(resolved);
  } catch {
    exists = false;
  }
  if (exists) {
    let isDirectory = false;
    try {
      isDirectory = fs.statSync(resolved).isDirectory();
    } catch {
      isDirectory = false;
    }
    if (!isDirectory) {
      return {
        ok: false,
        code: 'not-directory',
        message: '目标位置不是文件夹',
        hint: '请换一个文件夹路径，或先把同名文件改名。',
        dir: resolved,
      };
    }
  }

  const entries = [];
  let entriesReadable = true;
  if (exists) {
    try {
      entries.push(...fs.readdirSync(resolved));
    } catch {
      // 没有读取权限时仍允许安装（改名会把内容移入备份），只是无法判断是不是 miMoon 目录。
      entriesReadable = false;
    }
  }
  const looksLikeApp =
    entriesReadable &&
    (entries.length === 0 ||
      entries.includes('miMoon.exe') ||
      entries.some((name) => /^Uninstall.*\.exe$/i.test(name)) ||
      entries.includes('resources'));
  const free = freeSpace(resolved);
  const warnings = installWarnings(resolved);
  if (!entriesReadable) {
    warnings.push('无法读取该文件夹的内容；继续安装会把现有内容移入备份目录。');
  }

  return {
    ok: true,
    dir: resolved,
    exists,
    empty: entriesReadable && entries.length === 0,
    unknown: !looksLikeApp,
    entries,
    free: Number.isFinite(free) ? free : null,
    freeText: formatBytes(free || 0),
    warnings,
  };
}

// 递归统计目录大小，用于安装与卸载展示。
function directorySize(dir) {
  let total = 0;
  let files = 0;
  const walk = (current) => {
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      try {
        total += fs.statSync(full).size;
        files += 1;
      } catch {
        // 单个文件读取失败不影响整体统计。
      }
    }
  };
  walk(dir);
  return { bytes: total, files };
}

// 把字节数格式化为界面用的短文本。
function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size >= 100 || index === 0 ? Math.round(size) : size.toFixed(1)} ${units[index]}`;
}

module.exports = {
  defaultInstallDir,
  normalizeInstallDir,
  isSubPath,
  isSamePath,
  nearestExistingDir,
  driveRootOf,
  driveReady,
  isUnderSystemDir,
  probeDirectoryWritable,
  classifyFsError,
  freeSpace,
  listDrives,
  validateInstallDir,
  directorySize,
  formatBytes,
};
