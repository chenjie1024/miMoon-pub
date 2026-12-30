// 歌词、正在播放卡片与媒体控制 IPC。

function registerLyricsIpc(ipcMain, deps) {
  const {
    senderIs,
    getIslandWindow,
    getPanelWindow,
    getNowPlayingWindow,
    getLyricsService,
    lyricsPayload,
    nowPlayingPayload,
    closeNowPlaying,
    toggleNowPlaying,
    openLyricsMenu,
    getSettings,
    setSettings,
    commitSettings,
    markNowPlayingMoved,
    setNowPlayingManual,
    setNowPlayingDialogOpen,
    saveNowPlayingPosition,
    dialog,
    getMediaSource,
    toggleMediaPlayback,
    controlMediaPlayback,
  } = deps;

  // 歌词快照：灵动岛与正在播放卡片共用；完整状态由 lyrics:state 推送。
  ipcMain.handle('lyrics:get', (event) => {
    if (!senderIs(event, getIslandWindow()) && !senderIs(event, getNowPlayingWindow())) {
      return null;
    }
    return lyricsPayload();
  });

  ipcMain.handle('now-playing:get', (event) => {
    if (!senderIs(event, getNowPlayingWindow())) return null;
    return nowPlayingPayload();
  });

  ipcMain.on('now-playing:close', (event) => {
    if (senderIs(event, getNowPlayingWindow())) closeNowPlaying('ipc');
  });

  // 拖动开始：失焦事件可能早于 move 事件，先给拖动一个短暂免关窗时间。
  ipcMain.on('now-playing:begin-drag', (event) => {
    if (!senderIs(event, getNowPlayingWindow())) return;
    if (getSettings().lyricsCardPinned === true) return;
    markNowPlayingMoved();
  });

  // 卡片图钉：固定后失焦不自动收起；状态持久化，下次打开仍保持。
  ipcMain.handle('now-playing:pin', (event, value) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    const pinned = Boolean(value);
    setSettings({ ...getSettings(), lyricsCardPinned: pinned });
    if (pinned) {
      setNowPlayingManual(true);
      saveNowPlayingPosition();
    }
    commitSettings();
    return { ok: true, pinned: getSettings().lyricsCardPinned === true };
  });

  // 点击胶囊歌词 chip / 接管条：打开或收起正在播放卡片。
  ipcMain.on('lyrics:toggle-card', (event) => {
    if (senderIs(event, getIslandWindow())) toggleNowPlaying();
  });

  ipcMain.handle('lyrics:import-pick', async (event) => {
    const nowPlayingWin = getNowPlayingWindow();
    if (!senderIs(event, nowPlayingWin)) return { ok: false, error: 'denied' };
    if (!getLyricsService()) return { ok: false, error: 'not-ready' };
    setNowPlayingDialogOpen(true);
    let result = null;
    try {
      result = await dialog.showOpenDialog(nowPlayingWin, {
        title: '选择歌词文件',
        properties: ['openFile'],
        filters: [
          { name: '歌词文件', extensions: ['lrc', 'txt'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });
    } finally {
      setNowPlayingDialogOpen(false);
    }
    if (!result || result.canceled || !result.filePaths[0]) {
      return { ok: false, error: 'cancelled' };
    }
    const lyricsService = getLyricsService();
    if (!lyricsService) return { ok: false, error: 'not-ready' };
    return lyricsService.importFile(result.filePaths[0]);
  });

  ipcMain.handle('lyrics:retry', async (event) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    const lyricsService = getLyricsService();
    if (!lyricsService) return { ok: false, error: 'not-ready' };
    return lyricsService.retry();
  });

  // 手动搜索其他版本：只返回摘要，选中后由主进程写入当前歌曲缓存。
  ipcMain.handle('lyrics:search', async (event, query) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    const lyricsService = getLyricsService();
    if (!lyricsService) return { ok: false, error: 'not-ready' };
    return lyricsService.searchCandidates(query && typeof query === 'object' ? query : {});
  });

  ipcMain.handle('lyrics:apply-candidate', (event, token) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    const lyricsService = getLyricsService();
    if (!lyricsService) return { ok: false, error: 'not-ready' };
    return lyricsService.applyCandidate(String(token || ''));
  });

  ipcMain.handle('lyrics:offset', (event, value) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    const lyricsService = getLyricsService();
    if (!lyricsService) return { ok: false, error: 'not-ready' };
    return lyricsService.setOffset(value);
  });

  // 卡片里的“开启并匹配”：首次开启在线匹配即视为同意只发送歌曲元数据。
  ipcMain.handle('lyrics:enable-online', (event) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    const before = getSettings();
    if (before.lyricsOnlineMatch !== true) {
      setSettings({ ...before, lyricsOnlineMatch: true });
      commitSettings();
      const lyricsService = getLyricsService();
      if (lyricsService) lyricsService.refreshSettings(before);
    }
    return { ok: true, enabled: true };
  });

  ipcMain.handle('lyrics:toggle-playback', async (event) => {
    if (!senderIs(event, getNowPlayingWindow())) return { ok: false, error: 'denied' };
    if (getSettings().lyricsCardPlayback !== true) return { ok: false, error: 'disabled' };
    const ok = await toggleMediaPlayback(getMediaSource());
    return { ok, error: ok ? '' : 'unavailable' };
  });

  // 岛后方控制条：上一首 / 暂停播放 / 下一首，只允许岛和卡片调用。
  ipcMain.handle('lyrics:media-control', async (event, action) => {
    if (!senderIs(event, getIslandWindow()) && !senderIs(event, getNowPlayingWindow())) {
      return { ok: false, error: 'denied' };
    }
    const command = action === 'previous' || action === 'next' ? action : 'toggle';
    const ok = await controlMediaPlayback(getMediaSource(), command);
    return { ok, error: ok ? '' : 'unavailable' };
  });

  ipcMain.handle('lyrics:clear-cache', (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, error: 'denied' };
    const lyricsService = getLyricsService();
    if (!lyricsService) return { ok: false, error: 'not-ready' };
    return { ok: true, stats: lyricsService.clearCache() };
  });

  // 右击岛上的歌词：打开歌词菜单（打开播放卡片 / 下岛）。
  ipcMain.on('lyrics:menu', (event, payload) => {
    if (!senderIs(event, getIslandWindow())) return;
    openLyricsMenu(payload).catch((error) => console.error('open lyrics menu failed', error));
  });
}

module.exports = { registerLyricsIpc };
