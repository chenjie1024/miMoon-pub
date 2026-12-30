// 工作台任务、导入导出、单条新增与窗口控制 IPC。

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const quickAdd = require('../../../src/shared/quick-add.js');
const {
  MAX_IMPORT_BYTES,
  buildExportPayload,
  parseImportPayload,
  mergeWorkbenchStates,
  replaceWorkbenchState,
} = require('../services/workbench-transfer.cjs');

const WORKBENCH_IMPORT_TTL = 10 * 60 * 1000;
const WORKBENCH_IMPORT_CACHE = 4;

function registerWorkbenchIpc(ipcMain, deps) {
  const {
    senderIs,
    getBallWindow,
    getNoteWindow,
    calendarForSender,
    workbenchForSender,
    quickAddForSender,
    getWorkbenchStore,
    sanitizeWorkbenchState,
    afterWorkbenchSaved,
    openWorkbench,
    openWorkbenchQuickCreate,
    takePendingTaskId,
    takePendingQuickCreate,
    addTaskRecord,
    app,
    dialog,
  } = deps;

  // 导入文件先解析并缓存在主进程，渲染层只拿 token，避免把任意路径交给主进程读。
  const workbenchImports = new Map();

  function rememberWorkbenchImport(file, data) {
    const now = Date.now();
    for (const [key, value] of workbenchImports) {
      if (now - value.at > WORKBENCH_IMPORT_TTL) workbenchImports.delete(key);
    }
    while (workbenchImports.size >= WORKBENCH_IMPORT_CACHE) {
      const oldest = workbenchImports.keys().next().value;
      if (oldest == null) break;
      workbenchImports.delete(oldest);
    }
    const token = crypto.randomUUID();
    workbenchImports.set(token, { file, data, at: now });
    return token;
  }

  function takeWorkbenchImport(token) {
    const entry = workbenchImports.get(token) || null;
    if (entry) workbenchImports.delete(token);
    if (!entry || Date.now() - entry.at > WORKBENCH_IMPORT_TTL) return null;
    return entry;
  }

  ipcMain.handle('workbench:get', (event) => {
    if (!workbenchForSender(event.sender)) return null;
    return getWorkbenchStore().get();
  });

  ipcMain.handle('workbench:update', (event, next) => {
    if (!workbenchForSender(event.sender)) return null;
    const store = getWorkbenchStore();
    const before = store.get();
    const saved = store.set(next);
    store.save();
    afterWorkbenchSaved(before, saved);
    return saved;
  });

  // 导出任务：弹保存框，把看板、标签与任务写成一份 JSON 备份。
  ipcMain.handle('workbench:export', async (event) => {
    const win = workbenchForSender(event.sender);
    if (!win) return { ok: false, error: '无权限' };
    const stamp = new Date().toISOString().slice(0, 10);
    try {
      const picked = await dialog.showSaveDialog(win, {
        title: '导出任务',
        defaultPath: path.join(app.getPath('documents'), `miMoon-任务-${stamp}.json`),
        filters: [{ name: 'JSON 文件', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
      // Windows 的保存框不会自动补后缀，补上 .json 导入框才选得到。
      const target = /\.json$/i.test(picked.filePath) ? picked.filePath : `${picked.filePath}.json`;
      const payload = buildExportPayload(getWorkbenchStore().get(), {
        appVersion: app.getVersion(),
      });
      await fs.promises.writeFile(target, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      return { ok: true, path: target, count: payload.tasks.length };
    } catch (error) {
      return { ok: false, error: (error && error.message) || '导出失败' };
    }
  });

  // 导入第一步：选文件并解析，渲染层只拿到 token 与摘要，路径与内容留在主进程。
  ipcMain.handle('workbench:import-pick', async (event) => {
    const win = workbenchForSender(event.sender);
    if (!win) return { ok: false, error: '无权限' };
    try {
      const picked = await dialog.showOpenDialog(win, {
        title: '导入任务',
        properties: ['openFile'],
        filters: [{ name: 'JSON 文件', extensions: ['json'] }],
      });
      if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
      const file = picked.filePaths[0];
      const stat = await fs.promises.stat(file);
      if (stat.size > MAX_IMPORT_BYTES) return { ok: false, error: '文件太大，不像任务备份' };
      const parsed = parseImportPayload(await fs.promises.readFile(file, 'utf8'));
      if (!parsed.ok) return parsed;
      return {
        ok: true,
        token: rememberWorkbenchImport(file, parsed.data),
        fileName: path.basename(file),
        summary: {
          tasks: parsed.data.tasks.length,
          columns: parsed.data.columns.length,
          tags: parsed.data.tags.length,
          exportedAt: parsed.data.exportedAt,
          appVersion: parsed.data.appVersion,
        },
      };
    } catch (error) {
      return { ok: false, error: (error && error.message) || '读取文件失败' };
    }
  });

  // 导入第二步：按 token 取回解析结果，合并或替换后统一广播。
  ipcMain.handle('workbench:import-apply', (event, payload) => {
    if (!workbenchForSender(event.sender)) return { ok: false, error: '无权限' };
    const token = String((payload && payload.token) || '');
    const entry = token ? takeWorkbenchImport(token) : null;
    if (!entry) return { ok: false, error: '导入已过期，请重新选择文件' };

    const mode = payload && payload.mode === 'replace' ? 'replace' : 'merge';
    const store = getWorkbenchStore();
    const before = store.get();
    // 先按当前规则清洗文件内容：跨机器/手改过的字段都夹回合法范围。
    const incoming = sanitizeWorkbenchState({
      columns: entry.data.columns,
      tags: entry.data.tags,
      tasks: entry.data.tasks,
      appearance: before.appearance,
    });
    const merged =
      mode === 'replace'
        ? replaceWorkbenchState(before, incoming)
        : mergeWorkbenchStates(before, incoming);
    const saved = store.set(merged.state);
    store.save();
    afterWorkbenchSaved(before, saved);
    return {
      ok: true,
      mode,
      state: saved,
      summary:
        mode === 'replace'
          ? { total: saved.tasks.length }
          : { added: merged.added, skipped: merged.skipped, total: saved.tasks.length },
    };
  });

  ipcMain.on('workbench:open', (event) => {
    if (
      senderIs(event, getBallWindow()) ||
      senderIs(event, getNoteWindow()) ||
      calendarForSender(event.sender)
    ) {
      openWorkbench();
    }
  });

  // 小球菜单「快速创建」：打开工作台并唤起任务快速创建弹窗。
  ipcMain.on('workbench:quick-create', (event) => {
    if (senderIs(event, getBallWindow())) openWorkbenchQuickCreate();
  });

  ipcMain.handle('workbench:take-pending-task', (event) => {
    if (!workbenchForSender(event.sender)) return null;
    return takePendingTaskId();
  });

  // 页面挂载完成后拉取一次「快速创建」排队标记，避免启动期事件丢失。
  ipcMain.handle('workbench:take-pending-quick-create', (event) => {
    if (!workbenchForSender(event.sender)) return false;
    return takePendingQuickCreate();
  });

  ipcMain.handle('workbench:window-state', (event) => {
    const win = workbenchForSender(event.sender);
    return { maximized: Boolean(win && win.isMaximized()) };
  });

  ipcMain.on('workbench:minimize', (event) => {
    const win = workbenchForSender(event.sender);
    if (win) win.minimize();
  });

  ipcMain.on('workbench:toggle-maximize', (event) => {
    const win = workbenchForSender(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.on('workbench:close', (event) => {
    const win = workbenchForSender(event.sender);
    if (win) win.close();
  });

  // 单条新增任务：主进程自己解析或接收结构化字段，不要求整份看板快照。
  ipcMain.handle('workbench:task-add', (event, payload) => {
    if (!quickAddForSender(event) && !workbenchForSender(event.sender)) return null;
    const input = payload && typeof payload === 'object' ? payload : {};
    const source = String(input.text || '');
    if (source.trim()) {
      const parsed = quickAdd.parse(source);
      if (parsed.kind !== 'task' || !parsed.title) {
        return { ok: false, error: parsed.kind === 'task' ? 'title' : 'kind' };
      }
      const added = addTaskRecord(parsed);
      return added.ok ? { ok: true, task: added.task } : added;
    }
    const title = String(input.title || '')
      .trim()
      .slice(0, 200);
    if (!title) return { ok: false, error: 'title' };
    const result = addTaskRecord({
      title,
      due: input.due,
      dueTime: input.dueTime,
      priority: input.priority,
      tags: input.tags,
    });
    return result.ok ? { ok: true, task: result.task } : result;
  });
}

module.exports = { registerWorkbenchIpc };
