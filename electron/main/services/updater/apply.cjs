// 自动更新应用：解压到同盘暂存目录，生成隐藏 PowerShell 脚本；
// 应用退出后由脚本切换目录、启动新版并做健康检查，失败自动回滚。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { extractZip } = require('./zip.cjs');
const { removeDirectory } = require('../installer/copy.cjs');
const { spawnHiddenPowerShellFile } = require('../installer/processes.cjs');
const { UNINSTALL_KEY } = require('../installer/registry.cjs');
const { probeDirectoryWritable, classifyFsError } = require('../installer/target.cjs');
const paths = require('../runtime/paths.cjs');

// app.asar 需要用 original-fs 访问，避免 Electron 把它当虚拟目录打开并锁住。
let rawFs = null;
try {
  rawFs = require('original-fs');
} catch {
  rawFs = null;
}

function existsRaw(file) {
  return (rawFs || fs).existsSync(file);
}

// 用原始文件流计算 .asar 哈希，避免 asar 补丁缓存句柄。
function sha256Raw(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = (rawFs || fs).createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

// 等待更新助手真正启动；只有看到 ready 才让应用退出。
function waitForFile(filePath, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (fs.existsSync(filePath)) {
        clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 100);
  });
}

// 读取上一次更新脚本的结果。
function readApplyResult() {
  try {
    const value = JSON.parse(fs.readFileSync(paths.applyResultPath(), 'utf8').replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object') return null;
    return {
      ok: Boolean(value.ok),
      at: typeof value.at === 'string' ? value.at : '',
      version: typeof value.version === 'string' ? value.version : '',
      message: typeof value.message === 'string' ? value.message : '',
    };
  } catch {
    return null;
  }
}

// 更新成功后清理上一版目录；失败目录保留 7 天供诊断。
function cleanupAfterUpdate(targetDir) {
  const parent = path.dirname(targetDir);
  const oldDir = `${targetDir}.old`;
  const timer = setTimeout(() => {
    removeDirectory(oldDir);
    // 更新脚本只在切换目录那一刻用一次，成功后删掉，避免 state 目录里留执行脚本。
    try {
      fs.unlinkSync(path.join(paths.stateDir(), 'apply.ps1'));
    } catch {
      // 文件可能已经不在了。
    }
    try {
      const entries = fs.readdirSync(parent, { withFileTypes: true });
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      // 暂存目录只在切换那一刻存在，10 分钟后还没被搬走就是失败留下的垃圾。
      const stagingCutoff = Date.now() - 10 * 60 * 1000;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = path.join(parent, entry.name);
        // 清理异常退出遗留的暂存目录；正在安装时不会走到这里。
        if (entry.name.startsWith(`${path.basename(targetDir)}.update-`)) {
          try {
            if (fs.statSync(full).mtimeMs < stagingCutoff) removeDirectory(full);
          } catch {
            // 忽略单目录错误。
          }
          continue;
        }
        if (!entry.name.startsWith(`${path.basename(targetDir)}.failed-`)) continue;
        try {
          if (fs.statSync(full).mtimeMs < cutoff) removeDirectory(full);
        } catch {
          // 单个目录清理失败不影响启动。
        }
      }
    } catch {
      // 父目录读取失败时忽略。
    }
  }, 60000);
  if (timer.unref) timer.unref();
}

// 生成 PowerShell 更新脚本。路径全部走环境变量，避免引号与中文路径转义。
function applyScript() {
  return [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$log = $env:MIMOON_APPLY_LOG',
    // 不要在安装目录里运行：PowerShell 的当前目录会阻止切换/删除安装目录。
    'Set-Location -LiteralPath $env:TEMP',
    '[Environment]::CurrentDirectory = $env:TEMP',
    'function Write-Log([string]$m) { try { Add-Content -LiteralPath $log -Value ((Get-Date).ToString("s") + " " + $m) } catch {} }',
    'function Remove-Retry([string]$p) {',
    '  if ([string]::IsNullOrWhiteSpace($p)) { return $true }',
    '  for ($i = 0; $i -lt 40; $i++) {',
    '    if (-not (Test-Path -LiteralPath $p)) { return $true }',
    '    try { Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop; return $true } catch { Start-Sleep -Milliseconds 250 }',
    '  }',
    '  return $false',
    '}',
    'function Move-Retry([string]$from, [string]$to) {',
    '  for ($i = 0; $i -lt 40; $i++) {',
    '    try {',
    '      if (Test-Path -LiteralPath $to) { [void](Remove-Retry $to) }',
    '      Move-Item -LiteralPath $from -Destination $to -Force -ErrorAction Stop',
    '      return $true',
    '    } catch { Start-Sleep -Milliseconds 250 }',
    '  }',
    '  return $false',
    '}',
    'function Write-Result([bool]$ok, [string]$message) {',
    '  try {',
    '    $payload = @{ ok = $ok; at = (Get-Date).ToString("s"); version = $env:MIMOON_APPLY_VERSION; message = $message } | ConvertTo-Json -Compress',
    '    Set-Content -LiteralPath $env:MIMOON_APPLY_RESULT -Value $payload -Encoding UTF8',
    '  } catch {}',
    '  Write-Log ("result ok=" + $ok + " " + $message)',
    '}',
    // 先写 ready，应用看到后才退出；避免脚本还没启动就留下半成品。
    'try { Set-Content -LiteralPath $env:MIMOON_APPLY_READY -Value "ready" -Encoding ASCII } catch {}',
    'Write-Log "helper ready"',
    '$target = $env:MIMOON_APPLY_TARGET',
    '$staging = $env:MIMOON_APPLY_STAGING',
    '$old = $target + ".old"',
    '$failed = $target + ".failed-" + (Get-Date -Format "yyyyMMddHHmmss")',
    'Write-Log "start"',
    '$pidValue = 0',
    '[void][int]::TryParse($env:MIMOON_APPLY_PID, [ref]$pidValue)',
    'for ($i = 0; $i -lt 300; $i++) {',
    '  if ($pidValue -le 0) { break }',
    '  if (-not (Get-Process -Id $pidValue -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
    'Start-Sleep -Milliseconds 400',
    'if (-not (Test-Path -LiteralPath (Join-Path $staging "miMoon.exe"))) { Write-Result $false "暂存目录缺少 miMoon.exe"; exit 1 }',
    'Write-Log "copy extras"',
    'Get-ChildItem -LiteralPath $target -Force | Where-Object { -not (Test-Path -LiteralPath (Join-Path $staging $_.Name)) } | ForEach-Object {',
    '  try { Copy-Item -LiteralPath $_.FullName -Destination $staging -Recurse -Force -ErrorAction Stop } catch {}',
    '}',
    'Write-Log "swap directories"',
    'if (Test-Path -LiteralPath $old) { [void](Remove-Retry $old) }',
    'if (-not (Move-Retry $target $old)) { Write-Result $false "无法备份旧安装目录"; exit 1 }',
    'if (-not (Move-Retry $staging $target)) { [void](Move-Retry $old $target); Write-Result $false "无法切换安装目录"; exit 1 }',
    'Write-Log "swapped"',
    'if ($env:MIMOON_APPLY_REG_KEY) {',
    '  & reg.exe add $env:MIMOON_APPLY_REG_KEY /v DisplayVersion /t REG_SZ /d $env:MIMOON_APPLY_VERSION /f | Out-Null',
    '}',
    'try { Remove-Item -LiteralPath $env:MIMOON_APPLY_HEALTH -Force } catch {}',
    '$proc = Start-Process -FilePath $env:MIMOON_APPLY_EXE -PassThru',
    '$healthy = $false',
    'for ($i = 0; $i -lt 140; $i++) {',
    '  if (Test-Path -LiteralPath $env:MIMOON_APPLY_HEALTH) {',
    '    try {',
    '      $health = Get-Content -LiteralPath $env:MIMOON_APPLY_HEALTH -Raw | ConvertFrom-Json',
    '      if ($health.version -eq $env:MIMOON_APPLY_VERSION) { $healthy = $true; break }',
    '    } catch {}',
    '  }',
    '  Start-Sleep -Milliseconds 250',
    '}',
    'if ($healthy) { Write-Result $true "更新完成"; exit 0 }',
    'Write-Log "health check failed; rollback"',
    'if ($proc) { try { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue } catch {} }',
    'try { Remove-Item -LiteralPath $env:MIMOON_APPLY_HEALTH -Force } catch {}',
    '[void](Move-Retry $target $failed)',
    'if (Move-Retry $old $target) {',
    '  if ($env:MIMOON_APPLY_OLD_VERSION) {',
    '    & reg.exe add $env:MIMOON_APPLY_REG_KEY /v DisplayVersion /t REG_SZ /d $env:MIMOON_APPLY_OLD_VERSION /f | Out-Null',
    '  }',
    '  Start-Process -FilePath $env:MIMOON_APPLY_EXE | Out-Null',
    '  Write-Result $false "新版本启动失败，已恢复旧版本"',
    '} else {',
    '  Write-Result $false "新版本启动失败，且恢复旧版本失败"',
    '}',
    'exit 1',
  ].join('\r\n');
}

// 检查安装目录旁边能否创建暂存目录（更新脚本会建 "<dir>.update-<时间戳>"）。
// 与安装器共用同一个探测：只建目录、不写文件，避免 C 盘根等位置被误判成没有权限。
function checkWritable(targetDir) {
  const probe = probeDirectoryWritable(targetDir);
  if (probe.ok) return null;
  const info = classifyFsError(probe.error, targetDir);
  // 更新窗口只展示 message，这里要把“下一步怎么做”一并说清楚。
  const messages = {
    'need-admin': '没有权限写入安装目录：该位置需要管理员权限，请以管理员身份运行 miMoon',
    'not-writable': '没有权限写入安装目录：请检查文件夹权限，或换一个安装位置后再更新',
    'read-only': '安装目录所在磁盘为只读，无法自动更新',
    'no-space': '磁盘剩余空间不足，无法自动更新',
    'no-drive': '找不到安装目录所在的磁盘，无法自动更新',
    'path-too-long': '安装路径过长，无法创建更新暂存目录',
  };
  return Object.assign(new Error(messages[info.code] || `没有权限写入安装目录：${info.message}`), {
    code: info.code || 'not-writable',
    hint: info.hint || '',
  });
}

// 解压并校验更新包，返回暂存目录。
async function prepareUpdate(options = {}) {
  const targetDir = path.resolve(options.targetDir);
  const packageInfo = options.packageInfo || {};
  const version = String(options.version || '');
  const staging = `${targetDir}.update-${Date.now()}`;

  if (!fs.existsSync(path.join(targetDir, 'miMoon.exe'))) {
    throw Object.assign(new Error('安装目录里找不到 miMoon.exe'), { code: 'missing-exe' });
  }
  const writableError = checkWritable(targetDir);
  if (writableError) throw writableError;

  removeDirectory(staging);
  try {
    await extractZip(options.zipPath, staging, {
      expectedInstalledSize: packageInfo.installedSize,
      onProgress: (progress) => {
        if (typeof options.onProgress === 'function') {
          options.onProgress({
            received: progress.processed,
            total: progress.total,
            percent: progress.total ? Math.round((progress.processed / progress.total) * 100) : 0,
          });
        }
      },
    });

    const asar = path.join(staging, 'resources', 'app.asar');
    if (!existsRaw(path.join(staging, 'miMoon.exe')) || !existsRaw(asar)) {
      throw Object.assign(new Error('更新包缺少核心文件'), { code: 'invalid-payload' });
    }
    if (packageInfo.asarSha256) {
      const hash = await sha256Raw(asar);
      if (hash !== packageInfo.asarSha256) {
        throw Object.assign(new Error('app.asar 校验失败'), { code: 'hash-mismatch' });
      }
    }
    return staging;
  } catch (error) {
    discardStaging(staging);
    throw error;
  }
}

// 更新脚本写成 UTF-8 BOM 的 .ps1 再启动：脚本的 -EncodedCommand 有 10KB+，
// 而 cmd.exe（助手必须经过 cmd start）的命令行上限是 8191 字符，超了会被直接拒绝，
// 表现就是“更新助手没有启动”。BOM 保证 PowerShell 5.1 按 UTF-8 读取中文提示。
function writeApplyScript() {
  const file = path.join(paths.stateDir(), 'apply.ps1');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `\uFEFF${applyScript()}`, 'utf8');
  return file;
}

// 启动隐藏更新脚本：必须走 spawnHiddenPowerShell（cmd start 中转），
// 直接 detached spawn powershell.exe 会因为拿不到控制台而立刻退出、脚本一行不跑。
// 脚本会先写 ready，应用看到后才退出。
function spawnApplyScript({ targetDir, staging, version, currentVersion, readyPath }) {
  const environment = {
    MIMOON_APPLY_PID: String(process.pid),
    MIMOON_APPLY_TARGET: targetDir,
    MIMOON_APPLY_STAGING: staging,
    MIMOON_APPLY_VERSION: version,
    MIMOON_APPLY_OLD_VERSION: currentVersion || '',
    MIMOON_APPLY_EXE: path.join(targetDir, 'miMoon.exe'),
    MIMOON_APPLY_HEALTH: paths.healthPath(),
    MIMOON_APPLY_RESULT: paths.applyResultPath(),
    MIMOON_APPLY_LOG: path.join(paths.logsDir(), 'apply.log'),
    MIMOON_APPLY_READY: readyPath,
    MIMOON_APPLY_REG_KEY: UNINSTALL_KEY,
  };
  return spawnHiddenPowerShellFile(writeApplyScript(), environment);
}

// 解压、校验并拉起更新脚本；调用方随后退出应用。
// 删掉不再需要的暂存目录。刚解压的 app.asar 可能还被哈希读取或杀软短暂占用，
// 同步删除失败就延后再删一次，避免每次失败的更新都在安装目录旁边留下几百 MB。
function discardStaging(staging) {
  if (removeDirectory(staging)) return;
  const retry = setTimeout(() => removeDirectory(staging), 30000);
  if (retry.unref) retry.unref();
}

// 解压、校验并拉起更新脚本；调用方随后退出应用。
async function applyUpdate(options = {}) {
  fs.mkdirSync(paths.logsDir(), { recursive: true });
  fs.mkdirSync(paths.stateDir(), { recursive: true });
  const readyPath = path.join(paths.stateDir(), 'apply-ready.txt');
  try {
    fs.unlinkSync(readyPath);
  } catch {
    // 没有旧 ready 文件。
  }
  const staging = await prepareUpdate(options);
  try {
    await spawnApplyScript({
      targetDir: path.resolve(options.targetDir),
      staging,
      version: String(options.version || ''),
      currentVersion: String(options.currentVersion || ''),
      readyPath,
    });
  } catch (error) {
    discardStaging(staging);
    throw Object.assign(new Error('无法启动更新脚本'), { code: 'spawn-failed', cause: error });
  }
  const ready = await waitForFile(readyPath, 5000);
  if (!ready) {
    discardStaging(staging);
    throw Object.assign(new Error('更新助手没有启动，程序未升级'), { code: 'helper-failed' });
  }
  return { staging };
}

module.exports = {
  applyScript,
  writeApplyScript,
  prepareUpdate,
  spawnApplyScript,
  applyUpdate,
  readApplyResult,
  cleanupAfterUpdate,
};
