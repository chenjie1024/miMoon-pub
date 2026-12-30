// 小组件插件清单：只做纯数据校验，不碰窗口与协议。
// 注册表、存储层和测试共用这里，保证「什么算一个合法插件」只有一份实现。

const fs = require('fs');
const path = require('path');

const HOST_API_VERSION = 1;
const MAX_PLUGINS = 50;
const MAX_PLUGIN_FILES = 200;
const MAX_PLUGIN_BYTES = 5 * 1024 * 1024;
const MAX_PLUGIN_FILE_BYTES = 1024 * 1024;
const MAX_ICON_BYTES = 64 * 1024;
const MAX_CONFIG_FIELDS = 32;
const MAX_CONFIG_BYTES = 8 * 1024;
const MAX_ENTRY_PATH = 128;

const PLUGIN_ID = /^[a-z][a-z0-9-]{1,63}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const ENTRY_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._/-]*\.html$/;
const ICON_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._/-]*\.(?:svg|png|webp|jpg|jpeg)$/i;
const FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const TIME_VALUE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIELD_TYPES = new Set(['text', 'textarea', 'number', 'boolean', 'select', 'time']);
const SURFACE_KEYS = ['board', 'island', 'compact', 'screen'];

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
});

// 统一文本清洗：去控制字符、去首尾空白、限长。
function normalizeText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, maxLength);
}

// 文本域保留换行与制表符，其余控制字符清掉。
function normalizeMultilineText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, maxLength);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 相对路径只允许 ascii 文件名、正斜杠分段；拒绝 ..、绝对路径、反斜杠与空段。
function isSafeRelativePath(value, pattern, maxLength = MAX_ENTRY_PATH) {
  const text = String(value == null ? '' : value);
  if (!text || text.length > maxLength) return false;
  if (text.includes('\\') || text.includes('\0')) return false;
  if (text.startsWith('/') || /^[a-zA-Z]:/.test(text)) return false;
  if (!pattern.test(text)) return false;
  const segments = text.split('/');
  return segments.every((segment) => segment && segment !== '.' && segment !== '..');
}

// 字段默认值按类型回退，避免非法默认值把配置卡死。
function fieldFallback(field) {
  if (field.type === 'number') return 0;
  if (field.type === 'boolean') return false;
  if (field.type === 'select') return field.options[0].value;
  if (field.type === 'time') return '09:00';
  return '';
}

// 按字段声明清洗单个配置值。
function sanitizeFieldValue(field, raw) {
  if (field.type === 'text') {
    return normalizeText(raw, field.maxLength);
  }
  if (field.type === 'textarea') {
    return normalizeMultilineText(raw, field.maxLength);
  }
  if (field.type === 'number') {
    const number = Number(raw);
    if (!Number.isFinite(number)) return field.default;
    const min = field.min == null ? -Number.MAX_SAFE_INTEGER : field.min;
    const max = field.max == null ? Number.MAX_SAFE_INTEGER : field.max;
    return Math.max(min, Math.min(max, number));
  }
  if (field.type === 'boolean') {
    return raw === true;
  }
  if (field.type === 'select') {
    const value = String(raw == null ? '' : raw);
    return field.options.some((option) => option.value === value) ? value : field.default;
  }
  if (field.type === 'time') {
    const value = String(raw == null ? '' : raw);
    return TIME_VALUE.test(value) ? value : field.default;
  }
  return field.default;
}

// 解析一个 config 字段声明；非法时抛出带中文原因的错误。
function sanitizeConfigField(raw, index) {
  if (!isPlainObject(raw)) throw new Error(`config[${index}] 必须是对象`);
  const key = String(raw.key == null ? '' : raw.key).trim();
  if (!FIELD_KEY.test(key)) throw new Error(`config[${index}].key 不合法`);
  const type = String(raw.type == null ? '' : raw.type).trim();
  if (!FIELD_TYPES.has(type)) throw new Error(`config[${index}].type 不支持：${type}`);
  const label = normalizeText(raw.label, 30) || key;
  const field = {
    key,
    label,
    type,
    required: raw.required === true,
    default: null,
  };
  if (type === 'text' || type === 'textarea') {
    const maxLimit = type === 'textarea' ? 2000 : 500;
    const fallback = type === 'textarea' ? 500 : 120;
    const maxLength = Number(raw.maxLength);
    field.maxLength = Number.isFinite(maxLength)
      ? Math.max(1, Math.min(maxLimit, Math.round(maxLength)))
      : fallback;
    if (raw.placeholder !== undefined) field.placeholder = normalizeText(raw.placeholder, 60);
  }
  if (type === 'number') {
    const min = Number(raw.min);
    const max = Number(raw.max);
    if (raw.min !== undefined && !Number.isFinite(min)) throw new Error(`config[${index}].min 不是数字`);
    if (raw.max !== undefined && !Number.isFinite(max)) throw new Error(`config[${index}].max 不是数字`);
    if (raw.min !== undefined) field.min = min;
    if (raw.max !== undefined) field.max = max;
    if (field.min != null && field.max != null && field.min > field.max) {
      throw new Error(`config[${index}] 的 min 不能大于 max`);
    }
    const step = Number(raw.step);
    if (Number.isFinite(step) && step > 0) field.step = step;
    if (raw.placeholder !== undefined) field.placeholder = normalizeText(raw.placeholder, 60);
  }
  if (type === 'boolean') {
    field.placeholder = '';
  }
  if (type === 'select') {
    const options = [];
    const seen = new Set();
    for (const option of Array.isArray(raw.options) ? raw.options : []) {
      if (!isPlainObject(option)) continue;
      const value = normalizeText(option.value, 64);
      const text = normalizeText(option.label, 32) || value;
      if (!value || seen.has(value)) continue;
      seen.add(value);
      options.push({ value, label: text });
      if (options.length >= 50) break;
    }
    if (!options.length) throw new Error(`config[${index}] 的 select 至少需要一个选项`);
    field.options = options;
  }
  // 默认值必须是该类型可接受的，否则回退到类型默认值。
  const fallback = fieldFallback(field);
  field.default = sanitizeFieldValue({ ...field, default: fallback }, raw.default);
  return field;
}

// 解析完整 config 字段表；结果按声明顺序，key 不得重复。
function sanitizeConfigFields(raw) {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_CONFIG_FIELDS) {
    throw new Error(`config 最多 ${MAX_CONFIG_FIELDS} 个字段`);
  }
  const fields = [];
  const seen = new Set();
  list.forEach((entry, index) => {
    const field = sanitizeConfigField(entry, index);
    if (seen.has(field.key)) throw new Error(`config 字段重复：${field.key}`);
    seen.add(field.key);
    fields.push(field);
  });
  return fields;
}

// 插件实例配置：按字段声明逐项生成，未知键丢弃。
function sanitizePluginConfig(fields, value) {
  const source = isPlainObject(value) ? value : {};
  const config = {};
  for (const field of Array.isArray(fields) ? fields : []) {
    const hasValue = Object.prototype.hasOwnProperty.call(source, field.key);
    config[field.key] = hasValue
      ? sanitizeFieldValue(field, source[field.key])
      : field.default;
  }
  try {
    return JSON.stringify(config).length <= MAX_CONFIG_BYTES ? config : {};
  } catch {
    return {};
  }
}

// 解析 surfaces：board 必须存在；island 必须同时有 compact，否则胶囊点开没有落点。
function sanitizeSurfaces(raw) {
  let source = isPlainObject(raw) ? raw : {};
  // 清单用数组声明更直观；也兼容对象写法，便于后续扩展。
  if (Array.isArray(raw)) {
    const set = new Set(raw.map((value) => String(value || '').trim()));
    source = {
      island: set.has('island'),
      compact: set.has('compact'),
      screen: set.has('screen'),
    };
  }
  const surfaces = {
    board: true,
    island: source.island === true,
    compact: source.compact === true,
    screen: source.screen === true,
  };
  if (surfaces.island && !surfaces.compact) {
    throw new Error('声明 island 时必须同时声明 compact');
  }
  if (surfaces.compact && !surfaces.island) {
    throw new Error('声明 compact 时必须同时声明 island');
  }
  return surfaces;
}

// 解析 entries：只为已声明 surface 取入口，路径必须是安全的相对 .html。
function sanitizeEntries(raw, surfaces) {
  const source = isPlainObject(raw) ? raw : {};
  const entries = {};
  for (const key of SURFACE_KEYS) {
    if (!surfaces[key]) continue;
    const entry = source[key];
    if (!isSafeRelativePath(entry, ENTRY_PATH)) {
      throw new Error(`entries.${key} 必须是安全的 .html 相对路径`);
    }
    entries[key] = String(entry);
  }
  return entries;
}

// 解析 manifest；folderName 用于强制 id 与目录一致。
function sanitizePluginManifest(raw, folderName, options = {}) {
  if (!isPlainObject(raw)) throw new Error('widget.json 必须是对象');
  const hostApiVersion = Number(options.hostApiVersion) || HOST_API_VERSION;
  const builtinTypes = new Set(options.builtinTypes || []);
  const apiVersion = Number(raw.apiVersion == null ? HOST_API_VERSION : raw.apiVersion);
  if (!Number.isInteger(apiVersion) || apiVersion < 1) throw new Error('apiVersion 不合法');
  if (apiVersion > hostApiVersion) {
    throw new Error(`插件需要更新的 miMoon（apiVersion ${apiVersion}）`);
  }
  const id = String(raw.id == null ? '' : raw.id).trim();
  if (!PLUGIN_ID.test(id)) throw new Error('id 不合法');
  if (String(folderName || '') !== id) throw new Error('id 必须与插件文件夹名一致');
  if (builtinTypes.has(id)) throw new Error('id 与内置组件冲突');
  const name = normalizeText(raw.name, 40);
  if (!name) throw new Error('name 不能为空');
  const version = String(raw.version == null ? '1.0.0' : raw.version).trim() || '1.0.0';
  if (!VERSION.test(version)) throw new Error('version 必须形如 1.0.0');
  const description = normalizeText(raw.description, 200);
  const author = normalizeText(raw.author, 40);
  const tags = [];
  for (const tag of Array.isArray(raw.tags) ? raw.tags : []) {
    const text = normalizeText(tag, 16);
    if (!text || tags.includes(text)) continue;
    tags.push(text);
    if (tags.length >= 6) break;
  }
  const surfaces = sanitizeSurfaces(raw.surfaces);
  const entries = sanitizeEntries(raw.entries, surfaces);
  let icon = '';
  if (raw.icon !== undefined && raw.icon !== '') {
    if (!isSafeRelativePath(raw.icon, ICON_PATH)) throw new Error('icon 必须是安全的图片相对路径');
    icon = String(raw.icon);
  }
  const boardHeight = Number(raw.boardHeight);
  const islandRaw = isPlainObject(raw.island) ? raw.island : {};
  const islandWidth = Number(islandRaw.width);
  const islandIcon = normalizeText(islandRaw.icon, 40);
  const screenRaw = isPlainObject(raw.screen) ? raw.screen : {};
  const screenWidth = Number(screenRaw.width);
  const screenHeight = Number(screenRaw.height);
  return {
    apiVersion,
    id,
    name,
    version,
    description,
    author,
    tags,
    icon,
    surfaces,
    entries,
    boardHeight: Number.isFinite(boardHeight)
      ? Math.max(120, Math.min(420, Math.round(boardHeight)))
      : 220,
    island: {
      width: Number.isFinite(islandWidth)
        ? Math.max(40, Math.min(200, Math.round(islandWidth)))
        : 96,
      icon: islandIcon || '',
    },
    screen: {
      width: Number.isFinite(screenWidth)
        ? Math.max(240, Math.min(720, Math.round(screenWidth)))
        : 320,
      height: Number.isFinite(screenHeight)
        ? Math.max(160, Math.min(720, Math.round(screenHeight)))
        : 260,
    },
    multiInstance: raw.multiInstance !== false,
    configFields: sanitizeConfigFields(raw.config),
  };
}

// 解析入口文件与图标，同时限制文件数/体积、拒绝符号链接。
function validatePluginAssets(root, plugin) {
  const rootPath = path.resolve(root);
  let totalBytes = 0;
  let totalFiles = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('插件目录不允许符号链接');
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = fs.statSync(full).size;
      if (size > MAX_PLUGIN_FILE_BYTES) {
        throw new Error(`插件文件超过 1MB：${entry.name}`);
      }
      totalFiles += 1;
      totalBytes += size;
      if (totalFiles > MAX_PLUGIN_FILES) throw new Error(`插件文件数超过 ${MAX_PLUGIN_FILES}`);
      if (totalBytes > MAX_PLUGIN_BYTES) throw new Error('插件总大小超过 5MB');
    }
  };
  walk(rootPath);
  for (const [surface, entry] of Object.entries(plugin.entries)) {
    const file = path.join(rootPath, entry);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      throw new Error(`entries.${surface} 文件不存在：${entry}`);
    }
    if (fs.statSync(file).size > MAX_PLUGIN_FILE_BYTES) {
      throw new Error(`entries.${surface} 文件超过 1MB`);
    }
  }
  if (plugin.icon) {
    const iconFile = path.join(rootPath, plugin.icon);
    if (!fs.existsSync(iconFile) || !fs.statSync(iconFile).isFile()) {
      throw new Error(`icon 文件不存在：${plugin.icon}`);
    }
    if (fs.statSync(iconFile).size > MAX_ICON_BYTES) throw new Error('icon 超过 64KB');
  }
  return null;
}

// 解析协议 URL 的路径段；返回绝对文件路径并对越界/符号链接做双重校验。
function resolvePluginAsset(root, urlPath) {
  if (typeof root !== 'string' || !root) return { ok: false, error: 'root' };
  let decoded = '';
  try {
    decoded = decodeURIComponent(String(urlPath == null ? '' : urlPath));
  } catch {
    return { ok: false, error: 'decode' };
  }
  if (!decoded || decoded.includes('\\') || decoded.includes('\0')) {
    return { ok: false, error: 'path' };
  }
  if (decoded.startsWith('/')) decoded = decoded.slice(1);
  if (!isSafeRelativePath(decoded, /^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/)) {
    return { ok: false, error: 'path' };
  }
  const rootPath = path.resolve(root);
  const filePath = path.resolve(rootPath, decoded);
  const relative = path.relative(rootPath, filePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return { ok: false, error: 'path' };
  }
  try {
    const rootReal = fs.realpathSync(rootPath);
    const fileReal = fs.realpathSync(filePath);
    const realRelative = path.relative(rootReal, fileReal);
    if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) {
      return { ok: false, error: 'path' };
    }
    if (!fs.statSync(fileReal).isFile()) return { ok: false, error: 'file' };
    return { ok: true, filePath: fileReal };
  } catch {
    return { ok: false, error: 'missing' };
  }
}

// 给插件 HTML 注入宿主运行时与最小透明背景；已手动引入 bridge 时不重复。
function injectPluginBridge(html) {
  const source = String(html == null ? '' : html);
  if (source.includes('__mimoon/bridge.js')) return source;
  const injection =
    '<style data-mimoon-base>html,body{margin:0;padding:0;background:transparent}</style>' +
    '<script src="/__mimoon/bridge.js" data-mimoon-bridge></script>';
  const headMatch = /<head[^>]*>/i.exec(source);
  if (headMatch) {
    const index = headMatch.index + headMatch[0].length;
    return source.slice(0, index) + injection + source.slice(index);
  }
  const htmlMatch = /<html[^>]*>/i.exec(source);
  if (htmlMatch) {
    const index = htmlMatch.index + htmlMatch[0].length;
    return source.slice(0, index) + injection + source.slice(index);
  }
  return injection + source;
}

// 只放行静态资源白名单，未知扩展一律 404。
function contentTypeFor(filePath) {
  return MIME_TYPES[path.extname(String(filePath || '')).toLowerCase()] || '';
}

module.exports = {
  HOST_API_VERSION,
  MAX_PLUGINS,
  MAX_PLUGIN_FILES,
  MAX_PLUGIN_BYTES,
  MAX_PLUGIN_FILE_BYTES,
  MAX_ICON_BYTES,
  MAX_CONFIG_FIELDS,
  MAX_CONFIG_BYTES,
  SURFACE_KEYS,
  MIME_TYPES,
  PLUGIN_ID,
  sanitizePluginManifest,
  sanitizePluginConfig,
  sanitizeConfigFields,
  validatePluginAssets,
  resolvePluginAsset,
  injectPluginBridge,
  contentTypeFor,
  isSafeRelativePath,
};
