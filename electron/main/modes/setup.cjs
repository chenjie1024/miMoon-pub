// 安装模式：首次运行、安装目录被移动、--setup 与安装预览时启动。
// 该模式不初始化悬浮球、托盘、数据库与更新逻辑，只负责安装向导。

const fs = require('fs');
const path = require('path');
const { app, ipcMain, dialog } = require('electron');
const { createSetupWindow } = require('../windows/setup-window.cjs');
const { readMarker, writeMarker } = require('../services/installer/marker.cjs');
const {
  defaultInstallDir,
  validateInstallDir,
  freeSpace,
  formatBytes,
  listDrives,
} = require('../services/installer/target.cjs');
const { readStatement } = require('../services/installer/statement.cjs');
const { installApp } = require('../services/installer/install.cjs');
const { detectLegacy } = require('../services/installer/migrate.cjs');
const { killPid, listMiMoonProcesses } = require('../services/installer/processes.cjs');
const paths = require('../services/runtime/paths.cjs');

// 安装器只允许单开；用一个临时锁文件避免两个安装窗口同时改目录。
function acquireSetupLock() {
  const file = path.join(paths.stateDir(), 'setup.lock');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const fd = fs.openSync(file, 'wx');
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
    return () => {
      try {
        fs.unlinkSync(file);
      } catch {
        // 锁文件可能已被清理。
      }
    };
  } catch {
    try {
      const pid = Number(fs.readFileSync(file, 'utf8'));
      if (Number.isFinite(pid) && pid > 0) {
        const running = listMiMoonProcesses().some((item) => item.pid === pid);
        if (running) return null;
      }
      fs.unlinkSync(file);
      return acquireSetupLock();
    } catch {
      return () => {};
    }
  }
}

// 启动安装模式。
function start(context = {}) {
  const preload = context.preload;
  const indexPath = context.indexPath;
  const icon = context.icon;
  const preview = context.startup && context.startup.mode === 'setup-preview';
  const sourceDir = path.dirname(process.execPath);
  const releaseLock = acquireSetupLock();

  if (!releaseLock) {
    app.quit();
    return;
  }

  app.setName('miMoon');
  app.setAppUserModelId('com.xingxi.mimoon');
  // 安装器使用独立的 Chromium 配置目录，避免与正在运行的 miMoon 争用 userData。
  app.setPath('userData', path.join(paths.localDataDir(), 'setup-runtime'));

  // 隐藏自检入口：只在显式环境变量下启用，用于验证安装流程，不创建窗口。
  const selfTest = process.argv.find((arg) => arg.startsWith('--self-test-install='));
  if (selfTest && process.env.MIMOON_SELF_TEST === '1' && app.isPackaged) {
    const targetDir = selfTest.split('=').slice(1).join('=');
    app.whenReady().then(async () => {
      try {
        const result = await installApp({
          sourceDir,
          targetDir,
          version: app.getVersion(),
          desktopShortcut: false,
          startMenuShortcut: false,
          statementAcceptedAt: new Date().toISOString(),
          onProgress: (progress) => console.log('SELF_TEST_PROGRESS', JSON.stringify(progress)),
          shouldCancel: () => false,
        });
        console.log(
          'SELF_TEST_RESULT',
          JSON.stringify({
            ok: true,
            targetDir: result.targetDir,
            warnings: result.warnings || [],
            size: result.size,
          })
        );
      } catch (error) {
        console.log(
          'SELF_TEST_RESULT',
          JSON.stringify({
            ok: false,
            code: error.code || 'failed',
            message: error.message,
            cause: error.cause || '',
            processes: error.processes || [],
          })
        );
      }
      app.exit(0);
    });
    releaseLock();
    return;
  }

  let win = null;
  let installing = false;
  let cancelRequested = false;

  // 读取安装标记与当前目录状态，生成安装向导首屏需要的数据。
  function getState() {
    const marker = readMarker(paths.installMarkerPath());
    const legacy = preview
      ? { found: false, version: '', files: [], entries: [], relevantEntries: [] }
      : detectLegacy(marker && marker.mode === 'installed' ? marker.installDir : defaultInstallDir());
    const preferredDir =
      (marker && marker.mode === 'installed' && marker.installDir) ||
      (legacy.relevantEntries[0] && legacy.relevantEntries[0].installDir) ||
      defaultInstallDir();
    const free = freeSpace(preferredDir);
    return {
      preview,
      version: app.getVersion(),
      platform: process.platform,
      isPackaged: app.isPackaged,
      statement: readStatement(),
      defaultDir: defaultInstallDir(),
      installDir: preferredDir,
      sourceDir,
      marker,
      legacy: {
        found: Boolean(legacy.found),
        version: legacy.version || '',
        installDir: (legacy.relevantEntries[0] && legacy.relevantEntries[0].installDir) || '',
      },
      freeSpace: free,
      freeText: formatBytes(free || 0),
      mode: marker ? 'maintain' : 'first-run',
    };
  }

  // 只接受安装窗口自身发来的调用。
  function fromWindow(event) {
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
  }

  // 注册安装模式 IPC。
  function registerIpc() {
    ipcMain.handle('setup:get-state', (event) => {
      if (!fromWindow(event)) return null;
      return getState();
    });

    ipcMain.handle('setup:choose-dir', async (event) => {
      if (!fromWindow(event)) return null;
      const state = getState();
      const result = await dialog.showOpenDialog(win, {
        title: '选择 miMoon 安装位置',
        defaultPath: state.installDir || state.defaultDir,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (result.canceled || !result.filePaths.length) return null;
      return result.filePaths[0];
    });

    ipcMain.handle('setup:validate-dir', (event, dir) => {
      if (!fromWindow(event)) return null;
      const validation = validateInstallDir(dir, { sourceDir });
      // 校验失败时也把磁盘空间带回去，界面上的“可用空间”不会停在旧目录的数据上。
      const target = validation.dir || (typeof dir === 'string' ? dir.trim() : '');
      const free = validation.ok ? validation.free : target ? freeSpace(target) : null;
      return {
        ok: validation.ok,
        code: validation.code || '',
        message: validation.message || '',
        hint: validation.hint || '',
        dir: validation.dir || '',
        unknown: Boolean(validation.unknown),
        warnings: validation.warnings || [],
        free: Number.isFinite(free) ? free : null,
        freeText: formatBytes(free || 0),
      };
    });

    // 安装向导的“可用磁盘”列表：按需拉取，避免网络盘拖慢首屏。
    ipcMain.handle('setup:list-drives', (event) => {
      if (!fromWindow(event)) return [];
      return listDrives();
    });

    ipcMain.handle('setup:install', async (event, payload) => {
      if (!fromWindow(event)) return { ok: false, code: 'forbidden' };
      if (installing) return { ok: false, code: 'busy', message: '安装正在进行' };
      if (preview) return { ok: false, code: 'preview', message: '预览模式不会执行安装' };
      if (!app.isPackaged) {
        return { ok: false, code: 'dev', message: '开发模式不执行安装，请使用打包后的版本' };
      }
      if (!payload || !payload.accepted) {
        return { ok: false, code: 'statement', message: '请先阅读并同意使用声明' };
      }

      installing = true;
      cancelRequested = false;
      try {
        const result = await installApp({
          sourceDir,
          targetDir: payload.dir,
          version: app.getVersion(),
          desktopShortcut: Boolean(payload.desktopShortcut),
          startMenuShortcut: Boolean(payload.startMenuShortcut),
          statementAcceptedAt: new Date().toISOString(),
          onProgress: (progress) => {
            if (win && !win.isDestroyed()) {
              win.webContents.send('setup:progress', progress);
            }
          },
          shouldCancel: () => cancelRequested,
        });
        return {
          ok: true,
          targetDir: result.targetDir,
          repaired: Boolean(result.repaired),
          warnings: result.warnings || [],
          size: result.size || 0,
          shortcuts: result.shortcutResult || null,
        };
      } catch (error) {
        return {
          ok: false,
          code: error.code || 'failed',
          message: error.message || '安装失败',
          hint: error.hint || '',
          processes: error.processes || [],
        };
      } finally {
        installing = false;
        cancelRequested = false;
      }
    });

    ipcMain.handle('setup:cancel', (event) => {
      if (!fromWindow(event)) return false;
      cancelRequested = true;
      return true;
    });

    ipcMain.handle('setup:kill-running', (event, pids) => {
      if (!fromWindow(event)) return { ok: false };
      const running = new Set(listMiMoonProcesses().map((item) => item.pid));
      const list = Array.isArray(pids) ? pids.map(Number).filter((pid) => running.has(pid)) : [];
      list.forEach((pid) => {
        if (pid !== process.pid) killPid(pid);
      });
      return { ok: true, killed: list.length };
    });

    ipcMain.handle('setup:open-installed', (event) => {
      if (!fromWindow(event)) return { ok: false };
      const marker = readMarker(paths.installMarkerPath());
      if (!marker) return { ok: false, code: 'not-installed' };
      const exePath = path.join(marker.installDir, 'miMoon.exe');
      if (!fs.existsSync(exePath)) return { ok: false, code: 'missing' };
      const { spawn } = require('child_process');
      const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
      child.unref();
      app.quit();
      return { ok: true };
    });

    ipcMain.handle('setup:close', (event) => {
      if (!fromWindow(event)) return { ok: false };
      if (installing) return { ok: false, code: 'busy' };
      app.quit();
      return { ok: true };
    });
  }

  app.whenReady().then(() => {
    registerIpc();
    win = createSetupWindow({ preload, indexPath, icon });
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });
    win.on('close', (event) => {
      if (installing) {
        event.preventDefault();
        return;
      }
      releaseLock();
    });
    win.on('closed', () => {
      win = null;
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    releaseLock();
    app.quit();
  });

  app.on('will-quit', releaseLock);
}

module.exports = { start };
