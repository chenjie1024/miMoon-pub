// 目录复制：给出可汇报的进度，并支持中途取消。
// 安装与更新都只复制普通文件，跳过符号链接，避免把外部路径带进安装目录。

const fs = require('fs');
const path = require('path');

// Electron 的 fs 会把 app.asar 当作虚拟目录，copyFile 会报 EISDIR。
// original-fs 绕过 asar 补丁，用来按普通文件复制 .asar。
let originalFs = null;
try {
  originalFs = require('original-fs');
} catch {
  originalFs = null;
}

// 读取真实文件大小（.asar 需要绕过 asar 补丁）。
function realStat(file) {
  if (originalFs && /\.asar$/i.test(file)) return originalFs.statSync(file);
  return fs.statSync(file);
}

// 复制单个文件；.asar 走 original-fs，其余走异步复制。
async function copyOne(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  if (originalFs && /\.asar$/i.test(source)) {
    originalFs.copyFileSync(source, destination);
    return;
  }
  await fs.promises.copyFile(source, destination);
}

// 递归收集源目录中的普通文件与子目录。
function collectFiles(root) {
  const files = [];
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
      if (!entry.isFile()) continue;
      let size = 0;
      try {
        size = realStat(full).size;
      } catch {
        size = 0;
      }
      files.push({ absolute: full, relative: path.relative(root, full), size });
    }
  };
  walk(root);
  return files;
}

// 把源目录完整复制到目标目录；onProgress 接收 0–1 的比例。
async function copyDirectory(source, destination, options = {}) {
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : null;
  const files = collectFiles(source);
  const total = files.reduce((sum, file) => sum + file.size, 0) || 1;
  let copied = 0;
  let lastReport = 0;

  fs.mkdirSync(destination, { recursive: true });

  for (const file of files) {
    if (shouldCancel && shouldCancel()) {
      const error = new Error('安装已取消');
      error.code = 'cancelled';
      throw error;
    }
    const target = path.join(destination, file.relative);
    await copyOne(file.absolute, target);
    copied += file.size;

    if (onProgress) {
      const now = Date.now();
      const ratio = Math.min(1, copied / total);
      if (now - lastReport >= 60 || copied >= total) {
        lastReport = now;
        onProgress(ratio, file.relative);
      }
    }
  }

  if (onProgress) onProgress(1, '');
  return { files: files.length, bytes: copied };
}

// 把源目录顶层、目标目录中不存在的条目复制过去。
// 用于更新时保留旧安装目录里的使用声明等额外文件。
function copyMissingEntries(source, destination) {
  if (!fs.existsSync(source)) return [];
  let sourceEntries = [];
  let targetEntries = [];
  try {
    sourceEntries = fs.readdirSync(source, { withFileTypes: true });
    targetEntries = new Set(fs.readdirSync(destination));
  } catch {
    return [];
  }
  const copied = [];
  for (const entry of sourceEntries) {
    if (entry.isSymbolicLink()) continue;
    if (targetEntries.has(entry.name)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    try {
      fs.cpSync(from, to, { recursive: true, force: true });
      copied.push(entry.name);
    } catch {
      // 额外文件复制失败不应中断更新主流程。
    }
  }
  return copied;
}

// 删除目录；带重试，避免杀软/资源管理器短暂占用。
function removeDirectory(dir, options = {}) {
  const retries = Number.isFinite(options.retries) ? options.retries : 8;
  const delay = Number.isFinite(options.delay) ? options.delay : 250;
  // 删除 .old/.failed 目录时也可能含 app.asar，必须走 original-fs，避免 asar 补丁报错。
  const deleteFs = originalFs || fs;
  for (let index = 0; index <= retries; index += 1) {
    try {
      deleteFs.rmSync(dir, { recursive: true, force: true, maxRetries: 1 });
      return true;
    } catch {
      if (index === retries) return false;
      const until = Date.now() + delay;
      while (Date.now() < until) {
        // 同步等待少量时间，保持本模块不引入异步重试状态。
      }
    }
  }
  return false;
}

module.exports = {
  collectFiles,
  copyDirectory,
  copyMissingEntries,
  removeDirectory,
};
