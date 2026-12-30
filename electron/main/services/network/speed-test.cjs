// 经本地混合端口测量下载速度：直接向 HTTP 代理发送绝对 URI 的 GET 请求。
// 只用 Cloudflare 的公开测速文件，不携带用户数据；带总时限并允许返回部分样本。

const http = require('node:http');
const { URL } = require('node:url');

const DEFAULT_SPEED_TIMEOUT_MS = 15000;
const DEFAULT_MIN_BYTES = 64 * 1024;

function abortedError(signal) {
  if (signal && signal.reason instanceof Error) return signal.reason;
  const error = new Error('网络测试已取消');
  error.code = 'NETWORK_TEST_ABORTED';
  return error;
}

function describeSpeedError(error) {
  const code = error && error.code;
  if (code === 'ECONNREFUSED') return new Error('无法连接本地代理端口');
  if (code === 'ECONNRESET') return new Error('测速连接被重置');
  if (code === 'ETIMEDOUT') return new Error('测速连接超时');
  return new Error(`测速失败：${(error && error.message) || error}`);
}

function measureDownloadSpeed(options = {}) {
  let target;
  try {
    target = new URL(String(options.url || ''));
  } catch {
    return Promise.reject(new Error('测速地址无效'));
  }
  if (target.protocol !== 'http:') return Promise.reject(new Error('测速地址必须使用 HTTP 协议'));
  const proxyPort = Number(options.proxyPort);
  if (!Number.isInteger(proxyPort) || proxyPort <= 0) {
    return Promise.reject(new Error('本地代理端口无效'));
  }
  const timeoutMs = Number(options.timeoutMs) || DEFAULT_SPEED_TIMEOUT_MS;
  const minBytes =
    options.minBytes === undefined ? DEFAULT_MIN_BYTES : Math.max(0, Number(options.minBytes) || 0);
  const signal = options.signal;
  if (signal && signal.aborted) return Promise.reject(abortedError(signal));

  return new Promise((resolve, reject) => {
    let request = null;
    let settled = false;
    let timer = null;
    let bytes = 0;
    let firstByteMs = null;
    let startedAt = Date.now();

    function cleanup() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal) signal.removeEventListener('abort', onAbort);
    }

    function finish(error, partial = false) {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) {
        reject(error);
        return;
      }
      const durationMs = Math.max(1, Date.now() - startedAt);
      if (bytes < minBytes) {
        reject(new Error(partial ? '测速时限内收到的数据不足' : '测速返回的数据不足'));
        return;
      }
      resolve({
        bytes,
        durationMs,
        mbps: (bytes * 8) / (durationMs / 1000) / 1e6,
        partial,
        firstByteMs,
      });
    }

    function onAbort() {
      const error = abortedError(signal);
      try {
        if (request) request.destroy();
      } catch {}
      finish(error);
    }

    let absolutePath = target.href;
    const hashAt = absolutePath.indexOf('#');
    if (hashAt >= 0) absolutePath = absolutePath.slice(0, hashAt);

    startedAt = Date.now();
    try {
      request = http.request(
        {
          host: '127.0.0.1',
          port: proxyPort,
          method: 'GET',
          path: absolutePath,
          headers: {
            Host: target.host,
            'User-Agent': 'miMoon/1.0 network-test',
            Accept: '*/*',
            Connection: 'close',
          },
        },
        (res) => {
          firstByteMs = Date.now() - startedAt;
          if (res.statusCode !== 200) {
            res.resume();
            finish(new Error(`测速服务返回 HTTP ${res.statusCode}`));
            return;
          }
          res.on('data', (chunk) => {
            bytes += chunk.length;
          });
          res.on('end', () => finish(null, false));
          res.on('error', (error) => finish(describeSpeedError(error)));
        }
      );
    } catch (error) {
      finish(describeSpeedError(error));
      return;
    }

    request.on('error', (error) => {
      if (settled) return;
      finish(describeSpeedError(error));
    });
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      if (settled) return;
      const partial = bytes > 0;
      try {
        if (request) request.destroy();
      } catch {}
      if (partial) finish(null, true);
      else finish(new Error('测速请求超时，未收到数据'));
    }, timeoutMs);
    request.end();
  });
}

module.exports = { measureDownloadSpeed, DEFAULT_SPEED_TIMEOUT_MS, DEFAULT_MIN_BYTES };
