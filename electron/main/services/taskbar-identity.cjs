// 任务栏身份（AppUserModelID）对应的开始菜单快捷方式。
// Windows 画任务栏按钮时，会拿窗口的 AUMID 去开始菜单找同 AUMID 的快捷方式，
// 用它的图标当按钮图标；找到的快捷方式没有图标时（例如早期只为了注册 AUMID
// 手写出来的 Electron.lnk），任务栏会退回 electron.exe 的默认原子图标。
// 开发态启动时补一条带应用图标的快捷方式，并清掉抢占同一 AUMID 却没有图标的旧快捷方式。

const fs = require('fs');
const path = require('path');

const APP_USER_MODEL_ID = 'com.xingxi.mimoon';
const DEV_SHORTCUT_NAME = 'miMoon 月伴（开发）.lnk';
const DEV_SHORTCUT_DESCRIPTION = 'miMoon 月伴（开发模式）';
// 早期修复任务栏 AUMID 时可能留下的通用快捷方式名（指向 electron.exe、没有图标）。
const LEGACY_SHORTCUT_NAMES = new Set(['electron.lnk']);

// 用户级开始菜单 Programs 目录；不需要管理员权限。
function startMenuPrograms(app) {
  const appData = process.env.APPDATA || app.getPath('appData');
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
}

// Windows 路径大小写不敏感，比较前统一小写。
function samePath(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

// 快捷方式是否带上了我们的应用图标。
function hasAppIcon(detail, iconPath) {
  const icon = String((detail && detail.icon) || '');
  return Boolean(icon) && samePath(icon, iconPath);
}

// 是否在抢 AUMID：同一个 AppUserModelID、指向开发用的 electron.exe，却没有应用图标。
// 这类快捷方式会让任务栏按钮画成 Electron 的原子图标。
function isHijackingShortcut({ linkPath, detail, electronPath, iconPath }) {
  if (!detail) return false;
  if (String(detail.appUserModelId || '').toLowerCase() !== APP_USER_MODEL_ID) return false;
  // 只处理指向开发用 electron.exe 的快捷方式，不碰已安装版的 miMoon.lnk。
  if (!samePath(detail.target, electronPath)) return false;
  if (LEGACY_SHORTCUT_NAMES.has(path.basename(String(linkPath || '')).toLowerCase())) return true;
  return !hasAppIcon(detail, iconPath);
}

// 纯逻辑：算出要删掉的抢占快捷方式；只有「没有别的可用快捷方式」时才补建开发快捷方式。
// 已安装版的 miMoon.lnk 本身就带应用图标，这种情况下不再往开始菜单里多塞一条开发项。
function planTaskbarShortcuts({ shortcuts, electronPath, iconPath, devShortcutPath, rootDir }) {
  const remove = [];
  let hasUsable = false;
  let hasDev = false;
  for (const item of shortcuts || []) {
    if (isHijackingShortcut({ ...item, electronPath, iconPath })) {
      remove.push(item.path);
      continue;
    }
    const detail = item.detail;
    if (!detail) continue;
    if (String(detail.appUserModelId || '').toLowerCase() !== APP_USER_MODEL_ID) continue;
    if (samePath(item.path, devShortcutPath)) {
      hasDev = true;
      continue;
    }
    if (String(detail.icon || '').trim()) hasUsable = true;
  }

  // 已有自己的开发快捷方式时每次重写（仓库目录、图标路径可能搬过家）。
  const write =
    hasDev || !hasUsable
      ? {
          path: devShortcutPath,
          detail: {
            target: electronPath,
            args: `"${rootDir}"`,
            cwd: rootDir,
            description: DEV_SHORTCUT_DESCRIPTION,
            icon: iconPath,
            iconIndex: 0,
            appUserModelId: APP_USER_MODEL_ID,
          },
        }
      : null;
  return { remove, write };
}

// 读取一条快捷方式；不是标准 .lnk 或读取失败时当作无关项。
function readShortcut(shell, linkPath) {
  try {
    return shell.readShortcutLink(linkPath);
  } catch {
    return null;
  }
}

// 开发态启动时修复任务栏身份；返回实际删除与写入结果，便于排查。
function ensureDevTaskbarShortcut({
  app,
  shell,
  rootDir,
  iconPath,
  electronPath = process.execPath,
  programsDir = '',
}) {
  const summary = { removed: [], written: false, error: '' };
  const directory = programsDir || startMenuPrograms(app);
  let names = [];
  try {
    names = fs
      .readdirSync(directory)
      .filter((name) => name.toLowerCase().endsWith('.lnk'));
  } catch (error) {
    summary.error = String((error && error.message) || error);
    return summary;
  }

  const shortcuts = names.map((name) => {
    const linkPath = path.join(directory, name);
    return { path: linkPath, detail: readShortcut(shell, linkPath) };
  });
  const plan = planTaskbarShortcuts({
    shortcuts,
    electronPath,
    iconPath,
    devShortcutPath: path.join(directory, DEV_SHORTCUT_NAME),
    rootDir,
  });

  // 先写好带图标的开发快捷方式，再清抢占项，避免中途出现没有可解析身份的空档。
  if (plan.write) {
    try {
      const operation = fs.existsSync(plan.write.path) ? 'update' : 'create';
      summary.written = Boolean(shell.writeShortcutLink(plan.write.path, operation, plan.write.detail));
    } catch (error) {
      summary.error = String((error && error.message) || error);
    }
  }

  for (const linkPath of plan.remove) {
    try {
      fs.unlinkSync(linkPath);
      summary.removed.push(linkPath);
    } catch {
      // 权限不足时保持原样，下次启动再试。
    }
  }
  return summary;
}

module.exports = {
  APP_USER_MODEL_ID,
  DEV_SHORTCUT_NAME,
  startMenuPrograms,
  hasAppIcon,
  isHijackingShortcut,
  planTaskbarShortcuts,
  ensureDevTaskbarShortcut,
};
