// 内核版本与 Release 元数据：远端信息严格校验，API 镜像失败时按顺序回退。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  compareVersions,
  fetchLatestRelease,
  normalizeVersion,
  parseLatestRelease,
  parseMihomoVersionOutput,
} = require('../../electron/main/services/network/core-release.cjs');

const SHA256 = 'a'.repeat(64);

function releasePayload(version = 'v1.19.36') {
  const zipName = `mihomo-windows-amd64-${version}.zip`;
  return {
    tag_name: version,
    draft: false,
    prerelease: false,
    assets: [
      {
        name: zipName,
        size: 123456,
        digest: `sha256:${SHA256}`,
        browser_download_url: `https://github.com/MetaCubeX/mihomo/releases/download/${version}/${zipName}`,
      },
    ],
  };
}

function jsonResponse(payload) {
  const text = JSON.stringify(payload);
  return {
    ok: true,
    status: 200,
    headers: { get: () => String(Buffer.byteLength(text)) },
    arrayBuffer: async () => Buffer.from(text),
  };
}

test('从 mihomo -v 输出解析版本，并正确比较正式版与预发布版', () => {
  assert.equal(
    parseMihomoVersionOutput(
      'Mihomo Meta v1.19.35 windows amd64 with go1.26.12 Sat Dec 12 09:33:00 UTC 2026\nUse tags: with_gvisor'
    ),
    'v1.19.35'
  );
  assert.equal(parseMihomoVersionOutput('Mihomo Meta dc... windows amd64'), '');
  assert.equal(normalizeVersion('1.19.36'), 'v1.19.36');
  assert.equal(normalizeVersion('latest'), '');
  assert.equal(compareVersions('v1.19.35', 'v1.19.36'), -1);
  assert.equal(compareVersions('v1.19.36', '1.19.36'), 0);
  assert.equal(compareVersions('v1.19.36-beta.11', 'v1.19.36-beta.2'), 1);
  assert.equal(compareVersions('v1.19.36-beta.2', 'v1.19.36'), -1);
  assert.throws(() => compareVersions('v1.19', 'v1.19.36'), /版本号无效/);
});

test('最新 Release 只接受非预发布、固定 Windows 资产、合法大小/摘要与受信任地址', () => {
  const release = parseLatestRelease(releasePayload());
  assert.deepEqual(release, {
    version: 'v1.19.36',
    zipName: 'mihomo-windows-amd64-v1.19.36.zip',
    zipUrl:
      'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-windows-amd64-v1.19.36.zip',
    zipSize: 123456,
    zipSha256: SHA256.toUpperCase(),
  });

  assert.throws(() => parseLatestRelease(null), /格式无效/);
  assert.throws(() => parseLatestRelease({ ...releasePayload(), draft: true }), /发布尚未完成/);
  assert.throws(() => parseLatestRelease({ ...releasePayload(), prerelease: true }), /预发布/);
  assert.throws(() => parseLatestRelease({ ...releasePayload(), tag_name: 'latest' }), /版本号格式无效/);

  const noDigest = releasePayload();
  noDigest.assets[0].digest = '';
  assert.throws(() => parseLatestRelease(noDigest), /缺少 SHA-256 摘要/);

  const wrongHost = releasePayload();
  wrongHost.assets[0].browser_download_url =
    'https://github.example/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-windows-amd64-v1.19.36.zip';
  assert.throws(() => parseLatestRelease(wrongHost), /不是受信任的 GitHub 地址/);

  const wrongPath = releasePayload();
  wrongPath.assets[0].browser_download_url =
    'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.35/mihomo-windows-amd64-v1.19.36.zip';
  assert.throws(() => parseLatestRelease(wrongPath), /下载地址与版本资产不匹配/);

  const wrongName = releasePayload();
  wrongName.assets[0].name = 'mihomo-windows-amd64.zip';
  assert.throws(() => parseLatestRelease(wrongName), /没有适配的 Windows 内核包/);
});

test('检查更新按顺序回退 API 源，带鉴权请求头并返回校验后的 Release', async () => {
  const calls = [];
  const payload = releasePayload('v1.19.37');
  const release = await fetchLatestRelease(
    async (url, options) => {
      calls.push({ url, options });
      if (calls.length === 1) return { ok: false, status: 503 };
      return jsonResponse(payload);
    },
    {
      urls: ['https://first.test/latest', 'https://second.test/latest'],
      timeoutMs: 500,
      totalTimeoutMs: 2000,
    }
  );
  assert.equal(release.version, 'v1.19.37');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://second.test/latest');
  assert.equal(calls[1].options.headers.Accept, 'application/vnd.github+json');
  assert.match(calls[1].options.headers['User-Agent'], /^mimoon\/1\.0 mihomo\//);
  assert.equal(calls[1].options.signal.aborted, false);
});

test('检查更新遇到非 JSON 和全部源失败时给出源级中文错误', async () => {
  await assert.rejects(
    () =>
      fetchLatestRelease(
        async () => ({
          ok: true,
          status: 200,
          headers: { get: () => null },
          arrayBuffer: async () => Buffer.from('<html>not json</html>'),
        }),
        { urls: ['https://bad.test/latest'], timeoutMs: 500, totalTimeoutMs: 2000 }
      ),
    /bad\.test：返回内容不是有效 JSON/
  );

  await assert.rejects(
    () =>
      fetchLatestRelease(
        async (url, options) => {
          if (url.includes('slow')) {
            return new Promise((resolve, reject) => {
              options.signal.addEventListener('abort', () => reject(new Error('aborted')), {
                once: true,
              });
            });
          }
          return { ok: false, status: 503 };
        },
        {
          urls: ['https://fast.test/latest', 'https://slow.test/latest'],
          timeoutMs: 20,
          totalTimeoutMs: 2000,
        }
      ),
    (error) => {
      assert.match(error.message, /检查 mihomo 更新失败/);
      assert.match(error.message, /fast\.test：HTTP 503/);
      assert.match(error.message, /slow\.test：请求超时/);
      return true;
    }
  );
});
