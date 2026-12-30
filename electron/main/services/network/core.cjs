// mihomo 内核文件与运行目录管理：按固定版本下载、校验 SHA-256、提取 Windows 可执行文件。
// 内核不随应用打包，下载和首次运行均由用户主动触发。

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const {
  CORE_VERSION,
  CORE_ZIP_URLS,
  CORE_ZIP_URL,
  CORE_ZIP_SIZE,
  CORE_ZIP_SHA256,
  CORE_ZIP_MAX_BYTES,
  CORE_MIRROR_PREFIXES,
  CORE_EXE_NAME,
  CORE_EXE_MAX_BYTES,
  CORE_DOWNLOAD_CHUNK_BYTES,
  CORE_DOWNLOAD_CONCURRENCY,
  CORE_DOWNLOAD_IDLE_TIMEOUT_MS,
  CORE_VERSION_PROBE_TIMEOUT_MS,
} = require('./constants.cjs');
const {
  normalizeVersion,
  parseMihomoVersionOutput,
  fetchLatestRelease: fetchLatestReleaseMetadata,
} = require('./core-release.cjs');
const { readCentralDirectory, readEntry } = require('../archive/zip.cjs');

function tailFile(filePath, maxBytes = 4096) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.size) return '';
    const length = Math.min(stat.size, maxBytes);
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, stat.size - length);
      return buffer.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

// mihomo 校验输出带 ANSI 颜色，只保留末尾有信息量的几行，避免把整段输出抛到界面。
function validationOutput(stdout, stderr) {
  const text = [stderr, stdout]
    .filter((item) => item)
    .join('\n')
    .replace(/\u001b\[[0-9;]*m/g, '');
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*time="[^"]*"\s*level=\w+\s+msg="?/, '').trim())
    .filter(Boolean);
  const detail = lines.slice(-2).join('；');
  return detail.length > 280 ? `${detail.slice(0, 280)}…` : detail;
}

function errorSummary(error) {
  const texts = [];
  let current = error;
  for (let depth = 0; current && depth < 4; depth++) {
    const value = String(current.code || current.message || current);
    if (value && !texts.includes(value)) texts.push(value);
    current = current.cause;
  }
  const text = texts.join(' / ') || '未知错误';
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

function sourceLabel(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url).slice(0, 60);
  }
}

// 分片下载完整文件：并发请求固定 Range，每个分片失败或超时后依次轮换下载源。
// 镜像只负责传输，调用方仍须对整个 Buffer 做固定 SHA-256 校验后再落盘。
async function downloadInChunks(options = {}) {
  const {
    fetchImpl,
    urls,
    totalBytes,
    chunkBytes = CORE_DOWNLOAD_CHUNK_BYTES,
    concurrency = CORE_DOWNLOAD_CONCURRENCY,
    idleTimeoutMs = CORE_DOWNLOAD_IDLE_TIMEOUT_MS,
    userAgent = `mimoon/1.0 mihomo/${CORE_VERSION}`,
    onProgress,
  } = options;
  if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持内核下载');
  if (!Array.isArray(urls) || !urls.length) throw new Error('缺少内核下载源');
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) throw new Error('内核文件大小无效');
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes <= 0) throw new Error('分片大小无效');

  const chunks = [];
  for (let start = 0, index = 0; start < totalBytes; start += chunkBytes, index++) {
    chunks.push({ index, start, end: Math.min(totalBytes - 1, start + chunkBytes - 1) });
  }
  const buffers = new Array(chunks.length);
  let nextIndex = 0;
  let received = 0;
  let lastReport = 0;
  let failure = null;
  const report = (force) => {
    if (typeof onProgress !== 'function') return;
    const now = Date.now();
    if (!force && now - lastReport < 120) return;
    lastReport = now;
    onProgress({ received, total: totalBytes });
  };
  report(true);

  async function fetchOne(chunk, source) {
    const controller = new AbortController();
    let timedOut = false;
    let timer = null;
    let response = null;
    let reader = null;
    let got = 0;
    const armTimeout = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, idleTimeoutMs);
    };
    try {
      armTimeout();
      response = await fetchImpl(source, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': userAgent,
          Range: `bytes=${chunk.start}-${chunk.end}`,
        },
      });
      if (!response || !response.ok) throw new Error(`HTTP ${response && response.status ? response.status : '无响应'}`);
      if (response.status !== 206) throw new Error(`下载源不支持分片（HTTP ${response.status}）`);
      const rangeHeader = response.headers && typeof response.headers.get === 'function' ? response.headers.get('content-range') : '';
      const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(String(rangeHeader || '').trim());
      if (
        !match ||
        Number(match[1]) !== chunk.start ||
        Number(match[2]) !== chunk.end ||
        Number(match[3]) !== totalBytes
      ) {
        throw new Error('下载源返回的分片范围不匹配');
      }
      const expected = chunk.end - chunk.start + 1;
      reader = response.body && typeof response.body.getReader === 'function' ? response.body.getReader() : null;
      const parts = [];
      if (reader) {
        for (;;) {
          armTimeout();
          const { done, value } = await reader.read();
          if (done) break;
          const part = Buffer.from(value);
          got += part.length;
          received += part.length;
          if (got > expected) throw new Error('下载源返回的分片超出预期长度');
          parts.push(part);
          report(false);
        }
      } else {
        const whole = Buffer.from(await response.arrayBuffer());
        got = whole.length;
        received += got;
        if (got > expected) throw new Error('下载源返回的分片超出预期长度');
        parts.push(whole);
        report(false);
      }
      if (got !== expected) throw new Error(`分片长度不完整（${got}/${expected}）`);
      return Buffer.concat(parts, expected);
    } catch (error) {
      received -= got;
      try {
        if (reader) await reader.cancel();
        else if (response && response.body && typeof response.body.cancel === 'function') await response.body.cancel();
      } catch {}
      const detail = timedOut ? `请求超时（${Math.round(idleTimeoutMs / 1000)} 秒无进展）` : errorSummary(error);
      throw new Error(detail);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function fetchChunk(chunk) {
    // 前 n-1 个是镜像，最后一项是官方地址；按分片轮换镜像，官方只在镜像全部失败后尝试。
    const mirrors = urls.length > 1 ? urls.slice(0, -1) : urls;
    const fallback = urls.length > 1 ? urls[urls.length - 1] : null;
    const order = [];
    for (let offset = 0; offset < mirrors.length; offset++) {
      order.push(mirrors[(chunk.index + offset) % mirrors.length]);
    }
    if (fallback) order.push(fallback);
    const errors = [];
    for (const source of order) {
      try {
        return await fetchOne(chunk, source);
      } catch (error) {
        errors.push(`${sourceLabel(source)}：${String((error && error.message) || error).slice(0, 140)}`);
      }
    }
    throw new Error(`分片 ${chunk.index + 1}/${chunks.length} 在所有下载源均失败（${errors.join('；')}）`);
  }

  async function worker() {
    while (!failure) {
      const index = nextIndex++;
      if (index >= chunks.length) return;
      try {
        buffers[index] = await fetchChunk(chunks[index]);
      } catch (error) {
        if (!failure) failure = error;
        return;
      }
    }
  }

  const wanted = Number(concurrency);
  const workerCount = Math.max(1, Math.min(chunks.length, Number.isFinite(wanted) ? Math.trunc(wanted) : 1));
  const workers = Array.from({ length: workerCount }, worker);
  await Promise.all(workers);
  if (failure) throw failure;
  report(true);
  const complete = Buffer.concat(buffers, totalBytes);
  if (complete.length !== totalBytes) throw new Error('内核下载数据长度不完整');
  return complete;
}

function createCoreManager(options = {}) {
  const userDataPath = String(options.userDataPath || '');
  if (!userDataPath) throw new Error('缺少用户数据目录');
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const execFileImpl = options.execFileImpl || execFile;
  // 不能叫 network：Windows 不区分大小写，会与 Chromium 的 Network 数据目录冲突。
  const rootDir = path.join(userDataPath, 'network-proxy');
  const binDir = path.join(rootDir, 'bin');
  const runtimeDir = path.join(rootDir, 'runtime');
  const exePath = path.join(binDir, CORE_EXE_NAME);
  const zipPath = path.join(rootDir, `mihomo-${CORE_VERSION}-win.zip`);
  const metaPath = path.join(binDir, 'core.json');
  const logPath = path.join(runtimeDir, 'mihomo.stdout.log');
  const errorLogPath = path.join(runtimeDir, 'mihomo.stderr.log');
  const configPath = path.join(runtimeDir, 'config.yaml');
  const pidFile = path.join(runtimeDir, 'elevated.pid');
  const stopFile = path.join(runtimeDir, 'elevated.stop');
  const helperPath = path.join(runtimeDir, 'elevated-helper.ps1');
  const launcherPath = path.join(runtimeDir, 'elevated-launcher.ps1');
  const elevationErrorPath = path.join(runtimeDir, 'elevated-error.log');
  const uid = typeof process.getuid === 'function' ? String(process.getuid()) : '';
  const pidSuffix = `${process.pid}${uid ? `-${uid}` : ''}`;

  const paths = {
    rootDir,
    binDir,
    runtimeDir,
    exePath,
    zipPath,
    metaPath,
    logPath,
    errorLogPath,
    configPath,
    pidFile: `${pidFile}-${pidSuffix}`,
    stopFile: `${stopFile}-${pidSuffix}`,
    helperPath,
    launcherPath,
    elevationErrorPath,
  };
  let detectedVersion = '';
  let detectionTask = null;

  function ensureDirs() {
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(runtimeDir, { recursive: true });
  }

  function info() {
    let installed = false;
    let size = 0;
    try {
      const stat = fs.statSync(exePath);
      installed = stat.isFile() && stat.size > 0;
      size = installed ? stat.size : 0;
    } catch {
      installed = false;
    }
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      meta = {};
    }
    return {
      installed,
      path: installed ? exePath : '',
      version: installed ? String(detectedVersion || meta.version || CORE_VERSION) : CORE_VERSION,
      size,
    };
  }

  // 直接运行本地 `mihomo.exe -v`，避免只依赖可被手改或陈旧的 meta 文件版本。
  function detectVersion(detectOptions = {}) {
    if (!info().installed) {
      detectedVersion = '';
      return Promise.resolve('');
    }
    if (detectionTask) return detectionTask;
    const timeout = Number(detectOptions.timeoutMs) || CORE_VERSION_PROBE_TIMEOUT_MS;
    detectionTask = new Promise((resolve, reject) => {
      execFileImpl(
        exePath,
        ['-v'],
        { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 },
        (error, stdout, stderr) => {
          if (error) {
            reject(new Error(`无法读取 mihomo 版本：${error.message || '运行失败'}`));
            return;
          }
          const version = parseMihomoVersionOutput(
            [stdout, stderr].filter((item) => item).join('\n')
          );
          if (!version) {
            reject(new Error('无法解析 mihomo 版本信息'));
            return;
          }
          detectedVersion = version;
          resolve(version);
        }
      );
    }).finally(() => {
      detectionTask = null;
    });
    return detectionTask;
  }

  function fetchLatestRelease() {
    return fetchLatestReleaseMetadata(fetchImpl);
  }

  // 更新订阅前让已安装的内核做只读预检；校验文件用随机临时名，不碰最近一次生成的真配置。
  function validateConfig(text, checkOptions = {}) {
    if (!info().installed) {
      return Promise.reject(new Error('尚未安装 mihomo 内核，无法校验订阅配置'));
    }
    ensureDirs();
    const tempPath = path.join(
      runtimeDir,
      `config.validate-${process.pid}-${crypto.randomBytes(6).toString('hex')}.yaml`
    );
    const timeout = Number(checkOptions.timeoutMs) || 12000;
    return new Promise((resolve, reject) => {
      try {
        fs.writeFileSync(tempPath, String(text || ''), 'utf8');
      } catch (error) {
        reject(new Error(`无法写入临时校验文件：${error.message || error}`));
        return;
      }
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        try {
          fs.rmSync(tempPath, { force: true });
        } catch {}
        if (error) reject(error);
        else resolve({ ok: true });
      };
      try {
        execFileImpl(
          exePath,
          ['-t', '-d', runtimeDir, '-f', tempPath],
          { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 512 * 1024 },
          (error, stdout, stderr) => {
            if (!error) {
              finish(null);
              return;
            }
            if (error.killed || error.code === 'ETIMEDOUT') {
              finish(new Error('mihomo 配置校验超时，请稍后重试'));
              return;
            }
            const detail = validationOutput(stdout, stderr);
            finish(new Error(`订阅配置未通过 mihomo 校验${detail ? `：${detail}` : ''}`));
          }
        );
      } catch (error) {
        finish(new Error(`无法启动 mihomo 配置校验：${error.message || error}`));
      }
    });
  }

  async function download(onProgress, release) {
    if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持内核下载');
    const target = release || {
      version: CORE_VERSION,
      zipUrl: CORE_ZIP_URL,
      zipSize: CORE_ZIP_SIZE,
      zipSha256: CORE_ZIP_SHA256,
    };
    const version = normalizeVersion(target.version);
    const zipSize = Number(target.zipSize);
    const zipSha256 = String(target.zipSha256 || '').toUpperCase();
    let zipUrl;
    try {
      zipUrl = new URL(String(target.zipUrl || ''));
    } catch {
      zipUrl = null;
    }
    if (
      !version ||
      !zipUrl ||
      zipUrl.protocol !== 'https:' ||
      !Number.isSafeInteger(zipSize) ||
      zipSize <= 0 ||
      zipSize > CORE_ZIP_MAX_BYTES ||
      !/^[0-9A-F]{64}$/.test(zipSha256)
    ) {
      throw new Error('内核升级信息无效');
    }
    const targetZip =
      zipUrl.toString() === CORE_ZIP_URL && version === CORE_VERSION
        ? zipPath
        : path.join(rootDir, `mihomo-${version}-win.zip`);
    const urls =
      targetZip === zipPath
        ? CORE_ZIP_URLS
        : [...CORE_MIRROR_PREFIXES.map((prefix) => `${prefix}${zipUrl.toString()}`), zipUrl.toString()];
    ensureDirs();
    const part = `${targetZip}.part`;
    let staging = '';
    let backupExe = '';
    try {
      fs.rmSync(part, { force: true });
      const buffer = await downloadInChunks({
        fetchImpl,
        urls,
        totalBytes: zipSize,
        onProgress,
      });
      const digest = crypto.createHash('sha256').update(buffer).digest('hex').toUpperCase();
      if (digest !== zipSha256) {
        throw new Error('内核压缩包 SHA-256 校验失败，已拒绝安装');
      }
      fs.writeFileSync(part, buffer);
      staging = `${targetZip}.staging`;
      fs.rmSync(staging, { force: true });
      fs.renameSync(part, staging);
      const entries = await readCentralDirectory(staging, {
        maxEntries: 100,
        maxTotalBytes: CORE_EXE_MAX_BYTES,
      });
      const exeEntry =
        entries.find((entry) => !entry.directory && /^mihomo[^/\\]*\.exe$/i.test(path.basename(entry.name))) ||
        entries.find((entry) => !entry.directory && /\.exe$/i.test(entry.name));
      if (!exeEntry) throw new Error('内核压缩包中未找到可执行文件');
      if (exeEntry.size > CORE_EXE_MAX_BYTES) throw new Error('内核文件超过允许大小');
      const exeBuffer = await readEntry(staging, exeEntry);
      const nextExe = `${exePath}.new`;
      fs.writeFileSync(nextExe, exeBuffer);
      backupExe = `${exePath}.prev`;
      try {
        fs.rmSync(backupExe, { force: true });
        let hadPrevious = false;
        try {
          fs.statSync(exePath);
          fs.renameSync(exePath, backupExe);
          hadPrevious = true;
        } catch (error) {
          if (!error || error.code !== 'ENOENT') throw error;
        }
        try {
          fs.renameSync(nextExe, exePath);
          fs.rmSync(targetZip, { force: true });
          fs.renameSync(staging, targetZip);
          fs.writeFileSync(
            metaPath,
            JSON.stringify(
              {
                version,
                zipSha256: digest,
                exeSha256: crypto.createHash('sha256').update(exeBuffer).digest('hex'),
                installedAt: Date.now(),
              },
              null,
              2
            ),
            'utf8'
          );
          if (hadPrevious) fs.rmSync(backupExe, { force: true });
          if (targetZip !== zipPath) fs.rmSync(zipPath, { force: true });
        } catch (error) {
          try {
            fs.rmSync(exePath, { force: true });
            if (hadPrevious) fs.renameSync(backupExe, exePath);
          } catch {}
          throw error;
        }
      } catch (error) {
        fs.rmSync(nextExe, { force: true });
        throw error;
      }
      detectedVersion = version;
      const result = info();
      return result;
    } catch (error) {
      throw new Error(`内核下载失败：${String((error && error.message) || error)}`);
    } finally {
      try {
        // 校验/解压失败时 part 仍可能存在，必须无条件清理。
        fs.rmSync(part, { force: true });
      } catch {}
      if (staging) {
        try {
          fs.rmSync(staging, { force: true });
        } catch {}
      }
    }
  }

  function readLogs(maxBytes = 6000) {
    return { stdout: tailFile(logPath, maxBytes), stderr: tailFile(errorLogPath, maxBytes) };
  }

  function readElevationError() {
    return tailFile(elevationErrorPath, 1000).trim();
  }

  return {
    paths,
    info,
    download,
    detectVersion,
    fetchLatestRelease,
    validateConfig,
    ensureDirs,
    readLogs,
    readElevationError,
    tailFile,
  };
}

module.exports = { createCoreManager, downloadInChunks, tailFile };
