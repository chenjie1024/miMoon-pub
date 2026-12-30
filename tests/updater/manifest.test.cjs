const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { canonicalJson } = require('../../electron/main/services/updater/canonical.cjs');
const {
  normalizeManifest,
  verifyDocument,
} = require('../../electron/main/services/updater/manifest.cjs');

function keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey,
  };
}

function manifest(overrides = {}) {
  return {
    schemaVersion: 1,
    channel: 'stable',
    version: '0.2.1',
    minimumVersion: '0.2.0',
    rollout: 100,
    publishedAt: '2026-11-25T08:00:00.000Z',
    notes: '新增：安装与更新',
    releasePage: 'https://github.com/chenjie1024/miMoon-pub/releases',
    package: {
      platform: 'win32',
      arch: 'x64',
      format: 'zip',
      file: 'miMoon-0.2.1-x64.zip',
      size: 1000,
      installedSize: 2000,
      sha256: 'a'.repeat(64),
      asarSha256: 'b'.repeat(64),
      urls: ['https://github.com/chenjie1024/miMoon-pub/releases/download/v0.2.1/miMoon-0.2.1-x64.zip'],
    },
    ...overrides,
  };
}

function sign(document, privateKey) {
  const message = Buffer.from(canonicalJson({ v: 1, manifest: document.manifest }), 'utf8');
  return {
    v: 1,
    manifest: document.manifest,
    sigs: { k1: crypto.sign(null, message, privateKey).toString('base64') },
  };
}

test('manifest：合法清单通过校验与验签', () => {
  const { publicPem, privateKey } = keypair();
  const normalized = normalizeManifest(manifest(), { channel: 'stable' });
  assert.equal(normalized.version, '0.2.1');
  const document = sign({ manifest: manifest() }, privateKey);
  const result = verifyDocument(document, { k1: publicPem });
  assert.equal(result.signedBy, 'k1');
});

test('manifest：篡改字段后验签失败', () => {
  const { publicPem, privateKey } = keypair();
  const document = sign({ manifest: manifest() }, privateKey);
  document.manifest.notes = '被篡改的说明';
  assert.throws(() => verifyDocument(document, { k1: publicPem }), /签名校验失败/);
});

test('manifest：未知密钥与未配置公钥', () => {
  const { publicPem, privateKey } = keypair();
  const document = sign({ manifest: manifest() }, privateKey);
  assert.throws(() => verifyDocument(document, { other: publicPem }), /未知密钥/);
  assert.throws(() => verifyDocument(document, {}), /没有配置更新公钥/);
});

test('manifest：拒绝 http 地址、非法版本与未知 schema', () => {
  assert.throws(
    () =>
      normalizeManifest(
        manifest({ package: { ...manifest().package, urls: ['http://example.com/a.zip'] } }),
        { channel: 'stable' }
      ),
    /https/
  );
  assert.throws(() => normalizeManifest(manifest({ version: '0.2' })), /版本号不合法/);
  assert.throws(() => normalizeManifest(manifest({ schemaVersion: 2 })), /版本不受支持/);
});
