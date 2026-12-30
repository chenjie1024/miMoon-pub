// steps-epub.cjs 的单元测试：用最小 EPUB 容器覆盖 spine 顺序、正文清洗、
// 加密检测与缺失部件报错。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { buildZip, tempFile } = require('../helpers/zip-fixture.cjs');
const { steps } = require('../../electron/main/services/convert/steps-epub.cjs');

function makeZip(t, entries) {
  const { dir, file } = tempFile(buildZip(entries));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

function makeContext(file) {
  return {
    input: Buffer.alloc(0),
    sourcePath: file,
    sourceExt: 'epub',
    targetExt: 'html',
    options: {},
    limits: {},
  };
}

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

const OPF_XML = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>测试书</dc:title>
  </metadata>
  <manifest>
    <item id="ch2" href="text/chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

const CHAPTER1_XHTML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章</title><style>p { color: red; }</style></head>
  <body>
    <h1>第一章</h1>
    <p>内容一 &amp; 更多</p>
    <script>alert(1)</script>
    <p><a href="javascript:alert(2)">坏链接</a></p>
    <img src="x.png" alt="插图"/>
  </body>
</html>`;

const CHAPTER2_XHTML = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章</title></head>
  <body><h1>第二章</h1><p>内容二</p></body>
</html>`;

const ENCRYPTION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"/>
</encryption>`;

function makeEpub(t, options = {}) {
  const {
    withContainer = true,
    withOpf = true,
    withChapters = true,
    encrypted = false,
  } = options;
  const entries = [{ name: 'mimetype', data: 'application/epub+zip' }];
  if (withContainer) entries.push({ name: 'META-INF/container.xml', data: CONTAINER_XML });
  if (encrypted) entries.push({ name: 'META-INF/encryption.xml', data: ENCRYPTION_XML });
  if (withOpf) {
    entries.push({ name: 'OEBPS/content.opf', data: OPF_XML, deflate: true });
    entries.push({ name: 'OEBPS/style.css', data: 'p { color: red; }' });
    entries.push({ name: 'OEBPS/nav.xhtml', data: '<html><body><nav>目录</nav></body></html>' });
  }
  if (withChapters) {
    entries.push({ name: 'OEBPS/text/chapter1.xhtml', data: CHAPTER1_XHTML });
    entries.push({ name: 'OEBPS/text/chapter2.xhtml', data: CHAPTER2_XHTML });
  }
  return makeZip(t, entries);
}

test('epub>html：按 spine 顺序输出章节，正文经过清洗', async (t) => {
  const file = makeEpub(t);
  const html = await steps['epub>html'](makeContext(file));

  assert.equal(html.split('<section class="chapter">').length - 1, 2);
  assert.ok(html.includes('<h1>第一章</h1>'), html);
  assert.ok(html.includes('<p>内容一 &amp; 更多</p>'), html);
  assert.ok(html.includes('<p>内容二</p>'), html);
  assert.ok(
    html.indexOf('第一章') < html.indexOf('第二章'),
    '章节顺序必须按 OPF spine，而不是 manifest 顺序'
  );

  // sanitizeHtml：脚本/样式/危险链接/图片都不允许进入输出。
  assert.ok(!html.includes('<script'), html);
  assert.ok(!html.includes('alert'), html);
  assert.ok(!html.includes('<style'), html);
  assert.ok(!html.includes('javascript:'), html);
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('坏链接'), '不安全链接应保留文本');
  assert.ok(html.includes('插图'), '图片应降级为 alt 文本');
  assert.ok(!html.includes('目录'), 'nav 不在 spine 中，不应输出');
  assert.ok(!html.includes('color: red'), 'CSS 不应输出');
});

test('epub>html：存在 encryption.xml 时抛「电子书已加密」', async (t) => {
  const file = makeEpub(t, { encrypted: true });
  await assert.rejects(steps['epub>html'](makeContext(file)), (error) => {
    assert.equal(error.code, 'encrypted');
    assert.match(error.message, /电子书已加密/);
    return true;
  });
});

test('epub>html：缺少 META-INF/container.xml 时抛缺失错误', async (t) => {
  const file = makeEpub(t, { withContainer: false });
  await assert.rejects(steps['epub>html'](makeContext(file)), (error) => {
    assert.equal(error.code, 'missing-part');
    assert.match(error.message, /META-INF\/container\.xml/);
    return true;
  });
});

test('epub>html：container 指向的 OPF 不存在时抛缺失错误', async (t) => {
  const file = makeEpub(t, { withOpf: false });
  await assert.rejects(steps['epub>html'](makeContext(file)), (error) => {
    assert.equal(error.code, 'missing-part');
    assert.match(error.message, /OEBPS\/content\.opf/);
    return true;
  });
});

test('epub>html：spine 中的章节文件不存在时抛缺失错误', async (t) => {
  const file = makeEpub(t, { withChapters: false });
  await assert.rejects(steps['epub>html'](makeContext(file)), (error) => {
    assert.equal(error.code, 'missing-part');
    assert.match(error.message, /chapter1\.xhtml/);
    return true;
  });
});
