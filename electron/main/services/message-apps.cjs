// 消息应用：识别已安装/正在运行的飞书、微信、QQ、钉钉、企业微信与自定义程序，
// 提取应用自身图标，并在点击消息球时唤起对应程序。
// 只读取程序路径、运行状态与图标，不读取聊天内容。

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createLruCache } = require('./lru-cache.cjs');

const PRESETS = {
  feishu: {
    processNames: ['feishu', 'lark'],
    exeNames: ['feishu.exe', 'lark.exe'],
    match: /飞书|feishu|lark/i,
    commonPaths: [
      '%LOCALAPPDATA%\\Feishu\\Feishu.exe',
      '%LOCALAPPDATA%\\Programs\\Feishu\\Feishu.exe',
      '%LOCALAPPDATA%\\ByteDance\\Feishu\\Feishu.exe',
      '%ProgramFiles%\\Feishu\\Feishu.exe',
      '%ProgramFiles(x86)%\\Feishu\\Feishu.exe',
    ],
  },
  wechat: {
    processNames: ['wechat', 'weixin'],
    exeNames: ['wechat.exe', 'weixin.exe'],
    match: /微信|wechat|weixin/i,
    commonPaths: [
      '%ProgramFiles%\\Tencent\\WeChat\\WeChat.exe',
      '%ProgramFiles(x86)%\\Tencent\\WeChat\\WeChat.exe',
      '%ProgramFiles%\\Tencent\\Weixin\\Weixin.exe',
      '%ProgramFiles(x86)%\\Tencent\\Weixin\\Weixin.exe',
      '%LOCALAPPDATA%\\Tencent\\WeChat\\WeChat.exe',
      '%LOCALAPPDATA%\\Tencent\\Weixin\\Weixin.exe',
    ],
  },
  qq: {
    processNames: ['qq'],
    exeNames: ['qq.exe'],
    match: /^QQ($|[^A-Za-z])/,
    commonPaths: [
      '%ProgramFiles%\\Tencent\\QQNT\\QQ.exe',
      '%ProgramFiles(x86)%\\Tencent\\QQNT\\QQ.exe',
      '%ProgramFiles%\\Tencent\\QQ\\Bin\\QQ.exe',
      '%ProgramFiles(x86)%\\Tencent\\QQ\\Bin\\QQ.exe',
      '%LOCALAPPDATA%\\Tencent\\QQ\\QQ.exe',
    ],
  },
  dingtalk: {
    processNames: ['dingtalk'],
    exeNames: ['dingtalk.exe'],
    match: /钉钉|dingtalk|dingding/i,
    commonPaths: [
      '%ProgramFiles%\\DingDing\\main\\current\\DingTalk.exe',
      '%ProgramFiles(x86)%\\DingDing\\main\\current\\DingTalk.exe',
      '%LOCALAPPDATA%\\DingDing\\main\\current\\DingTalk.exe',
    ],
  },
  wecom: {
    processNames: ['wxwork', 'wecom'],
    exeNames: ['wxwork.exe', 'wecom.exe'],
    match: /企业微信|wxwork|wecom/i,
    commonPaths: [
      '%ProgramFiles%\\WXWork\\WXWork.exe',
      '%ProgramFiles(x86)%\\WXWork\\WXWork.exe',
      '%ProgramFiles%\\Tencent\\WXWork\\WXWork.exe',
      '%ProgramFiles(x86)%\\Tencent\\WXWork\\WXWork.exe',
    ],
  },
};

const PROCESS_CACHE_MS = 2500;
const INSTALL_CACHE_MS = 60000;
const ICON_CACHE_MS = 10 * 60 * 1000;

let processCache = { at: 0, list: [] };
let installCache = { at: 0, list: [] };
const iconCache = createLruCache(120);

// 把 Windows 环境变量写进候选路径。
function expandEnv(value) {
  return String(value || '').replace(/%([^%]+)%/g, (match, name) => {
    const key = Object.keys(process.env).find(
      (item) => item.toLowerCase() === String(name).toLowerCase()
    );
    return key && process.env[key] ? process.env[key] : match;
  });
}

// 统一路径比较：去掉引号、长路径前缀并转小写。
function normalizePath(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^\\\\\?\\/, '')
    .replace(/\//g, '\\')
    .toLowerCase();
}

// 判断两个程序路径是否相同。
function samePath(a, b) {
  const left = normalizePath(a);
  const right = normalizePath(b);
  return Boolean(left && right && left === right);
}

// 程序文件名（不含扩展名）。
function baseName(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  return path.basename(text, path.extname(text)).toLowerCase();
}

// 进程名与预设名的匹配（例如 Feishu / feishu）。
function processMatches(preset, name) {
  const value = String(name || '').toLowerCase().replace(/\.exe$/i, '');
  return Boolean(value && preset.processNames.includes(value));
}

// 判断一个消息应用配置是否命中某个前台/闪动进程。
// 预置应用按进程名匹配，自定义应用按完整路径或文件名匹配。
function matchFlash(app, event) {
  if (!app || !app.enabled || !event) return false;
  const name = String(event.name || '').toLowerCase().replace(/\.exe$/i, '');
  const eventPath = String(event.path || '');
  if (app.custom) {
    if (samePath(event.path, app.path)) return true;
    return Boolean(app.path) && baseName(app.path) === baseName(event.path) && Boolean(name);
  }
  const preset = PRESETS[app.id];
  if (!preset) return false;
  if (processMatches(preset, name)) return true;
  const exe = baseName(eventPath);
  return Boolean(exe) && preset.exeNames.includes(exe);
}

// 解析 DisplayIcon；可能带 ",0" 这样的索引后缀。
function parseDisplayIcon(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  const match = /^"([^"]+)"/.exec(text);
  if (match) return match[1];
  return text.replace(/,\s*-?\d+\s*$/, '').trim();
}

// 同步读取注册表值；失败时返回空字符串。
function registryValue(key, name) {
  try {
    const { execFileSync } = require('child_process');
    const output = execFileSync(
      'reg.exe',
      ['query', key, '/v', name],
      { encoding: 'utf8', windowsHide: true, timeout: 1200 }
    );
    const line = String(output)
      .split(/\r?\n/)
      .find((item) => item.trim().toLowerCase().startsWith(name.toLowerCase()));
    if (!line) return '';
    const parts = line.trim().split(/\s{2,}/);
    return parts.length ? parts[parts.length - 1].trim() : '';
  } catch {
    return '';
  }
}

// 读取正在运行的进程与完整路径；失败时返回空列表。
function listProcesses(force) {
  const now = Date.now();
  if (!force && processCache.list.length && now - processCache.at < PROCESS_CACHE_MS) {
    return Promise.resolve(processCache.list);
  }
  const script = [
    '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path } |',
    'ForEach-Object { "$($_.ProcessName)`t$($_.Path)`t$($_.MainWindowTitle)" }',
  ].join('\n');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve(processCache.list);
          return;
        }
        const list = [];
        for (const line of String(stdout).split(/\r?\n/)) {
          const item = line.trim();
          if (!item) continue;
          const index = item.indexOf('\t');
          if (index <= 0) continue;
          const rest = item.slice(index + 1);
          const split = rest.indexOf('\t');
          const file = (split >= 0 ? rest.slice(0, split) : rest).trim();
          const title = (split >= 0 ? rest.slice(split + 1) : '').trim();
          if (!file) continue;
          list.push({
            name: item.slice(0, index).toLowerCase(),
            path: file,
            title,
          });
        }
        processCache = { at: now, list };
        resolve(list);
      }
    );
  });
}

// 判断程序是否位于 Windows 目录（系统进程默认在编辑器里隐藏）。
function isSystemPath(exe) {
  const windows = normalizePath(process.env.WINDIR || 'C:\\Windows');
  const target = normalizePath(exe);
  return Boolean(windows && target && target.startsWith(windows + '\\'));
}

// 合并正在运行的程序（同一 exe 多进程只显示一行），供“选择运行中的程序”窗口使用。
async function listRunningPrograms() {
  const processes = await listProcesses(true);
  const own = normalizePath(process.execPath);
  const byPath = new Map();
  for (const item of processes) {
    const exe = String(item.path || '').trim();
    if (!exe || !/\.exe$/i.test(exe)) continue;
    const key = normalizePath(exe);
    if (!key || key === own || key.includes('\\node_modules\\electron\\')) continue;
    const exist = byPath.get(key);
    if (exist) {
      if (!exist.title && item.title) exist.title = item.title;
      exist.instances += 1;
      continue;
    }
    byPath.set(key, {
      path: exe,
      name: path.basename(exe, path.extname(exe)),
      process: item.name || baseName(exe),
      title: item.title || '',
      system: isSystemPath(exe),
      instances: 1,
    });
  }
  return Array.from(byPath.values())
    .sort((a, b) => {
      if (a.system !== b.system) return a.system ? 1 : -1;
      const aw = a.title ? 0 : 1;
      const bw = b.title ? 0 : 1;
      if (aw !== bw) return aw - bw;
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    })
    .slice(0, 160);
}

// 读取卸载项里的程序安装信息；用于在程序未运行时也能找到安装路径。
function listInstalls(force) {
  const now = Date.now();
  if (!force && installCache.list.length && now - installCache.at < INSTALL_CACHE_MS) {
    return Promise.resolve(installCache.list);
  }
  const script = [
    '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$roots = @(',
    "'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
    "'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',",
    "'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'",
    ');',
    'Get-ItemProperty $roots -ErrorAction SilentlyContinue |',
    "Where-Object { $_.DisplayName } |",
    'Select-Object DisplayName, DisplayIcon, InstallLocation |',
    'ConvertTo-Json -Compress',
  ].join('\n');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve(installCache.list);
          return;
        }
        try {
          const text = String(stdout).trim();
          if (!text) {
            resolve([]);
            return;
          }
          const parsed = JSON.parse(text);
          const list = (Array.isArray(parsed) ? parsed : [parsed])
            .filter((item) => item && item.DisplayName)
            .map((item) => ({
              name: String(item.DisplayName || ''),
              icon: parseDisplayIcon(item.DisplayIcon),
              location: String(item.InstallLocation || '')
                .replace(/^["']|["']$/g, '')
                .trim(),
            }));
          installCache = { at: now, list };
          resolve(list);
        } catch {
          resolve(installCache.list);
        }
      }
    );
  });
}

// 从安装目录的 app.* 子目录里找最新版本的 exe（飞书升级后路径会变）。
function findVersionedExe(root, exeNames) {
  for (const name of exeNames) {
    const direct = path.join(root, name);
    if (fs.existsSync(direct)) return direct;
  }
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    const candidates = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^app\./i.test(entry.name)) continue;
      for (const name of exeNames) {
        const file = path.join(root, entry.name, name);
        try {
          const stat = fs.statSync(file);
          if (stat.isFile()) candidates.push({ file, at: stat.mtimeMs });
        } catch {
          // Missing versioned copies are harmless.
        }
      }
    }
    candidates.sort((a, b) => b.at - a.at);
    if (candidates.length) return candidates[0].file;
  } catch {
    // Missing install directory is harmless.
  }
  return '';
}

// 从卸载项解析预置应用的可执行文件路径。
function resolveFromInstalls(preset, installs) {
  for (const item of installs) {
    if (!preset.match.test(item.name)) continue;
    const icon = item.icon;
    if (icon && /\.exe$/i.test(icon) && fs.existsSync(icon)) return icon;
    const roots = [];
    if (icon) roots.push(path.dirname(icon));
    if (item.location) roots.push(item.location);
    for (const root of roots) {
      const found = findVersionedExe(root, preset.exeNames);
      if (found) return found;
    }
  }
  return '';
}

// 解析预置应用的安装路径：运行中的进程优先，其次注册表/常见安装目录。
function resolvePresetPath(preset, processes, installs) {
  for (const process of processes) {
    if (processMatches(preset, process.name)) return process.path;
    if (preset.exeNames.includes(baseName(process.path) + '.exe')) return process.path;
  }
  const fromInstall = resolveFromInstalls(preset, installs);
  if (fromInstall) return fromInstall;
  for (const candidate of preset.commonPaths) {
    const expanded = expandEnv(candidate);
    if (expanded && fs.existsSync(expanded)) return expanded;
  }
  return '';
}

// 读取应用图标，缩放为 96px 并返回 data URL；按路径修改时间缓存。
function iconDataUrl(file) {
  return new Promise((resolve) => {
    const source = String(file || '').trim();
    if (!source || !fs.existsSync(source)) {
      resolve('');
      return;
    }
    let stamp = 0;
    try {
      stamp = fs.statSync(source).mtimeMs;
    } catch {
      resolve('');
      return;
    }
    const cacheKey = `${normalizePath(source)}|${stamp}`;
    const cached = iconCache.get(cacheKey);
    if (cached && Date.now() - cached.at < ICON_CACHE_MS) {
      resolve(cached.icon);
      return;
    }

    const script = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.Drawing',
      'Add-Type @"',
      'using System;',
      'using System.Runtime.InteropServices;',
      'public static class MiMoonIcon {',
      '  [DllImport("user32.dll", CharSet = CharSet.Unicode)]',
      '  public static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint count, uint flags);',
      '  [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr hIcon);',
      '}',
      '"@',
      '$file = $env:MI_ICON_FILE',
      '$icons = New-Object IntPtr[] 1',
      '$ids = New-Object uint32[] 1',
      '$n = 0',
      'if ($file.ToLower().EndsWith(".ico")) {',
      '  $source = [System.Drawing.Icon]::new($file, 256, 256)',
      '  $n = 1',
      '} else {',
      '  $n = [MiMoonIcon]::PrivateExtractIcons($file, 0, 256, 256, $icons, $ids, 1, 0)',
      '  if ($n -gt 0) { $source = [System.Drawing.Icon]::FromHandle($icons[0]) }',
      '}',
      'if ($n -le 0 -or $null -eq $source) { exit 2 }',
      '$bitmap = $source.ToBitmap()',
      '$size = 96',
      '$target = New-Object System.Drawing.Bitmap $size, $size',
      '$graphics = [System.Drawing.Graphics]::FromImage($target)',
      '$graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
      '$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality',
      '$graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality',
      '$graphics.DrawImage($bitmap, 0, 0, $size, $size)',
      '$stream = New-Object System.IO.MemoryStream',
      '$target.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)',
      '[Convert]::ToBase64String($stream.ToArray())',
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 1024 * 1024,
        env: { ...process.env, MI_ICON_FILE: source },
      },
      (error, stdout) => {
        if (error) {
          resolve('');
          return;
        }
        const base64 = String(stdout).trim();
        const icon = base64 ? `data:image/png;base64,${base64}` : '';
        if (icon) iconCache.set(cacheKey, { at: Date.now(), icon });
        resolve(icon);
      }
    );
  });
}

// 扫描全部消息应用：路径、运行状态与图标。
async function scan(settings) {
  const apps = Array.isArray(settings && settings.messageApps) ? settings.messageApps : [];
  const [processes, installs] = await Promise.all([listProcesses(true), listInstalls()]);
  const result = [];
  for (const app of apps) {
    const preset = PRESETS[app.id];
    let appPath = '';
    let running = false;
    if (preset) {
      const runningProcess = processes.find((process) => processMatches(preset, process.name));
      if (runningProcess) {
        appPath = runningProcess.path;
      } else if (app.path && fs.existsSync(app.path)) {
        // 用户手动指定过路径时优先使用，避免自动检测到旧版本目录。
        appPath = app.path;
      } else {
        appPath = resolvePresetPath(preset, processes, installs);
      }
      running = processes.some(
        (process) =>
          processMatches(preset, process.name) ||
          (appPath && samePath(process.path, appPath))
      );
    } else {
      appPath = app.path && fs.existsSync(app.path) ? app.path : '';
      running = Boolean(appPath) && processes.some((process) => samePath(process.path, appPath));
    }
    const icon = appPath ? await iconDataUrl(appPath) : '';
    result.push({
      id: app.id,
      name: app.name,
      path: appPath,
      enabled: app.enabled !== false,
      custom: Boolean(app.custom),
      running,
      icon,
    });
  }
  return result;
}

// 获取单个应用的图标（用于新增自定义程序或首次消息）。
async function iconFor(app) {
  if (!app || !app.path) return '';
  return iconDataUrl(app.path);
}

// 打开/唤起程序。微信 4.x 登录后主窗口会隐藏到托盘，MainWindowHandle 为 0；
// 直接 ShowWindow 出来的窗口微信内部仍认为在托盘里，画面在但点击无响应。
// 因此微信优先发送 Ctrl+Alt+W 让微信自己打开主窗口，未成功再点它自己的托盘图标，
// 最后才回退到枚举隐藏窗口 + ShowWindow。
function openApp(app) {
  return new Promise((resolve) => {
    const exe = String((app && app.path) || '').trim();
    if (!exe || !fs.existsSync(exe)) {
      resolve({ ok: false, reason: 'missing' });
      return;
    }
    const name = path.basename(exe, path.extname(exe));
    const script = [
      '$ErrorActionPreference = "SilentlyContinue"',
      'Add-Type @"',
      'using System;',
      'using System.Text;',
      'using System.Runtime.InteropServices;',
      'public static class MiMoonWindow {',
      '  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);',
      '  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);',
      '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
      '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder s, int n);',
      '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int n);',
      '  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);',
      '  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);',
      '  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);',
      '  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);',
      '  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);',
      '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
      '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
      '  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);',
      '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);',
      '  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint data, UIntPtr extra);',
      '  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);',
      '  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }',
      '  public static void ClickAt(int x, int y) {',
      '    SetCursorPos(x, y);',
      '    System.Threading.Thread.Sleep(40);',
      '    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);',
      '    System.Threading.Thread.Sleep(40);',
      '    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);',
      '  }',
      '  public static void PressWeChatHotkey() {',
      '    keybd_event(0x11, 0, 0, UIntPtr.Zero);',
      '    keybd_event(0x12, 0, 0, UIntPtr.Zero);',
      '    keybd_event(0x57, 0, 0, UIntPtr.Zero);',
      '    keybd_event(0x57, 0, 2, UIntPtr.Zero);',
      '    keybd_event(0x12, 0, 2, UIntPtr.Zero);',
      '    keybd_event(0x11, 0, 2, UIntPtr.Zero);',
      '  }',
      '  public static void PressFeishuHotkey() {',
      '    keybd_event(0x11, 0, 0, UIntPtr.Zero);',
      '    keybd_event(0x10, 0, 0, UIntPtr.Zero);',
      '    keybd_event(0x57, 0, 0, UIntPtr.Zero);',
      '    keybd_event(0x57, 0, 2, UIntPtr.Zero);',
      '    keybd_event(0x10, 0, 2, UIntPtr.Zero);',
      '    keybd_event(0x11, 0, 2, UIntPtr.Zero);',
      '  }',
      '  public static void Activate(IntPtr hWnd) {',
      '    if (!SetForegroundWindow(hWnd)) SwitchToThisWindow(hWnd, true);',
      '    SwitchToThisWindow(hWnd, true);',
      '  }',
      '  public static IntPtr Pick(uint pid, bool wechat) {',
      '    IntPtr best = IntPtr.Zero;',
      '    long bestScore = -1;',
      '    EnumWindows((h, l) => {',
      '      uint owner;',
      '      GetWindowThreadProcessId(h, out owner);',
      '      if (owner != pid) return true;',
      '      var clsBuf = new StringBuilder(512);',
      '      GetClassName(h, clsBuf, 512);',
      '      string cls = clsBuf.ToString();',
      '      var titleBuf = new StringBuilder(512);',
      '      GetWindowText(h, titleBuf, 512);',
      '      string title = titleBuf.ToString();',
      '      RECT rect;',
      '      GetWindowRect(h, out rect);',
      '      int w = rect.Right - rect.Left;',
      '      int hgt = rect.Bottom - rect.Top;',
      '      if (w < 160 || hgt < 120) return true;',
      '      if (cls == "IME" || cls.StartsWith("SoPY_") || cls.StartsWith("MSCTFIME") ||',
      '          cls == "Base_PowerMessageWindow" || cls.StartsWith("DisplayICC") ||',
      '          cls.StartsWith("Chrome_SystemMessageWindow") || cls.Contains("TrayIconMessageWindow")) return true;',
      '      bool visible = IsWindowVisible(h);',
      '      bool tool = (GetWindowLong(h, -20) & 0x80) != 0;',
      '      if (!wechat && tool) return true;',
      '      if (wechat) {',
      '        bool clsOk = cls == "WeChatMainWndForPC" ||',
      '          (cls.StartsWith("Qt") && cls.EndsWith("QWindowIcon"));',
      '        bool titleOk = title.Contains("\\u5fae\\u4fe1") || title.Contains("WeChat") || title.Contains("Weixin");',
      '        if (!clsOk || !titleOk || w < 300 || hgt < 250) return true;',
      '      } else if (title.Length == 0 && !visible) {',
      '        return true;',
      '      }',
      '      long score = (visible ? 1000000000L : 0) + (long)w * hgt;',
      '      if (score > bestScore) { bestScore = score; best = h; }',
      '      return true;',
      '    }, IntPtr.Zero);',
      '    return best;',
      '  }',
      '}',
      '"@',
      '$exe = $env:MI_APP_EXE',
      '$name = $env:MI_APP_NAME',
      '$isWeChat = ([System.IO.Path]::GetFileName($exe).ToLowerInvariant() -match "weixin|wechat")',
      '$isFeishu = ($name -match "feishu|lark")',
      '$isQQ = ($name -match "^qq$")',
      '$isDingTalk = ($name -match "dingtalk")',
      '$isWeCom = ($name -match "wxwork|wecom|wework")',
      '$trayPattern = ""',
      'if ($isWeChat) { $trayPattern = "\\u5fae\\u4fe1|WeChat|Weixin" }',
      'elseif ($isFeishu) { $trayPattern = "\\u98de\\u4e66|Feishu|Lark" }',
      'elseif ($isQQ) { $trayPattern = "QQ" }',
      'elseif ($isDingTalk) { $trayPattern = "\\u9489\\u9489|DingTalk" }',
      'elseif ($isWeCom) { $trayPattern = "\\u4f01\\u4e1a\\u5fae\\u4fe1|WeCom|WeWork|WXWork" }',
      '$procs = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {',
      '  if ($isWeChat) {',
      '    # 微信 4.x 同时有 Weixin 主进程和 WeChatAppEx 插件进程；',
      '    # 即使设置缓存误把路径指到插件 exe，也要按窗口找到真正的微信主进程。',
      '    return ($_.ProcessName -match "weixin|wechat" -or',
      '      ($_.Path -and [System.IO.Path]::GetFileName($_.Path) -match "weixin|wechat"))',
      '  }',
      '  return ($_.ProcessName -eq $name -or ($_.Path -and $_.Path -ieq $exe))',
      '} | Sort-Object StartTime)',
      '$pickProcs = $procs',
      'if ($isWeChat) {',
      '  # 只在 Weixin/WeChat 主进程里找主窗口；WeChatAppEx 是插件进程，窗口不能当微信主界面。',
      '  $mainProcs = @($procs | Where-Object { $_.ProcessName -match "^(weixin|wechat)$" })',
      '  if ($mainProcs.Count -gt 0) { $pickProcs = $mainProcs }',
      '}',
      '$hwnd = [IntPtr]::Zero',
      'foreach ($proc in $pickProcs) {',
      '  $candidate = [MiMoonWindow]::Pick([uint32]$proc.Id, $isWeChat)',
      '  if ($candidate -ne [IntPtr]::Zero) { $hwnd = $candidate; break }',
      '}',
      'function Get-VisibleMainWindow {',
      '  foreach ($proc in $pickProcs) {',
      '    $candidate = [MiMoonWindow]::Pick([uint32]$proc.Id, $isWeChat)',
      '    if ($candidate -ne [IntPtr]::Zero -and [MiMoonWindow]::IsWindowVisible($candidate)) { return $candidate }',
      '  }',
      '  return [IntPtr]::Zero',
      '}',
      '# 没找到可见主窗口时也要先让应用自己从托盘打开，不能直接 Start-Process，',
      '# 否则微信会在已有主窗口的情况下另开一个登录界面。',
      'if ($trayPattern -and ($hwnd -eq [IntPtr]::Zero -or -not [MiMoonWindow]::IsWindowVisible($hwnd))) {',
      '  # Let the app own tray icon open the real main window; avoid ShowWindow ghost.',
      '  try {',
      '    Add-Type -AssemblyName UIAutomationClient',
      '    Add-Type -AssemblyName UIAutomationTypes',
      '    function Find-TrayButton {',
      '      $root = [System.Windows.Automation.AutomationElement]::RootElement',
      '      $prop = [System.Windows.Automation.AutomationElement]::ClassNameProperty',
      '      $cond = New-Object System.Windows.Automation.PropertyCondition -ArgumentList $prop, "SystemTray.NormalButton"',
      '      $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)',
      '      foreach ($item in $items) {',
      '        if ($item.Current.Name -match $trayPattern) { return $item }',
      '      }',
      '      return $null',
      '    }',
      '    function Find-OverflowButton {',
      '      $root = [System.Windows.Automation.AutomationElement]::RootElement',
      '      $prop = [System.Windows.Automation.AutomationElement]::ControlTypeProperty',
      '      $cond = New-Object System.Windows.Automation.PropertyCondition -ArgumentList $prop, ([System.Windows.Automation.ControlType]::Button)',
      '      $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)',
      '      foreach ($item in $items) {',
      '        if ($item.Current.Name -match "\\u9690\\u85cf.*\\u56fe\\u6807|Show hidden icons") { return $item }',
      '      }',
      '      return $null',
      '    }',
      '    function Click-TrayElement($item) {',
      '      if (-not $item) { return $false }',
      '      $rect = $item.Current.BoundingRectangle',
      '      if ($rect.Width -le 0 -or $rect.Height -le 0) { return $false }',
      '      [MiMoonWindow]::ClickAt([int]($rect.X + $rect.Width / 2), [int]($rect.Y + $rect.Height / 2))',
      '      return $true',
      '    }',
      '    function Find-TaskbarButton {',
      '      $root = [System.Windows.Automation.AutomationElement]::RootElement',
      '      $prop = [System.Windows.Automation.AutomationElement]::ControlTypeProperty',
      '      $cond = New-Object System.Windows.Automation.PropertyCondition -ArgumentList $prop, ([System.Windows.Automation.ControlType]::Button)',
      '      $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)',
      '      foreach ($item in $items) {',
      '        try {',
      '          if ($item.Current.Name -match $trayPattern -and $item.Current.Name -match "\\u8fd0\\u884c\\u7a97\\u53e3|running window") { return $item }',
      '        } catch {}',
      '      }',
      '      return $null',
      '    }',
      '    function Activate-TrayWindow($hWnd) {',
      '      if ($hWnd -eq [IntPtr]::Zero) { return }',
      '      [MiMoonWindow]::Activate($hWnd)',
      '      if ([MiMoonWindow]::GetForegroundWindow() -eq $hWnd) { return }',
      '      $taskbar = Find-TaskbarButton',
      '      if ($taskbar) {',
      '        [void](Click-TrayElement $taskbar)',
      '        Start-Sleep -Milliseconds 500',
      '      }',
      '      if ([MiMoonWindow]::GetForegroundWindow() -ne $hWnd) { [MiMoonWindow]::Activate($hWnd) }',
      '    }',
      '    # WeChat: hotkey first; other apps go straight to the tray icon.',
      '    if ($isWeChat) {',
      '      [MiMoonWindow]::PressWeChatHotkey()',
      '      Start-Sleep -Milliseconds 1000',
      '      $visible = Get-VisibleMainWindow',
      '      if ($visible -ne [IntPtr]::Zero) {',
      '        [MiMoonWindow]::Activate($visible)',
      '        exit 0',
      '      }',
      '    }',
      '    # Feishu: Ctrl+Shift+W opens/hides Feishu when Global shortcut is enabled.',
      '    if ($isFeishu) {',
      '      [MiMoonWindow]::PressFeishuHotkey()',
      '      Start-Sleep -Milliseconds 1000',
      '      $visible = Get-VisibleMainWindow',
      '      if ($visible -ne [IntPtr]::Zero) {',
      '        [MiMoonWindow]::Activate($visible)',
      '        exit 0',
      '      }',
      '    }',
      '    $tray = Find-TrayButton',
      '    if (-not $tray) {',
      '      $overflow = Find-OverflowButton',
      '      if ($overflow) {',
      '        [void](Click-TrayElement $overflow)',
      '        Start-Sleep -Milliseconds 500',
      '        $tray = Find-TrayButton',
      '      }',
      '    }',
      '    if ($tray) {',
      '      $visible = Get-VisibleMainWindow',
      '      if ($visible -ne [IntPtr]::Zero) {',
      '        Activate-TrayWindow $visible',
      '        exit 0',
      '      }',
      '      [void](Click-TrayElement $tray)',
      '      Start-Sleep -Milliseconds 800',
      '      $visible = Get-VisibleMainWindow',
      '      if ($visible -ne [IntPtr]::Zero) {',
      '        Activate-TrayWindow $visible',
      '        exit 0',
      '      }',
      '    }',
      '  } catch {}',
      '}',
      'if ($hwnd -ne [IntPtr]::Zero) {',
      '  if ([MiMoonWindow]::IsIconic($hwnd)) {',
      '    [void][MiMoonWindow]::ShowWindowAsync($hwnd, 9)',
      '  } else {',
      '    [void][MiMoonWindow]::ShowWindowAsync($hwnd, 5)',
      '  }',
      '  Start-Sleep -Milliseconds 120',
      '  [MiMoonWindow]::Activate($hwnd)',
      '  exit 0',
      '}',
      '$launchExe = $exe',
      'if ($isWeChat) {',
      '  $real = $procs | Where-Object { $_.ProcessName -match "^(weixin|wechat)$" -and $_.Path } | Select-Object -First 1',
      '  if ($real) { $launchExe = $real.Path }',
      '}',
      'Start-Process -FilePath $launchExe',
    ].join('\n');
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        windowsHide: true,
        stdio: 'ignore',
        env: { ...process.env, MI_APP_EXE: exe, MI_APP_NAME: name },
      }
    );
    child.on('error', () => resolve({ ok: false, reason: 'spawn' }));
    child.on('exit', (code) => resolve({ ok: code === 0, reason: code === 0 ? '' : 'launch' }));
    child.unref();
    setTimeout(() => resolve({ ok: true }), 1500);
  });
}

module.exports = {
  PRESETS,
  scan,
  iconDataUrl,
  iconFor,
  openApp,
  matchFlash,
  samePath,
  normalizePath,
  listProcesses,
  listInstalls,
  listRunningPrograms,
};
