// 消息监听：注册 Windows ShellHook，接收任务栏闪动（HSHELL_FLASH）。
// 只上报“哪个进程的窗口在闪动”，不读取窗口标题或聊天内容。
// 飞书、微信、QQ 等应用在收到新消息时会闪动任务栏；应用若关闭了任务栏提醒则无法感知。
//
// ShellHook 需要一个带消息循环的隐藏窗口，且必须让 Application.Run 占住该进程主线程。
// 合并进 windows-helper 的后台 STA 线程会漏掉微信/飞书的 HSHELL_FLASH，因此消息监听
// 保留为独立的小常驻进程；SETUP 仍供 windows-helper 的完整脚本构建复用。

// ShellHook 的 C# 与启动代码。StartBackground 在后台线程里跑 Start（Start 内部 Application.Run
// 会阻塞），这样合并宿主的主线程还能继续做前台轮询。
const { spawn } = require('child_process');

const RESTART_DELAY_MS = 3000;
const MAX_RESTARTS = 4;

const SETUP = [
  '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  'Add-Type -AssemblyName System.Windows.Forms',
  'Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing @"',
  'using System;',
  'using System.Diagnostics;',
  'using System.Runtime.InteropServices;',
  'using System.Text;',
  'using System.Windows.Forms;',
  'public class MiMoonFlashHook : NativeWindow {',
  '  [DllImport("user32.dll", SetLastError = true)]',
  '  static extern bool RegisterShellHookWindow(IntPtr hWnd);',
  '  [DllImport("user32.dll")]',
  '  static extern uint RegisterWindowMessage(string name);',
  '  [DllImport("user32.dll")]',
  '  static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
  '  [DllImport("user32.dll")]',
  '  static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")]',
  '  static extern bool IsWindowVisible(IntPtr hWnd);',
  '  [DllImport("user32.dll")]',
  '  static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);',
  '  [StructLayout(LayoutKind.Sequential)]',
  '  struct RECT { public int Left; public int Top; public int Right; public int Bottom; }',
  '  static uint shellHook;',
  '  static uint taskbarCreated;',
  '  static string Esc(string value) {',
  '    if (value == null) return "";',
  '    var text = new StringBuilder(value.Length + 8);',
  '    foreach (char c in value) {',
  '      if (c == (char)92) text.Append((char)92).Append((char)92);',
  '      else if (c == (char)34) text.Append((char)92).Append((char)34);',
  '      else if (c == (char)10) text.Append((char)92).Append((char)110);',
  '      else if (c == (char)13) text.Append((char)92).Append((char)114);',
  '      else if (c == (char)9) text.Append((char)92).Append((char)116);',
  '      else if (c < 32) text.Append((char)32);',
  '      else text.Append(c);',
  '    }',
  '    return text.ToString();',
  '  }',
  '  public static void Start() {',
  '    var context = new ApplicationContext();',
  '    var hook = new MiMoonFlashHook();',
  '    hook.CreateHandle(new CreateParams { Caption = "MiMoonFlashHook", X = 0, Y = 0, Width = 10, Height = 10, Style = unchecked((int)0x80000000) });',
  '    shellHook = RegisterWindowMessage("SHELLHOOK");',
  '    taskbarCreated = RegisterWindowMessage("TaskbarCreated");',
  '    if (!RegisterShellHookWindow(hook.Handle)) {',
  '      Console.WriteLine("{\\"event\\":\\"error\\",\\"message\\":\\"register shell hook failed\\"}");',
  '      Console.Out.Flush();',
  '      return;',
  '    }',
  '    Console.WriteLine("{\\"event\\":\\"ready\\"}");',
  '    Console.Out.Flush();',
  '    Application.Run(context);',
  '  }',
  '  // 合并宿主里不能占住主线程：放到后台 STA 线程跑消息循环。',
  '  public static void StartBackground() {',
  '    var thread = new System.Threading.Thread(Start);',
  '    thread.IsBackground = true;',
  '    thread.SetApartmentState(System.Threading.ApartmentState.STA);',
  '    thread.Start();',
  '  }',
  '  protected override void WndProc(ref Message m) {',
  '    if (taskbarCreated != 0 && m.Msg == (int)taskbarCreated) {',
  '      RegisterShellHookWindow(Handle);',
  '    } else if (shellHook != 0 && m.Msg == (int)shellHook && (uint)m.WParam.ToInt64() == 0x8006) {',
  '      uint pid = 0;',
  '      GetWindowThreadProcessId(m.LParam, out pid);',
  '      string name = "";',
  '      string path = "";',
  '      try {',
  '        var process = Process.GetProcessById((int)pid);',
  '        name = process.ProcessName ?? "";',
  '        try { path = process.MainModule.FileName ?? ""; } catch { }',
  '      } catch { }',
  '      Console.WriteLine("{\\"event\\":\\"flash\\",\\"pid\\":" + pid + ",\\"name\\":\\"" + Esc(name) + "\\",\\"path\\":\\"" + Esc(path) + "\\"}");',
  '      Console.Out.Flush();',
  '    }',
  '    base.WndProc(ref m);',
  '  }',
  '}',
  '"@',
  '[MiMoonFlashHook]::StartBackground()',
].join('\n');

// 解析 ShellHook 输出：ready / error / flash 三种事件。
function parseShellEvent(line) {
  const text = String(line || '').trim();
  if (!text || text[0] !== '{') return null;
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }
  if (!payload || !payload.event) return null;
  if (payload.event === 'ready') return { event: 'ready' };
  if (payload.event === 'error') return { event: 'error', message: String(payload.message || '') };
  if (payload.event === 'flash') {
    return {
      event: 'flash',
      pid: Number(payload.pid) || 0,
      name: String(payload.name || ''),
      path: String(payload.path || ''),
    };
  }
  if (payload.event === 'window') {
    return {
      event: 'window',
      kind: payload.kind === 'created' ? 'created' : 'redraw',
      pid: Number(payload.pid) || 0,
      name: String(payload.name || ''),
      path: String(payload.path || ''),
      width: Math.max(0, Number(payload.width) || 0),
      height: Math.max(0, Number(payload.height) || 0),
    };
  }
  return null;
}

// 独立的 ShellHook 进程。合并宿主把 ShellHook 放进后台 STA 线程后，
// 微信/飞书的 HSHELL_FLASH 偶发收不到；这里按旧实现让 Application.Run
// 占住 PowerShell 主线程，只额外起一个很轻的隐藏进程，保证消息提醒可靠。
const SCRIPT = SETUP.replace(
  '[MiMoonFlashHook]::StartBackground()',
  '[MiMoonFlashHook]::Start()'
);

// 启动独立监听；返回 stop()。onFlash 接收 { pid, name, path }。
function startMessageWatcher({ onFlash, onStatus } = {}) {
  if (process.platform !== 'win32') {
    if (onStatus) onStatus({ state: 'unsupported', detail: '仅支持 Windows' });
    return { stop() {} };
  }

  let child = null;
  let buffer = '';
  let stopped = false;
  let restarts = 0;
  let restartTimer = 0;
  let lastStatus = '';

  // 统一上报状态，避免重复通知。
  function status(state, detail) {
    const key = `${state}|${detail || ''}`;
    if (key === lastStatus) return;
    lastStatus = key;
    if (typeof onStatus === 'function') onStatus({ state, detail: detail || '' });
  }

  // 逐行解析 PowerShell 的 stdout。
  function consume(chunk) {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      const event = parseShellEvent(line);
      if (!event) continue;
      if (event.event === 'ready') {
        restarts = 0;
        status('running');
      } else if (event.event === 'error') {
        status('error', event.message);
      } else if (event.event === 'flash' && typeof onFlash === 'function') {
        onFlash(event);
      }
    }
  }

  // 监听进程退出后按需重启；连续失败超过上限就停在 error 状态。
  function scheduleRestart() {
    if (stopped || restartTimer) return;
    if (restarts >= MAX_RESTARTS) {
      status('error', '监听进程多次退出');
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
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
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
      if (text) console.error('message watcher:', text.slice(0, 400));
    });
    child.on('error', (error) => {
      status('error', String((error && error.message) || error));
    });
    child.on('exit', (code) => {
      child = null;
      if (stopped) {
        status('stopped');
        return;
      }
      status('error', `监听进程退出（${code == null ? '未知' : code}）`);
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
      status('stopped');
    },
    isRunning() {
      return Boolean(child);
    },
  };
}

module.exports = { SETUP, SCRIPT, parseShellEvent, startMessageWatcher };
