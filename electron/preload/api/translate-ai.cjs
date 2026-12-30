// 划词翻译与 AI 助手配置相关的 preload API。

function createTranslateAiApi({ ipcRenderer }) {
  return {
    // 划词翻译：小球与结果面板共用一个窗口，状态由主进程推送。
    getTranslateState: () => ipcRenderer.invoke('translate:get-state'),
    translateBallClick: () => ipcRenderer.send('translate:ball-click'),
    translateClose: () => ipcRenderer.send('translate:close'),
    translateSaveCredentials: (payload) => ipcRenderer.invoke('translate:credentials', payload),
    saveTranslateCredentials: (payload) =>
      ipcRenderer.invoke('translate:settings-credentials', payload),
    translateCopy: () => ipcRenderer.invoke('translate:copy'),
    translateSwap: () => ipcRenderer.invoke('translate:swap'),
    translateRetry: () => ipcRenderer.invoke('translate:retry'),
    onTranslateState: (cb) =>
      ipcRenderer.on('translate:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE translate:state ' + String((error && error.stack) || error));
        }
      }),
    // AI 助手配置：密钥只提交主进程，读取结果永不包含明文。
    getAiState: () => ipcRenderer.invoke('ai:get-state'),
    saveAiConfig: (payload) => ipcRenderer.invoke('ai:save-config', payload),
    clearAiApiKey: () => ipcRenderer.invoke('ai:clear-key'),
    testAiConnection: () => ipcRenderer.invoke('ai:test'),
  };
}

module.exports = { createTranslateAiApi };
