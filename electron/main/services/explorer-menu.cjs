// Windows 资源管理器右键菜单：按用户写入 HKCU，无需管理员权限。
// 打包版键名 miMoonConvert；开发版使用 miMoonConvertDev + 「（开发）」标签，
// 避免覆盖已安装版本的菜单，并可通过 --user-data 指向开发数据目录。
// 命令只注册固定参数，不拼接用户输入；文件路径由 Explorer 以 "%1" 传入。

const { spawnSync } = require('child_process');
const path = require('path');

const MENU_KEY = 'HKCU\\Software\\Classes\\*\\shell\\miMoonConvert';
const DEV_MENU_KEY = 'HKCU\\Software\\Classes\\*\\shell\\miMoonConvertDev';
const MENU_LABEL = '用 miMoon 转换';
const DEV_MENU_LABEL = '用 miMoon 转换（开发）';

// 当前运行形态使用的注册表键与菜单文案。
function menuKey(isPackaged) {
  return isPackaged ? MENU_KEY : DEV_MENU_KEY;
}

function menuLabel(isPackaged) {
  return isPackaged ? MENU_LABEL : DEV_MENU_LABEL;
}

// 只接受绝对路径，并拒绝双引号/NUL，避免破坏命令字符串。
function absolutePath(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text || text.includes('"') || text.includes('\u0000')) return '';
  return path.isAbsolute(text) ? path.resolve(text) : '';
}

// 生成注册表 command 默认值：
// 打包版："miMoon.exe" --convert "%1"
// 开发版："electron.exe" "<app>" --user-data "<data>" --convert "%1"
function buildCommand(options = {}) {
  const exePath = absolutePath(options.exePath);
  if (!exePath) return '';
  const pieces = [`"${exePath}"`];
  if (options.isPackaged !== true) {
    const appPath = absolutePath(options.appPath);
    if (!appPath) return '';
    pieces.push(`"${appPath}"`);
    const userDataPath = absolutePath(options.userDataPath);
    if (userDataPath) pieces.push('--user-data', `"${userDataPath}"`);
  }
  pieces.push('--convert', '"%1"');
  return pieces.join(' ');
}

// 生成按顺序执行的 reg.exe 参数列表；测试可直接断言，不触碰真实注册表。
function registryCommands(options = {}) {
  const key = menuKey(options.isPackaged === true);
  const label = menuLabel(options.isPackaged === true);
  const command = buildCommand(options);
  if (!command) return [];
  const commands = [
    ['add', key, '/ve', '/t', 'REG_SZ', '/d', label, '/f'],
  ];
  const iconPath = absolutePath(options.iconPath);
  if (iconPath) {
    commands.push(['add', key, '/v', 'Icon', '/t', 'REG_SZ', '/d', `"${iconPath}",0`, '/f']);
  }
  commands.push(
    ['add', key, '/v', 'MultiSelectModel', '/t', 'REG_SZ', '/d', 'Player', '/f'],
    ['add', `${key}\\command`, '/ve', '/t', 'REG_SZ', '/d', command, '/f']
  );
  return commands;
}

// 执行一条 reg.exe；不使用 shell，避免命令注入。
function runReg(args) {
  try {
    const result = spawnSync('reg.exe', args, {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 5000,
    });
    return {
      ok: result.status === 0,
      status: result.status,
      error: result.error ? String(result.error.message || result.error) : '',
    };
  } catch (error) {
    return { ok: false, status: null, error: String((error && error.message) || error) };
  }
}

// 安装或移除当前形态的右键菜单。删除不存在的键视为成功。
function applyExplorerMenu(enabled, options = {}) {
  if (process.platform !== 'win32') return { ok: true, skipped: true };
  if (enabled !== false) {
    const commands = registryCommands(options);
    if (!commands.length) return { ok: false, error: '右键菜单命令无效' };
    for (const args of commands) {
      const result = runReg(args);
      if (!result.ok) return result;
    }
    return { ok: true };
  }
  const result = runReg(['delete', menuKey(options.isPackaged === true), '/f']);
  // 键不存在时 reg delete 返回 1；对关闭开关来说是正常情况。
  return { ...result, ok: result.ok || result.status === 1 };
}

module.exports = {
  MENU_KEY,
  DEV_MENU_KEY,
  MENU_LABEL,
  DEV_MENU_LABEL,
  menuKey,
  menuLabel,
  buildCommand,
  registryCommands,
  applyExplorerMenu,
};
