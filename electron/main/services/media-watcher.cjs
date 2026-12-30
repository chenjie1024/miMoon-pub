// 听歌状态监听：读取 Windows 系统媒体会话（SMTC）与网易云窗口状态，给小球判断“有没有音乐在播”，
// 也给歌词页取歌名、歌手、专辑、时长和进度。不读取音频、不碰播放器进程内存。
//
// 为什么单独起一个进程：Electron 没有 SMTC 的接口，主进程不能直接调用 WinRT。
// 这里沿用 message-watcher 的“按需启动 + JSON 行协议 + 退出重启”模式；
// 只有听歌舞动或歌词显示需要时才由主进程拉起。歌词关闭时 metadata=false，
// 只输出播放状态和来源，不读歌名/歌手。

const { spawn } = require('child_process');

const RESTART_DELAY_MS = 3000;
const MAX_RESTARTS = 4;

// PowerShell 5.1 能加载 WinRT 的系统媒体会话管理器；Async 请求需要手动转成 Task。
// metadata 由环境变量控制：关闭时不请求媒体属性，避免为了小球舞动去读歌名。
const SCRIPT = [
  '$ErrorActionPreference = \'Stop\'',
  '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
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
  'function Write-Event($kind, $playing, $source, $title, $artist, $album, $durationMs, $positionMs) {',
  '  @{',
  '    event = [string]$kind',
  '    playing = [bool]$playing',
  '    source = [string]$source',
  '    title = [string]$title',
  '    artist = [string]$artist',
  '    album = [string]$album',
  '    durationMs = [double]$durationMs',
  '    positionMs = [double]$positionMs',
  '    nativeFallback = [bool]$nativeFallback',
  '    cloudMusic = $cloudMusic',
  '  } | ConvertTo-Json -Compress',
  '  [Console]::Out.Flush()',
  '}',
  'function Test-MusicSource($id) {',
  '  $lower = ([string]$id).ToLowerInvariant()',
  '  if ($lower -match \'chrome|msedge|firefox|brave|opera\') { return $false }',
  '  return ($lower -match \'spotify|cloudmusic|qqmusic|tencent\\.qqmusic|kugou|kuwo|kwmusic|sodamusic|汽水音乐|bodian|applemusic|zunemusic|foobar|musicbee|aimp|netease\')',
  '}',
  '[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null',
  '$wantMeta = $env:MIMOON_MEDIA_METADATA -eq \'1\'',
  '$sleepMs = 1200',
  'if ($wantMeta) {',
  '  $sleepMs = 800',
  '  Add-Type -Namespace MiMoon -Name MusicWindow -MemberDefinition \'[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);\'',
  '}',
  '$manager = $null',
  '$lastKey = \'\'',
  '$lastErrorAt = [DateTime]::MinValue',
  'Write-Event \'ready\' $false \'\' \'\' \'\' \'\' 0 0',
  'while ($true) {',
  '  $playing = $false',
  '  $source = \'\'',
  '  $title = \'\'',
  '  $artist = \'\'',
  '  $album = \'\'',
  '  $durationMs = 0',
  '  $positionMs = 0',
  '  $nativeFallback = $false',
  '  $cloudMusic = $null',
  '  $selected = $null',
  '  $selectedPlaying = $false',
  '  $fallback = $null',
  '  try {',
  '    if ($null -eq $manager) {',
  '      $manager = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])',
  '    }',
  '    $current = $manager.GetCurrentSession()',
  '    $sessions = $manager.GetSessions()',
  '    $ordered = @()',
  '    if ($null -ne $current) { $ordered += $current }',
  '    if ($null -ne $sessions) {',
  '      $count = 0',
  '      try { $count = [int]$sessions.Size } catch { $count = 0 }',
  '      if ($count -gt 0) {',
  '        for ($i = 0; $i -lt $count; $i++) { $ordered += $sessions.GetAt($i) }',
  '      } else {',
  '        foreach ($session in $sessions) {',
  '          if ($null -ne $session) { $ordered += $session }',
  '        }',
  '      }',
  '    }',
  '    foreach ($session in $ordered) {',
  '      $id = \'\'',
  '      try { $id = [string]$session.SourceAppUserModelId } catch { continue }',
  '      if (-not (Test-MusicSource $id)) { continue }',
  '      $info = $null',
  '      try { $info = $session.GetPlaybackInfo() } catch { continue }',
  '      if ($null -eq $info) { continue }',
  '      $status = \'\'',
  '      $statusCode = -1',
  '      try { $status = [string]$info.PlaybackStatus } catch { $status = \'\' }',
  '      try { $statusCode = [int]$info.PlaybackStatus } catch { $statusCode = -1 }',
  '      if ($status -eq \'Playing\' -or $statusCode -eq 4) {',
  '        $selected = $session',
  '        $selectedPlaying = $true',
  '        break',
  '      }',
  '      if ($wantMeta -and $null -eq $fallback) { $fallback = $session }',
  '    }',
  '    if ($wantMeta -and $null -eq $selected -and $null -ne $fallback) { $selected = $fallback }',
  '    if ($null -ne $selected) {',
  '      try { $source = [string]$selected.SourceAppUserModelId } catch { $source = \'\' }',
  '      $playing = $selectedPlaying',
  '      if ($wantMeta) {',
  '        try {',
  '          $props = Await-WinRt ($selected.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])',
  '          $title = [string]$props.Title',
  '          $artist = [string]$props.Artist',
  '          $album = [string]$props.AlbumTitle',
  '        } catch { }',
  '        try {',
  '          $timeline = $selected.GetTimelineProperties()',
  '          $positionMs = [double]$timeline.Position.TotalMilliseconds',
  '          $durationMs = [double]$timeline.EndTime.TotalMilliseconds',
  '        } catch { $positionMs = 0; $durationMs = 0 }',
  '      } else {',
  '        # 只做小球舞动时，暂停中的歌不回传，避免把“有歌”当成“在播放”。',
  '        if (-not $playing) { $source = \'\' }',
  '      }',
  '    }',
  '  } catch {',
  '    $manager = $null',
  '    $playing = $false',
  '    $source = \'\'',
  '    $title = \'\'',
  '    $artist = \'\'',
  '    $album = \'\'',
  '    $durationMs = 0',
  '    $positionMs = 0',
  '    $now = [DateTime]::UtcNow',
  '    if (($now - $lastErrorAt).TotalSeconds -ge 30) {',
  '      Write-Event \'error\' $false \'\' \'\' \'\' \'\' 0 0',
  '      $lastErrorAt = $now',
  '    }',
  '  }',
  "  if ($wantMeta -and (!$source -or $source -match 'cloudmusic|netease')) {",
  "    # 最小化到托盘时窗口标题会丢失，用进程号校验日志，避免把已退出客户端的歌带回来。",
  "    $players = @(Get-Process -Name cloudmusic -ErrorAction SilentlyContinue)",
  "    if ($players.Count) {",
  "      $main = $players | Where-Object { $_.MainWindowTitle -match '^(.+) - (.+)$' } | Select-Object -First 1",
  "      $visible = $null -ne $main -and ![MiMoon.MusicWindow]::IsIconic($main.MainWindowHandle)",
  "      $cloudMusic = @{ pids = @($players.Id); visible = $visible }",
  "      if (!$source) {",
  "        $source = 'cloudmusic.exe'",
  "        $nativeFallback = $true",
  "        if ($null -ne $main -and $main.MainWindowTitle -match '^(.+) - (.+)$') {",
  "          $title = $Matches[1]",
  "          $artist = $Matches[2]",
  "        }",
  "      }",
  "    }",
  "  }",
  '  if ($wantMeta) {',
  '    # 歌词页需要进度锚点：每轮都发，渲染层自己插值，不靠每帧 IPC。',
  '    Write-Event \'media\' $playing $source $title $artist $album $durationMs $positionMs',
  '  } else {',
  '    $key = [string]$playing + \'|\' + $source',
  '    if ($key -ne $lastKey) {',
  '      $lastKey = $key',
  '      Write-Event \'media\' $playing $source \'\' \'\' \'\' 0 0',
  '    }',
  '  }',
  '  Start-Sleep -Milliseconds $sleepMs',
  '}',
].join('\n');

// 解析 PowerShell 的 JSON 行；坏行、非事件行一律忽略。
function parseMediaEvent(line) {
  const text = String(line || '').trim();
  if (!text || text[0] !== '{') return null;
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (!payload || typeof payload.event !== 'string') return null;
  if (payload.event === 'ready') return { event: 'ready' };
  if (payload.event === 'error') return { event: 'error' };
  if (payload.event === 'media') {
    return {
      event: 'media',
      ...(Array.isArray(payload.cloudMusic?.pids) ? { cloudMusic: payload.cloudMusic } : {}),
      ...(payload.nativeFallback === true ? { nativeFallback: true } : {}),
      playing: payload.playing === true,
      source: String(payload.source || '').slice(0, 160),
      title: String(payload.title || '').slice(0, 200),
      artist: String(payload.artist || '').slice(0, 200),
      album: String(payload.album || '').slice(0, 200),
      durationMs: Math.max(0, Math.min(24 * 3600 * 1000, Math.round(Number(payload.durationMs) || 0))),
      positionMs: Math.max(0, Math.min(24 * 3600 * 1000, Math.round(Number(payload.positionMs) || 0))),
    };
  }
  return null;
}

// 启动听歌状态监听；返回 stop()。onState 收到播放状态与可选的歌曲信息。
function startMediaWatcher({ onState, onStatus, metadata = false } = {}) {
  if (process.platform !== 'win32') {
    if (onStatus) onStatus({ state: 'unsupported', detail: '仅支持 Windows' });
    return { stop() {}, isRunning() { return false; }, metadata: Boolean(metadata) };
  }

  let child = null;
  let buffer = '';
  let stopped = false;
  let restarts = 0;
  let restartTimer = 0;
  let lastStatus = '';

  function status(state, detail) {
    const key = `${state}|${detail || ''}`;
    if (key === lastStatus) return;
    lastStatus = key;
    if (typeof onStatus === 'function') onStatus({ state, detail: detail || '' });
  }

  function emit(state) {
    if (typeof onState === 'function') onState(state);
  }

  // 逐行解析 stdout；只接受本进程输出的事件。
  function consume(chunk) {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const event = parseMediaEvent(line);
      if (!event) continue;
      if (event.event === 'ready') {
        restarts = 0;
        status('running');
      } else if (event.event === 'error') {
        status('error', '媒体会话查询失败');
      } else if (event.event === 'media') {
        emit({
          playing: event.playing,
          source: event.source,
          title: event.title,
          artist: event.artist,
          album: event.album,
          durationMs: event.durationMs,
          positionMs: event.positionMs,
          sampledAt: Date.now(),
          cloudMusic: event.cloudMusic,
          ...(event.nativeFallback ? { progressSource: 'netease-window' } : {}),
        });
      }
    }
  }

  function scheduleRestart() {
    if (stopped || restartTimer) return;
    if (restarts >= MAX_RESTARTS) {
      status('error', '媒体监听多次退出');
      return;
    }
    restarts += 1;
    status('restarting', `第 ${restarts} 次重试`);
    restartTimer = setTimeout(() => {
      restartTimer = 0;
      spawnChild();
    }, RESTART_DELAY_MS);
  }

  function spawnChild() {
    if (stopped) return;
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
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            MIMOON_MEDIA_METADATA: metadata ? '1' : '0',
          },
        }
      );
    } catch (error) {
      status('error', String((error && error.message) || error));
      scheduleRestart();
      return;
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => consume(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      const text = String(chunk).trim();
      if (text) console.error('media watcher:', text.slice(0, 300));
    });
    child.on('error', (error) => {
      status('error', String((error && error.message) || error));
    });
    child.on('exit', (code) => {
      child = null;
      if (stopped) return;
      status('error', `媒体监听退出（${code == null ? '未知' : code}）`);
      emit({ playing: false, source: '', title: '', artist: '', album: '', durationMs: 0, positionMs: 0, sampledAt: Date.now() });
      scheduleRestart();
    });
  }

  status('starting');
  spawnChild();

  return {
    stop() {
      stopped = true;
      clearTimeout(restartTimer);
      restartTimer = 0;
      if (child && !child.killed) child.kill();
      child = null;
      buffer = '';
      status('stopped');
      emit({ playing: false, source: '', title: '', artist: '', album: '', durationMs: 0, positionMs: 0, sampledAt: Date.now() });
    },
    isRunning() {
      return Boolean(child);
    },
    metadata: Boolean(metadata),
  };
}

module.exports = { SCRIPT, parseMediaEvent, startMediaWatcher };
