// 灵动岛、一句话记下、岛内菜单与小工具简略窗口 IPC。

const quickAdd = require('../../../src/shared/quick-add.js');

function registerIslandIpc(ipcMain, deps) {
  const {
    senderIs,
    quickAddForSender,
    getIslandWindow,
    getIslandMenuWindow,
    getIslandWidgetWindow,
    getSettings,
    getWeather,
    getLastWeatherState,
    toggleSalaryVisibility,
    getIslandMeasuredWidth,
    setIslandMeasuredWidth,
    getIslandSpeech,
    getIslandSchedule,
    getIslandMenuKind,
    getIslandMenuWidgetId,
    getFocus,
    getNetworkGlance,
    islandStateSnapshot,
    islandWidgetList,
    focusSnapshot,
    currentSystemState,
    lyricsPayload,
    quickAddPayload,
    islandMenuPayload,
    islandWidgetPayload,
    setIslandInteractive,
    toggleForecast,
    toggleCalendarBrief,
    toggleIslandWidget,
    clearIslandSpeech,
    toggleQuickAdd,
    closeQuickAdd,
    showSearchWindow,
    focusWidgetEntry,
    autoFocusIsland,
    broadcastFocusState,
    getCompanion,
    addTaskRecord,
    sayIsland,
    openIslandWidgetMenu,
    closeIslandWidgetMenu,
    openNowPlaying,
    disableLyricsFromIsland,
    openIslandWidget,
    removeIslandWidget,
    closeIslandWidget,
    syncIsland,
  } = deps;

  // 灵动岛首次挂载读取设置、天气、台词与可见状态。
  ipcMain.handle('island:get', (event) => {
    if (!senderIs(event, getIslandWindow())) return null;
    const weather = getWeather();
    return {
      settings: getSettings(),
      state: islandStateSnapshot(),
      weather: getLastWeatherState() || (weather ? weather.snapshot() : null),
      widgets: islandWidgetList(),
      speech: getIslandSpeech(),
      focus: focusSnapshot(),
      schedule: getIslandSchedule(),
      system: currentSystemState(),
      lyrics: lyricsPayload(),
      ...(typeof getNetworkGlance === 'function' ? { network: getNetworkGlance() } : {}),
    };
  });

  // 灵动岛渲染层按指针是否在胶囊上切换整窗可交互状态。
  ipcMain.on('island:interactive', (event, value) => {
    if (!senderIs(event, getIslandWindow())) return;
    setIslandInteractive(Boolean(value));
  });

  // 渲染层量到的胶囊宽度：窗口跟着内容走，标题再长也不裁字。
  ipcMain.on('island:width', (event, value) => {
    if (!senderIs(event, getIslandWindow())) return;
    const width = Math.round(Number(value));
    if (!Number.isFinite(width) || width < 40) return;
    // 1px 以内不动窗口，避免亚像素抖动导致的连续 setBounds。
    if (Math.abs(width - getIslandMeasuredWidth()) <= 1) return;
    setIslandMeasuredWidth(Math.min(width, 4000));
    syncIsland();
  });

  // 点击胶囊：展开 / 收起 7 天天气面板。
  ipcMain.on('island:forecast-toggle', (event) => {
    if (!senderIs(event, getIslandWindow())) return;
    toggleForecast();
  });

  // 点击胶囊上的日历芯片：展开 / 收起日历简要面板。
  ipcMain.on('island:calendar-toggle', (event) => {
    if (!senderIs(event, getIslandWindow())) return;
    toggleCalendarBrief();
  });

  // 点击胶囊上的小工具：展开 / 收起它的简略窗口。
  ipcMain.on('island:widget-toggle', (event, id) => {
    if (!senderIs(event, getIslandWindow())) return;
    toggleIslandWidget(String(id || ''));
  });

  // 点击正在说话的胶囊：收起台词，不打开天气面板。
  ipcMain.on('island:speech-dismiss', (event) => {
    if (!senderIs(event, getIslandWindow())) return;
    clearIslandSpeech('dismissed');
  });

  // 点击胶囊时间区域：展开 / 收起一句话输入条。
  ipcMain.on('island:quick-add-toggle', (event) => {
    if (!senderIs(event, getIslandWindow())) return;
    toggleQuickAdd();
  });

  // 输入条读取主题、球色与展开方向。
  ipcMain.handle('quick-add:get', (event) => {
    if (!quickAddForSender(event)) return null;
    return quickAddPayload();
  });

  ipcMain.on('quick-add:close', (event) => {
    if (!quickAddForSender(event)) return;
    closeQuickAdd();
  });

  // 右键胶囊上的小工具 chip：打开对应菜单。
  ipcMain.on('island:widget-menu', (event, payload) => {
    if (!senderIs(event, getIslandWindow())) return;
    openIslandWidgetMenu(payload).catch((error) =>
      console.error('open island widget menu failed', error)
    );
  });

  // 菜单窗口读取当前目标与材质。
  ipcMain.handle('island-menu:get', (event) => {
    if (!senderIs(event, getIslandMenuWindow())) return null;
    return islandMenuPayload();
  });

  // 菜单动作：打开卡片 / 下岛。
  ipcMain.handle('island-menu:action', (event, action) => {
    if (!senderIs(event, getIslandMenuWindow())) return null;
    if (getIslandMenuKind() === 'lyrics') {
      if (action === 'open') {
        closeIslandWidgetMenu();
        openNowPlaying().catch((error) =>
          console.error('open now playing from lyrics menu failed', error)
        );
        return { ok: true };
      }
      if (action === 'remove') {
        closeIslandWidgetMenu();
        return { ok: disableLyricsFromIsland() };
      }
      return { ok: false };
    }
    const id = getIslandMenuWidgetId();
    if (!id) return { ok: false };
    if (action === 'open') {
      closeIslandWidgetMenu();
      openIslandWidget(id).catch((error) => console.error('open island widget failed', error));
      return { ok: true };
    }
    if (action === 'remove') {
      closeIslandWidgetMenu();
      return { ok: removeIslandWidget(id) };
    }
    return { ok: false };
  });

  // Esc / 点击菜单外：收起。
  ipcMain.on('island-menu:close', (event) => {
    if (!senderIs(event, getIslandMenuWindow())) return;
    closeIslandWidgetMenu();
  });

  // 一句话记下：主进程重新解析，任务 / 搜索 / 专注三条路。
  ipcMain.handle('quick-add:submit', (event, text) => {
    if (!quickAddForSender(event)) return null;
    const parsed = quickAdd.parse(String(text || ''));
    if (parsed.kind === 'empty') return { ok: false, error: 'empty' };
    if (parsed.kind === 'search') {
      closeQuickAdd();
      showSearchWindow(parsed.query);
      return { ok: true, kind: 'search' };
    }
    if (parsed.kind === 'focus') {
      const focus = getFocus();
      if (!focus) return { ok: false, error: 'service' };
      if (!focusWidgetEntry()) {
        return { ok: false, error: 'focus-widget', message: '先在小工具仓库添加「专注钟」' };
      }
      const result = focus.start({ minutes: parsed.minutes });
      if (!result.ok) {
        return {
          ok: false,
          error: 'busy',
          message: result.error === 'busy' ? '已经有一轮专注在进行' : '开始专注失败',
        };
      }
      autoFocusIsland();
      broadcastFocusState();
      const companion = getCompanion();
      if (companion) companion.noteFocusStart(parsed.minutes);
      closeQuickAdd();
      return { ok: true, kind: 'focus' };
    }
    if (!parsed.title) return { ok: false, error: 'title', message: '再写点内容' };
    const added = addTaskRecord(parsed);
    if (!added.ok) return { ok: false, error: added.error || 'failed' };
    sayIsland('记下了。', { tone: 'calm', ttl: 2000 });
    closeQuickAdd();
    return { ok: true, kind: 'task', task: added.task };
  });

  // 小工具简略窗口读取当前工具、主题与展开方向。
  ipcMain.handle('island-widget:get', (event) => {
    if (!senderIs(event, getIslandWidgetWindow())) return null;
    return islandWidgetPayload();
  });

  // 只允许口粮卡片切换这一项隐私设置，不向卡片开放通用设置写入。
  ipcMain.on('island-widget:toggle-salary', (event) => {
    if (senderIs(event, getIslandWidgetWindow())) toggleSalaryVisibility();
  });

  // 小工具简略窗口关闭（关闭按钮 / Esc）。
  ipcMain.on('island-widget:close', (event) => {
    if (!senderIs(event, getIslandWidgetWindow())) return;
    closeIslandWidget();
  });
}

module.exports = { registerIslandIpc };
