// 阿里云 OSS 最小客户端：V1 签名 + PUT/DELETE，够在线组件仓库发布使用。
// 不引入 SDK；网络通过注入的 fetchImpl，便于单测与开发模式假 OSS。

const crypto = require('crypto');

const DEFAULT_TIMEOUT_MS = 20000;
const MAX_ERROR_BODY = 4096;

function ossError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

// 对象 key 只允许安全相对路径；prefix 由配置层清洗。
function normalizeObjectKey(key) {
  const value = String(key == null ? '' : key).replace(/\\/g, '/').replace(/^\/+/, '');
  if (!value || value.length > 512 || value.includes('\0')) {
    throw ossError('invalid-key', 'OSS 对象名不合法');
  }
  const parts = value.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw ossError('invalid-key', 'OSS 对象名不合法');
  }
  return parts.join('/');
}

function joinPrefix(prefix, key) {
  const cleanPrefix = String(prefix == null ? '' : prefix).replace(/^\/+|\/+$/g, '');
  const cleanKey = normalizeObjectKey(key);
  return cleanPrefix ? `${cleanPrefix}/${cleanKey}` : cleanKey;
}

// 开发模式 endpoint 可能是 http://127.0.0.1:port，此时用路径风格；真实 OSS 用虚拟主机。
function buildObjectUrl({ endpoint, bucket, key }) {
  const encodedKey = normalizeObjectKey(key)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  const host = String(endpoint || '').replace(/\/+$/, '');
  if (/^http:\/\//i.test(host)) {
    return `${host}/${encodeURIComponent(bucket)}/${encodedKey}`;
  }
  return `https://${bucket}.${host}/${encodedKey}`;
}

function canonicalizedOssHeaders(headers) {
  return Object.entries(headers || {})
    .filter(([name]) => String(name).toLowerCase().startsWith('x-oss-'))
    .map(([name, value]) => [String(name).toLowerCase(), String(value == null ? '' : value).trim()])
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([name, value]) => `${name}:${value}\n`)
    .join('');
}

function canonicalizedResource(bucket, key) {
  return `/${bucket}/${normalizeObjectKey(key)}`;
}

// 生成 V1 StringToSign；导出供测试固定协议细节。
function buildStringToSign(options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const contentType = String(options.contentType || '');
  const contentMd5 = String(options.contentMd5 || '');
  const date = String(options.date || '');
  return [
    method,
    contentMd5,
    contentType,
    date,
    canonicalizedOssHeaders(options.ossHeaders),
    canonicalizedResource(options.bucket, options.key),
  ].join('\n');
}

function signV1(options = {}) {
  const stringToSign = buildStringToSign(options);
  const signature = crypto
    .createHmac('sha1', String(options.accessKeySecret || ''))
    .update(stringToSign, 'utf8')
    .digest('base64');
  return {
    stringToSign,
    signature,
    authorization: `OSS ${options.accessKeyId}:${signature}`,
  };
}

function contentMd5(buffer) {
  return crypto.createHash('md5').update(buffer).digest('base64');
}

// 读取错误响应体，最多 4KB；只用于诊断，不含凭据。
async function readErrorBody(response) {
  try {
    if (!response || !response.body) return '';
    const text = await response.text();
    return String(text || '').slice(0, MAX_ERROR_BODY);
  } catch {
    return '';
  }
}

function statusError(status) {
  if (status === 403) return ossError('forbidden', 'OSS 拒绝写入（检查 RAM 权限、公共读与系统时间）', { status });
  if (status === 404) return ossError('not-found', 'OSS 对象或 Bucket 不存在', { status });
  if (status === 409) return ossError('exists', 'OSS 对象已存在', { status });
  return ossError('http-status', `OSS 返回 HTTP ${status}`, { status });
}

function createOssClient(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;

  async function request({
    method,
    endpoint,
    bucket,
    key,
    body,
    headers,
    allowInsecure,
    accessKeyId,
    accessKeySecret,
  }) {
    if (!allowInsecure && /^http:\/\//i.test(String(endpoint || ''))) {
      throw ossError('insecure', 'OSS 地址必须是 HTTPS');
    }
    const date = new Date().toUTCString();
    const ossHeaders = {};
    for (const [name, value] of Object.entries(headers || {})) {
      if (String(name).toLowerCase().startsWith('x-oss-')) ossHeaders[name] = value;
    }
    const contentType = String((headers && headers['Content-Type']) || '');
    const md5 = String((headers && headers['Content-MD5']) || '');
    const signed = signV1({
      method,
      bucket,
      key,
      date,
      contentType,
      contentMd5: md5,
      ossHeaders,
      accessKeyId,
      accessKeySecret,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(buildObjectUrl({ endpoint, bucket, key }), {
        method,
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          Date: date,
          ...headers,
          Authorization: signed.authorization,
        },
        body,
      });
      if (!response) throw ossError('no-response', 'OSS 没有响应');
      if (response.status < 200 || response.status >= 300) {
        const detail = await readErrorBody(response);
        throw statusError(response.status, detail);
      }
      return { ok: true, status: response.status };
    } catch (error) {
      if (error && error.name === 'AbortError') {
        throw ossError('timeout', 'OSS 请求超时');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // 上传对象；包与媒体用 forbidOverwrite，索引可覆盖。
  async function putObject(input = {}) {
    const body = Buffer.isBuffer(input.body) ? input.body : Buffer.from(input.body || '');
    const key = normalizeObjectKey(input.key);
    const headers = {
      'Content-Type': String(input.contentType || 'application/octet-stream'),
      'Content-MD5': contentMd5(body),
    };
    if (input.cacheControl) headers['Cache-Control'] = String(input.cacheControl);
    if (input.acl) headers['x-oss-object-acl'] = String(input.acl);
    if (input.forbidOverwrite) headers['x-oss-forbid-overwrite'] = 'true';
    return request({
      method: 'PUT',
      endpoint: input.endpoint,
      bucket: input.bucket,
      key,
      body,
      headers,
      allowInsecure: input.allowInsecure,
      accessKeyId: input.accessKeyId,
      accessKeySecret: input.accessKeySecret,
    });
  }

  async function deleteObject(input = {}) {
    return request({
      method: 'DELETE',
      endpoint: input.endpoint,
      bucket: input.bucket,
      key: normalizeObjectKey(input.key),
      headers: {},
      allowInsecure: input.allowInsecure,
      accessKeyId: input.accessKeyId,
      accessKeySecret: input.accessKeySecret,
    });
  }

  // 发布凭据测试：写一个私有探针再删掉；DELETE 失败不当作致命错误。
  async function testCredentials(input = {}) {
    const key = `${String(input.prefix || '').replace(/^\/+|\/+$/g, '')}/.probe/${crypto.randomUUID()}.txt`.replace(/^\/+/, '');
    await putObject({
      endpoint: input.endpoint,
      bucket: input.bucket,
      key,
      body: 'miMoon widget repository probe',
      contentType: 'text/plain; charset=utf-8',
      acl: 'private',
      allowInsecure: input.allowInsecure,
      accessKeyId: input.accessKeyId,
      accessKeySecret: input.accessKeySecret,
    });
    let cleanup = true;
    try {
      await deleteObject({
        endpoint: input.endpoint,
        bucket: input.bucket,
        key,
        allowInsecure: input.allowInsecure,
        accessKeyId: input.accessKeyId,
        accessKeySecret: input.accessKeySecret,
      });
    } catch {
      cleanup = false;
    }
    return { ok: true, cleanup };
  }

  return { putObject, deleteObject, testCredentials };
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  normalizeObjectKey,
  joinPrefix,
  buildObjectUrl,
  canonicalizedOssHeaders,
  canonicalizedResource,
  buildStringToSign,
  signV1,
  createOssClient,
};
