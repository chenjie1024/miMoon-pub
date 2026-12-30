// 文件格式探测：扩展名给出候选，文件头（魔数）给出最终判断。
// Office/EPUB 是 ZIP 容器，需要读中央目录确认内部结构；ZIP 读取器按需懒加载，便于测试注入。
// 本模块只读不写，不修改源文件。

const fs = require('fs');
const path = require('path');
const catalog = require('./catalog.cjs');

const HEAD_BYTES = 8192;
const ZIP_LIMITS = { maxEntries: 5000, maxTotalBytes: 512 * 1024 * 1024 };
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

// 读取文件开头若干字节；文件不存在时抛错。
function readHead(filePath, size = HEAD_BYTES) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(size);
    const bytes = fs.readSync(fd, buffer, 0, size, 0);
    return buffer.subarray(0, bytes);
  } finally {
    fs.closeSync(fd);
  }
}

// 判断缓冲区是否以给定字节开头。
function startsWithBytes(buffer, bytes) {
  if (buffer.length < bytes.length) return false;
  for (let index = 0; index < bytes.length; index += 1) {
    if (buffer[index] !== bytes[index]) return false;
  }
  return true;
}

// 文本型文件如果包含 NUL，基本可以判断不是纯文本。
function looksBinary(buffer) {
  const limit = Math.min(buffer.length, 1024);
  for (let index = 0; index < limit; index += 1) {
    if (buffer[index] === 0) return true;
  }
  return false;
}

// SVG 可能是 XML 声明开头，允许在前 8KB 里找 <svg。
function looksLikeSvg(buffer) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (!text) return false;
  if (/^<svg[\s>]/i.test(text)) return true;
  return /<svg[\s>]/i.test(text.slice(0, HEAD_BYTES));
}

// 读 ZIP 中央目录，确认是 EPUB / DOCX / XLSX / PPTX 或加密文档。
async function inspectZip(filePath) {
  const archive = require('../archive/zip.cjs');
  const entries = await archive.readCentralDirectory(filePath, ZIP_LIMITS);
  if (!entries.length) return null;
  const names = new Set(entries.map((entry) => entry.name));

  // 加密的 OOXML 实际是 OLE 容器里的 EncryptedPackage；这里再兜一层。
  if (names.has('EncryptedPackage')) {
    return {
      error: {
        code: 'encrypted',
        message: '文档已加密，暂不支持转换',
      },
    };
  }

  const mimetype = entries.find((entry) => entry.name === 'mimetype' && !entry.directory);
  if (mimetype) {
    const type = (await archive.readEntryText(filePath, mimetype)).trim();
    if (type === 'application/epub+zip') return { ext: 'epub', kind: 'ebook' };
  }

  if (names.has('[Content_Types].xml')) {
    const list = Array.from(names);
    if (list.some((name) => name.startsWith('word/'))) return { ext: 'docx', kind: 'doc' };
    if (list.some((name) => name.startsWith('xl/'))) return { ext: 'xlsx', kind: 'sheet' };
    if (list.some((name) => name.startsWith('ppt/'))) return { ext: 'pptx', kind: 'slides' };
  }
  return null;
}

// 魔数命中图片时返回规范扩展名；未命中返回空串。
function imageExtensionFromHead(head) {
  if (startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWithBytes(head, [0xff, 0xd8, 0xff])) return 'jpg';
  if (head.length >= 6) {
    const gif = head.toString('ascii', 0, 6);
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'gif';
  }
  if (startsWithBytes(head, [0x42, 0x4d])) return 'bmp';
  if (startsWithBytes(head, [0x00, 0x00, 0x01, 0x00])) return 'ico';
  if (head.length >= 12) {
    const riff = head.toString('ascii', 0, 4);
    const webp = head.toString('ascii', 8, 12);
    if (riff === 'RIFF' && webp === 'WEBP') return 'webp';
  }
  if (head.length >= 12 && head.toString('ascii', 4, 8) === 'ftyp') {
    const brand = head.toString('ascii', 8, 12);
    if (AVIF_BRANDS.has(brand)) return 'avif';
    if (HEIC_BRANDS.has(brand)) return 'heic';
  }
  return '';
}

// 文本/表格/数据格式按扩展名识别；内容像二进制就拒绝，避免把可执行文件当文本读。
function detectText(filePath, ext, head) {
  const item = catalog.sourceFor(ext);
  if (!item) return null;
  if (!['text', 'table', 'data'].includes(item.kind)) return null;
  if (looksBinary(head)) {
    return {
      error: {
        code: 'not-text',
        message: '文件内容不是文本，无法按文本格式转换',
      },
    };
  }
  return { ext: item.ext, kind: item.kind, error: null };
}

// 探测入口：返回 { ext, kind, error }；error 非空时表示可展示的拒绝原因。
async function detectFormat(filePath) {
  const ext = catalog.normalizeExtension(path.extname(String(filePath || '')));
  const item = catalog.sourceFor(ext);
  let head = Buffer.alloc(0);
  try {
    head = readHead(filePath);
  } catch (error) {
    return {
      ext,
      kind: item ? item.kind : 'unsupported',
      error: {
        code: 'read-failed',
        message: '无法读取文件，可能已被移动或没有权限',
      },
    };
  }

  const imageExt = imageExtensionFromHead(head);
  if (imageExt) {
    if (imageExt === 'heic') {
      return {
        ext: 'heic',
        kind: 'unsupported',
        error: { code: 'unsupported', message: catalog.unsupportedReason('heic') },
      };
    }
    const info = catalog.sourceFor(imageExt);
    return { ext: imageExt, kind: info ? info.kind : 'image', error: null };
  }

  // TIFF：常见相机/扫描件格式，Chromium 不能解码，给出明确原因。
  if (
    startsWithBytes(head, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWithBytes(head, [0x4d, 0x4d, 0x00, 0x2a])
  ) {
    return {
      ext: 'tiff',
      kind: 'unsupported',
      error: { code: 'unsupported', message: catalog.unsupportedReason('tiff') },
    };
  }

  if (startsWithBytes(head, [0x25, 0x50, 0x44, 0x46])) {
    return {
      ext: 'pdf',
      kind: 'unsupported',
      error: { code: 'unsupported', message: catalog.unsupportedReason('pdf') },
    };
  }

  // SVG 是文本：只有扩展名或内容像 SVG 时才按图片处理。
  if (item && item.kind === 'image' && (ext === 'svg' || imageExt === '')) {
    if (looksLikeSvg(head)) return { ext: 'svg', kind: 'image', error: null };
    return {
      ext,
      kind: 'image',
      error: { code: 'decode-failed', message: '文件内容不是有效图片或已损坏' },
    };
  }

  if (startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04])) {
    let zipResult = null;
    try {
      zipResult = await inspectZip(filePath);
    } catch (error) {
      return {
        ext,
        kind: item ? item.kind : 'unsupported',
        error: {
          code: 'corrupt',
          message: '文件已损坏或不是有效的 Office/EPUB 文档',
        },
      };
    }
    if (zipResult && zipResult.error) {
      return { ext, kind: item ? item.kind : 'unsupported', error: zipResult.error };
    }
    if (zipResult) {
      return { ext: zipResult.ext, kind: zipResult.kind, error: null };
    }
    return {
      ext,
      kind: 'unsupported',
      error: {
        code: 'unsupported',
        message: '这个 ZIP 容器不是支持的 Office/EPUB 文档',
      },
    };
  }

  // OLE 复合文档：旧版 Office 或加密文档，统一提示另存为新格式。
  if (startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const legacy = ['doc', 'xls', 'ppt'].includes(ext) ? ext : 'office';
    return {
      ext: legacy,
      kind: 'unsupported',
      error: {
        code: 'legacy-office',
        message: '旧版或加密的 Office 文档暂不支持，请先另存为 DOCX/XLSX/PPTX',
      },
    };
  }

  // 文本/表格/数据格式不要求魔数，但拒绝明显的二进制内容。
  const textResult = detectText(filePath, ext, head);
  if (textResult) {
    if (textResult.error) return { ext, kind: item ? item.kind : 'text', ...textResult };
    return textResult;
  }

  // Office/EPUB 扩展名但内容不是 ZIP：视为损坏，而不是悄悄当作不支持。
  if (item && ['doc', 'sheet', 'slides', 'ebook'].includes(item.kind)) {
    return {
      ext,
      kind: item.kind,
      error: {
        code: 'corrupt',
        message: '文件内容与扩展名不符或已损坏',
      },
    };
  }

  return {
    ext,
    kind: 'unsupported',
    error: { code: 'unsupported', message: catalog.unsupportedReason(ext) },
  };
}

module.exports = {
  HEAD_BYTES,
  detectFormat,
  imageExtensionFromHead,
  looksLikeSvg,
  readHead,
};
