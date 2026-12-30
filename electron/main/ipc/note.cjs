// 独立任务便签 IPC：固定列表、窗口行为、快捷新建与工作台同步。

const crypto = require('crypto');

function registerNoteIpc(ipcMain, deps) {
  const {
    senderIs,
    noteForSender,
    workbenchForSender,
    getWorkbenchWindow,
    getNoteWindow,
    getWorkbenchStore,
    getNoteState,
    setNoteState,
    pruneNotePins,
    noteSnapshot,
    broadcastNote,
    persistNote,
    applyNoteWindow,
    showNoteWindow,
    focusNoteTask,
    toNoteTask,
    applyTaskStatus,
    applySubtaskStatus,
    createQuickTask,
    taskPatch,
    maxPinned,
    openNoteWindow,
    closeNoteWindow,
    openWorkbench,
    deliverPendingWorkbenchTask,
    setPendingTaskId,
  } = deps;

  // 读取便签快照：便签窗口与工作台共用同一份数据。
  ipcMain.handle('note:get', (event) => {
    if (!noteForSender(event.sender) && !workbenchForSender(event.sender)) return null;
    pruneNotePins();
    return noteSnapshot();
  });

  // 工作台右键「固定便签」：加入列表并打开便签窗口。
  ipcMain.handle('note:pin', (event, taskId) => {
    if (!workbenchForSender(event.sender)) return null;
    const id = String(taskId || '');
    const state = getWorkbenchStore().get();
    const task = (Array.isArray(state.tasks) ? state.tasks : []).find((entry) => entry.id === id);
    if (!task || !toNoteTask(task)) return { ...broadcastNote(), error: 'missing' };
    const noteState = getNoteState();
    if (!noteState.pinnedTaskIds.includes(id)) {
      if (noteState.pinnedTaskIds.length >= maxPinned) {
        return { ...broadcastNote(), error: 'limit' };
      }
      setNoteState({ ...noteState, pinnedTaskIds: [...noteState.pinnedTaskIds, id] });
      persistNote();
    }
    showNoteWindow(true);
    const snapshot = broadcastNote();
    focusNoteTask(id);
    return snapshot;
  });

  // 从便签列表或工作台取消固定。
  ipcMain.handle('note:unpin', (event, taskId) => {
    if (!workbenchForSender(event.sender) && !noteForSender(event.sender)) return null;
    const id = String(taskId || '');
    const noteState = getNoteState();
    if (noteState.pinnedTaskIds.includes(id)) {
      setNoteState({
        ...noteState,
        pinnedTaskIds: noteState.pinnedTaskIds.filter((entry) => entry !== id),
      });
      persistNote();
    }
    return broadcastNote();
  });

  // 工作台设置页修改便签尺寸、透明度、皮肤与窗口行为。
  ipcMain.handle('note:settings', (event, patch) => {
    if (!workbenchForSender(event.sender)) return null;
    const source = patch && typeof patch === 'object' ? patch : {};
    const noteState = getNoteState();
    setNoteState({
      ...noteState,
      settings: { ...noteState.settings, ...source },
    });
    persistNote();
    applyNoteWindow();
    return broadcastNote();
  });

  // 便签右上角按钮切换置顶、穿透与收起。
  ipcMain.handle('note:window', (event, patch) => {
    if (!noteForSender(event.sender)) return null;
    const source = patch && typeof patch === 'object' ? patch : {};
    const noteState = getNoteState();
    const next = { ...noteState.settings };
    if ('collapsed' in source) next.collapsed = Boolean(source.collapsed);
    if ('alwaysOnTop' in source) next.alwaysOnTop = Boolean(source.alwaysOnTop);
    if ('clickThrough' in source) next.clickThrough = Boolean(source.clickThrough);
    setNoteState({ ...noteState, settings: next });
    persistNote();
    applyNoteWindow();
    return broadcastNote();
  });

  // 便签内切换任务状态，主进程写回工作台并通知界面合并。
  ipcMain.handle('note:task-status', (event, payload) => {
    if (!noteForSender(event.sender)) return null;
    const taskId = String(payload && payload.taskId);
    const columnId = String(payload && payload.columnId);
    const store = getWorkbenchStore();
    const state = store.get();
    const task = applyTaskStatus(state.tasks, state.columns, taskId, columnId, Date.now());
    if (task) {
      store.set(state);
      store.save();
      const workbenchWin = getWorkbenchWindow();
      if (workbenchWin && !workbenchWin.isDestroyed()) {
        workbenchWin.webContents.send('workbench:task-patch', taskPatch(task));
      }
    }
    return broadcastNote();
  });

  // 便签内切换子任务状态。
  ipcMain.handle('note:subtask-status', (event, payload) => {
    if (!noteForSender(event.sender)) return null;
    const taskId = String(payload && payload.taskId);
    const subtaskId = String(payload && payload.subtaskId);
    const status = String(payload && payload.status);
    const store = getWorkbenchStore();
    const state = store.get();
    const subtask = applySubtaskStatus(state.tasks, taskId, subtaskId, status, Date.now());
    if (subtask) {
      store.set(state);
      store.save();
      const task = state.tasks.find((entry) => entry.id === taskId);
      const patch = taskPatch(task);
      const workbenchWin = getWorkbenchWindow();
      if (patch && workbenchWin && !workbenchWin.isDestroyed()) {
        workbenchWin.webContents.send('workbench:task-patch', patch);
      }
    }
    return broadcastNote();
  });

  // 便签内快捷创建任务：写入工作台、固定到便签，并通知工作台插入新卡片。
  ipcMain.handle('note:create-task', (event, payload) => {
    if (!noteForSender(event.sender)) return null;
    const store = getWorkbenchStore();
    const state = store.get();
    const now = Date.now();
    const task = createQuickTask(
      state.tasks,
      state.columns,
      payload,
      now,
      `task-${crypto.randomUUID()}`
    );
    if (!task) return { ...broadcastNote(), error: 'invalid' };
    store.set(state);
    store.save();
    const savedTask = store.get().tasks.find((entry) => entry.id === task.id);
    if (!savedTask) return { ...broadcastNote(), error: 'invalid' };
    const workbenchWin = getWorkbenchWindow();
    if (workbenchWin && !workbenchWin.isDestroyed()) {
      workbenchWin.webContents.send('workbench:task-created', savedTask);
    }
    const noteState = getNoteState();
    if (!noteState.pinnedTaskIds.includes(savedTask.id)) {
      if (noteState.pinnedTaskIds.length >= maxPinned) {
        return { ...broadcastNote(), error: 'limit', createdTaskId: savedTask.id };
      }
      setNoteState({
        ...noteState,
        pinnedTaskIds: [...noteState.pinnedTaskIds, savedTask.id],
      });
      persistNote();
    }
    const snapshot = broadcastNote();
    focusNoteTask(savedTask.id);
    return { ...snapshot, createdTaskId: savedTask.id };
  });

  // 便签里点开任务详情，由主进程打开工作台并定位任务。
  ipcMain.handle('note:open-task', (event, taskId) => {
    if (!noteForSender(event.sender)) return null;
    setPendingTaskId(String(taskId || ''));
    openWorkbench();
    deliverPendingWorkbenchTask();
    return true;
  });

  // 从工作台或托盘打开便签窗口。
  ipcMain.on('note:open', (event) => {
    if (senderIs(event, getWorkbenchWindow())) openNoteWindow(true);
  });

  // 关闭便签窗口，固定任务继续保留。
  ipcMain.on('note:close', (event) => {
    if (senderIs(event, getNoteWindow())) closeNoteWindow();
  });
}

module.exports = { registerNoteIpc };
