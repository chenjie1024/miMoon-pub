const fs = require('node:fs/promises');
const path = require('node:path');
const { desktopCapturer, globalShortcut, session, shell, screen } = require('electron');
const { createRecording } = require('../services/screen-recorder.cjs');
const { labelForKeyPulse } = require('../services/key-labels.cjs');
const {
  recordingPath,
  listRecordings,
  renameRecording,
  removeRecording,
} = require('../services/recording-library.cjs');

function registerRecording(
  ipcMain,
  {
    captureEntryForSender,
    current,
    foreground,
    shotSaveDir,
    recordingSaveDir,
    screenshot,
    startShot,
    panel,
  }
) {
  const { sanitizeShotRect, physicalSize } = screenshot;
  // 老测试与旧调用只传了 shotSaveDir；优先用录屏自己的保存目录。
  const saveDirectory = typeof recordingSaveDir === 'function' ? recordingSaveDir : shotSaveDir;
  let live;
  // 仅给发起采集的主 frame 一次性授权，其他页面和子 frame 无法取流。
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (
      !live?.source ||
      !request.videoRequested ||
      !request.frame ||
      live.entry.win.isDestroyed() ||
      request.frame !== live.entry.win.webContents.mainFrame
    ) {
      callback(null);
      return;
    }
    const video = live.source;
    live.source = null;
    callback(request.audioRequested && live.audio ? { video, audio: 'loopback' } : { video });
  });

  function showScrollPreview(rect) {
    const { win, display } = live.entry;
    // 全屏透明窗口即使裁掉命中区域，仍可能占用前台。让原应用直接处理滚轮和拖动。
    const first = !live.controls;
    if (first) {
      win.hide();
      win.setFocusable(false);
    }
    win.setBounds({ ...rect, x: display.bounds.x + rect.x, y: display.bounds.y + rect.y });
    live.controls = rect;
    if (!first) return;
    win.showInactive();
    if (!globalShortcut.isRegistered('Escape')) {
      live.escape = globalShortcut.register('Escape', () => {
        if (!win.isDestroyed()) win.webContents.send('shot:action', 'cancel-scroll');
      });
    }
  }

  function dispose(restoreEditor = false) {
    const previous = live;
    live = null;
    if (!previous) return;
    const { win, display } = previous.entry;
    if (previous.escape) globalShortcut.unregister('Escape');
    if (!win.isDestroyed()) {
      if (previous.mode !== 'scroll') win.setShape([]);
      else if (restoreEditor && previous.controls) {
        win.setBounds(display.bounds);
        win.setFocusable(true);
        win.focus();
      }
    }
    const files = previous.files?.length ? previous.files : previous.file ? [previous.file] : [];
    for (const file of files)
      file.dispose().catch((error) => console.error('recording cleanup failed', error));
  }

  // 分段与批量保存都用同一个时间戳做前缀；同名时沿用截图的 -1/-2 规则。
  async function availableRecordingName(directory, filename) {
    let candidate = filename;
    for (let index = 1; index <= 999; index += 1) {
      try {
        await fs.access(path.join(directory, candidate));
      } catch {
        return candidate;
      }
      candidate = filename.replace(/\.webm$/i, `-${index}.webm`);
    }
    throw Error('无法生成录屏文件名');
  }

  ipcMain.handle('recording:windows', async (event) => {
    if (!captureEntryForSender(event.sender)) return [];
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 168, height: 100 },
    });
    return sources
      .filter((s) => s.name && !s.name.startsWith('miMoon 截图'))
      .map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.toDataURL() }));
  });

  ipcMain.handle('recording:prepare', async (event, options) => {
    const entry = captureEntryForSender(event.sender);
    if (!entry || live || !['video', 'steps', 'scroll'].includes(options?.mode)) return false;
    const shot = current();
    const windowId = options.mode === 'video' && options.windowId;
    const sources = await desktopCapturer.getSources({
      types: [windowId ? 'window' : 'screen'],
      thumbnailSize: { width: 0, height: 0 },
    });
    const source = sources.find((item) =>
      windowId ? item.id === windowId : item.display_id === String(entry.display.id)
    );
    if (!source || current() !== shot || live) return false;
    const file = options.mode === 'video' ? createRecording(saveDirectory()) : null;
    if (file) await file.begin();
    if (current() !== shot || live) {
      await file?.dispose();
      return false;
    }
    shot.frame = null;
    for (const other of shot.overlays.values()) {
      if (other === entry) continue;
      other.closed = true;
      other.win.destroy();
      shot.overlays.delete(other.display.id);
    }
    live = {
      entry,
      file,
      files: file ? [file] : [],
      mode: options.mode,
      source,
      audio: Boolean(file && options.audio),
      input:
        options.mode === 'video'
          ? {
              mouse: ['circle', 'ripple'].includes(options.mouseEffect) ? options.mouseEffect : '',
              keys: options.showKeys === true,
            }
          : null,
    };
    return true;
  });

  ipcMain.handle('recording:control', async (event, action, data) => {
    const entry = captureEntryForSender(event.sender);
    if (!entry) return false;
    // 面板设置阶段（尚未点开始）也必须能把窗口收成可见控件大小；
    // 否则全屏透明覆盖层会挡住整个桌面，用户看起来像界面卡死。
    if (action === 'shape') {
      if (live && live.entry !== entry) return false;
      const { width, height } = entry.display.bounds;
      const items = Array.isArray(data) ? data : data ? [data] : [];
      // 面板 + 选区高亮环的细条（3px 边框）与标签都是可交互区域，
      // 每块都夹到屏幕内；兼容旧调用传入的单个矩形/null。
      const rects = items
        .slice(0, 24)
        .map((item) => sanitizeShotRect(item, width, height, 1))
        .filter(Boolean);
      if (live?.mode === 'scroll') {
        if (!rects.length) return false;
        showScrollPreview(rects[0]);
        return true;
      }
      if (live) live.controls = rects[0] || null;
      entry.win.setShape(rects);
      if (!rects.length) entry.win.focus();
      return true;
    }
    if (!live || entry !== live.entry) return false;
    if (action === 'dispose') {
      dispose(true);
      return true;
    }
    // 录屏工具箱的截图：直接落盘，不影响当前录制文件。
    if (action === 'screenshot') {
      if (live.mode !== 'video') return { ok: false, error: '无权限' };
      const bytes = Buffer.isBuffer(data)
        ? data
        : data instanceof Uint8Array
          ? Buffer.from(data)
          : null;
      if (!bytes || bytes.length < 8 || bytes.length > 100 * 1024 * 1024) {
        return { ok: false, error: '截图数据无效' };
      }
      if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
        return { ok: false, error: '截图数据无效' };
      }
      try {
        const file = screenshot.savePng(bytes, saveDirectory());
        live.shots = live.shots || [];
        live.shots.push(file);
        return { ok: true, path: file };
      } catch (error) {
        console.error('recording screenshot failed', error);
        return { ok: false, error: '截图保存失败' };
      }
    }
    if (!live.file) return false;
    if (action === 'append') return live.file.append(data);
    if (action === 'finish') return live.file.finish();
    // 分段录屏：前一段 finish 之后换用新的临时文件，录制不中断；
    // 所有分段留在 live.files，最后统一保存。
    if (action === 'segment') {
      if (live.mode !== 'video') return false;
      const session = live;
      const file = createRecording(saveDirectory());
      await file.begin();
      if (live !== session) {
        await file.dispose();
        return false;
      }
      session.file = file;
      session.files.push(file);
      return true;
    }
    if (action === 'save') {
      if (live.savedPaths?.length) {
        if (data) shell.showItemInFolder(live.savedPaths[0]);
        return live.savedPaths;
      }
      const directory = saveDirectory();
      const stamp = Date.now();
      const count = live.files.length;
      const savedPaths = [];
      for (let index = 0; index < count; index += 1) {
        const base = count > 1 ? `miMoon_${stamp}_${index + 1}.webm` : `miMoon_${stamp}.webm`;
        const name = await availableRecordingName(directory, base);
        savedPaths.push(await live.files[index].save(name));
      }
      live.savedPaths = savedPaths;
      if (data && savedPaths.length) shell.showItemInFolder(savedPaths[0]);
      return savedPaths;
    }
    return false;
  });

  function pointer(event) {
    if (!live || !live.controls || event.phase !== 'down') return;
    const recordingMouse = live.mode === 'video' && live.input?.mouse;
    if (live.mode !== 'steps' && !recordingMouse) return;
    if (live.mode === 'video' && event.type !== 'left' && event.type !== 'right') return;
    const { entry, controls } = live;
    const { bounds } = entry.display;
    const pt = screen.screenToDipPoint({ x: event.x, y: event.y });
    const x = pt.x - bounds.x;
    const y = pt.y - bounds.y;
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height || entry.win.isDestroyed())
      return;
    if (
      x >= controls.x &&
      x < controls.x + controls.width &&
      y >= controls.y &&
      y < controls.y + controls.height
    )
      return;
    const size = physicalSize(entry.display);
    const x2 = Math.round((x * size.width) / bounds.width);
    const y2 = Math.round((y * size.height) / bounds.height);
    if (recordingMouse) {
      entry.win.webContents.send('recording:input', { kind: 'click', x: x2, y: y2 });
      return;
    }
    entry.win.webContents.send('recording:pointer', {
      type: event.type,
      app: foreground()?.name || '',
      title: foreground()?.title || '',
      x: x2,
      y: y2,
    });
  }
  // 与小球使用同一套单键和组合键标签。
  function key(payload) {
    if (!live || live.mode !== 'video' || !live.input?.keys || live.entry.win.isDestroyed())
      return false;
    const label = labelForKeyPulse(payload);
    if (!label) return false;
    live.entry.win.webContents.send('recording:input', { kind: 'key', label });
    return true;
  }
  // 全局快捷键的暂停/继续与停止：只转发给正在录屏的覆盖层。
  function command(name) {
    if (!live || live.mode !== 'video' || live.entry.win.isDestroyed()) return false;
    if (name !== 'toggle' && name !== 'stop') return false;
    live.entry.win.webContents.send('recording:command', name);
    return true;
  }

  // 录屏列表：只允许截图覆盖层读写保存目录，文件名在服务层清洗且禁止目录穿越。
  ipcMain.handle('recording:library', async (event, action, payload) => {
    if (!captureEntryForSender(event.sender))
      return action === 'list' ? [] : { ok: false, error: '无权限' };
    try {
      const directory = saveDirectory();
      if (action === 'list') return await listRecordings(directory);
      if (action === 'rename')
        return await renameRecording(directory, payload?.name, payload?.nextName);
      if (action === 'remove') return await removeRecording(directory, payload?.name);
      if (action === 'export-save') {
        const source = recordingPath(directory, payload?.name);
        const format = ['mp4', 'webm', 'mkv'].includes(payload?.format) ? payload.format : '';
        const bytes = Buffer.isBuffer(payload?.bytes)
          ? payload.bytes
          : payload?.bytes instanceof Uint8Array
            ? Buffer.from(payload.bytes)
            : null;
        if (!source || !format || !bytes || !bytes.length || bytes.length > 512 * 1024 * 1024) {
          return { ok: false, error: '导出数据无效' };
        }
        const base = path.basename(source).replace(/\.webm$/i, '');
        let name = `${base}.${format}`;
        let target = path.join(directory, name);
        for (let index = 1; index < 1000; index += 1) {
          try {
            await fs.access(target);
            name = `${base}-${index}.${format}`;
            target = path.join(directory, name);
          } catch {
            break;
          }
        }
        try {
          await fs.writeFile(target, bytes);
          return { ok: true, name, path: target };
        } catch (error) {
          console.error('recording export save failed', error);
          return { ok: false, error: '导出保存失败，请检查保存目录' };
        }
      }
      if (action === 'reveal') {
        const target = recordingPath(directory, payload?.name);
        if (!target) return { ok: false, error: '文件名无效' };
        try {
          await fs.access(target);
        } catch {
          return { ok: false, error: '录屏文件不存在' };
        }
        shell.showItemInFolder(target);
        return { ok: true };
      }
    } catch (error) {
      console.error('recording library failed', error);
      return { ok: false, error: '操作失败，请检查保存目录' };
    }
    return { ok: false, error: '未知操作' };
  });

  // 设置页按钮进入录屏列表：和截图历史一样走一次新的截图会话。
  ipcMain.handle('recording:library-open', (event) => {
    if (typeof panel !== 'function' || typeof startShot !== 'function') return false;
    if (event.sender !== panel()?.webContents) return false;
    return startShot({ recordings: true });
  });

  return { dispose, pointer, key, command };
}
module.exports = { registerRecording };
