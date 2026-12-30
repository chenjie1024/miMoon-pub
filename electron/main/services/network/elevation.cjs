// TUN 提权辅助：只为 mihomo 核心申请管理员权限，不让整个 UI 以管理员身份运行。
// 生成隐藏 PowerShell helper 负责启动核心、记录 PID，并在 stop 文件出现或主进程退出后清理进程。

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

function quotePs(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function adminCheckScript() {
  return (
    '$p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent()); ' +
    "if ($p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { '1' } else { '0' }"
  );
}

function isAdmin(execFileSyncImpl = execFileSync) {
  if (process.platform !== 'win32') return false;
  try {
    const output = execFileSyncImpl(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', adminCheckScript()],
      { windowsHide: true, encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    return String(output || '').trim() === '1';
  } catch {
    return false;
  }
}

function quoteWindowsArg(value) {
  return `"${String(value)}"`;
}

// 生成两个脚本：launcher 负责弹出 UAC 并启动提权 helper；helper 启动 mihomo 并长期看守。
function buildElevationScripts(options) {
  const exePath = String(options.exePath || '');
  const runtimeDir = String(options.runtimeDir || '');
  const configPath = String(options.configPath || '');
  const logPath = String(options.logPath || '');
  const pidFile = String(options.pidFile || '');
  const stopFile = String(options.stopFile || '');
  const errorFile = String(options.errorFile || '');
  const elevationErrorFile = String(options.elevationErrorFile || errorFile || '');
  const parentPid = Number(options.parentPid || 1);
  const helperPath = String(options.helperPath || '');
  const launcherPath = String(options.launcherPath || '');
  const argLine = `-d ${quoteWindowsArg(runtimeDir)} -f ${quoteWindowsArg(configPath)}`;
  const helper = [
    "$ErrorActionPreference = 'Stop'",
    `$parentPid = ${Math.max(1, Math.round(parentPid))}`,
    `$exe = ${quotePs(exePath)}`,
    `$runtime = ${quotePs(runtimeDir)}`,
    `$arguments = ${quotePs(argLine)}`,
    `$logPath = ${quotePs(logPath)}`,
    `$pidFile = ${quotePs(pidFile)}`,
    `$stopFile = ${quotePs(stopFile)}`,
    `$errorFile = ${quotePs(errorFile)}`,
    `$elevationErrorFile = ${quotePs(elevationErrorFile)}`,
    'try {',
    '  $proc = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $runtime -WindowStyle Hidden -RedirectStandardOutput $logPath -RedirectStandardError $errorFile -PassThru',
    '  Set-Content -LiteralPath $pidFile -Value $proc.Id -Encoding Ascii',
    '  while (-not (Test-Path -LiteralPath $stopFile)) {',
    '    Start-Sleep -Milliseconds 300',
    '    if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }',
    '    $alive = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue',
    '    if (-not $alive) { break }',
    '  }',
    '} catch {',
    '  try { Add-Content -LiteralPath $elevationErrorFile -Value ("elevation: " + $_.Exception.Message) } catch {}',
    '} finally {',
    '  try {',
    '    if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }',
    '  } catch {}',
    '  try {',
    '    $saved = Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue',
    '    if ($saved) { Stop-Process -Id ([int]$saved) -Force -ErrorAction SilentlyContinue }',
    '  } catch {}',
    '  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue',
    '  Remove-Item -LiteralPath $stopFile -Force -ErrorAction SilentlyContinue',
    '}',
    '',
  ].join('\r\n');
  const launcher = [
    "$ErrorActionPreference = 'Stop'",
    `$helper = ${quotePs(helperPath)}`,
    `$arguments = ${quotePs(`-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "${helperPath}"`)}`,
    'try {',
    "  Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden | Out-Null",
    '} catch {',
    `  try { Add-Content -LiteralPath ${quotePs(elevationErrorFile)} -Value ("uac: " + $_.Exception.Message) } catch {}`,
    '  exit 1',
    '}',
    'exit 0',
    '',
  ].join('\r\n');
  return { helper, launcher, helperPath, launcherPath };
}

function writeElevationScripts(options) {
  const scripts = buildElevationScripts(options);
  const bom = '\ufeff';
  fs.mkdirSync(path.dirname(scripts.helperPath), { recursive: true });
  fs.writeFileSync(scripts.helperPath, bom + scripts.helper, 'utf8');
  fs.writeFileSync(scripts.launcherPath, bom + scripts.launcher, 'utf8');
  return scripts;
}

// 拉起 launcher 并等待它返回；Start-Process -Verb RunAs 会在等待 UAC 后被阻塞。
function launchElevatedLauncher(launcherPath, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || 45000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', launcherPath],
      { windowsHide: true, stdio: 'ignore' }
    );
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {}
      reject(new Error('等待 Windows 管理员授权超时'));
    }, timeoutMs);
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`无法发起管理员授权：${error.message}`));
    });
    child.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('未获得管理员授权，无法启用 TUN 模式'));
    });
  });
}

module.exports = { isAdmin, quotePs, buildElevationScripts, writeElevationScripts, launchElevatedLauncher };
