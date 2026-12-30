// Windows 辅助进程：一个常驻 PowerShell 同时托管三件事
//   1) 前台窗口轮询 + 鼠标钩子（foreground-watcher 的脚本片段）
//   2) 全局键盘钩子（keyboard-watcher 的脚本片段）
//   3) 任务栏闪动 ShellHook（message-watcher 的脚本片段）
//
// 以前最多会有三个隐藏 PowerShell 进程（每个宿主约 50–68MB），合并成一个后省下两份宿主开销。
// 脚本统一写进临时 .ps1 再用 -File 拉起：合并后脚本约 2 万多字符，走 -Command 接近命令行上限。
//
// stdout 复用一份，按行分流（顺序有讲究：KEY / ShellHook 事件 / 前台 JSON 形状不重叠）：
//   KEY <vk> [修饰键位掩码] → 键盘
//   带 event 的 JSON   → ShellHook（ready / error / flash）
//   MOUSE / HOVER / 带 name 的 JSON → 前台与鼠标
//
// 隐藏窗口 / 钩子都需要 STA；合并宿主带 -STA 启动，ShellHook 再在后台 STA 线程跑消息循环。

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const foreground = require('./foreground-watcher.cjs');
const keyboard = require('./keyboard-watcher.cjs');
const shell = require('./message-watcher.cjs');

const RESTART_DELAY_MS = 3000;
const MAX_RESTARTS = 4;
const STABLE_MS = 30000;

// 拼接合并脚本：前台 setup →（按需）键盘 setup →（按需）ShellHook setup → 前台轮询主循环。
// 键盘 / ShellHook 只在对应功能开启时编进脚本：既避免没开功能也装全局钩子，
// 也让关闭时不加载 WinForms（省十几 MB）。切换这两个开关时由调用方重启一次宿主。
// labels 固定 true：键值总是送出，是否用于键帽由主进程按设置决定，避免开关切换时重启宿主。
function buildHelperScript(options = {}) {
  const parts = [foreground.SETUP];
  if (options.keyboard !== false) parts.push(keyboard.buildSetup(true));
  if (options.shell !== false) parts.push(shell.SETUP);
  parts.push(foreground.LOOP);
  return parts.join('\n');
}

// 分派一行输出；返回事件类型，便于测试与排查。
function dispatchHelperLine(raw, handlers) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return '';
  if (text === 'KEY hook failed' || text === 'MOUSE hook failed') return 'diagnostic';
  const target = handlers || {};
  if (text.startsWith('KEY ')) {
    const payload = keyboard.parseKeyLine(text);
    if (payload && typeof target.onKey === 'function') target.onKey(payload);
    return 'key';
  }
  const shellEvent = text[0] === '{' ? shell.parseShellEvent(text) : null;
  if (shellEvent) {
    if (shellEvent.event === 'ready') {
      if (typeof target.onShellReady === 'function') target.onShellReady();
    } else if (shellEvent.event === 'error') {
      if (typeof target.onShellError === 'function') target.onShellError(shellEvent.message);
    } else if (shellEvent.event === 'flash' && typeof target.onFlash === 'function') {
      target.onFlash(shellEvent);
    } else if (shellEvent.event === 'window' && typeof target.onWindow === 'function') {
      target.onWindow(shellEvent);
    }
    return 'shell';
  }
  // 其余交给前台解析器（MOUSE / HOVER / 前台 JSON）：它用 onChange 这个名字，
  // 合并宿主对外统一叫 onForeground，这里做一次转接。
  foreground.dispatchLine(text, {
    onChange: target.onForeground,
    onMouse: target.onMouse,
    onHover: target.onHover,
    onPointer: target.onPointer,
  });
  return 'foreground';
}

// 把合并脚本写到临时目录；-File 启动比 -Command 更稳，也方便排查。
function writeHelperScript(script) {
  const file = path.join(os.tmpdir(), `mimoon-windows-helper-${process.pid}.ps1`);
  try {
    fs.writeFileSync(file, `\ufeff${script}`, 'utf8');
  } catch (error) {
    console.error('write windows helper script failed', error);
    return '';
  }
  return file;
}

// 启动合并宿主；handlers 接收 onForeground/onMouse/onHover/onPointer/onKey/onFlash/onShellReady/onShellError。
// options.keyboard / options.shell 决定是否把对应能力编进脚本（见 buildHelperScript）。
function startWindowsHelper(handlers = {}, options = {}) {
  if (process.platform !== 'win32') return { stop() {}, isRunning: () => false };

  const script = buildHelperScript({
    keyboard: options.keyboard !== false,
    shell: options.shell !== false,
  });
  const scriptFile = writeHelperScript(script);
  if (!scriptFile) return { stop() {}, isRunning: () => false };

  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;
  let child = null;
  let buffer = '';
  let stopped = false;
  let restarts = 0;
  let restartTimer = 0;
  let stableTimer = 0;

  // 状态去重后上报给主进程（消息提醒状态会显示在设置里）。
  function status(state, detail) {
    if (!onStatus) return;
    try {
      onStatus({ state, detail: detail || '' });
    } catch (error) {
      console.error('windows helper status failed', error);
    }
  }

  // 同一次启动里限制重启次数，避免坏环境下无限拉起 PowerShell。
  function scheduleRestart() {
    if (stopped || restartTimer) return;
    if (restarts >= MAX_RESTARTS) {
      status('error', '辅助进程多次退出');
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
          '-File',
          scriptFile,
        ],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
      );
    } catch (error) {
      status('error', String((error && error.message) || error));
      scheduleRestart();
      return;
    }
    status('starting');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        try {
          dispatchHelperLine(line, handlers);
        } catch (error) {
          console.error('windows helper dispatch failed', error);
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      const text = String(chunk).trim();
      if (text) console.error('windows helper:', text.slice(0, 400));
    });
    child.on('error', (error) => {
      status('error', String((error && error.message) || error));
    });
    child.on('exit', (code) => {
      child = null;
      clearTimeout(stableTimer);
      stableTimer = 0;
      if (stopped) {
        status('stopped');
        return;
      }
      status('error', `辅助进程退出（${code == null ? '未知' : code}）`);
      scheduleRestart();
    });
    // 稳定运行一段时间后把重试次数清零；偶发崩溃不会耗尽重启额度。
    stableTimer = setTimeout(() => {
      stableTimer = 0;
      restarts = 0;
      status('running');
    }, STABLE_MS);
  }

  spawnChild();

  return {
    stop() {
      stopped = true;
      clearTimeout(restartTimer);
      restartTimer = 0;
      clearTimeout(stableTimer);
      stableTimer = 0;
      if (child && !child.killed) child.kill();
      child = null;
      try {
        fs.unlinkSync(scriptFile);
      } catch {
        // 临时脚本可能已经被清理。
      }
      status('stopped');
    },
    isRunning() {
      return Boolean(child);
    },
    scriptFile,
  };
}

module.exports = { startWindowsHelper, buildHelperScript, dispatchHelperLine };
