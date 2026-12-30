// 订阅 YAML 的白名单清洗与运行配置生成。
// 只保留代理规则相关内容，端口、控制器地址、secret、TUN 与 DNS 监听一律由宿主决定。

const crypto = require('node:crypto');
const yaml = require('../../../../vendor/js-yaml.min.js');
const {
  MAX_CONFIG_BYTES,
  MAX_PROXIES,
  MAX_PROXY_GROUPS,
  MAX_PROVIDERS,
  MAX_RULES,
  MODES,
  TUN_STACKS,
} = require('./constants.cjs');

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// 读取 short-id 原文时也允许同一份配置中的 !!int、!!bool 等显式标签。
const RAW_SCALAR_SCHEMA = yaml.FAILSAFE_SCHEMA.extend({
  explicit: yaml.JSON_SCHEMA.implicit.map(({ tag }) => new yaml.Type(tag, { kind: 'scalar' })),
});
const DNS_KEYS = [
  'enhanced-mode',
  'fake-ip-range',
  'fake-ip-filter',
  'fake-ip-filter-mode',
  'nameserver',
  'default-nameserver',
  'fallback',
  'fallback-filter',
  'nameserver-policy',
  'proxy-server-nameserver',
  'direct-nameserver',
  'respect-rules',
  'use-hosts',
  'cache-algorithm',
  'cache-max-size',
];
const DNS_DEFAULTS = {
  nameserver: ['223.5.5.5', '119.29.29.29'],
  'default-nameserver': ['223.5.5.5', '119.29.29.29'],
  'enhanced-mode': 'fake-ip',
  'fake-ip-range': '198.18.0.1/16',
};
const GEO_KEYS = [
  'geodata-mode',
  'geodata-loader',
  'geodata-url',
  'geosite-url',
  'geo-auto-update',
  'geo-auto-update-interval',
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// 只复制普通 JSON 值并屏蔽原型相关键，避免 YAML 文档影响宿主对象原型。
function safeClone(value, depth = 0) {
  if (depth > 24) throw new Error('订阅配置层级过深');
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => safeClone(item, depth + 1));
  if (!isObject(value)) return undefined;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (BLOCKED_KEYS.has(key)) continue;
    out[key] = safeClone(child, depth + 1);
  }
  return out;
}

function cleanName(value, label) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw new Error(`${label}缺少名称`);
  if (name.length > 160) throw new Error(`${label}名称过长`);
  return name;
}

function safeHttpUrl(value, label) {
  let url;
  try {
    url = new URL(String(value || ''));
  } catch {
    throw new Error(`${label}地址无效，仅支持 http/https`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${label}地址无效，仅支持 http/https`);
  }
  return url.toString();
}

function positiveInt(value, fallback, limit = 30 * 24 * 3600) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(limit, Math.round(number));
}

function sanitizeProviders(input, kind, profileId) {
  if (input == null) return undefined;
  if (!isObject(input)) throw new Error(`${kind} 必须是映射`);
  const entries = Object.entries(input);
  if (entries.length > MAX_PROVIDERS) throw new Error(`${kind} 数量过多`);
  const out = {};
  for (const [rawName, rawItem] of entries) {
    const name = cleanName(rawName, kind);
    if (!isObject(rawItem)) throw new Error(`${kind} “${name}” 格式无效`);
    const label = kind === 'rule-providers' ? '规则集合' : '代理集合';
    const type = rawItem.type == null ? 'http' : String(rawItem.type).trim().toLowerCase();
    // 部分订阅自带 inline 规则集合，不需要网络地址，直接由订阅里的 payload 提供规则。
    if (kind === 'rule-providers' && type === 'inline') {
      const behavior = String(rawItem.behavior || '');
      if (!['domain', 'ipcidr', 'classical', 'mac'].includes(behavior)) {
        throw new Error(`规则集合 “${name}” 的 behavior 无效`);
      }
      if (!Array.isArray(rawItem.payload) || rawItem.payload.length > MAX_RULES) {
        throw new Error(`规则集合 “${name}” 的 inline payload 格式无效`);
      }
      if (rawItem.payload.some((line) => typeof line !== 'string')) {
        throw new Error(`规则集合 “${name}” 的 inline payload 必须是字符串数组`);
      }
      out[name] = {
        type: 'inline',
        behavior,
        payload: rawItem.payload.map((line) => line.slice(0, 4096)),
      };
      continue;
    }
    // 部分订阅会把集合写成 https 类型；mihomo 只识别 http，但地址仍可保留 https。
    if (type !== 'http' && type !== 'https') {
      throw new Error(`${label} “${name}” 仅支持 http/https${kind === 'rule-providers' ? '/inline' : ''} 类型`);
    }
    const url = safeHttpUrl(rawItem.url, `${kind} “${name}”`);
    // 各订阅共用运行目录。换订阅或同名集合换源后不能复用旧内容。
    const hash = crypto.createHash('sha1').update(JSON.stringify([profileId, kind, name, url])).digest('hex');
    const item = {
      type: 'http',
      url,
      path: `${kind === 'rule-providers' ? 'rules' : 'providers'}/${hash}.yaml`,
      interval: positiveInt(rawItem.interval, 86400),
    };
    const optional = ['proxy', 'filter', 'exclude-filter', 'exclude-type', 'behavior', 'format', 'health-check', 'override'];
    for (const key of optional) {
      if (rawItem[key] !== undefined) item[key] = safeClone(rawItem[key]);
    }
    if (kind === 'rule-providers') {
      const behavior = String(item.behavior || '');
      if (!['domain', 'ipcidr', 'classical', 'mac'].includes(behavior)) {
        throw new Error(`规则集合 “${name}” 的 behavior 无效`);
      }
      item.behavior = behavior;
    }
    out[name] = item;
  }
  return out;
}

function sanitizeDns(input) {
  const source = isObject(input) ? input : {};
  const dns = {};
  for (const key of DNS_KEYS) {
    if (source[key] !== undefined) dns[key] = safeClone(source[key]);
  }
  for (const [key, value] of Object.entries(DNS_DEFAULTS)) {
    if (dns[key] === undefined || dns[key] === null || dns[key] === '') dns[key] = value;
  }
  return dns;
}

function sanitizeProxies(input, raw) {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new Error('proxies 必须是数组');
  if (input.length > MAX_PROXIES) throw new Error(`代理节点最多 ${MAX_PROXIES} 个`);
  let original;
  return input.map((item, index) => {
    if (!isObject(item)) throw new Error(`第 ${index + 1} 个代理节点格式无效`);
    const copy = safeClone(item);
    cleanName(copy.name, `第 ${index + 1} 个代理节点`);
    const reality = copy['reality-opts'];
    if (typeof reality?.['short-id'] === 'number') {
      // 前导零和指数形式在转成数字时已经丢失。仅在命中时按原文再读取一次标量。
      original ??= yaml.load(raw, { schema: RAW_SCALAR_SCHEMA });
      reality['short-id'] = original.proxies[index]['reality-opts']['short-id'];
    }
    return copy;
  });
}

function sanitizeGroups(input) {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new Error('proxy-groups 必须是数组');
  if (input.length > MAX_PROXY_GROUPS) throw new Error(`代理组最多 ${MAX_PROXY_GROUPS} 个`);
  return input.map((item, index) => {
    if (!isObject(item)) throw new Error(`第 ${index + 1} 个代理组格式无效`);
    const copy = safeClone(item);
    cleanName(copy.name, `第 ${index + 1} 个代理组`);
    return copy;
  });
}

function sanitizeRules(input) {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new Error('rules 必须是数组');
  if (input.length > MAX_RULES) throw new Error(`规则最多 ${MAX_RULES} 条`);
  return input.map((rule, index) => {
    if (typeof rule !== 'string') throw new Error(`第 ${index + 1} 条规则格式无效`);
    return rule.slice(0, 4096);
  });
}

function sanitizeSubRules(input) {
  if (input == null) return undefined;
  if (!isObject(input)) throw new Error('sub-rules 必须是映射');
  return safeClone(input);
}

// 解析并清洗原始 YAML。返回值中的 document 可交给 buildRuntimeConfig 生成最终配置。
function normalizeProfile(raw, profileId = '') {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('订阅配置为空');
  if (Buffer.byteLength(raw, 'utf8') > MAX_CONFIG_BYTES) throw new Error('订阅配置超过 4MB 上限');
  let parsed;
  try {
    parsed = yaml.load(raw, { schema: yaml.JSON_SCHEMA });
  } catch (error) {
    throw new Error(`YAML 解析失败：${String((error && error.message) || error).split('\n')[0]}`);
  }
  if (!isObject(parsed)) throw new Error('不是有效的 Clash / Mihomo YAML 配置');
  const proxies = sanitizeProxies(parsed.proxies, raw);
  const proxyProviders = sanitizeProviders(parsed['proxy-providers'], 'proxy-providers', profileId);
  if (!proxies.length && !Object.keys(proxyProviders || {}).length) {
    throw new Error('订阅中没有可用的代理节点或代理集合（不是 Clash / Mihomo YAML 配置）');
  }
  const groups = sanitizeGroups(parsed['proxy-groups']);
  const ruleProviders = sanitizeProviders(parsed['rule-providers'], 'rule-providers', profileId);
  const rules = sanitizeRules(parsed.rules);
  const document = { proxies };
  if (groups.length) document['proxy-groups'] = groups;
  if (proxyProviders) document['proxy-providers'] = proxyProviders;
  if (ruleProviders) document['rule-providers'] = ruleProviders;
  if (parsed['sub-rules'] !== undefined) document['sub-rules'] = sanitizeSubRules(parsed['sub-rules']);
  document.rules = rules;
  if (isObject(parsed.hosts)) document.hosts = safeClone(parsed.hosts);
  if (isObject(parsed.dns)) document.dns = sanitizeDns(parsed.dns);
  if (isObject(parsed.sniffer)) document.sniffer = safeClone(parsed.sniffer);
  for (const key of GEO_KEYS) {
    if (parsed[key] !== undefined) document[key] = safeClone(parsed[key]);
  }
  const summary = {
    proxyCount: proxies.length,
    groupCount: groups.length,
    ruleCount: rules.length,
    providerCount: Object.keys(proxyProviders || {}).length + Object.keys(ruleProviders || {}).length,
  };
  return { document, summary };
}

function buildRuntimeConfig(raw, options = {}) {
  const mixedPort = Number(options.mixedPort) || 7890;
  const controllerPort = Number(options.controllerPort) || 9090;
  const dnsPort = Number(options.dnsPort) || 1053;
  const secret = String(options.secret || '');
  const mode = MODES.includes(options.mode) ? options.mode : 'rule';
  const tunStack = TUN_STACKS.includes(options.tunStack) ? options.tunStack : 'system';
  const tunEnabled = options.tunEnabled === true;
  const { document, summary } = normalizeProfile(raw, options.profileId);
  const dns = { ...(document.dns || sanitizeDns({})), enable: true, listen: `127.0.0.1:${dnsPort}`, ipv6: false };
  const config = { ...document, dns };
  config['mixed-port'] = mixedPort;
  config.port = 0;
  config['socks-port'] = 0;
  config['allow-lan'] = false;
  config['bind-address'] = '127.0.0.1';
  config.mode = mode;
  config['log-level'] = 'info';
  config.ipv6 = false;
  config['external-controller'] = `127.0.0.1:${controllerPort}`;
  config.secret = secret;
  config['unified-delay'] = true;
  // 内核共用运行目录，不能让另一份订阅的同名组继承缓存。选择由 miMoon 按订阅回放。
  config.profile = { 'store-selected': false };
  if (tunEnabled) {
    config.tun = {
      enable: true,
      stack: tunStack,
      'auto-route': true,
      'auto-detect-interface': true,
      'strict-route': true,
      'dns-hijack': ['any:53', 'tcp://any:53'],
    };
  } else {
    delete config.tun;
  }
  let text;
  try {
    text = yaml.dump(config, { lineWidth: -1, noRefs: true });
  } catch (error) {
    throw new Error(`生成运行配置失败：${String((error && error.message) || error)}`);
  }
  return { text, config, summary };
}

function parseProfile(raw) {
  return normalizeProfile(raw);
}

module.exports = { parseProfile, buildRuntimeConfig, normalizeProfile, safeHttpUrl };
