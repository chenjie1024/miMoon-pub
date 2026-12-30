// Windows 卸载信息：写入 HKCU 的 Uninstall 键，让 miMoon 出现在“应用和功能”。
// 卸载程序就是 miMoon.exe --uninstall，不需要额外的 Uninstall.exe。

const { spawnSync } = require('child_process');
const path = require('path');
const { runPowerShell } = require('./processes.cjs');

const UNINSTALL_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\miMoon';
const DISPLAY_NAME = 'miMoon';
const PUBLISHER = '星晞';
const URL_ABOUT = 'https://github.com/chenjie1024/miMoon-pub';

// 执行 reg.exe，参数以数组传入，不经过 shell。
function runReg(args) {
  return spawnSync('reg.exe', args, {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 10000,
  });
}

// 写入一个字符串值。
function addString(key, name, value) {
  return runReg(['add', key, '/v', name, '/t', 'REG_SZ', '/d', String(value), '/f']);
}

// 写入一个 DWORD 值。
function addDword(key, name, value) {
  return runReg([
    'add',
    key,
    '/v',
    name,
    '/t',
    'REG_DWORD',
    '/d',
    String(Number(value) || 0),
    '/f',
  ]);
}

// 生成安装日期 YYYYMMDD。
function installDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

// 写入/更新卸载条目；任何一步失败都返回 false，由调用方决定是否提示。
function writeUninstallEntry(options = {}) {
  const exePath = options.exePath || process.execPath;
  const installDir = options.installDir || path.dirname(exePath);
  const version = options.version || '0.0.0';
  const estimatedSizeKb = Math.max(1, Math.round((Number(options.estimatedSize) || 0) / 1024));
  const quotedExe = `"${exePath}"`;
  const steps = [
    addString(UNINSTALL_KEY, 'DisplayName', DISPLAY_NAME),
    addString(UNINSTALL_KEY, 'DisplayVersion', version),
    addString(UNINSTALL_KEY, 'Publisher', PUBLISHER),
    addString(UNINSTALL_KEY, 'DisplayIcon', `${quotedExe},0`),
    addString(UNINSTALL_KEY, 'InstallLocation', installDir),
    addString(UNINSTALL_KEY, 'UninstallString', `${quotedExe} --uninstall`),
    addString(UNINSTALL_KEY, 'QuietUninstallString', `${quotedExe} --uninstall --silent`),
    addString(UNINSTALL_KEY, 'InstallDate', installDate()),
    addString(UNINSTALL_KEY, 'URLInfoAbout', URL_ABOUT),
    addDword(UNINSTALL_KEY, 'EstimatedSize', estimatedSizeKb),
    addDword(UNINSTALL_KEY, 'NoModify', 1),
    addDword(UNINSTALL_KEY, 'NoRepair', 1),
  ];
  return steps.every((step) => step.status === 0);
}

// 只更新版本号，供自动更新切换目录后同步“应用和功能”。
function updateInstalledVersion(version, sizeBytes) {
  const results = [addString(UNINSTALL_KEY, 'DisplayVersion', version)];
  if (Number(sizeBytes) > 0) {
    results.push(addDword(UNINSTALL_KEY, 'EstimatedSize', Math.round(Number(sizeBytes) / 1024)));
  }
  return results.every((step) => step.status === 0);
}

// 删除卸载条目。
function removeUninstallEntry() {
  return runReg(['delete', UNINSTALL_KEY, '/f']).status === 0;
}

// 读取当前卸载条目里的版本与安装目录（用于状态展示）。
function readUninstallEntry() {
  const result = runReg(['query', UNINSTALL_KEY]);
  if (result.status !== 0 || !result.stdout) return null;
  const pick = (name) => {
    const match = result.stdout.match(new RegExp(`${name}\\s+REG_SZ\\s+([^\\r\\n]+)`));
    return match ? match[1].trim() : '';
  };
  return {
    version: pick('DisplayVersion'),
    installDir: pick('InstallLocation'),
    uninstallString: pick('UninstallString'),
  };
}

// 把 HKEY_CURRENT_USER 前缀转换为 reg.exe 接受的 HKCU。
function normalizeKeyPath(keyPath) {
  return String(keyPath || '').replace(/^HKEY_CURRENT_USER/i, 'HKCU');
}

// 查找旧 NSIS 安装器留下的卸载条目（DisplayName = miMoon，且不是新键）。
function findLegacyEntries() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$root='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'",
    '$items = @()',
    'foreach ($k in Get-ChildItem $root) {',
    '  $p = Get-ItemProperty $k.PSPath',
    "  if ($p.DisplayName -eq 'miMoon') {",
    '    $items += [pscustomobject]@{ key = $k.PSPath; version = $p.DisplayVersion; location = $p.InstallLocation; uninstall = $p.UninstallString }',
    '  }',
    '}',
    'if ($items.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $items -Compress }',
  ].join('\n');
  const result = runPowerShell(script);
  if (result.status !== 0 || !result.stdout) return [];
  try {
    const parsed = JSON.parse(result.stdout.trim());
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .map((item) => ({
        key: normalizeKeyPath(item.key),
        version: String(item.version || ''),
        installDir: String(item.location || ''),
        uninstallString: String(item.uninstall || ''),
      }))
      .filter((item) => item.key && item.key.toLowerCase() !== UNINSTALL_KEY.toLowerCase());
  } catch {
    return [];
  }
}

// 删除一个旧卸载条目。
function removeKey(keyPath) {
  const key = normalizeKeyPath(keyPath);
  if (!key) return false;
  if (key.toLowerCase() === UNINSTALL_KEY.toLowerCase()) return false;
  return runReg(['delete', key, '/f']).status === 0;
}

module.exports = {
  UNINSTALL_KEY,
  DISPLAY_NAME,
  PUBLISHER,
  writeUninstallEntry,
  updateInstalledVersion,
  removeUninstallEntry,
  readUninstallEntry,
  findLegacyEntries,
  removeKey,
};
