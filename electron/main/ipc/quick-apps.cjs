// 快捷应用启动器窗口、配置窗口、应用搜索与应用打开 IPC。

const path = require('path');
const quickAppConfig = require('../../../src/shared/quick-apps.js');

function registerQuickAppsIpc(ipcMain, deps) {
  const {
    senderIs,
    widgetsForSender,
    quickAppsForSender,
    quickAppsConfigForSender,
    getIslandWindow,
    getIslandWidgetWindow,
    getQuickAppsWindow,
    getQuickAppsConfigWindow,
    getQuickAppsWindowId,
    getQuickAppsConfigId,
    getWidgetStore,
    quickAppsWidget,
    quickAppsSnapshot,
    quickAppIcon,
    refreshQuickAppsIcons,
    searchQuickAppCatalog,
    openQuickAppsConfig,
    closeQuickAppsWindow,
    scheduleQuickAppsPersist,
    sendQuickAppsState,
    broadcastWidgetsChanged,
    broadcastIslandWidgets,
    broadcastWidgetScreens,
    quickAppsHeader,
    shell,
    messageApps,
    dialog,
  } = deps;

  ipcMain.handle('quick-apps:get', (event) => {
    if (!quickAppsForSender(event.sender)) return null;
    return quickAppsSnapshot(getQuickAppsWindowId());
  });

  // 打开快捷应用；只接受组件配置里登记过的应用 id。
  ipcMain.handle('quick-apps:open', async (event, payload) => {
    const allowed =
      widgetsForSender(event.sender) ||
      senderIs(event, getIslandWindow()) ||
      senderIs(event, getIslandWidgetWindow()) ||
      quickAppsForSender(event.sender) ||
      quickAppsConfigForSender(event.sender);
    if (!allowed) return { ok: false, error: '无权限' };
    const widget = quickAppsWidget(payload && payload.widgetId);
    if (!widget) return { ok: false, error: '组件不存在' };
    const config = quickAppConfig.sanitizeConfig(widget.config);
    const appId = String((payload && payload.appId) || '');
    let target = null;
    for (const folder of config.folders) {
      target = folder.apps.find((app) => app.id === appId);
      if (target) break;
    }
    if (!target) return { ok: false, error: '应用不在快捷应用中' };
    // 配置清洗只允许 ms-settings: URI 进入外链分支；本地目标只允许 .exe/.lnk。
    if (/^ms-settings:/i.test(target.path)) {
      try {
        await shell.openExternal(target.path);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: String((error && error.message) || error) };
      }
    }
    // 运行中程序与微信都优先唤起已有窗口，避免重新启动出登录页。
    if (target.source === 'running' || /[\\/](?:weixin|wechat)\.exe$/i.test(target.path)) {
      return messageApps.openApp({
        id: 'quick-app',
        name: target.name,
        path: target.path,
      });
    }
    try {
      const error = await shell.openPath(target.path);
      return error ? { ok: false, error: String(error) } : { ok: true };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  });

  ipcMain.handle('quick-apps:open-config', (event, payload) => {
    if (!widgetsForSender(event.sender) && !quickAppsForSender(event.sender)) {
      return { ok: false, error: '无权限' };
    }
    return openQuickAppsConfig(payload && payload.id);
  });

  ipcMain.handle('quick-apps:config-get', async (event) => {
    if (!quickAppsConfigForSender(event.sender)) return null;
    // 旧版保存的 .lnk 图标会带快捷方式箭头，打开设置时自动刷新成应用自身图标。
    const id = getQuickAppsConfigId();
    await refreshQuickAppsIcons(id);
    return quickAppsSnapshot(id);
  });

  ipcMain.handle('quick-apps:config-save', async (event, payload) => {
    const widgetStore = getWidgetStore();
    if (!quickAppsConfigForSender(event.sender) || !widgetStore) return null;
    const id = getQuickAppsConfigId();
    const widget = quickAppsWidget(id);
    if (!widget) return { ok: false, error: 'missing' };
    const next = quickAppConfig.sanitizeConfig(payload && payload.config);
    // 用户点「恢复自动图标」后 icon 为空，保存时补一次系统图标；自定义图标不覆盖。
    const apps = [];
    for (const folder of next.folders) {
      for (const entry of folder.apps) {
        if (!entry.icon && !entry.iconCustom) apps.push(entry);
      }
    }
    let cursor = 0;
    const fillIcon = async () => {
      while (cursor < apps.length) {
        const entry = apps[cursor++];
        const icon = await quickAppIcon(entry.path);
        if (icon) entry.icon = icon;
      }
    };
    await Promise.all([fillIcon(), fillIcon(), fillIcon(), fillIcon()]);
    const result = widgetStore.update(widget.id, next);
    if (!result.ok) return { ok: false, error: result.error };
    widgetStore.save();
    broadcastWidgetsChanged();
    broadcastIslandWidgets();
    broadcastWidgetScreens();
    sendQuickAppsState();
    return { ok: true, ...quickAppsSnapshot(widget.id) };
  });

  ipcMain.handle('quick-apps:search', async (event, payload) => {
    if (!quickAppsConfigForSender(event.sender)) return [];
    return searchQuickAppCatalog(String((payload && payload.text) || ''));
  });

  ipcMain.handle('quick-apps:pick', async (event) => {
    const configWin = getQuickAppsConfigWindow();
    if (!quickAppsConfigForSender(event.sender)) return { ok: false, error: '无权限' };
    try {
      const result = await dialog.showOpenDialog(configWin, {
        title: '选择应用或快捷方式',
        properties: ['openFile'],
        filters: [{ name: '应用与快捷方式', extensions: ['exe', 'lnk'] }],
      });
      if (result.canceled || !result.filePaths.length) {
        return { ok: false, canceled: true };
      }
      const target = result.filePaths[0];
      return {
        ok: true,
        app: {
          name: path.basename(target, path.extname(target)),
          path: target,
          icon: await quickAppIcon(target),
          source: 'shortcut',
        },
      };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  });

  ipcMain.handle('quick-apps:topmost', (event, value) => {
    const widgetStore = getWidgetStore();
    if (!quickAppsForSender(event.sender) || !widgetStore) return null;
    const win = getQuickAppsWindow();
    const widget = quickAppsWidget(getQuickAppsWindowId());
    if (!widget) return null;
    const config = quickAppConfig.sanitizeConfig(widget.config);
    const next = {
      ...config,
      window: { ...config.window, topmost: Boolean(value) },
    };
    widgetStore.update(widget.id, next);
    widgetStore.save();
    win.setAlwaysOnTop(Boolean(value), 'floating');
    sendQuickAppsState();
    return { ok: true, topmost: Boolean(value) };
  });

  ipcMain.handle('quick-apps:resize', (event, payload) => {
    const win = getQuickAppsWindow();
    if (!quickAppsForSender(event.sender) || !win) return null;
    const width = Math.round(Math.max(360, Math.min(720, Number(payload && payload.width) || 0)));
    const height = Math.round(
      Math.max(
        260 + quickAppsHeader,
        Math.min(720 + quickAppsHeader, Number(payload && payload.height) || 0)
      )
    );
    const bounds = win.getBounds();
    win.setBounds({
      x: bounds.x,
      y: bounds.y,
      width,
      height,
    });
    scheduleQuickAppsPersist();
    return { ok: true, width, height };
  });

  ipcMain.on('quick-apps:close', (event) => {
    if (!quickAppsForSender(event.sender)) return;
    const id = getQuickAppsWindowId();
    closeQuickAppsWindow();
    if (id) {
      const widgetStore = getWidgetStore();
      if (!widgetStore) return;
      widgetStore.setScreen(id, { visible: false });
      widgetStore.save();
      broadcastWidgetsChanged();
    }
  });

  ipcMain.on('quick-apps:config-close', (event) => {
    if (!quickAppsConfigForSender(event.sender)) return;
    const win = getQuickAppsConfigWindow();
    if (win) win.close();
  });
}

module.exports = { registerQuickAppsIpc };
