const path = require('node:path');
const { dialog } = require('electron');
const { exportGuide } = require('../services/step-export.cjs');

function registerStepRecorder(
  ipcMain,
  { captureEntryForSender, shotSaveDir, runtime, client, screenshot, renderPdf }
) {
  const { toBuffer, pngSize } = screenshot;
  ipcMain.handle('steps:export', async (event, data) => {
    const entry = captureEntryForSender(event.sender);
    if (
      !entry ||
      !['pdf', 'md', 'html'].includes(data?.format) ||
      !Array.isArray(data.steps) ||
      !data.steps.length ||
      data.steps.length > 100
    )
      return null;
    const { format } = data;
    let total = 0;
    const steps = data.steps.map((item) => {
      const image = toBuffer(item.image);
      if (!pngSize(image)) throw Error('无效步骤图片');
      total += image.length;
      return {
        title: String(item.title).slice(0, 120),
        description: String(item.description).slice(0, 4000),
        image,
      };
    });
    if (total > 128 * 1024 * 1024) throw Error('教程过大');
    const result = await dialog.showSaveDialog(entry.win, {
      title: '导出操作教程',
      defaultPath: path.join(shotSaveDir(), '操作教程_' + Date.now() + '.' + format),
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (result.canceled || !result.filePath) return null;
    await exportGuide(result.filePath, format, String(data.title).slice(0, 120), steps, renderPdf);
    return result.filePath;
  });
  ipcMain.handle('steps:polish', async (event, text) => {
    if (!captureEntryForSender(event.sender) || typeof text !== 'string' || !text.trim())
      return null;
    const ai = runtime();
    if (!ai?.config.enabled || !ai.config.consent || !ai.apiKey || !ai.config.textModel)
      return null;
    const response = await client().chat({
      baseUrl: ai.config.baseUrl,
      apiKey: ai.apiKey,
      model: ai.config.textModel,
      messages: [
        {
          role: 'system',
          content:
            '将这一步操作润色为简洁明确的中文教程说明，仅输出说明正文，保留原意，不增加步骤。',
        },
        { role: 'user', content: text.slice(0, 4000) },
      ],
      maxTokens: 400,
      temperature: 0.1,
    });
    return response.ok ? response.text.slice(0, 4000) : null;
  });
}
module.exports = { registerStepRecorder };
