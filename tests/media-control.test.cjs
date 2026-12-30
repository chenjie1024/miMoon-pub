// 系统媒体控制脚本：上一首 / 下一首 / 播放暂停共用同一条 SMTC 查找逻辑。
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const { SCRIPT, controlMediaPlayback, toggleMediaPlayback } = require('../electron/main/services/media-control.cjs');

test('脚本同时支持上一首、下一首和播放暂停', () => {
  assert.match(SCRIPT, /TrySkipPreviousAsync/);
  assert.match(SCRIPT, /TrySkipNextAsync/);
  assert.match(SCRIPT, /TryTogglePlayPauseAsync/);
  assert.match(SCRIPT, /MIMOON_MEDIA_ACTION/);
});

test('空目标或未知动作不会启动控制进程', async () => {
  assert.equal(await controlMediaPlayback('', 'previous'), false);
  assert.equal(await controlMediaPlayback('', 'next'), false);
  assert.equal(await toggleMediaPlayback(''), false);
  assert.equal(await controlMediaPlayback('test-player', 'unknown'), false);
});

test('只向同源会话发指令，无会话时仅允许已运行的网易云接收协议命令', {
  skip: process.platform !== 'win32',
}, () => {
  // 使用内存里的会话和播放器，脚本不连接 WinRT、不读真实注册表、不启动客户端。
  const start = SCRIPT.indexOf('$selected = $null');
  assert.ok(start > 0);
  const control = SCRIPT.slice(start)
    .replace('$sessions = $manager.GetSessions()', '$sessions = @($session)')
    .replace(/^\$handler = .*$/m, '$handler = $registration')
    .replace(/Get-Process -Name cloudmusic -ErrorAction SilentlyContinue/, '$processes')
    .replace('Start-Process -FilePath', 'Record-Request -FilePath')
    .replace(/exit (\d)/g, 'return $1');
  assert.doesNotMatch(control, /GetSessions|RequestAsync|Get-Process|Start-Process|Registry/);
  const fixture = String.raw`
$ErrorActionPreference = 'Stop'
$registration = '"C:\Music Player\cloudmusic.exe"--webcmd="%1"'
$processes = @([pscustomobject]@{ Path='C:\Music Player\cloudmusic.exe'; SessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId })
$session = [pscustomobject]@{ SourceAppUserModelId='cloudmusic.exe' }
$session | Add-Member ScriptMethod TrySkipPreviousAsync { 'previous' }
$session | Add-Member ScriptMethod TryTogglePlayPauseAsync { 'toggle' }
$session | Add-Member ScriptMethod TrySkipNextAsync { 'next' }
function Await-WinRt($command) { $script:sent = 'smtc/' + $command; return $true }
function Record-Request($FilePath, $ArgumentList, $WindowStyle) {
  if ($FilePath -ne $processes[0].Path -or $WindowStyle -ne 'Hidden') { throw 'wrong target' }
  if ($ArgumentList -notmatch '^--webcmd=orpheus://(.+)$') { throw 'bad argument' }
  $data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1]))
  $script:sent = 'client/' + ($data | ConvertFrom-Json).cmd
}
function Test-Control($target, $action, $playing) {
  $script:sent = 'none'
  $env:MIMOON_MEDIA_PLAYING = $playing
  $status = & {
${control}
  }
  Write-Output "$status $script:sent"
}
Test-Control 'cloudmusic.exe' previous
Test-Control 'CLOUDMUSIC.EXE' toggle true
Test-Control 'cloudmusic.exe' next
$session.SourceAppUserModelId = 'browser.exe'
Test-Control 'cloudmusic.exe' previous
Test-Control 'cloudmusic.exe' toggle true
Test-Control 'cloudmusic.exe' toggle false
Test-Control 'cloudmusic.exe' next
Test-Control 'unknown.exe' next
Test-Control 'cloudmusic.exe' toggle
$processes[0].Path = 'C:\Other\cloudmusic.exe'
Test-Control 'cloudmusic.exe' next
$processes = @()
Test-Control 'cloudmusic.exe' previous
`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', fixture], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
    '0 smtc/previous', '0 smtc/toggle', '0 smtc/next',
    '0 client/previous', '0 client/pause', '0 client/resume', '0 client/next',
    '2 none', '2 none', '2 none', '2 none',
  ]);
});
