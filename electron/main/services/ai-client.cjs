// OpenAI-compatible 模型客户端：默认 DeepSeek，只负责请求、超时与 JSON 解析。
// 网络调用与密钥都由主进程持有，渲染层不接触凭据和原始响应。

const DEFAULT_AI_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_AI_TEXT_MODEL = 'deepseek-chat';
const DEFAULT_TIMEOUT_MS = 45000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

// 清洗模型名：只允许常见供应商标识字符，空值回退默认值。
function normalizeModel(value, fallback = '') {
  const text = String(value == null ? '' : value).trim();
  const safe = text.slice(0, 120);
  if (!safe) return fallback;
  return /^[A-Za-z0-9._:/-]+$/.test(safe) ? safe : fallback;
}

// 清洗 API Key：去掉首尾空白，拒绝换行与控制字符，避免污染请求头。
function normalizeApiKey(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.length > 512) return '';
  return /^[\x21-\x7e]+$/.test(text) ? text : '';
}

// 校验并规范化接口地址；必须为 HTTPS，保留用户填写的 /v1 前缀。
function normalizeAiBaseUrl(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return DEFAULT_AI_BASE_URL;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    url.search = '';
    url.hash = '';
    let pathname = url.pathname.replace(/\/+$/g, '');
    pathname = pathname.replace(/\/chat\/completions$/i, '');
    url.pathname = pathname || '/';
    return url.toString().replace(/\/+$/g, '');
  } catch {
    return '';
  }
}

// 生成 chat/completions 地址；传入完整端点时先归一化再补一次。
function chatEndpoint(baseUrl) {
  const normalized = normalizeAiBaseUrl(baseUrl);
  return normalized ? `${normalized}/chat/completions` : '';
}

// 读取模型回复正文；兼容字符串与多段 text 数组。
function extractAssistantText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      return part && part.type === 'text' ? String(part.text || '') : '';
    })
    .join('');
}

// 解析 JSON 输出；允许模型偶尔带 Markdown 代码围栏。
function parseJsonContent(content) {
  let text = extractAssistantText(content).trim();
  if (!text) return null;
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced) text = fenced[1].trim();
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

// 从错误响应里提取可展示的短消息，避免把整段响应或密钥带进日志。
function responseError(body) {
  try {
    const parsed = JSON.parse(body);
    const message = parsed && parsed.error && parsed.error.message;
    return String(message || '').replace(/\s+/g, ' ').trim().slice(0, 240);
  } catch {
    return '';
  }
}

// 创建模型客户端；fetchImpl 可注入，测试时不访问网络。
function createAiClient(options = {}) {
  const fetchImpl =
    typeof options.fetchImpl === 'function'
      ? options.fetchImpl
      : (url, init) => fetch(url, init);
  const timeoutMs =
    Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;

  // 发起一次 chat/completions 请求，返回纯文本或解析后的 JSON。
  async function chat(input = {}) {
    const endpoint = chatEndpoint(input.baseUrl);
    if (!endpoint) return { ok: false, reason: 'base-url', message: '接口地址必须是 HTTPS 地址' };
    const apiKey = normalizeApiKey(input.apiKey);
    if (!apiKey) return { ok: false, reason: 'api-key', message: '请填写 API Key' };
    const model = normalizeModel(input.model);
    if (!model) return { ok: false, reason: 'model', message: '请填写模型名称' };
    const messages = Array.isArray(input.messages) ? input.messages : [];
    if (!messages.length) return { ok: false, reason: 'messages', message: '请求内容为空' };

    const controller = new AbortController();
    const externalSignal = input.signal;
    let timedOut = false;
    const abortFromExternal = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', abortFromExternal, { once: true });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const body = {
      model,
      messages,
      stream: false,
      temperature: Number.isFinite(Number(input.temperature))
        ? Math.max(0, Math.min(1, Number(input.temperature)))
        : 0.1,
      max_tokens: Math.max(
        1,
        Math.min(8192, Math.round(Number(input.maxTokens) || 1600))
      ),
    };
    if (input.responseFormat === 'json') {
      body.response_format = { type: 'json_object' };
    }

    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await response.text();
      if (String(raw || '').length > MAX_RESPONSE_BYTES) {
        return { ok: false, reason: 'too-large', message: '模型响应过大' };
      }
      if (!response.ok) {
        const detail = responseError(raw);
        if (response.status === 401 || response.status === 403) {
          return { ok: false, reason: 'auth', message: 'API Key 无效或没有权限' };
        }
        if (response.status === 429) {
          return { ok: false, reason: 'rate-limit', message: '模型请求过于频繁，请稍后再试' };
        }
        return {
          ok: false,
          reason: response.status >= 500 ? 'service' : 'request',
          message: detail || `模型请求失败（${response.status}）`,
        };
      }
      let payload = null;
      try {
        payload = JSON.parse(raw);
      } catch {
        return { ok: false, reason: 'invalid-response', message: '模型返回格式异常' };
      }
      const content =
        payload &&
        Array.isArray(payload.choices) &&
        payload.choices[0] &&
        payload.choices[0].message
          ? payload.choices[0].message.content
          : '';
      const text = extractAssistantText(content).trim();
      if (!text) return { ok: false, reason: 'empty', message: '模型没有返回内容' };
      if (input.responseFormat === 'json') {
        const data = parseJsonContent(text);
        if (!data) {
          return { ok: false, reason: 'invalid-json', message: '模型没有返回有效 JSON' };
        }
        return { ok: true, data, text };
      }
      return { ok: true, text, data: null };
    } catch (error) {
      if (externalSignal && externalSignal.aborted) {
        return { ok: false, reason: 'cancelled', message: '已取消' };
      }
      if (timedOut) return { ok: false, reason: 'timeout', message: '模型响应超时' };
      return { ok: false, reason: 'network', message: '无法连接模型服务' };
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', abortFromExternal);
    }
  }

  // 连接测试只发一句极短请求，不携带任何截图或任务数据。
  async function test(input = {}) {
    const result = await chat({
      baseUrl: input.baseUrl,
      apiKey: input.apiKey,
      model: input.model,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 8,
      temperature: 0,
      signal: input.signal,
    });
    if (!result.ok) return result;
    return { ok: true, message: '连接成功' };
  }

  return { chat, test };
}

module.exports = {
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_TEXT_MODEL,
  normalizeModel,
  normalizeApiKey,
  normalizeAiBaseUrl,
  chatEndpoint,
  parseJsonContent,
  createAiClient,
};
