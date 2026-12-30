// 预加载脚本：读取窗口类型并向渲染进程暴露受控的 IPC API。

const { contextBridge, ipcRenderer, webUtils } = require('electron');
const { createPreloadApi } = require('./api/index.cjs');

const params = new URLSearchParams(window.location.search);
const kind = params.get('window') || 'ball';

contextBridge.exposeInMainWorld('mimoon', createPreloadApi({ ipcRenderer, webUtils, kind }));
