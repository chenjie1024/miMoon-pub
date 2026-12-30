// 更新清单：结构校验与 Ed25519 验签。
// 清单格式见 docs/安装与更新.md；任何字段异常都返回稳定错误码，方便界面提示。

const crypto = require('crypto');
const { canonicalJson } = require('./canonical.cjs');
const { valid } = require('./semver.cjs');

const MAX_NOTES = 4000;
const MAX_URLS = 5;
const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;
const FILE_PATTERN = /^[A-Za-z0-9._-]+\.zip$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

// 带错误码的清单错误。
function manifestError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// 校验 https 地址。
function httpsUrl(value, name) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > 2000) {
    throw manifestError('invalid-url', `${name} 不是有效地址`);
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw manifestError('invalid-url', `${name} 不是有效地址`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw manifestError('invalid-url', `${name} 必须是 https 地址`);
  }
  return text;
}

// 校验单个整数范围。
function integer(value, name, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number) || number < min || number > max) {
    throw manifestError('invalid-field', `${name} 超出允许范围`);
  }
  return number;
}

// 校验安装包描述。
function normalizePackage(input) {
  if (!input || typeof input !== 'object') {
    throw manifestError('invalid-package', '清单缺少安装包信息');
  }
  if (input.platform !== 'win32' || input.arch !== 'x64' || input.format !== 'zip') {
    throw manifestError('unsupported-package', '当前平台不支持这个更新包');
  }
  const file = String(input.file == null ? '' : input.file);
  if (!FILE_PATTERN.test(file)) {
    throw manifestError('invalid-package', '安装包文件名不合法');
  }
  const size = integer(input.size, '安装包大小', 1, MAX_PACKAGE_BYTES);
  const installedSize = integer(input.installedSize, '安装后大小', 1, MAX_PACKAGE_BYTES * 2);
  const sha256 = String(input.sha256 == null ? '' : input.sha256).toLowerCase();
  const asarSha256 = String(input.asarSha256 == null ? '' : input.asarSha256).toLowerCase();
  if (!SHA256_PATTERN.test(sha256) || !SHA256_PATTERN.test(asarSha256)) {
    throw manifestError('invalid-package', '安装包哈希不合法');
  }
  const urls = Array.isArray(input.urls) ? input.urls : [];
  if (urls.length < 1 || urls.length > MAX_URLS) {
    throw manifestError('invalid-package', '安装包地址数量不合法');
  }
  return {
    platform: 'win32',
    arch: 'x64',
    format: 'zip',
    file,
    size,
    installedSize,
    sha256,
    asarSha256,
    urls: urls.map((url, index) => httpsUrl(url, `安装包地址 ${index + 1}`)),
  };
}

// 校验并归一化清单主体。
function normalizeManifest(input, options = {}) {
  if (!input || typeof input !== 'object') {
    throw manifestError('invalid-manifest', '清单格式不正确');
  }
  if (input.schemaVersion !== 1) {
    throw manifestError('unsupported-schema', '更新清单版本不受支持');
  }
  const channel = String(input.channel == null ? '' : input.channel);
  if (channel !== (options.channel || 'stable')) {
    throw manifestError('wrong-channel', '更新渠道不匹配');
  }
  const version = String(input.version == null ? '' : input.version);
  if (!valid(version)) {
    throw manifestError('invalid-version', '清单版本号不合法');
  }
  let minimumVersion = '';
  if (input.minimumVersion != null && input.minimumVersion !== '') {
    minimumVersion = String(input.minimumVersion);
    if (!valid(minimumVersion)) {
      throw manifestError('invalid-version', '最低版本号不合法');
    }
  }
  const rollout = input.rollout == null ? 100 : integer(input.rollout, '灰度比例', 0, 100);
  const notes = String(input.notes == null ? '' : input.notes).slice(0, MAX_NOTES);
  const releasePage = httpsUrl(input.releasePage, '发布页');
  const publishedAt = String(input.publishedAt == null ? '' : input.publishedAt);

  return {
    schemaVersion: 1,
    channel,
    version,
    minimumVersion,
    rollout,
    notes,
    releasePage,
    publishedAt,
    package: normalizePackage(input.package),
  };
}

// 使用公钥验签；公钥表为空时直接报未配置。
function verifyDocument(document, publicKeys = {}) {
  if (!document || typeof document !== 'object') {
    throw manifestError('invalid-manifest', '清单格式不正确');
  }
  if (document.v !== 1) {
    throw manifestError('unsupported-schema', '更新清单版本不受支持');
  }
  if (!document.manifest || typeof document.manifest !== 'object') {
    throw manifestError('invalid-manifest', '清单缺少主体');
  }
  if (!document.sigs || typeof document.sigs !== 'object') {
    throw manifestError('invalid-signature', '清单缺少签名');
  }
  const kids = Object.keys(publicKeys).filter((kid) => typeof publicKeys[kid] === 'string' && publicKeys[kid]);
  if (!kids.length) {
    throw manifestError('no-key', '没有配置更新公钥');
  }
  const message = Buffer.from(canonicalJson({ v: document.v, manifest: document.manifest }), 'utf8');
  let sawKnownKey = false;
  for (const [kid, signature] of Object.entries(document.sigs)) {
    if (!kids.includes(kid) || typeof signature !== 'string') continue;
    sawKnownKey = true;
    try {
      const key = crypto.createPublicKey(publicKeys[kid]);
      if (crypto.verify(null, message, key, Buffer.from(signature, 'base64'))) {
        return { signedBy: kid };
      }
    } catch {
      // 继续尝试下一把钥匙。
    }
  }
  throw manifestError(
    sawKnownKey ? 'invalid-signature' : 'unknown-key',
    sawKnownKey ? '更新清单签名校验失败' : '更新清单使用了未知密钥'
  );
}

module.exports = {
  MAX_NOTES,
  MAX_URLS,
  manifestError,
  normalizeManifest,
  verifyDocument,
};
