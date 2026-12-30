// 打印用 HTML 文档包装：单文件、内联样式、无脚本、不加载任何外部资源。
// 正文先经过 sanitizeHtml 清洗，即使上游 HTML 带 <script> 或外链图片也不会写进打印页；
// CSP 再兜底一次，禁止除内联样式外的一切请求。

const { escapeHtml, sanitizeHtml } = require('./markup.cjs');

const DOCUMENT_CSS = `
:root {
  color-scheme: light;
  --doc-text: #1f2328;
  --doc-muted: #59636e;
  --doc-border: #d0d7de;
  --doc-code-bg: #f6f8fa;
}
* {
  box-sizing: border-box;
}
html,
body {
  margin: 0;
  padding: 0;
}
body {
  background: #ffffff;
  color: var(--doc-text);
  font-family: "Segoe UI", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB",
    "Noto Sans CJK SC", system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.75;
  -webkit-font-smoothing: antialiased;
}
main.doc {
  max-width: 820px;
  margin: 0 auto;
  padding: 32px 28px 48px;
}
h1,
h2,
h3,
h4,
h5,
h6 {
  margin: 1.4em 0 0.6em;
  line-height: 1.35;
  font-weight: 600;
}
h1 {
  font-size: 1.9em;
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--doc-border);
}
h2 {
  font-size: 1.55em;
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--doc-border);
}
h3 {
  font-size: 1.3em;
}
h4 {
  font-size: 1.1em;
}
h5,
h6 {
  font-size: 1em;
  color: var(--doc-muted);
}
p {
  margin: 0.7em 0;
}
ul,
ol {
  margin: 0.7em 0;
  padding-left: 2em;
}
li {
  margin: 0.25em 0;
}
li > ul,
li > ol {
  margin: 0.2em 0;
}
blockquote {
  margin: 1em 0;
  padding: 0.2em 1em;
  color: var(--doc-muted);
  border-left: 4px solid var(--doc-border);
  background: #fafbfc;
}
hr {
  margin: 1.6em 0;
  border: 0;
  border-top: 1px solid var(--doc-border);
}
a {
  color: #0969da;
  text-decoration: underline;
  word-break: break-all;
}
pre {
  margin: 1em 0;
  padding: 12px 14px;
  overflow-x: auto;
  border: 1px solid var(--doc-border);
  border-radius: 6px;
  background: var(--doc-code-bg);
  font-size: 0.9em;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
code {
  padding: 0.15em 0.35em;
  border-radius: 4px;
  background: var(--doc-code-bg);
  font-family: "Cascadia Code", Consolas, "Courier New", monospace;
  font-size: 0.92em;
}
pre code {
  padding: 0;
  background: transparent;
  font-size: inherit;
  white-space: inherit;
}
table {
  width: 100%;
  margin: 1em 0;
  border-collapse: collapse;
  font-size: 0.95em;
}
th,
td {
  padding: 7px 10px;
  border: 1px solid var(--doc-border);
  text-align: left;
  vertical-align: top;
  word-break: break-word;
}
th {
  background: #f6f8fa;
  font-weight: 600;
}
tbody tr:nth-child(even) {
  background: #fbfcfd;
}
img {
  max-width: 100%;
  height: auto;
}
u {
  text-decoration: underline;
}
@page {
  size: A4;
  margin: 18mm 16mm;
}
@media print {
  body {
    font-size: 12pt;
  }
  main.doc {
    max-width: none;
    padding: 0;
  }
  a {
    color: inherit;
    text-decoration: none;
  }
  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    page-break-after: avoid;
    break-after: avoid;
  }
  p {
    orphans: 3;
    widows: 3;
  }
  pre,
  blockquote,
  table,
  tr,
  img {
    page-break-inside: avoid;
    break-inside: avoid;
  }
  thead {
    display: table-header-group;
  }
}
`.trim();

// 生成完整打印文档；title 与正文都按 HTML 规则转义/清洗。
function documentHtml(input) {
  const options = input && typeof input === 'object' ? input : {};
  const title = String(options.title == null ? '' : options.title).trim() || '文档';
  const bodyHtml = sanitizeHtml(options.bodyHtml == null ? '' : options.bodyHtml);
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${DOCUMENT_CSS}</style>`,
    '</head>',
    '<body>',
    `<main class="doc">${bodyHtml}</main>`,
    '</body>',
    '</html>',
  ].join('\n');
}

module.exports = { documentHtml };
