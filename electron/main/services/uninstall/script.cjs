// 卸载脚本：应用退出后，由一个隐藏的 PowerShell 进程删除程序目录、快捷方式与注册表。
// 路径通过环境变量传入，避免引号、空格与中文路径的转义问题。

const { spawnHiddenPowerShell } = require('../installer/processes.cjs');

// 生成卸载脚本（Windows PowerShell 5.1 语法）。
function uninstallScript() {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$log = $env:MIMOON_UNINSTALL_LOG',
    // 不要停留在安装目录：PowerShell 的当前目录会阻止删除该目录本身。
    'Set-Location -LiteralPath $env:TEMP',
    '[Environment]::CurrentDirectory = $env:TEMP',
    'function Write-Log([string]$message) {',
    '  try { Add-Content -LiteralPath $log -Value ((Get-Date).ToString("s") + " " + $message) } catch {}',
    '}',
    'function Remove-Retry([string]$path) {',
    '  if ([string]::IsNullOrWhiteSpace($path)) { return $true }',
    '  for ($i = 0; $i -lt 120; $i++) {',
    '    if (-not (Test-Path -LiteralPath $path)) { return $true }',
    '    try {',
    '      if ((Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue).PSIsContainer) {',
    '        & cmd.exe /c "rd /s /q `"$path`"" 2>$null | Out-Null',
    '      } else {',
    '        Remove-Item -LiteralPath $path -Force -ErrorAction Stop',
    '      }',
    '      if (-not (Test-Path -LiteralPath $path)) { return $true }',
    '    } catch {}',
    '    Start-Sleep -Milliseconds 500',
    '  }',
    '  return $false',
    '}',
    // 先写 ready：应用看到它才退出，避免助手根本没启动就留下文件。
    'try { Set-Content -LiteralPath $env:MIMOON_UNINSTALL_READY -Value "ready" -Encoding ASCII } catch {}',
    'Write-Log "helper ready"',
    'Write-Log "wait for app exit"',
    '$pidValue = 0',
    '[void][int]::TryParse($env:MIMOON_UNINSTALL_PID, [ref]$pidValue)',
    'for ($i = 0; $i -lt 300; $i++) {',
    '  if ($pidValue -le 0) { break }',
    '  if (-not (Get-Process -Id $pidValue -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'Start-Sleep -Milliseconds 400',
    'Write-Log "remove shortcuts"',
    '[void](Remove-Retry $env:MIMOON_UNINSTALL_DESKTOP_LINK)',
    '[void](Remove-Retry $env:MIMOON_UNINSTALL_START_LINK)',
    'Write-Log "remove registry"',
    'if ($env:MIMOON_UNINSTALL_REG_KEY) {',
    '  & reg.exe delete $env:MIMOON_UNINSTALL_REG_KEY /f | Out-Null',
    '}',
    // 资源管理器右键菜单按用户写入 HKCU；应用可能已不在，卸载脚本负责清掉。
    'if ($env:MIMOON_UNINSTALL_EXPLORER_KEY) {',
    '  & reg.exe delete $env:MIMOON_UNINSTALL_EXPLORER_KEY /f | Out-Null',
    '}',
    'Write-Log "remove install dir"',
    '$ok = Remove-Retry $env:MIMOON_UNINSTALL_DIR',
    // 安装标记属于安装状态，不是用户任务数据；卸载时始终删除，避免重装时误判为已安装。
    'Write-Log "remove install marker"',
    '[void](Remove-Retry $env:MIMOON_UNINSTALL_MARKER)',
    'Write-Log "remove local cache"',
    '[void](Remove-Retry $env:MIMOON_UNINSTALL_LOCAL_DIR)',
    'if ($env:MIMOON_UNINSTALL_DELETE_DATA -eq "1") {',
    '  Write-Log "remove user data"',
    '  [void](Remove-Retry $env:MIMOON_UNINSTALL_DATA_DIR)',
    '}',
    'try {',
    '  $result = @{ ok = $ok; at = (Get-Date).ToString("s") } | ConvertTo-Json -Compress',
    '  Set-Content -LiteralPath $env:MIMOON_UNINSTALL_RESULT -Value $result -Encoding UTF8',
    '} catch {}',
    'Write-Log ("done ok=" + $ok)',
  ].join('\r\n');
}

// 启动卸载脚本；spawn 失败时 reject（成功后由脚本自己写 ready 文件）。
function spawnUninstallScript(environment) {
  return spawnHiddenPowerShell(uninstallScript(), environment);
}

module.exports = {
  uninstallScript,
  spawnUninstallScript,
};
