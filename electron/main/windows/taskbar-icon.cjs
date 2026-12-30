// Windows 任务栏图标：工作台 / 小组件等会出现在任务栏的窗口统一使用 miMoon 应用图标。
// 仅传 BrowserWindow.icon 时，Windows 仍可能使用 electron.exe 的默认图标；
// 这里用 setAppDetails 显式给任务栏按钮指定 ico，并在打包态把 asar 内的图标复制到可读目录。

const fs = require('fs');
const path = require('path');
const { app, nativeImage } = require('electron');
const { APP_USER_MODEL_ID } = require('../services/taskbar-identity.cjs');

const RELAUNCH_NAME = 'miMoon';
let cachedIconPath = '';

// 取得 Windows Shell 可读取的 ico 路径；打包后图标在 asar 内，先复制到 userData。
function shellIconPath(source) {
  if (cachedIconPath) return cachedIconPath;
  if (!app.isPackaged) {
    cachedIconPath = source;
    return cachedIconPath;
  }
  const target = path.join(app.getPath('userData'), 'app-icon.ico');
  try {
    const stat = fs.statSync(source);
    let copy = true;
    try {
      copy = fs.statSync(target).size !== stat.size;
    } catch {
      copy = true;
    }
    if (copy) fs.copyFileSync(source, target);
    cachedIconPath = target;
  } catch {
    // 复制失败时退回当前 exe 的图标（打包态 exe 已带应用图标）。
    cachedIconPath = process.execPath;
  }
  return cachedIconPath;
}

// 给窗口的任务栏按钮设置应用图标与重新启动信息；非 Windows 直接跳过。
function applyTaskbarIcon(win, icon) {
  if (process.platform !== 'win32' || !win || win.isDestroyed()) return;
  const source = String(icon || '').trim();
  if (!source) return;

  try {
    const image = nativeImage.createFromPath(source);
    if (!image.isEmpty()) win.setIcon(image);
  } catch (error) {
    console.error('set window icon failed', error);
  }

  // 任务栏分组身份取决于 AppUserModelID 对应的开始菜单快捷方式；
  // 带图标的快捷方式由 services/taskbar-identity.cjs 在开发态启动时补建，
  // 打包态的 miMoon.lnk 本身已带应用图标。
  try {
    win.setAppDetails({
      appId: APP_USER_MODEL_ID,
      appIconPath: shellIconPath(source),
      appIconIndex: 0,
      relaunchCommand: app.isPackaged
        ? process.execPath
        : `${process.execPath} "${path.resolve(__dirname, '..', '..', '..')}"`,
      relaunchDisplayName: RELAUNCH_NAME,
    });
  } catch (error) {
    console.error('set taskbar icon failed', error);
  }
}

module.exports = { applyTaskbarIcon };
