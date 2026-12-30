// 在线插件安装/预览/删除：下载、校验、解压、安全扫描与原子替换。
// 不写数据库、不广播窗口；安装记录与广播由 service/主进程编排。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { downloadPackage } = require('../updater/download.cjs');
const { extractZip } = require('../updater/zip.cjs');
const { PLUGIN_ID } = require('../widget-plugins/manifest.cjs');
const { inspectZipPackage, readExtractedManifest, collectPluginFiles } = require('./publish.cjs');
const { scanPluginDirectory } = require('./security.cjs');

const TRASH_DIR = '.trash';
const TRASH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function installError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

function safePluginId(value) {
  const id = String(value == null ? '' : value).trim();
  if (!PLUGIN_ID.test(id)) throw installError('invalid-id', '插件 id 不合法');
  return id;
}

// 删除/替换前确认真实路径在插件根内，避免符号链接或拼接越界。
function safeTarget(root, id) {
  const rootPath = path.resolve(root);
  const target = path.resolve(rootPath, safePluginId(id));
  const relative = path.relative(rootPath, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw installError('invalid-path', '插件路径越界');
  }
  return { rootPath, target };
}

function removeDir(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch {
    // 删除失败留给下次清理；不影响主流程。
  }
}

// 把现有目录移到 .trash 备份；返回备份路径或空。
function backupExisting(rootPath, id) {
  const { target } = safeTarget(rootPath, id);
  if (!fs.existsSync(target)) return '';
  const trash = path.join(rootPath, TRASH_DIR);
  fs.mkdirSync(trash, { recursive: true });
  const backup = path.join(trash, `${id}-${Date.now()}`);
  fs.renameSync(target, backup);
  return backup;
}

function restoreBackup(backup, target) {
  if (!backup || !fs.existsSync(backup)) return;
  try {
    if (fs.existsSync(target)) removeDir(target);
    fs.renameSync(backup, target);
  } catch (error) {
    console.error('restore widget plugin backup failed', error);
  }
}

function createWorkDir(stagingRoot) {
  fs.mkdirSync(stagingRoot, { recursive: true });
  return path.join(stagingRoot, crypto.randomUUID());
}

// 下载并校验一个索引条目；返回解压后的插件目录与清单。
async function preparePackage(options = {}) {
  const entry = options.entry;
  if (!entry || !entry.id || !entry.package) throw installError('invalid-entry', '插件索引条目不完整');
  const id = safePluginId(entry.id);
  const workDir = createWorkDir(options.stagingRoot);
  const zipPath = path.join(workDir, 'plugin.zip');
  const unpackDir = path.join(workDir, 'unpack');
  try {
    try {
      await downloadPackage({
        urls: [entry.package.url],
        destination: zipPath,
        size: entry.package.size,
        sha256: entry.package.sha256,
        fetchImpl: options.fetchImpl,
        stallMs: options.stallMs,
        onProgress: (progress) => {
          if (typeof options.onProgress === 'function') {
            options.onProgress({ stage: 'download', received: progress.received, total: progress.total });
          }
        },
      });
    } catch (error) {
      throw installError('download', '插件包下载失败或校验不通过', { cause: error });
    }
    await inspectZipPackage(zipPath, id);
    if (typeof options.onProgress === 'function') {
      options.onProgress({ stage: 'extract', received: 0, total: 0 });
    }
    await extractZip(zipPath, unpackDir);
    const pluginDir = path.join(unpackDir, id);
    if (!fs.existsSync(pluginDir) || !fs.statSync(pluginDir).isDirectory()) {
      throw installError('invalid-structure', '插件包缺少顶层插件文件夹');
    }
    const top = fs.readdirSync(unpackDir);
    if (top.length !== 1 || top[0] !== id) {
      throw installError('invalid-structure', '插件包必须只有一个顶层插件文件夹');
    }
    const manifest = readExtractedManifest(pluginDir, id, {
      hostApiVersion: options.hostApiVersion,
      builtinTypes: options.builtinTypes,
    });
    // 下载包不要求 README，但文件名/路径/扩展名规则与发布一致。
    const collected = collectPluginFiles(pluginDir);
    if (collected.errors.length) {
      throw installError('unsafe-plugin', '插件包包含不允许的文件路径或类型', {
        findings: collected.errors,
      });
    }
    const scan = scanPluginDirectory(pluginDir);
    if (scan.errors.length) {
      throw installError('unsafe-plugin', '插件未通过安全校验', { findings: scan.errors });
    }
    return { id, workDir, pluginDir, manifest, scan };
  } catch (error) {
    removeDir(workDir);
    throw error;
  }
}

// 安装（或切换来源/覆盖本地）：成功返回 manifest 与备份路径。
async function installFromEntry(options = {}) {
  const root = path.resolve(String(options.root || ''));
  const entry = options.entry;
  const id = safePluginId(entry && entry.id);
  const existingInstall = options.existingInstall || null;
  if (!existingInstall && fs.existsSync(path.join(root, id)) && options.overwriteLocal !== true) {
    throw installError('local-conflict', '已存在同名本地插件，需要确认覆盖');
  }
  if (existingInstall && existingInstall.repoId && existingInstall.repoId !== options.repoId && options.switchSource !== true) {
    throw installError('source-conflict', '该插件已从另一个组件库安装，需要确认切换来源');
  }

  const prepared = await preparePackage({
    entry,
    stagingRoot: options.stagingRoot,
    fetchImpl: options.fetchImpl,
    stallMs: options.stallMs,
    hostApiVersion: options.hostApiVersion,
    builtinTypes: options.builtinTypes,
    onProgress: options.onProgress,
  });
  const target = path.join(root, id);
  let backup = '';
  try {
    fs.mkdirSync(root, { recursive: true });
    backup = backupExisting(root, id);
    fs.renameSync(prepared.pluginDir, target);
    if (typeof options.onProgress === 'function') {
      options.onProgress({ stage: 'install', received: 0, total: 0 });
    }
    removeDir(prepared.workDir);
    return { ok: true, id, manifest: prepared.manifest, pluginDir: target, backup };
  } catch (error) {
    restoreBackup(backup, target);
    removeDir(prepared.workDir);
    throw installError('install-failed', '写入插件目录失败', { cause: error });
  }
}

// 预览：解压到独立缓存目录，不写插件根、不写安装记录。
async function previewFromEntry(options = {}) {
  const root = path.resolve(String(options.previewRoot || ''));
  const entry = options.entry;
  const id = safePluginId(entry && entry.id);
  const repoId = String(options.repoId || 'official').replace(/[^a-z0-9-]/gi, '') || 'official';
  const prepared = await preparePackage({
    entry,
    stagingRoot: options.stagingRoot,
    fetchImpl: options.fetchImpl,
    stallMs: options.stallMs,
    hostApiVersion: options.hostApiVersion,
    builtinTypes: options.builtinTypes,
    onProgress: options.onProgress,
  });
  const target = path.join(root, `${repoId}--${id}`);
  try {
    fs.mkdirSync(root, { recursive: true });
    removeDir(target);
    fs.renameSync(prepared.pluginDir, target);
    removeDir(prepared.workDir);
    return { ok: true, id, repoId, manifest: prepared.manifest, root: target, scan: prepared.scan };
  } catch (error) {
    removeDir(prepared.workDir);
    throw installError('preview-failed', '写入预览缓存失败', { cause: error });
  }
}

// 删除插件目录：先移到 .trash，再尽力清空；返回备份路径。
function deletePlugin(options = {}) {
  const root = path.resolve(String(options.root || ''));
  const id = safePluginId(options.id);
  const { target } = safeTarget(root, id);
  if (!fs.existsSync(target)) return { ok: false, error: 'missing' };
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) return { ok: false, error: 'symlink' };
    const backup = backupExisting(root, id);
    removeDir(backup);
    return { ok: true, id, backup };
  } catch (error) {
    return { ok: false, error: 'delete-failed', message: String((error && error.message) || error) };
  }
}

// 启动清理：清空暂存/预览，删除超过 7 天的 .trash 备份。
function cleanup(options = {}) {
  const stagingRoot = String(options.stagingRoot || '');
  const previewRoot = String(options.previewRoot || '');
  const root = String(options.root || '');
  if (stagingRoot) removeDir(stagingRoot);
  if (previewRoot) removeDir(previewRoot);
  if (!root) return;
  const trash = path.join(root, TRASH_DIR);
  if (!fs.existsSync(trash)) return;
  const now = Date.now();
  let entries = [];
  try {
    entries = fs.readdirSync(trash, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(trash, entry.name);
    try {
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) {
        fs.unlinkSync(full);
        continue;
      }
      if (stat.isDirectory() && now - stat.mtimeMs > TRASH_TTL_MS) {
        removeDir(full);
      }
    } catch {
      // 单条清理失败不影响其他备份。
    }
  }
}

module.exports = {
  TRASH_DIR,
  TRASH_TTL_MS,
  safePluginId,
  preparePackage,
  installFromEntry,
  previewFromEntry,
  deletePlugin,
  cleanup,
};
