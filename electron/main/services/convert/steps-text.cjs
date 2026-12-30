// 文本类格式转换步骤：Markdown / HTML / TXT / CSV / TSV / JSON 的纯 Node 实现。
// executor 负责写文件，这里只返回字符串；CSV/TSV 输出 UTF-8 BOM + CRLF，JSON 不带 BOM。
// 所有限额错误都用中文 Error，方便界面直接展示。

const { escapeHtml, markdownToHtml, htmlToMarkdown, htmlToText } = require('./markup.cjs');

const BOM = '\uFEFF';

// 与 service.cjs 的 LIMITS.textBytes 保持一致；行/单元格上限只在本模块使用。
const DEFAULT_LIMITS = Object.freeze({
  maxRows: 200000,
  maxCells: 2000000,
  maxTextBytes: 32 * 1024 * 1024,
});

function limitError(message, code) {
  return Object.assign(new Error(message), { code });
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)}MB`;
  if (bytes >= 1024 && bytes % 1024 === 0) return `${bytes / 1024}KB`;
  return `${bytes} 字节`;
}

// service 传的是 limits.textBytes，测试与其它调用方可用 maxTextBytes 精确覆盖。
function resolveLimits(raw) {
  const limits = { ...DEFAULT_LIMITS };
  if (!raw || typeof raw !== 'object') return limits;
  const textBytes = Number(raw.textBytes);
  if (Number.isFinite(textBytes) && textBytes > 0) limits.maxTextBytes = Math.floor(textBytes);
  const maxTextBytes = Number(raw.maxTextBytes);
  if (Number.isFinite(maxTextBytes) && maxTextBytes > 0) limits.maxTextBytes = Math.floor(maxTextBytes);
  const maxRows = Number(raw.maxRows);
  if (Number.isFinite(maxRows) && maxRows > 0) limits.maxRows = Math.floor(maxRows);
  const maxCells = Number(raw.maxCells);
  if (Number.isFinite(maxCells) && maxCells > 0) limits.maxCells = Math.floor(maxCells);
  return limits;
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function assertTextLimit(text, limits) {
  if (Buffer.byteLength(text, 'utf8') > limits.maxTextBytes) {
    throw limitError(`文本超过 ${formatBytes(limits.maxTextBytes)} 限制`, 'text-too-large');
  }
}

function assertRowLimit(count, limits) {
  if (count > limits.maxRows) {
    throw limitError(`行数超过 ${limits.maxRows} 行限制`, 'too-many-rows');
  }
}

function assertCellLimit(count, limits) {
  if (count > limits.maxCells) {
    throw limitError(`单元格数量超过 ${limits.maxCells} 限制`, 'too-many-cells');
  }
}

function decodeWith(label, bytes) {
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

// 解码顺序：BOM(UTF-8/UTF-16LE/BE) > 严格 UTF-8 > gb18030 > 宽松 UTF-8。
function decodeText(buffer) {
  if (buffer == null) return '';
  if (typeof buffer === 'string') return stripBom(buffer);
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!bytes.length) return '';
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return stripBom(decodeWith('utf-8', bytes.subarray(3)));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return stripBom(decodeWith('utf-16le', bytes.subarray(2)));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return stripBom(decodeWith('utf-16be', bytes.subarray(2)));
  }
  try {
    return stripBom(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // 不是合法 UTF-8，按中文环境最常见的 GB18030 再试一次。
  }
  try {
    return stripBom(decodeWith('gb18030', bytes));
  } catch {
    return stripBom(new TextDecoder('utf-8').decode(bytes));
  }
}

// RFC4180 风格的分隔符解析；引号内允许分隔符、换行与 "" 转义。
function parseDelimited(sourceText, delimiter, limits) {
  const text = stripBom(String(sourceText == null ? '' : sourceText));
  assertTextLimit(text, limits);
  if (!text) return [];

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let cellCount = 0;

  function pushField() {
    row.push(field);
    field = '';
    cellCount += 1;
    if (cellCount > limits.maxCells) {
      throw limitError(`单元格数量超过 ${limits.maxCells} 限制`, 'too-many-cells');
    }
  }

  function pushRow() {
    rows.push(row);
    row = [];
    if (rows.length > limits.maxRows) {
      throw limitError(`行数超过 ${limits.maxRows} 行限制`, 'too-many-rows');
    }
  }

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      inQuotes = true;
      continue;
    }
    if (char === delimiter) {
      pushField();
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      pushField();
      pushRow();
      continue;
    }
    field += char;
  }

  // 结尾没有换行时补最后一行；空文本不会走到这里。
  if (inQuotes || field !== '' || row.length > 0) {
    pushField();
    pushRow();
  }
  return rows;
}

function csvParse(text) {
  return parseDelimited(text, ',', resolveLimits(null));
}

function formatCsvCell(value, delimiter) {
  const text = value == null ? '' : String(value);
  if (text.includes('"') || text.includes(delimiter) || /[\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

// 输出 UTF-8 BOM + CRLF；空表返回空字符串。
function csvStringify(rows, options) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return '';
  const settings = options && typeof options === 'object' ? options : {};
  let delimiter = settings.delimiter == null ? ',' : String(settings.delimiter);
  if (delimiter.length !== 1 || delimiter === '"' || delimiter === '\r' || delimiter === '\n') {
    delimiter = ',';
  }
  const bom = settings.bom !== false;
  const lines = list.map((row) => {
    const cells = Array.isArray(row) ? row : [row];
    return cells.map((cell) => formatCsvCell(cell, delimiter)).join(delimiter);
  });
  return `${bom ? BOM : ''}${lines.join('\r\n')}`;
}

// 读取 ctx.text 或 ctx.input，并统一做文本大小检查。
function readText(ctx) {
  const context = ctx && typeof ctx === 'object' ? ctx : {};
  const limits = resolveLimits(context.limits);
  const text = stripBom(
    typeof context.text === 'string' ? context.text : decodeText(context.input)
  );
  assertTextLimit(text, limits);
  return { text, limits };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// 单元格里的嵌套对象/数组转成 JSON 字符串，null/undefined 留空。
function stringifyCell(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

// JSON → 行列表：对象数组按首见键并集做表头，标量数组用 value 表头，单对象一行。
function jsonToTableRows(data, limits) {
  if (Array.isArray(data)) {
    if (!data.length) return [];
    const allObjects = data.every(isPlainObject);
    if (allObjects) {
      assertRowLimit(data.length + 1, limits);
      const headers = [];
      const seen = new Set();
      for (const item of data) {
        for (const key of Object.keys(item)) {
          if (seen.has(key)) continue;
          seen.add(key);
          headers.push(key);
        }
      }
      if (!headers.length) return [];
      assertCellLimit((data.length + 1) * headers.length, limits);
      const rows = [headers];
      for (const item of data) rows.push(headers.map((key) => stringifyCell(item[key])));
      return rows;
    }
    const allScalars = data.every((value) => value === null || typeof value !== 'object');
    if (!allScalars) {
      throw new Error('无法转换：数组元素必须全部是对象或全部是标量');
    }
    assertRowLimit(data.length + 1, limits);
    assertCellLimit(data.length + 1, limits);
    return [['value'], ...data.map((value) => [stringifyCell(value)])];
  }
  if (isPlainObject(data)) {
    const headers = Object.keys(data);
    if (!headers.length) return [];
    assertRowLimit(2, limits);
    assertCellLimit(headers.length * 2, limits);
    return [headers, headers.map((key) => stringifyCell(data[key]))];
  }
  throw new Error('无法转换：JSON 顶层必须是对象或数组');
}

// 表头去重：空表头用 columnN，重复表头追加 _2、_3 后缀。
function normalizeHeaders(rawHeaders) {
  const used = new Set();
  return rawHeaders.map((value, index) => {
    let base = String(value == null ? '' : value).trim();
    if (!base) base = `column${index + 1}`;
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

// CSV 首行做表头；全空数据行跳过，避免文件末尾空行变出一条空记录。
function csvToObjects(rows) {
  if (!rows.length) return [];
  const headers = normalizeHeaders(rows[0]);
  const objects = [];
  for (const row of rows.slice(1)) {
    if (!row.length || row.every((cell) => String(cell).trim() === '')) continue;
    const item = {};
    headers.forEach((header, index) => {
      Object.defineProperty(item, header, {
        value: row[index] == null ? '' : row[index],
        enumerable: true,
        configurable: true,
        writable: true,
      });
    });
    objects.push(item);
  }
  return objects;
}

// 行列表 → 安全 HTML 表格片段；单元格内的换行转成 <br>。
function rowsToHtml(rows) {
  if (!rows.length) return '';
  const width = Math.max(...rows.map((row) => row.length));
  const renderCell = (value) => escapeHtml(value == null ? '' : value).replace(/\r\n?|\n/g, '<br>');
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
  const tbody = bodyRows.length
    ? `\n<tbody>\n${bodyRows.join('\n')}\n</tbody>`
    : '';
  return `<table>\n<thead>\n<tr>${headerCells.join('')}</tr>\n</thead>${tbody}\n</table>`;
}

// JSON 转 HTML：对象数组用表格，其它标量/对象用 <pre> 美化 JSON。
function jsonToHtml(data, limits) {
  if (Array.isArray(data) && data.length && data.every(isPlainObject)) {
    return rowsToHtml(jsonToTableRows(data, limits));
  }
  if (Array.isArray(data) && data.length === 0) return '';
  if (isPlainObject(data) && Object.keys(data).length === 0) return '';
  return `<pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>`;
}

// JSON 转纯文本：对象数组用制表符表格，其它用 2 空格美化 JSON。
function jsonToText(data, limits) {
  if (Array.isArray(data) && data.length && data.every(isPlainObject)) {
    return jsonToTableRows(data, limits).map((row) => row.join('\t')).join('\n');
  }
  if (Array.isArray(data) && data.length === 0) return '';
  return JSON.stringify(data, null, 2);
}

function jsonToCsv(data, limits) {
  return csvStringify(jsonToTableRows(data, limits));
}

// JSON 输入统一入口：空内容直接交给调用方返回空字符串，解析失败抛中文错误。
function readJson(ctx, handler) {
  const { text, limits } = readText(ctx);
  if (!text.trim()) return '';
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`JSON 解析失败：${error.message}`);
  }
  return handler(data, limits);
}

const steps = {
  'md>html': (ctx) => markdownToHtml(readText(ctx).text),
  'html>md': (ctx) => htmlToMarkdown(readText(ctx).text),
  'html>txt': (ctx) => htmlToText(readText(ctx).text),
  'txt>html': (ctx) => {
    const { text } = readText(ctx);
    if (!text) return '';
    return `<pre class="plain">${escapeHtml(text)}</pre>`;
  },
  'csv>json': (ctx) => {
    const { text, limits } = readText(ctx);
    return JSON.stringify(csvToObjects(parseDelimited(text, ',', limits)), null, 2);
  },
  'csv>tsv': (ctx) => {
    const { text, limits } = readText(ctx);
    return csvStringify(parseDelimited(text, ',', limits), { delimiter: '\t' });
  },
  'csv>html': (ctx) => {
    const { text, limits } = readText(ctx);
    return rowsToHtml(parseDelimited(text, ',', limits));
  },
  'tsv>csv': (ctx) => {
    const { text, limits } = readText(ctx);
    return csvStringify(parseDelimited(text, '\t', limits), { delimiter: ',' });
  },
  'tsv>json': (ctx) => {
    const { text, limits } = readText(ctx);
    return JSON.stringify(csvToObjects(parseDelimited(text, '\t', limits)), null, 2);
  },
  'tsv>html': (ctx) => {
    const { text, limits } = readText(ctx);
    return rowsToHtml(parseDelimited(text, '\t', limits));
  },
  'json>csv': (ctx) => readJson(ctx, (data, limits) => jsonToCsv(data, limits)),
  'json>txt': (ctx) => readJson(ctx, (data, limits) => jsonToText(data, limits)),
  'json>html': (ctx) => readJson(ctx, (data, limits) => jsonToHtml(data, limits)),
};

module.exports = {
  decodeText,
  csvParse,
  csvStringify,
  steps,
};
