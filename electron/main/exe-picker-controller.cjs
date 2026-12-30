// 运行中程序 / 窗口选择窗口的控制器：消息自定义 exe 与自动避让共用同一个 exe-picker 窗口。
// 普通模式列出运行中程序；自动避让传入 mode: 'windows'，改列窗口缩略图（同录屏选择窗口）。

const { app, screen, nativeTheme } = require('electron');
const {
  createExePickerWindow,
  PICKER_W,
  PICKER_H,
  WINDOW_PICKER_W,
  WINDOW_PICKER_H,
} = require('./windows/exe-picker-window.cjs');
const { createLruCache } = require('./services/lru-cache.cjs');
const { listPickerWindows } = require('./services/exe-picker-windows.cjs');

function createExePickerController(deps) {
  const {
    preload,
    indexPath,
    icon,
    getParentWindow,
    getTheme,
    listRunningPrograms,
    normalizePath,
  } = deps;

  let pickerWin = null;
  let pickerReady = null;
  let pickerResolve = null;
  let pickerOptions = null;
  let pickerApps = [];
  let pickerWindows = [];
  let pickerLoading = false;
  let pickerLoadSeq = 0;
  // exe 图标按路径缓存成 data URL：有上限的 LRU，避免用久了把无数程序图标留在主进程里。
  const pickerIconCache = createLruCache(64);

  function pickerMode() {
    return pickerOptions && pickerOptions.mode === 'windows' ? 'windows' : 'apps';
  }

  function hasWindow() {
    return Boolean(pickerWin && !pickerWin.isDestroyed());
  }

  // 读取 exe 的系统图标；按路径缓存，避免每次打开都重新取图。
  async function pickerIcon(pathname) {
    const key = normalizePath(pathname);
    if (!key) return '';
    if (pickerIconCache.has(key)) return pickerIconCache.get(key);
    try {
      const image = await app.getFileIcon(pathname, { size: 'normal' });
      const value = image && !image.isEmpty() ? image.toDataURL() : '';
      pickerIconCache.set(key, value);
      return value;
    } catch {
      pickerIconCache.set(key, '');
      return '';
    }
  }

  // 组装选择窗口状态：模式、标题、对应列表、加载状态与当前主题。
  function pickerStateSnapshot() {
    const theme =
      getTheme() === 'dark' || (getTheme() === 'system' && nativeTheme.shouldUseDarkColors)
        ? 'dark'
        : 'light';
    return {
      title: (pickerOptions && pickerOptions.title) || '选择运行中的程序',
      mode: pickerMode(),
      apps: pickerApps,
      windows: pickerWindows,
      loading: pickerLoading,
      selectedPath: (pickerOptions && pickerOptions.selectedPath) || '',
      theme,
    };
  }

  // 把选择窗口状态发给渲染层。
  function sendPickerState() {
    if (!hasWindow()) return;
    pickerWin.webContents.send('exe-picker:state', pickerStateSnapshot());
  }

  // 读取运行中的程序：先立即展示名称/路径，再分批补充图标，用户不用等图标读完。
  async function loadPickerPrograms() {
    const seq = ++pickerLoadSeq;
    pickerLoading = true;
    sendPickerState();
    let programs = [];
    try {
      programs = await listRunningPrograms();
    } catch (error) {
      console.error('list running programs failed', error);
    }
    if (seq !== pickerLoadSeq || !hasWindow()) return;
    const apps = programs.map((program) => ({ ...program, icon: '' }));
    pickerApps = apps.slice();
    pickerLoading = false;
    sendPickerState();

    let cursor = 0;
    async function worker() {
      while (cursor < apps.length) {
        const index = cursor;
        cursor += 1;
        const value = await pickerIcon(apps[index].path);
        if (seq !== pickerLoadSeq) return;
        apps[index] = { ...apps[index], icon: value };
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, apps.length) }, () => worker()));
    if (seq !== pickerLoadSeq || !hasWindow()) return;
    pickerApps = apps.slice();
    sendPickerState();
  }

  // 读取当前桌面的窗口列表：缩略图/应用图标随 desktopCapturer 返回，缺失的图标再补系统 exe 图标。
  async function loadPickerWindows() {
    const seq = ++pickerLoadSeq;
    pickerLoading = true;
    sendPickerState();
    let rows = [];
    try {
      rows = await listPickerWindows({ ownPid: process.pid });
    } catch (error) {
      console.error('list picker windows failed', error);
    }
    if (seq !== pickerLoadSeq || !hasWindow()) return;
    pickerWindows = rows.map((row) => ({ ...row }));
    pickerLoading = false;
    sendPickerState();

    // 窗口缩略图已经有了；只有 desktopCapturer 没给到应用图标的个别行再补 exe 图标。
    const missing = [];
    pickerWindows.forEach((row, index) => {
      if (!row.icon) missing.push(index);
    });
    let cursor = 0;
    async function worker() {
      while (cursor < missing.length) {
        const index = missing[cursor];
        cursor += 1;
        const value = await pickerIcon(rows[index].path);
        if (seq !== pickerLoadSeq) return;
        rows[index] = { ...rows[index], icon: value };
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, missing.length) }, () => worker()));
    if (seq !== pickerLoadSeq || !hasWindow()) return;
    pickerWindows = rows.map((row) => ({ ...row }));
    sendPickerState();
  }

  function loadPickerItems() {
    return pickerMode() === 'windows' ? loadPickerWindows() : loadPickerPrograms();
  }

  // 计算选择窗口位置：居中覆盖设置面板，并夹紧到工作区。
  function pickerBounds() {
    const parentWindow = getParentWindow();
    const parent =
      parentWindow && !parentWindow.isDestroyed()
        ? parentWindow.getBounds()
        : { x: 0, y: 0, width: 0, height: 0 };
    const display = screen.getDisplayMatching(parent);
    const area = display.workArea;
    const width = Math.min(pickerMode() === 'windows' ? WINDOW_PICKER_W : PICKER_W, area.width);
    const height = Math.min(pickerMode() === 'windows' ? WINDOW_PICKER_H : PICKER_H, area.height);
    let x = parent.width ? parent.x + Math.round((parent.width - width) / 2) : area.x;
    let y = parent.height ? parent.y + Math.round((parent.height - height) / 2) : area.y;
    x = Math.max(area.x, Math.min(x, area.x + Math.max(0, area.width - width)));
    y = Math.max(area.y, Math.min(y, area.y + Math.max(0, area.height - height)));
    return {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    };
  }

  // 创建/复用选择窗口。
  function ensurePickerWindow() {
    if (hasWindow()) return pickerReady || Promise.resolve();
    const windowMode = pickerMode() === 'windows';
    pickerWin = createExePickerWindow({
      preload,
      indexPath,
      icon,
      parent: getParentWindow(),
      width: windowMode ? WINDOW_PICKER_W : PICKER_W,
      height: windowMode ? WINDOW_PICKER_H : PICKER_H,
    });
    pickerReady = new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      pickerWin.webContents.once('did-finish-load', done);
      setTimeout(done, 3000);
    });
    pickerWin.on('closed', () => {
      const resolve = pickerResolve;
      pickerResolve = null;
      pickerWin = null;
      pickerReady = null;
      pickerOptions = null;
      pickerApps = [];
      pickerWindows = [];
      pickerLoading = false;
      pickerLoadSeq += 1;
      if (resolve) resolve(null);
      const parentWindow = getParentWindow();
      if (parentWindow && !parentWindow.isDestroyed() && parentWindow.isVisible()) {
        parentWindow.focus();
      }
    });
    return pickerReady;
  }

  // 打开选择窗口并等待结果；调用方 await 后拿到选中项或 null。
  // mode: 'windows' 时渲染窗口缩略图列表，其余情况（含不传）仍列运行中程序。
  function openExePicker(options) {
    const parentWindow = getParentWindow();
    if (!parentWindow || parentWindow.isDestroyed() || !parentWindow.isVisible()) {
      return Promise.resolve(null);
    }
    if (hasWindow()) {
      pickerWin.focus();
      return Promise.resolve(null);
    }
    pickerOptions = {
      title: (options && options.title) || '选择运行中的程序',
      selectedPath: (options && options.selectedPath) || '',
      mode: options && options.mode === 'windows' ? 'windows' : 'apps',
    };
    pickerApps = [];
    pickerWindows = [];
    pickerLoading = true;
    const result = new Promise((resolve) => {
      pickerResolve = resolve;
    });
    ensurePickerWindow()
      .then(() => {
        if (!hasWindow()) return;
        pickerWin.setBounds(pickerBounds());
        pickerWin.show();
        pickerWin.focus();
        sendPickerState();
        loadPickerItems().catch(() => {});
      })
      .catch((error) => {
        console.error('open exe picker failed', error);
        closeExePicker(null);
      });
    return result;
  }

  // 关闭选择窗口并把结果交给调用方。
  function closeExePicker(result) {
    const resolve = pickerResolve;
    pickerResolve = null;
    pickerLoadSeq += 1;
    if (hasWindow()) pickerWin.close();
    if (resolve) resolve(result);
  }

  // 选择窗口内的刷新：只重读当前模式的列表，不清空窗口里已有的缩略图。
  function reloadPicker() {
    if (!hasWindow()) return;
    loadPickerItems().catch(() => {});
  }

  // 退出应用时销毁窗口并清空状态，避免残留的 Promise / 定时器持有旧引用。
  function destroyPicker() {
    pickerLoadSeq += 1;
    pickerResolve = null;
    const target = pickerWin;
    pickerWin = null;
    pickerReady = null;
    pickerOptions = null;
    pickerApps = [];
    pickerWindows = [];
    pickerLoading = false;
    if (target && !target.isDestroyed()) target.destroy();
  }

  return {
    getWindow: () => pickerWin,
    open: openExePicker,
    close: closeExePicker,
    sendState: sendPickerState,
    reload: reloadPicker,
    destroy: destroyPicker,
  };
}

module.exports = { createExePickerController };
