// 小工具看板、组件配置、上岛/上屏与窗口控制 IPC。

function registerWidgetsIpc(ipcMain, deps) {
  const {
    senderIs,
    widgetsForSender,
    widgetScreenForSender,
    widgetPluginHostForSender,
    systemForSender,
    getBallWindow,
    getIslandWidgetWindow,
    getWidgetStore,
    getSettings,
    widgetSnapshot,
    currentSystemState,
    openWidgets,
    widgetDefinition,
    focusWidgetEntry,
    setFocusAutoIslanded,
    getFocus,
    getOvertimeWatch,
    getWorkClock,
    broadcastIslandWidgets,
    broadcastWidgetsChanged,
    broadcastWidgetScreens,
    syncSystemMonitor,
    showWidgetScreen,
    hideWidgetScreen,
    widgetScreenWins,
    quickAppsWidget,
    getQuickAppsWindowId,
    closeQuickAppsWindow,
    getIslandWidgetId,
    closeIslandWidget,
    getQuickAppsConfigId,
    getQuickAppsConfigWindow,
  } = deps;

  // 小球菜单打开小工具窗口。
  ipcMain.on('widgets:open', (event) => {
    if (senderIs(event, getBallWindow()) || widgetScreenForSender(event.sender)) openWidgets();
  });

  // 小工具窗口读取组件看板与外观。
  ipcMain.handle('widgets:get', (event) => {
    if (!widgetsForSender(event.sender)) return null;
    return widgetSnapshot();
  });

  // 系统监控快照：小工具卡片与岛上芯片首次挂载时读取。
  ipcMain.handle('system:get', (event) => {
    if (!systemForSender(event)) return null;
    return currentSystemState();
  });

  // 在组件仓库添加组件；第一次添加时由渲染进程提交完整配置。
  ipcMain.handle('widgets:add', (event, payload) => {
    if (!widgetsForSender(event.sender)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ...widgetSnapshot(), error: 'store' };
    const result = widgetStore.add(payload && payload.type, payload && payload.config);
    if (!result.ok) return { ...widgetSnapshot(), error: result.error };
    widgetStore.save();
    broadcastIslandWidgets();
    broadcastWidgetsChanged();
    syncSystemMonitor();
    const overtimeWatch = getOvertimeWatch();
    const workClock = getWorkClock();
    if (overtimeWatch) overtimeWatch.checkNow();
    if (workClock) workClock.checkNow('config');
    return { ...widgetSnapshot(), widget: result.widget };
  });

  // 修改组件配置（工作时间、月薪、休息制度、插件 setConfig 等）。
  // 允许所有可信插件宿主窗口发起；插件 iframe 无 preload，只能由宿主转交。
  ipcMain.handle('widgets:update', (event, payload) => {
    if (!widgetPluginHostForSender(event)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ...widgetSnapshot(), error: 'store' };
    const result = widgetStore.update(payload && payload.id, payload && payload.config);
    if (!result.ok) return { ...widgetSnapshot(), error: result.error };
    widgetStore.save();
    broadcastIslandWidgets();
    broadcastWidgetsChanged();
    broadcastWidgetScreens();
    const overtimeWatch = getOvertimeWatch();
    const workClock = getWorkClock();
    if (overtimeWatch) overtimeWatch.checkNow();
    if (workClock) workClock.checkNow('config');
    return { ...widgetSnapshot(), widget: result.widget };
  });

  // 把已添加的小工具放上灵动岛 / 从灵动岛移除。
  ipcMain.handle('widgets:island', (event, payload) => {
    if (!widgetsForSender(event.sender)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ...widgetSnapshot(), error: 'store' };
    const onIsland = Boolean(payload && payload.onIsland);
    if (onIsland && !getSettings().islandEnabled) {
      return { ...widgetSnapshot(), error: 'island-disabled' };
    }
    const targetId = String((payload && payload.id) || '');
    const target = widgetStore.get().widgets.find((widget) => widget.id === targetId);
    const definition = target ? widgetDefinition(target.type) : null;
    if (onIsland && (!definition || !definition.surfaces || !definition.surfaces.island)) {
      return { ...widgetSnapshot(), error: 'surface' };
    }
    const result = widgetStore.setIsland(targetId, onIsland);
    if (!result.ok) return { ...widgetSnapshot(), error: result.error };
    widgetStore.save();
    // 用户手动改过专注组件的上岛开关后，结束时就不要再自动撤掉了。
    const focusEntry = focusWidgetEntry();
    if (focusEntry && focusEntry.id === targetId) {
      setFocusAutoIslanded(false);
    }
    broadcastIslandWidgets();
    broadcastWidgetsChanged();
    return { ...widgetSnapshot(), widget: result.widget };
  });

  // 手工微调今天的到岗时间：两个时间组件写同一时刻，避免分别调整后不一致。
  // 记录只影响今天；未开启弹性到岗的组件不写，写进去也不会参与计算。
  ipcMain.handle('widgets:flex-clock', (event, payload) => {
    const fromBoard = widgetsForSender(event.sender);
    const fromIslandCard = senderIs(event, getIslandWidgetWindow());
    if (!fromBoard && !fromIslandCard) return null;
    const workClock = getWorkClock();
    const widgetStore = getWidgetStore();
    if (!workClock || !widgetStore) return { ok: false, error: 'store' };
    const result = workClock.setManualClock(payload && payload.at);
    if (!result.ok) return result;
    const workClockResult = { day: result.day, written: result.written };
    // 简略窗口只需要保存结果，新的到岗时刻由 onRecorded 广播回卡片。
    if (fromIslandCard && !fromBoard) return { ok: true, workClock: workClockResult };
    return {
      ...widgetSnapshot(),
      ok: true,
      workClock: workClockResult,
    };
  });

  // 从看板移除组件。
  ipcMain.handle('widgets:remove', (event, id) => {
    if (!widgetsForSender(event.sender)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ...widgetSnapshot(), error: 'store' };
    const target = focusWidgetEntry();
    const removingFocus = Boolean(target && target.id === String(id || ''));
    const removedScreen = widgetScreenWins.get(String(id || ''));
    const removingQuick = quickAppsWidget(id);
    const result = widgetStore.remove(id);
    if (!result.ok) return { ...widgetSnapshot(), error: result.error };
    if (removedScreen && !removedScreen.isDestroyed()) removedScreen.destroy();
    if (removingQuick) {
      if (getQuickAppsWindowId() === removingQuick.id) closeQuickAppsWindow();
      if (getIslandWidgetId() === removingQuick.id) closeIslandWidget();
      const configWin = getQuickAppsConfigWindow();
      if (getQuickAppsConfigId() === removingQuick.id && configWin && !configWin.isDestroyed()) {
        configWin.close();
      }
    }
    widgetStore.save();
    // 移除专注组件等于放弃正在进行的这一轮，先收尾再同步看板。
    const focus = getFocus();
    if (removingFocus && focus) {
      setFocusAutoIslanded(false);
      focus.stop('removed');
    }
    broadcastIslandWidgets();
    broadcastWidgetsChanged();
    syncSystemMonitor();
    return { ...widgetSnapshot(), removed: true };
  });

  ipcMain.handle('widgets:window-state', (event) => {
    const win = widgetsForSender(event.sender);
    return { maximized: Boolean(win && win.isMaximized()) };
  });

  ipcMain.on('widgets:minimize', (event) => {
    const win = widgetsForSender(event.sender);
    if (win) win.minimize();
  });

  ipcMain.on('widgets:toggle-maximize', (event) => {
    const win = widgetsForSender(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.on('widgets:close', (event) => {
    const win = widgetsForSender(event.sender);
    if (win) win.close();
  });

  // 看板把插件实例放上屏幕 / 从屏幕移除。
  ipcMain.handle('widgets:screen', (event, payload) => {
    if (!widgetsForSender(event.sender)) return null;
    const widgetStore = getWidgetStore();
    if (!widgetStore) return { ...widgetSnapshot(), error: 'store' };
    const id = String((payload && payload.id) || '');
    const onScreen = Boolean(payload && payload.onScreen);
    const result = onScreen ? showWidgetScreen(id) : hideWidgetScreen(id);
    if (!result.ok) return { ...widgetSnapshot(), error: result.error || 'failed' };
    return widgetSnapshot();
  });
}

module.exports = { registerWidgetsIpc };
