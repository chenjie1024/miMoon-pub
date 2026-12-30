// markup.cjs / html-doc.cjs 的单元测试：XML/HTML 解析、实体、Markdown/HTML/TXT 互转、清洗与打印文档。
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  escapeHtml,
  decodeEntities,
  parseXmlTree,
  parseHtmlTree,
  markdownToHtml,
  htmlToMarkdown,
  htmlToText,
  sanitizeHtml,
} = require('../../electron/main/services/convert/markup.cjs');
const { documentHtml } = require('../../electron/main/services/convert/html-doc.cjs');

// 深度优先找第一个指定标签名的节点。
function findNode(node, name) {
  for (const child of node.children || []) {
    if (typeof child !== 'object') continue;
    if (child.name === name) return child;
    const found = findNode(child, name);
    if (found) return found;
  }
  return null;
}

// 收集所有指定标签名的节点。
function collectNodes(node, name, result = []) {
  for (const child of node.children || []) {
    if (typeof child !== 'object') continue;
    if (child.name === name) result.push(child);
    collectNodes(child, name, result);
  }
  return result;
}

// 拼接节点下全部文本。
function flattenText(node) {
  if (typeof node === 'string') return node;
  return (node.children || []).map(flattenText).join('');
}

test('escapeHtml：转义五个特殊字符', () => {
  assert.equal(
    escapeHtml(`<a href="x">'&'</a>`),
    '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;'
  );
  assert.equal(escapeHtml(null), '');
});

test('decodeEntities：解码命名实体、十进制与十六进制实体', () => {
  assert.equal(decodeEntities('&amp;&lt;&gt;&quot;&#39;&#x4E2D;&#20013;'), '&<>"\'中中');
  assert.equal(decodeEntities('&nbsp;'), '\u00a0');
  assert.equal(decodeEntities('&unknown; &amp;lt;'), '&unknown; &lt;');
});

test('parseXmlTree：保留命名空间、属性、自闭合、注释与 CDATA', () => {
  const root = parseXmlTree(
    '<?xml version="1.0"?><w:document xmlns:w="urn:w"><w:p w:val="1">a &amp; b<!-- note --><w:r/>x<![CDATA[<raw>]]></w:p></w:document>'
  );
  assert.equal(root.name, '#document');
  assert.equal(root.attrs && typeof root.attrs, 'object');
  const doc = root.children[0];
  assert.equal(doc.name, 'w:document');
  assert.equal(doc.attrs['xmlns:w'], 'urn:w');
  const p = findNode(doc, 'w:p');
  assert.equal(p.attrs['w:val'], '1');
  assert.equal(collectNodes(p, 'w:r').length, 1);
  assert.equal(collectNodes(p, 'w:r')[0].children.length, 0);
  const text = flattenText(p);
  assert.ok(text.includes('a & b'));
  assert.ok(text.includes('<raw>'));
  assert.ok(!text.includes('note'));
});

test('parseXmlTree：嵌套超限抛 xml-too-deep', () => {
  assert.throws(
    () => parseXmlTree('<a><b><c/></b></a>', { maxDepth: 2 }),
    (error) => error.code === 'xml-too-deep' && /XML 过深/.test(error.message)
  );
});

test('parseXmlTree：节点超限抛 xml-too-large', () => {
  assert.throws(
    () => parseXmlTree('<a/><b/>', { maxNodes: 1 }),
    (error) => error.code === 'xml-too-large' && /XML 过大/.test(error.message)
  );
});

test('parseHtmlTree：小写标签、void 元素与 p/li 自动闭合', () => {
  const root = parseHtmlTree('<DIV><P onclick="X()">one<P>two<BR><img src="a.png"><ul><li>a<li>b</ul></DIV>');
  const div = root.children[0];
  assert.equal(div.name, 'div');
  const paragraphs = collectNodes(div, 'p');
  assert.equal(paragraphs.length, 2);
  assert.equal(paragraphs[0].attrs.onclick, 'X()');
  const br = findNode(div, 'br');
  assert.ok(br);
  assert.equal(br.children.length, 0);
  assert.equal(findNode(div, 'img').attrs.src, 'a.png');
  const items = collectNodes(div, 'li');
  assert.equal(items.length, 2);
  assert.equal(flattenText(items[0]), 'a');
  assert.equal(flattenText(items[1]), 'b');
});

test('parseHtmlTree：script/style 原文不解析为子标签', () => {
  const root = parseHtmlTree('<script>if (a < b) { run(); }</script><style>.x { color: red; }</style>');
  const script = root.children.find((child) => typeof child === 'object' && child.name === 'script');
  assert.ok(flattenText(script).includes('a < b'));
  const style = root.children.find((child) => typeof child === 'object' && child.name === 'style');
  assert.ok(flattenText(style).includes('color: red'));
});

test('markdownToHtml：标题、强调、删除线、行内代码与链接', () => {
  const html = markdownToHtml(
    '# 标题\n\n普通 **粗体**、*斜体*、~~删除~~ 与 `<x>`，[链接](https://example.com/?a=1&b=2)。'
  );
  assert.ok(html.includes('<h1>标题</h1>'));
  assert.ok(html.includes('<p>'));
  assert.ok(html.includes('<strong>粗体</strong>'));
  assert.ok(html.includes('<em>斜体</em>'));
  assert.ok(html.includes('<s>删除</s>'));
  assert.ok(html.includes('<code>&lt;x&gt;</code>'));
  assert.ok(html.includes('<a href="https://example.com/?a=1&amp;b=2">链接</a>'));
});

test('markdownToHtml：不直通原始 HTML，危险链接与图片只留文本', () => {
  const html = markdownToHtml('<script>alert(1)</script>\n\n[坏](javascript:alert(1)) ![图](https://a.com/x.png)');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<a '));
  assert.ok(html.includes('坏'));
  assert.ok(html.includes('图'));
  assert.ok(!html.includes('<img'));
});

test('markdownToHtml：围栏代码块转义内容并保留语言', () => {
  const html = markdownToHtml('```js\n<script>alert(1)</script>\n```');
  assert.ok(html.includes('<pre><code class="language-js">'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
});

test('markdownToHtml：列表、引用、分隔线与 GFM 表格', () => {
  const html = markdownToHtml(
    '- 一\n- 二\n\n1. 甲\n2. 乙\n\n> 引用\n\n---\n\n| h1 | h2 |\n| --- | --- |\n| a | b |'
  );
  assert.ok(html.includes('<ul>\n<li>一</li>\n<li>二</li>\n</ul>'));
  assert.ok(html.includes('<ol>\n<li>甲</li>\n<li>乙</li>\n</ol>'));
  assert.ok(html.includes('<blockquote>'));
  assert.ok(html.includes('引用'));
  assert.ok(html.includes('<hr>'));
  assert.ok(html.includes('<th>h1</th><th>h2</th>'));
  assert.ok(html.includes('<td>a</td><td>b</td>'));
});

test('htmlToMarkdown：标题、强调、代码、链接与图片', () => {
  const markdown = htmlToMarkdown(
    '<h2>标题</h2><p><strong>粗</strong> <em>斜</em> <code>x</code><br><a href="https://a.com">链</a> <a href="javascript:alert(1)">坏</a></p><img src="https://a.com/x.png" alt="远程"><img src="file:///c:/x" alt="本地">'
  );
  assert.ok(markdown.includes('## 标题'));
  assert.ok(markdown.includes('**粗**'));
  assert.ok(markdown.includes('*斜*'));
  assert.ok(markdown.includes('`x`'));
  assert.ok(markdown.includes('[链](https://a.com)'));
  assert.ok(!markdown.includes('javascript:'));
  assert.ok(markdown.includes('坏'));
  assert.ok(markdown.includes('![](https://a.com/x.png)'));
  assert.ok(markdown.includes('本地'));
  assert.ok(!markdown.includes('file://'));
});

test('htmlToMarkdown：pre、列表、引用、表格与脚本丢弃', () => {
  const markdown = htmlToMarkdown(
    '<pre><code>const a = 1;\nconst b = 2;</code></pre><ul><li>一</li><li>二</li></ul><ol><li>甲</li></ol><blockquote>引用</blockquote><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table><script>alert(1)</script>'
  );
  assert.ok(markdown.includes('```\nconst a = 1;\nconst b = 2;\n```'));
  assert.ok(markdown.includes('- 一'));
  assert.ok(markdown.includes('1. 甲'));
  assert.ok(markdown.includes('> 引用'));
  assert.ok(markdown.includes('| A | B |'));
  assert.ok(markdown.includes('| --- | --- |'));
  assert.ok(markdown.includes('| 1 | 2 |'));
  assert.ok(!markdown.includes('alert(1)'));
});

test('htmlToText：块间空行、列表符号、表格制表符与脚本样式丢弃', () => {
  const text = htmlToText(
    '<h1>标题</h1><p>第一段 &amp; 内容</p><ul><li>一</li><li>二</li></ul><ol><li>甲</li></ol><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table><script>bad()</script><style>.x{}</style>'
  );
  assert.ok(text.includes('标题\n\n第一段 & 内容'));
  assert.ok(text.includes('- 一'));
  assert.ok(text.includes('1. 甲'));
  assert.ok(text.includes('A\tB'));
  assert.ok(text.includes('1\t2'));
  assert.ok(!text.includes('bad()'));
  assert.ok(!text.includes('.x{}'));
  assert.ok(!/\n{3,}/.test(`${text}\n`));
});

test('sanitizeHtml：移除脚本、事件属性、危险链接与媒体标签', () => {
  const html = sanitizeHtml(
    '<p onclick="steal()">ok<script>alert(1)</script><img src="https://e/x.png" alt="图片"><a href="javascript:alert(1)">坏</a><a href="javascript&#58;alert(1)">坏2</a><a href="data:text/html,<b>x</b>">坏3</a><a href="https://ok.example/a?b=1&amp;c=2">好</a><iframe src="x"></iframe><video></video><form><input></form></p>'
  );
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('onclick'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('data:text/html'));
  assert.ok(!html.includes('<iframe'));
  assert.ok(!html.includes('<video'));
  assert.ok(!html.includes('<form'));
  assert.ok(!html.includes('<input'));
  assert.ok(html.includes('图片'));
  assert.ok(html.includes('坏'));
  assert.ok(html.includes('<a href="https://ok.example/a?b=1&amp;c=2">好</a>'));
});

test('sanitizeHtml：保留单元格 colspan/rowspan，未知标签只留文本', () => {
  const html = sanitizeHtml(
    '<table><tr><td colspan="2" rowspan="3" style="color:red" onclick="x">A &amp; B</td><th colspan="abc">H</th></tr></table><h7>自定义</h7><u>下划线</u>'
  );
  assert.ok(html.includes('<td colspan="2" rowspan="3">A &amp; B</td>'));
  assert.ok(html.includes('<th>H</th>'));
  assert.ok(html.includes('自定义'));
  assert.ok(html.includes('<u>下划线</u>'));
  assert.ok(!html.includes('style='));
  assert.ok(!html.includes('onclick'));
});

test('documentHtml：完整文档、CSP、标题转义且清洗后无脚本无外链资源', () => {
  const html = documentHtml({
    title: '<报告>',
    bodyHtml:
      '<h1>标题</h1><p>正文</p><script>alert(1)</script><img src="https://evil.example/x.png" alt="图"><link rel="stylesheet" href="https://evil.example/a.css"><a href="javascript:alert(1)">坏</a><a href="https://example.com">好</a>',
  });
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(html.includes('content="default-src \'none\'; style-src \'unsafe-inline\'"'));
  assert.ok(html.includes('<title>&lt;报告&gt;</title>'));
  assert.ok(html.includes('<h1>标题</h1>'));
  assert.ok(html.includes('<p>正文</p>'));
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<link'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('evil.example'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(!html.includes('@import'));
  assert.ok(!html.includes('url('));
  assert.ok(html.includes('好'));
});
