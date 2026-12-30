// 灵动岛通知窗口 IPC：挂载就绪、热区上报、关闭回写与状态读取。

function registerNoticeIpc(ipcMain, deps) {
  const {
    senderIs,
    getNoticeWindow,
    getBallWindow,
    getPanelWindow,
    onNoticeReady,
    getActiveNotice,
    setNoticeHitRect,
    clampNumber,
    finishActiveNotice,
    getReminders,
  } = deps;

  // 通知窗口完成挂载，主进程可以安全地发送 notice:show。
  ipcMain.on('notice:ready', (event) => {
    if (!senderIs(event, getNoticeWindow())) return;
    onNoticeReady();
  });

  // 通知窗口上报通知球的屏幕热区，供主进程做点击穿透切换。
  ipcMain.on('notice:hit-rect', (event, rect) => {
    if (!senderIs(event, getNoticeWindow())) return;
    const activeNotice = getActiveNotice();
    if (!activeNotice || activeNotice.target !== 'bar') return;
    const x = Number(rect && rect.x);
    const y = Number(rect && rect.y);
    const width = Number(rect && rect.width);
    const height = Number(rect && rect.height);
    if (![x, y, width, height].every(Number.isFinite)) return;
    setNoticeHitRect({
      x,
      y,
      width: clampNumber(width, 8, 200),
      height: clampNumber(height, 8, 200),
    });
  });

  // 通知球完成收回（或点击完成），回写提醒结果并继续下一个周期。
  ipcMain.on('notice:closed', (event, payload) => {
    if (!senderIs(event, getBallWindow()) && !senderIs(event, getNoticeWindow())) return;
    const id = String((payload && payload.id) || '');
    const reason = (payload && payload.reason) || 'timeout';
    const safeReason = ['done', 'timeout', 'cancelled'].includes(reason) ? reason : 'timeout';
    finishActiveNotice(id, safeReason);
  });

  // 设置面板读取今日饮水进度与下一次提醒时间。
  ipcMain.handle('notice:get-state', (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    const reminders = getReminders();
    return reminders ? reminders.snapshot() : null;
  });
}

module.exports = { registerNoticeIpc };
