const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { downloadPackage } = require('../../electron/main/services/updater/download.cjs');

// 启动一个返回固定内容的本机服务。
function startServer(body) {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(body.length),
      });
      response.end(body);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/package.zip` });
    });
  });
}

test('download：成功下载并通过 SHA-256 校验', async () => {
  const body = crypto.randomBytes(256 * 1024);
  const hash = crypto.createHash('sha256').update(body).digest('hex');
  const { server, url } = await startServer(body);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-dl-'));
  const destination = path.join(dir, 'package.zip');
  try {
    const result = await downloadPackage({
      urls: [url],
      destination,
      size: body.length,
      sha256: hash,
    });
    assert.equal(result.path, destination);
    assert.equal(fs.statSync(destination).size, body.length);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('download：哈希不匹配时删除文件并报错', async () => {
  const body = Buffer.from('not-the-expected-bytes');
  const { server, url } = await startServer(body);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-dl-'));
  const destination = path.join(dir, 'package.zip');
  try {
    await assert.rejects(
      () =>
        downloadPackage({
          urls: [url],
          destination,
          size: body.length,
          sha256: '0'.repeat(64),
        }),
      /下载失败/
    );
    assert.equal(fs.existsSync(destination), false);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
