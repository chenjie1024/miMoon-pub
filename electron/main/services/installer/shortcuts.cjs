// 桌面与开始菜单快捷方式：使用 Electron 的 shell.writeShortcutLink，不依赖安装器。
// 快捷方式目标始终是安装目录里的 miMoon.exe；更新后路径不变，因此无需重建。

const fs = require('fs');
const path = require('path');
const { shell, app } = require('electron');

const APP_USER_MODEL_ID = 'com.xingxi.mimoon';
const SHORTCUT_NAME = 'miMoon.lnk';

// 开始菜单 Programs 目录。
function startMenuDirectory() {
  const appData = process.env.APPDATA || app.getPath('appData');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
}

// 两处快捷方式的完整路径。
function shortcutPaths() {
  return {
    desktop: path.join(app.getPath('desktop'), SHORTCUT_NAME),
    startMenu: path.join(startMenuDirectory(), SHORTCUT_NAME),
  };
}

// 创建或更新一个快捷方式。
function writeShortcut(linkPath, detail) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  const operation = fs.existsSync(linkPath) ? 'update' : 'create';
  try {
    return shell.writeShortcutLink(linkPath, operation, detail);
  } catch {
    return false;
  }
}

// 按用户选择创建快捷方式，返回实际创建结果。
function createShortcuts(options = {}) {
  const exePath = options.exePath || process.execPath;
  const installDir = options.installDir || path.dirname(exePath);
  const paths = shortcutPaths();
  const detail = {
    target: exePath,
    cwd: installDir,
    description: 'miMoon — 桌面悬浮 TODO 工作台',
    icon: exePath,
    iconIndex: 0,
    appUserModelId: APP_USER_MODEL_ID,
  };
  const result = { desktop: false, startMenu: false };
  if (options.desktop) {
    result.desktop = writeShortcut(paths.desktop, detail);
  }
  if (options.startMenu) {
    result.startMenu = writeShortcut(paths.startMenu, detail);
  }
  return result;
}

// 删除两处快捷方式；不存在时忽略。
function removeShortcuts() {
  const paths = shortcutPaths();
  for (const link of [paths.desktop, paths.startMenu]) {
    try {
      fs.unlinkSync(link);
    } catch {
      // 快捷方式不存在时无需处理。
    }
  }
}

module.exports = {
  APP_USER_MODEL_ID,
  SHORTCUT_NAME,
  shortcutPaths,
  createShortcuts,
  removeShortcuts,
};
