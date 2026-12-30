// 悬浮球、拖拽、避让条与右键菜单 IPC。

function registerBallIpc(ipcMain, deps) {
  const {
    senderIs,
    getBallWindow,
    getPanelWindow,
    getBarWindow,
    getSettings,
    setInteractive,
    getMediaState,
    getMediaStatus,
    getDraggingBall,
    getDragStart,
    setDragStart,
    setDraggingBall,
    setIslandDragHidden,
    setSideMenuOpen,
    stopBallThrow,
    startBallThrow,
    snapAfterDrag,
    cancelActiveNotice,
    hideMessageWindow,
    syncIsland,
    emitBallAlignment,
    updateMessageWindow,
    wakeReminders,
    clearAvoidPaused,
    pauseAvoidForCurrent,
    exitAvoid,
    openTrayMenu,
  } = deps;

  ipcMain.on('ball:interactive', (event, value) => {
    if (senderIs(event, getBallWindow())) setInteractive(value);
  });

  // 小球挂载时取一次当前听歌状态；之后由 media-watcher 推 ball:music。
  ipcMain.handle('ball:music-state', (event) => {
    if (!senderIs(event, getBallWindow())) return { playing: false, source: '' };
    return {
      playing: Boolean(getMediaState().playing),
      watcher: getMediaStatus().state,
    };
  });

  // 小球从避让条恢复后，鼠标离开即解除暂停，窗口重新回到前台时再次收缩。
  ipcMain.on('ball:pointer-leave', (event) => {
    if (!senderIs(event, getBallWindow())) return;
    const panelWin = getPanelWindow();
    if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) return;
    clearAvoidPaused();
  });

  ipcMain.on('ball:align-request', (event) => {
    if (senderIs(event, getBallWindow())) emitBallAlignment();
  });

  ipcMain.on('ball:side-menu', (event, open) => {
    if (senderIs(event, getBallWindow())) setSideMenuOpen(open === true);
  });

  ipcMain.handle('ball:drag-start', (event) => {
    const ballWin = getBallWindow();
    if (!senderIs(event, ballWin)) return null;
    if (!ballWin) return null;
    // 正在滑行时抓住球：先停下，再按普通拖动走。
    stopBallThrow();
    cancelActiveNotice('cancelled');
    const start = ballWin.getBounds();
    setDragStart(start);
    hideMessageWindow();
    emitBallAlignment();
    return start;
  });

  ipcMain.on('ball:drag-move', (event, payload) => {
    const ballWin = getBallWindow();
    if (!senderIs(event, ballWin)) return;
    const dragStart = getDragStart();
    if (!ballWin || !dragStart) return;
    const dx = Number(payload && payload.dx);
    const dy = Number(payload && payload.dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    // 按下也可能只是打开菜单。等渲染层确认发生拖动，再隐藏灵动岛。
    if (!getDraggingBall()) {
      setDraggingBall(true);
      setIslandDragHidden(true);
      syncIsland();
    }
    ballWin.setPosition(Math.round(dragStart.x + dx), Math.round(dragStart.y + dy));
    emitBallAlignment();
  });

  ipcMain.handle('ball:drag-end', (event, motion) => {
    if (!senderIs(event, getBallWindow())) return null;
    setDragStart(null);
    setDraggingBall(false);
    // 甩得够快就交给投掷惯性：它会自己走完滑行 → 反弹 → 吸附。
    if (startBallThrow(motion)) return getSettings();
    snapAfterDrag();
    setIslandDragHidden(false);
    syncIsland();
    updateMessageWindow();
    wakeReminders();
    return getSettings();
  });

  ipcMain.on('ball:drag-cancel', (event) => {
    if (!senderIs(event, getBallWindow())) return;
    setDragStart(null);
    setDraggingBall(false);
    setIslandDragHidden(false);
    syncIsland();
    updateMessageWindow();
  });

  // 右键球：直接复用托盘那套自绘菜单窗口，不新开一套 UI。
  ipcMain.on('ball:context-menu', (event) => {
    if (!senderIs(event, getBallWindow())) return;
    openTrayMenu('ball').catch(console.error);
  });

  ipcMain.on('bar:activate', (event) => {
    if (!senderIs(event, getBarWindow())) return;
    pauseAvoidForCurrent();
    exitAvoid();
  });
}

module.exports = { registerBallIpc };
