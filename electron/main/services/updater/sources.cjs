// 多源清单获取：按顺序尝试，第一个通过验签的源生效。
// 网络实现通过 fetchImpl 注入，便于单元测试与替换代理栈。

const { verifyDocument, normalizeManifest } = require('./manifest.cjs');

const MAX_MANIFEST_BYTES = 256 * 1024;
const USER_AGENT = 'miMoon-update/1';

// 读取响应体并限制大小，防止恶意服务端无限输出。
async function readBodyCapped(response, maxBytes) {
  const contentLength = Number(response.headers && response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw Object.assign(new Error('清单体积超过限制'), { code: 'manifest-too-large' });
  }
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw Object.assign(new Error('清单体积超过限制'), { code: 'manifest-too-large' });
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
      throw Object.assign(new Error('清单体积超过限制'), { code: 'manifest-too-large' });
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

// 把配置里的源列表整理成可尝试的数组。
function normalizeSources(sources) {
  if (!Array.isArray(sources)) return [];
  return sources
    .filter((source) => source && source.enabled !== false && typeof source.url === 'string')
    .map((source) => ({
      id: String(source.id || source.url),
      url: source.url,
    }));
}

// 获取并验证清单；失败时汇总每个源的错误。
async function fetchManifest(options = {}) {
  const sources = normalizeSources(options.sources);
  const publicKeys = options.publicKeys || {};
  const channel = options.channel || 'stable';
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 6000;
  const attempts = [];

  if (!sources.length) {
    const error = new Error('没有配置更新源');
    error.code = 'no-source';
    error.attempts = attempts;
    throw error;
  }

  for (const source of sources) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(source.url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'user-agent': USER_AGENT,
        },
      });
      if (!response || response.status !== 200) {
        throw Object.assign(new Error(`更新源返回 HTTP ${response ? response.status : '无响应'}`), {
          code: 'http-status',
        });
      }
      const text = await readBodyCapped(response, MAX_MANIFEST_BYTES);
      let document;
      try {
        document = JSON.parse(text);
      } catch {
        throw Object.assign(new Error('更新清单不是合法 JSON'), { code: 'invalid-json' });
      }
      const signed = verifyDocument(document, publicKeys);
      const manifest = normalizeManifest(document.manifest, { channel });
      return {
        manifest,
        source: { id: source.id, url: source.url },
        signedBy: signed.signedBy,
      };
    } catch (error) {
      attempts.push({
        id: source.id,
        code: error && error.code ? error.code : 'fetch-failed',
        message: (error && error.message) || '请求失败',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const error = new Error('没有可用的更新源');
  error.code = 'no-source';
  error.attempts = attempts;
  throw error;
}

module.exports = {
  MAX_MANIFEST_BYTES,
  USER_AGENT,
  readBodyCapped,
  normalizeSources,
  fetchManifest,
};
