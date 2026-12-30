// 岛和卡片共用同一条播放控制路径，按媒体来源限定目标。
// 只在用户点击时短起一个 PowerShell，不常驻、不碰其他播放器。
const { spawn } = require('child_process');

const TIMEOUT_MS = 5000;

// 部分网易云版本不发布 SMTC。只将固定指令交给当前登录会话里已运行、且与协议注册路径
// 一致的客户端。直接传参，避免全局媒体键误控其他播放器或用 shell 执行注册表内容。
const NETEASE_CONTROL = String.raw`
if ($target -ne 'cloudmusic.exe') { exit 2 }
$handler = [Microsoft.Win32.Registry]::GetValue('HKEY_CLASSES_ROOT\orpheus\shell\open\command', '', '')
if ($handler -notmatch '^"([^"]+\\cloudmusic\.exe)"\s*--webcmd="?%1"?$') { exit 2 }
$playerPath = $Matches[1]
$sessionId = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$player = Get-Process -Name cloudmusic -ErrorAction SilentlyContinue |
  Where-Object { $_.SessionId -eq $sessionId -and $_.Path -eq $playerPath } |
  Select-Object -First 1
if (!$player) { exit 2 }
if ($action -eq 'toggle') {
  switch ($env:MIMOON_MEDIA_PLAYING) {
    'true'  { $action = 'pause' }
    'false' { $action = 'resume' }
    default { exit 2 }
  }
}
$json = @{ cmd = $action } | ConvertTo-Json -Compress
$payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
Start-Process -FilePath $player.Path -ArgumentList ('--webcmd=orpheus://' + $payload) -WindowStyle Hidden
exit 0
`;

const SCRIPT = [
  '$ErrorActionPreference = \'Stop\'',
  '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  '  $_.Name -eq \'AsTask\' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq \'IAsyncOperation`1\'',
  '})[0]',
  'function Await-WinRt($WinRtTask, $ResultType) {',
  '  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)',
  '  $netTask = $asTask.Invoke($null, @($WinRtTask))',
  '  if (-not $netTask.Wait(2000)) { throw \'timeout\' }',
  '  return $netTask.Result',
  '}',
  '[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null',
  '$target = [string]$env:MIMOON_MEDIA_TARGET',
  '$action = [string]$env:MIMOON_MEDIA_ACTION',
  'if ([string]::IsNullOrWhiteSpace($target)) { exit 1 }',
  '$manager = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])',
  '$selected = $null',
  '$sessions = $manager.GetSessions()',
  'if ($null -ne $sessions) {',
  '  $count = 0',
  '  try { $count = [int]$sessions.Size } catch { $count = 0 }',
  '  if ($count -gt 0) {',
  '    for ($i = 0; $i -lt $count; $i++) {',
  '      $session = $sessions.GetAt($i)',
  '      try {',
  '        if (([string]$session.SourceAppUserModelId).ToLowerInvariant() -eq $target.ToLowerInvariant()) { $selected = $session; break }',
  '      } catch { }',
  '    }',
  '  } else {',
  '    foreach ($session in $sessions) {',
  '      try {',
  '        if (([string]$session.SourceAppUserModelId).ToLowerInvariant() -eq $target.ToLowerInvariant()) { $selected = $session; break }',
  '      } catch { }',
  '    }',
  '  }',
  '}',
  'if ($null -ne $selected) {',
  "  if ($action -eq 'previous') {",
  '    $ok = Await-WinRt ($selected.TrySkipPreviousAsync()) ([bool])',
  "  } elseif ($action -eq 'next') {",
  '    $ok = Await-WinRt ($selected.TrySkipNextAsync()) ([bool])',
  '  } else {',
  '    $ok = Await-WinRt ($selected.TryTogglePlayPauseAsync()) ([bool])',
  '  }',
  '  if ($ok) { exit 0 }',
  '}',
  NETEASE_CONTROL,
].join('\n');

// 返回 Promise<boolean>：只表示系统请求有没有被接受，真实播放状态由媒体监听回报。
function controlMediaPlayback(targetSource, action = 'toggle', playing) {
  const target = String(targetSource || '').trim();
  if (!['toggle', 'next', 'previous'].includes(action)) return Promise.resolve(false);
  if (!target || process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(Boolean(value));
    };
    let child = null;
    try {
      child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-STA',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          SCRIPT,
        ],
        {
          windowsHide: true,
          stdio: 'ignore',
          env: {
            ...process.env,
            MIMOON_MEDIA_TARGET: target.slice(0, 160),
            MIMOON_MEDIA_ACTION: action,
            MIMOON_MEDIA_PLAYING: typeof playing === 'boolean' ? String(playing) : '',
          },
        }
      );
    } catch {
      finish(false);
      return;
    }
    timer = setTimeout(() => {
      try {
        if (child && !child.killed) child.kill();
      } catch {
        // 进程已经结束时无需处理。
      }
      finish(false);
    }, TIMEOUT_MS);
    child.on('error', () => finish(false));
    child.on('exit', (code) => finish(code === 0));
  });
}

function toggleMediaPlayback(targetSource, playing) {
  return controlMediaPlayback(targetSource, 'toggle', playing);
}

module.exports = { SCRIPT, controlMediaPlayback, toggleMediaPlayback };
