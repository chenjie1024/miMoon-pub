// 在线插件发布：文件夹校验、发布要求、确定性 ZIP 打包、ZIP 结构检查与索引条目生成。
// 只读写文件，不碰窗口、网络与数据库；发布编排在 service.cjs。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const archive = require('../archive/zip.cjs');
const { writeZipFile } = require('../archive/zip-write.cjs');
const {
  MAX_PLUGIN_FILES,
  MAX_PLUGIN_BYTES,
  MAX_PLUGIN_FILE_BYTES,
  MAX_ICON_BYTES,
  sanitizePluginManifest,
  validatePluginAssets,
} = require('../widget-plugins/manifest.cjs');
const { ALLOWED_EXTENSIONS, scanPluginDirectory } = require('./security.cjs');
const semver = require('../updater/semver.cjs');

const MANIFEST_FILE = 'widget.json';
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_README_BYTES = 20 * 1024;
const MAX_PREVIEW_BYTES = 1024 * 1024;
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_TOTAL_BYTES = 5 * 1024 * 1024;
const README_FILE = 'README.md';
const PREVIEW_NAMES = ['preview.png', 'preview.jpg', 'preview.jpeg', 'preview.webp', 'preview.svg'];
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

function text(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function publishError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

// 读取清单文本，拒绝 BOM 干扰与超大文件。
function readManifestText(filePath) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
    throw publishError('manifest', 'widget.json 不存在或超过 64KB');
  }
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

// 检查单个相对路径：ASCII、安全分段、非 Windows 保留名、无隐藏文件。
function checkRelativePath(relative) {
  const value = String(relative == null ? '' : relative).replace(/\\/g, '/');
  if (!value || value.includes('\0') || value.length > 255) {
    return '文件路径不合法';
  }
  const parts = value.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return '文件路径不能包含空段或 ..';
    if (!/^[A-Za-z0-9._-]+$/.test(part)) return `文件名只允许 ASCII 字母数字与 ._-：${part}`;
    if (part.startsWith('.')) return `不允许隐藏文件：${part}`;
    if (WINDOWS_RESERVED.test(part)) return `不允许 Windows 保留名：${part}`;
    if (/[. ]$/.test(part)) return `文件名不能以点或空格结尾：${part}`;
  }
  return '';
}

// 递归收集文件；符号链接、隐藏目录、node_modules/.git 直接判错。
function collectPluginFiles(root) {
  const files = [];
  const errors = [];
  let totalBytes = 0;
  const rootReal = fs.realpathSync(path.resolve(root));
  // 目录联接 / 符号链接都可能把文件指到选中文件夹之外，这里按真实路径再卡一次。
  function insideRoot(full) {
    try {
      const real = fs.realpathSync(full);
      const relative = path.relative(rootReal, real);
      return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
    } catch {
      return false;
    }
  }
  function walk(dir, prefix) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      errors.push({ code: 'read-failed', file: prefix || '', message: `无法读取目录：${error.message}` });
      return;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        errors.push({ code: 'symlink', file: relative, message: '不允许符号链接' });
        continue;
      }
      if (!insideRoot(full)) {
        errors.push({ code: 'outside-root', file: relative, message: '文件或目录指向插件文件夹之外' });
        continue;
      }
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git') {
          errors.push({ code: 'forbidden-dir', file: relative, message: `不允许目录：${entry.name}` });
          continue;
        }
        walk(full, relative);
        continue;
      }
      if (!entry.isFile()) continue;
      const pathError = checkRelativePath(relative);
      if (pathError) {
        errors.push({ code: 'invalid-name', file: relative, message: pathError });
        continue;
      }
      const ext = path.extname(relative).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        errors.push({ code: 'unsupported-file', file: relative, message: `不支持的文件类型：${ext || '无扩展名'}` });
        continue;
      }
      const stat = fs.statSync(full);
      if (stat.size > MAX_PLUGIN_FILE_BYTES) {
        errors.push({ code: 'too-large', file: relative, message: '单个文件超过 1MB' });
        continue;
      }
      totalBytes += stat.size;
      files.push({ relative, absolute: full, size: stat.size, ext });
      if (files.length > MAX_PLUGIN_FILES) {
        errors.push({ code: 'too-many-files', file: relative, message: `插件文件数超过 ${MAX_PLUGIN_FILES}` });
        break;
      }
      if (totalBytes > MAX_PLUGIN_BYTES) {
        errors.push({ code: 'too-large', file: relative, message: '插件总大小超过 5MB' });
        break;
      }
    }
  }
  walk(path.resolve(root), '');
  return { files, errors, totalBytes };
}

// 在根目录查找 README（大小写不敏感）与 preview 图片。
function findRootFile(files, name) {
  return files.find((file) => file.relative.toLowerCase() === name.toLowerCase()) || null;
}

function findPreview(files) {
  for (const name of PREVIEW_NAMES) {
    const file = files.find((entry) => entry.relative.toLowerCase() === name);
    if (file) return file;
  }
  return null;
}

// 发布校验：清单 + 资产 + 发布必填 + 安全扫描。
function validatePublishFolder(folderPath, options = {}) {
  const errors = [];
  const warnings = [];
  const folder = path.resolve(String(folderPath || ''));
  let folderName = '';
  try {
    const stat = fs.statSync(folder);
    if (!stat.isDirectory()) {
      return { ok: false, errors: [{ code: 'not-directory', file: '', message: '请选择插件文件夹' }], warnings };
    }
    folderName = path.basename(folder);
  } catch (error) {
    return { ok: false, errors: [{ code: 'missing-folder', file: '', message: `无法读取文件夹：${error.message}` }], warnings };
  }

  const collected = collectPluginFiles(folder);
  errors.push(...collected.errors);
  const readme = findRootFile(collected.files, README_FILE);
  const preview = findPreview(collected.files);

  let manifest = null;
  try {
    const raw = JSON.parse(readManifestText(path.join(folder, MANIFEST_FILE)));
    manifest = sanitizePluginManifest(raw, folderName, {
      hostApiVersion: options.hostApiVersion,
      builtinTypes: options.builtinTypes,
    });
  } catch (error) {
    errors.push({ code: 'manifest', file: MANIFEST_FILE, message: String((error && error.message) || error) });
  }

  if (manifest) {
    if (!semver.valid(manifest.version)) {
      errors.push({ code: 'version', file: MANIFEST_FILE, message: '发布版本必须是 x.y.z（不能带预发布后缀）' });
    }
    if (!manifest.description) {
      errors.push({ code: 'description', file: MANIFEST_FILE, message: '发布插件必须填写 description' });
    }
    if (!manifest.author && !options.publisherName) {
      errors.push({ code: 'author', file: MANIFEST_FILE, message: '发布插件必须填写 author 或发布者名称' });
    }
    if (manifest.id.startsWith('preview--')) {
      errors.push({ code: 'id', file: MANIFEST_FILE, message: 'id 不能以 preview-- 开头' });
    }
    try {
      validatePluginAssets(folder, manifest);
    } catch (error) {
      errors.push({ code: 'assets', file: '', message: String((error && error.message) || error) });
    }
    if (!readme) {
      errors.push({ code: 'readme', file: README_FILE, message: '插件根目录必须有 README.md' });
    } else if (readme.size > MAX_README_BYTES) {
      errors.push({ code: 'readme', file: README_FILE, message: 'README.md 不能超过 20KB' });
    } else if (readme.size === 0) {
      errors.push({ code: 'readme', file: README_FILE, message: 'README.md 不能为空' });
    }
    if (preview && preview.size > MAX_PREVIEW_BYTES) {
      errors.push({ code: 'preview', file: preview.relative, message: '预览图不能超过 1MB' });
    }
    if (manifest.icon) {
      const icon = collected.files.find((file) => file.relative === manifest.icon);
      if (icon && icon.size > MAX_ICON_BYTES) {
        errors.push({ code: 'icon', file: manifest.icon, message: '图标不能超过 64KB' });
      }
    }
  }

  const scan = scanPluginDirectory(folder);
  errors.push(...scan.errors);
  warnings.push(...scan.warnings);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    manifest,
    folder,
    folderName,
    files: collected.files,
    totalBytes: collected.totalBytes,
    readmePath: readme ? readme.absolute : '',
    previewPath: preview ? preview.absolute : '',
  };
}

// 计算文件 SHA-256。
function sha256File(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

// 把插件文件夹打成单顶层目录的 ZIP；返回包信息。
function buildPackage({ folderPath, manifest, files, stagingDir }) {
  const folder = path.resolve(String(folderPath || ''));
  const list = Array.isArray(files) && files.length ? files : collectPluginFiles(folder).files;
  if (!list.length) throw publishError('empty', '插件文件夹里没有可打包的文件');
  const entries = list.map((file) => ({
    name: `${manifest.id}/${file.relative}`,
    data: fs.readFileSync(file.absolute),
  }));
  fs.mkdirSync(stagingDir, { recursive: true });
  const zipPath = path.join(stagingDir, `${manifest.id}-${manifest.version}.zip`);
  const written = writeZipFile(zipPath, entries);
  const sha256 = sha256File(zipPath);
  return { zipPath, sha256, size: written.size, files: entries.length };
}

// 预检下载包：中央目录层先卡住条目数、体积、顶层目录与路径。
async function inspectZipPackage(zipPath, expectedId) {
  const entries = await archive.readCentralDirectory(zipPath, {
    maxEntries: MAX_ZIP_ENTRIES,
    maxTotalBytes: MAX_ZIP_TOTAL_BYTES,
  });
  const files = entries.filter((entry) => !entry.directory);
  if (!files.length) throw publishError('empty', '插件包是空的');
  if (files.length > MAX_ZIP_ENTRIES) throw publishError('too-many-files', '插件包文件数超过 200');
  let totalBytes = 0;
  const seen = new Set();
  const tops = new Set();
  for (const entry of entries) {
    let relative = '';
    try {
      relative = archive.safeRelativePath(entry.name);
    } catch (error) {
      throw publishError('invalid-path', '插件包包含非法路径', { cause: error });
    }
    if (!relative) continue;
    const posix = String(entry.name || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const parts = posix.split('/');
    if (entry.directory) {
      if (parts[0]) tops.add(parts[0]);
      continue;
    }
    if (parts.length < 2) {
      throw publishError('invalid-structure', '插件包必须只有一个顶层插件文件夹');
    }
    tops.add(parts[0]);
    const pathError = checkRelativePath(parts.join('/'));
    if (pathError) throw publishError('invalid-name', pathError);
    if (entry.size > MAX_PLUGIN_FILE_BYTES) throw publishError('too-large', '插件包内单个文件超过 1MB');
    totalBytes += entry.size;
    if (totalBytes > MAX_ZIP_TOTAL_BYTES) throw publishError('too-large', '插件包解压后超过 5MB');
    const lower = posix.toLowerCase();
    if (seen.has(lower)) throw publishError('duplicate', '插件包包含重复文件名');
    seen.add(lower);
  }
  if (tops.size !== 1) throw publishError('invalid-structure', '插件包必须只有一个顶层插件文件夹');
  const topLevel = [...tops][0];
  if (expectedId && topLevel !== expectedId) {
    throw publishError('invalid-structure', '插件包顶层文件夹名与插件 id 不一致');
  }
  if (topLevel.startsWith('.')) throw publishError('invalid-name', '插件包顶层文件夹不能以点开头');
  return { topLevel, files: files.length, totalBytes };
}

// 读取解压后的清单并验证资产；供安装流程复用。
function readExtractedManifest(pluginDir, expectedId, options = {}) {
  const folderName = path.basename(pluginDir);
  if (expectedId && folderName !== expectedId) {
    throw publishError('invalid-structure', '插件目录名与插件 id 不一致');
  }
  const raw = JSON.parse(readManifestText(path.join(pluginDir, MANIFEST_FILE)));
  const manifest = sanitizePluginManifest(raw, folderName, {
    hostApiVersion: options.hostApiVersion,
    builtinTypes: options.builtinTypes,
  });
  validatePluginAssets(pluginDir, manifest);
  return manifest;
}

// 线上已有版本时的发布版本规则。
function checkPublishVersion(manifestVersion, existingEntry) {
  if (!existingEntry) return { ok: true, kind: 'create' };
  const comparison = semver.compare(manifestVersion, existingEntry.version);
  if (comparison == null) return { ok: false, error: '版本号不是合法的 x.y.z' };
  if (comparison < 0) {
    return { ok: false, error: `线上已经是 v${existingEntry.version}，新版本必须更高` };
  }
  return { ok: true, kind: comparison === 0 ? 'same-version' : 'update' };
}

// 生成索引条目；所有 URL 以 indexUrl 所在目录为基准。
function buildIndexEntry(options = {}) {
  const manifest = options.manifest;
  const indexUrl = String(options.indexUrl || '');
  const base = new URL('.', indexUrl);
  const packageInfo = options.packageInfo || {};
  const media = options.media || {};
  const toUrl = (key) => (key ? new URL(key, base).toString() : '');
  const now = options.now instanceof Date ? options.now : new Date();
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    tags: Array.from(manifest.tags),
    apiVersion: manifest.apiVersion,
    surfaces: { ...manifest.surfaces },
    multiInstance: manifest.multiInstance !== false,
    publisherId: text(options.publisherId, 64),
    publisherName: text(options.publisherName, 40),
    publishedAt: now.toISOString(),
    package: {
      url: toUrl(`packages/${manifest.id}/${manifest.version}/${manifest.id}-${manifest.version}.zip`),
      sha256: String(packageInfo.sha256 || ''),
      size: Number(packageInfo.size) || 0,
    },
    iconUrl: toUrl(media.iconKey),
    previewUrl: toUrl(media.previewKey),
    readmeUrl: toUrl(media.readmeKey),
  };
}

// 把条目合并进索引；按 id 替换/插入，按 id 排序，更新时间。
function mergeIndexEntry(index, entry, now = new Date()) {
  const source = index && typeof index === 'object' ? index : { schema: 1, plugins: [] };
  const plugins = Array.isArray(source.plugins) ? source.plugins.slice() : [];
  const filtered = plugins.filter((item) => item && item.id !== entry.id);
  filtered.push(entry);
  filtered.sort((left, right) => String(left.id).localeCompare(String(right.id)));
  return {
    schema: 1,
    updatedAt: now.toISOString(),
    plugins: filtered,
  };
}

module.exports = {
  MANIFEST_FILE,
  README_FILE,
  MAX_README_BYTES,
  MAX_PREVIEW_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_TOTAL_BYTES,
  checkRelativePath,
  collectPluginFiles,
  validatePublishFolder,
  buildPackage,
  inspectZipPackage,
  readExtractedManifest,
  checkPublishVersion,
  buildIndexEntry,
  mergeIndexEntry,
  sha256File,
};
