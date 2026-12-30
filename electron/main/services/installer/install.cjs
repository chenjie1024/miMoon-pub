// 安装编排：校验目录 → 复制到同盘暂存 → 切换目录 → 启动验证 → 写入快捷方式/卸载信息。
// 安装器本身运行在解压目录里，不在目标目录内，因此可以直接改名切换。

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const targetService = require('./target.cjs');
const copyService = require('./copy.cjs');
const statementService = require('./statement.cjs');
const shortcutService = require('./shortcuts.cjs');
const registry = require('./registry.cjs');
const markerService = require('./marker.cjs');
const healthService = require('./health.cjs');
const processes = require('./processes.cjs');
const migrate = require('./migrate.cjs');
const paths = require('../runtime/paths.cjs');

// 统一的安装错误：带稳定错误码，界面据此给出不同操作。
function installError(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

// 安装流程自身的错误码：这些已经是翻译好的结果，不再重新分类。
const INSTALL_CODES = new Set([
  'invalid-target',
  'empty',
  'relative',
  'invalid-path',
  'path-too-long',
  'root',
  'appdata',
  'cachedir',
  'nested',
  'not-directory',
  'no-drive',
  'need-admin',
  'not-writable',
  'read-only',
  'no-space',
  'target-locked',
  'app-running',
  'invalid-payload',
  'missing-exe',
  'launch-failed',
  'swap-failed',
  'cancelled',
  'copy-failed',
]);

// 把复制 / 改名阶段抛出的底层 fs 错误翻译成安装错误码，界面据此给出不同操作。
// 非文件系统错误（例如逻辑异常）保持原样，避免被误报成“没有写入权限”。
function toInstallError(error, dir) {
  if (error && INSTALL_CODES.has(error.code)) return error;
  const fileSystemError = Boolean(error && (error.syscall || error.errno !== undefined));
  if (!fileSystemError) return error;
  const info = targetService.classifyFsError(error, dir);
  return installError(info.code, info.message, {
    hint: info.hint || '',
    cause: (error && error.message) || '',
  });
}

// 汇报进度；百分比限制在 0–100。
function report(onProgress, step, percent, detail = '') {
  if (typeof onProgress !== 'function') return;
  onProgress({
    step,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    detail,
  });
}

// 确认暂存目录里确实是一份可运行的 miMoon。
// app.asar 用 original-fs 检查，避免 Electron 的 asar 缓存打开文件、导致目录改名失败。
let rawFs = null;
try {
  rawFs = require('original-fs');
} catch {
  rawFs = null;
}

function existsRaw(file) {
  return (rawFs || fs).existsSync(file);
}

function verifyPayload(dir) {
  const exe = path.join(dir, 'miMoon.exe');
  const asar = path.join(dir, 'resources', 'app.asar');
  if (!fs.existsSync(exe) || !existsRaw(asar)) {
    throw installError('invalid-payload', '更新包缺少 miMoon.exe 或 resources/app.asar');
  }
}

// 同步等待少量时间，用于目录改名重试。
function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // 保持同步流程，避免在安装向导里引入异步重试状态。
  }
}

// 目录改名重试：杀软/资源管理器偶尔会短暂占用目录（Defender 扫描大文件时尤其明显）。
function renameWithRetry(from, to, retries = 40) {
  let lastError = null;
  for (let index = 0; index <= retries; index += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      lastError = error;
      if (index < retries) sleepSync(300);
    }
  }
  throw lastError;
}

// 安装完成后的收尾：安装标记、快捷方式、卸载信息、旧 NSIS 清理。
function finalizeInstall(options) {
  const targetDir = options.targetDir;
  const exePath = path.join(targetDir, 'miMoon.exe');
  const now = new Date().toISOString();
  const size =
    Number(options.size) > 0 ? Number(options.size) : targetService.directorySize(targetDir).bytes;
  const warnings = [];

  const marker = markerService.writeMarker(paths.installMarkerPath(), {
    mode: 'installed',
    installDir: targetDir,
    version: options.version,
    installedAt: now,
    statementAcceptedAt: options.statementAcceptedAt || now,
    shortcuts: {
      desktop: Boolean(options.desktopShortcut),
      startMenu: Boolean(options.startMenuShortcut),
    },
  });

  const shortcutResult = shortcutService.createShortcuts({
    exePath,
    installDir: targetDir,
    desktop: options.desktopShortcut,
    startMenu: options.startMenuShortcut,
  });
  if (options.desktopShortcut && !shortcutResult.desktop) {
    warnings.push('桌面快捷方式创建失败');
  }
  if (options.startMenuShortcut && !shortcutResult.startMenu) {
    warnings.push('开始菜单快捷方式创建失败');
  }

  const registryOk = registry.writeUninstallEntry({
    exePath,
    installDir: targetDir,
    version: options.version,
    estimatedSize: size,
  });
  if (!registryOk) warnings.push('卸载信息写入失败，应用和功能里可能看不到 miMoon');

  const cleanup = migrate.cleanupLegacy(targetDir, options.legacy);
  if (cleanup.failed.length) warnings.push('旧版卸载信息未能完全清理');

  return {
    marker,
    shortcutResult,
    registryOk,
    cleanup,
    size,
    warnings,
  };
}

// 启动安装好的 miMoon；--skip-setup 用来在安装标记写入前跳过首次安装引导。
function launchInstalled(targetDir) {
  const exePath = path.join(targetDir, 'miMoon.exe');
  if (!fs.existsSync(exePath)) {
    throw installError('missing-exe', '安装目录里找不到 miMoon.exe');
  }
  const child = spawn(exePath, ['--skip-setup'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
  return child;
}

// 执行安装。
// options: { sourceDir, targetDir, version, desktopShortcut, startMenuShortcut, legacy }
// 返回 { targetDir, size, warnings, repaired } 或抛出带 code 的错误。
async function installApp(options = {}) {
  const sourceDir = path.resolve(options.sourceDir || path.dirname(process.execPath));
  const targetDir = path.resolve(options.targetDir || '');
  const version = String(options.version || '0.0.0');
  const onProgress = options.onProgress;
  const shouldCancel = options.shouldCancel;

  const validation = targetService.validateInstallDir(targetDir, { sourceDir });
  if (!validation.ok) {
    throw installError(validation.code || 'invalid-target', validation.message, {
      hint: validation.hint || '',
    });
  }
  const resolvedTarget = validation.dir;
  const samePath = targetService.isSamePath(sourceDir, resolvedTarget);
  const legacy = options.legacy || migrate.detectLegacy(resolvedTarget);

  report(onProgress, 'prepare', 2, '检查安装目录');

  if (!samePath) {
    const running = processes.processesInDirectory(resolvedTarget, { sourceDir });
    if (running.length) {
      throw installError('app-running', 'miMoon 正在运行，请先退出后再安装', {
        processes: running,
      });
    }
    const sourceBytes = targetService.directorySize(sourceDir).bytes;
    const free = targetService.freeSpace(resolvedTarget);
    if (Number.isFinite(free) && free > 0 && free < sourceBytes + 64 * 1024 * 1024) {
      throw installError('no-space', '磁盘剩余空间不足，请清理后重试', {
        hint: '请清理磁盘，或换一个剩余空间更大的安装位置。',
      });
    }
  }

  // 用户直接把解压目录当作安装目录：只需要收尾，不复制、不切换。
  if (samePath) {
    report(onProgress, 'copy', 40, '使用当前目录');
    statementService.writeStatement(resolvedTarget);
    report(onProgress, 'finalize', 80, '写入快捷方式与卸载信息');
    const result = finalizeInstall({
      targetDir: resolvedTarget,
      version,
      size: targetService.directorySize(resolvedTarget).bytes,
      desktopShortcut: options.desktopShortcut,
      startMenuShortcut: options.startMenuShortcut,
      statementAcceptedAt: options.statementAcceptedAt,
      legacy,
    });
    report(onProgress, 'done', 100, '安装完成');
    return { ok: true, targetDir: resolvedTarget, repaired: true, ...result };
  }

  const staging = `${resolvedTarget}.install-${Date.now()}`;
  copyService.removeDirectory(staging);
  let copiedBytes = 0;

  try {
    report(onProgress, 'copy', 5, '复制程序文件');
    const copied = await copyService.copyDirectory(sourceDir, staging, {
      shouldCancel,
      onProgress: (ratio, relative) => {
        copiedBytes = Math.round((ratio || 0) * 100);
        report(
          onProgress,
          'copy',
          5 + (ratio || 0) * 72,
          relative ? `复制 ${relative}` : '复制程序文件'
        );
      },
    });
    copiedBytes = copied.bytes;

    statementService.writeStatement(staging);
    verifyPayload(staging);

    report(onProgress, 'swap', 80, '切换安装目录');
    const backup = `${resolvedTarget}.old-${Date.now()}`;
    if (fs.existsSync(resolvedTarget)) {
      try {
        renameWithRetry(resolvedTarget, backup);
      } catch (error) {
        throw installError('target-locked', `无法替换现有安装目录：${error.message}`, {
          cause: error.message,
          hint: '请关闭资源管理器窗口或占用该目录的程序后重试。',
        });
      }
    }

    try {
      renameWithRetry(staging, resolvedTarget);
    } catch (error) {
      if (fs.existsSync(backup)) {
        try {
          renameWithRetry(backup, resolvedTarget);
        } catch {
          // 回滚失败时保留 backup，供用户手工恢复。
        }
      }
      throw installError('swap-failed', `切换安装目录失败：${error.message}`, {
        cause: error.message,
        hint: '请关闭资源管理器窗口或占用该目录的程序后重试。',
      });
    }

    report(onProgress, 'launch', 88, '启动新版本进行验证');
    healthService.clearHealth();
    const child = launchInstalled(resolvedTarget);
    const health = await healthService.waitForHealth(version, 30000);

    if (!health) {
      try {
        processes.killPid(child.pid);
      } catch {
        // 进程可能已退出。
      }
      copyService.removeDirectory(resolvedTarget);
      if (fs.existsSync(backup)) {
        try {
          renameWithRetry(backup, resolvedTarget);
        } catch {
          // 保留 backup 供手工恢复。
        }
      }
      throw installError('launch-failed', '新版本启动验证失败，已尝试恢复旧版本');
    }

    report(onProgress, 'finalize', 95, '写入快捷方式与卸载信息');
    const result = finalizeInstall({
      targetDir: resolvedTarget,
      version,
      size: copiedBytes,
      desktopShortcut: options.desktopShortcut,
      startMenuShortcut: options.startMenuShortcut,
      statementAcceptedAt: options.statementAcceptedAt,
      legacy,
    });

    if (fs.existsSync(backup)) {
      copyService.removeDirectory(backup);
    }

    report(onProgress, 'done', 100, '安装完成');
    return { ok: true, targetDir: resolvedTarget, repaired: false, ...result };
  } catch (error) {
    copyService.removeDirectory(staging);
    throw toInstallError(error, resolvedTarget);
  }
}

module.exports = {
  installApp,
  finalizeInstall,
  launchInstalled,
  installError,
};
