// 下载应用包：流式写盘、进度、大小/哈希校验、失败换源。
// 只写入调用方指定的临时目录；校验失败的文件会被删除，绝不会被执行。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 计算文件的 SHA-256。
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

// 删除临时文件，忽略不存在。
function removeFile(file) {
  try {
    fs.unlinkSync(file);
  } catch {
    // 文件可能尚未创建。
  }
}

// 下载单个地址到临时文件；返回实际字节数。
async function downloadOne(options) {
  const url = options.url;
  const part = options.part;
  const expectedSize = options.size;
  const fetchImpl = options.fetchImpl;
  const onProgress = options.onProgress;
  const externalSignal = options.signal;
  const stallMs = Number(options.stallMs) > 0 ? Number(options.stallMs) : 30000;

  const controller = new AbortController();
  let cancelled = false;
  const onAbort = () => {
    cancelled = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      const error = new Error('下载已取消');
      error.code = 'cancelled';
      throw error;
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  let stallTimer = null;
  const touch = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(), stallMs);
  };

  let handle = null;
  let received = 0;
  let failure = null;
  try {
    touch();
    const response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'miMoon-update/1' },
    });
    if (!response || response.status !== 200) {
      throw Object.assign(new Error(`下载失败：HTTP ${response ? response.status : '无响应'}`), {
        code: 'http-status',
      });
    }
    if (!response.body) {
      throw Object.assign(new Error('下载响应没有内容'), { code: 'empty-body' });
    }

    handle = await fs.promises.open(part, 'w');
    const reader = response.body.getReader();
    let lastReport = 0;
    for (;;) {
      touch();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.byteLength;
      if (received > expectedSize) {
        throw Object.assign(new Error('下载内容超过清单大小'), { code: 'size-mismatch' });
      }
      await handle.write(value);
      const now = Date.now();
      if (onProgress && (now - lastReport > 120 || received === expectedSize)) {
        lastReport = now;
        onProgress({ received, total: expectedSize });
      }
    }
    await handle.close();
    handle = null;
    touch();

    if (received !== expectedSize) {
      throw Object.assign(new Error('下载大小与清单不一致'), { code: 'size-mismatch' });
    }
    const actual = await sha256File(part);
    if (actual !== options.sha256) {
      throw Object.assign(new Error('下载文件哈希与清单不一致'), { code: 'hash-mismatch' });
    }
  } catch (error) {
    failure = error;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (handle) {
      try {
        await handle.close();
      } catch {
        // 忽略关闭失败。
      }
    }
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
  if (cancelled) {
    const error = new Error('下载已取消');
    error.code = 'cancelled';
    throw error;
  }
  if (failure) throw failure;
  return received;
}

// 依次尝试多个地址；返回成功地址与文件路径。
async function downloadPackage(options = {}) {
  const destination = options.destination;
  const urls = Array.isArray(options.urls) ? options.urls : [];
  const part = `${destination}.part`;
  const attempts = [];
  fs.mkdirSync(path.dirname(destination), { recursive: true });

  if (!urls.length) {
    const error = new Error('没有可用的下载地址');
    error.code = 'no-url';
    throw error;
  }

  for (const url of urls) {
    removeFile(part);
    try {
      await downloadOne({
        url,
        part,
        size: options.size,
        sha256: options.sha256,
        fetchImpl: options.fetchImpl || globalThis.fetch,
        onProgress: options.onProgress,
        signal: options.signal,
        stallMs: options.stallMs,
      });
      try {
        fs.renameSync(part, destination);
      } catch (error) {
        removeFile(part);
        throw Object.assign(new Error('保存更新包失败'), { code: 'rename-failed', cause: error });
      }
      return { path: destination, url, size: options.size };
    } catch (error) {
      removeFile(part);
      attempts.push({ url, code: (error && error.code) || 'download-failed', message: (error && error.message) || '' });
      if (error && error.code === 'cancelled') break;
    }
  }

  const error = new Error('更新包下载失败');
  error.code = 'download-failed';
  error.attempts = attempts;
  throw error;
}

module.exports = {
  sha256File,
  downloadPackage,
};
