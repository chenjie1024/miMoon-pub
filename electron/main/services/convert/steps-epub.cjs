// EPUB 只读转换步骤：按 OPF spine 的阅读顺序把每章清洗成 HTML 片段。
// 只依赖 archive/zip.cjs 与 markup.cjs：
// - META-INF/container.xml 定位 OPF，OPF 目录作为后续相对路径的基准；
// - META-INF/encryption.xml 存在即视为加密电子书，直接拒绝；
// - 章节正文经 sanitizeHtml 白名单清洗，脚本/样式/外链图片不会进入输出。
// 所有 step 返回 Promise（ZIP 读取接口是 async），service 的 executePlan 会 await。

const path = require('path');
const { readCentralDirectory, readEntryText } = require('../archive/zip.cjs');
const { sanitizeHtml, parseXmlTree } = require('./markup.cjs');

// 与 Office 步骤一致：限制条目数与解压后总声明体积。
const ZIP_LIMITS = Object.freeze({
  maxEntries: 5000,
  maxTotalBytes: 512 * 1024 * 1024,
});

function convertError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function missingPart(message) {
  return convertError('missing-part', message);
}

// 节点工具：只关心本地名，避免 XHTML 命名空间前缀影响判断。
function localName(name) {
  const value = String(name == null ? '' : name);
  const colon = value.lastIndexOf(':');
  return colon < 0 ? value : value.slice(colon + 1);
}

function isElement(node) {
  return Boolean(node) && typeof node === 'object' && typeof node.name === 'string';
}

function isTag(node, local) {
  return isElement(node) && localName(node.name) === local;
}

function childElements(node) {
  return (node && Array.isArray(node.children) ? node.children : []).filter(isElement);
}

function findDescendant(node, local) {
  for (const child of childElements(node)) {
    if (localName(child.name) === local) return child;
    const found = findDescendant(child, local);
    if (found) return found;
  }
  return null;
}

function getAttr(node, name) {
  if (!node || !node.attrs || typeof node.attrs !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(node.attrs, name)) return node.attrs[name];
  const wanted = localName(name).toLowerCase();
  for (const key of Object.keys(node.attrs)) {
    if (localName(key).toLowerCase() === wanted) return node.attrs[key];
  }
  return undefined;
}

// 读取 ZIP 中央目录；目录条目跳过，避免把目录当文件读。
async function readContainer(sourcePath) {
  const filePath = typeof sourcePath === 'string' ? sourcePath.trim() : '';
  if (!filePath) {
    throw convertError('missing-source', '缺少源文件路径，无法读取 EPUB 文件');
  }
  const entries = await readCentralDirectory(filePath, ZIP_LIMITS);
  const exact = new Map();
  const lower = new Map();
  for (const entry of entries) {
    if (entry.directory) continue;
    exact.set(entry.name, entry);
    const key = entry.name.toLowerCase();
    if (!lower.has(key)) lower.set(key, entry);
  }
  return {
    sourcePath: filePath,
    entries,
    find(name) {
      const key = String(name == null ? '' : name);
      return exact.get(key) || lower.get(key.toLowerCase()) || null;
    },
  };
}

async function readXml(container, entry) {
  const raw = await readEntryText(container.sourcePath, entry);
  return parseXmlTree(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
}

// 解析 OPF 内相对 href：去掉 query/fragment、解码百分号编码，禁止逃出容器。
function resolveHref(baseDir, href) {
  let value = String(href == null ? '' : href)
    .trim()
    .replace(/\\/g, '/')
    .split('#')[0]
    .split('?')[0];
  if (!value) return '';
  try {
    value = decodeURIComponent(value);
  } catch {
    // 保留原值，按名字查找失败时会给出中文缺失错误。
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return '';
  const combined = value.startsWith('/') ? value.slice(1) : path.posix.join(baseDir, value);
  const normalized = path.posix.normalize(combined).replace(/^\/+/, '');
  if (normalized === '..' || normalized.startsWith('../')) return '';
  return normalized;
}

// 从 XHTML 里取 <body> 内片段；没有 body 时返回全文，交给 sanitizeHtml 丢弃 head。
function extractBodyFragment(source) {
  const text = String(source == null ? '' : source);
  const match = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(text);
  return match ? match[1] : text;
}

// 读取 container.xml，返回 OPF 路径与所在目录。
async function resolvePackagePath(container) {
  const entry = container.find('META-INF/container.xml');
  if (!entry) {
    throw missingPart('电子书缺少 META-INF/container.xml，可能不是有效的 EPUB 文件');
  }
  const root = await readXml(container, entry);
  const rootfile = findDescendant(root, 'rootfile');
  const fullPath = rootfile ? String(getAttr(rootfile, 'full-path') || '').trim() : '';
  const resolved = resolveHref('', fullPath);
  if (!resolved) {
    throw missingPart('电子书 container.xml 缺少有效的 OPF 路径');
  }
  return { packagePath: resolved, baseDir: path.posix.dirname(resolved) };
}

// 解析 OPF 的 manifest 与 spine，按 spine 顺序返回章节部件路径。
function readSpineChapters(root, baseDir) {
  const manifestNode = findDescendant(root, 'manifest');
  const items = manifestNode
    ? childElements(manifestNode).filter((node) => isTag(node, 'item'))
    : [];
  const manifest = new Map();
  for (const item of items) {
    const id = getAttr(item, 'id');
    const href = getAttr(item, 'href');
    if (!id || href == null) continue;
    manifest.set(String(id), {
      href: String(href),
      mediaType: String(getAttr(item, 'media-type') || ''),
    });
  }

  const spineNode = findDescendant(root, 'spine');
  const itemRefs = spineNode
    ? childElements(spineNode).filter((node) => isTag(node, 'itemref'))
    : [];
  if (!itemRefs.length) {
    throw convertError('invalid-epub', '电子书 OPF 的 spine 为空，无法确定阅读顺序');
  }

  const chapters = [];
  const seen = new Set();
  for (const itemRef of itemRefs) {
    const idref = String(getAttr(itemRef, 'idref') || '');
    const item = manifest.get(idref);
    if (!item) continue;
    const href = resolveHref(baseDir, item.href);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    chapters.push(href);
  }
  if (!chapters.length) {
    throw convertError('invalid-epub', '电子书 spine 没有可读取的章节');
  }
  return chapters;
}

async function epubToHtml(ctx) {
  const container = await readContainer(ctx && ctx.sourcePath);

  // 加密判定优先于其它解析：哪怕只有字体加密，也按加密电子书拒绝，避免输出乱码。
  if (container.find('META-INF/encryption.xml')) {
    throw convertError('encrypted', '电子书已加密，暂不支持转换');
  }

  const { packagePath, baseDir } = await resolvePackagePath(container);
  const packageEntry = container.find(packagePath);
  if (!packageEntry) {
    throw missingPart(`电子书缺少 OPF 文件：${packagePath}`);
  }
  const packageRoot = await readXml(container, packageEntry);
  const chapters = readSpineChapters(packageRoot, baseDir);

  const sections = [];
  for (const chapterPath of chapters) {
    const entry = container.find(chapterPath);
    if (!entry) {
      throw missingPart(`电子书缺少章节文件：${chapterPath}`);
    }
    const source = await readEntryText(container.sourcePath, entry);
    const cleaned = sanitizeHtml(extractBodyFragment(source)).trim();
    if (!cleaned) continue;
    sections.push(`<section class="chapter">\n${cleaned}\n</section>`);
  }
  return sections.join('\n');
}

const steps = {
  'epub>html': (ctx) => epubToHtml(ctx),
};

module.exports = { steps };
