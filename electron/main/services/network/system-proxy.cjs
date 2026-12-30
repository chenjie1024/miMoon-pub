// Windows 当前用户系统代理（WinINet）读写与恢复。
// 只操作 HKCU Internet Settings 的 ProxyEnable / ProxyServer / ProxyOverride，并在修改后通知系统刷新。

const { execFileSync, spawnSync } = require('node:child_process');
const { SYSTEM_PROXY_BYPASS } = require('./constants.cjs');

const INTERNET_SETTINGS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const PROXY_VALUE_NAMES = ['ProxyEnable', 'ProxyServer', 'ProxyOverride'];
const REFRESH_SCRIPT =
  '$sig = \'[DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);\'; ' +
  '$type = Add-Type -MemberDefinition $sig -Name NativeMethods -Namespace Win32 -PassThru; ' +
  '[void]$type::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0); ' +
  '[void]$type::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0)';

// 解析 `reg query ... /v ...`（单值）或整键输出中的值。
function parseRegistryOutput(text) {
  const values = {};
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('HKEY_')) continue;
    const parts = trimmed.split(/\s{2,}/);
    if (parts.length < 3) continue;
    const name = parts[0];
    const type = parts[1];
    if (!PROXY_VALUE_NAMES.includes(name)) continue;
    let raw = parts.slice(2).join('  ');
    if (type === 'REG_DWORD') {
      const parsed = Number.parseInt(raw, 16);
      if (!Number.isFinite(parsed)) continue;
      raw = String(parsed);
    } else if (type === 'REG_SZ' || type === 'REG_EXPAND_SZ') {
      // 保持为空字符串是合法值；其余按原文保存。
    } else {
      continue;
    }
    values[name] = { exists: true, type: type === 'REG_DWORD' ? 'DWORD' : 'SZ', value: raw };
  }
  return values;
}

// 默认执行器：只读查询与写注册表都用 sync 调用，便于在 before-quit 中同步恢复代理。
function defaultRegRunner(args, options = {}) {
  return execFileSync('reg.exe', args, {
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 8000,
    ...options,
  });
}

function defaultRefresh() {
  spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', REFRESH_SCRIPT],
    { windowsHide: true, timeout: 8000, stdio: 'ignore' }
  );
}

function createSystemProxyAdapter(options = {}) {
  const runner = options.runner || defaultRegRunner;
  const refreshImpl = options.refresh || defaultRefresh;
  const platform = options.platform || process.platform;

  // 始终返回三项存在的状态对象，缺失值用 exists:false 表达，便于之后原样恢复/删除。
  function snapshot() {
    // 查询失败时无法判断当前代理的归属。向上抛出以保留恢复记录。
    const found = parseRegistryOutput(runner(['query', INTERNET_SETTINGS_KEY], { encoding: 'utf8' }));
    const out = {};
    for (const name of PROXY_VALUE_NAMES) {
      out[name] = found[name] || {
        exists: false,
        type: name === 'ProxyEnable' ? 'DWORD' : 'SZ',
        value: '',
      };
    }
    return out;
  }

  function writeValue(name, type, value) {
    if (type === 'DWORD') {
      runner(['add', INTERNET_SETTINGS_KEY, '/v', name, '/t', 'REG_DWORD', '/d', String(Number(value) ? 1 : 0), '/f']);
    } else {
      runner(['add', INTERNET_SETTINGS_KEY, '/v', name, '/t', 'REG_SZ', '/d', String(value), '/f']);
    }
  }

  function deleteValue(name) {
    try {
      runner(['delete', INTERNET_SETTINGS_KEY, '/v', name, '/f']);
    } catch (error) {
      // 只忽略已经不存在的值。权限等原因导致删除失败时仍需保留恢复记录。
      if (snapshot()[name].exists) throw error;
    }
  }

  function refresh() {
    try {
      refreshImpl();
    } catch (error) {
      console.warn('refresh windows proxy settings failed', error && error.message);
    }
  }

  function applyProxy(port, bypass = SYSTEM_PROXY_BYPASS) {
    writeValue('ProxyEnable', 'DWORD', 1);
    writeValue('ProxyServer', 'SZ', `127.0.0.1:${port}`);
    writeValue('ProxyOverride', 'SZ', bypass);
    refresh();
  }

  function restoreProxy(backup) {
    if (!backup) return;
    for (const name of PROXY_VALUE_NAMES) {
      const item = backup[name];
      if (!item) continue;
      if (item.exists) writeValue(name, item.type || (name === 'ProxyEnable' ? 'DWORD' : 'SZ'), item.value);
      else deleteValue(name);
    }
    refresh();
  }

  return {
    platform,
    snapshot,
    applyProxy,
    restoreProxy,
    refresh,
  };
}

function isBackupApplied(backup, snapshot) {
  if (!snapshot || backup?.applied?.ProxyEnable !== 1 || !backup.applied.ProxyServer) return false;
  return (
    Number(snapshot.ProxyEnable && snapshot.ProxyEnable.value) === 1 &&
    String(snapshot.ProxyServer && snapshot.ProxyServer.value) === String(backup.applied.ProxyServer)
  );
}

module.exports = {
  INTERNET_SETTINGS_KEY,
  PROXY_VALUE_NAMES,
  parseRegistryOutput,
  createSystemProxyAdapter,
  isBackupApplied,
};
