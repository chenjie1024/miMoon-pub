// 本地搜索 IPC：小球、工作台、设置页与搜索窗共用同一个独立搜索窗口。

function registerSearchIpc(ipcMain, deps) {
  const {
    senderIs,
    getBallWindow,
    getWorkbenchWindow,
    getPanelWindow,
    getSearchWindow,
    getCompanion,
    toggleSearchWindow,
    hideSearchWindow,
    onSearchReady,
    ensureFileSearchStarted,
    markFileSearchUsed,
    getFileSearch,
    ensureAppSearch,
    quickAppIcon,
    getSettings,
    defaultFileSearchRoots,
    openWorkbenchTaskFromSearch,
    runSearchAction,
    dialog,
  } = deps;

  // 本地搜索：小球菜单、工作台 Ctrl+K 与设置页都可以呼出同一个窗口。
  ipcMain.on('search:open', (event) => {
    if (
      senderIs(event, getBallWindow()) ||
      senderIs(event, getWorkbenchWindow()) ||
      senderIs(event, getPanelWindow()) ||
      senderIs(event, getSearchWindow())
    ) {
      toggleSearchWindow();
    }
  });

  ipcMain.on('search:close', (event) => {
    if (senderIs(event, getSearchWindow())) hideSearchWindow();
  });

  ipcMain.on('search:ready', (event) => {
    if (!senderIs(event, getSearchWindow())) return;
    onSearchReady();
  });

  // 设置页挂载时也会读取状态，只返回快照，不触发索引加载。
  ipcMain.handle('search:get-state', (event) => {
    if (!senderIs(event, getSearchWindow()) && !senderIs(event, getPanelWindow())) return null;
    const fileSearch = getFileSearch();
    const settings = getSettings();
    return {
      status: fileSearch ? fileSearch.status() : null,
      theme: settings.theme,
      hotkey: settings.fileSearchHotkey,
      defaults: defaultFileSearchRoots(),
    };
  });

  ipcMain.handle('search:query', async (event, payload) => {
    const fileSearch = getFileSearch();
    if (!senderIs(event, getSearchWindow()) || !fileSearch) return null;
    const companion = getCompanion();
    const hasQuery = typeof payload?.text === 'string' && payload.text.trim().length > 0;
    if (!hasQuery) companion?.stopScan('local');
    const finish = hasQuery && getSearchWindow().isVisible() ? companion?.beginScan('local') : null;
    try {
      return await query(fileSearch, payload);
    } finally {
      finish?.();
    }
  });

  async function query(fileSearch, payload) {
    // 索引可能已被闲置释放，赶在一次查询前补启动。
    ensureFileSearchStarted();
    markFileSearchUsed();
    const service = ensureAppSearch();
    try {
      await service.ensureLoaded();
    } catch (error) {
      console.error('app search load failed', error);
    }
    const result = fileSearch.query(payload);
    if (result) {
      const apps = service.search(payload && payload.text);
      // 搜索窗直接显示应用自己的图标；取不到时由渲染层用纯色 + 首字兜底。
      result.apps = await Promise.all(
        apps.map(async (app) => ({
          ...app,
          icon: await quickAppIcon(app.path),
        }))
      );
    }
    return result;
  }

  // 打开应用搜索结果；只接受应用目录里的 id，不接受任意路径。
  ipcMain.handle('search:open-app', async (event, payload) => {
    if (!senderIs(event, getSearchWindow())) return { ok: false, error: '无权限' };
    const service = ensureAppSearch();
    const result = await service.open(payload && payload.id);
    if (result.ok) hideSearchWindow();
    return result;
  });

  ipcMain.handle('search:open-file', async (event, payload) => {
    const fileSearch = getFileSearch();
    if (!senderIs(event, getSearchWindow()) || !fileSearch) {
      return { ok: false, error: '搜索服务未就绪' };
    }
    const result = await fileSearch.openFile(payload);
    if (result.ok) hideSearchWindow();
    return result;
  });

  ipcMain.handle('search:open-task', (event, taskId) => {
    if (!senderIs(event, getSearchWindow())) return { ok: false, error: '无权限' };
    return openWorkbenchTaskFromSearch(taskId) ? { ok: true } : { ok: false, error: '任务不存在' };
  });

  ipcMain.handle('search:action', (event, action) => {
    if (!senderIs(event, getSearchWindow())) return { ok: false };
    return { ok: runSearchAction(action) };
  });

  // 设置页通过系统目录选择器添加搜索位置。
  ipcMain.handle('search:pick-root', async (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false };
    const panelWin = getPanelWindow();
    try {
      const result = await dialog.showOpenDialog(panelWin, {
        title: '添加搜索位置',
        properties: ['openDirectory'],
        buttonLabel: '添加',
      });
      if (result.canceled || !result.filePaths.length) return { ok: false };
      return { ok: true, path: result.filePaths[0] };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  });

  ipcMain.handle('search:rebuild', (event) => {
    if (!senderIs(event, getSearchWindow()) && !senderIs(event, getPanelWindow())) return null;
    const fileSearch = getFileSearch();
    if (!fileSearch) return null;
    ensureFileSearchStarted({ forceScan: true });
    return fileSearch.status();
  });
}

module.exports = { registerSearchIpc };
