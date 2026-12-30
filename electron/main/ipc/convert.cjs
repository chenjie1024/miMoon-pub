// 格式转换 IPC：独立窗口内的文件选择、转换队列、设置与图片编解码回传。

const path = require('path');
const convertCatalog = require('../services/convert/catalog.cjs');
const convertRoute = require('../services/convert/route.cjs');

function registerConvertIpc(ipcMain, deps) {
  const {
    senderIs,
    getBallWindow,
    getPanelWindow,
    getConvertWindow,
    openConvertWindow,
    ensureConvertService,
    convertSettingsSnapshot,
    handleConvertState,
    getSettings,
    saveSettings,
    dialog,
    shell,
    codecPending,
    onConvertReady,
  } = deps;

  // 格式转换：独立窗口，拖放后在本地完成图片/文档转换。
  ipcMain.on('convert:open', (event) => {
    if (senderIs(event, getBallWindow()) || senderIs(event, getPanelWindow())) {
      openConvertWindow();
    }
  });

  ipcMain.handle('convert:get-state', (event) => {
    if (!senderIs(event, getConvertWindow())) return null;
    const service = ensureConvertService();
    return {
      settings: convertSettingsSnapshot(),
      catalog: convertRoute.catalogSnapshot(),
      limits: service.limits,
      history: service.history(),
    };
  });

  ipcMain.handle('convert:inspect', async (event, paths) => {
    if (!senderIs(event, getConvertWindow())) return { ok: false, error: '无权限' };
    const service = ensureConvertService();
    try {
      return await service.inspect(paths);
    } catch (error) {
      return { ok: false, error: (error && error.message) || '检查文件失败' };
    }
  });

  ipcMain.handle('convert:pick-files', async (event) => {
    const win = getConvertWindow();
    if (!senderIs(event, win)) return { ok: false, error: '无权限' };
    const service = ensureConvertService();
    try {
      const result = await dialog.showOpenDialog(win, {
        title: '选择要转换的文件',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '支持的格式',
            extensions: convertCatalog.allSourceFilterExtensions(),
          },
          { name: '全部文件', extensions: ['*'] },
        ],
      });
      if (result.canceled || !result.filePaths.length) {
        return { ok: false, canceled: true, items: [], errors: [] };
      }
      return await service.inspect(result.filePaths);
    } catch (error) {
      return { ok: false, error: (error && error.message) || '选择文件失败' };
    }
  });

  ipcMain.handle('convert:pick-folder', async (event) => {
    const convertWin = getConvertWindow();
    const panelWin = getPanelWindow();
    const fromConvert = senderIs(event, convertWin);
    if (!fromConvert && !senderIs(event, panelWin)) return { ok: false, error: '无权限' };
    try {
      const owner = fromConvert ? convertWin : panelWin;
      const result = await dialog.showOpenDialog(owner, {
        title: '选择转换输出文件夹',
        properties: ['openDirectory', 'createDirectory'],
        buttonLabel: '选择',
      });
      if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, path: result.filePaths[0] };
    } catch (error) {
      return { ok: false, error: (error && error.message) || '选择文件夹失败' };
    }
  });

  ipcMain.handle('convert:start', async (event, payload) => {
    if (!senderIs(event, getConvertWindow())) return { ok: false, error: '无权限' };
    const service = ensureConvertService();
    try {
      return await service.start(payload, (state) => handleConvertState(state));
    } catch (error) {
      return { ok: false, error: (error && error.message) || '开始转换失败' };
    }
  });

  ipcMain.handle('convert:cancel', (event) => {
    if (!senderIs(event, getConvertWindow())) return { ok: false, error: '无权限' };
    return ensureConvertService().cancel();
  });

  ipcMain.handle('convert:update-settings', (event, patch) => {
    if (!senderIs(event, getConvertWindow())) return null;
    const keys = [
      'convertOutputMode',
      'convertOutputDir',
      'convertQuality',
      'convertMaxEdge',
      'convertAutoOpen',
    ];
    const next = {};
    if (patch && typeof patch === 'object') {
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
      }
    }
    if (Object.keys(next).length) {
      saveSettings(Object.assign({}, getSettings(), next));
    }
    return convertSettingsSnapshot();
  });

  ipcMain.handle('convert:open-output', async (event, filePath) => {
    if (!senderIs(event, getConvertWindow())) return { ok: false, error: '无权限' };
    const service = ensureConvertService();
    const target = String(filePath || '');
    if (!service.isOutputPath(target)) {
      return { ok: false, error: '只能打开本次转换生成的文件' };
    }
    const error = await shell.openPath(path.resolve(target));
    return error ? { ok: false, error } : { ok: true };
  });

  ipcMain.handle('convert:reveal', (event, filePath) => {
    if (!senderIs(event, getConvertWindow())) return { ok: false, error: '无权限' };
    const service = ensureConvertService();
    const target = String(filePath || '');
    if (!service.isOutputPath(target)) {
      return { ok: false, error: '只能定位本次转换生成的文件' };
    }
    shell.showItemInFolder(path.resolve(target));
    return { ok: true };
  });

  ipcMain.on('convert:minimize', (event) => {
    const win = getConvertWindow();
    if (senderIs(event, win)) win.minimize();
  });

  // 渲染层已注册 onConvertFiles，可以把右键菜单排队文件发过去了。
  ipcMain.on('convert:ready', (event) => {
    if (!senderIs(event, getConvertWindow())) return;
    onConvertReady();
  });

  ipcMain.on('convert:close', (event) => {
    const win = getConvertWindow();
    if (senderIs(event, win)) win.close();
  });

  // 图片编解码结果：只接受转换窗口对已知任务的回传。
  ipcMain.on('convert:codec-result', (event, payload) => {
    if (!senderIs(event, getConvertWindow())) return;
    const taskId = String((payload && payload.taskId) || '');
    if (!taskId) return;
    const entry = codecPending.get(taskId);
    if (!entry) return;
    codecPending.delete(taskId);
    clearTimeout(entry.timer);
    entry.resolve(payload);
  });
}

module.exports = { registerConvertIpc };
