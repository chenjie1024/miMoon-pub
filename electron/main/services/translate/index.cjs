// 翻译服务：语言方向判定、凭据解析、结果缓存与讯飞调用。
// 只做纯逻辑，不碰窗口；凭据解密由调用方通过 readSecret 注入。

const { translateText, MAX_CHARS } = require('./xfyun.cjs');

const CACHE_LIMIT = 200;

// 设置里可选的固定方向；auto 表示按文字判断。
const DIRECTIONS = Object.freeze({
  'cn-en': Object.freeze({ from: 'cn', to: 'en' }),
  'en-cn': Object.freeze({ from: 'en', to: 'cn' }),
});

// 极简语种判定：中文字符占比够高就算中文，否则有英文就按英文。
// 划词场景只有中英两向，宁可判错让用户手动互换，也不引入额外依赖。
function detectLanguage(text) {
  const value = String(text == null ? '' : text);
  const cjk = (value.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) || []).length;
  const latin = (value.match(/[A-Za-z]/g) || []).length;
  if (!cjk && !latin) return '';
  if (cjk >= latin * 0.3) return 'cn';
  return 'en';
}

// 方向：手动指定 > 设置里的默认方向 > 自动判断。
function pickDirection(text, override, preferred = 'cn-en') {
  if (override && override.from && override.to) {
    return { from: String(override.from), to: String(override.to) };
  }
  if (DIRECTIONS[preferred]) return { ...DIRECTIONS[preferred] };
  const from = detectLanguage(text);
  if (!from) return null;
  return { from, to: from === 'cn' ? 'en' : 'cn' };
}

// 归一化待翻文本：保留换行，压缩多余空白，限制上限。
function normalizeText(text) {
  return String(text == null ? '' : text)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHARS);
}

// 创建翻译服务实例。
function createTranslateService({ getSettings, readSecret, fetchImpl }) {
  const cache = new Map();

  function remember(key, value) {
    cache.set(key, value);
    if (cache.size <= CACHE_LIMIT) return;
    // Map 保持插入顺序，删掉最旧的一条即可当 LRU 用。
    cache.delete(cache.keys().next().value);
  }

  async function translate(input, options = {}) {
    const text = normalizeText(input);
    if (!text) return { ok: false, kind: 'input', message: '没有可翻译的文字' };
    const settings = getSettings() || {};
    const direction = pickDirection(text, options.direction, settings.translateDirection);
    if (!direction) return { ok: false, kind: 'input', message: '只支持中英互译' };
    if (direction.from === direction.to) {
      return { ok: false, kind: 'input', message: '源语言和目标语言相同' };
    }

    const key = `${direction.from}|${direction.to}|${text}`;
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return { ...hit, cached: true };
    }

    const appId = String(settings.translateAppId || '');
    const apiKey = readSecret('key');
    const apiSecret = readSecret('secret');
    if (!appId || !apiKey || !apiSecret) {
      return { ok: false, kind: 'config', message: '还没配置讯飞翻译凭据' };
    }

    const result = await translateText({
      appId,
      apiKey,
      apiSecret,
      text,
      from: direction.from,
      to: direction.to,
      fetchImpl,
    });
    if (result.ok) {
      remember(key, { ...result, text });
    }
    return result;
  }

  return {
    translate,
    detectLanguage,
    clearCache() {
      cache.clear();
    },
  };
}

module.exports = { createTranslateService, detectLanguage, pickDirection, normalizeText, DIRECTIONS };
