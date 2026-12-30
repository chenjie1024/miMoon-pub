// 控制器延迟测试端点：受限超时、URL 编码、Bearer 鉴权与无效响应。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { createControllerClient } = require('../../electron/main/services/network/controller.cjs');

test('控制器延迟测试携带 Bearer 秘钥并正确编码代理组与目标 URL', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.includes('/INVALID/')) res.end(JSON.stringify({ delay: -1 }));
    else res.end(JSON.stringify({ delay: 37.6 }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = createControllerClient({ port: server.address().port, secret: 'delay-secret' });
    const target = 'https://www.gstatic.com/generate_204?probe=1&x=2';
    const result = await client.delay('PROXY 组', target, 10);
    assert.deepEqual(result, { delay: 38 });
    const url = new URL(`http://127.0.0.1${seen[0].url}`);
    assert.equal(url.pathname, '/proxies/PROXY%20%E7%BB%84/delay');
    assert.equal(url.searchParams.get('timeout'), '1000');
    assert.equal(url.searchParams.get('url'), target);
    assert.equal(seen[0].method, 'GET');
    assert.equal(seen[0].auth, 'Bearer delay-secret');

    await assert.rejects(() => client.delay('INVALID', target), /延迟测试返回了无效数据/);
    await assert.rejects(() => client.delay('PROXY', ''), /延迟测试地址为空/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
