// 纯 Node 的标记文本工具：XML/HTML 树解析、Markdown/HTML/TXT 互转与打印前 HTML 清洗。
// 只依赖 Node 内置能力，不 require electron；所有用户内容输出前都做 HTML 转义，
// 因为转换结果会写盘后交给打印窗口或渲染层展示，不能信任源文件里的标签。

const MAX_PARSE_DEPTH = 200;
const MAX_PARSE_NODES = 200000;
const INLINE_TOKEN = '\u0000';

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

// 常见命名实体；未收录的保持原样，避免把用户的普通文本误改。
const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  middot: '\u00b7',
  bull: '\u2022',
  times: '\u00d7',
  divide: '\u00f7',
  plusmn: '\u00b1',
  deg: '\u00b0',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  sect: '\u00a7',
  para: '\u00b6',
  laquo: '\u00ab',
  raquo: '\u00bb',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  zwj: '\u200d',
  zwnj: '\u200c',
};

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

// 遇到这些块级开始标签时，浏览器会隐式结束正在打开的 p。
const HTML_P_CLOSERS = new Set([
  'address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'header', 'hgroup', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section',
  'table', 'ul',
]);

// 宽松 HTML 的自动闭合规则：新标签出现时，栈顶命中的旧标签先结束。
const AUTO_CLOSE_RULES = {
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  option: ['option'],
  optgroup: ['option', 'optgroup'],
  tr: ['td', 'th', 'tr'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  thead: ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot'],
  tbody: ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot'],
  tfoot: ['td', 'th', 'tr', 'thead', 'tbody', 'tfoot'],
};

// 打印清洗允许保留的标签（白名单之外的普通标签只保留其文本）。
const SANITIZE_ALLOWED = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote',
  'pre', 'code', 'strong', 'b', 'em', 'i', 'u', 's', 'br', 'hr', 'table',
  'thead', 'tbody', 'tr', 'th', 'td', 'a', 'span', 'div', 'section',
]);

// 这些标签连同内容一起丢弃；img 单独转成 alt 文本。
const SANITIZE_DROPPED = new Set([
  'script', 'style', 'link', 'iframe', 'object', 'embed', 'form', 'input',
  'textarea', 'select', 'button', 'svg', 'video', 'audio', 'head', 'title',
  'meta', 'base', 'noscript', 'template',
]);

// Markdown 输出时整体丢弃的标签。
const MARKDOWN_DROPPED = new Set([
  'head', 'script', 'style', 'title', 'meta', 'link', 'base', 'noscript',
  'template', 'svg', 'iframe', 'object', 'embed',
]);

// 文本输出时整体丢弃的标签。
const TEXT_DROPPED = new Set([
  'head', 'script', 'style', 'title', 'meta', 'link', 'base', 'noscript',
  'template', 'svg', 'iframe', 'object', 'embed', 'form', 'input', 'textarea',
  'select', 'button', 'video', 'audio',
]);

// 把 & < > " ' 转成 HTML 实体。
function escapeHtml(text) {
  return String(text == null ? '' : text).replace(/[&<>"']/g, (char) => ESCAPE_MAP[char]);
}

// 把码点转成字符；非法码点用替换符，避免 RangeError 中断整个转换。
function codePointToChar(code) {
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return '\uFFFD';
  if (code >= 0xd800 && code <= 0xdfff) return '\uFFFD';
  return String.fromCodePoint(code);
}

// 解码常见命名实体与数字实体；单次扫描，避免 &amp;lt; 被二次解码成 <。
function decodeEntities(text) {
  return String(text == null ? '' : text).replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (match, body) => {
      if (body.charAt(0) === '#') {
        const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
        const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
        return Number.isFinite(code) ? codePointToChar(code) : match;
      }
      const value = NAMED_ENTITIES[body];
      return value === undefined ? match : value;
    }
  );
}

// 从 start 找到标签结束的 >，跳过引号内的内容。
function findTagEnd(source, start) {
  let quote = '';
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return index;
  }
  return -1;
}

// 跳过 <!DOCTYPE ...> 等声明；内部子集的 [ ] 里允许出现 >。
function findDeclarationEnd(source, start) {
  let quote = '';
  let brackets = 0;
  for (let index = start + 2; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '[') {
      brackets += 1;
      continue;
    }
    if (char === ']') {
      if (brackets > 0) brackets -= 1;
      continue;
    }
    if (char === '>' && brackets === 0) return index + 1;
  }
  return source.length;
}

// 解析属性串；引号、单引号、无引号值都支持，重复属性以第一次为准。
function parseAttributes(raw, lowerCase) {
  const attrs = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match = pattern.exec(raw);
  while (match) {
    const rawName = match[1];
    if (rawName && rawName !== '/') {
      const name = lowerCase ? rawName.toLowerCase() : rawName;
      if (!Object.prototype.hasOwnProperty.call(attrs, name)) {
        const rawValue = match[2] !== undefined
          ? match[2]
          : (match[3] !== undefined ? match[3] : (match[4] !== undefined ? match[4] : ''));
        // defineProperty 避免 __proto__ 这类属性名污染原型。
        Object.defineProperty(attrs, name, {
          value: decodeEntities(rawValue),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    }
    match = pattern.exec(raw);
  }
  return attrs;
}

// 读取 script/style 等原文标签内容，直到配对的结束标签。
function readRawElement(source, start, name) {
  const lower = source.toLowerCase();
  const needle = `</${name.toLowerCase()}`;
  let from = start;
  for (;;) {
    const closeAt = lower.indexOf(needle, from);
    if (closeAt < 0) return { text: source.slice(start), next: source.length };
    const after = source.charAt(closeAt + needle.length);
    if (after === '' || /[\s/>]/.test(after)) {
      const end = source.indexOf('>', closeAt);
      return { text: source.slice(start, closeAt), next: end < 0 ? source.length : end + 1 };
    }
    from = closeAt + 1;
  }
}

// XML/HTML 共用扫描器：mode='xml' 保留大小写与命名空间，mode='html' 宽松小写。
function parseMarkupTree(text, options, mode) {
  const source = stripBom(String(text == null ? '' : text));
  const settings = options && typeof options === 'object' ? options : {};
  const isHtml = mode === 'html';
  const label = isHtml ? 'HTML' : 'XML';
  const maxDepth = Number.isFinite(settings.maxDepth)
    ? Math.max(1, Math.trunc(settings.maxDepth))
    : MAX_PARSE_DEPTH;
  const maxNodes = Number.isFinite(settings.maxNodes)
    ? Math.max(1, Math.trunc(settings.maxNodes))
    : MAX_PARSE_NODES;

  const root = { name: '#document', attrs: {}, children: [] };
  const stack = [root];
  let nodeCount = 0;

  function tooDeep() {
    throw Object.assign(new Error(`${label} 过深：嵌套超过 ${maxDepth} 层`), { code: 'xml-too-deep' });
  }

  function tooLarge() {
    throw Object.assign(new Error(`${label} 过大：节点超过 ${maxNodes} 个`), { code: 'xml-too-large' });
  }

  // 追加文本；相邻文本合并成一个字符串节点，方便后续遍历。
  function appendText(value, raw) {
    if (!value) return;
    const content = raw ? value : decodeEntities(value);
    if (!content) return;
    const parent = stack[stack.length - 1];
    const last = parent.children.length - 1;
    if (last >= 0 && typeof parent.children[last] === 'string') {
      parent.children[last] += content;
    } else {
      parent.children.push(content);
    }
  }

  // 遇到结束标签时弹栈到同名祖先；找不到就忽略这个结束标签。
  function closeTo(name) {
    for (let index = stack.length - 1; index >= 1; index -= 1) {
      if (stack[index].name === name) {
        stack.length = index;
        return;
      }
    }
  }

  function autoClose(name) {
    if (!isHtml) return;
    if (HTML_P_CLOSERS.has(name)) {
      while (stack.length > 1 && stack[stack.length - 1].name === 'p') stack.pop();
    }
    const rules = AUTO_CLOSE_RULES[name];
    if (!rules) return;
    while (stack.length > 1 && rules.includes(stack[stack.length - 1].name)) stack.pop();
  }

  function openElement(name, attrs, selfClosing) {
    nodeCount += 1;
    if (nodeCount > maxNodes) tooLarge();
    autoClose(name);
    const depth = stack.length;
    if (depth > maxDepth) tooDeep();
    const node = { name, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    const isVoid = isHtml && VOID_ELEMENTS.has(name);
    if (!selfClosing && !isVoid) stack.push(node);
    return node;
  }

  let index = 0;
  while (index < source.length) {
    const lt = source.indexOf('<', index);
    if (lt < 0) {
      appendText(source.slice(index), false);
      break;
    }
    if (lt > index) appendText(source.slice(index, lt), false);

    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      index = end < 0 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      appendText(source.slice(lt + 9, end < 0 ? source.length : end), true);
      index = end < 0 ? source.length : end + 3;
      continue;
    }
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    if (source.startsWith('<!', lt)) {
      index = findDeclarationEnd(source, lt);
      continue;
    }

    // 结束标签
    if (source.charAt(lt + 1) === '/') {
      const gt = findTagEnd(source, lt);
      if (gt < 0) {
        appendText('<', false);
        index = lt + 1;
        continue;
      }
      const inner = source.slice(lt + 2, gt).trim();
      const closeName = inner.split(/\s/)[0];
      if (closeName) closeTo(isHtml ? closeName.toLowerCase() : closeName);
      index = gt + 1;
      continue;
    }

    // 开始标签；`1 < 2` 这种普通小于号按文本处理。
    const nameMatch = /^([A-Za-z_:][^\s/>]*)/.exec(source.slice(lt + 1));
    if (!nameMatch) {
      appendText('<', false);
      index = lt + 1;
      continue;
    }
    const gt = findTagEnd(source, lt);
    if (gt < 0) {
      appendText('<', false);
      index = lt + 1;
      continue;
    }
    let inner = source.slice(lt + 1, gt).trim();
    const selfClosing = /\/\s*$/.test(inner);
    if (selfClosing) inner = inner.replace(/\/\s*$/, '').trim();
    const token = /^([A-Za-z_:][^\s/>]*)/.exec(inner);
    if (!token) {
      appendText('<', false);
      index = lt + 1;
      continue;
    }
    const rawName = token[1];
    const name = isHtml ? rawName.toLowerCase() : rawName;
    const attrs = parseAttributes(inner.slice(rawName.length), isHtml);
    index = gt + 1;
    openElement(name, attrs, selfClosing);

    // script/style 内容可能含 <，按原文读到一个字符串节点里。
    const rawElement = isHtml ? RAW_TEXT_ELEMENTS.has(name) : (name === 'script' || name === 'style');
    if (!selfClosing && rawElement) {
      const raw = readRawElement(source, index, name);
      if (raw.text) appendText(raw.text, true);
      closeTo(name);
      index = raw.next;
    }
  }

  return root;
}

// 解析 XML（保留命名空间前缀与大小写）。
function parseXmlTree(text, options) {
  return parseMarkupTree(text, options, 'xml');
}

// 解析宽松 HTML：标签/属性小写、void 元素、p/li/tr/td 自动闭合。
function parseHtmlTree(text, options) {
  return parseMarkupTree(text, options, 'html');
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// 把反斜杠转义，供动态拼接正则使用。
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 拆分 Markdown 表格行；\| 表示单元格里的竖线。
function splitTableRow(line) {
  let text = String(line == null ? '' : line).trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|')) text = text.slice(0, -1);
  const cells = [];
  let current = '';
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\' && text[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

// 判断 GFM 表格的分隔行，如 | --- | :---: |。
function isTableSeparator(line) {
  const cells = splitTableRow(line);
  if (!cells.length) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell));
}

// 行内 Markdown 渲染：先保护代码片段，转义其余文本，再处理图片/链接/强调。
function renderInlineMarkdown(text) {
  if (!text) return '';
  const codeSpans = [];
  const protectedText = String(text).replace(/(`+)([\s\S]*?)\1/g, (match, ticks, code) => {
    codeSpans.push(`<code>${escapeHtml(code.replace(/^\s+|\s+$/g, ''))}</code>`);
    return `${INLINE_TOKEN}${codeSpans.length - 1}${INLINE_TOKEN}`;
  });
  let output = escapeHtml(protectedText);

  // 图片不直出 <img>，只保留 alt 文本，避免转换结果去加载外部资源。
  output = output.replace(/!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (match, alt) => alt);

  output = output.replace(
    /(?<!!)\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g,
    (match, label, url) => {
      if (!/^(?:https?:|mailto:)/i.test(url)) return label;
      return `<a href="${url}">${label}</a>`;
    }
  );

  output = output.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  output = output.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  output = output.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  output = output.replace(/(?<![\w*])\*([^*\n]+)\*(?![\w*])/g, '<em>$1</em>');
  output = output.replace(/(?<![\w_])_([^_\n]+)_(?![\w_])/g, '<em>$1</em>');

  const tokenPattern = new RegExp(`${INLINE_TOKEN}(\\d+)${INLINE_TOKEN}`, 'g');
  return output.replace(tokenPattern, (match, index) => codeSpans[Number(index)] || '');
}

// Markdown → HTML 片段；不直通原始 HTML，所有文本都先转义。
function markdownToHtml(markdown) {
  const source = stripBom(String(markdown == null ? '' : markdown)).replace(/\r\n?/g, '\n');
  if (!source.trim()) return '';
  const lines = source.split('\n');
  const blocks = [];
  let index = 0;

  function isTableStart(line, at) {
    return line.includes('|') && at + 1 < lines.length && isTableSeparator(lines[at + 1]);
  }

  function isBlockStart(line, at) {
    if (/^\s{0,3}#{1,6}(?:\s|$)/.test(line)) return true;
    if (/^\s{0,3}(?:`{3,}|~{3,})/.test(line)) return true;
    if (/^\s{0,3}>/.test(line)) return true;
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return true;
    if (/^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/.test(line)) return true;
    return isTableStart(line, at);
  }

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    // 围栏代码块
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const fenceChar = marker.charAt(0);
      const lang = fenceMatch[2].replace(/[^\w#+.-]/g, '');
      const closePattern = new RegExp(
        `^\\s{0,3}${escapeRegExp(fenceChar)}{${marker.length},}\\s*$`
      );
      const codeLines = [];
      index += 1;
      while (index < lines.length && !closePattern.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      const className = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      blocks.push(`<pre><code${className}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // ATX 标题
    const headingMatch = /^\s{0,3}(#{1,6})(?:\s+(.*?))?\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = String(headingMatch[2] || '').replace(/\s+#+\s*$/, '').trim();
      blocks.push(`<h${level}>${renderInlineMarkdown(content)}</h${level}>`);
      index += 1;
      continue;
    }

    // 分隔线
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      blocks.push('<hr>');
      index += 1;
      continue;
    }

    // 引用块：递归渲染内部 Markdown。
    if (/^\s{0,3}>/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s{0,3}>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s{0,3}>\s?/, ''));
        index += 1;
      }
      const inner = markdownToHtml(quoteLines.join('\n'));
      if (inner) blocks.push(`<blockquote>\n${inner}\n</blockquote>`);
      continue;
    }

    // 单层列表
    const listMatch = /^\s{0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line);
    if (listMatch) {
      const ordered = /^\d/.test(listMatch[1]);
      const items = [];
      while (index < lines.length) {
        const itemMatch = /^\s{0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(lines[index]);
        if (!itemMatch || /^\d/.test(itemMatch[1]) !== ordered) break;
        let content = itemMatch[2];
        index += 1;
        // 惰性续行：空行或新的块级结构结束当前列表项。
        while (index < lines.length && lines[index].trim()) {
          if (isBlockStart(lines[index], index)) break;
          content += '\n' + lines[index].trim();
          index += 1;
        }
        items.push(content);
      }
      const tag = ordered ? 'ol' : 'ul';
      const body = items.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('\n');
      blocks.push(`<${tag}>\n${body}\n</${tag}>`);
      continue;
    }

    // GFM 表格
    if (isTableStart(line, index)) {
      const header = splitTableRow(line);
      index += 2;
      const rows = [];
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      const width = Math.max(header.length, ...rows.map((row) => row.length));
      const headerCells = [];
      for (let column = 0; column < width; column += 1) {
        headerCells.push(`<th>${renderInlineMarkdown(header[column] || '')}</th>`);
      }
      const bodyRows = rows.map((row) => {
        const cells = [];
        for (let column = 0; column < width; column += 1) {
          cells.push(`<td>${renderInlineMarkdown(row[column] || '')}</td>`);
        }
        return `<tr>${cells.join('')}</tr>`;
      });
      const thead = `<thead>\n<tr>${headerCells.join('')}</tr>\n</thead>`;
      const tbody = bodyRows.length
        ? `\n<tbody>\n${bodyRows.join('\n')}\n</tbody>`
        : '';
      blocks.push(`<table>\n${thead}${tbody}\n</table>`);
      continue;
    }

    // 段落
    const paragraph = [];
    while (index < lines.length) {
      if (!lines[index].trim()) break;
      if (paragraph.length && isBlockStart(lines[index], index)) break;
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(`<p>${renderInlineMarkdown(paragraph.join('\n'))}</p>`);
  }

  return blocks.join('\n');
}

// 收集节点的原始文本（用于 pre/code），保留换行。
function collectRawText(node) {
  if (typeof node === 'string') return node;
  const tag = node.name.toLowerCase();
  if (tag === 'br') return '\n';
  return (node.children || []).map(collectRawText).join('');
}

// 选择足够长的围栏，避免代码内容里的反引号提前结束代码块。
function codeFence(text) {
  const runs = String(text).match(/`+/g) || [];
  let longest = 0;
  for (const run of runs) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

function inlineCode(text) {
  const content = String(text == null ? '' : text).trim();
  if (!content) return '';
  const runs = content.match(/`+/g) || [];
  let longest = 0;
  for (const run of runs) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  const padded = content.startsWith('`') || content.endsWith('`') ? ` ${content} ` : content;
  return `${fence}${padded}${fence}`;
}

// 只允许 http(s)/mailto；去掉控制字符与空白，防止 javascript: 之类伪装。
function normalizeSafeUrl(value) {
  const cleaned = String(value == null ? '' : value)
    .trim()
    .replace(/[\u0000-\u001f\u007f\s]+/g, '');
  return /^(?:https?:|mailto:)/i.test(cleaned) ? cleaned : '';
}

// 递归收集 HTML 表格里的 tr。
function collectTableRows(node) {
  const rows = [];
  function walk(nodes) {
    for (const child of nodes || []) {
      if (typeof child === 'string') continue;
      const tag = child.name.toLowerCase();
      if (tag === 'tr') {
        rows.push(child);
      } else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot' || tag === 'table') {
        walk(child.children);
      }
    }
  }
  walk(node.children);
  return rows;
}

function tableCells(row) {
  return (row.children || []).filter(
    (child) => typeof child === 'object' && (child.name.toLowerCase() === 'td' || child.name.toLowerCase() === 'th')
  );
}

// 整段 Markdown 的空白整理：压缩连续空行、去掉行尾空格。
function tidyMarkdown(value) {
  return String(value)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// HTML → Markdown；脚本样式与 head 直接丢弃。
function htmlToMarkdown(html) {
  const root = parseHtmlTree(html, {});
  const output = renderMarkdownNodes(root.children, { listDepth: 0 });
  return tidyMarkdown(output);
}

function renderMarkdownNodes(nodes, context) {
  let output = '';
  for (const node of nodes || []) output += renderMarkdownNode(node, context);
  return output;
}

function renderMarkdownList(node, context, ordered) {
  const depth = context.listDepth || 0;
  const indent = '  '.repeat(depth);
  const items = (node.children || []).filter(
    (child) => typeof child === 'object' && child.name.toLowerCase() === 'li'
  );
  if (!items.length) return '';
  const lines = [];
  items.forEach((item, index) => {
    const marker = ordered ? `${index + 1}. ` : '- ';
    const content = renderMarkdownNodes(item.children, {
      listDepth: depth + 1,
    }).trim();
    const bodyLines = content ? content.split('\n') : [];
    const first = bodyLines.length ? bodyLines[0] : '';
    lines.push(`${indent}${marker}${first}`);
    for (let lineIndex = 1; lineIndex < bodyLines.length; lineIndex += 1) {
      if (!bodyLines[lineIndex].trim()) continue;
      lines.push(`${indent}  ${bodyLines[lineIndex]}`);
    }
  });
  return `\n\n${lines.join('\n')}\n\n`;
}

function renderMarkdownTable(node, context) {
  const rows = collectTableRows(node);
  if (!rows.length) return renderMarkdownNodes(node.children, context);
  const matrix = rows.map((row) => tableCells(row).map((cell) => (
    renderMarkdownNodes(cell.children, context)
      .replace(/\s+/g, ' ')
      .replace(/\|/g, '\\|')
      .trim()
  )));
  const width = Math.max(...matrix.map((row) => row.length));
  const normalized = matrix.map((row) => {
    const cells = row.slice();
    while (cells.length < width) cells.push('');
    return cells;
  });
  const header = normalized[0];
  const headerLine = `| ${header.join(' | ')} |`;
  const separator = `| ${header.map(() => '---').join(' | ')} |`;
  const bodyLines = normalized.slice(1).map((row) => `| ${row.join(' | ')} |`);
  return `\n\n${[headerLine, separator, ...bodyLines].join('\n')}\n\n`;
}

function renderMarkdownNode(node, context) {
  if (typeof node === 'string') return node.replace(/\s+/g, ' ');
  const tag = node.name.toLowerCase();
  if (MARKDOWN_DROPPED.has(tag)) return '';

  switch (tag) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(tag.charAt(1));
      const content = renderMarkdownNodes(node.children, context).replace(/\s+/g, ' ').trim();
      return content ? `\n\n${'#'.repeat(level)} ${content}\n\n` : '';
    }
    case 'p': {
      const content = renderMarkdownNodes(node.children, context).trim();
      return content ? `\n\n${content}\n\n` : '\n\n';
    }
    case 'br':
      return '\n';
    case 'hr':
      return '\n\n---\n\n';
    case 'strong':
    case 'b': {
      const content = renderMarkdownNodes(node.children, context).trim();
      return content ? `**${content}**` : '';
    }
    case 'em':
    case 'i': {
      const content = renderMarkdownNodes(node.children, context).trim();
      return content ? `*${content}*` : '';
    }
    case 'del':
    case 's':
    case 'strike': {
      const content = renderMarkdownNodes(node.children, context).trim();
      return content ? `~~${content}~~` : '';
    }
    case 'code':
      return inlineCode(collectRawText(node));
    case 'pre': {
      const content = collectRawText(node).replace(/\n+$/, '');
      const fence = codeFence(content);
      return `\n\n${fence}\n${content}\n${fence}\n\n`;
    }
    case 'a': {
      const label = renderMarkdownNodes(node.children, context).trim();
      const href = normalizeSafeUrl(node.attrs && node.attrs.href);
      if (!href) return label;
      return `[${label || href}](${href})`;
    }
    case 'img': {
      const src = String((node.attrs && node.attrs.src) || '').trim();
      const alt = String((node.attrs && node.attrs.alt) || '').trim();
      if (/^(?:data:|https?:)/i.test(src)) return `![](${src})`;
      return alt;
    }
    case 'ul':
      return renderMarkdownList(node, context, false);
    case 'ol':
      return renderMarkdownList(node, context, true);
    case 'blockquote': {
      const inner = renderMarkdownNodes(node.children, context).trim();
      if (!inner) return '';
      const quoted = inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
      return `\n\n${quoted}\n\n`;
    }
    case 'table':
      return renderMarkdownTable(node, context);
    case 'div':
    case 'section':
    case 'article':
    case 'header':
    case 'footer':
    case 'main':
    case 'aside':
    case 'figure':
    case 'figcaption': {
      const content = renderMarkdownNodes(node.children, context).trim();
      return content ? `\n\n${content}\n\n` : '';
    }
    default:
      return renderMarkdownNodes(node.children, context);
  }
}

// 把一行内联节点压成纯文本；列表/表格/代码块等结构由调用方单独处理。
function inlineTextOf(nodes) {
  let output = '';
  for (const node of nodes || []) {
    if (typeof node === 'string') {
      output += node;
      continue;
    }
    const tag = node.name.toLowerCase();
    if (TEXT_DROPPED.has(tag)) continue;
    if (tag === 'img') {
      output += String((node.attrs && node.attrs.alt) || '');
      continue;
    }
    if (tag === 'br') {
      output += ' ';
      continue;
    }
    if (tag === 'ul' || tag === 'ol' || tag === 'table' || tag === 'pre' || tag === 'blockquote') continue;
    output += inlineTextOf(node.children);
  }
  return output.replace(/\s+/g, ' ').trim();
}

// HTML 文本列表（支持一层嵌套）。
function renderTextList(node, depth) {
  const ordered = node.name.toLowerCase() === 'ol';
  const lines = [];
  let number = 1;
  for (const child of node.children || []) {
    if (typeof child !== 'object' || child.name.toLowerCase() !== 'li') continue;
    const own = inlineTextOf(child.children);
    const marker = ordered ? `${number}. ` : '- ';
    lines.push(`${'  '.repeat(depth)}${marker}${own}`.trimEnd());
    number += 1;
    for (const nested of child.children || []) {
      if (typeof nested !== 'object') continue;
      const nestedTag = nested.name.toLowerCase();
      if (nestedTag === 'ul' || nestedTag === 'ol') {
        lines.push(...renderTextList(nested, depth + 1));
      }
    }
  }
  return lines.join('\n');
}

function renderTextTable(node) {
  const rows = collectTableRows(node);
  if (!rows.length) return '';
  const matrix = rows.map((row) => tableCells(row).map((cell) => (
    inlineTextOf(cell.children).replace(/\t/g, ' ')
  )));
  const width = Math.max(...matrix.map((row) => row.length));
  return matrix
    .map((row) => {
      const cells = row.slice();
      while (cells.length < width) cells.push('');
      return cells.join('\t');
    })
    .join('\n');
}

// HTML → 纯文本：块之间空行，列表带符号/序号，表格单元格用制表符。
function htmlToText(html) {
  const root = parseHtmlTree(html, {});

  function collectBlocks(nodes) {
    const blocks = [];
    let inline = '';

    function flush() {
      const value = inline.replace(/\s+/g, ' ').trim();
      inline = '';
      if (value) blocks.push(value);
    }

    function visit(list) {
      for (const node of list || []) {
        if (typeof node === 'string') {
          inline += node;
          continue;
        }
        const tag = node.name.toLowerCase();
        if (TEXT_DROPPED.has(tag)) continue;

        switch (tag) {
          case 'img':
            inline += String((node.attrs && node.attrs.alt) || '');
            continue;
          case 'br':
            inline += ' ';
            continue;
          case 'hr':
            flush();
            blocks.push('---');
            continue;
          case 'pre': {
            flush();
            const raw = collectRawText(node).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
            if (raw) blocks.push(raw);
            continue;
          }
          case 'ul':
          case 'ol': {
            flush();
            const list = renderTextList(node, 0);
            if (list) blocks.push(list);
            continue;
          }
          case 'table': {
            flush();
            const table = renderTextTable(node);
            if (table) blocks.push(table);
            continue;
          }
          case 'blockquote': {
            flush();
            const quoted = collectBlocks(node.children);
            if (quoted.length) blocks.push(quoted.join('\n\n'));
            continue;
          }
          case 'p':
          case 'div':
          case 'section':
          case 'article':
          case 'header':
          case 'footer':
          case 'main':
          case 'aside':
          case 'figure':
          case 'figcaption':
          case 'h1':
          case 'h2':
          case 'h3':
          case 'h4':
          case 'h5':
          case 'h6':
          case 'address':
            flush();
            visit(node.children);
            flush();
            continue;
          default:
            visit(node.children);
            continue;
        }
      }
    }

    visit(nodes);
    flush();
    return blocks;
  }

  const blocks = collectBlocks(root.children);
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

// colspan/rowspan 只保留 1..1000 的整数。
function safeSpanValue(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^\d{1,4}$/.test(text)) return '';
  const number = Number(text);
  return number >= 1 && number <= 1000 ? String(number) : '';
}

// 打印前清洗：标签与属性双白名单，脚本/表单/媒体一律丢弃，img 只留 alt 文本。
function sanitizeHtml(html) {
  const root = parseHtmlTree(html, {});

  function renderSafeNode(node) {
    if (typeof node === 'string') return escapeHtml(node);
    const tag = node.name.toLowerCase();
    const attrs = node.attrs || {};

    if (tag === 'img') return escapeHtml(String(attrs.alt || ''));
    if (SANITIZE_DROPPED.has(tag)) return '';

    const children = (node.children || []).map(renderSafeNode).join('');
    if (!SANITIZE_ALLOWED.has(tag)) return children;

    if (tag === 'a') {
      const href = normalizeSafeUrl(attrs.href);
      if (!href) return children;
      return `<a href="${escapeHtml(href)}">${children}</a>`;
    }
    if (tag === 'td' || tag === 'th') {
      const parts = [];
      const colspan = safeSpanValue(attrs.colspan);
      const rowspan = safeSpanValue(attrs.rowspan);
      if (colspan) parts.push(` colspan="${colspan}"`);
      if (rowspan) parts.push(` rowspan="${rowspan}"`);
      return `<${tag}${parts.join('')}>${children}</${tag}>`;
    }
    if (tag === 'br' || tag === 'hr') return `<${tag}>`;
    return `<${tag}>${children}</${tag}>`;
  }

  return root.children.map(renderSafeNode).join('');
}

module.exports = {
  escapeHtml,
  decodeEntities,
  parseXmlTree,
  parseHtmlTree,
  markdownToHtml,
  htmlToMarkdown,
  htmlToText,
  sanitizeHtml,
};
