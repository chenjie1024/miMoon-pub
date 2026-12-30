// AI 助手配置 IPC：只允许设置面板调用，密钥不回传渲染层。

const { normalizeAiBaseUrl, normalizeApiKey } = require('../services/ai-client.cjs');

function registerAiIpc(ipcMain, deps) {
  const { senderIs, getPanelWindow, getAiStore, getAiClient, aiPublicState } = deps;

  // 设置页读取 AI 助手状态：只返回是否已有 Key，不返回密文或明文。
  ipcMain.handle('ai:get-state', (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    return aiPublicState();
  });

  // 保存 AI 配置与可选的新 API Key；空 Key 表示保留原值。
  ipcMain.handle('ai:save-config', (event, payload) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, message: '无权限' };
    const aiStore = getAiStore();
    if (!aiStore) return { ok: false, message: 'AI 服务还没就绪' };
    const input = payload && typeof payload === 'object' ? payload : {};
    const baseUrl = normalizeAiBaseUrl(input.baseUrl);
    if (!baseUrl) return { ok: false, message: '接口地址必须是 HTTPS 地址' };
    const rawKey = String(input.apiKey || '').trim();
    const apiKey = rawKey ? normalizeApiKey(rawKey) : '';
    if (rawKey && !apiKey) return { ok: false, message: 'API Key 格式不对' };
    const result = aiStore.save(
      {
        baseUrl,
        enabled: input.enabled === true,
        consent: input.consent === true,
        textModel: input.textModel,
        visionModel: input.visionModel,
        includeFullscreen: input.includeFullscreen !== false,
        includeTaskContext: input.includeTaskContext !== false,
        includeCalendarContext: input.includeCalendarContext !== false,
      },
      apiKey
    );
    return result.ok ? { ok: true, state: aiPublicState() } : result;
  });

  // 清除已保存的 API Key，保留模型与接口地址。
  ipcMain.handle('ai:clear-key', (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, message: '无权限' };
    const aiStore = getAiStore();
    if (!aiStore) return { ok: false, message: 'AI 服务还没就绪' };
    const result = aiStore.clearKey();
    return result.ok ? { ok: true, state: aiPublicState() } : result;
  });

  // 连接测试只发送一条极短文本，不携带截图、任务或日历内容。
  ipcMain.handle('ai:test', async (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, message: '无权限' };
    const aiStore = getAiStore();
    const aiClient = getAiClient();
    if (!aiStore || !aiClient) return { ok: false, message: 'AI 服务还没就绪' };
    const runtime = aiStore.runtime();
    if (!runtime.apiKey) return { ok: false, message: '请先填写并保存 API Key' };
    return aiClient.test({
      baseUrl: runtime.config.baseUrl,
      apiKey: runtime.apiKey,
      model: runtime.config.textModel,
    });
  });
}

module.exports = { registerAiIpc };
