// 自动避让的窗口选择器：读取当前桌面可见的顶层窗口，并配上和「录屏 → 选择窗口」一致的缩略图。
// desktopCapturer 只给窗口标题和截图，选「避让」还需要它所属的 exe，所以先用 EnumWindows 取
// HWND → PID → 进程路径，再把 HWND 与 desktopCapturer 的 window:<hwnd>:<n> source id 对上。

const { execFile } = require('node:child_process');
const path = require('node:path');

const ENUM_TIMEOUT_MS = 12000;
const THUMBNAIL_WIDTH = 480;
const THUMBNAIL_HEIGHT = 300;

// 桌面壳层、任务栏浮层与 UWP 外框窗口不是普通的“运行中的程序”：
// 前者没有可避让的进程，后者的 PID 属于 ApplicationFrameHost，选错会误伤所有 UWP 应用。
const SHELL_CLASSES = new Set([
  'Progman',
  'WorkerW',
  'Shell_TrayWnd',
  'Shell_SecondaryTrayWnd',
  'Windows.UI.Core.CoreWindow',
  'ApplicationManager_DesktopShellWindow',
  'MultitaskingViewFrame',
  'ForegroundStaging',
  'TaskListThumbnailWnd',
  'XamlExplorerHostIslandWindow',
  'NotifyIconOverflowWindow',
  'TopLevelWindowForOverflowXamlIsland',
  'Windows.Internal.Shell.TabProxyWindow',
  'DV2ControlHost',
  'EdgeUiInputTopWndClass',
  'SysShadow',
  'TaskbarFlyout',
  'TrayNotifyWnd',
  'ApplicationFrameWindow',
]);

// EnumWindows 枚举当前桌面未被 DWM cloaked 的顶层窗口，输出制表符分隔的行：
// hwnd, pid, title, class, path, x, y, w, h, isZoomed, isIconic, toolWindow, appWindow, hasOwner。
// 脚本通过 -EncodedCommand 一次性传给 Windows PowerShell，结果按 UTF-8 读回。
const ENUM_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class MiMoonWindowEnum {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint cmd);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out int val, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(int access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr handle, int flags, StringBuilder name, ref int size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static string ImagePath(uint pid) {
    IntPtr handle = OpenProcess(0x1000, false, pid);
    if (handle == IntPtr.Zero) return "";
    try {
      var buffer = new StringBuilder(1024);
      int size = buffer.Capacity;
      if (!QueryFullProcessImageName(handle, 0, buffer, ref size)) return "";
      return buffer.ToString();
    } catch { return ""; } finally { CloseHandle(handle); }
  }
  static string Clean(string value) { return (value ?? "").Replace("\t", " ").Replace("\r", " ").Replace("\n", " "); }
  public static string Collect() {
    var rows = new List<string>();
    EnumWindows((h, l) => {
      try {
        if (!IsWindowVisible(h)) return true;
        int cloaked = 0;
        if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
        var title = new StringBuilder(512);
        GetWindowText(h, title, 512);
        string t = title.ToString();
        if (t.Length == 0) return true;
        var cls = new StringBuilder(256);
        GetClassName(h, cls, 256);
        RECT r;
        if (!GetWindowRect(h, out r)) return true;
        int w = r.Right - r.Left;
        int hh = r.Bottom - r.Top;
        if (w < 96 || hh < 60) return true;
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (pid == 0) return true;
        string path = ImagePath(pid);
        if (path.Length == 0) return true;
        int ex = GetWindowLong(h, -20);
        IntPtr owner = GetWindow(h, 4);
        rows.Add(String.Join("\t", new string[] {
          h.ToInt64().ToString(), pid.ToString(), Clean(t), Clean(cls.ToString()), Clean(path),
          r.Left.ToString(), r.Top.ToString(), w.ToString(), hh.ToString(),
          IsZoomed(h) ? "1" : "0", IsIconic(h) ? "1" : "0",
          (ex & 0x80) != 0 ? "1" : "0", (ex & 0x40000) != 0 ? "1" : "0",
          owner == IntPtr.Zero ? "0" : "1"
        }));
      } catch {}
      return true;
    }, IntPtr.Zero);
    return String.Join("\n", rows.ToArray());
  }
}
"@
[MiMoonWindowEnum]::Collect()
`;

// 把 PowerShell 的制表符行解析成窗口记录；字段不齐或句柄/进程号不合法的行直接丢弃。
function parseWindowRows(raw) {
  const rows = [];
  for (const line of String(raw || '').split(/\r?\n/)) {
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 14) continue;
    const hwnd = parts[0].trim();
    const pid = Number(parts[1]);
    if (!/^\d+$/.test(hwnd) || !Number.isSafeInteger(pid) || pid <= 0) continue;
    const title = parts[2].trim();
    if (!title) continue;
    const num = (index) => {
      const value = Number(parts[index]);
      return Number.isFinite(value) ? value : 0;
    };
    rows.push({
      hwnd,
      pid,
      title,
      className: parts[3].trim(),
      path: parts[4].trim(),
      width: num(7),
      height: num(8),
      maximized: parts[9] === '1',
      minimized: parts[10] === '1',
      toolWindow: parts[11] === '1',
      appWindow: parts[12] === '1',
      hasOwner: parts[13] === '1',
    });
  }
  return rows;
}

// 句柄统一转成 BigInt 十进制字符串：source id 和 EnumWindows 输出的大小写/前导零都会被归一。
function handleKey(value) {
  const text = String(value == null ? '' : value).trim();
  return /^\d+$/.test(text) ? BigInt(text).toString() : '';
}

// 窗口标题可能相同，先按 HWND 精确匹配 source，匹配不到的再按标题补一次。
function mapSourcesToRows(rows, sources) {
  const byHandle = new Map();
  for (const source of sources) {
    const match = /^window:(\d+):\d+$/.exec(String((source && source.id) || ''));
    if (!match) continue;
    const key = handleKey(match[1]);
    if (key) byHandle.set(key, source);
  }
  const used = new Set();
  const picks = rows.map((row) => {
    const source = byHandle.get(handleKey(row.hwnd));
    if (!source) return null;
    used.add(source);
    return source;
  });
  const unused = sources.filter((source) => source && !used.has(source));
  for (let index = 0; index < rows.length; index += 1) {
    if (picks[index]) continue;
    const match = unused.find((source) => source.name === rows[index].title);
    if (!match) continue;
    picks[index] = match;
    used.add(match);
  }
  return picks;
}

// 把窗口整理成渲染层可用的选择项；过滤自己的窗口、壳层、工具浮窗与 UWP 外框。
function buildWindowChoices(rows, sources, ownPid) {
  const candidates = rows.filter((row) => {
    if (!row || !row.title) return false;
    if (row.pid === ownPid) return false;
    if (SHELL_CLASSES.has(row.className)) return false;
    if (row.toolWindow && !row.appWindow) return false;
    if (row.hasOwner && !row.appWindow) return false;
    if (!row.path || !/\.exe$/i.test(row.path)) return false;
    return true;
  });
  const picks = mapSourcesToRows(candidates, sources || []);
  const choices = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const row = candidates[index];
    const source = picks[index];
    const name = path.basename(row.path, path.extname(row.path));
    const processName = name
      .toLowerCase()
      .replace(/\.exe$/i, '')
      .replace(/[^a-z0-9._ -]/g, '')
      .slice(0, 40);
    if (!processName) continue;
    choices.push({
      id: row.hwnd,
      title: row.title,
      path: row.path,
      name,
      process: processName,
      className: row.className,
      width: Math.max(0, row.width),
      height: Math.max(0, row.height),
      maximized: Boolean(row.maximized),
      minimized: Boolean(row.minimized),
      thumb: (source && source.thumb) || '',
      icon: (source && source.appIcon) || '',
    });
  }
  return choices;
}

// 调起 PowerShell 枚举窗口；不经过 cmd，脚本走 -EncodedCommand 避免引号转义问题。
function enumerateWindows() {
  const encoded = Buffer.from(ENUM_SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encoded,
      ],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: ENUM_TIMEOUT_MS,
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(parseWindowRows(stdout));
      }
    );
  });
}

// 把 desktopCapturer 的窗口源缩成 data URL；缩略图失败不影响窗口选择（卡片会退回应用图标）。
function sourceThumbnail(source) {
  try {
    const image = source && source.thumbnail;
    if (image && !image.isEmpty()) {
      return `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`;
    }
  } catch {}
  return '';
}

function sourceIcon(source) {
  try {
    const image = source && source.appIcon;
    if (image && !image.isEmpty()) return image.toDataURL();
  } catch {}
  return '';
}

// 读取当前桌面的窗口选择项：窗口元数据来自 EnumWindows，缩略图来自 desktopCapturer。
async function listPickerWindows({ ownPid = process.pid } = {}) {
  let rows = [];
  try {
    rows = await enumerateWindows();
  } catch (error) {
    console.error('list picker windows failed', error);
    return [];
  }
  let sources = [];
  try {
    const { desktopCapturer } = require('electron');
    const captured = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: THUMBNAIL_WIDTH, height: THUMBNAIL_HEIGHT },
      fetchWindowIcons: true,
    });
    sources = captured.map((source) => ({
      id: source.id,
      name: source.name,
      thumb: sourceThumbnail(source),
      appIcon: sourceIcon(source),
    }));
  } catch (error) {
    console.error('capture picker window thumbnails failed', error);
  }
  return buildWindowChoices(rows, sources, ownPid);
}

module.exports = {
  ENUM_SCRIPT,
  parseWindowRows,
  buildWindowChoices,
  listPickerWindows,
};
