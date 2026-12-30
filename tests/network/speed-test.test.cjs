// 网络测速：经本地 HTTP 代理请求公开基准数据，覆盖成功、非 200、超时部分样本与取消。
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const { measureDownloadSpeed } = require('../../electron/main/services/network/speed-test.cjs');

async function withServer(handler, task) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await task({ port: server.address().port });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('测速通过本地代理发送绝对 URI，统计下载字节数与 Mbps', async () => {
  let seen = null;
  await withServer(
    (req, res) => {
      seen = {
        method: req.method,
        url: req.url,
        host: req.headers.host,
        ua: req.headers['user-agent'],
      };
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.alloc(128 * 1024, 7));
    },
    async ({ port }) => {
      const result = await measureDownloadSpeed({
        proxyPort: port,
        url: 'http://speed.example/__down?bytes=131072#fragment',
        timeoutMs: 2000,
        minBytes: 1024,
      });
      assert.equal(seen.method, 'GET');
      assert.equal(seen.url, 'http://speed.example/__down?bytes=131072');
      assert.equal(seen.host, 'speed.example');
      assert.equal(seen.ua, 'miMoon/1.0 network-test');
      assert.equal(result.bytes, 128 * 1024);
      assert.equal(result.partial, false);
      assert.ok(result.mbps > 0);
      assert.ok(result.durationMs >= 1);
      assert.equal(typeof result.firstByteMs, 'number');
    }
  );
});

test('测速拒绝无效地址或非 HTTP 目标，并翻译非 200 响应', async () => {
  await assert.rejects(() => measureDownloadSpeed({ proxyPort: 7890, url: 'not-a-url' }), /测速地址无效/);
  await assert.rejects(() => measureDownloadSpeed({ proxyPort: 7890, url: 'https://speed.example/x' }), /HTTP 协议/);
  await assert.rejects(
    () => measureDownloadSpeed({ proxyPort: 0, url: 'http://speed.example/x' }),
    /本地代理端口无效/
  );
  await withServer(
    (req, res) => {
      res.writeHead(503);
      res.end('unavailable');
    },
    async ({ port }) => {
      await assert.rejects(
        () => measureDownloadSpeed({ proxyPort: port, url: 'http://speed.example/x', timeoutMs: 500, minBytes: 10 }),
        /测速服务返回 HTTP 503/
      );
    }
  );
});

test('测速达到时限时返回已收到的部分流量并标记 partial', async () => {
  await withServer(
    (req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.write(Buffer.alloc(16 * 1024, 1));
    },
    async ({ port }) => {
      const result = await measureDownloadSpeed({
        proxyPort: port,
        url: 'http://speed.example/partial',
        timeoutMs: 80,
        minBytes: 1024,
      });
      assert.equal(result.partial, true);
      assert.equal(result.bytes, 16 * 1024);
      assert.ok(result.mbps > 0);
    }
  );
});

test('测速期满但没有数据时报错，AbortSignal 取消给出可展示消息', async () => {
  await withServer(
    () => {},
    async ({ port }) => {
      await assert.rejects(
        () => measureDownloadSpeed({ proxyPort: port, url: 'http://speed.example/stall', timeoutMs: 50, minBytes: 10 }),
        /未收到数据/
      );
    }
  );

  await withServer(
    (req, res) => {
      res.writeHead(200);
      res.write('tiny');
    },
    async ({ port }) => {
      const controller = new AbortController();
      const pending = measureDownloadSpeed({
        proxyPort: port,
        url: 'http://speed.example/slow',
        timeoutMs: 2000,
        minBytes: 1,
        signal: controller.signal,
      });
      setTimeout(() => controller.abort(new Error('用户取消')), 30);
      await assert.rejects(pending, /用户取消/);
    }
  );
});
