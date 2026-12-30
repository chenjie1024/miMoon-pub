// OCR 服务：调用 Windows 自带文字识别（Windows.Media.Ocr）。
// 通过一次性的隐藏 powershell.exe 桥接 WinRT，不引入原生模块或运行时依赖；
// 图片只写入系统临时目录，识别结束（成功 / 失败 / 超时）后立即删除。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

// 单张图片上限：超过时直接拒绝，避免把超大文件写进临时目录。
const MAX_IMAGE_BYTES = 48 * 1024 * 1024;
// WinRT OCR 的 MaxImageDimension 是 10000；留出余量，并按内存约束限制总像素。
const MAX_IMAGE_SIDE = 20000;
const MIN_IMAGE_SIDE = 40;
const MAX_SCALE_SIDE = 9000;
const MAX_SCALE_PIXELS = 20000000;
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_STDERR_BYTES = 4096;
const MARKER = 'MIMOON_OCR ';
const ERROR_MARKER = 'MIMOON_OCR_ERR ';
const TEMP_PREFIX = 'mimoon-ocr-';

// 允许透出的失败原因：主进程 / 渲染层只按白名单映射文案。
const KNOWN_REASONS = new Set([
  'engine',
  'no-language',
  'timeout',
  'invalid',
  'too-large',
  'too-small',
  'no-text',
  'busy',
  'inactive',
  'cancelled',
  'unsupported',
]);

const LANGUAGE_LABELS = {
  zh: '简体中文',
  'zh-cn': '简体中文',
  'zh-hans': '简体中文',
  'zh-hans-cn': '简体中文',
  'zh-tw': '繁体中文',
  'zh-hk': '繁体中文',
  'zh-hant': '繁体中文',
  'zh-hant-tw': '繁体中文',
  'zh-hant-hk': '繁体中文',
  en: '英语',
  'en-us': '英语',
  'en-gb': '英语',
  ja: '日语',
  'ja-jp': '日语',
  ko: '韩语',
  'ko-kr': '韩语',
  fr: '法语',
  'fr-fr': '法语',
  de: '德语',
  'de-de': '德语',
  es: '西班牙语',
  'es-es': '西班牙语',
  ru: '俄语',
  'ru-ru': '俄语',
  pt: '葡萄牙语',
  'pt-br': '葡萄牙语',
  it: '意大利语',
  'it-it': '意大利语',
};

// Windows PowerShell 5.1 才能加载 WinRT 投影；优先固定 System32 路径，避免 PATH 被劫持。
const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);

// 把路径塞进 PowerShell 单引号字符串：单引号本身翻倍即可。
function escapePowerShellLiteral(value) {
  return String(value == null ? '' : value).replace(/'/g, "''");
}

// 计算 OCR 前的放大倍数。系统引擎对 12px 左右的小字几乎无法识别（本机实测），
// 因此小图放大 3 倍、中等图 2 倍；同时受 WinRT 单边限制与内存上限约束。
function ocrScale(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return 1;
  const longest = Math.max(w, h);
  let scale = longest <= 1600 ? 3 : longest <= 3000 ? 2 : 1;
  scale = Math.min(scale, MAX_SCALE_SIDE / longest);
  scale = Math.min(scale, Math.sqrt(MAX_SCALE_PIXELS / (w * h)));
  // 1 附近保持原图，避免为了 1.02 倍做一次无意义的整图重绘。
  if (scale > 0.98 && scale < 1.05) return 1;
  if (scale > 1) return Math.round(scale * 10) / 10;
  return Math.max(0.1, Math.round(scale * 100) / 100);
}

// 目标像素尺寸：一并返回倍数，便于日志与测试。
function ocrTargetSize(width, height) {
  const w = Math.max(1, Math.round(Number(width) || 0));
  const h = Math.max(1, Math.round(Number(height) || 0));
  const scale = ocrScale(w, h);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  };
}

// CJK 汉字、假名、全角标点：Windows OCR 会把它们逐字拆开并补空格。
const CJK_CLASS =
  '\\u2e80-\\u2eff\\u3000-\\u303f\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const CJK_SPACE = new RegExp(`([${CJK_CLASS}])\\s+(?=[${CJK_CLASS}])`, 'g');
// 全角标点两侧不留空格：引擎会把“电话： 138”“0 ， 2”也拆成独立词。
const SPACE_BEFORE_CJK_PUNCT = /\s+(?=[，。、；：？！）】》」』”’…])/g;
const SPACE_AFTER_CJK_PUNCT = /([，。、；：？！（【《「『“”‘’…])\s+/g;

// 整理单行识别结果：折叠空白，去掉中日韩字符之间被插入的空格，保留英文单词间空格。
function cleanOcrLine(value) {
  const text = String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text
    .replace(CJK_SPACE, '$1')
    .replace(SPACE_BEFORE_CJK_PUNCT, '')
    .replace(SPACE_AFTER_CJK_PUNCT, '$1');
}

// 识别语言的展示名；未知语言回退原 tag，不伪造。
function languageLabel(tag) {
  const text = String(tag == null ? '' : tag).trim();
  if (!text) return '自动';
  const key = text.toLowerCase();
  if (LANGUAGE_LABELS[key]) return LANGUAGE_LABELS[key];
  const base = key.split('-')[0];
  return LANGUAGE_LABELS[base] || text;
}

// 把引擎输出归一化到白名单 reason；未知错误一律按 engine 处理。
function normalizeReason(value) {
  const reason = String(value == null ? '' : value).trim().toLowerCase();
  if (KNOWN_REASONS.has(reason)) return reason;
  return 'engine';
}

// 解析 PowerShell stdout：只认标记行，忽略 CLIXML / 杂项输出。
function parseOcrOutput(stdout) {
  const lines = String(stdout == null ? '' : stdout).split(/\r?\n/);
  for (const line of lines) {
    const text = line.trim();
    if (!text) continue;
    if (text.startsWith(MARKER)) {
      try {
        const payload = JSON.parse(text.slice(MARKER.length));
        if (payload && payload.ok === true) return { ok: true, payload };
        return { ok: false, reason: normalizeReason(payload && payload.reason) };
      } catch {
        return { ok: false, reason: 'engine' };
      }
    }
    if (text.startsWith(ERROR_MARKER)) {
      return { ok: false, reason: normalizeReason(text.slice(ERROR_MARKER.length)) };
    }
  }
  return { ok: false, reason: 'engine' };
}

// 生成一次性 PowerShell 脚本：读临时 PNG → 双三次放大（白底压平透明通道）
// → WinRT 解码 → 系统 OCR → 输出单行 JSON。脚本保持 ASCII，避免命令行编码问题。
function buildScript(imagePath, width, height) {
  return `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
function Await($operation, $type) {
  $method = $asTaskGeneric.MakeGenericMethod($type)
  $task = $method.Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  $task.Result
}
try {
  $imagePath = '${escapePowerShellLiteral(imagePath)}'
  $targetWidth = [int]${Math.round(width)}
  $targetHeight = [int]${Math.round(height)}
  $image = [System.Drawing.Image]::FromFile($imagePath)
  $resized = [System.Drawing.Bitmap]::new($targetWidth, $targetHeight)
  $graphics = [System.Drawing.Graphics]::FromImage($resized)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.Clear([System.Drawing.Color]::White)
  $graphics.DrawImage($image, 0, 0, $targetWidth, $targetHeight)
  $graphics.Dispose()
  $image.Dispose()
  $stream = [System.IO.MemoryStream]::new()
  $resized.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
  $resized.Dispose()
  $stream.Position = 0
  $randomAccess = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($randomAccess)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) {
    $first = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 1
    if ($first) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($first) }
  }
  if (-not $engine) {
    Write-Output 'MIMOON_OCR_ERR no-language'
    exit 2
  }
  $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lineItems = @()
  foreach ($line in $result.Lines) {
    $minX = [double]::PositiveInfinity
    $minY = [double]::PositiveInfinity
    $maxX = 0.0
    $maxY = 0.0
    foreach ($word in $line.Words) {
      $box = $word.BoundingRect
      if ($box.X -lt $minX) { $minX = $box.X }
      if ($box.Y -lt $minY) { $minY = $box.Y }
      if (($box.X + $box.Width) -gt $maxX) { $maxX = $box.X + $box.Width }
      if (($box.Y + $box.Height) -gt $maxY) { $maxY = $box.Y + $box.Height }
    }
    $lineItem = [ordered]@{ text = $line.Text }
    if ($minX -ne [double]::PositiveInfinity -and $minY -ne [double]::PositiveInfinity) {
      $lineItem.x = [Math]::Round($minX)
      $lineItem.y = [Math]::Round($minY)
      $lineItem.width = [Math]::Max(1, [Math]::Round($maxX - $minX))
      $lineItem.height = [Math]::Max(1, [Math]::Round($maxY - $minY))
    }
    $lineItems += $lineItem
  }
  $payload = @{ ok = $true; lang = $engine.RecognizerLanguage.LanguageTag; width = $targetWidth; height = $targetHeight; lines = $lineItems }
  Write-Output ('MIMOON_OCR ' + ($payload | ConvertTo-Json -Compress -Depth 4))
  $bitmap.Dispose()
  $randomAccess.Dispose()
  $stream.Dispose()
  exit 0
} catch {
  Write-Output 'MIMOON_OCR_ERR engine'
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 2
}
`;
}

// 创建 OCR 服务。runScript 可注入，测试里用它替代真实 PowerShell。
function createOcr(options = {}) {
  const platform = options.platform || process.platform;
  const timeoutMs =
    Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const tmpRoot = options.tmpRoot || os.tmpdir();
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const injectedRunner = typeof options.runScript === 'function' ? options.runScript : null;
  const active = new Set();

  // 启动一次隐藏 PowerShell，把图片路径与目标尺寸编码进脚本，避免引号转义问题。
  function runPowerShell(imagePath, target) {
    return new Promise((resolve) => {
      const script = buildScript(imagePath, target.width, target.height);
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      let child = null;
      let settled = false;
      let timedOut = false;
      let stdout = '';
      let stderr = '';
      let timer = null;

      const finish = (code) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve({ code, stdout, stderr });
      };

      try {
        child = spawn(
          POWERSHELL,
          ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
        );
      } catch (error) {
        resolve({
          code: 'spawn',
          stdout: '',
          stderr: String((error && error.message) || error),
        });
        return;
      }

      active.add(child);
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        if (settled) return;
        stdout += chunk;
        // 正常结果只有一行 JSON；异常输出直接截断并结束进程，避免内存失控。
        if (stdout.length > MAX_OUTPUT_BYTES) {
          stdout = stdout.slice(0, MAX_OUTPUT_BYTES);
          try {
            child.kill();
          } catch {
            // 进程可能已经退出，忽略。
          }
        }
      });
      child.stderr.on('data', (chunk) => {
        if (stderr.length >= MAX_STDERR_BYTES) return;
        stderr += String(chunk).slice(0, MAX_STDERR_BYTES - stderr.length);
      });
      child.on('error', (error) => {
        active.delete(child);
        if (error) console.error('ocr powershell failed', error.message);
        finish('spawn');
      });
      child.on('close', (code) => {
        active.delete(child);
        finish(timedOut ? 'timeout' : code);
      });
      timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill();
        } catch {
          // 忽略已退出进程的 kill 失败。
        }
      }, timeoutMs);
    });
  }

  async function recognizePng(buffer, size) {
    if (platform !== 'win32') return { ok: false, reason: 'unsupported' };
    if (!Buffer.isBuffer(buffer) || !buffer.length) return { ok: false, reason: 'invalid' };
    if (buffer.length > MAX_IMAGE_BYTES) return { ok: false, reason: 'too-large' };
    const width = Math.round(Number(size && size.width));
    const height = Math.round(Number(size && size.height));
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
      return { ok: false, reason: 'invalid' };
    }
    if (width < MIN_IMAGE_SIDE || height < MIN_IMAGE_SIDE) {
      return { ok: false, reason: 'too-small' };
    }
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
      return { ok: false, reason: 'too-large' };
    }

    const started = now();
    const target = ocrTargetSize(width, height);
    let tempDir = '';
    try {
      tempDir = fs.mkdtempSync(path.join(tmpRoot, TEMP_PREFIX));
      const imagePath = path.join(tempDir, 'shot.png');
      fs.writeFileSync(imagePath, buffer);
      const output = await (injectedRunner
        ? injectedRunner(imagePath, target)
        : runPowerShell(imagePath, target));
      if (output && output.code === 'timeout') return { ok: false, reason: 'timeout' };
      if (output && output.code === 'spawn') return { ok: false, reason: 'engine' };
      const parsed = parseOcrOutput(output && output.stdout);
      if (!parsed.ok) {
        if (output && output.stderr) {
          console.error('ocr engine output', output.stderr.slice(0, 800));
        }
        return { ok: false, reason: parsed.reason };
      }
      const targetWidth =
        Number(parsed.payload.width) > 0 ? Number(parsed.payload.width) : target.width;
      const targetHeight =
        Number(parsed.payload.height) > 0 ? Number(parsed.payload.height) : target.height;
      const lines = [];
      const lineBoxes = [];
      for (const rawLine of Array.isArray(parsed.payload.lines) ? parsed.payload.lines : []) {
        const rawText =
          typeof rawLine === 'string' ? rawLine : rawLine && rawLine.text;
        const text = cleanOcrLine(rawText);
        if (!text) continue;
        lines.push(text);
        if (rawLine && typeof rawLine === 'object') {
          const x = Number(rawLine.x);
          const y = Number(rawLine.y);
          const boxWidth = Number(rawLine.width);
          const boxHeight = Number(rawLine.height);
          if ([x, y, boxWidth, boxHeight].every(Number.isFinite)) {
            const scaleX = width / targetWidth;
            const scaleY = height / targetHeight;
            lineBoxes.push({
              text,
              x: Math.max(0, Math.round(x * scaleX)),
              y: Math.max(0, Math.round(y * scaleY)),
              width: Math.max(1, Math.round(boxWidth * scaleX)),
              height: Math.max(1, Math.round(boxHeight * scaleY)),
            });
          }
        }
      }
      const text = lines.join('\n').trim();
      if (!text) return { ok: false, reason: 'no-text' };
      const lang = String(parsed.payload.lang || '').trim();
      return {
        ok: true,
        text,
        lang,
        langLabel: languageLabel(lang),
        lines: lines.length,
        lineBoxes,
        durationMs: Math.max(0, Math.round(now() - started)),
      };
    } catch (error) {
      console.error('ocr recognize failed', error);
      return { ok: false, reason: 'engine' };
    } finally {
      if (tempDir) {
        try {
          fs.rmSync(tempDir, { recursive: true, force: true });
        } catch {
          // 临时目录删除失败不阻塞识别结果。
        }
      }
    }
  }

  // 取消 / 退出时杀掉在跑的 PowerShell，避免留下孤儿进程。
  function abortAll() {
    for (const child of active) {
      try {
        child.kill();
      } catch {
        // 进程可能已经退出，忽略。
      }
    }
    active.clear();
  }

  return { recognizePng, abortAll };
}

module.exports = {
  MAX_IMAGE_BYTES,
  ocrScale,
  ocrTargetSize,
  cleanOcrLine,
  languageLabel,
  parseOcrOutput,
  buildScript,
  createOcr,
};
