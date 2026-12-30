// AI 助手配置与密钥存储：配置和密文写入独立表，明文 API Key 只留在主进程内存。
// 不扩展通用设置广播，避免密文流到渲染层。

const { sanitizeSecretBlob } = require('./secret-codec.cjs');
const { resolveDatabase } = require('../db/database.cjs');
const {
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_TEXT_MODEL,
  normalizeAiBaseUrl,
  normalizeApiKey,
  normalizeModel,
} = require('./ai-client.cjs');

const DEFAULT_AI_CONFIG = Object.freeze({
  enabled: false,
  consent: false,
  baseUrl: DEFAULT_AI_BASE_URL,
  textModel: DEFAULT_AI_TEXT_MODEL,
  visionModel: '',
  includeFullscreen: true,
  includeTaskContext: true,
  includeCalendarContext: true,
});

// 清洗保存到本机的 AI 配置；旧数据缺失字段按默认值补齐。
function sanitizeAiConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: source.enabled === true,
    consent: source.consent === true,
    baseUrl: normalizeAiBaseUrl(source.baseUrl) || DEFAULT_AI_BASE_URL,
    textModel: normalizeModel(source.textModel, DEFAULT_AI_TEXT_MODEL),
    visionModel: normalizeModel(source.visionModel, ''),
    includeFullscreen: source.includeFullscreen !== false,
    includeTaskContext: source.includeTaskContext !== false,
    includeCalendarContext: source.includeCalendarContext !== false,
  };
}

// 创建 AI 配置存储；codec 由主进程注入 safeStorage 编解码器。
function createAiStore(filePath, options = {}) {
  const codec = options.codec || null;
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  let config = { ...DEFAULT_AI_CONFIG };
  let apiKeyEnc = '';
  if (!db && resolved.error) console.error('open ai settings failed', resolved.error);

  // 读取已有配置；损坏的 JSON 回退默认值。
  function load() {
    if (!db) return publicState();
    try {
      const row = db
        .prepare('SELECT payload_json, api_key_enc FROM ai_settings WHERE id = 1')
        .get();
      if (row) {
        let payload = null;
        try {
          payload = JSON.parse(row.payload_json);
        } catch {
          payload = null;
        }
        config = sanitizeAiConfig(payload);
        apiKeyEnc = sanitizeSecretBlob(row.api_key_enc);
      }
    } catch (error) {
      console.error('read ai settings failed', error);
    }
    return publicState();
  }

  // 写入配置和可选的新密钥；空密钥表示保留原值。
  function save(nextConfig, apiKey) {
    config = sanitizeAiConfig({ ...config, ...(nextConfig || {}) });
    const key = normalizeApiKey(apiKey);
    if (key && codec) apiKeyEnc = codec.encrypt(key);
    if (db) {
      try {
        db.prepare(`
          INSERT INTO ai_settings (id, payload_json, api_key_enc, updated_at)
          VALUES (1, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            payload_json = excluded.payload_json,
            api_key_enc = excluded.api_key_enc,
            updated_at = excluded.updated_at
        `).run(JSON.stringify(config), apiKeyEnc, Date.now());
      } catch (error) {
        console.error('save ai settings failed', error);
        return { ok: false, message: '保存 AI 配置失败' };
      }
    }
    return { ok: true, state: publicState() };
  }

  // 清除 API Key，但保留模型地址和开关状态。
  function clearKey() {
    apiKeyEnc = '';
    if (db) {
      try {
        db.prepare('UPDATE ai_settings SET api_key_enc = ?, updated_at = ? WHERE id = 1').run(
          '',
          Date.now()
        );
      } catch (error) {
        console.error('clear ai api key failed', error);
        return { ok: false, message: '清除 API Key 失败' };
      }
    }
    return { ok: true, state: publicState() };
  }

  // 只返回可展示配置与“是否已有密钥”，绝不返回密文或明文。
  function publicState() {
    const hasKey = Boolean(apiKeyEnc);
    return {
      ...config,
      hasKey,
      ready: Boolean(config.enabled && config.consent && hasKey),
    };
  }

  // 主进程调用模型前读取内存中的配置与解密后的密钥。
  function runtime() {
    return {
      config: { ...config },
      apiKey: codec && apiKeyEnc ? codec.decrypt(apiKeyEnc) : '',
    };
  }

  // 关闭独立数据库连接。
  function close() {
    if (!db) return;
    if (ownsDatabase && databaseHandle) {
      try {
        databaseHandle.close();
      } catch (error) {
        console.error('close ai settings failed', error);
      }
    }
    db = null;
  }

  return {
    load,
    save,
    clearKey,
    publicState,
    runtime,
    close,
  };
}

module.exports = {
  DEFAULT_AI_CONFIG,
  createAiStore,
};
