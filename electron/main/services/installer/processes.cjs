// 进程辅助：检测正在运行的 miMoon 实例，并在用户确认后结束它们。
// 安装器自身也是 miMoon.exe，因此始终按 PID 操作并排除安装器进程。

const { spawn, spawnSync } = require('child_process');
const os = require('os');
const path = require('path');

// 系统 PowerShell 的完整路径；缺失时回退到 PATH 中的 powershell.exe。
function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const candidate = path.join(
    root,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  try {
    if (require('fs').existsSync(candidate)) return candidate;
  } catch {
    // 回退到 PATH。
  }
  return 'powershell.exe';
}

// 以隐藏窗口执行一段 PowerShell；脚本通过 UTF-16LE Base64 传入，避免编码与策略问题。
// 强制控制台以 UTF-8 输出，保证中文用户名路径在 JSON 里不被截断/乱码。
function runPowerShell(script) {
  const wrapped = [
    '$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    script,
  ].join('\n');
  const encoded = Buffer.from(String(wrapped), 'utf16le').toString('base64');
  return spawnSync(
    powershellPath(),
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { windowsHide: true, encoding: 'utf8', timeout: 20000 }
  );
}

// 启动一个后台 PowerShell（安装/更新/卸载助手用）：应用退出后它继续执行到脚本结束。
// 两道约束决定了这里必须用 cmd 的 start 中转，直接 spawn 的两种写法都不行：
// 1. 直接 detached：Windows 给子进程 DETACHED_PROCESS（没有控制台），而 powershell.exe 是
//    控制台程序，会在执行命令之前就退出（退出码 0、脚本一行不跑），表现为“助手启动了但什么也没做”。
// 2. 直接普通 spawn：子进程会随应用的进程一起结束，卸载/更新脚本没机会删文件。
// start 会为新进程单独开一个控制台（再由 -WindowStyle Hidden 隐藏），detached 的 cmd 则把助手
// 从本进程的进程组里剥离出去，cmd 自身启动后立即退出，助手因此不随应用结束。
function spawnHiddenPowerShell(script, environment) {
  const encoded = Buffer.from(String(script), 'utf16le').toString('base64');
  return spawnHiddenPowerShellArgs(['-EncodedCommand', encoded], environment);
}

// 脚本较长时必须走 .ps1 文件：cmd.exe 的命令行上限是 8191 字符，
// 长脚本的 -EncodedCommand 会被直接判成“命令行太长”，助手一行都不会跑（更新脚本就会超过）。
function spawnHiddenPowerShellFile(filePath, environment) {
  return spawnHiddenPowerShellArgs(['-File', String(filePath)], environment);
}

// 拼出 cmd start 的启动参数并后台拉起；返回子进程（cmd 自身）。
function spawnHiddenPowerShellArgs(powerShellArgs, environment) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.ComSpec || 'cmd.exe',
      [
        '/d',
        '/c',
        'start',
        '',
        '/min',
        powershellPath(),
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        ...powerShellArgs,
      ],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        // 不要在安装目录里启动助手，否则当前目录会阻止删除/改名安装目录。
        cwd: os.tmpdir(),
        env: { ...process.env, ...environment },
      }
    );
    child.once('error', reject);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve(child);
    };
    child.once('spawn', finish);
    // 某些受限环境不会触发 spawn/error；超时后按已启动处理，避免应用卡住。
    const timer = setTimeout(finish, 1500);
    if (timer.unref) timer.unref();
  });
}

// 列出正在运行的 miMoon.exe：进程号与可执行文件路径。
function listMiMoonProcesses() {
  const script = [
    "$items = @(Get-CimInstance Win32_Process -Filter \"Name='miMoon.exe'\" -ErrorAction SilentlyContinue | Select-Object ProcessId, ExecutablePath)",
    'if ($items.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $items -Compress }',
  ].join('\n');
  const result = runPowerShell(script);
  if (result.status !== 0 || !result.stdout) return [];
  try {
    const parsed = JSON.parse(result.stdout.trim());
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .map((item) => ({
        pid: Number(item.ProcessId),
        path: String(item.ExecutablePath || ''),
      }))
      .filter((item) => Number.isFinite(item.pid) && item.pid > 0);
  } catch {
    return [];
  }
}

// 判断某个进程号是否仍在运行。
function isPidRunning(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  const result = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 8000,
  });
  if (result.status !== 0 || !result.stdout) return false;
  return result.stdout.includes(`"${pid}"`);
}

// 结束一个进程及其子进程。
function killPid(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 10000,
  });
  return result.status === 0;
}

// 找出安装目录下正在运行的进程，排除当前安装器自身与 sourceDir 里的进程。
function processesInDirectory(dir, options = {}) {
  const target = path.resolve(dir).toLowerCase();
  const exclude = new Set([process.pid, ...(options.excludePids || [])]);
  const source = options.sourceDir ? path.resolve(options.sourceDir).toLowerCase() : '';
  return listMiMoonProcesses().filter((item) => {
    if (exclude.has(item.pid)) return false;
    const exe = item.path.toLowerCase();
    if (!exe) return false;
    if (source && (exe === path.join(source, 'mimoon.exe') || exe.startsWith(`${source}\\`))) {
      return false;
    }
    return exe === path.join(target, 'mimoon.exe');
  });
}

module.exports = {
  powershellPath,
  runPowerShell,
  spawnHiddenPowerShell,
  spawnHiddenPowerShellFile,
  listMiMoonProcesses,
  isPidRunning,
  killPid,
  processesInDirectory,
};
