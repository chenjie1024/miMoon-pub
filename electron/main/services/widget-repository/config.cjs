// 在线组件仓库配置：官方库常量、个人库字段清洗、OSS 地址规则与凭据掩码。
// 纯函数，不读磁盘、不联网，便于单测与主进程复用。

const crypto = require('crypto');
const { sanitizeSecretBlob } = require('../secret-codec.cjs');

// 开发模式允许把官方库指向本机假 OSS，方便同时调官方库 + 个人库。
const OFFICIAL_INDEX_URL =
  process.env.MIMOON_WIDGET_REPO_DEV === '1' && process.env.MIMOON_WIDGET_OFFICIAL_INDEX_URL
    ? String(process.env.MIMOON_WIDGET_OFFICIAL_INDEX_URL)
    : 'https://mimoon.oss-cn-shanghai.aliyuncs.com/widgets/index.json';
const OFFICIAL_OSS = Object.freeze({
  endpoint: 'oss-cn-shanghai.aliyuncs.com',
  bucket: 'mimoon',
  prefix: 'widgets',
});

const REPO_IDS = Object.freeze({ official: 'official', personal: 'personal' });
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const ENDPOINT = /^[a-z0-9][a-z0-9.-]{1,251}(?::\d{2,5})?$/i;
const PREFIX = /^[A-Za-z0-9_-][A-Za-z0-9._/-]{0,127}$/;
const ACCESS_KEY_ID = /^[A-Za-z0-9]{8,64}$/;
const PUBLISHER_ID = /^[A-Za-z0-9-]{8,64}$/;
const PRIVATE_HOST = /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i;

function text(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 开发模式允许本机 HTTP 假 OSS；打包版用户不会设置该环境变量。
function devMode(options = {}) {
  return options.allowInsecure === true || process.env.MIMOON_WIDGET_REPO_DEV === '1';
}

// 仓库索引地址：HTTPS、无账号/查询、路径以 /index.json 结尾。
function sanitizeRepoUrl(value, options = {}) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return { ok: true, value: '' };
  let url = null;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: '组件库地址不是合法 URL' };
  }
  const dev = devMode(options);
  const isLocal = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(dev && url.protocol === 'http:' && isLocal)) {
    return { ok: false, error: '组件库地址必须是 HTTPS' };
  }
  if (url.username || url.password) return { ok: false, error: '组件库地址不能包含账号密码' };
  if (url.search || url.hash) return { ok: false, error: '组件库地址不能包含查询参数或锚点' };
  if (!url.pathname.endsWith('/index.json')) {
    return { ok: false, error: '组件库地址必须以 /index.json 结尾' };
  }
  if (!dev && PRIVATE_HOST.test(url.hostname)) {
    return { ok: false, error: '组件库地址不能指向本机或内网' };
  }
  return { ok: true, value: url.toString() };
}

// OSS Endpoint：普通情况只接受主机名；开发模式接受 http://127.0.0.1:端口。
function sanitizeOssEndpoint(value, options = {}) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return { ok: true, value: '' };
  const dev = devMode(options);
  if (dev && /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{2,5})?\/?$/i.test(raw)) {
    return { ok: true, value: raw.replace(/\/+$/, '') };
  }
  let host = raw;
  try {
    if (/^[a-z]+:\/\//i.test(raw)) {
      const url = new URL(raw);
      if (url.protocol !== 'https:') return { ok: false, error: 'OSS Endpoint 必须是 HTTPS' };
      if (url.search || url.hash || url.username || url.password) {
        return { ok: false, error: 'OSS Endpoint 不能包含账号、查询或锚点' };
      }
      if (url.pathname !== '/' && url.pathname !== '') {
        return { ok: false, error: 'OSS Endpoint 只能填域名，不要带路径' };
      }
      host = url.host;
    }
  } catch {
    return { ok: false, error: 'OSS Endpoint 不是合法域名' };
  }
  if (!ENDPOINT.test(host)) return { ok: false, error: 'OSS Endpoint 不合法' };
  if (!dev && PRIVATE_HOST.test(host)) return { ok: false, error: 'OSS Endpoint 不能指向本机或内网' };
  return { ok: true, value: host };
}

function sanitizeBucket(value) {
  const bucket = String(value == null ? '' : value).trim();
  if (!bucket) return { ok: true, value: '' };
  return BUCKET.test(bucket) ? { ok: true, value: bucket } : { ok: false, error: 'Bucket 名不合法' };
}

// OSS 前缀：分段安全、无 ..、无前后斜杠；空表示仓库根。
function sanitizePrefix(value) {
  const prefix = String(value == null ? '' : value).trim().replace(/^\/+|\/+$/g, '');
  if (!prefix) return { ok: true, value: '' };
  if (!PREFIX.test(prefix)) return { ok: false, error: 'OSS 前缀不合法' };
  const parts = prefix.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    return { ok: false, error: 'OSS 前缀不能包含 . 或 ..' };
  }
  return { ok: true, value: prefix };
}

function sanitizePublisherName(value) {
  return text(value, 40);
}

function createPublisherId() {
  return crypto.randomUUID();
}

function sanitizePublisherId(value) {
  const id = String(value == null ? '' : value).trim();
  return PUBLISHER_ID.test(id) ? id : '';
}

// 个人库默认值：未配置时 indexUrl 为空，组件仓库只显示官方库。
function defaultPersonalRepoConfig() {
  return {
    indexUrl: '',
    publisherId: '',
    publisherName: '',
    oss: { endpoint: '', bucket: '', prefix: 'widgets' },
    accessKeyId: '',
    accessKeyEnc: '',
    accessKeySecretEnc: '',
  };
}

function hasCredentials(config) {
  return Boolean(config && config.accessKeyId && config.accessKeySecretEnc);
}

function maskAccessKeyId(value) {
  const id = String(value == null ? '' : value);
  if (!id) return '';
  if (id.length <= 8) return `${id.slice(0, 2)}••••`;
  return `${id.slice(0, 4)}••••${id.slice(-4)}`;
}

function isOfficialAlias(indexUrl) {
  return String(indexUrl || '') === OFFICIAL_INDEX_URL;
}

// 清洗个人库配置。input 可包含明文 accessKeySecret（由 service 先加密后再传入）。
// 返回 { ok, config, errors, warnings }；失败时 config 仍尽量保留可显示的旧值。
function sanitizePersonalRepoConfig(input, previous = defaultPersonalRepoConfig(), options = {}) {
  const source = isPlainObject(input) ? input : {};
  const base = isPlainObject(previous) ? previous : defaultPersonalRepoConfig();
  const errors = [];
  const warnings = [];

  const indexResult = sanitizeRepoUrl(source.indexUrl == null ? base.indexUrl : source.indexUrl, options);
  if (!indexResult.ok) errors.push({ field: 'indexUrl', message: indexResult.error });

  // 兼容两种来源：IPC/表单用扁平的 ossEndpoint，落库后用嵌套的 oss.endpoint。
  const sourceOss = isPlainObject(source.oss) ? source.oss : {};
  const endpointValue =
    source.ossEndpoint != null
      ? source.ossEndpoint
      : sourceOss.endpoint != null
        ? sourceOss.endpoint
        : base.oss && base.oss.endpoint;
  const bucketValue =
    source.ossBucket != null
      ? source.ossBucket
      : sourceOss.bucket != null
        ? sourceOss.bucket
        : base.oss && base.oss.bucket;
  const prefixValue =
    source.ossPrefix != null
      ? source.ossPrefix
      : sourceOss.prefix != null
        ? sourceOss.prefix
        : base.oss && base.oss.prefix;

  const endpointResult = sanitizeOssEndpoint(endpointValue, options);
  if (!endpointResult.ok) errors.push({ field: 'ossEndpoint', message: endpointResult.error });

  const bucketResult = sanitizeBucket(bucketValue);
  if (!bucketResult.ok) errors.push({ field: 'ossBucket', message: bucketResult.error });

  const prefixResult = sanitizePrefix(prefixValue);
  if (!prefixResult.ok) errors.push({ field: 'ossPrefix', message: prefixResult.error });

  const indexUrl = indexResult.ok ? indexResult.value : String(base.indexUrl || '');
  const endpoint = endpointResult.ok ? endpointResult.value : String((base.oss && base.oss.endpoint) || '');
  const bucket = bucketResult.ok ? bucketResult.value : String((base.oss && base.oss.bucket) || '');
  const prefix = prefixResult.ok ? prefixResult.value : String((base.oss && base.oss.prefix) || '');

  // 配置了个人库后，上传所需的 OSS 字段必须齐全；只读浏览也仍要求能描述仓库。
  if (indexUrl) {
    if (!endpoint) errors.push({ field: 'ossEndpoint', message: '配置个人库时必须填写 OSS Endpoint' });
    if (!bucket) errors.push({ field: 'ossBucket', message: '配置个人库时必须填写 Bucket' });
    if (!prefix) errors.push({ field: 'ossPrefix', message: '配置个人库时必须填写 OSS 前缀' });
  }

  let accessKeyId = source.accessKeyId == null ? String(base.accessKeyId || '') : String(source.accessKeyId).trim();
  if (accessKeyId && !ACCESS_KEY_ID.test(accessKeyId)) {
    errors.push({ field: 'accessKeyId', message: 'AccessKey ID 格式不合法' });
    accessKeyId = String(base.accessKeyId || '');
  }

  let accessKeyEnc = source.accessKeyEnc == null ? String(base.accessKeyEnc || '') : source.accessKeyEnc;
  let accessKeySecretEnc =
    source.accessKeySecretEnc == null ? String(base.accessKeySecretEnc || '') : source.accessKeySecretEnc;
  const clearCredentials = source.clearCredentials === true;
  if (clearCredentials) {
    accessKeyId = '';
    accessKeyEnc = '';
    accessKeySecretEnc = '';
  } else {
    accessKeyEnc = sanitizeSecretBlob(accessKeyEnc);
    accessKeySecretEnc = sanitizeSecretBlob(accessKeySecretEnc);
    if (accessKeyId && !accessKeySecretEnc) {
      errors.push({ field: 'accessKeySecret', message: '填写 AccessKey ID 后必须填写 Secret' });
    }
    if (!accessKeyId && accessKeySecretEnc) {
      errors.push({ field: 'accessKeyId', message: '填写 Secret 后必须填写 AccessKey ID' });
    }
    // 允许只换 Secret 不换 ID；只换 ID 必须同时换 Secret，避免旧 Secret 配新 ID。
    if (accessKeyId && accessKeyId !== String(base.accessKeyId || '') && !String(source.accessKeySecretEnc || '')) {
      if (!source.accessKeySecret) {
        errors.push({ field: 'accessKeySecret', message: '更换 AccessKey ID 时必须重新填写 Secret' });
      }
    }
  }

  const publisherName = sanitizePublisherName(
    source.publisherName == null ? base.publisherName : source.publisherName
  );
  let publisherId = sanitizePublisherId(
    source.publisherId == null ? base.publisherId : source.publisherId
  );
  if (!publisherId) publisherId = createPublisherId();

  // 索引路径与前缀不一致时，上传会写到另一个目录，组件库读不到；只警告不阻断 CDN 映射。
  if (indexUrl && prefix) {
    try {
      const pathname = new URL(indexUrl).pathname;
      if (!pathname.endsWith(`/${prefix}/index.json`)) {
        warnings.push({
          field: 'ossPrefix',
          message: '索引地址路径与 OSS 前缀不一致，上传后可能读不到索引',
        });
      }
    } catch {
      // indexUrl 已通过上面的 URL 校验；这里只是冗余提示。
    }
  }

  if (indexUrl && isOfficialAlias(indexUrl)) {
    if (endpoint && endpoint !== OFFICIAL_OSS.endpoint) {
      warnings.push({ field: 'ossEndpoint', message: '索引指向官方库，但 OSS Endpoint 不是官方地址' });
    }
    if (bucket && bucket !== OFFICIAL_OSS.bucket) {
      warnings.push({ field: 'ossBucket', message: '索引指向官方库，但 Bucket 不是 mimoon' });
    }
    if (prefix && prefix !== OFFICIAL_OSS.prefix) {
      warnings.push({ field: 'ossPrefix', message: '索引指向官方库，但前缀不是 widgets' });
    }
  }

  const config = {
    indexUrl,
    publisherId,
    publisherName,
    oss: { endpoint, bucket, prefix },
    accessKeyId,
    accessKeyEnc,
    accessKeySecretEnc,
  };
  return { ok: errors.length === 0, config, errors, warnings };
}

// 给渲染层的配置快照：不含任何 Secret 明文/密文。
function publicConfig(config, options = {}) {
  const source = isPlainObject(config) ? config : defaultPersonalRepoConfig();
  return {
    officialIndexUrl: OFFICIAL_INDEX_URL,
    officialOss: { ...OFFICIAL_OSS },
    personal: {
      indexUrl: source.indexUrl || '',
      publisherId: source.publisherId || '',
      publisherName: source.publisherName || '',
      oss: {
        endpoint: (source.oss && source.oss.endpoint) || '',
        bucket: (source.oss && source.oss.bucket) || '',
        prefix: (source.oss && source.oss.prefix) || '',
      },
      accessKeyIdMasked: maskAccessKeyId(source.accessKeyId),
      credentialsConfigured: hasCredentials(source),
      encryptionAvailable: options.encryptionAvailable === true,
    },
  };
}

module.exports = {
  OFFICIAL_INDEX_URL,
  OFFICIAL_OSS,
  REPO_IDS,
  defaultPersonalRepoConfig,
  sanitizeRepoUrl,
  sanitizeOssEndpoint,
  sanitizeBucket,
  sanitizePrefix,
  sanitizePersonalRepoConfig,
  publicConfig,
  hasCredentials,
  maskAccessKeyId,
  isOfficialAlias,
  createPublisherId,
};
