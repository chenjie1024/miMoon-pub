// 启动模式判定：安装、卸载、安装预览或正常模式。
// 必须在 app.requestSingleInstanceLock() 之前调用；安装模式需要绕过单实例锁，
// 否则安装完成后启动的新实例会被安装器占用的锁挡住。

const path = require('path');
const { installMarkerPath } = require('./paths.cjs');
const { readMarker } = require('../installer/marker.cjs');

// Windows 路径比较忽略大小写与末尾分隔符。
function samePath(left, right) {
  if (!left || !right) return false;
  const normalize = (value) =>
    path
      .resolve(String(value))
      .replace(/[\\/]+$/, '')
      .toLowerCase();
  return normalize(left) === normalize(right);
}

// 根据命令行、打包状态、exe 位置与安装标记判定启动模式。
function resolveStartupMode(options = {}) {
  const argv = Array.isArray(options.argv) ? options.argv.map(String) : [];
  const isPackaged = Boolean(options.isPackaged);
  const exePath = options.exePath || process.execPath;
  const markerPath = options.markerPath || installMarkerPath();
  const marker = readMarker(markerPath);
  const exeDir = path.dirname(exePath);

  if (argv.includes('--uninstall')) {
    return { mode: 'uninstall', reason: 'flag', marker, exeDir };
  }
  if (argv.includes('--preview-setup')) {
    return { mode: 'setup-preview', reason: 'flag', marker, exeDir };
  }
  if (argv.includes('--setup')) {
    return { mode: 'setup', reason: 'flag', marker, exeDir };
  }
  if (!isPackaged) {
    return { mode: 'normal', reason: 'dev', marker, exeDir };
  }
  if (argv.includes('--skip-setup')) {
    return { mode: 'normal', reason: 'skip-setup', marker, exeDir };
  }
  if (marker && samePath(marker.installDir, exeDir)) {
    return { mode: 'normal', reason: 'installed', marker, exeDir };
  }
  return {
    mode: 'setup',
    reason: marker ? 'install-dir-moved' : 'first-run',
    marker,
    exeDir,
  };
}

module.exports = {
  samePath,
  resolveStartupMode,
};
