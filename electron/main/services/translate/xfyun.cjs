// 讯飞「机器翻译（新）」HTTP 客户端。
// 文档：https://www.xfyun.cn/doc/nlp/xftrans_new/API.html
// 接口为 POST https://itrans.xf-yun.com/v1/its，鉴权是 host/date/request-line 三行做 HMAC-SHA256。
// 这里只负责协议：签名、请求体、结果解码与错误归类，不做缓存与配置。

const crypto = require('node:crypto');

const HOST = 'itrans.xf-yun.com';
const REQUEST_PATH = '/v1/its';
const REQUEST_LINE = `POST ${REQUEST_PATH} HTTP/1.1`;
const MAX_CHARS = 5000;
const DEFAULT_TIMEOUT = 12000;

// 讯飞要求 RFC1123 的 GMT 时间；Date#toUTCString 正好是这个格式。
function rfc1123(date) {
  return (date || new Date()).toUTCString();
}

// 签名串：host、date、request-line 三行，行尾用 \n，冒号后有一个空格。
function signatureOrigin(date) {
  return `host: ${HOST}\ndate: ${date}\n${REQUEST_LINE}`;
}

// 生成 authorization：先 HMAC 再 base64，整体再 base64。
function buildAuthorization({ apiKey, apiSecret, date }) {
  const signature = crypto
    .createHmac('sha256', String(apiSecret || ''))
    .update(signatureOrigin(date))
    .digest('base64');
  const origin =
    `api_key="${String(apiKey || '')}", algorithm="hmac-sha256", ` +
    `headers="host date request-line", signature="${signature}"`;
  return Buffer.from(origin, 'utf8').toString('base64');
}

// 带鉴权参数的完整 URL。
function buildUrl({ apiKey, apiSecret, date }) {
  const url = new URL(`https://${HOST}${REQUEST_PATH}`);
  url.searchParams.set('authorization', buildAuthorization({ apiKey, apiSecret, date }));
  url.searchParams.set('host', HOST);
  url.searchParams.set('date', date);
  return url.toString();
}

// 请求体：header.status=3 表示一次传完；文本是 base64 编码的 UTF-8。
function buildPayload({ appId, text, from, to }) {
  const clipped = String(text == null ? '' : text).slice(0, MAX_CHARS);
  return {
    header: { app_id: String(appId || ''), status: 3 },
    parameter: { its: { from, to, result: {} } },
    payload: {
      input_data: {
        encoding: 'utf8',
        status: 3,
        text: Buffer.from(clipped, 'utf8').toString('base64'),
      },
    },
  };
}

// 返回体 payload.result.text 是 base64 的 JSON，里面才有真正的译文。
function decodePayload(encoded) {
  const raw = Buffer.from(String(encoded || ''), 'base64').toString('utf8');
  const parsed = JSON.parse(raw);
  const result = parsed && parsed.trans_result ? parsed.trans_result : {};
  return {
    from: parsed && parsed.from ? String(parsed.from) : '',
    to: parsed && parsed.to ? String(parsed.to) : '',
    src: result.src ? String(result.src) : '',
    dst: result.dst ? String(result.dst) : '',
  };
}

// 错误归类：quota 会在岛上提示“没余额啦~”，其余按种类给不同文案。
function classifyError(code, message) {
  const value = Number(code);
  const detail = String(message || '').slice(0, 120);
  if (value === 11200) {
    return { kind: 'quota', code: value, message: '讯飞服务未开通或额度用完' };
  }
  if (value === 10161) {
    return { kind: 'input', code: value, message: '文本编码不合法' };
  }
  if (value === 10313) {
    return { kind: 'input', code: value, message: '语种不支持' };
  }
  return { kind: 'unknown', code: value, message: `讯飞返回 ${value}${detail ? '：' + detail : ''}` };
}

// 调一次翻译；fetchImpl 可注入，测试时不联网。
async function translateText({
  appId,
  apiKey,
  apiSecret,
  text,
  from,
  to,
  fetchImpl,
  timeoutMs = DEFAULT_TIMEOUT,
  now = new Date(),
}) {
  const value = String(text == null ? '' : text).trim();
  if (!value) return { ok: false, kind: 'input', message: '没有可翻译的文字' };
  const date = rfc1123(now);
  const url = buildUrl({ apiKey, apiSecret, date });
  const body = buildPayload({ appId, text: value.slice(0, MAX_CHARS), from, to });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await response.text();
    let json = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    if (!json) {
      return { ok: false, kind: 'unknown', message: `接口返回异常（HTTP ${response.status}）` };
    }
    const header = json.header || {};
    const code = header.code == null ? -1 : header.code;
    if (Number(code) !== 0) return { ok: false, ...classifyError(code, header.message) };
    const encoded = json.payload && json.payload.result ? json.payload.result.text : '';
    let decoded = null;
    try {
      decoded = decodePayload(encoded);
    } catch {
      return { ok: false, kind: 'unknown', message: '译文解析失败' };
    }
    if (!decoded.dst) return { ok: false, kind: 'unknown', message: '没有拿到译文' };
    return { ok: true, from: decoded.from || from, to: decoded.to || to, src: decoded.src || value, dst: decoded.dst };
  } catch (error) {
    if (error && error.name === 'AbortError') {
      return { ok: false, kind: 'timeout', message: '翻译超时了' };
    }
    return { ok: false, kind: 'network', message: '网络不通，检查网络或代理后重试' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  HOST,
  MAX_CHARS,
  rfc1123,
  signatureOrigin,
  buildAuthorization,
  buildUrl,
  buildPayload,
  decodePayload,
  classifyError,
  translateText,
};
