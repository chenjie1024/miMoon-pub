// mihomo 控制器客户端：回环本地 HTTP 服务、鉴权、请求编码与响应归一化。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  createControllerClient,
  requestController,
  normalizeProxies,
  chooseGlobalTarget,
  normalizeConnections,
} = require('../../electron/main/services/network/controller.cjs');

test('全局组跳过不存在的旧选择和循环路径，优先匹配兜底规则，无可用代理时明确报错', () => {
  const data = normalizeProxies({ proxies: {
    GLOBAL: { name: 'GLOBAL', type: 'Selector', now: 'DIRECT', all: ['DIRECT', 'Loop', 'First', 'Main', 'A'] },
    Loop: { name: 'Loop', type: 'Selector', now: 'Loop', all: ['Loop'] },
    First: { name: 'First', type: 'Selector', now: 'A', all: ['A'] },
    Main: { name: 'Main', type: 'Selector', now: 'A', all: ['A'] },
    A: { name: 'A' },
  } });
  assert.equal(chooseGlobalTarget(data, '不存在', 'Main'), 'Main');
  assert.equal(chooseGlobalTarget(data, 'First', 'Main'), 'First');
  assert.equal(chooseGlobalTarget(data, undefined, 'DIRECT'), 'First');
  data.groups[0].all = ['Loop', 'LB', 'DIRECT'];
  data.groups.push({ name: 'LB', type: 'LoadBalance', all: ['DIRECT', 'REJECT'] });
  assert.throws(() => chooseGlobalTarget(data), /全局线路/);
  assert.equal(chooseGlobalTarget(data, 'DIRECT'), 'DIRECT');
  data.groups.at(-1).all.push('A');
  assert.equal(chooseGlobalTarget(data), 'LB');
});

test('代理组保留全局选择、可固定类型与节点最近一次测试，连接数据归一化', () => {
  const groups = normalizeProxies({
    proxies: {
      GLOBAL: { name: 'GLOBAL', type: 'Selector', all: ['PROXY'], now: 'PROXY' },
      PROXY: { name: 'PROXY', type: 'Selector', all: ['HK 01', 'DIRECT'], now: 'HK 01' },
      AUTO: { name: 'AUTO', type: 'URLTest', all: ['HK 01'], now: 'HK 01', fixed: 'HK 01' },
      FALL: { name: 'FALL', type: 'Fallback', all: ['HK 01'] },
      LB: { name: 'LB', type: 'LoadBalance', all: ['HK 01'] },
      'HK 01': { name: 'HK 01', type: 'Shadowsocks', history: [{ delay: 70 }, { delay: 32, time: '2026-12-23T00:00:00Z' }] },
    },
  });
  assert.deepEqual(groups.groups.map((g) => g.name), ['GLOBAL', 'PROXY', 'AUTO', 'FALL', 'LB']);
  assert.deepEqual(groups.groups.map((g) => g.selectable), [true, true, true, true, false]);
  assert.deepEqual(groups.groups.map((g) => g.canFix), [false, false, true, true, false]);
  assert.equal(groups.groups[2].fixed, 'HK 01');
  assert.equal(groups.nodes['HK 01'].delay, 32);
  assert.equal(groups.nodes['HK 01'].testedAt, Date.parse('2026-12-23T00:00:00Z'));
  const connections = normalizeConnections({
    connections: [
      {
        id: 'c1',
        metadata: { host: 'example.com', network: 'tcp', type: 'HTTPS', process: 'chrome.exe' },
        rule: 'Domain',
        rulePayload: 'example.com',
        chains: ['PROXY', 'HK 01'],
        upload: 12,
        download: '34',
        start: '2026-12-23T00:00:00Z',
      },
      { id: 'c2', metadata: { destinationIP: '1.2.3.4' }, chains: 'bad' },
    ],
  });
  assert.equal(connections.connections.length, 2);
  assert.equal(connections.connections[0].host, 'example.com');
  assert.equal(connections.connections[0].process, 'chrome.exe');
  assert.equal(connections.connections[0].download, 34);
  assert.deepEqual(connections.connections[0].chains, ['PROXY', 'HK 01']);
  assert.equal(connections.connections[1].host, '1.2.3.4');
  assert.deepEqual(connections.connections[1].chains, []);
});

test('客户端携带 Bearer 秘钥、正确编码路径，并调用全部控制器端点', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      seen.push({
        method: req.method,
        url: req.url,
        auth: req.headers.authorization,
        body: text ? JSON.parse(text) : null,
      });
      if (req.url === '/proxies') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            proxies: {
              GLOBAL: { name: 'GLOBAL', type: 'Selector', all: ['PROXY'], now: 'PROXY' },
              PROXY: { name: 'PROXY', type: 'Selector', all: ['HK 01', 'DIRECT'], now: 'HK 01' },
              DIRECT: { name: 'DIRECT', type: 'Direct' },
            },
          })
        );
      } else if (req.url === '/providers/proxies') {
        res.end(JSON.stringify({ providers: { 'A/B': { proxies: [{ name: 'HK 01', history: [] }] } } }));
      } else if (req.url.startsWith('/providers/proxies/A%2FB/HK%2001/healthcheck?')) {
        res.end(JSON.stringify({ delay: 32 }));
      } else if (req.url === '/connections' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            connections: [
              {
                id: 'id/1',
                metadata: { host: 'example.com', network: 'tcp', type: 'HTTPS', sourceIP: '127.0.0.1', sourcePort: '41000' },
                chains: ['HK 01', 'AUTO', 'PROXY'],
                upload: 1,
                download: 2,
              },
            ],
          })
        );
      } else if (req.url === '/version') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ version: 'v1.19.35' }));
      } else if (req.url === '/configs' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ 'mixed-port': 7890 }));
      } else if (req.url === '/reject') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
      } else {
        res.writeHead(204);
        res.end();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const options = { port: server.address().port, secret: 'test-secret' };
    const client = createControllerClient(options);
    assert.deepEqual(await client.version(), { version: 'v1.19.35' });
    const proxies = await client.proxies();
    assert.equal(proxies.groups.length, 2);
    assert.equal(proxies.groups[0].name, 'GLOBAL');
    assert.equal(proxies.nodes['HK 01'].provider, 'A/B');
    const connections = await client.connections();
    assert.equal(connections.connections[0].id, 'id/1');
    await client.selectProxy('PROXY 组', 'HK 01');
    await client.patchConfigs({ mode: 'global' });
    await client.closeConnection('id/1');
    await client.closeAllConnections();
    await client.unfixProxy('自动');
    assert.equal((await client.delay('HK 01', 'https://example.com', 5000, 'A/B')).delay, 32);
    assert.equal(await client.connectionNode(41000), 'HK 01');
    assert.equal(await client.connectionNode(41001), '');
    assert.equal((await client.getConfigs())['mixed-port'], 7890);
    await client.reloadConfig('C:\\mimoon\\runtime\\config.yaml');

    assert.ok(seen.every((item) => item.auth === 'Bearer test-secret'));
    assert.deepEqual(
      seen.map((item) => `${item.method} ${item.url}`),
      [
        'GET /version',
        'GET /proxies',
        'GET /providers/proxies',
        'GET /connections',
        'PUT /proxies/PROXY%20%E7%BB%84',
        'PATCH /configs',
        'DELETE /connections/id%2F1',
        'DELETE /connections',
        'DELETE /proxies/%E8%87%AA%E5%8A%A8',
        'GET /providers/proxies/A%2FB/HK%2001/healthcheck?timeout=5000&url=https%3A%2F%2Fexample.com',
        'GET /connections',
        'GET /connections',
        'GET /configs',
        'PUT /configs?force=true',
      ]
    );
    assert.deepEqual(seen[4].body, { name: 'HK 01' });
    assert.deepEqual(seen[5].body, { mode: 'global' });
    assert.deepEqual(seen.at(-1).body, { path: 'C:\\mimoon\\runtime\\config.yaml' });
    await assert.rejects(() => requestController(options, 'GET', '/reject'), /控制器返回 401：Unauthorized/);
    await assert.rejects(
      () => requestController({ port: server.address().port, secret: 'wrong' }, 'GET', '/reject'),
      /控制器返回 401：Unauthorized/
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
