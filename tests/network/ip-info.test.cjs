const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { normalizeIpInfo, queryExitIp, measureRouteLatency } = require('../../electron/main/services/network/ip-info.cjs');

test('出口 IP 只保留展示字段，兼容 IPv6、地区代码与两种运营商数据', () => {
  const ip = normalizeIpInfo({
    ip: '2001:db8::1', country_code: 'jp', city: '东京', connection: { isp: 'Example', asn: 64500 }, extra: 'private',
  });
  assert.equal(ip.ip, '2001:db8::1');
  assert.equal(ip.country, '日本');
  assert.equal(ip.countryCode, 'JP');
  assert.equal(ip.asn, 'AS64500');
  assert.equal(ip.isp, 'Example');
  assert.equal(ip.extra, undefined);
  const fallback = normalizeIpInfo({ ip: '203.0.113.2', country_code: '../', asn: 'AS64500', organization: 'Example' });
  assert.equal(fallback.countryCode, '');
  assert.equal(fallback.isp, 'Example');
  assert.equal(fallback.asn, 'AS64500');
  assert.throws(() => normalizeIpInfo({ ip: 'invalid' }), /有效 IP/);
  assert.throws(() => normalizeIpInfo({ ip: '203.0.113.1', success: false }), /有效 IP/);
});

test('出口查询及 204 延迟只通过混合端口 CONNECT，拒绝时不绕过本地代理', async () => {
  const proxy = http.createServer();
  const targets = [];
  proxy.on('connect', (req, socket) => {
    targets.push(req.url);
    socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const opts = { proxyPort: proxy.address().port };
    await assert.rejects(queryExitIp(opts), /无法查询/);
    await assert.rejects(measureRouteLatency(opts));
    assert.deepEqual(targets, ['ipwho.is:443', 'api.ip.sb:443', 'www.gstatic.com:443']);
    await assert.rejects(queryExitIp({ ...opts, signal: AbortSignal.abort() }), /取消/);
    assert.equal(targets.length, 3);
  } finally {
    proxy.close();
  }
});

test('切换线路可以中止正在等待代理响应的 CONNECT', async () => {
  const proxy = http.createServer();
  const controller = new AbortController();
  let tunnel;
  proxy.on('connect', (_req, socket) => {
    tunnel = socket;
    controller.abort();
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const timer = setTimeout(() => tunnel?.destroy(), 1000);
  try {
    const signal = controller.signal;
    await assert.rejects(measureRouteLatency({ proxyPort: proxy.address().port, signal }), { name: 'AbortError' });
  } finally {
    clearTimeout(timer);
    tunnel?.destroy();
    proxy.close();
  }
});
