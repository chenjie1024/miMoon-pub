const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_CHARS,
  buildUrl,
  buildPayload,
  decodePayload,
  classifyError,
  translateText,
} = require('../../electron/main/services/translate/xfyun.cjs');

test('讯飞翻译：签名参数齐全且可解析', () => {
  const date = 'Thu, 27 Nov 2025 03:05:18 GMT';
  const url = new URL(buildUrl({ apiKey: 'test-key', apiSecret: 'test-secret', date }));
  assert.equal(url.host, 'itrans.xf-yun.com');
  assert.equal(url.pathname, '/v1/its');
  assert.equal(url.searchParams.get('host'), 'itrans.xf-yun.com');
  assert.equal(url.searchParams.get('date'), date);
  const origin = Buffer.from(url.searchParams.get('authorization'), 'base64').toString('utf8');
  assert.match(
    origin,
    /^api_key="test-key", algorithm="hmac-sha256", headers="host date request-line", signature="[^"]+"$/
  );
});

test('讯飞翻译：请求体文本是 base64 且受长度限制', () => {
  const body = buildPayload({ appId: 'app', text: '你好', from: 'cn', to: 'en' });
  assert.equal(Buffer.from(body.payload.input_data.text, 'base64').toString('utf8'), '你好');
  assert.equal(body.parameter.its.from, 'cn');
  assert.equal(body.parameter.its.to, 'en');
  assert.equal(body.header.status, 3);

  const long = buildPayload({ appId: 'app', text: 'x'.repeat(MAX_CHARS + 20), from: 'en', to: 'cn' });
  const decoded = Buffer.from(long.payload.input_data.text, 'base64').toString('utf8');
  assert.equal(decoded.length, MAX_CHARS);
});

test('讯飞翻译：返回体解码出原文与译文', () => {
  const inner = JSON.stringify({
    from: 'cn',
    to: 'en',
    trans_result: { src: '你好', dst: 'Hello' },
  });
  assert.deepEqual(decodePayload(Buffer.from(inner, 'utf8').toString('base64')), {
    from: 'cn',
    to: 'en',
    src: '你好',
    dst: 'Hello',
  });
});

test('讯飞翻译：错误码归类', () => {
  assert.equal(classifyError(11200, 'licc failed').kind, 'quota');
  assert.equal(classifyError(10161, '').kind, 'input');
  assert.equal(classifyError(99999, 'boom').kind, 'unknown');
});

test('讯飞翻译：成功响应解析', async () => {
  const inner = JSON.stringify({ from: 'en', to: 'cn', trans_result: { src: 'hi', dst: '嗨' } });
  const raw = JSON.stringify({
    header: { code: 0, message: 'success' },
    payload: { result: { text: Buffer.from(inner, 'utf8').toString('base64') } },
  });
  const fetchImpl = async () => ({ status: 200, text: async () => raw });
  const result = await translateText({
    appId: 'app',
    apiKey: 'key',
    apiSecret: 'secret',
    text: 'hi',
    from: 'en',
    to: 'cn',
    fetchImpl,
  });
  assert.equal(result.ok, true);
  assert.equal(result.from, 'en');
  assert.equal(result.to, 'cn');
  assert.equal(result.dst, '嗨');
});

test('讯飞翻译：额度错误返回 quota', async () => {
  const raw = JSON.stringify({ header: { code: 11200, message: 'licc failed' } });
  const fetchImpl = async () => ({ status: 500, text: async () => raw });
  const result = await translateText({
    appId: 'app',
    apiKey: 'key',
    apiSecret: 'secret',
    text: '你好',
    from: 'cn',
    to: 'en',
    fetchImpl,
  });
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'quota');
});

test('讯飞翻译：网络异常不抛出', async () => {
  const fetchImpl = async () => {
    throw new Error('offline');
  };
  const result = await translateText({
    appId: 'app',
    apiKey: 'key',
    apiSecret: 'secret',
    text: '你好',
    from: 'cn',
    to: 'en',
    fetchImpl,
  });
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'network');
});
