// 划词翻译编排：全局鼠标抬起 → 读选区 → 小球 → 面板 → 讯飞翻译。
// 只串流程：协议在 services/translate，选区读取在 services/selection-reader，窗口在 windows/。

const { clipboard, ipcMain, safeStorage, screen } = require('electron');
const { createSelectionReader } = require('./services/selection-reader.cjs');
const { readClipboardSelection } = require('./services/clipboard-selection.cjs');
const { createTranslateService } = require('./services/translate/index.cjs');
const { createGestureGate } = require('./services/selection-gesture.cjs');
const { createSecretCodec } = require('./services/secret-codec.cjs');
const { computeBallBounds, computePanelBounds } = require('./services/translate-layout.cjs');
const { createTranslateWindow } = require('./windows/translate-window.cjs');
const {
  TRANSLATE_BALL_SIZE,
  TRANSLATE_BALL_INSET,
  TRANSLATE_PANEL_W,
  TRANSLATE_PANEL_H,
  TRANSLATE_SETUP_H,
} = require('./constants.cjs');

// 终端里 Ctrl+C 可能是中断信号；对这些进程不做剪贴板兜底。
const TERMINAL_PROCESSES = new Set([
  'windowsterminal',
  'wt',
  'openconsole',
  'conhost',
  'cmd',
  'powershell',
  'pwsh',
  'mintty',
]);

const BALL_TTL = 10000;

// 面板 / 小球共用的初始状态。
function emptyState() {
  return {
    mode: 'hidden',
    panel: '',
    text: '',
    src: '',
    dst: '',
    from: '',
    to: '',
    message: '',
    cached: false,
  };
}

function createTranslateBridge({
  preload,
  indexPath,
  icon,
  getSettings,
  patchSettings,
  sayIsland,
  getForegroundName,
}) {
  let win = null;
  let reader = null;
  let gesture = createGestureGate();
  let state = emptyState();
  let anchor = { x: 0, y: 0 };
  let override = null;
  let busy = false;
  let ballTimer = null;

  const secretCodec = createSecretCodec(safeStorage);

  const service = createTranslateService({
    getSettings,
    readSecret,
    fetchImpl: (url, init) => fetch(url, init),
  });

  // ---------- 凭据 ----------

  function encryptSecret(value) {
    return secretCodec.encrypt(value);
  }

  function readSecret(kind) {
    const settings = getSettings() || {};
    const blob = String((kind === 'key' ? settings.translateKeyEnc : settings.translateSecretEnc) || '');
    return secretCodec.decrypt(blob);
  }

  function hasCredentials() {
    const settings = getSettings() || {};
    return Boolean(settings.translateAppId && readSecret('key') && readSecret('secret'));
  }

  // ---------- 快照与窗口 ----------

  function snapshot() {
    const settings = getSettings() || {};
    return {
      ...state,
      appId: settings.translateAppId || '',
      theme: settings.theme || 'light',
      hasCredentials: hasCredentials(),
    };
  }

  function sendState() {
    if (!win || win.isDestroyed()) return;
    if (win.webContents.isLoadingMainFrame()) return;
    win.webContents.send('translate:state', snapshot());
  }

  function ensureWindow() {
    if (win && !win.isDestroyed()) return win;
    win = createTranslateWindow({ preload, indexPath, icon });
    win.on('closed', () => {
      win = null;
    });
    win.webContents.on('did-finish-load', () => sendState());
    return win;
  }

  function visible() {
    return Boolean(win && !win.isDestroyed() && win.isVisible());
  }

  function displayFor(point) {
    return screen.getDisplayNearestPoint(point);
  }

  // 隐藏窗口上的 setBounds 在个别 Windows/Electron 组合里会被忽略，
  // 显示后再核对一次尺寸与位置，避免球落在大窗口的中心。
  function enforceBallBounds(bounds) {
    if (!win || win.isDestroyed() || state.mode !== 'ball') return;
    const current = win.getBounds();
    if (
      current.width === TRANSLATE_BALL_SIZE &&
      current.height === TRANSLATE_BALL_SIZE &&
      current.x === bounds.x &&
      current.y === bounds.y
    ) {
      return;
    }
    win.setBounds(
      { x: bounds.x, y: bounds.y, width: TRANSLATE_BALL_SIZE, height: TRANSLATE_BALL_SIZE },
      false
    );
    if (process.env.MIMOOON_DEBUG_TRANSLATE) {
      console.log('[translate] ball bounds corrected', current, '->', win.getBounds());
    }
  }

  function showBall(bounds) {
    if ((getSettings() || {}).pureMode === true) return;
    const target = ensureWindow();
    anchor = { x: bounds.x, y: bounds.y };
    if (target.isVisible()) target.hide();
    target.setFocusable(false);
    target.setBounds(
      { x: bounds.x, y: bounds.y, width: TRANSLATE_BALL_SIZE, height: TRANSLATE_BALL_SIZE },
      false
    );
    target.showInactive();
    if (process.env.MIMOOON_DEBUG_TRANSLATE) {
      console.log('[translate] ball window', target.getBounds(), 'wanted', bounds);
    }
    // 第一次显示、以及从面板缩回小球时都要再确认尺寸。
    setTimeout(() => enforceBallBounds(bounds), 50);
    setTimeout(() => enforceBallBounds(bounds), 220);
    state = { ...emptyState(), mode: 'ball', text: state.text };
    clearTimeout(ballTimer);
    // 球只是入口，放太久会挡视线；10 秒没点就自己收起来。
    ballTimer = setTimeout(() => {
      if (state.mode === 'ball') hide();
    }, BALL_TTL);
    sendState();
  }

  function openPanel(panel) {
    if ((getSettings() || {}).pureMode === true) return;
    const target = ensureWindow();
    clearTimeout(ballTimer);
    const height = panel === 'setup' ? TRANSLATE_SETUP_H : TRANSLATE_PANEL_H;
    const display = displayFor({ x: anchor.x + Math.round(TRANSLATE_BALL_SIZE / 2), y: anchor.y + Math.round(TRANSLATE_BALL_SIZE / 2) });
    const bounds = computePanelBounds({
      anchor,
      workArea: display.workArea,
      width: TRANSLATE_PANEL_W,
      height,
      ballSize: TRANSLATE_BALL_SIZE,
    });
    state = { ...state, mode: 'panel', panel };
    target.setFocusable(panel === 'setup');
    const panelBounds = { x: bounds.x, y: bounds.y, width: TRANSLATE_PANEL_W, height };
    target.setBounds(panelBounds, false);
    if (!target.isVisible()) target.showInactive();
    if (panel === 'setup') target.focus();
    // 放大同样在显示后核对一次，避免个别机器上 setBounds 被忽略。
    setTimeout(() => {
      if (!win || win.isDestroyed() || state.mode !== 'panel') return;
      const current = win.getBounds();
      if (
        current.width !== panelBounds.width ||
        current.height !== panelBounds.height ||
        current.x !== panelBounds.x ||
        current.y !== panelBounds.y
      ) {
        win.setBounds(panelBounds, false);
      }
    }, 60);
    sendState();
  }

  function hide() {
    clearTimeout(ballTimer);
    state = emptyState();
    override = null;
    if (win && !win.isDestroyed()) {
      win.setFocusable(false);
      // 显示状态下缩小会生效；隐藏后再改尺寸在部分机器上会被忽略。
      if (win.isVisible()) {
        win.setSize(TRANSLATE_BALL_SIZE, TRANSLATE_BALL_SIZE, false);
      }
      win.hide();
    }
    sendState();
  }

  // 以光标位置判断是否点在自己的窗口上（Electron 坐标是 DIP）。
  function cursorInsideWindow() {
    if (!win || win.isDestroyed() || !win.isVisible()) return false;
    const bounds = win.getBounds();
    const cursor = screen.getCursorScreenPoint();
    return (
      cursor.x >= bounds.x &&
      cursor.x <= bounds.x + bounds.width &&
      cursor.y >= bounds.y &&
      cursor.y <= bounds.y + bounds.height
    );
  }

  // ---------- 选区 ----------

  function ensureReader() {
    if (!reader) reader = createSelectionReader();
    return reader;
  }

  // 剪贴板兜底：只在 UIA 确认这是文本控件、且剪贴板里没有图片等非文本时使用。
  function readByClipboard(readerInstance) {
    return readClipboardSelection({ clipboard, reader: readerInstance });
  }

  async function readSelection(point) {
    const readerInstance = ensureReader();
    const direct = await readerInstance.read(point);
    if (direct && direct.ok && direct.text) return direct;
    const settings = getSettings() || {};
    if (settings.translateClipboardFallback === false) return null;
    // 只有 UIA 明确“这是文本控件但没取到选区”时才兜底，避免在资源管理器里把文件 Ctrl+C 走。
    if (!direct || direct.textElement !== true) return null;
    const foreground = String(getForegroundName ? getForegroundName() : '').toLowerCase();
    if (TERMINAL_PROCESSES.has(foreground)) return null;
    return readByClipboard(readerInstance);
  }

  async function readAndShow(point, cursorAtUp) {
    const selection = await readSelection(point);
    if (!selection || !String(selection.text || '').trim()) return;
    // 读选区是异步的（UIA 可能要几百毫秒），必须在鼠标抬起那一刻就把光标位置记下来，
    // 否则用户中途移动鼠标，球会被放到新位置、看起来离选区很远。
    const cursor = cursorAtUp || screen.getCursorScreenPoint();
    const display = displayFor(cursor);
    const bounds = computeBallBounds({
      cursor,
      rect: selection.rect,
      up: point,
      scale: display.scaleFactor,
      workArea: display.workArea,
      size: TRANSLATE_BALL_SIZE,
      inset: TRANSLATE_BALL_INSET,
    });
    if (process.env.MIMOOON_DEBUG_TRANSLATE) {
      const windowBounds = win && !win.isDestroyed() ? win.getBounds() : null;
      console.log('[translate] ball', bounds, {
        cursor,
        up: point,
        rect: selection.rect,
        scale: display.scaleFactor,
        window: windowBounds,
      });
    }
    override = null;
    state = { ...emptyState(), text: String(selection.text).slice(0, 5000) };
    showBall(bounds);
  }

  // ---------- 翻译 ----------

  function sayForError(result) {
    if (!sayIsland) return;
    if (result.kind === 'quota') sayIsland('没余额啦~');
    else if (result.kind === 'config') sayIsland('还没配置翻译~');
    else if (result.kind === 'input') sayIsland('没读出文字~');
    else sayIsland('翻译失败啦~');
  }

  async function startTranslate() {
    if (busy) return;
    if (!state.text) return;
    if (!hasCredentials()) {
      openPanel('setup');
      return;
    }
    busy = true;
    state = { ...state, panel: 'loading', message: '', src: '', dst: '' };
    openPanel('loading');
    sendState();
    const result = await service.translate(state.text, override ? { direction: override } : {});
    busy = false;
    if (result.ok) {
      override = { from: result.from, to: result.to };
      state = {
        ...state,
        mode: 'panel',
        panel: 'result',
        src: result.src,
        dst: result.dst,
        from: result.from,
        to: result.to,
        cached: Boolean(result.cached),
        message: '',
      };
    } else {
      state = { ...state, mode: 'panel', panel: 'error', message: result.message || '翻译失败了' };
      console.error('translate failed', result.kind || '', result.code || '', result.message || '');
      sayForError(result);
    }
    if (!win || win.isDestroyed()) return;
    // 错误面板需要把窗口拉回面板尺寸（加载态已经是面板），这里只重发一次状态。
    sendState();
  }

  function onBallClick() {
    if (state.mode !== 'ball') return;
    if (!hasCredentials()) {
      openPanel('setup');
      return;
    }
    startTranslate();
  }

  // 校验并保存凭据（设置页与面板共用）；只写密文，不回传明文。
  function saveCredentials(payload) {
    const input = payload && typeof payload === 'object' ? payload : {};
    const appId = String(input.appId || '').trim();
    const apiKey = String(input.apiKey || '').trim();
    const apiSecret = String(input.apiSecret || '').trim();
    if (!/^[A-Za-z0-9]{8,64}$/.test(appId)) return { ok: false, message: 'APPID 格式不对' };
    if (!/^[A-Za-z0-9+/=_-]{8,128}$/.test(apiKey)) return { ok: false, message: 'APIKey 格式不对' };
    if (!/^[A-Za-z0-9+/=_-]{8,128}$/.test(apiSecret)) return { ok: false, message: 'APISecret 格式不对' };
    patchSettings({
      translateAppId: appId,
      translateKeyEnc: encryptSecret(apiKey),
      translateSecretEnc: encryptSecret(apiSecret),
      translateConsent: true,
    });
    // 落库后回读一次：sanitize 是白名单，字段被洗掉时这里能立刻发现，而不是等翻译时报错。
    if (!hasCredentials()) return { ok: false, message: '凭据没有保存成功，检查一下格式' };
    return { ok: true };
  }

  function onCredentials(payload) {
    const result = saveCredentials(payload);
    if (!result.ok) return result;
    startTranslate();
    return result;
  }

  function onSwap() {
    if (state.panel !== 'result') return;
    override = { from: state.to, to: state.from };
    startTranslate();
  }

  function onRetry() {
    startTranslate();
  }

  function onCopy() {
    const text = state.panel === 'result' ? state.dst : state.text;
    try {
      clipboard.writeText(String(text || ''));
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  // ---------- 鼠标 ----------

  function onPointer(event) {
    if (!event) return;
    const settings = getSettings() || {};
    // 只有设置里显式打开才响应划词，避免装好就偷偷监听。
    if (settings.translateEnabled !== true) return;
    // 纯模式下不主动弹划词球；正在显示的翻译窗由 onSettingsChanged 收起。
    if (settings.pureMode === true) {
      if (state.mode !== 'hidden') hide();
      return;
    }

    if (event.type === 'wheel') {
      if (state.mode !== 'hidden') hide();
      return;
    }
    if (event.type !== 'left') return;

    const point = { x: event.x, y: event.y };
    if (event.phase === 'down') {
      if (state.mode !== 'hidden' && !cursorInsideWindow()) {
        hide();
        return;
      }
      gesture.down(point);
      return;
    }
    if (event.phase !== 'up') return;

    const kind = gesture.up(point);
    if (!kind) return;
    if (state.mode !== 'hidden' && cursorInsideWindow()) return;
    if (busy) return;
    // 在抬起这一刻同步取光标（DIP），再交给异步的选区读取。
    const cursorAtUp = screen.getCursorScreenPoint();
    readAndShow(point, cursorAtUp).catch((error) => {
      console.error('selection translate failed', error);
    });
  }

  // ---------- IPC ----------

  function senderIs(event) {
    return Boolean(event && win && !win.isDestroyed() && event.sender === win.webContents);
  }

  ipcMain.handle('translate:get-state', (event) => (senderIs(event) ? snapshot() : null));
  ipcMain.handle('translate:copy', (event) => (senderIs(event) ? onCopy() : { ok: false }));
  ipcMain.handle('translate:swap', (event) => {
    if (!senderIs(event)) return { ok: false };
    onSwap();
    return { ok: true };
  });
  ipcMain.handle('translate:retry', (event) => {
    if (!senderIs(event)) return { ok: false };
    onRetry();
    return { ok: true };
  });
  ipcMain.handle('translate:credentials', (event, payload) =>
    senderIs(event) ? onCredentials(payload) : { ok: false, message: '无权限' }
  );
  ipcMain.on('translate:ball-click', (event) => {
    if (!senderIs(event)) return;
    onBallClick();
  });
  ipcMain.on('translate:close', (event) => {
    if (!senderIs(event)) return;
    hide();
  });

  return {
    handlePointer: onPointer,
    // 设置页保存凭据走这里；不发翻译请求。
    saveCredentials,
    onSettingsChanged(next) {
      if (!next || next.translateEnabled !== true || next.pureMode === true) {
        if (visible()) hide();
      }
      // 纯模式只暂停划词入口，不改 translateEnabled；退出纯模式后仍按原开关懒创建。
      if (reader && (!next || next.translateEnabled !== true || next.pureMode === true)) {
        reader.stop();
        reader = null;
      }
    },
    dispose() {
      if (reader) {
        reader.stop();
        reader = null;
      }
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
}

module.exports = { createTranslateBridge };
