// mihomo 版本解析与 Release 元数据校验：远端信息不可信，资产名称、大小、摘要和地址必须严格匹配。

const {
  CORE_RELEASE_MAX_BYTES,
  CORE_RELEASE_TIMEOUT_MS,
  CORE_RELEASE_TOTAL_TIMEOUT_MS,
  CORE_RELEASES_API_URLS,
  CORE_VERSION,
  CORE_ZIP_MAX_BYTES,
} = require('./constants.cjs');

const VERSION_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const RELEASE_TAG_PATTERN =
  /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parseVersion(value) {
  const text = String(value == null ? '' : value).trim();
  const match = VERSION_PATTERN.exec(text);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function normalizeVersion(value) {
  const text = String(value == null ? '' : value).trim();
  return parseVersion(text) ? (text.startsWith('v') ? text : `v${text}`) : '';
}

function comparePrerelease(left, right) {
  if (!left.length && !right.length) return 0;
  if (!left.length) return 1;
  if (!right.length) return -1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (left[index] === undefined) return -1;
    if (right[index] === undefined) return 1;
    if (left[index] === right[index]) continue;
    const leftNumber = /^\d+$/.test(left[index]);
    const rightNumber = /^\d+$/.test(right[index]);
    if (leftNumber && rightNumber) return Number(left[index]) > Number(right[index]) ? 1 : -1;
    if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
    return left[index] > right[index] ? 1 : -1;
  }
  return 0;
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) throw new Error('内核版本号无效');
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

function parseMihomoVersionOutput(output) {
  const match = /(?:Mihomo|Clash)[^\r\n]*?\b(v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/i.exec(
    String(output == null ? '' : output)
  );
  return match ? normalizeVersion(match[1]) : '';
}

function parseLatestRelease(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('最新内核信息格式无效');
  }
  if (payload.draft === true) throw new Error('最新内核发布尚未完成');
  if (payload.prerelease === true) throw new Error('不自动安装预发布版本');
  const version = String(payload.tag_name || '').trim();
  if (!RELEASE_TAG_PATTERN.test(version)) throw new Error('最新内核版本号格式无效');
  const zipName = `mihomo-windows-amd64-${version}.zip`;
  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  const asset = assets.find((item) => item && item.name === zipName);
  if (!asset) throw new Error(`最新版本没有适配的 Windows 内核包（${zipName}）`);
  const zipSize = Number(asset.size);
  if (!Number.isSafeInteger(zipSize) || zipSize <= 0 || zipSize > CORE_ZIP_MAX_BYTES) {
    throw new Error('最新内核安装包大小无效');
  }
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(asset.digest || '').trim());
  if (!digest) throw new Error('最新内核发布缺少 SHA-256 摘要，无法安全升级');
  let zipUrl;
  try {
    zipUrl = new URL(String(asset.browser_download_url || ''));
  } catch {
    throw new Error('最新内核下载地址无效');
  }
  if (zipUrl.protocol !== 'https:' || zipUrl.hostname !== 'github.com') {
    throw new Error('最新内核下载地址不是受信任的 GitHub 地址');
  }
  const expectedPath = `/MetaCubeX/mihomo/releases/download/${version}/${zipName}`;
  if (zipUrl.pathname !== expectedPath) throw new Error('最新内核下载地址与版本资产不匹配');
  return {
    version,
    zipName,
    zipUrl: zipUrl.toString(),
    zipSize,
    zipSha256: digest[1].toUpperCase(),
  };
}

function errorSummary(error) {
  const texts = [];
  let current = error;
  for (let depth = 0; current && depth < 3; depth += 1) {
    const value = String(current.code || current.message || current);
    if (value && !texts.includes(value)) texts.push(value);
    current = current.cause;
  }
  const text = texts.join(' / ') || '未知错误';
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

function sourceLabel(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url).slice(0, 60);
  }
}

async function readLimitedText(response) {
  const declared = Number(
    response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('content-length')
      : NaN
  );
  if (Number.isFinite(declared) && declared > CORE_RELEASE_MAX_BYTES) {
    throw new Error('响应超过大小上限');
  }
  const reader =
    response.body && typeof response.body.getReader === 'function' ? response.body.getReader() : null;
  if (reader) {
    const parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = Buffer.from(value);
      total += part.length;
      if (total > CORE_RELEASE_MAX_BYTES) throw new Error('响应超过大小上限');
      parts.push(part);
    }
    return Buffer.concat(parts, total).toString('utf8');
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > CORE_RELEASE_MAX_BYTES) throw new Error('响应超过大小上限');
  return buffer.toString('utf8');
}

// 依次尝试镜像与官方 API。每个源各自超时，并共享总时限，避免打开窗口后等待过久。
async function fetchLatestRelease(fetchImpl, options = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('当前运行环境不支持检查内核更新');
  const urls =
    Array.isArray(options.urls) && options.urls.length ? options.urls : CORE_RELEASES_API_URLS;
  const timeoutMs = Number(options.timeoutMs) || CORE_RELEASE_TIMEOUT_MS;
  const totalTimeoutMs = Number(options.totalTimeoutMs) || CORE_RELEASE_TOTAL_TIMEOUT_MS;
  const deadline = Date.now() + totalTimeoutMs;
  const errors = [];
  for (const url of urls) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      errors.push('已超过检查更新的总时限');
      break;
    }
    const wait = Math.max(1, Math.min(timeoutMs, remaining));
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, wait);
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `mimoon/1.0 mihomo/${CORE_VERSION}`,
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!response || !response.ok) {
        throw new Error(`HTTP ${response && response.status ? response.status : '无响应'}`);
      }
      const text = await readLimitedText(response);
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error('返回内容不是有效 JSON');
      }
      return parseLatestRelease(payload);
    } catch (error) {
      const detail = timedOut ? `请求超时（${Math.round(wait / 1000)} 秒）` : errorSummary(error);
      errors.push(`${sourceLabel(url)}：${detail}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`检查 mihomo 更新失败：${errors.join('；') || '没有可用的下载源'}`);
}

module.exports = {
  parseVersion,
  normalizeVersion,
  compareVersions,
  parseMihomoVersionOutput,
  parseLatestRelease,
  fetchLatestRelease,
};
