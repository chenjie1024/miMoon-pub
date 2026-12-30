// 网络代理配置白名单与运行配置生成：确保订阅不能覆盖宿主固定的安全字段。
const test = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('../../vendor/js-yaml.min.js');

const {
  normalizeProfile,
  buildRuntimeConfig,
  safeHttpUrl,
} = require('../../electron/main/services/network/config.cjs');

test('REALITY short-id 保留前导零和指数形式，端口和开关仍按 YAML 类型处理', () => {
  const raw = [
    'proxies:',
    '  - name: A',
    '    type: vless',
    '    port: 443',
    '    udp: true',
    '    reality-opts:',
    '      short-id: 00123456',
    '  - {name: B, type: vless, reality-opts: {short-id: 1234e123}}',
    '  - {name: C, type: vless, reality-opts: {short-id: "00001234"}}',
    '  - {name: D, type: vless, port: !!int 443, reality-opts: {short-id: !!int 00112233}}',
  ].join('\n');
  const { config, text } = buildRuntimeConfig(raw);
  for (const { proxies } of [config, yaml.load(text)]) {
    assert.deepEqual(proxies.map((item) => item['reality-opts']['short-id']), ['00123456', '1234e123', '00001234', '00112233']);
    assert.equal(proxies[0].port, 443);
    assert.equal(proxies[3].port, 443);
    assert.equal(proxies[0].udp, true);
  }
});

test('同名代理集合与规则集合按订阅和来源隔离，路径中不包含令牌', () => {
  const paths = (profileId, token) => {
    const url = 'https://example.com/group?token=' + token;
    const { config } = buildRuntimeConfig([
      'proxy-providers:',
      '  Pool: {type: http, url: "' + url + '"}',
      'rule-providers:',
      '  Pool: {type: http, behavior: domain, url: "' + url + '"}',
    ].join('\n'), { profileId });
    return [config['proxy-providers'].Pool.path, config['rule-providers'].Pool.path];
  };
  const first = paths('one', 'secret');
  assert.deepEqual(first, paths('one', 'secret'));
  assert.equal(new Set([...first, ...paths('two', 'secret'), ...paths('one', 'new')]).size, 6);
  for (const path of first) assert.doesNotMatch(path, /secret|one|example/);
});

const PROFILE_YAML = [
  'port: 9999',
  'mixed-port: 9999',
  'allow-lan: true',
  'external-controller: 0.0.0.0:9999',
  'secret: from-subscription',
  'proxies:',
  '  - name: HK 01',
  '    type: ss',
  '    server: example.com',
  '    port: 443',
  '    cipher: aes-128-gcm',
  '    password: secret',
  'proxy-groups:',
  '  - name: PROXY',
  '    type: select',
  '    proxies:',
  '      - HK 01',
  '      - DIRECT',
  'rules:',
  '  - MATCH,PROXY',
].join('\n');

test('订阅解析只保留白名单字段并统计摘要', () => {
  const parsed = normalizeProfile(PROFILE_YAML);
  assert.equal(parsed.summary.proxyCount, 1);
  assert.equal(parsed.summary.groupCount, 1);
  assert.equal(parsed.summary.ruleCount, 1);
  assert.equal(parsed.summary.providerCount, 0);
  assert.equal(parsed.document['mixed-port'], undefined);
  assert.equal(parsed.document['allow-lan'], undefined);
  assert.equal(parsed.document.secret, undefined);
  assert.equal(parsed.document['external-controller'], undefined);
  assert.equal(parsed.document.proxies[0].name, 'HK 01');
});

test('运行配置强制回环监听、随机控制器秘钥与宿主决定的端口', () => {
  const built = buildRuntimeConfig(PROFILE_YAML, {
    mixedPort: 17891,
    controllerPort: 19091,
    dnsPort: 15353,
    secret: 'host-secret',
    mode: 'direct',
    tunEnabled: true,
    tunStack: 'gvisor',
  });
  assert.equal(built.config['mixed-port'], 17891);
  assert.equal(built.config.port, 0);
  assert.equal(built.config['socks-port'], 0);
  assert.equal(built.config['allow-lan'], false);
  assert.equal(built.config['bind-address'], '127.0.0.1');
  assert.equal(built.config['external-controller'], '127.0.0.1:19091');
  assert.equal(built.config.secret, 'host-secret');
  assert.equal(built.config.mode, 'direct');
  assert.equal(built.config.profile['store-selected'], false);
  assert.equal(built.config.ipv6, false);
  assert.equal(built.config.dns.enable, true);
  assert.equal(built.config.dns.listen, '127.0.0.1:15353');
  assert.equal(built.config.dns.ipv6, false);
  assert.deepEqual(built.config.dns.nameserver, ['223.5.5.5', '119.29.29.29']);
  assert.equal(built.config.tun.enable, true);
  assert.equal(built.config.tun.stack, 'gvisor');
  assert.equal(built.config.tun['auto-route'], true);
  assert.equal(built.config.tun['auto-detect-interface'], true);
  assert.deepEqual(built.config.tun['dns-hijack'], ['any:53', 'tcp://any:53']);
  assert.match(built.text, /external-controller: 127\.0\.0\.1:19091/);
  assert.match(built.text, /tun:/);

  const noTun = buildRuntimeConfig(PROFILE_YAML, {
    mixedPort: 17891,
    controllerPort: 19092,
    dnsPort: 15354,
    secret: 'host-secret-2',
    mode: 'rule',
    tunEnabled: false,
  });
  assert.equal(noTun.config.tun, undefined);
  assert.doesNotMatch(noTun.text, /tun:/);
});

test('拒绝缺少节点的 YAML、非法结构、不安全 URL 与不支持类型的集合', () => {
  assert.throws(() => normalizeProfile(''), /订阅配置为空/);
  assert.throws(() => normalizeProfile('mode: rule\nrules: []'), /没有可用的代理节点或代理集合/);
  assert.throws(() => normalizeProfile('proxies: nope'), /proxies 必须是数组/);
  assert.throws(
    () =>
      normalizeProfile(
        'proxies:\n  - name: A\n    type: ss\nproxy-providers:\n  file:\n    type: file\n    url: https://example.com/a.yaml\n'
      ),
    /代理集合.*仅支持 http/
  );
  assert.throws(
    () =>
      normalizeProfile(
        'proxies:\n  - name: A\n    type: ss\nrule-providers:\n  ads:\n    type: http\n    url: https://example.com/ads.yaml\n'
      ),
    /behavior 无效/
  );
  assert.throws(
    () => normalizeProfile('proxies:\n  - name: A\n    type: ss\nrule-providers:\n  ads:\n    type: http\n    behavior: domain\n    url: ftp://example.com/ads.yaml\n'),
    /仅支持 http\/https/
  );
  assert.throws(() => normalizeProfile('proxies:\n  - type: ss\n    server: example.com\n'), /缺少名称/);
  assert.equal(safeHttpUrl('https://example.com/sub', '订阅'), 'https://example.com/sub');
  assert.throws(() => safeHttpUrl('file:///C:/secret', '订阅'), /仅支持 http\/https/);
  assert.throws(() => safeHttpUrl('javascript:alert(1)', '订阅'), /仅支持 http\/https/);
});

test('代理集合路径由宿主按名称固定生成，不采用订阅提供的路径', () => {
  const parsed = normalizeProfile(
    [
      'proxy-providers:',
      '  airport:',
      '    type: http',
      '    url: https://example.com/sub.yaml',
      '    path: ../../escape.yaml',
    ].join('\n')
  );
  const provider = parsed.document['proxy-providers'].airport;
  assert.match(provider.path, /^providers\/[0-9a-f]{40}\.yaml$/);
  assert.equal(provider.type, 'http');
  assert.equal(parsed.summary.providerCount, 1);
});

test('规则与代理集合接受 https 类型并统一改写成 http 传输', () => {
  const parsed = normalizeProfile(
    [
      'proxies:',
      '  - name: A',
      '    type: ss',
      'proxy-providers:',
      '  airport:',
      '    type: HTTPS',
      '    url: https://example.com/airport.yaml',
      'rule-providers:',
      '  business-owned:',
      '    type: https',
      '    behavior: domain',
      '    url: https://example.com/business-owned.yaml',
      '    interval: 3600',
    ].join('\n')
  );
  const ruleProvider = parsed.document['rule-providers']['business-owned'];
  assert.equal(ruleProvider.type, 'http');
  assert.equal(ruleProvider.url, 'https://example.com/business-owned.yaml');
  assert.equal(ruleProvider.behavior, 'domain');
  assert.equal(ruleProvider.interval, 3600);
  assert.equal(parsed.document['proxy-providers'].airport.type, 'http');
  assert.equal(parsed.summary.providerCount, 2);
});

test('规则集合支持 inline payload，并拒绝非法的 inline 结构', () => {
  const parsed = normalizeProfile(
    [
      'proxies:',
      '  - name: A',
      '    type: ss',
      'rule-providers:',
      '  business-owned:',
      '    type: inline',
      '    behavior: domain',
      '    payload:',
      '      - +.lsj1.com',
      '      - +.google.com',
    ].join('\n')
  );
  assert.deepEqual(parsed.document['rule-providers']['business-owned'], {
    type: 'inline',
    behavior: 'domain',
    payload: ['+.lsj1.com', '+.google.com'],
  });
  assert.throws(
    () => normalizeProfile('proxies:\n  - name: A\n    type: ss\nrule-providers:\n  bad:\n    type: inline\n    behavior: domain\n    payload: nope\n'),
    /inline payload 格式无效/
  );
  assert.throws(
    () => normalizeProfile('proxies:\n  - name: A\n    type: ss\nrule-providers:\n  bad:\n    type: inline\n    behavior: domain\n    payload:\n      - 1\n'),
    /inline payload 必须是字符串数组/
  );
});
