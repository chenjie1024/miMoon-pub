// 网络代理领域常量：内核版本、下载来源、配置边界与设置默认值。
// 版本与校验值固定在这里，避免渲染层影响下载目标。

const CORE_VERSION = 'v1.19.35';
const CORE_ZIP_URL =
  'https://github.com/MetaCubeX/mihomo/releases/download/v1.19.35/mihomo-windows-amd64-v1.19.35.zip';
const CORE_RELEASES_API_URL = 'https://api.github.com/repos/MetaCubeX/mihomo/releases/latest';
const CORE_RELEASE_API_MIRROR_PREFIXES = Object.freeze([
  'https://gh-proxy.org/',
  'https://v4.gh-proxy.org/',
  'https://cdn.gh-proxy.org/',
  'https://hk.gh-proxy.org/',
]);
const CORE_RELEASES_API_URLS = Object.freeze([
  ...CORE_RELEASE_API_MIRROR_PREFIXES.map((prefix) => `${prefix}${CORE_RELEASES_API_URL}`),
  CORE_RELEASES_API_URL,
]);
// 查询版本使用短超时和总时限，避免某个镜像卡住导致窗口打开后一直在检测。
const CORE_RELEASE_TIMEOUT_MS = 6000;
const CORE_RELEASE_TOTAL_TIMEOUT_MS = 12000;
const CORE_RELEASE_MAX_BYTES = 512 * 1024;
const CORE_VERSION_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const CORE_VERSION_PROBE_TIMEOUT_MS = 5000;
// GitHub 直连在部分网络不可达，因此同时内置多个公开镜像。镜像只负责传输，
// 下载完成的整个 ZIP 仍必须通过下方固定 SHA-256 校验，才能被解压安装。
const CORE_MIRROR_PREFIXES = Object.freeze([
  'https://gh-proxy.org/',
  'https://v4.gh-proxy.org/',
  'https://cdn.gh-proxy.org/',
  'https://hk.gh-proxy.org/',
  'https://axisnow.gh-proxy.org/',
  'https://v6.gh-proxy.org/',
  'https://githubproxy.cc/',
]);
const CORE_ZIP_MIRRORS = Object.freeze(CORE_MIRROR_PREFIXES.map((prefix) => `${prefix}${CORE_ZIP_URL}`));
// 最后一项是官方地址，分片重试时作为兜底；顺序与下载器约定一致。
const CORE_ZIP_URLS = Object.freeze([...CORE_ZIP_MIRRORS, CORE_ZIP_URL]);
const CORE_ZIP_SIZE = 22403183;
const CORE_DOWNLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
const CORE_DOWNLOAD_CONCURRENCY = 4;
const CORE_DOWNLOAD_IDLE_TIMEOUT_MS = 20000;
const CORE_ZIP_SHA256 = '802BFEDF75C9AE55DBF8140941467DFFB38750E802A2332DC3F6AD66FC436A18';
const CORE_EXE_NAME = 'mihomo.exe';
const CORE_ZIP_MAX_BYTES = 48 * 1024 * 1024;
const CORE_EXE_MAX_BYTES = 96 * 1024 * 1024;
const MAX_CONFIG_BYTES = 4 * 1024 * 1024;
const MAX_PROFILES = 30;
const MAX_PROXIES = 5000;
const MAX_PROXY_GROUPS = 500;
const MAX_PROVIDERS = 100;
const MAX_RULES = 50000;

const MODES = ['rule', 'global', 'direct'];
const TUN_STACKS = ['system', 'gvisor', 'mixed'];
const DEFAULT_MIXED_PORT = 7890;
const MIN_MIXED_PORT = 1024;
const MAX_MIXED_PORT = 65535;
const SYSTEM_PROXY_BYPASS = 'localhost;127.*;10.*;172.16.*;192.168.*;<local>';
const SUBSCRIPTION_USER_AGENT = `clash-verge/v2.6.1 mihomo/${CORE_VERSION}`;
const SUBSCRIPTION_TIMEOUT_MS = 15000;
const IP_INFO_URLS = [
  'https://ipwho.is/?lang=zh-CN&fields=success,ip,country,country_code,region,city,connection',
  'https://api.ip.sb/geoip',
];
const IP_INFO_TIMEOUT_MS = 5000;
// 网络测试使用固定目标：延迟沿用 Clash 习惯的 204 探测，测速只用公开的基准数据。
const NETWORK_DELAY_URL = 'https://www.gstatic.com/generate_204';
const NETWORK_DELAY_TIMEOUT_MS = 5000;
const SPEED_TEST_BYTES = 8 * 1024 * 1024;
const SPEED_TEST_URL = `http://speed.cloudflare.com/__down?bytes=${SPEED_TEST_BYTES}`;
const SPEED_TEST_TIMEOUT_MS = 15000;
// 自动更新只做低频定时任务（最短 15 分钟），不在后台轮询订阅。
const AUTO_UPDATE_MIN_MINUTES = 15;
const AUTO_UPDATE_MAX_MINUTES = 30 * 24 * 60;
const AUTO_UPDATE_DEFAULT_MINUTES = 24 * 60;
// 每个订阅独立保存收藏与最近使用，限制数量避免设置表随使用无限增长。
const MAX_NODE_FAVORITES = 100;
const MAX_NODE_RECENT = 12;
const TRAY_QUICK_NODE_LIMIT = 24;
// 托盘二级菜单不能无限长：主组排第一，其余代理组按配置顺序保留有限项。
const TRAY_QUICK_GROUP_LIMIT = 12;

const NETWORK_DEFAULTS = Object.freeze({
  activeProfileId: '',
  mode: 'rule',
  systemProxy: false,
  tunEnabled: false,
  tunStack: 'system',
  mixedPort: DEFAULT_MIXED_PORT,
  selections: {},
  subscriptionUsage: {},
  subscriptionAutoUpdate: {},
  nodePreferences: {},
  usageReminder: { enabled: true, thresholdPercent: 10, expireDays: 3, notified: {} },
  proxyBackup: null,
});

module.exports = {
  CORE_VERSION,
  CORE_ZIP_URL,
  CORE_RELEASES_API_URL,
  CORE_RELEASE_API_MIRROR_PREFIXES,
  CORE_RELEASES_API_URLS,
  CORE_RELEASE_TIMEOUT_MS,
  CORE_RELEASE_TOTAL_TIMEOUT_MS,
  CORE_RELEASE_MAX_BYTES,
  CORE_VERSION_CHECK_INTERVAL_MS,
  CORE_VERSION_PROBE_TIMEOUT_MS,
  CORE_MIRROR_PREFIXES,
  CORE_ZIP_MIRRORS,
  CORE_ZIP_URLS,
  CORE_ZIP_SIZE,
  CORE_DOWNLOAD_CHUNK_BYTES,
  CORE_DOWNLOAD_CONCURRENCY,
  CORE_DOWNLOAD_IDLE_TIMEOUT_MS,
  CORE_ZIP_SHA256,
  CORE_EXE_NAME,
  CORE_ZIP_MAX_BYTES,
  CORE_EXE_MAX_BYTES,
  MAX_CONFIG_BYTES,
  MAX_PROFILES,
  MAX_PROXIES,
  MAX_PROXY_GROUPS,
  MAX_PROVIDERS,
  MAX_RULES,
  MODES,
  TUN_STACKS,
  DEFAULT_MIXED_PORT,
  MIN_MIXED_PORT,
  MAX_MIXED_PORT,
  SYSTEM_PROXY_BYPASS,
  SUBSCRIPTION_USER_AGENT,
  SUBSCRIPTION_TIMEOUT_MS,
  IP_INFO_URLS,
  IP_INFO_TIMEOUT_MS,
  NETWORK_DELAY_URL,
  NETWORK_DELAY_TIMEOUT_MS,
  SPEED_TEST_BYTES,
  SPEED_TEST_URL,
  SPEED_TEST_TIMEOUT_MS,
  AUTO_UPDATE_MIN_MINUTES,
  AUTO_UPDATE_MAX_MINUTES,
  AUTO_UPDATE_DEFAULT_MINUTES,
  MAX_NODE_FAVORITES,
  MAX_NODE_RECENT,
  TRAY_QUICK_NODE_LIMIT,
  TRAY_QUICK_GROUP_LIMIT,
  NETWORK_DEFAULTS,
};
