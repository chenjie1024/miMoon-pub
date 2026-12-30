// 卸载控制器：安装模式与正常模式共用的 IPC 与执行逻辑。
// 卸载窗口只负责确认；真正的删除由应用退出后的隐藏脚本完成。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnUninstallScript } = require('./script.cjs');
const { readMarker } = require('../installer/marker.cjs');
const { directorySize, formatBytes } = require('../installer/target.cjs');
const { shortcutPaths } = require('../installer/shortcuts.cjs');
const { UNINSTALL_KEY, removeUninstallEntry } = require('../installer/registry.cjs');
const { MENU_KEY } = require('../explorer-menu.cjs');
const paths = require('../runtime/paths.cjs');

// 读取卸载窗口需要的状态。
function readUninstallState(markerPath) {
  const marker = readMarker(markerPath);
  const installed =
    Boolean(marker) &&
    marker.mode === 'installed' &&
    fs.existsSync(path.join(marker.installDir, 'miMoon.exe'));
  const installSize = installed ? directorySize(marker.installDir).bytes : 0;
  const dataSize = directorySize(paths.appDataDir()).bytes;
  return {
    version: installed ? marker.version : '',
    installDir: installed ? marker.installDir : '',
    installSize,
    installSizeText: formatBytes(installSize),
    dataSize,
    dataSizeText: formatBytes(dataSize),
    mode: marker ? marker.mode : 'none',
    canUninstall: installed,
  };
}

// 等待文件出现；用于确认卸载助手真的启动，而不是只 spawn 成功。
function waitForFile(filePath, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (fs.existsSync(filePath)) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 100);
  });
}

// 创建控制器；register 只执行一次，getWindow 每次返回当前卸载窗口。
function createUninstallController(options = {}) {
  const app = options.app;
  const ipcMain = options.ipcMain;
  const getWindow = options.getWindow;
  const markerPath = options.markerPath || paths.installMarkerPath();
  let registered = false;
  let started = false;

  function fromWindow(event) {
    const win = getWindow && getWindow();
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
  }

  function register() {
    if (registered) return;
    registered = true;

    ipcMain.handle('uninstall:get-state', (event) => {
      if (!fromWindow(event)) return null;
      return { ...readUninstallState(markerPath), started };
    });

    ipcMain.handle('uninstall:start', async (event, payload) => {
      if (!fromWindow(event)) return { ok: false, code: 'forbidden' };
      if (started) return { ok: false, code: 'busy' };
      const state = readUninstallState(markerPath);
      if (!state.canUninstall) {
        return { ok: false, code: 'not-installed', message: '没有找到可卸载的 miMoon 安装' };
      }

      const marker = readMarker(markerPath);
      const deleteData = Boolean(payload && payload.deleteData);
      const links = shortcutPaths();
      // 日志与结果放在临时目录，避免被“删除更新缓存”一起清掉。
      const logDir = path.join(os.tmpdir(), 'miMoon-uninstall');
      const readyPath = path.join(logDir, 'uninstall-ready.txt');
      try {
        fs.mkdirSync(logDir, { recursive: true });
      } catch {
        // 日志目录创建失败不影响卸载。
      }
      try {
        fs.unlinkSync(readyPath);
      } catch {
        // 没有旧 ready 文件。
      }

      try {
        app.setLoginItemSettings({ openAtLogin: false });
      } catch {
        // 忽略登录项读取失败。
      }

      try {
        await spawnUninstallScript({
          MIMOON_UNINSTALL_PID: String(process.pid),
          MIMOON_UNINSTALL_DIR: marker.installDir,
          MIMOON_UNINSTALL_MARKER: markerPath,
          MIMOON_UNINSTALL_DATA_DIR: paths.appDataDir(),
          MIMOON_UNINSTALL_LOCAL_DIR: paths.localDataDir(),
          MIMOON_UNINSTALL_DELETE_DATA: deleteData ? '1' : '0',
          MIMOON_UNINSTALL_DESKTOP_LINK: links.desktop,
          MIMOON_UNINSTALL_START_LINK: links.startMenu,
          MIMOON_UNINSTALL_REG_KEY: UNINSTALL_KEY,
          MIMOON_UNINSTALL_EXPLORER_KEY: MENU_KEY,
          MIMOON_UNINSTALL_RESULT: path.join(logDir, 'uninstall-result.json'),
          MIMOON_UNINSTALL_LOG: path.join(logDir, 'uninstall.log'),
          MIMOON_UNINSTALL_READY: readyPath,
        });
      } catch (error) {
        return { ok: false, code: 'spawn-failed', message: error.message };
      }

      // 助手要经过 cmd → PowerShell 两次冷启动，实测 1~5 秒；等待过短会把"正在启动"
      // 误判成"没有启动"，用户点了重试反而让两个助手同时删文件。
      const ready = await waitForFile(readyPath, 20000);
      if (!ready) {
        return {
          ok: false,
          code: 'helper-failed',
          message: '卸载助手没有启动，程序未删除；请重试或查看 %TEMP%\\miMoon-uninstall\\uninstall.log',
        };
      }

      started = true;
      // 应用侧兜底删除注册表；脚本随后还会再删一次。
      setTimeout(() => {
        try {
          removeUninstallEntry();
        } catch {
          // 忽略。
        }
        app.quit();
      }, 300);
      return { ok: true };
    });

    ipcMain.handle('uninstall:cancel', (event) => {
      if (!fromWindow(event)) return { ok: false };
      return { ok: true };
    });

    ipcMain.handle('uninstall:close', (event) => {
      if (!fromWindow(event)) return { ok: false };
      if (started) return { ok: false, code: 'busy' };
      app.quit();
      return { ok: true };
    });
  }

  return {
    register,
    readState: () => readUninstallState(markerPath),
  };
}

module.exports = {
  createUninstallController,
  readUninstallState,
};
