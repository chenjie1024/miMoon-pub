// 在线组件库索引：拉取、校验、规范化与单库缓存格式。
// 每个库单独请求；一个库失败不会影响另一个库。

const { HOST_API_VERSION, PLUGIN_ID } = require('../widget-plugins/manifest.cjs');
const semver = require('../updater/semver.cjs');

const MAX_INDEX_BYTES = 1024 * 1024;
const MAX_PLUGINS = 200;
const MAX_PACKAGE_BYTES = 5 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;
const USER_AGENT = 'miMoon-widget-repo/1';

function normalizeText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function indexError(code, message) {
  return Object.assign(new Error(message), { code });
}

function emptyIndex() {
  return { schema: 1, updatedAt: '', plugins: [] };
}

// 索引目录（以 /index.json 的上一级为基准）。
function indexBaseUrl(indexUrl) {
  return new URL('.', indexUrl);
}

// 只允许同源、位于索引目录下的 HTTPS 地址；开发模式允许本机 HTTP。
function sanitizeAssetUrl(value, indexUrl, options = {}) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  let url = null;
  let base = null;
  try {
    url = new URL(raw);
    base = indexBaseUrl(indexUrl);
  } catch {
    throw indexError('invalid-url', '组件库索引里的资源地址不合法');
  }
  const dev = options.allowInsecure === true || process.env.MIMOON_WIDGET_REPO_DEV === '1';
  const localHttp =
    dev && url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  if (url.protocol !== 'https:' && !localHttp) {
    throw indexError('invalid-url', '资源地址必须是 HTTPS');
  }
  if (url.origin !== base.origin) {
    throw indexError('invalid-url', '资源地址必须与索引同源');
  }
  if (!url.pathname.startsWith(base.pathname)) {
    throw indexError('invalid-url', '资源地址必须位于索引目录下');
  }
  if (url.username || url.password || url.hash) {
    throw indexError('invalid-url', '资源地址不能包含账号或锚点');
  }
  return url.toString();
}

function sanitizeTags(raw) {
  const tags = [];
  for (const tag of Array.isArray(raw) ? raw : []) {
    const value = normalizeText(tag, 16);
    if (!value || tags.includes(value)) continue;
    tags.push(value);
    if (tags.length >= 6) break;
  }
  return tags;
}

function sanitizeSurfaces(raw) {
  const source = isPlainObject(raw) ? raw : {};
  return {
    board: source.board !== false,
    island: source.island === true,
    compact: source.compact === true,
    screen: source.screen === true,
  };
}

// 规范化单个插件条目；任何必需字段不合法都整条拒绝。
function normalizeEntry(raw, indexUrl, options = {}) {
  if (!isPlainObject(raw)) return null;
  const id = normalizeText(raw.id, 64);
  if (!PLUGIN_ID.test(id)) return null;
  const version = normalizeText(raw.version, 32);
  if (!semver.valid(version)) return null;
  const pkg = isPlainObject(raw.package) ? raw.package : {};
  const url = sanitizeAssetUrl(pkg.url, indexUrl, options);
  if (!url) return null;
  const sha256 = String(pkg.sha256 || '').trim().toLowerCase();
  if (!SHA256.test(sha256)) return null;
  const size = Math.round(Number(pkg.size) || 0);
  if (size <= 0 || size > MAX_PACKAGE_BYTES) return null;
  const apiVersion = Number(raw.apiVersion == null ? HOST_API_VERSION : raw.apiVersion);
  if (!Number.isInteger(apiVersion) || apiVersion < 1) return null;
  // 图标/预览/说明是可选媒体：单个坏 URL 不应让整个组件库失效。
  const optionalAssetUrl = (value) => {
    try {
      return sanitizeAssetUrl(value, indexUrl, options);
    } catch {
      return '';
    }
  };
  return {
    id,
    name: normalizeText(raw.name, 40) || id,
    version,
    description: normalizeText(raw.description, 200),
    author: normalizeText(raw.author, 40),
    tags: sanitizeTags(raw.tags),
    apiVersion,
    surfaces: sanitizeSurfaces(raw.surfaces),
    multiInstance: raw.multiInstance !== false,
    publisherId: normalizeText(raw.publisherId, 64),
    publisherName: normalizeText(raw.publisherName, 40),
    publishedAt: normalizeText(raw.publishedAt, 40),
    package: { url, sha256, size },
    iconUrl: optionalAssetUrl(raw.iconUrl),
    previewUrl: optionalAssetUrl(raw.previewUrl),
    readmeUrl: optionalAssetUrl(raw.readmeUrl),
  };
}

// 规范化完整索引：去重时保留最高版本，按 id 排序。
function normalizeIndex(raw, options = {}) {
  if (!isPlainObject(raw)) throw indexError('invalid-index', '组件库索引不是对象');
  const schema = Number(raw.schema == null ? 1 : raw.schema);
  if (schema !== 1) throw indexError('schema', `组件库索引版本 ${schema} 不受支持，请更新 miMoon`);
  const list = raw.plugins;
  if (!Array.isArray(list)) throw indexError('invalid-index', '组件库索引缺少 plugins 数组');
  if (list.length > MAX_PLUGINS) throw indexError('too-many', `组件库索引最多 ${MAX_PLUGINS} 个插件`);
  const indexUrl = String(options.indexUrl || '');
  if (!indexUrl) throw indexError('invalid-index', '缺少索引地址');
  const map = new Map();
  for (const item of list) {
    const entry = normalizeEntry(item, indexUrl, options);
    if (!entry) continue;
    const existing = map.get(entry.id);
    if (!existing || semver.isNewer(entry.version, existing.version)) {
      map.set(entry.id, entry);
    }
  }
  return {
    schema: 1,
    updatedAt: normalizeText(raw.updatedAt, 40),
    plugins: [...map.values()].sort((left, right) => left.id.localeCompare(right.id)),
  };
}

// 读取响应体并限制大小，防止恶意仓库无限输出。
async function readBodyCapped(response, maxBytes) {
  const contentLength = Number(response.headers && response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw indexError('too-large', '组件库索引超过 1MB');
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw indexError('too-large', '组件库索引超过 1MB');
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // 忽略取消失败。
      }
      throw indexError('too-large', '组件库索引超过 1MB');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

// 拉取单个库索引；304 返回 notModified，404 返回空库（官方库首次发布前正常）。
async function fetchIndex(options = {}) {
  const indexUrl = String(options.indexUrl || '');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { accept: 'application/json', 'user-agent': USER_AGENT };
    if (options.etag) headers['if-none-match'] = String(options.etag);
    const requestUrl = options.cacheBust ? `${indexUrl}?t=${Date.now()}` : indexUrl;
    const response = await fetchImpl(requestUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers,
    });
    if (response && response.status === 304) {
      return { notModified: true, etag: String(options.etag || '') };
    }
    if (response && response.status === 404) {
      return { initialized: false, index: emptyIndex(), etag: '' };
    }
    if (!response || response.status !== 200) {
      throw indexError('http-status', `组件库返回 HTTP ${response ? response.status : '无响应'}`);
    }
    const body = await readBodyCapped(response, MAX_INDEX_BYTES);
    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw indexError('invalid-json', '组件库索引不是合法 JSON');
    }
    const index = normalizeIndex(parsed, {
      indexUrl,
      allowInsecure: options.allowInsecure,
    });
    return {
      initialized: true,
      index,
      etag: String((response.headers && response.headers.get('etag')) || ''),
    };
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw indexError('timeout', '组件库请求超时');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  MAX_INDEX_BYTES,
  MAX_PLUGINS,
  USER_AGENT,
  emptyIndex,
  normalizeIndex,
  normalizeEntry,
  sanitizeAssetUrl,
  fetchIndex,
  readBodyCapped,
};
