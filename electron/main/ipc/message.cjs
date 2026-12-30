// 消息通知、运行中程序选择器与自动避让程序选择 IPC。

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function registerMessageIpc(ipcMain, deps) {
  const {
    senderIs,
    getPanelWindow,
    getMessageWindow,
    getBallWindow,
    getPickerWindow,
    getMessageService,
    getMessageAppsCache,
    messageStateSnapshot,
    updateMessageWindow,
    sendMessageState,
    scanMessageApps,
    getSettings,
    updateSettings,
    messageApps,
    openExePicker,
    closeExePicker,
    sendPickerState,
    reloadPicker,
    openMessageApp,
    dismissMessageApp,
    dialog,
    clampNumber,
    setMessageNoticeOrbs,
  } = deps;

  // 设置面板读取消息监听状态与当前活动球。
  ipcMain.handle('message:get-state', (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    return {
      ...messageStateSnapshot(),
      apps: getMessageAppsCache().map((app) => ({ ...app })),
    };
  });

  // 重新扫描已安装/运行中的消息应用与图标。
  ipcMain.handle('message:scan', async (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    await scanMessageApps(true);
    updateMessageWindow();
    sendMessageState();
    return {
      apps: getMessageAppsCache().map((app) => ({ ...app })),
      state: messageStateSnapshot(),
    };
  });

  // 设置页「测试」：模拟一条消息，关闭设置后会在小球旁出现。
  ipcMain.handle('message:test', (event, appId) => {
    if (!senderIs(event, getPanelWindow())) return null;
    const messageService = getMessageService();
    const ok = messageService ? messageService.test(String(appId || '')) : false;
    updateMessageWindow();
    sendMessageState();
    return { ok, state: messageStateSnapshot() };
  });

  // 设置页为预置应用指定路径，或新增一个自定义程序。
  ipcMain.handle('message:pick-app', async (event, appId) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false };
    const targetId = String(appId || '');
    const settings = getSettings();
    const apps = settings.messageApps || [];
    const target = apps.find((app) => app.id === targetId) || null;
    if (targetId && !target) return { ok: false, reason: 'missing' };
    if (!target && apps.filter((app) => app.custom).length >= 5) {
      return { ok: false, reason: 'full' };
    }
    const cached = target ? getMessageAppsCache().find((app) => app.id === target.id) : null;
    const picked = await openExePicker({
      title: target ? `选择 ${target.name} 的程序` : '选择消息程序',
      selectedPath: target ? target.path || (cached && cached.path) || '' : '',
    });
    if (!picked) return { ok: false, reason: 'cancelled' };
    const exe = picked.path;
    if (!exe || !fs.existsSync(exe)) {
      return { ok: false, reason: 'invalid' };
    }
    const existing = apps.find((app) => app.custom && messageApps.samePath(app.path, exe));
    const customId =
      'custom-' +
      crypto.createHash('sha1').update(messageApps.normalizePath(exe)).digest('hex').slice(0, 10);
    const id = target ? target.id : existing ? existing.id : customId;
    let list = apps.map((app) => (app.id === id ? { ...app, path: exe } : app));
    if (!list.some((app) => app.id === id)) {
      list = [
        ...list,
        {
          id,
          name: path.basename(exe, path.extname(exe)).slice(0, 16) || '自定义应用',
          path: exe,
          enabled: true,
          custom: true,
        },
      ];
    }
    const saved = updateSettings({ ...settings, messageApps: list });
    await scanMessageApps(true);
    const messageService = getMessageService();
    if (messageService) messageService.update();
    updateMessageWindow();
    sendMessageState();
    return {
      ok: true,
      settings: saved,
      apps: getMessageAppsCache().map((app) => ({ ...app })),
      state: messageStateSnapshot(),
    };
  });

  // 删除自定义应用；预置应用只能关闭开关。
  ipcMain.handle('message:remove-app', async (event, appId) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false };
    const id = String(appId || '');
    const settings = getSettings();
    const target = (settings.messageApps || []).find((app) => app.id === id);
    if (!target || !target.custom) return { ok: false, reason: 'preset' };
    updateSettings({
      ...settings,
      messageApps: (settings.messageApps || []).filter((app) => app.id !== id),
    });
    await scanMessageApps(true);
    const messageService = getMessageService();
    if (messageService) messageService.update();
    updateMessageWindow();
    sendMessageState();
    return {
      ok: true,
      apps: getMessageAppsCache().map((app) => ({ ...app })),
      state: messageStateSnapshot(),
    };
  });

  // 运行中程序选择窗口：渲染完成、选择、取消与浏览其他 exe。
  ipcMain.on('exe-picker:ready', (event) => {
    if (!senderIs(event, getPickerWindow())) return;
    sendPickerState();
  });

  // 选择窗口内的刷新：按当前模式重新读取运行中程序或窗口缩略图。
  ipcMain.on('exe-picker:reload', (event) => {
    if (!senderIs(event, getPickerWindow())) return;
    reloadPicker();
  });

  ipcMain.on('exe-picker:select', (event, payload) => {
    if (!senderIs(event, getPickerWindow())) return;
    const exe = String((payload && payload.path) || '').trim();
    if (!exe || !path.isAbsolute(exe) || !/\.exe$/i.test(exe) || !fs.existsSync(exe)) return;
    const stem = path.basename(exe, path.extname(exe));
    const name = String((payload && payload.name) || stem)
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 40);
    const processName = String((payload && payload.process) || stem)
      .toLowerCase()
      .replace(/\.exe$/i, '')
      .replace(/[^a-z0-9._ -]/g, '')
      .slice(0, 40);
    closeExePicker({ path: exe, name: name || stem, process: processName });
  });

  ipcMain.on('exe-picker:cancel', (event) => {
    if (!senderIs(event, getPickerWindow())) return;
    closeExePicker(null);
  });

  ipcMain.handle('exe-picker:browse', async (event) => {
    const pickerWin = getPickerWindow();
    if (!senderIs(event, pickerWin)) return null;
    const result = await dialog.showOpenDialog(pickerWin, {
      title: '浏览其他程序',
      properties: ['openFile'],
      filters: [{ name: '程序', extensions: ['exe'] }],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const exe = result.filePaths[0];
    if (!/\.exe$/i.test(exe) || !fs.existsSync(exe)) return null;
    const stem = path.basename(exe, path.extname(exe));
    return {
      path: exe,
      name: stem,
      process: stem
        .toLowerCase()
        .replace(/[^a-z0-9._ -]/g, '')
        .slice(0, 40),
    };
  });

  // 自动避让：从当前桌面的窗口缩略图里选一个窗口，取它所属的进程名。
  ipcMain.handle('avoid:pick-process', async (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false };
    const picked = await openExePicker({ title: '选择要避让的窗口', mode: 'windows' });
    if (!picked) return { ok: false, reason: 'cancelled' };
    return { ok: true, name: picked.process, path: picked.path };
  });

  // 消息窗口挂载完成，重新下发当前状态。
  ipcMain.on('message:ready', (event) => {
    if (!senderIs(event, getMessageWindow())) return;
    updateMessageWindow();
  });

  // 点击消息球：打开/唤起对应程序并清除该球。
  ipcMain.on('message:open', (event, appId) => {
    if (!senderIs(event, getMessageWindow())) return;
    openMessageApp(String(appId || '')).catch((error) =>
      console.error('open message app failed', error)
    );
  });

  // 右上角 ×：只清除该应用的消息。
  ipcMain.on('message:dismiss', (event, appId) => {
    if (!senderIs(event, getMessageWindow())) return;
    dismissMessageApp(String(appId || ''));
  });

  // 小球渲染层上报通知球位置，消息球据此排到最左/最上一条通知的左边/上边。
  ipcMain.on('message:notice-orbs', (event, payload) => {
    if (!senderIs(event, getBallWindow())) return;
    const orb = (value) => {
      if (!value) return null;
      const x = Number(value.x);
      const y = Number(value.y);
      const r = Number(value.r);
      if (![x, y, r].every(Number.isFinite)) return null;
      return {
        x: Math.round(x),
        y: Math.round(y),
        r: clampNumber(r, 0, 160),
      };
    };
    setMessageNoticeOrbs({
      primary: orb(payload && payload.primary),
      secondary: orb(payload && payload.secondary),
    });
    updateMessageWindow();
  });
}

module.exports = { registerMessageIpc };
