// 截图、OCR 与截图 Agent“看一看”的 IPC。

const fs = require('fs');

function registerShotIpc(ipcMain, deps) {
  const {
    senderIs,
    getPanelWindow,
    getShortcuts,
    shotSaveDir,
    recordingSaveDir,
    startShot,
    pinFromClipboard,
    dialog,
    shell,
    screenshot,
    aiPublicState,
    getShotSession,
    getCompanion,
    getSettings,
    getOcrBusy,
    setOcrBusy,
    ocrService,
    abortOcr,
    getAiStore,
    getAiClient,
    shotAgent,
    shotAgentContext,
    resizeImageDataUrl,
    captureEntryForSender,
    captureShotRegion,
    showShotOverlay,
    finishShot,
    sanitizeShotAnchor,
    resolveShotAgentAction,
    applyShotAgentAction,
    cancelShot,
  } = deps;

  // 设置页读取截图状态：绑定注册结果与保存目录。
  ipcMain.handle('shot:state', (event) => {
    if (!senderIs(event, getPanelWindow())) return null;
    const shortcuts = getShortcuts();
    return {
      status: shortcuts ? shortcuts.status() : null,
      saveDir: shotSaveDir(),
      recordingSaveDir: recordingSaveDir(),
    };
  });

  // 设置页「立即截图」。
  ipcMain.handle('shot:start', (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, reason: '无权操作' };
    return startShot();
  });

  // 把剪贴板图片贴到屏幕；没有图片时回退到最近一次截图。
  ipcMain.handle('shot:pin-clipboard', async (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false, reason: '无权操作' };
    return pinFromClipboard();
  });

  // 设置页选择自定义保存目录。
  ipcMain.handle('shot:pick-dir', async (event) => {
    const panelWin = getPanelWindow();
    if (!senderIs(event, panelWin)) return { ok: false };
    const result = await dialog.showOpenDialog(panelWin, {
      title: '选择截图保存目录',
      defaultPath: shotSaveDir(),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '使用此目录',
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    return { ok: true, path: result.filePaths[0] };
  });

  // 打开截图保存目录。
  ipcMain.handle('shot:open-dir', (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false };
    const target = shotSaveDir();
    try {
      fs.mkdirSync(target, { recursive: true });
    } catch (error) {
      console.error('create shot dir failed', error);
    }
    shell.openPath(target).catch(() => {});
    return { ok: true };
  });

  // 设置页选择 / 打开录屏保存目录。
  ipcMain.handle('recording:pick-dir', async (event) => {
    const panelWin = getPanelWindow();
    if (!senderIs(event, panelWin)) return { ok: false };
    const result = await dialog.showOpenDialog(panelWin, {
      title: '选择录屏保存目录',
      defaultPath: recordingSaveDir(),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '使用此目录',
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle('recording:open-dir', (event) => {
    if (!senderIs(event, getPanelWindow())) return { ok: false };
    const target = recordingSaveDir();
    try {
      fs.mkdirSync(target, { recursive: true });
    } catch (error) {
      console.error('create recording dir failed', error);
    }
    shell.openPath(target).catch(() => {});
    return { ok: true };
  });

  // 设置页进入 / 退出快捷键录制；录制期间暂停全局快捷键。
  ipcMain.handle('shot:recording', (event, kind) => {
    const shortcuts = getShortcuts();
    if (!senderIs(event, getPanelWindow()) || !shortcuts) return null;
    return shortcuts.setRecording(kind);
  });

  // 截图覆盖层拉取显示器元数据；抓屏在选区确认后才进行。
  ipcMain.handle('shot:capture-info', (event) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session) return null;
    const physical = screenshot.physicalSize(entry.display);
    const settings = getSettings();
    return {
      id: session.id,
      ...(session.initial && { initial: session.initial }),
      displayId: entry.display.id,
      displayBounds: entry.display.bounds,
      scaleFactor: entry.display.scaleFactor,
      width: physical.width,
      height: physical.height,
      prefs: {
        color: settings.shotColor,
        lineWidth: settings.shotLineWidth,
        mosaicSize: settings.shotMosaicSize,
        recordingSegmentMinutes: settings.recordingSegmentMinutes || 0,
        recordingShowMouse: settings.recordingShowMouse === true,
        recordingMouseEffect: settings.recordingMouseEffect === 'circle' ? 'circle' : 'ripple',
        recordingShowKeys: settings.recordingShowKeys === true,
        recordingResolution: settings.recordingResolution || 'source',
        recordingFps: settings.recordingFps || 30,
        recordingQuality: settings.recordingQuality || 'standard',
        ballMotionLevel: settings.ballExpressionEnabled ? settings.ballMotionLevel : null,
      },
      assistant: aiPublicState(),
    };
  });

  // 选区确认：抓取当前显示器并返回全屏帧与映射后的选区。
  ipcMain.handle('shot:choose', (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session) return { ok: false, reason: 'inactive' };
    return captureShotRegion(entry, session, payload && payload.rect);
  });

  // 实时选区层就绪，可以显示这块屏幕的覆盖层。
  ipcMain.on('shot:ready', (event) => {
    const entry = captureEntryForSender(event.sender);
    if (entry) showShotOverlay(entry);
  });

  // 覆盖层导出完成：复制 / 保存 / 贴图。
  ipcMain.handle('shot:complete', async (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    if (!entry || !getShotSession()) return { ok: false, reason: 'inactive' };
    const buffer = screenshot.toBuffer(payload && payload.buffer);
    if (!buffer || buffer.length < 8) return { ok: false, reason: 'empty' };
    const action = ['copy', 'save', 'pin'].includes(payload && payload.action)
      ? payload.action
      : 'copy';
    return finishShot(
      action,
      buffer,
      sanitizeShotAnchor(payload && payload.anchor),
      payload.layers
    );
  });

  // 截图 OCR：只识别当前覆盖层导出的画面，尺寸以 PNG 头为准，不信任渲染层。
  ipcMain.handle('shot:ocr', async (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session || session.finishing) {
      return { ok: false, reason: 'inactive' };
    }
    if (getOcrBusy()) return { ok: false, reason: 'busy' };
    const buffer = screenshot.toBuffer(payload && payload.buffer);
    if (!buffer) return { ok: false, reason: 'invalid' };
    const size = screenshot.pngSize(buffer);
    if (!size) return { ok: false, reason: 'invalid' };
    setOcrBusy(true);
    try {
      const result = await ocrService().recognizePng(buffer, size);
      // 识别期间用户可能已完成 / 取消截图，过期结果不再回传。
      if (getShotSession() !== session || session.finishing) {
        return { ok: false, reason: 'inactive' };
      }
      return result;
    } catch (error) {
      console.error('shot ocr failed', error);
      return { ok: false, reason: 'engine' };
    } finally {
      setOcrBusy(false);
    }
  });

  // 截图 Agent“看一看”：本地 OCR + 结构化标注 → 模型规划 → 返回候选动作。
  ipcMain.handle('shot:inspect', async (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session || session.finishing) {
      return { ok: false, reason: 'inactive', message: '截图已结束' };
    }
    if (getOcrBusy() || session.inspectingOcr) {
      return { ok: false, reason: 'busy', message: '正在识别中，请稍后再试' };
    }
    const aiStore = getAiStore();
    const aiClient = getAiClient();
    if (!aiStore || !aiClient) {
      return { ok: false, reason: 'config', message: 'AI 服务还没就绪' };
    }
    const runtime = aiStore.runtime();
    if (!runtime.config.enabled || !runtime.config.consent || !runtime.apiKey) {
      return {
        ok: false,
        reason: 'config',
        message: '请先在设置 → AI 助手中保存 API Key 并启用',
      };
    }
    const buffer = screenshot.toBuffer(payload && payload.buffer);
    const size = screenshot.pngSize(buffer);
    if (!buffer || !size) {
      return { ok: false, reason: 'invalid', message: '截图数据无效' };
    }

    if (session.inspectAbort) session.inspectAbort.abort();
    const seq = (Number(session.inspectSeq) || 0) + 1;
    const controller = new AbortController();
    session.inspectSeq = seq;
    session.inspectAbort = controller;
    session.inspectingOcr = true;
    session.agentActions = new Map();
    session.agentApplied = new Set();
    setOcrBusy(true);

    const prepared = shotAgent.prepareUserAnnotations(payload && payload.annotations);
    const hasFullscreen = Boolean(session.frame && session.frame.buffer);
    const includeFullscreen =
      runtime.config.includeFullscreen !== false &&
      payload.includeFullscreen !== false &&
      !prepared.hasMosaic &&
      hasFullscreen;
    const isCurrent = () =>
      getShotSession() === session &&
      !session.finishing &&
      session.inspectSeq === seq &&
      !controller.signal.aborted;

    const finishScan = getCompanion()?.beginScan('ai');
    if (finishScan) controller.signal.addEventListener('abort', finishScan, { once: true });
    try {
      let regionOcr = { ok: false, text: '', lineBoxes: [] };
      try {
        regionOcr = await ocrService().recognizePng(buffer, size);
      } catch {
        regionOcr = { ok: false, text: '', lineBoxes: [] };
      }
      if (!isCurrent()) {
        return { ok: false, reason: 'cancelled', message: '已取消' };
      }

      let fullscreenOcr = { ok: false, text: '' };
      if (includeFullscreen && session.frame) {
        try {
          fullscreenOcr = await ocrService().recognizePng(session.frame.buffer, {
            width: session.frame.width,
            height: session.frame.height,
          });
        } catch {
          fullscreenOcr = { ok: false, text: '' };
        }
      }
      if (!isCurrent()) {
        return { ok: false, reason: 'cancelled', message: '已取消' };
      }

      const now = Date.now();
      const context = shotAgentContext(now, runtime.config);
      const evidence = shotAgent.buildEvidence({
        now,
        window: session.foreground,
        annotations: payload.annotations,
        regionOcr: regionOcr && regionOcr.ok ? regionOcr : { text: '' },
        regionWidth: size.width,
        regionHeight: size.height,
        fullscreenOcr: fullscreenOcr && fullscreenOcr.ok ? fullscreenOcr : { text: '' },
        hasFullscreen,
        includeFullscreen,
        calendar: context.calendar,
        columns: context.columns,
        taskTags: context.tags,
        tasks: context.tasks,
        taskContextIncluded: context.tasksIncluded,
        workday: context.workday,
        workClock: context.workClock,
      });
      const hasVision = Boolean(runtime.config.visionModel);
      const model = hasVision ? runtime.config.visionModel : runtime.config.textModel;
      const regionImage = hasVision ? resizeImageDataUrl(buffer, 1800) : '';
      const fullscreenImage =
        hasVision && evidence.includeFullscreen && session.frame
          ? resizeImageDataUrl(session.frame.buffer, 1280)
          : '';
      const messages = shotAgent.buildMessages(evidence, {
        hasVision: Boolean(regionImage),
        regionImage,
        fullscreenImage,
      });
      const response = await aiClient.chat({
        baseUrl: runtime.config.baseUrl,
        apiKey: runtime.apiKey,
        model,
        messages,
        responseFormat: 'json',
        maxTokens: 2200,
        temperature: 0.1,
        signal: controller.signal,
      });
      if (!isCurrent()) {
        return { ok: false, reason: 'cancelled', message: '已取消' };
      }
      if (!response.ok) {
        return {
          ok: false,
          reason: response.reason,
          message: response.message || '模型分析失败',
        };
      }
      const result = shotAgent.validateWorkClockActions(
        shotAgent.validateActionsForContext(shotAgent.sanitizeAgentResult(response.data), {
          columns: context.columns,
          tasks: context.tasks,
          calendarEvents: context.calendar.events,
          calendarIncluded: context.calendar.included,
          today: context.workday.today,
          workClockAvailable: context.workClock.available,
          workClockTargets: context.workClock.targets,
        }),
        {
          now,
          targets: context.workClock.targets,
        }
      );
      session.agentContext = {
        columns: context.columns,
        tasks: context.tasks,
        calendarEvents: context.calendar.events,
        calendarIncluded: context.calendar.included,
        today: context.workday.today,
        workClockAvailable: context.workClock.available,
        workClockTargets: context.workClock.targets,
      };
      session.agentActions = new Map(result.actions.map((action) => [action.id, action]));
      return {
        ok: true,
        result: {
          ...result,
          includeFullscreen: evidence.includeFullscreen,
          visionUsed: Boolean(regionImage),
        },
      };
    } catch (error) {
      console.error('shot inspect failed', error && error.message ? error.message : error);
      return { ok: false, reason: 'failed', message: '分析失败，请稍后重试' };
    } finally {
      finishScan?.();
      setOcrBusy(false);
      if (getShotSession() === session && session.inspectSeq === seq) {
        session.inspectingOcr = false;
        session.inspectAbort = null;
      }
    }
  });

  // 关闭“看一看”面板时中止在途模型请求和 OCR，候选动作随旧结果一起作废。
  ipcMain.on('shot:inspect-cancel', (event) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session) return;
    const wasOcr = session.inspectingOcr;
    if (session.inspectAbort) {
      try {
        session.inspectAbort.abort();
      } catch {
        // 已结束的请求无需重复取消。
      }
    }
    if (wasOcr) abortOcr();
    session.agentActions = new Map();
    session.agentApplied = new Set();
    session.agentContext = null;
  });

  // 用户确认后执行“看一看”的候选动作；渲染层只能提交当前会话里的动作 ID。
  ipcMain.handle('shot:apply-action', (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session || session.finishing) {
      return { ok: false, reason: 'inactive', message: '截图已结束' };
    }
    const resolved = resolveShotAgentAction(session, payload);
    if (!resolved.ok) return resolved;
    session.agentActions.set(resolved.id, resolved.action);
    return applyShotAgentAction(session, resolved.action);
  });

  // 编辑日历动作时只做参数校验和冲突预览，不执行、不写入数据库。
  ipcMain.handle('shot:preview-action', (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    const session = getShotSession();
    if (!entry || !session || session.finishing) {
      return { ok: false, reason: 'inactive', message: '截图已结束' };
    }
    const resolved = resolveShotAgentAction(session, payload);
    if (!resolved.ok) return resolved;
    return { ok: true, action: resolved.action };
  });

  // 复制 OCR 结果文字：只接受截图覆盖层发来的纯文本。
  ipcMain.handle('shot:copy-text', (event, payload) => {
    const entry = captureEntryForSender(event.sender);
    if (!entry) return { ok: false, reason: 'inactive' };
    const text = typeof payload === 'string' ? payload : '';
    if (!text.trim() || text.length > 2000000) {
      return { ok: false, reason: 'text' };
    }
    return screenshot.copyText(text) ? { ok: true } : { ok: false, reason: 'clipboard' };
  });

  // 关闭识别面板时中止后台引擎，避免超时窗口内一直占用。
  ipcMain.on('shot:ocr-cancel', (event) => {
    if (!captureEntryForSender(event.sender)) return;
    abortOcr();
  });

  // Esc 或工具栏「取消」。
  ipcMain.on('shot:cancel', (event) => {
    if (!captureEntryForSender(event.sender)) return;
    cancelShot();
  });
}

module.exports = { registerShotIpc };
