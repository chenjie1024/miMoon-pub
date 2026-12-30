// 更新配置：源、公钥、OSS 地址、超时与间隔。发布脚本复用同一份配置。
// 私钥不在仓库中；这里只放公钥。生成方式见 scripts/update-keygen.cjs。
// 更新源只有阿里云 OSS，不再依赖 GitHub。

const OSS = {
  bucket: 'mimoon',
  endpoint: 'oss-cn-shanghai.aliyuncs.com',
  prefix: 'download',
};

const DOWNLOAD_BASE = `https://${OSS.bucket}.${OSS.endpoint}/${OSS.prefix}`;

const config = {
  channel: 'stable',
  oss: OSS,
  downloadBaseUrl: DOWNLOAD_BASE,
  releasePage: `${DOWNLOAD_BASE}/index.html`,
  sources: [
    {
      id: 'oss',
      enabled: true,
      url: `${DOWNLOAD_BASE}/update.json`,
    },
  ],
  // 公钥由 `npm run update:keygen` 生成；私钥保存在用户目录，不进入仓库。
  publicKeys: {
    k1: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAukuTzBNKfoGUXdo3T8OTwp7AkDxxf4DZT1IDz/Y/6es=
-----END PUBLIC KEY-----`,
  },
  timeouts: {
    manifestMs: 6000,
    downloadStallMs: 30000,
    healthMs: 30000,
  },
  intervals: {
    startupDelayMs: 90000,
    autoCheckMs: 6 * 60 * 60 * 1000,
    failureRetryMs: 60 * 60 * 1000,
    manualMinGapMs: 30000,
  },
};

// 开发/测试时可用环境变量注入一把临时公钥，避免把测试私钥写进仓库。
if (process.env.MIMOON_UPDATE_PUBLIC_KEY) {
  config.publicKeys.dev = process.env.MIMOON_UPDATE_PUBLIC_KEY;
}

module.exports = config;
