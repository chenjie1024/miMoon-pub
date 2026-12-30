// 日历窗口、日历简要面板与桌面日历小窗 IPC。

function registerCalendarIpc(ipcMain, deps) {
  const {
    senderIs,
    widgetsForSender,
    getBallWindow,
    getIslandWindow,
    getCalendarBriefWindow,
    getCalendarDesktopWindow,
    calendarForSender,
    calendarDesktopForSender,
    openCalendar,
    calendarSnapshot,
    calendarBriefPayload,
    closeCalendarBrief,
    getCalendarStore,
    broadcastCalendarDesktopData,
    refreshCalendarBrief,
    updateIslandSchedule,
    onCalendarReady,
    toggleCalendarDesktop,
    calendarDesktopSettings,
    calendarDesktopVisible,
    saveCalendarDesktop,
    applyCalendarDesktopClickThrough,
    hideCalendarDesktop,
  } = deps;

  // 小工具仓库、托盘菜单、桌面小窗或日历简要面板打开日历窗口；可指定日期。
  ipcMain.on('calendar:open', (event, payload) => {
    const allowed =
      senderIs(event, getBallWindow()) ||
      senderIs(event, getIslandWindow()) ||
      widgetsForSender(event.sender) ||
      calendarDesktopForSender(event.sender) ||
      senderIs(event, getCalendarBriefWindow());
    if (!allowed) return;
    const day = String((payload && payload.day) || '');
    openCalendar(/^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '');
  });

  // 日历窗口与桌面小窗读取数据。
  ipcMain.handle('calendar:get', (event) => {
    if (!calendarForSender(event.sender) && !calendarDesktopForSender(event.sender)) return null;
    return calendarSnapshot();
  });

  // 日历简要面板读取「今天 + 未来日程」与标签。
  ipcMain.handle('calendar-brief:get', (event) => {
    if (!senderIs(event, getCalendarBriefWindow())) return null;
    return calendarBriefPayload();
  });

  // 日历简要面板关闭按钮 / Esc。
  ipcMain.on('calendar-brief:close', (event) => {
    if (!senderIs(event, getCalendarBriefWindow())) return;
    closeCalendarBrief();
  });

  // 日历简要面板快速新建日程：只接受摘要面板，并强制为普通日程的最小字段集，
  // 不允许借机写入日记或改动已有条目。
  ipcMain.handle('calendar-brief:entry-save', (event, input) => {
    if (!senderIs(event, getCalendarBriefWindow())) return null;
    const calendarStore = getCalendarStore();
    if (!calendarStore) return { ok: false, error: 'store' };
    const source = input && typeof input === 'object' ? input : {};
    const title = String(source.title || '').trim();
    const day = String(source.day || '').trim();
    const start = String(source.start || '').trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) {
      return { ok: false, error: 'invalid' };
    }
    // 快捷新建默认提前 5 分钟；显式 null 表示不提醒，其余数值交给 store 夹取。
    let remindBeforeMinutes = 5;
    if (source.remindBeforeMinutes === null) {
      remindBeforeMinutes = null;
    } else if (source.remindBeforeMinutes !== undefined && source.remindBeforeMinutes !== '') {
      const minutes = Number(source.remindBeforeMinutes);
      if (!Number.isFinite(minutes)) return { ok: false, error: 'invalid' };
      remindBeforeMinutes = minutes;
    }
    const result =
      calendarStore.saveEntry({
        kind: 'event',
        day,
        title,
        start,
        end: '',
        tags: [],
        remindBeforeMinutes,
      }) || {};
    if (!result.ok) return { ok: false, error: result.error || 'invalid' };
    broadcastCalendarDesktopData();
    refreshCalendarBrief();
    updateIslandSchedule();
    return { ok: true, entry: result.entry };
  });

  // 保存日记或日程；一天只允许一篇日记，冲突由 store 返回 diary-exists。
  ipcMain.handle('calendar:entry-save', (event, entry) => {
    if (!calendarForSender(event.sender)) return null;
    const calendarStore = getCalendarStore();
    if (!calendarStore) return { ...calendarSnapshot(), error: 'store' };
    const result = calendarStore.saveEntry(entry);
    if (!result.ok) return { ...calendarSnapshot(), error: result.error };
    broadcastCalendarDesktopData();
    refreshCalendarBrief();
    updateIslandSchedule();
    return { ...calendarSnapshot(), entry: result.entry };
  });

  // 删除日记或日程。
  ipcMain.handle('calendar:entry-delete', (event, id) => {
    if (!calendarForSender(event.sender)) return null;
    const calendarStore = getCalendarStore();
    if (!calendarStore) return { ...calendarSnapshot(), error: 'store' };
    const result = calendarStore.deleteEntry(id);
    if (!result.ok) return { ...calendarSnapshot(), error: result.error };
    broadcastCalendarDesktopData();
    refreshCalendarBrief();
    updateIslandSchedule();
    return calendarSnapshot();
  });

  // 保存标签列表；删掉的标签会同步从条目上摘除。
  ipcMain.handle('calendar:tags-save', (event, tags) => {
    if (!calendarForSender(event.sender)) return null;
    const calendarStore = getCalendarStore();
    if (!calendarStore) return { ...calendarSnapshot(), error: 'store' };
    const result = calendarStore.saveTags(tags);
    if (!result.ok) return { ...calendarSnapshot(), error: result.error };
    broadcastCalendarDesktopData();
    refreshCalendarBrief();
    return calendarSnapshot();
  });

  // 保存日历偏好（周起始日等）。
  ipcMain.handle('calendar:settings-save', (event, patch) => {
    if (!calendarForSender(event.sender)) return null;
    const calendarStore = getCalendarStore();
    if (!calendarStore) return { ...calendarSnapshot(), error: 'store' };
    const result = calendarStore.saveSettings(patch);
    if (!result.ok) return { ...calendarSnapshot(), error: result.error };
    broadcastCalendarDesktopData();
    return calendarSnapshot();
  });

  ipcMain.handle('calendar:window-state', (event) => {
    const win = calendarForSender(event.sender);
    return { maximized: Boolean(win && win.isMaximized()) };
  });

  ipcMain.on('calendar:minimize', (event) => {
    const win = calendarForSender(event.sender);
    if (win) win.minimize();
  });

  ipcMain.on('calendar:toggle-maximize', (event) => {
    const win = calendarForSender(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.on('calendar:close', (event) => {
    const win = calendarForSender(event.sender);
    if (win) win.close();
  });

  // 渲染层挂载完成后再投递待定位日期，避免 did-finish-load 早于 Vue 订阅。
  ipcMain.on('calendar:ready', (event) => {
    if (!calendarForSender(event.sender)) return;
    onCalendarReady();
  });

  // 小工具仓库日历卡片的「桌面」按钮：显示 / 隐藏桌面日历小窗。
  ipcMain.on('calendar-desktop:toggle', (event) => {
    if (widgetsForSender(event.sender) || senderIs(event, getBallWindow())) {
      toggleCalendarDesktop();
    }
  });

  // 桌面小窗读取自己的开关状态。
  ipcMain.handle('calendar-desktop:get', (event) => {
    if (!calendarDesktopForSender(event.sender)) return null;
    return { settings: calendarDesktopSettings(), visible: calendarDesktopVisible() };
  });

  // 桌面小窗的置顶 / 穿透开关；改完立即应用到窗口。
  ipcMain.handle('calendar-desktop:patch', (event, patch) => {
    if (!calendarDesktopForSender(event.sender)) return null;
    const source = patch && typeof patch === 'object' ? patch : {};
    const next = {};
    if ('alwaysOnTop' in source) next.alwaysOnTop = Boolean(source.alwaysOnTop);
    if ('clickThrough' in source) next.clickThrough = Boolean(source.clickThrough);
    const saved = saveCalendarDesktop(next);
    const win = getCalendarDesktopWindow();
    if (win && !win.isDestroyed()) {
      if ('alwaysOnTop' in next) {
        win.setAlwaysOnTop(Boolean(next.alwaysOnTop), 'floating');
      }
      if ('clickThrough' in next) {
        applyCalendarDesktopClickThrough(Boolean(next.clickThrough));
      }
    }
    return saved || calendarDesktopSettings();
  });

  // 桌面小窗关闭按钮：只隐藏，保留位置与开关，下次秒开。
  ipcMain.on('calendar-desktop:close', (event) => {
    if (calendarDesktopForSender(event.sender)) hideCalendarDesktop();
  });
}

module.exports = { registerCalendarIpc };
