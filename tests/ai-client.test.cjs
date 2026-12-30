// OpenAI-compatible 客户端测试：DeepSeek 默认地址、请求格式、错误映射与超时。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_AI_BASE_URL,
  normalizeAiBaseUrl,
  chatEndpoint,
  parseJsonContent,
  createAiClient,
} = require('../electron/main/services/ai-client.cjs');

test('接口地址默认 DeepSeek，只接受 HTTPS 并规范 chat/completions 路径', () => {
  assert.equal(DEFAULT_AI_BASE_URL, 'https://api.deepseek.com');
  assert.equal(normalizeAiBaseUrl(''), 'https://api.deepseek.com');
  assert.equal(normalizeAiBaseUrl('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1');
  assert.equal(
    normalizeAiBaseUrl('https://api.deepseek.com/chat/completions'),
    'https://api.deepseek.com'
  );
  assert.equal(chatEndpoint('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeAiBaseUrl('http://api.deepseek.com'), '');
  assert.equal(normalizeAiBaseUrl('https://user:pass@api.deepseek.com'), '');
});

test('解析 JSON 输出时允许代码围栏和前后说明', () => {
  assert.deepEqual(parseJsonContent('```json\n{"ok":true}\n```'), { ok: true });
  assert.deepEqual(parseJsonContent('结果：{"summary":"完成"} 以上'), { summary: '完成' });
  assert.equal(parseJsonContent('not json'), null);
});

test('chat 使用 DeepSeek 默认模型并发送 JSON 模式请求', async () => {
  let received = null;
  const client = createAiClient({
    fetchImpl: async (url, init) => {
      received = { url, init };
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [{ message: { content: '{"summary":"看到了","actions":[]}' } }],
          }),
      };
    },
  });
  const result = await client.chat({
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'sk-test-key',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'test' }],
    responseFormat: 'json',
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.summary, '看到了');
  assert.equal(received.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(received.init.headers.Authorization, 'Bearer sk-test-key');
  const body = JSON.parse(received.init.body);
  assert.equal(body.model, 'deepseek-chat');
  assert.deepEqual(body.response_format, { type: 'json_object' });
  assert.equal(body.stream, false);
});

test('鉴权失败、限流、无效 JSON 与超时返回可解释原因', async () => {
  const authClient = createAiClient({
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => '{"error":{"message":"bad key"}}',
    }),
  });
  const auth = await authClient.chat({
    apiKey: 'sk-test-key',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'x' }],
  });
  assert.equal(auth.reason, 'auth');
  assert.doesNotMatch(auth.message, /sk-test-key/);

  const invalidClient = createAiClient({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: 'not-json' } }] }),
    }),
  });
  const invalid = await invalidClient.chat({
    apiKey: 'sk-test-key',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'x' }],
    responseFormat: 'json',
  });
  assert.equal(invalid.reason, 'invalid-json');

  const timeoutClient = createAiClient({
    timeoutMs: 10,
    fetchImpl: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  });
  const timeout = await timeoutClient.chat({
    apiKey: 'sk-test-key',
    model: 'deepseek-chat',
    messages: [{ role: 'user', content: 'x' }],
  });
  assert.equal(timeout.reason, 'timeout');
});

test('连接测试只发送极短文本请求', async () => {
  let body = null;
  const client = createAiClient({
    fetchImpl: async (_url, init) => {
      body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
      };
    },
  });
  const result = await client.test({
    baseUrl: 'https://api.deepseek.com',
    apiKey: 'sk-test-key',
    model: 'deepseek-chat',
  });
  assert.deepEqual(result, { ok: true, message: '连接成功' });
  assert.equal(body.max_tokens, 8);
  assert.equal(body.messages.length, 1);
});
