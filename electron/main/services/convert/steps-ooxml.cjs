// Office 只读转换步骤：DOCX / XLSX / PPTX → HTML、XLSX → CSV/TSV/JSON。
// 解析方式：先用 archive/zip.cjs 读中央目录定位部件，再用 markup.parseXmlTree 解析 XML；
// 所有输出文本都经 escapeHtml 转义，链接只保留 http(s)/mailto，页面不加载任何外部资源。
//
// 已知取舍（只读、简化排版）：
// - DOCX：图片、公式、批注、域代码直接忽略（不输出 [图片] 占位）；表格首行按 tblHeader 决定 th；
//   连续 numPr 段落合并为一个 <ul>，不区分有序/无序，也不追求起始序号。
// - XLSX：只读第一个（或 options.sheetIndex 指定的）工作表；不计算公式，只取缓存值；
//   日期按 Excel 1900 日期系统换算，时间部分非零时输出 YYYY-MM-DD HH:mm:ss。
// - PPTX：只读取幻灯片形状（p:sp）里的文本；表格、图片、图表跳过；标题占位符作为 h2。
//
// 注意：archive/zip.cjs 的读取接口是 async，因此本模块所有 step 都返回 Promise；
// 调用方（service.cjs 的 executePlan）已 await 步骤结果后再转成字符串。

const path = require('path');
const { readCentralDirectory, readEntryText } = require('../archive/zip.cjs');
const { escapeHtml, parseXmlTree } = require('./markup.cjs');
const { csvStringify } = require('./steps-text.cjs');

// Office 容器体积上限：与 service 的 officeBytes 同量级，另外防止 ZIP 炸弹。
const ZIP_LIMITS = Object.freeze({
  maxEntries: 5000,
  maxTotalBytes: 512 * 1024 * 1024,
});

// 统一的带 code 中文错误，界面可直接展示 message。
function convertError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause) error.cause = cause;
  return error;
}

function missingPart(message) {
  return convertError('missing-part', message);
}

// 取标签/属性的本地名，兼容 Strict OOXML 的其它命名空间前缀。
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

function findChild(node, local) {
  return childElements(node).find((child) => localName(child.name) === local) || null;
}

function findDescendant(node, local) {
  for (const child of childElements(node)) {
    if (localName(child.name) === local) return child;
    const found = findDescendant(child, local);
    if (found) return found;
  }
  return null;
}

function collectDescendants(node, local, result = []) {
  for (const child of childElements(node)) {
    if (localName(child.name) === local) result.push(child);
    collectDescendants(child, local, result);
  }
  return result;
}

// 递归拼接文本节点；XML 里标签之间的空白字符串节点在调用方按需忽略。
function textContent(node) {
  let output = '';
  for (const child of node && Array.isArray(node.children) ? node.children : []) {
    if (typeof child === 'string') output += child;
    else output += textContent(child);
  }
  return output;
}

// 读取指定本地名后代元素的文本，用于 a:t / w:t 这类叶子文本。
function collectTextDescendants(node, local) {
  let output = '';
  for (const child of childElements(node)) {
    if (localName(child.name) === local) {
      output += textContent(child);
      continue;
    }
    output += collectTextDescendants(child, local);
  }
  return output;
}

// 属性查找：先精确匹配，再按本地名忽略大小写匹配（r:id / Id 等前缀差异）。
function getAttr(node, name) {
  if (!node || !node.attrs || typeof node.attrs !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(node.attrs, name)) return node.attrs[name];
  const wanted = localName(name).toLowerCase();
  for (const key of Object.keys(node.attrs)) {
    if (localName(key).toLowerCase() === wanted) return node.attrs[key];
  }
  return undefined;
}

// 取关系 id（r:id）：不能用 getAttr(node,'id')，因为 sldId 还有同名的数字 id 属性。
function getRelationshipId(node) {
  if (!node || !node.attrs) return '';
  if (node.attrs['r:id'] !== undefined) return String(node.attrs['r:id']);
  for (const key of Object.keys(node.attrs)) {
    if (key.includes(':') && localName(key).toLowerCase() === 'id') {
      return String(node.attrs[key]);
    }
  }
  return '';
}

// 只保留 http(s)/mailto，去掉控制字符，避免 javascript: 之类伪协议。
function safeHref(value) {
  const cleaned = String(value == null ? '' : value)
    .trim()
    .replace(/[\u0000-\u001f\u007f\s]+/g, '');
  return /^(?:https?:|mailto:)/i.test(cleaned) ? cleaned : '';
}

// 解析 ZIP 内相对部件路径；支持绝对路径、URL 编码与 ../，越界返回空串。
function resolvePartPath(baseDir, target) {
  let value = String(target == null ? '' : target)
    .trim()
    .replace(/\\/g, '/')
    .split('#')[0]
    .split('?')[0];
  if (!value) return '';
  try {
    value = decodeURIComponent(value);
  } catch {
    // 非法百分号编码保留原值，交给后续按名字查找失败报错。
  }
  const combined = value.startsWith('/') ? value.slice(1) : path.posix.join(baseDir, value);
  const normalized = path.posix.normalize(combined).replace(/^\/+/, '');
  if (normalized === '..' || normalized.startsWith('../')) return '';
  return normalized;
}

// 读取 ZIP 中央目录，提供大小写兼容的部件查找；找不到由调用方抛缺失错误。
async function readContainer(sourcePath) {
  const filePath = typeof sourcePath === 'string' ? sourcePath.trim() : '';
  if (!filePath) {
    throw convertError('missing-source', '缺少源文件路径，无法读取 Office 文件');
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

// 读取 XML 部件；去掉 UTF-8 BOM，避免 BOM 变成根节点之前的文本节点。
async function readXml(container, entry) {
  const raw = await readEntryText(container.sourcePath, entry);
  return parseXmlTree(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
}

// ---------------- DOCX ----------------

// 判断开关型属性：<w:b/> 或 w:val="1/true/on" 为真，0/false/off/none 为假。
function isOnOffValue(value) {
  if (value === undefined) return true;
  const text = String(value).trim().toLowerCase();
  return !['0', 'false', 'off', 'none'].includes(text);
}

function hasOnOff(parent, local) {
  if (!parent) return false;
  const node = findChild(parent, local);
  if (!node) return false;
  return isOnOffValue(getAttr(node, 'val'));
}

// 标题样式：Heading 1..6、标题1..6、Title（按 h1 处理）。
function headingLevel(styleId) {
  const id = String(styleId || '').trim();
  if (!id) return 0;
  const heading = /^heading\s*([1-6])$/i.exec(id);
  if (heading) return Number(heading[1]);
  const chinese = /^标题\s*([1-6])$/.exec(id);
  if (chinese) return Number(chinese[1]);
  if (/^title$/i.test(id)) return 1;
  return 0;
}

// 读取 word/_rels/document.xml.rels：只记录外链关系，供超链接查询。
async function readDocxRelations(container) {
  const map = new Map();
  const entry = container.find('word/_rels/document.xml.rels');
  if (!entry) return map;
  const root = await readXml(container, entry);
  for (const node of collectDescendants(root, 'Relationship')) {
    const id = getAttr(node, 'Id');
    const target = getAttr(node, 'Target');
    if (!id || target == null) continue;
    const external = String(getAttr(node, 'TargetMode') || '').toLowerCase() === 'external';
    map.set(String(id), { target: String(target), external });
  }
  return map;
}

function renderDocxHyperlink(node, rels) {
  const inner = renderDocxInline(node, rels);
  if (!inner) return '';
  const id = getAttr(node, 'id');
  const rel = id ? rels.get(String(id)) : null;
  if (!rel || !rel.external) return inner;
  const href = safeHref(rel.target);
  return href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner;
}

// 渲染一段内的行内容；w:tab → 空格、w:br → <br>，图片/公式/域代码跳过。
function renderDocxRun(run, rels) {
  const rPr = findChild(run, 'rPr');
  const bold = hasOnOff(rPr, 'b');
  const italic = hasOnOff(rPr, 'i');
  const underline = hasOnOff(rPr, 'u');
  const strike = hasOnOff(rPr, 'strike') || hasOnOff(rPr, 'dstrike');

  let html = '';
  for (const child of childElements(run)) {
    const name = localName(child.name);
    switch (name) {
      case 't':
        html += escapeHtml(textContent(child));
        break;
      case 'tab':
        html += ' ';
        break;
      case 'br':
      case 'cr':
        html += '<br>';
        break;
      case 'noBreakHyphen':
        html += '-';
        break;
      case 'softHyphen':
        html += '\u00ad';
        break;
      // rPr 与图片/公式/批注引用等不可见内容直接跳过。
      case 'drawing':
      case 'pict':
      case 'object':
      case 'sym':
      case 'footnoteReference':
      case 'endnoteReference':
      case 'instrText':
      case 'delText':
      case 'rPr':
        break;
      default:
        break;
    }
  }
  if (!html) return '';
  if (strike) html = `<s>${html}</s>`;
  if (underline) html = `<u>${html}</u>`;
  if (italic) html = `<em>${html}</em>`;
  if (bold) html = `<strong>${html}</strong>`;
  return html;
}

// 递归渲染段落内联内容：run、超链接、修订插入与内容控件。
function renderDocxInline(node, rels) {
  let html = '';
  for (const child of childElements(node)) {
    const name = localName(child.name);
    switch (name) {
      case 'r':
        html += renderDocxRun(child, rels);
        break;
      case 'hyperlink':
        html += renderDocxHyperlink(child, rels);
        break;
      case 'ins':
      case 'smartTag':
      case 'customXml':
      case 'fldSimple':
      case 'sdt':
      case 'sdtContent':
        html += renderDocxInline(child, rels);
        break;
      case 'del':
      case 'moveFrom':
      case 'pPr':
      case 'rPr':
      case 'bookmarkStart':
      case 'bookmarkEnd':
      case 'proofErr':
      case 'commentRangeStart':
      case 'commentRangeEnd':
      case 'commentReference':
        break;
      default:
        // 其余容器只有在包含 run 时才可能有可见文本，递归是安全的。
        html += renderDocxInline(child, rels);
    }
  }
  return html;
}

function renderDocxParagraph(node, rels) {
  const pPr = findChild(node, 'pPr');
  const styleNode = pPr ? findChild(pPr, 'pStyle') : null;
  const styleId = styleNode ? String(getAttr(styleNode, 'val') || '') : '';
  const level = headingLevel(styleId);
  const inline = renderDocxInline(node, rels).trim();
  const list = Boolean(pPr && findChild(pPr, 'numPr'));

  if (!inline) return { list: false, html: '' };
  if (level) return { list: false, html: `<h${level}>${inline}</h${level}>` };
  // 列表项内容只保留行内 HTML，由块级循环包 <ul>/<li>。
  if (list) return { list: true, html: inline };
  return { list: false, html: `<p>${inline}</p>` };
}

// 表格首行是否声明为表头（w:trPr/w:tblHeader）。
function isDocxHeaderRow(row) {
  const trPr = findChild(row, 'trPr');
  if (!trPr) return false;
  return hasOnOff(trPr, 'tblHeader');
}

// 单元格里的多个段落合并成一行，段落之间用 <br> 分隔；嵌套表格递归渲染。
function renderDocxTableCell(cell, rels) {
  const lines = [];
  for (const child of childElements(cell)) {
    const name = localName(child.name);
    if (name === 'p') {
      const html = renderDocxInline(child, rels).trim();
      if (html) lines.push(html);
    } else if (name === 'tbl') {
      const table = renderDocxTable(child, rels);
      if (table) lines.push(table);
    } else if (name === 'sdt') {
      const content = findChild(child, 'sdtContent');
      if (content) {
        const inner = renderDocxTableCell(content, rels);
        if (inner) lines.push(inner);
      }
    }
  }
  return lines.join('<br>');
}

function renderDocxTable(table, rels) {
  const rows = [];
  for (const row of childElements(table)) {
    if (!isTag(row, 'tr')) continue;
    const header = isDocxHeaderRow(row);
    const cells = [];
    for (const cell of childElements(row)) {
      if (!isTag(cell, 'tc')) continue;
      cells.push(renderDocxTableCell(cell, rels));
    }
    if (cells.length) rows.push({ cells, header });
  }
  if (!rows.length) return '';
  const body = rows
    .map(({ cells, header }) => {
      const tag = header ? 'th' : 'td';
      return `<tr>${cells.map((value) => `<${tag}>${value}</${tag}>`).join('')}</tr>`;
    })
    .join('\n');
  return `<table>\n${body}\n</table>`;
}

// 块级渲染：段落、表格、内容控件；连续的 numPr 段落合并成一个无序列表。
function renderDocxBlocks(nodes, rels) {
  const blocks = [];
  let listItems = null;

  function flushList() {
    if (!listItems) return;
    if (listItems.length) {
      blocks.push(`<ul>\n${listItems.map((item) => `<li>${item}</li>`).join('\n')}\n</ul>`);
    }
    listItems = null;
  }

  for (const node of nodes) {
    const name = localName(node.name);
    if (name === 'p') {
      const paragraph = renderDocxParagraph(node, rels);
      if (paragraph.list) {
        if (!listItems) listItems = [];
        if (paragraph.html) listItems.push(paragraph.html);
        continue;
      }
      flushList();
      if (paragraph.html) blocks.push(paragraph.html);
      continue;
    }
    if (name === 'tbl') {
      flushList();
      const table = renderDocxTable(node, rels);
      if (table) blocks.push(table);
      continue;
    }
    if (name === 'sdt') {
      flushList();
      const content = findChild(node, 'sdtContent');
      if (content) {
        const inner = renderDocxBlocks(childElements(content), rels);
        if (inner) blocks.push(inner);
      }
    }
    // sectPr / bookmark 等没有可见文本，忽略。
  }
  flushList();
  return blocks.join('\n');
}

async function docxToHtml(ctx) {
  const container = await readContainer(ctx && ctx.sourcePath);
  const entry = container.find('word/document.xml');
  if (!entry) {
    throw missingPart('文档缺少 word/document.xml，可能不是有效的 DOCX 文件');
  }
  const root = await readXml(container, entry);
  const documentNode = findDescendant(root, 'document') || root;
  const body = findDescendant(documentNode, 'body') || documentNode;
  const rels = await readDocxRelations(container);
  return renderDocxBlocks(childElements(body), rels);
}

// ---------------- XLSX ----------------

// 读取 xl/workbook.xml 的工作表顺序与关系 id。
async function readWorkbookSheets(container) {
  const entry = container.find('xl/workbook.xml');
  if (!entry) {
    throw missingPart('工作簿缺少 xl/workbook.xml，可能不是有效的 XLSX 文件');
  }
  const root = await readXml(container, entry);
  const sheetsNode = findDescendant(root, 'sheets');
  const nodes = sheetsNode
    ? childElements(sheetsNode).filter((node) => isTag(node, 'sheet'))
    : [];
  if (!nodes.length) {
    throw missingPart('工作簿中没有工作表');
  }
  return nodes.map((node, index) => ({
    index,
    name: String(getAttr(node, 'name') || `工作表${index + 1}`),
    relId: getRelationshipId(node),
  }));
}

// 读取 xl/_rels/workbook.xml.rels：关系 id → 部件路径（相对 xl/ 解析）。
async function readWorkbookRelations(container) {
  const entry = container.find('xl/_rels/workbook.xml.rels');
  if (!entry) {
    throw missingPart('工作簿缺少 xl/_rels/workbook.xml.rels，无法定位工作表文件');
  }
  const root = await readXml(container, entry);
  const map = new Map();
  for (const node of collectDescendants(root, 'Relationship')) {
    const id = getAttr(node, 'Id');
    const target = getAttr(node, 'Target');
    if (!id || target == null) continue;
    map.set(String(id), resolvePartPath('xl', target));
  }
  return map;
}

// 共享字符串：按 <si> 顺序展开，富文本取所有 <t>，忽略拼音 rPh。
async function readSharedStrings(container) {
  const entry = container.find('xl/sharedStrings.xml');
  if (!entry) return null;
  const root = await readXml(container, entry);
  const sst = findDescendant(root, 'sst') || root;
  return childElements(sst)
    .filter((node) => isTag(node, 'si'))
    .map((node) => sharedStringText(node));
}

function sharedStringText(node) {
  let output = '';
  for (const child of childElements(node)) {
    const name = localName(child.name);
    if (name === 'rPh' || name === 'phoneticPr') continue;
    if (name === 't') {
      output += textContent(child);
      continue;
    }
    output += sharedStringText(child);
  }
  return output;
}

// 内置日期格式 14–22、45–47；自定义格式去掉引号/方括号/转义后含 y/m/d/h/s 即视为日期。
function isDateNumFmt(numFmtId, customFormats) {
  if (numFmtId >= 14 && numFmtId <= 22) return true;
  if (numFmtId >= 45 && numFmtId <= 47) return true;
  const code = customFormats.get(numFmtId);
  if (!code) return false;
  const cleaned = String(code)
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\[\s\S]/g, '')
    .replace(/_.?/g, '')
    .replace(/\*.?/g, '');
  return /[ymdhs]/i.test(cleaned);
}

// 读取 xl/styles.xml 的 cellXfs，返回每个样式序号是否为日期格式。
async function readDateStyles(container) {
  const entry = container.find('xl/styles.xml');
  if (!entry) return [];
  const root = await readXml(container, entry);
  const customFormats = new Map();
  const numFmts = findDescendant(root, 'numFmts');
  if (numFmts) {
    for (const node of childElements(numFmts)) {
      if (!isTag(node, 'numFmt')) continue;
      customFormats.set(Number(getAttr(node, 'numFmtId')), String(getAttr(node, 'formatCode') || ''));
    }
  }
  const cellXfs = findDescendant(root, 'cellXfs');
  const styles = [];
  if (cellXfs) {
    for (const node of childElements(cellXfs)) {
      if (!isTag(node, 'xf')) continue;
      styles.push(isDateNumFmt(Number(getAttr(node, 'numFmtId')), customFormats));
    }
  }
  return styles;
}

// 单元格引用（如 C12）转 0 基列号；缺少引用时按上一列顺延。
function columnIndexFromRef(ref, fallback) {
  const match = /^([A-Za-z]+)/.exec(String(ref == null ? '' : ref).trim());
  if (!match) return fallback;
  let index = 0;
  for (const char of match[1].toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return Math.max(0, index - 1);
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatTime(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds % 60)}`;
}

// Excel 1900 日期系统：以 1899-12-30 为基准；60 是虚构的 1900-02-29，单独处理。
function excelSerialToText(serial) {
  if (!Number.isFinite(serial)) return '';
  const totalSeconds = Math.round(serial * 86400);
  const wholeDays = Math.floor(totalSeconds / 86400);
  const secondsOfDay = totalSeconds - wholeDays * 86400;
  if (wholeDays === 60) {
    return secondsOfDay ? `1900-02-29 ${formatTime(secondsOfDay)}` : '1900-02-29';
  }
  const date = new Date(Date.UTC(1899, 11, 30) + wholeDays * 86400000);
  const dateText = `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  return secondsOfDay ? `${dateText} ${formatTime(secondsOfDay)}` : dateText;
}

// 按单元格类型取值：共享字符串 / 内联字符串 / 公式文本 / 布尔 / 错误 / ISO 日期 / 数字。
function readCellValue(cell, sharedStrings, dateStyles) {
  const type = String(getAttr(cell, 't') || '').trim();
  const valueNode = findChild(cell, 'v');
  const raw = valueNode ? textContent(valueNode) : '';

  switch (type) {
    case 's': {
      if (!sharedStrings) {
        throw missingPart('工作表引用了共享字符串，但缺少 xl/sharedStrings.xml');
      }
      const index = Number.parseInt(raw, 10);
      return Number.isInteger(index) && sharedStrings[index] != null ? sharedStrings[index] : '';
    }
    case 'inlineStr': {
      const inline = findChild(cell, 'is');
      return inline ? sharedStringText(inline) : raw;
    }
    case 'b':
      return raw.trim() === '1' ? 'TRUE' : 'FALSE';
    case 'e':
    case 'str':
    case 'd':
      return raw;
    default: {
      const trimmed = raw.trim();
      if (!trimmed) return '';
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && dateStyles && dateStyles[Number(getAttr(cell, 's'))]) {
        return excelSerialToText(numeric);
      }
      return raw;
    }
  }
}

// 解析 sheetData：按行号定位（补齐行内空列），缺失的行号视为空洞直接去掉。
function parseSheetRows(root, sharedStrings, dateStyles) {
  const sheetData = findDescendant(root, 'sheetData');
  if (!sheetData) return [];
  const byRow = new Map();
  let autoRow = 0;

  for (const rowNode of childElements(sheetData)) {
    if (!isTag(rowNode, 'row')) continue;
    let rowNumber = Number.parseInt(String(getAttr(rowNode, 'r')), 10);
    if (!Number.isInteger(rowNumber) || rowNumber < 1) rowNumber = autoRow + 1;
    autoRow = rowNumber;

    const cells = [];
    let autoColumn = 0;
    for (const cell of childElements(rowNode)) {
      if (!isTag(cell, 'c')) continue;
      const column = columnIndexFromRef(getAttr(cell, 'r'), autoColumn);
      autoColumn = column + 1;
      cells[column] = readCellValue(cell, sharedStrings, dateStyles);
    }
    byRow.set(rowNumber, cells);
  }

  if (!byRow.size) return [];
  const rows = Array.from(byRow.keys())
    .sort((left, right) => left - right)
    .map((rowNumber) => byRow.get(rowNumber) || []);
  let width = 0;
  for (const row of rows) width = Math.max(width, row.length);
  return rows.map((row) => {
    const cells = [];
    for (let column = 0; column < width; column += 1) {
      cells.push(row[column] == null ? '' : String(row[column]));
    }
    return cells;
  });
}

// 载入工作簿元数据并解析指定工作表。
async function loadSheetRows(ctx) {
  const options = ctx && ctx.options && typeof ctx.options === 'object' ? ctx.options : {};
  let sheetIndex = 0;
  if (Number.isInteger(options.sheetIndex) && options.sheetIndex >= 0) {
    sheetIndex = options.sheetIndex;
  }

  const container = await readContainer(ctx && ctx.sourcePath);
  const sheets = await readWorkbookSheets(container);
  const relations = await readWorkbookRelations(container);
  const resolved = sheets.map((sheet) => {
    const target = relations.get(sheet.relId);
    if (!target) {
      throw missingPart(`工作簿关系缺少工作表“${sheet.name}”`);
    }
    return { ...sheet, target };
  });

  if (sheetIndex >= resolved.length) {
    throw convertError(
      'sheet-out-of-range',
      `工作表序号超出范围（共 ${resolved.length} 个工作表）`
    );
  }

  const sheet = resolved[sheetIndex];
  const entry = container.find(sheet.target);
  if (!entry) {
    throw missingPart(`缺少工作表文件：${sheet.target}`);
  }
  const sharedStrings = await readSharedStrings(container);
  const dateStyles = await readDateStyles(container);
  const root = await readXml(container, entry);
  return parseSheetRows(root, sharedStrings, dateStyles);
}

function rowsToHtml(rows) {
  if (!rows.length) return '';
  let width = 0;
  for (const row of rows) width = Math.max(width, row.length);
  if (!width) return '';
  const renderCell = (value) =>
    escapeHtml(value == null ? '' : value).replace(/\r\n?|\n/g, '<br>');

  const headerCells = [];
  for (let column = 0; column < width; column += 1) {
    headerCells.push(`<th>${renderCell(rows[0][column])}</th>`);
  }
  const bodyRows = rows.slice(1).map((row) => {
    const cells = [];
    for (let column = 0; column < width; column += 1) {
      cells.push(`<td>${renderCell(row[column])}</td>`);
    }
    return `<tr>${cells.join('')}</tr>`;
  });
  const tbody = bodyRows.length ? `\n<tbody>\n${bodyRows.join('\n')}\n</tbody>` : '';
  return `<table>\n<thead>\n<tr>${headerCells.join('')}</tr>\n</thead>${tbody}\n</table>`;
}

// 首行做表头：空表头用 columnN，重复表头追加 _2、_3 后缀。
function normalizeHeaders(rawHeaders) {
  const used = new Set();
  return rawHeaders.map((value, index) => {
    const base = String(value == null ? '' : value).trim() || `column${index + 1}`;
    let name = base;
    let suffix = 2;
    while (used.has(name)) {
      name = `${base}_${suffix}`;
      suffix += 1;
    }
    used.add(name);
    return name;
  });
}

function rowsToObjects(rows) {
  if (!rows.length) return [];
  const headers = normalizeHeaders(rows[0]);
  const objects = [];
  for (const row of rows.slice(1)) {
    if (!row.length || row.every((cell) => String(cell == null ? '' : cell).trim() === '')) {
      continue;
    }
    const item = {};
    headers.forEach((header, index) => {
      Object.defineProperty(item, header, {
        value: row[index] == null ? '' : String(row[index]),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    });
    objects.push(item);
  }
  return objects;
}

async function xlsxToHtml(ctx) {
  return rowsToHtml(await loadSheetRows(ctx));
}

async function xlsxToDelimited(ctx, delimiter) {
  return csvStringify(await loadSheetRows(ctx), { delimiter });
}

async function xlsxToJson(ctx) {
  return JSON.stringify(rowsToObjects(await loadSheetRows(ctx)), null, 2);
}

// 供界面读取工作表下拉列表；读不到工作簿时抛中文错误。
async function listXlsxSheets(zipPath) {
  const container = await readContainer(zipPath);
  const sheets = await readWorkbookSheets(container);
  return sheets.map((sheet) => ({ index: sheet.index, name: sheet.name }));
}

// ---------------- PPTX ----------------

// 读取 ppt/_rels/presentation.xml.rels：关系 id → 幻灯片部件路径。
async function readPresentationRelations(container) {
  const entry = container.find('ppt/_rels/presentation.xml.rels');
  if (!entry) {
    throw missingPart('幻灯片缺少 ppt/_rels/presentation.xml.rels，无法定位幻灯片文件');
  }
  const root = await readXml(container, entry);
  const map = new Map();
  for (const node of collectDescendants(root, 'Relationship')) {
    const id = getAttr(node, 'Id');
    const target = getAttr(node, 'Target');
    if (!id || target == null) continue;
    map.set(String(id), resolvePartPath('ppt', target));
  }
  return map;
}

// 标题占位符：p:ph type="title"（兼容居中标题 ctrTitle）。
function isTitleShape(shape) {
  const ph = findDescendant(shape, 'ph');
  if (!ph) return false;
  const type = String(getAttr(ph, 'type') || '').toLowerCase();
  return type === 'title' || type === 'ctrtitle';
}

// 一个 a:p 的可见文本；a:br 视为空格，a:fld 取其文本。
function slideParagraphText(paragraph) {
  let output = '';
  for (const child of childElements(paragraph)) {
    const name = localName(child.name);
    if (name === 'r' || name === 'fld') {
      output += collectTextDescendants(child, 't');
    } else if (name === 'br') {
      output += ' ';
    } else if (name !== 'pPr') {
      output += collectTextDescendants(child, 't');
    }
  }
  return output;
}

function readSlideParagraphs(textBody) {
  const paragraphs = [];
  for (const child of childElements(textBody)) {
    if (!isTag(child, 'p')) continue;
    const text = slideParagraphText(child).trim();
    if (text) paragraphs.push(text);
  }
  return paragraphs;
}

// 每页一个 section：标题占位符优先作为 h2，其余形状文本逐段落输出。
function renderSlide(root, number) {
  const shapes = collectDescendants(root, 'sp');
  let title = '';
  const paragraphs = [];

  for (const shape of shapes) {
    const textBody = findDescendant(shape, 'txBody');
    if (!textBody) continue;
    const texts = readSlideParagraphs(textBody);
    if (!title && isTitleShape(shape)) {
      title = texts.join(' ').trim();
      continue;
    }
    for (const text of texts) {
      paragraphs.push(`<p>${escapeHtml(text)}</p>`);
    }
  }

  const heading = title ? escapeHtml(title) : `幻灯片 ${number}`;
  const lines = ['<section class="slide">', `<h2>${heading}</h2>`];
  lines.push(...paragraphs);
  lines.push('</section>');
  return lines.join('\n');
}

async function pptxToHtml(ctx) {
  const container = await readContainer(ctx && ctx.sourcePath);
  const entry = container.find('ppt/presentation.xml');
  if (!entry) {
    throw missingPart('演示文稿缺少 ppt/presentation.xml，可能不是有效的 PPTX 文件');
  }
  const root = await readXml(container, entry);
  const slideList = findDescendant(root, 'sldIdLst');
  const slideIds = slideList
    ? childElements(slideList).filter((node) => isTag(node, 'sldId'))
    : [];
  if (!slideIds.length) return '';

  const relations = await readPresentationRelations(container);
  const sections = [];
  for (let index = 0; index < slideIds.length; index += 1) {
    const relId = getRelationshipId(slideIds[index]);
    const target = relations.get(relId);
    if (!target) {
      throw missingPart(`第 ${index + 1} 张幻灯片关系缺失`);
    }
    const slideEntry = container.find(target);
    if (!slideEntry) {
      throw missingPart(`缺少幻灯片文件：${target}`);
    }
    const slideRoot = await readXml(container, slideEntry);
    sections.push(renderSlide(slideRoot, index + 1));
  }
  return sections.join('\n');
}

const steps = {
  'docx>html': (ctx) => docxToHtml(ctx),
  'xlsx>html': (ctx) => xlsxToHtml(ctx),
  'xlsx>csv': (ctx) => xlsxToDelimited(ctx, ','),
  'xlsx>tsv': (ctx) => xlsxToDelimited(ctx, '\t'),
  'xlsx>json': (ctx) => xlsxToJson(ctx),
  'pptx>html': (ctx) => pptxToHtml(ctx),
};

module.exports = {
  steps,
  listXlsxSheets,
};
