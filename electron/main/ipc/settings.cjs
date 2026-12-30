// 设置读取/更新、翻译凭据与设置面板窗口生命周期 IPC。

function registerSettingsIpc(ipcMain, deps) {
  const {
    senderIs,
    getBallWindow,
    getPanelWindow,
    getNowPlayingWindow,
    getSettings,
    updateSettings,
    handlePureModeChange,
    saveSettings,
    sideForPanel,
    getTranslateBridge,
    placeBall,
    isAvoidActive,
    clearAvoidPaused,
    exitAvoid,
    getBarWindow,
    broadcast,
    emitBallAlignment,
    syncIsland,
    syncWindowsHelper,
    getLyricsService,
    broadcastLyrics,
    syncMediaWatcher,
    syncNeteaseProgress,
    closeNowPlaying,
    isNowPlayingOpen,
    lyricsWindow,
    nowPlayingPayload,
    syncExplorerMenu,
    getShortcuts,
    getFileSearch,
    isFileSearchStarted,
    getWeather,
    getReminders,
    getActiveNotice,
    getActiveNoticeSecondary,
    cancelActiveNotice,
    getMessageService,
    updateMessageWindow,
    scanMessageApps,
    sendMessageState,
    broadcastNoticeState,
    openSettings,
    setBallExploded,
    getCompanion,
    getPickerWindow,
    closeExePicker,
    getAvoidPausedFor,
    getLastForeground,
    onForeground,
    captureEntryForSender,
  } = deps;

  ipcMain.handle('settings:get', (event) => {
    if (
      !senderIs(event, getBallWindow()) &&
      !senderIs(event, getPanelWindow()) &&
      !senderIs(event, getNowPlayingWindow())
    ) {
      return null;
    }
    const settings = getSettings();
    const ballWin = getBallWindow();
    return {
      settings,
      side: ballWin && !ballWin.isDestroyed() ? sideForPanel() : 'right',
      // 只把“有没有凭据”告诉设置页，密文和明文都不出主进程。
      hasTranslateCredentials: Boolean(
        settings.translateAppId && settings.translateKeyEnc && settings.translateSecretEnc
      ),
    };
  });

  // 设置页保存翻译凭据：只允许设置面板调用，且只落密文。
  ipcMain.handle('translate:settings-credentials', (event, payload) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, message: '无权限' };
    const translateBridge = getTranslateBridge();
    if (!translateBridge) return { ok: false, message: '翻译服务还没就绪' };
    return translateBridge.saveCredentials(payload);
  });

  ipcMain.handle('settings:update', (event, patch) => {
    const fromPanel = senderIs(event, getPanelWindow());
    // 录屏窗口也能直接切换鼠标/键盘叠加与画质档位，但只能改这六项，不能借道改其它设置。
    const fromCapture =
      !fromPanel &&
      typeof captureEntryForSender === 'function' &&
      Boolean(captureEntryForSender(event.sender));
    if (!fromPanel && !fromCapture) return getSettings();
    const nextPatch = fromCapture
      ? [
          'recordingShowMouse',
          'recordingMouseEffect',
          'recordingShowKeys',
          'recordingResolution',
          'recordingFps',
          'recordingQuality',
        ].reduce((out, key) => {
          if (patch && Object.prototype.hasOwnProperty.call(patch, key)) out[key] = patch[key];
          return out;
        }, {})
      : patch || {};
    const before = getSettings();
    const settings = updateSettings(nextPatch);
    const translateBridge = getTranslateBridge();
    if (translateBridge) translateBridge.onSettingsChanged(settings);
    // 纯模式开关的窗口进出要先把旧状态收好，再继续执行其它设置联动。
    if (typeof handlePureModeChange === 'function') {
      handlePureModeChange(before, settings, { fromPanel });
    }

    if (
      settings.position !== before.position ||
      settings.size !== before.size ||
      settings.ballMargin !== before.ballMargin ||
      settings.handsEnabled !== before.handsEnabled ||
      settings.ballShape !== before.ballShape ||
      settings.pillWidth !== before.pillWidth ||
      settings.pillHeight !== before.pillHeight
    ) {
      placeBall();
    }

    const scopeChanged =
      settings.avoidAll !== before.avoidAll ||
      JSON.stringify(settings.avoidApps) !== JSON.stringify(before.avoidApps) ||
      JSON.stringify(settings.avoidCustom) !== JSON.stringify(before.avoidCustom);
    if (scopeChanged) {
      clearAvoidPaused();
      if (isAvoidActive()) exitAvoid();
    }
    if (!settings.avoidEnabled && isAvoidActive()) {
      exitAvoid();
    }
    const barWin = getBarWindow();
    if (isAvoidActive() && settings.barColor !== before.barColor && barWin) {
      barWin.webContents.send('bar:enter', { color: settings.barColor });
    }

    saveSettings();
    broadcast();
    // 菜单入口数量变了，球窗需要重新拿菜单占位，避免继续沿用旧的六项网格尺寸。
    if (
      typeof emitBallAlignment === 'function' &&
      JSON.stringify(settings.ballMenuItems) !== JSON.stringify(before.ballMenuItems)
    ) {
      emitBallAlignment();
    }
    syncIsland();
    syncWindowsHelper();
    // 只有影响歌词抓取的开关才刷新服务；切呈现模式/宽度/字形不能顺手把正在加载的歌词中止。
    const lyricsService = getLyricsService();
    if (
      lyricsService &&
      (settings.lyricsEnabled !== before.lyricsEnabled ||
        settings.lyricsOnlineMatch !== before.lyricsOnlineMatch)
    ) {
      lyricsService.refreshSettings(before);
    }
    // 切 chip/takeover 只影响呈现，不该丢歌词；重发一份主进程的完整快照，
    // 把窗口隐藏期间可能错过/被进度小包覆盖的歌词行补回来。
    if (settings.lyricsMode !== before.lyricsMode && lyricsService) {
      broadcastLyrics(lyricsService.getSnapshot());
    }
    if (
      settings.ballMusicDance !== before.ballMusicDance ||
      settings.ballExpressionEnabled !== before.ballExpressionEnabled ||
      settings.lyricsEnabled !== before.lyricsEnabled
    ) {
      syncMediaWatcher();
    }
    if (settings.lyricsEnabled !== before.lyricsEnabled) syncNeteaseProgress();
    if (!settings.lyricsEnabled) closeNowPlaying('lyrics-off');
    else if (isNowPlayingOpen() && lyricsWindow(getNowPlayingWindow())) {
      // 开关/模式变化后让卡片立刻拿到最新设置。
      getNowPlayingWindow().webContents.send('now-playing:state', nowPlayingPayload());
    }
    // 资源管理器右键菜单开关变化后立即写入/删除 HKCU 注册表项。
    if (settings.explorerConvert !== before.explorerConvert) {
      syncExplorerMenu(settings.explorerConvert);
    }
    // 快捷键绑定变化时立即重新注册，设置页会收到 shot:status 反馈是否生效。
    const shortcuts = getShortcuts();
    if (
      shortcuts &&
      (settings.shotHotkey !== before.shotHotkey ||
        settings.pinHotkey !== before.pinHotkey ||
        settings.shotMouseButton !== before.shotMouseButton ||
        settings.pinMouseButton !== before.pinMouseButton ||
        settings.recordingHotkey !== before.recordingHotkey ||
        settings.recordingPauseHotkey !== before.recordingPauseHotkey ||
        settings.recordingStopHotkey !== before.recordingStopHotkey ||
        settings.fileSearchHotkey !== before.fileSearchHotkey)
    ) {
      shortcuts.apply();
    }
    // 搜索范围变化后异步重建索引，设置页和搜索窗会收到进度状态。
    // 索引还没启动过时不用重建：下次按需启动会直接读最新范围。
    const fileSearch = getFileSearch();
    if (
      fileSearch &&
      isFileSearchStarted() &&
      JSON.stringify(settings.fileSearchRoots) !== JSON.stringify(before.fileSearchRoots)
    ) {
      void fileSearch.setRoots(settings.fileSearchRoots);
    }
    const weather = getWeather();
    if (weather) weather.update();

    const reminders = getReminders();
    if (reminders) reminders.update(settings);
    const activeNotice = getActiveNotice();
    const activeNoticeSecondary = getActiveNoticeSecondary();
    if (activeNotice || activeNoticeSecondary) {
      const types = [activeNotice, activeNoticeSecondary]
        .filter(Boolean)
        .map((entry) => entry.type);
      if (
        (types.includes('water') && !settings.noticeWaterEnabled) ||
        (types.includes('sedentary') && !settings.noticeSedentaryEnabled)
      ) {
        cancelActiveNotice('cancelled');
      }
    }

    const messageSettingsChanged =
      settings.messageEnabled !== before.messageEnabled ||
      settings.messageMaxBalls !== before.messageMaxBalls ||
      JSON.stringify(settings.messageApps) !== JSON.stringify(before.messageApps);
    const messageStyleChanged =
      settings.ballColor !== before.ballColor ||
      settings.size !== before.size ||
      settings.theme !== before.theme ||
      settings.position !== before.position;
    if (messageSettingsChanged) {
      const messageService = getMessageService();
      if (messageService) messageService.update();
      updateMessageWindow();
      scanMessageApps(true)
        .then(() => updateMessageWindow())
        .catch(() => {});
      sendMessageState();
    } else if (messageStyleChanged) {
      updateMessageWindow();
    }

    broadcastNoticeState();
    return getSettings();
  });

  ipcMain.on('settings:open', (event) => {
    if (!senderIs(event, getBallWindow())) return;
    openSettings().catch(console.error);
  });

  ipcMain.on('settings:close', (event) => {
    if (!senderIs(event, getPanelWindow())) return;
    setBallExploded(false);
    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('settings:leave');
  });

  ipcMain.on('settings:closed', (event) => {
    if (!senderIs(event, getPanelWindow())) return;
    const companion = getCompanion();
    if (companion) companion.notePanel(false);
    const shortcuts = getShortcuts();
    if (shortcuts) shortcuts.setRecording(null);
    setBallExploded(false);
    const pickerWin = getPickerWindow();
    if (pickerWin && !pickerWin.isDestroyed()) closeExePicker(null);
    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed()) panelWin.hide();
    syncIsland();
    const reminders = getReminders();
    if (reminders) reminders.wake();
    if (
      !getActiveNotice() &&
      !getActiveNoticeSecondary() &&
      getAvoidPausedFor() &&
      getLastForeground()
    ) {
      clearAvoidPaused();
      onForeground(getLastForeground());
    }
    updateMessageWindow();
    broadcastNoticeState();
  });
}

module.exports = { registerSettingsIpc };
