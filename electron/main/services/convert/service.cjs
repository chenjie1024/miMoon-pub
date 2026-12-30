// 格式转换任务服务：检查文件、规划路由、逐项执行、写输出、广播状态与会话历史。
// 文件读写与编解码能力都通过参数注入，纯逻辑可在 node:test 里直接运行，不依赖 Electron。

const fs = require('fs');
const path = require('path');
const catalog = require('./catalog.cjs');
const route = require('./route.cjs');
const naming = require('./naming.cjs');
const imagePdf = require('./image-pdf.cjs');
const detect = require('./detect.cjs');

// 全局限额；单文件限额在 sizeLimitFor 里按类型细分。
const LIMITS = Object.freeze({
  maxFiles: 100,
  maxTotalInputBytes: 1024 * 1024 * 1024,
  imageBytes: 100 * 1024 * 1024,
  textBytes: 32 * 1024 * 1024,
  officeBytes: 100 * 1024 * 1024,
  outputBytes: 256 * 1024 * 1024,
  pdfImageBytes: 32 * 1024 * 1024,
  pdfTotalBytes: 96 * 1024 * 1024,
  maxPdfImages: 60,
  codecTimeoutMs: 180000,
  probeTimeoutMs: 30000,
  pdfTimeoutMs: 60000,
  historyLimit: 12,
  allowedOutputLimit: 300,
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// 生成带 code 的错误，便于界面与测试区分失败原因。
function fail(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

// 把任意值夹到整数区间；非法值用兜底。
function clampInteger(value, min, max, fallback) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

// 最长边：0 表示保持原尺寸，其余夹在 320–8192。
function normalizeMaxEdge(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.max(320, Math.min(8192, number));
}

// 文件大小展示文案。
function formatBytes(bytes) {
  const size = Number(bytes) || 0;
  if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (size >= 1024 * 1024) return `${Math.round(size / 1024 / 1024)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
}

// 不同源类型的单文件上限。
function sizeLimitFor(kind) {
  if (kind === 'image') return LIMITS.imageBytes;
  if (kind === 'text' || kind === 'table' || kind === 'data') return LIMITS.textBytes;
  return LIMITS.officeBytes;
}

// 宽松的超时包装：超时后把错误交给调用方，原 Promise 的结果丢弃。
function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(fail('timeout', message));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

// 默认打印 HTML 包装；测试可注入替身。
function defaultWrapHtml({ title, bodyHtml }) {
  const module = require('./html-doc.cjs');
  return module.documentHtml({ title, bodyHtml });
}

// 输出路径比较键：Windows 大小写不敏感。
function pathKey(value) {
  const resolved = path.resolve(String(value || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function createConvertService(options = {}) {
  const fsImpl = options.fsImpl || fs;
  const codec = options.codec || {};
  const pdf = options.pdf || {};
  const steps = options.steps || {};
  const wrapHtml = options.wrapHtml || defaultWrapHtml;
  const listSheets = options.listSheets || (async () => []);
  const detectFormat = options.detectFormat || detect.detectFormat;
  const now = options.now || (() => Date.now());
  const limits = Object.assign({}, LIMITS, options.limits || {});
  const decodeText =
    options.decodeText || ((buffer) => Buffer.from(buffer).toString('utf8'));

  let seq = 0;
  let activeJob = null;
  const history = [];
  const allowedOutputs = new Set();
  const outputOrder = [];

  function emit(job) {
    if (typeof job.onState !== 'function') return;
    try {
      job.onState(job.state);
    } catch (error) {
      console.error('convert state callback failed', error);
    }
  }

  function rememberOutput(filePath) {
    const key = pathKey(filePath);
    if (allowedOutputs.has(key)) return;
    allowedOutputs.add(key);
    outputOrder.push(key);
    while (outputOrder.length > limits.allowedOutputLimit) {
      const oldest = outputOrder.shift();
      allowedOutputs.delete(oldest);
    }
  }

  function pushHistory(entry) {
    history.unshift(entry);
    while (history.length > limits.historyLimit) history.pop();
  }

  function isOutputPath(filePath) {
    if (!filePath) return false;
    return allowedOutputs.has(pathKey(filePath));
  }

  // 检查文件：返回界面直接可用的描述，不修改任何文件。
  async function inspect(paths) {
    const list = Array.isArray(paths) ? paths : [];
    if (list.length > limits.maxFiles) {
      return { ok: false, error: `一次最多添加 ${limits.maxFiles} 个文件` };
    }
    const items = [];
    const errors = [];
    const seen = new Set();
    for (const raw of list) {
      const filePath = typeof raw === 'string' ? raw.trim() : '';
      if (!filePath || !path.isAbsolute(filePath) || filePath.includes('\u0000')) {
        errors.push({ path: String(raw || ''), code: 'invalid-path', message: '文件路径无效' });
        continue;
      }
      const resolved = path.resolve(filePath);
      const key = pathKey(resolved);
      if (seen.has(key)) continue;
      seen.add(key);

      let stat = null;
      try {
        stat = await fsImpl.promises.stat(resolved);
      } catch {
        errors.push({ path: resolved, code: 'missing', message: '文件不存在或无法访问' });
        continue;
      }
      if (!stat.isFile()) {
        errors.push({ path: resolved, code: 'not-file', message: '暂不支持文件夹，请拖入文件' });
        continue;
      }

      const detected = await detectFormat(resolved);
      const descriptor = {
        key,
        path: resolved,
        name: path.basename(resolved),
        dir: path.dirname(resolved),
        size: stat.size,
        ext: detected.ext || catalog.normalizeExtension(path.extname(resolved)),
        kind: detected.kind || 'unsupported',
        targets: [],
        defaultTarget: '',
        sheets: null,
        error: null,
      };

      if (detected.error) {
        descriptor.error = detected.error;
      } else {
        const limit = sizeLimitFor(detected.kind);
        if (stat.size > limit) {
          descriptor.error = {
            code: 'too-large',
            message: `文件过大（超过 ${formatBytes(limit)}）`,
          };
        } else {
          descriptor.targets = route.targetsFor(detected.ext);
          descriptor.defaultTarget = route.defaultTargetFor(detected.ext);
          if (!descriptor.targets.length) {
            descriptor.error = { code: 'no-target', message: '暂没有可用的目标格式' };
          }
          if (detected.ext === 'xlsx' && !descriptor.error) {
            try {
              const sheets = await listSheets(resolved);
              if (Array.isArray(sheets) && sheets.length > 1) {
                descriptor.sheets = sheets.map((sheet, index) => ({
                  index,
                  name: String((sheet && sheet.name) || `工作表${index + 1}`),
                }));
              }
            } catch {
              // 工作表读取失败不阻塞添加文件，真正转换时会给出具体错误。
            }
          }
        }
      }
      items.push(descriptor);
    }
    return { ok: true, items, errors };
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return { error: '文件参数无效' };
    const key = String(raw.key == null ? '' : raw.key).trim();
    if (!key || key.length > 300) return { error: '文件标识无效' };
    const filePath = String(raw.path == null ? '' : raw.path).trim();
    if (
      !filePath ||
      !path.isAbsolute(filePath) ||
      filePath.includes('\u0000') ||
      filePath.length > 32767
    ) {
      return { error: '文件路径无效', key };
    }
    return {
      key,
      path: path.resolve(filePath),
      name: path.basename(filePath),
      target: catalog.normalizeExtension(raw.target),
      sheetIndex: Number.isInteger(raw.sheetIndex) && raw.sheetIndex >= 0 ? raw.sheetIndex : 0,
    };
  }

  function normalizeOutput(request) {
    const mode = request && request.outputMode === 'folder' ? 'folder' : 'source';
    if (mode === 'source') return { mode, dir: '' };
    const dir = String((request && request.outputDir) || '').trim();
    if (!dir || !path.isAbsolute(dir) || dir.includes('\u0000') || dir.length > 260) {
      return { error: '请选择有效的输出文件夹' };
    }
    return { mode, dir: path.resolve(dir) };
  }

  function outputDirFor(request, sourcePath) {
    return request.output.mode === 'folder' ? request.output.dir : path.dirname(sourcePath);
  }

  function baseName(filePath) {
    return path.basename(filePath, path.extname(filePath));
  }

  function assertImageBuffer(buffer, ext) {
    if (!buffer || buffer.length < 8) throw fail('output-invalid', '转换结果为空');
    if (ext === 'png' && !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
      throw fail('output-invalid', '图片编码结果不是有效的 PNG');
    }
    if (ext === 'jpg' && !(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
      throw fail('output-invalid', '图片编码结果不是有效的 JPG');
    }
    if (ext === 'webp') {
      const riff = buffer.toString('ascii', 0, 4);
      const webp = buffer.length >= 12 ? buffer.toString('ascii', 8, 12) : '';
      if (riff !== 'RIFF' || webp !== 'WEBP') {
        throw fail('output-invalid', '图片编码结果不是有效的 WebP');
      }
    }
  }

  async function probeImage(bytes, ext, name) {
    if (typeof codec.probe !== 'function') return null;
    try {
      const result = await withTimeout(
        codec.probe({ bytes, sourceExt: ext, name }),
        Math.min(limits.probeTimeoutMs, limits.codecTimeoutMs),
        '图片尺寸读取超时'
      );
      return result && result.ok ? result : null;
    } catch {
      return null;
    }
  }

  async function renderPdf(spec) {
    if (typeof pdf.render !== 'function') {
      throw fail('pdf-unavailable', 'PDF 生成器未就绪');
    }
    return withTimeout(pdf.render(spec), limits.pdfTimeoutMs, 'PDF 生成超时');
  }

  // 执行一条已规划的转换链；图片、PDF、文本步骤分别处理。
  async function executePlan(job, item, input) {
    // fromFile 只在 buffer 仍是磁盘上的原文件时保留：打印页可以直接引用它，
    // 不必把图片再转成 base64 data URL（大图会多出约 1/3 的字符串副本）。
    let current = { buffer: input, text: null, fromFile: item.path };
    const meta = { width: 0, height: 0 };
    const quality = job.request.quality;
    const maxEdge = job.request.maxEdge;

    for (const edge of item.plan.steps) {
      if (job.cancelled) throw fail('cancelled', '已取消');
      if (edge.kind === 'image') {
        if (typeof codec.convert !== 'function') {
          throw fail('codec-unavailable', '图片编解码器未就绪');
        }
        const output = await withTimeout(
          codec.convert({
            bytes: current.buffer,
            sourceExt: edge.from,
            targetExt: edge.to,
            quality,
            maxEdge,
            name: item.name,
          }),
          limits.codecTimeoutMs,
          '图片转换超时'
        );
        if (!output || !output.ok) {
          throw fail('codec-failed', (output && output.error) || '图片转换失败');
        }
        const buffer = Buffer.from(output.bytes || []);
        assertImageBuffer(buffer, edge.to);
        current = { buffer, text: null };
        meta.width = Number(output.width) || 0;
        meta.height = Number(output.height) || 0;
      } else if (edge.kind === 'image-pdf') {
        const buffer = current.buffer;
        if (buffer.length > limits.pdfImageBytes) {
          throw fail(
            'too-large',
            `图片过大，暂无法生成 PDF（单张 ≤ ${formatBytes(limits.pdfImageBytes)}）`
          );
        }
        const probe = await probeImage(buffer, edge.from, item.name);
        const pageSize = probe ? imagePdf.pageSizeFor(probe.width, probe.height) : null;
        // 原图直接引用磁盘文件；只有被流水线重新编码过（拿不到原文件）才退回 data URL。
        const imageSrc = current.fromFile
          ? imagePdf.fileUrlOf(current.fromFile)
          : imagePdf.imageDataUrl(buffer, edge.from);
        const html = imagePdf.singleImagePdfHtml(imageSrc);
        const output = await renderPdf({
          html,
          pageSize: pageSize || 'A4',
          margins: pageSize ? { top: 0, bottom: 0, left: 0, right: 0 } : undefined,
          footer: false,
        });
        return {
          buffer: output,
          ext: 'pdf',
          width: probe ? Number(probe.width) || 0 : 0,
          height: probe ? Number(probe.height) || 0 : 0,
        };
      } else if (edge.kind === 'html-pdf') {
        const bodyHtml = current.text == null ? decodeText(current.buffer) : current.text;
        const html = wrapHtml({ title: baseName(item.path), bodyHtml });
        const output = await renderPdf({
          html,
          pageSize: 'A4',
          margins: { top: 0.6, bottom: 0.6, left: 0.55, right: 0.55 },
          footer: true,
        });
        return { buffer: output, ext: 'pdf', width: 0, height: 0 };
      } else {
        const step = steps[`${edge.from}>${edge.to}`];
        if (typeof step !== 'function') {
          throw fail('no-step', `暂不支持 ${edge.from} → ${edge.to}`);
        }
        const text = await step({
          input: current.buffer,
          text: current.text == null ? undefined : current.text,
          sourcePath: item.path,
          sourceExt: edge.from,
          targetExt: edge.to,
          options: { sheetIndex: item.sheetIndex },
          limits,
        });
        const nextText = String(text == null ? '' : text);
        current = { buffer: Buffer.from(nextText, 'utf8'), text: nextText };
      }
    }

    return {
      buffer: current.buffer,
      ext: catalog.normalizeExtension(item.plan.target),
      width: meta.width,
      height: meta.height,
    };
  }

  async function runConvert(job) {
    for (const item of job.items) {
      if (job.cancelled) return;
      const stateItem = job.state.items.find((entry) => entry.key === item.key);
      if (!stateItem) continue;
      stateItem.status = 'running';
      emit(job);
      try {
        if (job.cancelled) throw fail('cancelled', '已取消');
        const stat = await fsImpl.promises.stat(item.path);
        if (!stat.isFile()) throw fail('missing', '文件已不存在或已被移动');
        const input = await fsImpl.promises.readFile(item.path);
        const result = await executePlan(job, item, input);
        if (result.buffer.length > limits.outputBytes) {
          throw fail('too-large', '转换结果过大，超过 256 MB');
        }
        const dir = outputDirFor(job.request, item.path);
        const outputPath = await naming.writeUniqueFile({
          dir,
          base: baseName(item.path),
          ext: result.ext,
          buffer: result.buffer,
          fsImpl,
        });
        stateItem.status = 'done';
        stateItem.outputPath = outputPath;
        stateItem.bytes = result.buffer.length;
        stateItem.width = result.width || 0;
        stateItem.height = result.height || 0;
        rememberOutput(outputPath);
        pushHistory({
          source: item.path,
          output: outputPath,
          target: result.ext,
          at: now(),
        });
      } catch (error) {
        const cancelled = job.cancelled || (error && error.code === 'cancelled');
        stateItem.status = cancelled ? 'cancelled' : 'error';
        if (!cancelled) {
          stateItem.error = {
            code: (error && error.code) || 'convert-failed',
            message: (error && error.message) || '转换失败',
          };
          job.state.failed += 1;
        }
      }
      job.state.completed += 1;
      emit(job);
    }
  }

  async function runMergePdf(job) {
    const collected = [];
    let totalBytes = 0;
    for (const item of job.items) {
      if (job.cancelled) return;
      const stateItem = job.state.items.find((entry) => entry.key === item.key);
      if (!stateItem) continue;
      stateItem.status = 'running';
      emit(job);
      try {
        if (job.cancelled) throw fail('cancelled', '已取消');
        const stat = await fsImpl.promises.stat(item.path);
        if (!stat.isFile()) throw fail('missing', '文件已不存在或已被移动');
        if (stat.size > limits.pdfImageBytes) {
          throw fail(
            'too-large',
            `图片过大，暂无法合并（单张 ≤ ${formatBytes(limits.pdfImageBytes)}）`
          );
        }
        totalBytes += stat.size;
        if (totalBytes > limits.pdfTotalBytes) {
          throw fail(
            'too-large',
            `合并总量过大（合计 ≤ ${formatBytes(limits.pdfTotalBytes)}）`
          );
        }
        if (collected.length >= limits.maxPdfImages) {
          throw fail('too-many', `一次最多合并 ${limits.maxPdfImages} 张图片`);
        }
        // 直接把磁盘路径交给打印页：合并 60 张图时不再把它们全读进主进程内存。
        collected.push({
          src: imagePdf.fileUrlOf(item.path),
          index: collected.length + 1,
        });
        stateItem.status = 'done';
        stateItem.bytes = stat.size;
      } catch (error) {
        const cancelled = job.cancelled || (error && error.code === 'cancelled');
        stateItem.status = cancelled ? 'cancelled' : 'error';
        if (!cancelled) {
          stateItem.error = {
            code: (error && error.code) || 'convert-failed',
            message: (error && error.message) || '读取图片失败',
          };
          job.state.failed += 1;
        }
      }
      job.state.completed += 1;
      emit(job);
    }

    if (job.cancelled) return;
    if (!collected.length) throw fail('no-images', '没有可合并的图片');
    const html = imagePdf.mergedPdfHtml(collected);
    const outputBuffer = await renderPdf({
      html,
      pageSize: 'A4',
      landscape: false,
      margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
      footer: true,
    });
    const first = job.items[0];
    const dir = outputDirFor(job.request, first.path);
    const outputPath = await naming.writeUniqueFile({
      dir,
      base: imagePdf.mergeBaseName(baseName(first.path), collected.length),
      ext: 'pdf',
      buffer: outputBuffer,
      fsImpl,
    });
    job.state.mergeOutput = { path: outputPath, count: collected.length };
    rememberOutput(outputPath);
    pushHistory({
      source: first.path,
      output: outputPath,
      target: 'pdf',
      at: now(),
    });
  }

  function finalize(job) {
    if (job.finalized) return;
    job.finalized = true;
    job.state.finishedAt = now();
    job.state.phase = job.cancelled ? 'cancelled' : 'done';
    for (const item of job.state.items) {
      if (item.status === 'pending' || item.status === 'running') {
        item.status = job.cancelled ? 'cancelled' : 'error';
        if (item.status === 'error' && !item.error) {
          item.error = { code: 'not-processed', message: '文件未处理' };
        }
      }
    }
    emit(job);
    if (activeJob === job) activeJob = null;
  }

  // 开始一个任务：先同步检查所有文件，任何一个不合法就整批拒绝，避免半途失败难以解释。
  async function start(payload, onState) {
    if (activeJob) return { ok: false, error: '已有转换任务在进行' };
    const request = payload && typeof payload === 'object' ? payload : {};
    const mode = request.mode === 'merge-pdf' ? 'merge-pdf' : 'convert';
    const rawItems = Array.isArray(request.items) ? request.items : [];
    if (!rawItems.length) return { ok: false, error: '请先添加文件' };
    if (rawItems.length > limits.maxFiles) {
      return { ok: false, error: `一次最多转换 ${limits.maxFiles} 个文件` };
    }

    const output = normalizeOutput(request);
    if (output.error) return { ok: false, error: output.error };
    if (output.mode === 'folder') {
      let stat = null;
      try {
        stat = await fsImpl.promises.stat(output.dir);
      } catch {
        stat = null;
      }
      if (!stat || !stat.isDirectory()) {
        return { ok: false, error: '输出文件夹不存在，请重新选择' };
      }
    }

    const quality = clampInteger(request.quality, 60, 100, 90);
    const maxEdge = normalizeMaxEdge(request.maxEdge);
    const jobItems = [];
    const keys = new Set();
    let totalBytes = 0;

    for (const raw of rawItems) {
      const item = normalizeItem(raw);
      if (item.error) return { ok: false, error: item.error, key: item.key };
      if (keys.has(item.key)) return { ok: false, error: '同一文件重复添加', key: item.key };
      keys.add(item.key);

      let stat = null;
      try {
        stat = await fsImpl.promises.stat(item.path);
      } catch {
        return { ok: false, error: `文件不存在：${item.name}`, key: item.key };
      }
      if (!stat.isFile()) {
        return { ok: false, error: '暂不支持文件夹，请拖入文件', key: item.key };
      }

      const detected = await detectFormat(item.path);
      if (detected.error) {
        return { ok: false, error: detected.error.message, key: item.key };
      }
      const limit = sizeLimitFor(detected.kind);
      if (stat.size > limit) {
        return {
          ok: false,
          error: `${item.name} 过大（超过 ${formatBytes(limit)}）`,
          key: item.key,
        };
      }
      totalBytes += stat.size;

      if (mode === 'merge-pdf') {
        if (detected.kind !== 'image') {
          return { ok: false, error: '合并 PDF 只支持图片', key: item.key };
        }
        if (stat.size > limits.pdfImageBytes) {
          return {
            ok: false,
            error: `${item.name} 过大，暂无法生成 PDF（单张 ≤ ${formatBytes(
              limits.pdfImageBytes
            )}）`,
            key: item.key,
          };
        }
        jobItems.push({
          key: item.key,
          path: item.path,
          name: item.name,
          sourceExt: detected.ext,
          target: 'pdf',
          plan: null,
          sheetIndex: 0,
        });
      } else {
        const plan = route.plan(detected.ext, item.target);
        if (!plan) {
          const targetLabel = (catalog.targetInfo(item.target) || {}).label || item.target;
          return {
            ok: false,
            error: `${item.name} 不能转换为 ${targetLabel || '该格式'}`,
            key: item.key,
          };
        }
        jobItems.push({
          key: item.key,
          path: item.path,
          name: item.name,
          sourceExt: detected.ext,
          target: plan.target,
          plan,
          sheetIndex: item.sheetIndex,
        });
      }
    }

    if (mode === 'merge-pdf' && jobItems.length < 2) {
      return { ok: false, error: '合并 PDF 至少需要两张图片' };
    }
    if (totalBytes > limits.maxTotalInputBytes) {
      return { ok: false, error: '本批文件总量过大（超过 1 GB）' };
    }
    if (mode === 'merge-pdf' && totalBytes > limits.pdfTotalBytes) {
      return {
        ok: false,
        error: `合并图片总量过大（合计 ≤ ${formatBytes(limits.pdfTotalBytes)}）`,
      };
    }

    const state = {
      jobId: `convert-${now()}-${++seq}`,
      mode,
      phase: 'running',
      total: jobItems.length,
      completed: 0,
      failed: 0,
      error: null,
      items: jobItems.map((item) => ({
        key: item.key,
        status: 'pending',
        outputPath: '',
        error: null,
        bytes: 0,
        width: 0,
        height: 0,
      })),
      mergeOutput: null,
      startedAt: now(),
      finishedAt: 0,
    };

    const job = {
      id: state.jobId,
      mode,
      cancelled: false,
      state,
      items: jobItems,
      request: {
        output,
        quality,
        maxEdge,
      },
      onState,
    };
    activeJob = job;
    emit(job);

    // 不阻塞 IPC 响应：先返回 jobId，后续进度通过 state 事件推送。
    void Promise.resolve()
      .then(() => (mode === 'merge-pdf' ? runMergePdf(job) : runConvert(job)))
      .catch((error) => {
        job.state.error = {
          code: (error && error.code) || 'convert-failed',
          message: (error && error.message) || '转换失败',
        };
      })
      .finally(() => finalize(job));

    return { ok: true, jobId: job.id };
  }

  function cancel() {
    if (!activeJob) return { ok: false, error: '没有正在进行的任务' };
    activeJob.cancelled = true;
    if (typeof pdf.cancelAll === 'function') {
      try {
        pdf.cancelAll();
      } catch {
        // 取消失败不阻塞后续状态收尾。
      }
    }
    return { ok: true };
  }

  function historySnapshot() {
    return history.slice();
  }

  function isBusy() {
    return Boolean(activeJob);
  }

  return {
    limits,
    inspect,
    start,
    cancel,
    history: historySnapshot,
    isOutputPath,
    isBusy,
  };
}

module.exports = { LIMITS, createConvertService, formatBytes, sizeLimitFor };
