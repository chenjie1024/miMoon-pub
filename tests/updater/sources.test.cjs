const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { canonicalJson } = require('../../electron/main/services/updater/canonical.cjs');
const { fetchManifest } = require('../../electron/main/services/updater/sources.cjs');

const privateKey = crypto.generateKeyPairSync('ed25519').privateKey;
const publicKey = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' });

function document(version = '0.2.1') {
  const manifest = {
    schemaVersion: 1,
    channel: 'stable',
    version,
    minimumVersion: '0.2.0',
    rollout: 100,
    publishedAt: '2026-11-25T08:00:00.000Z',
    notes: '测试',
    releasePage: 'https://github.com/chenjie1024/miMoon-pub/releases',
    package: {
      platform: 'win32',
      arch: 'x64',
      format: 'zip',
      file: `miMoon-${version}-x64.zip`,
      size: 1000,
      installedSize: 2000,
      sha256: 'a'.repeat(64),
      asarSha256: 'b'.repeat(64),
      urls: [`https://github.com/chenjie1024/miMoon-pub/releases/download/v${version}/miMoon-${version}-x64.zip`],
    },
  };
  const message = Buffer.from(canonicalJson({ v: 1, manifest }), 'utf8');
  return {
    v: 1,
    manifest,
    sigs: { k1: crypto.sign(null, message, privateKey).toString('base64') },
  };
}

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('sources：第一个源失败后回退到第二个源', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    if (url.includes('bad')) return response({ error: 'down' }, 503);
    return response(document());
  };
  const result = await fetchManifest({
    sources: [
      { id: 'bad', url: 'https://bad.example/update.json' },
      { id: 'good', url: 'https://good.example/update.json' },
    ],
    publicKeys: { k1: publicKey },
    channel: 'stable',
    fetchImpl,
  });
  assert.equal(calls, 2);
  assert.equal(result.source.id, 'good');
  assert.equal(result.manifest.version, '0.2.1');
});

test('sources：全部失败时返回 no-source 与每个源的错误', async () => {
  const fetchImpl = async () => response({}, 500);
  await assert.rejects(
    () =>
      fetchManifest({
        sources: [
          { id: 'a', url: 'https://a.example/update.json' },
          { id: 'b', url: 'https://b.example/update.json' },
        ],
        publicKeys: { k1: publicKey },
        channel: 'stable',
        fetchImpl,
      }),
    (error) => {
      assert.equal(error.code, 'no-source');
      assert.equal(error.attempts.length, 2);
      return true;
    }
  );
});

test('sources：未知公钥的清单会被拒绝并回退', async () => {
  const fetchImpl = async () => response(document());
  await assert.rejects(
    () =>
      fetchManifest({
        sources: [{ id: 'a', url: 'https://a.example/update.json' }],
        publicKeys: { other: publicKey },
        channel: 'stable',
        fetchImpl,
      }),
    (error) => {
      assert.equal(error.code, 'no-source');
      assert.equal(error.attempts[0].code, 'unknown-key');
      return true;
    }
  );
});
