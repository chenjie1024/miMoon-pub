// AI 配置存储测试：API Key 只返回配置状态，加密后持久化且可清除。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createAiStore } = require('../electron/main/services/ai-store.cjs');

function fakeCodec() {
  return {
    encrypt: (value) => 'enc:' + Buffer.from(value).toString('base64'),
    decrypt: (value) =>
      value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString('utf8') : '',
  };
}

test('AI 配置与密钥持久化，公开状态和数据库都不暴露明文', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ai-store-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const store = createAiStore(file, { codec: fakeCodec() });
    store.load();
    const saved = store.save(
      {
        enabled: true,
        consent: true,
        baseUrl: 'https://api.deepseek.com/v1',
        textModel: 'deepseek-chat',
        visionModel: 'vision-test',
        includeFullscreen: false,
        includeTaskContext: false,
        includeCalendarContext: false,
      },
      'sk-secret-value'
    );
    assert.equal(saved.ok, true);
    assert.equal(saved.state.ready, true);
    assert.equal(saved.state.hasKey, true);
    assert.equal(JSON.stringify(saved.state).includes('sk-secret-value'), false);
    assert.equal(store.runtime().apiKey, 'sk-secret-value');
    store.close();

    const reopened = createAiStore(file, { codec: fakeCodec() });
    const state = reopened.load();
    assert.equal(state.textModel, 'deepseek-chat');
    assert.equal(state.visionModel, 'vision-test');
    assert.equal(state.includeFullscreen, false);
    assert.equal(state.includeTaskContext, false);
    assert.equal(state.includeCalendarContext, false);
    assert.equal(reopened.runtime().apiKey, 'sk-secret-value');
    const cleared = reopened.clearKey();
    assert.equal(cleared.state.hasKey, false);
    assert.equal(cleared.state.ready, false);
    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('空 API Key 保存时保留原密钥，非法值不会覆盖', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ai-store-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const store = createAiStore(file, { codec: fakeCodec() });
    store.load();
    store.save({ enabled: true, consent: true }, 'sk-first');
    store.save({ textModel: 'deepseek-chat' }, '');
    assert.equal(store.runtime().apiKey, 'sk-first');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
