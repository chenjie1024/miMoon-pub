const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createTranslateService,
  detectLanguage,
  normalizeText,
} = require('../../electron/main/services/translate/index.cjs');

// 造一个讯飞成功响应，避免测试联网。
function successResponse({ from, to, src, dst }) {
  const inner = JSON.stringify({ from, to, trans_result: { src, dst } });
  return {
    status: 200,
    text: async () =>
      JSON.stringify({
        header: { code: 0, message: 'success' },
        payload: { result: { text: Buffer.from(inner, 'utf8').toString('base64') } },
      }),
  };
}

test('翻译服务：只做中英两向，按字符判定方向', () => {
  assert.equal(detectLanguage('这是一段中文'), 'cn');
  assert.equal(detectLanguage('hello world'), 'en');
  assert.equal(detectLanguage('这是中文 hello world'), 'cn');
  assert.equal(detectLanguage('12345 67890'), '');
});

test('翻译服务：文本归一化', () => {
  assert.equal(normalizeText('  hello   world  '), 'hello world');
  assert.equal(normalizeText('a\n\n\n\nb'), 'a\n\nb');
  assert.equal(normalizeText(''), '');
});

test('翻译服务：同一段文本命中缓存，不重复请求', async () => {
  let calls = 0;
  const service = createTranslateService({
    getSettings: () => ({ translateAppId: 'app' }),
    readSecret: (kind) => (kind === 'key' ? 'key' : 'secret'),
    fetchImpl: async () => {
      calls += 1;
      return successResponse({ from: 'cn', to: 'en', src: '你好', dst: 'Hello' });
    },
  });

  const first = await service.translate('你好');
  const second = await service.translate('你好');
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
});

test('翻译服务：按设置里的默认方向翻译', async () => {
  let direction = null;
  const service = createTranslateService({
    getSettings: () => ({ translateAppId: 'app', translateDirection: 'cn-en' }),
    readSecret: () => 'x',
    fetchImpl: async (_url, init) => {
      direction = JSON.parse(init.body).parameter.its;
      return successResponse({ from: 'cn', to: 'en', src: 'hello', dst: '你好' });
    },
  });
  const result = await service.translate('hello world');
  assert.equal(result.ok, true);
  assert.equal(direction.from, 'cn');
  assert.equal(direction.to, 'en');
});

test('翻译服务：方向设为 auto 时按文字判断', async () => {
  let direction = null;
  const service = createTranslateService({
    getSettings: () => ({ translateAppId: 'app', translateDirection: 'auto' }),
    readSecret: () => 'x',
    fetchImpl: async (_url, init) => {
      direction = JSON.parse(init.body).parameter.its;
      return successResponse({ from: 'en', to: 'cn', src: 'hello', dst: '你好' });
    },
  });
  const result = await service.translate('hello world');
  assert.equal(result.ok, true);
  assert.equal(direction.from, 'en');
  assert.equal(direction.to, 'cn');
});

test('翻译服务：手动指定方向优先于默认方向', async () => {
  let body = null;
  const service = createTranslateService({
    getSettings: () => ({ translateAppId: 'app', translateDirection: 'cn-en' }),
    readSecret: () => 'x',
    fetchImpl: async (_url, init) => {
      body = JSON.parse(init.body);
      return successResponse({ from: 'en', to: 'cn', src: '你好', dst: 'hello' });
    },
  });
  const result = await service.translate('你好', { direction: { from: 'en', to: 'cn' } });
  assert.equal(result.ok, true);
  assert.equal(body.parameter.its.from, 'en');
  assert.equal(body.parameter.its.to, 'cn');
});

test('翻译服务：没配置凭据时返回 config', async () => {
  const service = createTranslateService({
    getSettings: () => ({}),
    readSecret: () => '',
    fetchImpl: async () => {
      throw new Error('不应该发请求');
    },
  });
  const result = await service.translate('hello');
  assert.equal(result.ok, false);
  assert.equal(result.kind, 'config');
});

test('翻译服务：手动指定方向优先于自动判定', async () => {
  let body = null;
  const service = createTranslateService({
    getSettings: () => ({ translateAppId: 'app' }),
    readSecret: () => 'x',
    fetchImpl: async (_url, init) => {
      body = JSON.parse(init.body);
      return successResponse({ from: 'en', to: 'cn', src: '你好', dst: 'hello' });
    },
  });
  const result = await service.translate('你好', { direction: { from: 'en', to: 'cn' } });
  assert.equal(result.ok, true);
  assert.equal(body.parameter.its.from, 'en');
  assert.equal(body.parameter.its.to, 'cn');
});
