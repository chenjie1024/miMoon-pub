// 在线插件安全扫描：在发布前和下载安装前各跑一次。
// 目标是拦掉“明显越界”的静态内容；真正的隔离仍由 sandbox iframe 与 CSP 负责。

const fs = require('fs');
const path = require('path');
const { MIME_TYPES } = require('../widget-plugins/manifest.cjs');

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_FINDINGS = 200;

// 运行时能通过协议取到的扩展名 + 发布说明用的 .md。
const ALLOWED_EXTENSIONS = new Set([
  ...Object.keys(MIME_TYPES),
  '.md',
]);

const TEXT_EXTENSIONS = new Set([
  '.html',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.svg',
  '.md',
]);

// 常见图片/字体的文件头；扩展名与内容不符时直接阻断。
const BINARY_SIGNATURES = {
  '.png': (buffer) => buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  '.jpg': (buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  '.jpeg': (buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  '.webp': (buffer) =>
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP',
  '.gif': (buffer) => buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.subarray(0, 6).toString('ascii')),
  '.woff': (buffer) => buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'wOFF',
  '.woff2': (buffer) => buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'wOF2',
};

// 文本里出现这些片段时阻断；按单行匹配，便于报行号。
const BLOCKING_PATTERNS = [
  { code: 'external-script', pattern: /<script[^>]+src\s*=\s*["']?https?:/i, message: '不允许从远程加载脚本' },
  { code: 'external-style', pattern: /<link[^>]+href\s*=\s*["']?https?:/i, message: '不允许从远程加载样式' },
  { code: 'external-import', pattern: /@import\s+url\(\s*["']?https?:/i, message: '不允许远程 @import' },
  { code: 'external-css-url', pattern: /url\(\s*["']?https?:/i, message: '不允许 CSS 远程资源' },
  { code: 'iframe', pattern: /<iframe\b/i, message: '不允许嵌入 iframe' },
  { code: 'object', pattern: /<(?:object|embed)\b/i, message: '不允许嵌入 object/embed' },
  { code: 'base', pattern: /<base\b/i, message: '不允许 <base> 标签' },
  { code: 'javascript-url', pattern: /javascript\s*:/i, message: '不允许 javascript: URL' },
  { code: 'form-action', pattern: /<form[^>]+action\s*=/i, message: '不允许表单提交' },
  { code: 'meta-refresh', pattern: /http-equiv\s*=\s*["']?refresh/i, message: '不允许 meta refresh 跳转' },
  { code: 'eval', pattern: /\beval\s*\(/, message: '不允许 eval' },
  { code: 'new-function', pattern: /\bnew\s+Function\s*\(/, message: '不允许 new Function' },
  { code: 'require', pattern: /\brequire\s*\(/, message: '不允许 require' },
  { code: 'process', pattern: /\bprocess\s*\./, message: '不允许访问 process' },
  { code: 'window-top', pattern: /\bwindow\.top\b/, message: '不允许访问 window.top' },
  { code: 'parent-document', pattern: /\bparent\.document\b/, message: '不允许访问父页面 DOM' },
  { code: 'web-storage', pattern: /\b(?:localStorage|sessionStorage|indexedDB)\b/, message: '不允许使用 Web Storage/IndexedDB' },
];

// 这些片段通常意味着想联网；CSP 已经禁止，但发布时仍提示用户。
const WARNING_PATTERNS = [
  { code: 'fetch', pattern: /\bfetch\s*\(/, message: '出现了 fetch；插件运行时不能联网' },
  { code: 'xhr', pattern: /\bXMLHttpRequest\b/, message: '出现了 XMLHttpRequest；插件运行时不能联网' },
  { code: 'websocket', pattern: /\bWebSocket\b/, message: '出现了 WebSocket；插件运行时不能联网' },
  { code: 'eventsource', pattern: /\bEventSource\b/, message: '出现了 EventSource；插件运行时不能联网' },
  { code: 'send-beacon', pattern: /\bsendBeacon\b/, message: '出现了 sendBeacon；插件运行时不能联网' },
];

// 合法的 XML / 许可证命名空间不算外部链接。
const ALLOWED_URL_PREFIXES = [
  'http://www.w3.org/',
  'https://www.w3.org/',
  'http://purl.org/',
  'https://purl.org/',
  'https://creativecommons.org/',
  'http://creativecommons.org/',
];

const SVG_BLOCKING = [
  { code: 'svg-script', pattern: /<script\b/i, message: 'SVG 内不允许脚本' },
  { code: 'svg-event', pattern: /\son[a-z]+\s*=/i, message: 'SVG 内不允许事件属性' },
  { code: 'svg-foreign', pattern: /<foreignObject\b/i, message: 'SVG 内不允许 foreignObject' },
  { code: 'svg-external', pattern: /\b(?:xlink:)?href\s*=\s*["']?https?:/i, message: 'SVG 内不允许外部引用' },
];

function addFinding(list, level, code, file, line, message) {
  if (list.length >= MAX_FINDINGS) return;
  list.push({ level, code, file, line, message });
}

// 递归列出插件文件；符号链接直接判错，避免读到目录外。
function listPluginFiles(root) {
  const files = [];
  const errors = [];
  const rootPath = path.resolve(root);
  function walk(dir, prefix) {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      errors.push({ level: 'error', code: 'read-failed', file: prefix || '', line: 0, message: `无法读取目录：${error.message}` });
      return;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        errors.push({ level: 'error', code: 'symlink', file: relative, line: 0, message: '不允许符号链接' });
        continue;
      }
      if (entry.isDirectory()) {
        walk(full, relative);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push({ relative, absolute: full });
    }
  }
  walk(rootPath, '');
  return { files, errors };
}

// 检查二进制扩展名与真实文件头是否一致。
function checkBinary(file, ext) {
  const predicate = BINARY_SIGNATURES[ext];
  if (!predicate) return true;
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(16);
    fs.readSync(fd, buffer, 0, 16, 0);
    return predicate(buffer);
  } finally {
    fs.closeSync(fd);
  }
}

// 逐行扫描文本；返回 errors/warnings。
// README 与 JSON 是资料/数据，不按可执行代码阻断，只提示联网意图，避免文档示例被误杀。
function scanText(relative, text, findings) {
  const lines = text.split(/\r?\n/);
  const lower = relative.toLowerCase();
  const isSvg = lower.endsWith('.svg');
  const isData = lower.endsWith('.md') || lower.endsWith('.json');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;
    if (!isData) {
      for (const rule of BLOCKING_PATTERNS) {
        if (rule.pattern.test(line)) {
          addFinding(findings.errors, 'error', rule.code, relative, lineNumber, rule.message);
        }
      }
    }
    if (isSvg) {
      for (const rule of SVG_BLOCKING) {
        if (rule.pattern.test(line)) {
          addFinding(findings.errors, 'error', rule.code, relative, lineNumber, rule.message);
        }
      }
    }
    for (const rule of WARNING_PATTERNS) {
      if (rule.pattern.test(line)) {
        addFinding(findings.warnings, 'warn', rule.code, relative, lineNumber, rule.message);
      }
    }
    // 普通外链只提示；真正的远程脚本/样式已在上面阻断。
    if (/https?:\/\//i.test(line)) {
      const allowed = ALLOWED_URL_PREFIXES.some((prefix) => line.includes(prefix));
      if (!allowed) {
        addFinding(findings.warnings, 'warn', 'external-url', relative, lineNumber, '出现了外部链接；插件运行时不能联网');
      }
    }
  }
}

// 扫描一个已解压的插件目录；返回 { errors, warnings, files }。
function scanPluginDirectory(root, options = {}) {
  const findings = { errors: [], warnings: [] };
  const listed = listPluginFiles(root);
  findings.errors.push(...listed.errors);
  const allowlist = options.allowExtensions || ALLOWED_EXTENSIONS;
  for (const file of listed.files) {
    const ext = path.extname(file.relative).toLowerCase();
    if (!allowlist.has(ext)) {
      addFinding(findings.errors, 'error', 'unsupported-file', file.relative, 0, `不支持的文件类型：${ext || '无扩展名'}`);
      continue;
    }
    let stat = null;
    try {
      stat = fs.statSync(file.absolute);
    } catch (error) {
      addFinding(findings.errors, 'error', 'stat-failed', file.relative, 0, `无法读取文件：${error.message}`);
      continue;
    }
    if (stat.size > MAX_FILE_BYTES) {
      addFinding(findings.errors, 'error', 'too-large', file.relative, 0, '单个文件超过 1MB');
      continue;
    }
    if (TEXT_EXTENSIONS.has(ext)) {
      let text = '';
      try {
        const buffer = fs.readFileSync(file.absolute);
        if (buffer.includes(0)) {
          addFinding(findings.errors, 'error', 'binary-text', file.relative, 0, '文本文件中出现 NUL 字节');
          continue;
        }
        text = buffer.toString('utf8').replace(/^\uFEFF/, '');
      } catch (error) {
        addFinding(findings.errors, 'error', 'read-failed', file.relative, 0, `无法读取文件：${error.message}`);
        continue;
      }
      scanText(file.relative, text, findings);
      if (ext === '.svg' && !/<svg\b/i.test(text)) {
        addFinding(findings.warnings, 'warn', 'svg-shape', file.relative, 0, 'SVG 文件里没有找到 <svg> 根元素');
      }
      continue;
    }
    // 图片/字体：只做文件头校验。
    if (!checkBinary(file.absolute, ext)) {
      addFinding(findings.errors, 'error', 'magic-mismatch', file.relative, 0, '文件内容与扩展名不符');
    }
  }
  // 去重并保持稳定顺序。
  const dedupe = (list) => {
    const seen = new Set();
    return list.filter((item) => {
      const key = `${item.code}|${item.file}|${item.line}|${item.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  return {
    errors: dedupe(findings.errors),
    warnings: dedupe(findings.warnings),
    files: listed.files.map((file) => file.relative),
  };
}

module.exports = {
  ALLOWED_EXTENSIONS,
  TEXT_EXTENSIONS,
  MAX_FILE_BYTES,
  scanPluginDirectory,
};
