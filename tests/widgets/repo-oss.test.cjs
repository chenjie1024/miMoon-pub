// OSS 最小客户端测试：V1 签名、URL、PUT 头与错误映射。
const test = require('node:test');
const assert = require('node:assert/strict');

const oss = require('../../electron/main/services/widget-repository/oss.cjs');

test('V1 StringToSign 与签名头', () => {
  const options = {
    method: 'PUT',
    bucket: 'mimoon',
    key: 'widgets/index.json',
    date: 'Wed, 03 Dec 2026 02:00:00 GMT',
    contentType: 'application/json; charset=utf-8',
    contentMd5: 'abc',
    ossHeaders: {
      'x-oss-object-acl': 'public-read',
      'x-oss-forbid-overwrite': 'true',
    },
  };
  const stringToSign = oss.buildStringToSign(options);
  assert.equal(
    stringToSign,
    [
      'PUT',
      'abc',
      'application/json; charset=utf-8',
      'Wed, 03 Dec 2026 02:00:00 GMT',
      'x-oss-forbid-overwrite:true\nx-oss-object-acl:public-read\n',
      '/mimoon/widgets/index.json',
    ].join('\n')
  );
  const signed = oss.signV1({
    ...options,
    accessKeyId: 'AK12345678',
    accessKeySecret: 'secret123',
  });
  assert.match(signed.authorization, /^OSS AK12345678:/);
  assert.equal(signed.signature.length > 10, true);
});

test('真实 OSS 用虚拟主机，开发模式用路径风格', () => {
  assert.equal(
    oss.buildObjectUrl({
      endpoint: 'oss-cn-shanghai.aliyuncs.com',
      bucket: 'mimoon',
      key: 'widgets/a b.png',
    }),
    'https://mimoon.oss-cn-shanghai.aliyuncs.com/widgets/a%20b.png'
  );
  assert.equal(
    oss.buildObjectUrl({
      endpoint: 'http://127.0.0.1:4780',
      bucket: 'mock',
      key: 'widgets/index.json',
    }),
    'http://127.0.0.1:4780/mock/widgets/index.json'
  );
});

test('putObject 带 ACL/覆盖保护与 Content-MD5', async () => {
  const calls = [];
  const client = oss.createOssClient({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { status: 200 };
    },
  });
  const result = await client.putObject({
    endpoint: 'oss-cn-shanghai.aliyuncs.com',
    bucket: 'mimoon',
    key: 'widgets/packages/a/1.0.0/a-1.0.0.zip',
    body: Buffer.from('zip'),
    contentType: 'application/zip',
    cacheControl: 'public, max-age=31536000, immutable',
    acl: 'public-read',
    forbidOverwrite: true,
    accessKeyId: 'AK12345678',
    accessKeySecret: 'secret123',
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/mimoon\.oss-cn-shanghai\.aliyuncs\.com\/widgets\/packages\//);
  assert.equal(calls[0].init.headers['x-oss-object-acl'], 'public-read');
  assert.equal(calls[0].init.headers['x-oss-forbid-overwrite'], 'true');
  assert.match(calls[0].init.headers['Content-MD5'], /^[A-Za-z0-9+/=]+$/);
  assert.match(calls[0].init.headers.Authorization, /^OSS AK12345678:/);
});

test('HTTP 409 映射为 exists，测试连接执行 PUT+DELETE', async () => {
  const methods = [];
  let puts = 0;
  const client = oss.createOssClient({
    fetchImpl: async (url, init) => {
      methods.push(init.method);
      if (init.method === 'PUT') {
        puts += 1;
        return { status: puts === 1 ? 409 : 200, body: null };
      }
      return { status: 204 };
    },
  });
  await assert.rejects(
    client.putObject({
      endpoint: 'oss-cn-shanghai.aliyuncs.com',
      bucket: 'mimoon',
      key: 'widgets/a.zip',
      body: Buffer.from('x'),
      contentType: 'application/zip',
      accessKeyId: 'AK12345678',
      accessKeySecret: 'secret123',
    }),
    (error) => error.code === 'exists'
  );

  const probe = await client.testCredentials({
    endpoint: 'oss-cn-shanghai.aliyuncs.com',
    bucket: 'mimoon',
    prefix: 'widgets',
    accessKeyId: 'AK12345678',
    accessKeySecret: 'secret123',
  });
  assert.equal(probe.ok, true);
  assert.deepEqual(methods, ['PUT', 'PUT', 'DELETE']);
});
