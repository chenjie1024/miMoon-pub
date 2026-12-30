// 截图 IPC 测试：18 个通道、设置面板权限、OCR/Agent 会话与取消边界。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCompanion } = require('../../electron/main/services/companion.cjs');
const { registerShotIpc } = require('../../electron/main/ipc/shot.cjs');
const { createIpcMain, eventFrom } = require('./helpers.cjs');

function createHarness() {
  const { ipcMain, handles, listeners } = createIpcMain();
  const actions = [];
  const panel = { webContents: {}, isDestroyed: () => false };
  const capture = { webContents: {} };
  const entry = {
    display: { id: 7, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.25 },
  };
  const session = {
    id: 'shot-1',
    finishing: false,
    frame: { buffer: Buffer.from('fullscreen'), width: 1920, height: 1080 },
    foreground: { title: '编辑器' },
    inspectSeq: 0,
    inspectingOcr: false,
    inspectAbort: null,
    agentActions: new Map(),
    agentApplied: new Set(),
    agentContext: null,
  };
  const state = {
    scans: [],
    shotSession: session,
    ocrBusy: false,
    shortcuts: {
      status: () => ({ ok: true }),
      setRecording: (kind) => {
        actions.push(['recording', kind]);
        return { ok: true };
      },
    },
    aiStore: {
      runtime: () => ({
        config: {
          enabled: true,
          consent: true,
          includeFullscreen: true,
          baseUrl: 'https://api.deepseek.com',
          textModel: 'deepseek-chat',
          visionModel: '',
        },
        apiKey: 'sk-test',
      }),
    },
    aiClient: { chat: async () => ({ ok: true, data: {} }) },
    ocrImpl: async () => ({ ok: true, text: 'ocr', lineBoxes: [] }),
    hasMosaic: false,
    buffer: Buffer.from('region-image'),
    size: { width: 640, height: 480 },
    saveDir: '',
    recordingSaveDir: '',
    copyResult: true,
    resolveResult: { ok: true, id: 'a1', action: { id: 'a1', type: 'copy_text' } },
    abortCount: 0,
    cancelCount: 0,
    captureEntry: entry,
  };

  const companion = createCompanion({
    emit(event, payload) {
      if (event === 'scan') state.scans.push(payload.active);
    },
  });
  registerShotIpc(ipcMain, {
    getCompanion: () => companion,
    senderIs: (event, win) => Boolean(win && event.sender === win.webContents),
    getPanelWindow: () => panel,
    getShortcuts: () => state.shortcuts,
    shotSaveDir: () => state.saveDir,
    recordingSaveDir: () => state.recordingSaveDir,
    startShot: () => {
      actions.push('start-shot');
      return { ok: true, started: true };
    },
    pinFromClipboard: async () => {
      actions.push('pin-clipboard');
      return { ok: true, pinned: true };
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: false, filePaths: [state.saveDir] }),
    },
    shell: {
      openPath: async (target) => actions.push(['open-path', target]),
    },
    screenshot: {
      physicalSize: () => ({ width: 2400, height: 1350 }),
      toBuffer: (raw) => (raw === 'invalid' ? null : state.buffer),
      pngSize: (buffer) => (buffer ? state.size : null),
      copyText: (text) => {
        actions.push(['copy-text', text]);
        return state.copyResult;
      },
    },
    aiPublicState: () => ({ ready: true }),
    getShotSession: () => state.shotSession,
    getSettings: () => ({
      shotColor: '#ff0000',
      shotLineWidth: 3,
      shotMosaicSize: 12,
      ballExpressionEnabled: true,
      ballMotionLevel: 'standard',
    }),
    getOcrBusy: () => state.ocrBusy,
    setOcrBusy: (value) => {
      state.ocrBusy = value;
    },
    ocrService: () => ({
      recognizePng: (buffer, size) => state.ocrImpl(buffer, size),
    }),
    abortOcr: () => {
      state.abortCount += 1;
      actions.push('abort-ocr');
    },
    getAiStore: () => state.aiStore,
    getAiClient: () => state.aiClient,
    shotAgent: {
      prepareUserAnnotations: () => ({ hasMosaic: state.hasMosaic, annotations: [] }),
      buildEvidence: (input) => ({
        includeFullscreen: input.includeFullscreen,
        regionOcr: input.regionOcr,
        fullscreenOcr: input.fullscreenOcr,
        input,
      }),
      buildMessages: (evidence, options) => {
        actions.push(['build-messages', evidence.includeFullscreen, options.hasVision]);
        return [{ role: 'user', content: 'prompt' }];
      },
      sanitizeAgentResult: (data) => ({ summary: 'ok', actions: [], ...(data || {}) }),
      validateActionsForContext: (result) => result,
      validateWorkClockActions: (result) => result,
    },
    shotAgentContext: () => ({
      calendar: { events: [{ id: 'e1' }], included: true },
      columns: [{ id: 'todo' }],
      tags: [{ id: 't1' }],
      tasks: [{ id: 'task-1' }],
      tasksIncluded: true,
      workday: { today: '2026-12-16' },
      workClock: { available: true, targets: [{ id: 'w1' }] },
    }),
    resizeImageDataUrl: (buffer, maxEdge) => {
      actions.push(['resize', buffer.length, maxEdge]);
      return `data:${maxEdge}`;
    },
    captureEntryForSender: (sender) => (sender === capture.webContents ? state.captureEntry : null),
    captureShotRegion: (capturedEntry, currentSession, rect) => {
      actions.push(['capture-region', capturedEntry === entry, currentSession === session, rect]);
      return { ok: true, rect };
    },
    showShotOverlay: (capturedEntry) => actions.push(['show-overlay', capturedEntry === entry]),
    finishShot: (action, buffer, anchor) => {
      actions.push(['finish', action, buffer.length, anchor]);
      return { ok: true, action };
    },
    sanitizeShotAnchor: (anchor) => ({ sanitized: anchor }),
    resolveShotAgentAction: (currentSession, payload) =>
      payload && payload.resolveFail ? { ok: false, reason: 'bad' } : state.resolveResult,
    applyShotAgentAction: (currentSession, action) => {
      actions.push(['apply-action', currentSession === session, action]);
      return { ok: true, applied: action.id };
    },
    cancelShot: () => {
      state.cancelCount += 1;
      actions.push('cancel-shot');
    },
  });
  return { handles, listeners, actions, panel, capture, state, session };
}

test('shot IPC：通道、设置面板权限与截图/录屏保存目录', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ipc-shot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = createHarness();
  h.state.saveDir = dir;

  assert.deepEqual([...h.handles.keys()].sort(), [
    'recording:open-dir',
    'recording:pick-dir',
    'shot:apply-action',
    'shot:capture-info',
    'shot:choose',
    'shot:complete',
    'shot:copy-text',
    'shot:inspect',
    'shot:ocr',
    'shot:open-dir',
    'shot:pick-dir',
    'shot:pin-clipboard',
    'shot:preview-action',
    'shot:recording',
    'shot:start',
    'shot:state',
  ]);
  assert.deepEqual([...h.listeners.keys()].sort(), [
    'shot:cancel',
    'shot:inspect-cancel',
    'shot:ocr-cancel',
    'shot:ready',
  ]);

  assert.equal(h.handles.get('shot:state')(eventFrom(h.capture.webContents)), null);
  assert.deepEqual(h.handles.get('shot:state')(eventFrom(h.panel.webContents)), {
    status: { ok: true },
    saveDir: dir,
    recordingSaveDir: '',
  });
  assert.deepEqual(h.handles.get('shot:start')(eventFrom(h.capture.webContents)), {
    ok: false,
    reason: '无权操作',
  });
  assert.deepEqual(h.handles.get('shot:start')(eventFrom(h.panel.webContents)), {
    ok: true,
    started: true,
  });
  assert.deepEqual(await h.handles.get('shot:pin-clipboard')(eventFrom(h.capture.webContents)), {
    ok: false,
    reason: '无权操作',
  });
  assert.deepEqual(await h.handles.get('shot:pin-clipboard')(eventFrom(h.panel.webContents)), {
    ok: true,
    pinned: true,
  });
  assert.deepEqual(await h.handles.get('shot:pick-dir')(eventFrom(h.panel.webContents)), {
    ok: true,
    path: dir,
  });
  assert.deepEqual(h.handles.get('shot:open-dir')(eventFrom(h.panel.webContents)), { ok: true });
  h.state.recordingSaveDir = dir;
  assert.deepEqual(await h.handles.get('recording:pick-dir')(eventFrom(h.capture.webContents)), {
    ok: false,
  });
  assert.deepEqual(await h.handles.get('recording:pick-dir')(eventFrom(h.panel.webContents)), {
    ok: true,
    path: dir,
  });
  assert.deepEqual(h.handles.get('recording:open-dir')(eventFrom(h.capture.webContents)), {
    ok: false,
  });
  assert.deepEqual(h.handles.get('recording:open-dir')(eventFrom(h.panel.webContents)), {
    ok: true,
  });
  assert.ok(
    h.actions.some((item) => Array.isArray(item) && item[0] === 'open-path' && item[1] === dir)
  );
  assert.deepEqual(h.handles.get('shot:recording')(eventFrom(h.panel.webContents), 'shot'), {
    ok: true,
  });
  assert.deepEqual(
    h.actions.filter((item) => Array.isArray(item) && item[0] === 'recording'),
    [['recording', 'shot']]
  );
  h.state.shortcuts = null;
  assert.equal(h.handles.get('shot:recording')(eventFrom(h.panel.webContents), 'shot'), null);
  assert.equal(h.handles.get('shot:recording')(eventFrom(h.capture.webContents), 'shot'), null);
});

test('shot IPC：覆盖层信息、选区/导出、复制文本与取消', async () => {
  const h = createHarness();
  assert.equal(h.handles.get('shot:capture-info')(eventFrom(h.panel.webContents)), null);
  assert.deepEqual(h.handles.get('shot:capture-info')(eventFrom(h.capture.webContents)), {
    id: 'shot-1',
    displayId: 7,
    displayBounds: { x: 0, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1.25,
    width: 2400,
    height: 1350,
    prefs: {
      color: '#ff0000',
      lineWidth: 3,
      mosaicSize: 12,
      recordingSegmentMinutes: 0,
      recordingShowMouse: false,
      recordingMouseEffect: 'ripple',
      recordingShowKeys: false,
      recordingResolution: 'source',
      recordingFps: 30,
      recordingQuality: 'standard',
      ballMotionLevel: 'standard',
    },
    assistant: { ready: true },
  });
  assert.deepEqual(
    h.handles.get('shot:choose')(eventFrom(h.capture.webContents), { rect: { x: 1 } }),
    { ok: true, rect: { x: 1 } }
  );
  h.listeners.get('shot:ready')(eventFrom(h.capture.webContents));
  h.listeners.get('shot:ready')(eventFrom(h.panel.webContents));
  assert.deepEqual(
    h.actions.filter((item) => Array.isArray(item) && item[0] === 'show-overlay'),
    [['show-overlay', true]]
  );

  assert.deepEqual(
    await h.handles.get('shot:complete')(eventFrom(h.capture.webContents), { buffer: 'invalid' }),
    { ok: false, reason: 'empty' }
  );
  assert.deepEqual(
    await h.handles.get('shot:complete')(eventFrom(h.capture.webContents), {
      buffer: 'valid',
      action: 'save',
      anchor: { x: 1 },
    }),
    { ok: true, action: 'save' }
  );
  assert.deepEqual(h.actions.filter((item) => Array.isArray(item) && item[0] === 'finish').at(-1), [
    'finish',
    'save',
    h.state.buffer.length,
    { sanitized: { x: 1 } },
  ]);
  await h.handles.get('shot:complete')(eventFrom(h.capture.webContents), {
    buffer: 'valid',
    action: 'bogus',
  });
  assert.equal(
    h.actions.filter((item) => Array.isArray(item) && item[0] === 'finish').at(-1)[1],
    'copy'
  );

  assert.deepEqual(h.handles.get('shot:copy-text')(eventFrom(h.panel.webContents), 'abc'), {
    ok: false,
    reason: 'inactive',
  });
  assert.deepEqual(h.handles.get('shot:copy-text')(eventFrom(h.capture.webContents), '  '), {
    ok: false,
    reason: 'text',
  });
  h.state.copyResult = false;
  assert.deepEqual(h.handles.get('shot:copy-text')(eventFrom(h.capture.webContents), 'abc'), {
    ok: false,
    reason: 'clipboard',
  });
  h.state.copyResult = true;
  assert.deepEqual(h.handles.get('shot:copy-text')(eventFrom(h.capture.webContents), 'abc'), {
    ok: true,
  });

  h.listeners.get('shot:ocr-cancel')(eventFrom(h.capture.webContents));
  h.listeners.get('shot:ocr-cancel')(eventFrom(h.panel.webContents));
  h.listeners.get('shot:cancel')(eventFrom(h.capture.webContents));
  h.listeners.get('shot:cancel')(eventFrom(h.panel.webContents));
  assert.equal(h.state.abortCount, 1);
  assert.equal(h.state.cancelCount, 1);
});

test('shot IPC：OCR 锁、AI 分析会话、视觉模式、取消与动作确认', async () => {
  const h = createHarness();
  const captureEvent = () => eventFrom(h.capture.webContents);

  // OCR 锁与过期会话。
  h.state.ocrBusy = true;
  assert.deepEqual(await h.handles.get('shot:ocr')(captureEvent(), { buffer: 'ok' }), {
    ok: false,
    reason: 'busy',
  });
  h.state.ocrBusy = false;
  assert.deepEqual(await h.handles.get('shot:ocr')(captureEvent(), { buffer: 'invalid' }), {
    ok: false,
    reason: 'invalid',
  });
  h.state.ocrImpl = async () => ({ ok: true, text: 'done', lineBoxes: [] });
  assert.deepEqual(await h.handles.get('shot:ocr')(captureEvent(), { buffer: 'ok' }), {
    ok: true,
    text: 'done',
    lineBoxes: [],
  });
  assert.equal(h.state.ocrBusy, false);
  h.state.ocrImpl = async () => {
    throw new Error('ocr boom');
  };
  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args);
  try {
    assert.deepEqual(await h.handles.get('shot:ocr')(captureEvent(), { buffer: 'ok' }), {
      ok: false,
      reason: 'engine',
    });
  } finally {
    console.error = originalError;
  }
  assert.equal(h.state.ocrBusy, false);
  assert.equal(errors.length, 1);

  // inspect 配置、权限与 busy 校验。
  assert.equal(
    (await h.handles.get('shot:inspect')(eventFrom(h.panel.webContents), {})).reason,
    'inactive'
  );
  h.state.ocrBusy = true;
  assert.equal((await h.handles.get('shot:inspect')(captureEvent(), {})).reason, 'busy');
  h.state.ocrBusy = false;
  const savedStore = h.state.aiStore;
  h.state.aiStore = null;
  assert.equal((await h.handles.get('shot:inspect')(captureEvent(), {})).reason, 'config');
  h.state.aiStore = savedStore;

  // 文本模式：不发图片，写入 agentContext / agentActions。
  h.state.ocrImpl = async () => ({ ok: true, text: 'line', lineBoxes: [] });
  h.state.aiClient = {
    chat: async (input) => {
      h.actions.push(['chat', input.model, input.responseFormat]);
      return { ok: true, data: { summary: 'ok', actions: [] } };
    },
  };
  assert.deepEqual(h.state.scans, []);
  const inspect = await h.handles.get('shot:inspect')(captureEvent(), {
    buffer: 'ok',
    annotations: [],
  });
  assert.equal(inspect.ok, true);
  assert.equal(inspect.result.includeFullscreen, true);
  assert.equal(inspect.result.visionUsed, false);
  assert.equal(h.state.ocrBusy, false);
  assert.equal(h.session.inspectingOcr, false);
  assert.equal(h.session.inspectAbort, null);
  assert.ok(h.session.agentContext);
  assert.ok(h.session.agentActions instanceof Map);
  assert.ok(
    h.actions.some(
      (item) => Array.isArray(item) && item[0] === 'chat' && item[1] === 'deepseek-chat'
    )
  );
  assert.equal(
    h.actions.some((item) => Array.isArray(item) && item[0] === 'resize'),
    false
  );

  // 视觉模式 + 马赛克：只发送选区图，全屏上下文强制关闭。
  h.state.hasMosaic = true;
  h.state.aiStore = {
    runtime: () => ({
      config: {
        enabled: true,
        consent: true,
        includeFullscreen: true,
        baseUrl: 'https://api.deepseek.com',
        textModel: 'deepseek-chat',
        visionModel: 'deepseek-vl',
      },
      apiKey: 'sk-test',
    }),
  };
  h.actions.length = 0;
  assert.deepEqual(h.state.scans, [true, false]);
  const visionInspect = await h.handles.get('shot:inspect')(captureEvent(), {
    buffer: 'ok',
    annotations: [],
  });
  assert.equal(visionInspect.ok, true);
  assert.equal(visionInspect.result.includeFullscreen, false);
  assert.equal(visionInspect.result.visionUsed, true);
  assert.deepEqual(
    h.actions.filter((item) => Array.isArray(item) && item[0] === 'resize'),
    [['resize', h.state.buffer.length, 1800]]
  );
  assert.ok(
    h.actions.some(
      (item) =>
        Array.isArray(item) && item[0] === 'build-messages' && item[1] === false && item[2] === true
    )
  );

  // 在途请求可取消，旧结果不落地。
  h.state.hasMosaic = false;
  h.session.inspectingOcr = false;
  h.session.inspectSeq = 0;
  let releaseChat;
  let chatStartedResolve;
  const chatStarted = new Promise((resolve) => {
    chatStartedResolve = resolve;
  });
  h.state.aiClient = {
    chat: () =>
      new Promise((resolve) => {
        releaseChat = resolve;
        chatStartedResolve();
      }),
  };
  const pending = h.handles.get('shot:inspect')(captureEvent(), {
    buffer: 'ok',
    annotations: [],
  });
  await chatStarted;
  assert.equal(h.state.scans.at(-1), true);
  h.listeners.get('shot:inspect-cancel')(captureEvent());
  assert.equal(h.state.scans.at(-1), false);
  assert.equal(h.state.abortCount, 1);
  assert.equal(h.session.agentActions.size, 0);
  assert.equal(h.session.agentContext, null);
  releaseChat({ ok: true, data: { summary: 'late', actions: [] } });
  const cancelled = await pending;
  assert.deepEqual(cancelled, { ok: false, reason: 'cancelled', message: '已取消' });
  assert.equal(h.state.ocrBusy, false);

  // apply / preview 只针对当前会话。
  assert.equal(
    (await h.handles.get('shot:apply-action')(eventFrom(h.panel.webContents), {})).reason,
    'inactive'
  );
  assert.deepEqual(h.handles.get('shot:preview-action')(captureEvent(), { actionId: 'a1' }), {
    ok: true,
    action: { id: 'a1', type: 'copy_text' },
  });
  assert.deepEqual(h.handles.get('shot:apply-action')(captureEvent(), { actionId: 'a1' }), {
    ok: true,
    applied: 'a1',
  });
  assert.ok(h.session.agentActions.has('a1'));
  assert.deepEqual(h.handles.get('shot:preview-action')(captureEvent(), { resolveFail: true }), {
    ok: false,
    reason: 'bad',
  });
});
