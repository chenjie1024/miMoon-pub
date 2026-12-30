// Windows 性能计数器只在有视图需要网速或 GPU 时读取。通过管道复用隐藏宿主，
// 不在 Electron 主线程查询驱动，也不向渲染进程发送进程名和网卡标识。
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const SCRIPT = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$gpu = [Diagnostics.PerformanceCounterCategory]::new('GPU Engine')
$net = [Diagnostics.PerformanceCounterCategory]::new('Network Interface')
while ($null -ne [Console]::ReadLine()) {
  $packet = @{gpu=$null; network=$null}
  try {
    $data = $gpu.ReadCategory()['Utilization Percentage']
    $times = @{}
    foreach ($item in $data.Values) {
      if ($item.RawValue -gt 0) { $times[$item.InstanceName] = $item.RawValue }
    }
    if ($data.Count) { $packet.gpu = $times }
  } catch { $packet.gpu = $null }
  try {
    $data = $net.ReadCategory()
    $incoming = $data['Bytes Received/sec']
    $outgoing = $data['Bytes Sent/sec']
    $interfaces = @{}
    foreach ($item in $incoming.Values) {
      $interfaces[$item.InstanceName] = @($item.RawValue, $outgoing[$item.InstanceName].RawValue)
    }
    if ($interfaces.Count) { $packet.network = $interfaces }
  } catch { $packet.network = $null }
  $packet.at = [Diagnostics.Stopwatch]::GetTimestamp() * 1000.0 / [Diagnostics.Stopwatch]::Frequency
  [Console]::WriteLine(($packet | ConvertTo-Json -Depth 3 -Compress))
}`;

function counterRates(before, after) {
  const elapsed = after.at - before?.at;
  const result = { network: null, gpu: null };
  if (!(elapsed > 0)) return result;

  if (before.network && after.network) {
    let received = 0;
    let sent = 0;
    let matched = false;
    for (const [name, current] of Object.entries(after.network)) {
      const previous = before.network[name];
      if (!previous) continue;
      matched = true;
      received += Math.max(0, current[0] - previous[0]);
      sent += Math.max(0, current[1] - previous[1]);
    }
    if (matched) result.network = { down: received * 1000 / elapsed, up: sent * 1000 / elapsed };
  }

  if (before.gpu && after.gpu) {
    // 每条记录是某个进程在一个 GPU 引擎上的累计忙碌时间（100ns）。
    // 同一引擎先合并进程增量，再取所有显卡中最忙的引擎。
    const engines = new Map();
    for (const [name, ticks] of Object.entries(after.gpu)) {
      const engine = name.replace(/^pid_\d+_/i, '');
      const delta = Math.max(0, ticks - (before.gpu[name] ?? 0));
      engines.set(engine, (engines.get(engine) || 0) + delta);
    }
    const busy = Math.max(0, ...engines.values());
    result.gpu = { percent: Math.min(100, Math.round(busy / elapsed / 10) / 10) };
  }
  return result;
}

function createWindowsCounters() {
  let child;
  let previous;
  let pending;
  let timeout;
  let retryAt = 0;

  function stop() {
    clearTimeout(timeout);
    pending = null;
    previous = null;
    child?.kill();
    child = null;
  }

  function start() {
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    child = proc;
    function failed() {
      if (child !== proc) return;
      const done = pending;
      stop();
      retryAt = Date.now() + 60000;
      done?.(null);
    }
    proc.on('error', failed);
    proc.on('exit', failed);
    proc.stdin.on('error', failed);
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (child !== proc || !pending) return;
      let sample;
      try {
        sample = JSON.parse(line);
      } catch {
        failed();
        return;
      }
      clearTimeout(timeout);
      // 首次启动先建立基准，再取一次短间隔采样，避免打开卡片后等满一个周期。
      if (!previous && (sample.gpu || sample.network)) {
        previous = sample;
        timeout = setTimeout(requestSample, 800);
        return;
      }
      const done = pending;
      pending = null;
      const rates = counterRates(previous, sample);
      previous = sample;
      done(rates);
    });
  }

  function read(done) {
    if (process.platform !== 'win32' || Date.now() < retryAt) return done(null);
    if (pending) return;
    if (!child) start();
    pending = done;
    requestSample();
  }

  function requestSample() {
    timeout = setTimeout(() => child?.kill(), previous ? 4500 : 12000);
    child.stdin.write('\n');
  }
  return { read, stop };
}

module.exports = { createWindowsCounters, counterRates };

