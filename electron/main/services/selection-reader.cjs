// 全局选区读取：常驻一个隐藏的 PowerShell 进程，按行接收 READ / COPY / QUIT 指令。
// 首选 UI Automation 的 TextPattern（不碰剪贴板、能拿到选区矩形），失败时由调用方走剪贴板兜底。
// 之所以用 PowerShell 而不是原生模块：项目要求零运行时 npm 依赖，UIA 在 .NET Framework 里现成可用。

const { spawn } = require('child_process');

const SCRIPT = `
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ProgressPreference = 'SilentlyContinue'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  # FromPoint 需要 System.Windows.Point，它来自 WindowsBase；不显式加载会在部分机器上报类型找不到。
  Add-Type -AssemblyName WindowsBase
} catch {
  '{"ok":false,"reason":"uia-unavailable"}'
  exit
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MiMoonSelectionNative {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static void EnableDpiAwareness() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
  }
  public static void Copy() {
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x43, 0, 0, UIntPtr.Zero);
    keybd_event(0x43, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
  }
}
"@
[MiMoonSelectionNative]::EnableDpiAwareness()

function ConvertTo-SelectionJson($range) {
  $text = $range.GetText(2000)
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  $rects = $range.GetBoundingRectangles()
  $left = [double]::MaxValue
  $top = [double]::MaxValue
  $right = [double]::MinValue
  $bottom = [double]::MinValue
  for ($i = 0; $i + 3 -lt $rects.Length; $i += 4) {
    $w = $rects[$i + 2]
    $h = $rects[$i + 3]
    if ($w -gt 0 -and $h -gt 0) {
      if ($rects[$i] -lt $left) { $left = $rects[$i] }
      if ($rects[$i + 1] -lt $top) { $top = $rects[$i + 1] }
      if (($rects[$i] + $w) -gt $right) { $right = $rects[$i] + $w }
      if (($rects[$i + 1] + $h) -gt $bottom) { $bottom = $rects[$i + 1] + $h }
    }
  }
  $payload = [ordered]@{ ok = $true; text = $text.Trim() }
  if ($right -gt $left -and $bottom -gt $top) {
    $payload.rect = [ordered]@{ left = [int]$left; top = [int]$top; right = [int]$right; bottom = [int]$bottom }
  }
  return ($payload | ConvertTo-Json -Compress -Depth 4)
}

function Read-FromElement($element) {  $current = $element
  for ($depth = 0; $depth -lt 6 -and $null -ne $current; $depth += 1) {
    try {
      $pattern = $null
      if ($current.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
        $ranges = $pattern.GetSelection()
        if ($null -ne $ranges -and $ranges.Count -gt 0) {
          $json = ConvertTo-SelectionJson $ranges[0]
          if ($null -ne $json) { return $json }
        }
      }
    } catch {}
    try {
      $current = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($current)
    } catch {
      break
    }
  }
  return $null
}

function Test-TextElement($element) {
  $current = $element
  for ($depth = 0; $depth -lt 6 -and $null -ne $current; $depth += 1) {
    try {
      $pattern = $null
      if ($current.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) { return $true }
    } catch {}
    try {
      $current = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($current)
    } catch {
      break
    }
  }
  return $false
}

function Read-Selection([int]$x, [int]$y) {
  try {
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    $json = Read-FromElement $focused
    if ($null -ne $json) { return $json }
    $fromPoint = $null
    if ($x -gt -30000 -and $y -gt -30000) {
      # FromPoint 在部分窗口/会话里会报“拒绝访问”，不能让它把整次读取拖垮。
      try {
        $point = [System.Windows.Point]::new($x, $y)
        $fromPoint = [System.Windows.Automation.AutomationElement]::FromPoint($point)
        $json = Read-FromElement $fromPoint
        if ($null -ne $json) { return $json }
      } catch {
        $fromPoint = $null
      }
    }
    # 没有选中内容时告诉调用方“这里确实是文本控件”，它才敢用剪贴板兜底。
    $hasText = Test-TextElement $focused
    if (-not $hasText -and $null -ne $fromPoint) { $hasText = Test-TextElement $fromPoint }
    if ($hasText) { return '{"ok":false,"reason":"empty","textElement":true}' }
    return '{"ok":false,"reason":"none"}'
  } catch {
    return '{"ok":false,"reason":"error"}'
  }
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line -eq 'QUIT') { break }
  if ($line -eq 'COPY') {
    try { [MiMoonSelectionNative]::Copy(); Write-Output '{"ok":true}' } catch { Write-Output '{"ok":false}' }
    continue
  }
  if ($line -like 'READ*') {
    $parts = $line.Split(' ')
    $x = -99999
    $y = -99999
    if ($parts.Length -ge 3) {
      [void][int]::TryParse($parts[1], [ref]$x)
      [void][int]::TryParse($parts[2], [ref]$y)
    }
    Write-Output (Read-Selection $x $y)
    continue
  }
  Write-Output '{"ok":false,"reason":"unknown"}'
}
`;

// 启动并复用一个 PowerShell 进程；同一时刻只允许一个请求，超时或进程退出后自动重启。
function createSelectionReader() {
  let child = null;
  let buffer = '';
  let pending = null;
  let stopped = false;
  let firstRequest = true;

  function settle(value) {
    if (!pending) return;
    const current = pending;
    pending = null;
    clearTimeout(current.timer);
    current.resolve(value);
  }

  function handleLine(line) {
    const text = line.trim();
    if (!text.startsWith('{') || !pending) return;
    let value = null;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    settle(value);
  }

  function handleData(chunk) {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) handleLine(line);
  }

  function stopChild() {
    const proc = child;
    child = null;
    buffer = '';
    if (!proc) return;
    try {
      if (proc.stdin.writable) proc.stdin.write('QUIT\n');
    } catch {
      // 进程可能已经退出，忽略。
    }
    try {
      proc.kill();
    } catch {
      // 同上。
    }
  }

  function handleExit() {
    child = null;
    buffer = '';
    settle(null);
  }

  function start() {
    if (stopped) return null;
    if (child && !child.killed) return child;
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
      );
    } catch (error) {
      // PowerShell 被策略禁用时 spawn 会直接抛，按“没有选区”处理，不要拖垮调用方。
      console.error('selection reader spawn failed', error && error.message);
      child = null;
      return null;
    }
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', handleData);
    child.on('exit', handleExit);
    child.on('error', handleExit);
    return child;
  }

  function request(command, timeoutMs) {
    return new Promise((resolve) => {
      if (stopped) {
        resolve(null);
        return;
      }
      // 串行使用：上一个请求没回来时直接放弃，避免把两个结果对错。
      if (pending) {
        resolve(null);
        return;
      }
      const proc = start();
      if (!proc || !proc.stdin || !proc.stdin.writable) {
        resolve(null);
        return;
      }
      // 首次调用要等 PowerShell 编译 Add-Type 并加载 UIA，给足预算；之后的读取只要几百毫秒。
      const budget = firstRequest ? Math.max(timeoutMs, 5000) : timeoutMs;
      firstRequest = false;
      const timer = setTimeout(() => {
        settle(null);
        stopChild();
      }, budget);
      pending = { resolve, timer };
      try {
        proc.stdin.write(command + '\n');
      } catch {
        settle(null);
        stopChild();
      }
    });
  }

  return {
    read(point, timeoutMs = 1600) {
      const x = point && Number.isFinite(point.x) ? Math.round(point.x) : -99999;
      const y = point && Number.isFinite(point.y) ? Math.round(point.y) : -99999;
      return request(`READ ${x} ${y}`, timeoutMs);
    },
    copy(timeoutMs = 900) {
      return request('COPY', timeoutMs);
    },
    stop() {
      stopped = true;
      stopChild();
    },
  };
}

module.exports = { createSelectionReader };
