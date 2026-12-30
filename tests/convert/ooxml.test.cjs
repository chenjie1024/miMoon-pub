// steps-ooxml.cjs 的单元测试：用最小 DOCX/XLSX/PPTX 容器覆盖标题、格式、超链接、
// 表格、列表、共享字符串、日期、布尔、工作表选择、表头去重与幻灯片顺序等分支。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { buildZip, tempFile } = require('../helpers/zip-fixture.cjs');
const {
  steps,
  listXlsxSheets,
} = require('../../electron/main/services/convert/steps-ooxml.cjs');

// 写入临时 ZIP；t.after 负责删除临时目录。
function makeZip(t, entries) {
  const { dir, file } = tempFile(buildZip(entries));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

function makeContext(file, sourceExt, targetExt, options = {}) {
  return {
    input: Buffer.alloc(0),
    sourcePath: file,
    sourceExt,
    targetExt,
    options,
    limits: {},
  };
}

const WORD_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${WORD_NS}>
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>季度报告</w:t></w:r></w:p>
    <w:p>
      <w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>重点</w:t></w:r>
      <w:r><w:t>：</w:t></w:r>
      <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>完成</w:t></w:r>
      <w:hyperlink r:id="rId5"><w:r><w:t>链接</w:t></w:r></w:hyperlink>
      <w:hyperlink r:id="rId6"><w:r><w:t>危险链接</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p><w:pPr><w:pStyle w:val="标题2"/></w:pPr><w:r><w:t>小节</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>第一项</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>第二项</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:trPr><w:tblHeader/></w:trPr>
        <w:tc><w:p><w:r><w:t>名称</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>值</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p><w:p><w:r><w:t>第二行</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:drawing/></w:r><w:r><w:t>末尾</w:t></w:r></w:p>
    <w:sectPr/>
  </w:body>
</w:document>`;

const DOCUMENT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/>
  <Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>
  <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;

function makeDocx(t, { withDocument = true } = {}) {
  const entries = [{ name: '[Content_Types].xml', data: '<Types/>' }];
  if (withDocument) {
    entries.push({ name: 'word/document.xml', data: DOCUMENT_XML, deflate: true });
    entries.push({ name: 'word/_rels/document.xml.rels', data: DOCUMENT_RELS });
  }
  return makeZip(t, entries);
}

const WORKBOOK_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="销售" sheetId="1" r:id="rId1"/>
    <sheet name="汇总" sheetId="2" r:id="rId2"/>
    <sheet name="重复表头" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`;

const SHARED_STRINGS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">
  <si><t>名称</t></si>
  <si><t>数量</t></si>
  <si><r><rPr><b/></rPr><t>富</t></r><r><t>文本</t></r></si>
</sst>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
  <cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs>
</styleSheet>`;

const SHEET1_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>1</v></c>
      <c r="C1" t="inlineStr"><is><t>日期</t></is></c>
      <c r="D1" t="inlineStr"><is><t>启用</t></is></c>
      <c r="E1" t="inlineStr"><is><t>错误</t></is></c>
      <c r="F1" t="inlineStr"><is><t>ISO 日期</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>2</v></c>
      <c r="C2" s="1"><v>43831</v></c>
      <c r="D2" t="b"><v>1</v></c>
      <c r="E2" t="e"><v>#DIV/0!</v></c>
      <c r="F2" t="d"><v>2024-05-06T07:08:09</v></c>
    </row>
    <row r="3">
      <c r="A3" t="str"><v>公式结果</v></c>
      <c r="B3"><v>42</v></c>
      <c r="C3" s="2"><v>43831.5</v></c>
      <c r="D3" t="b"><v>0</v></c>
    </row>
  </sheetData>
</worksheet>`;

const SHEET2_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>汇总项</t></is></c></row>
    <row r="2"><c r="A2"><v>7</v></c></row>
    <row r="4"><c r="A4"><v>9</v></c></row>
  </sheetData>
</worksheet>`;

const SHEET3_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>A</t></is></c>
      <c r="C1" t="inlineStr"><is><t>A</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="str"><v>1</v></c>
      <c r="B2" t="str"><v>2</v></c>
      <c r="C2" t="str"><v>3</v></c>
    </row>
  </sheetData>
</worksheet>`;

function makeXlsx(t, { withWorkbook = true } = {}) {
  const entries = [{ name: '[Content_Types].xml', data: '<Types/>' }];
  if (withWorkbook) {
    entries.push({ name: 'xl/workbook.xml', data: WORKBOOK_XML, deflate: true });
    entries.push({ name: 'xl/_rels/workbook.xml.rels', data: WORKBOOK_RELS });
    entries.push({ name: 'xl/sharedStrings.xml', data: SHARED_STRINGS });
    entries.push({ name: 'xl/styles.xml', data: STYLES_XML });
    entries.push({ name: 'xl/worksheets/sheet1.xml', data: SHEET1_XML });
    entries.push({ name: 'xl/worksheets/sheet2.xml', data: SHEET2_XML });
    entries.push({ name: 'xl/worksheets/sheet3.xml', data: SHEET3_XML });
  }
  return makeZip(t, entries);
}

const PRESENTATION_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId2"/>
    <p:sldId id="257" r:id="rId1"/>
  </p:sldIdLst>
</p:presentation>`;

const PRESENTATION_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`;

const SLIDE2_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:t>第一页标题</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:t>第一段</a:t></a:r></a:p><a:p><a:r><a:t>第二段</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:graphicFrame>
      <a:graphic><a:graphicData><a:tbl>
        <a:tr><a:tc><a:txBody><a:p><a:r><a:t>表格单元格</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
      </a:tbl></a:graphicData></a:graphic>
    </p:graphicFrame>
  </p:spTree></p:cSld>
</p:sld>`;

const SLIDE1_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:t>第二页标题</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp>
      <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:t>说明一</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>`;

function makePptx(t, { withPresentation = true, withSlides = true } = {}) {
  const entries = [{ name: '[Content_Types].xml', data: '<Types/>' }];
  if (withPresentation) {
    entries.push({ name: 'ppt/presentation.xml', data: PRESENTATION_XML, deflate: true });
    entries.push({ name: 'ppt/_rels/presentation.xml.rels', data: PRESENTATION_RELS });
  }
  if (withSlides) {
    entries.push({ name: 'ppt/slides/slide1.xml', data: SLIDE1_XML });
    entries.push({ name: 'ppt/slides/slide2.xml', data: SLIDE2_XML });
  }
  return makeZip(t, entries);
}

test('steps：声明 docx/xlsx/pptx 转换步骤与 listXlsxSheets', () => {
  for (const name of ['docx>html', 'xlsx>html', 'xlsx>csv', 'xlsx>tsv', 'xlsx>json', 'pptx>html']) {
    assert.equal(typeof steps[name], 'function', name);
  }
  assert.equal(typeof listXlsxSheets, 'function');
});

test('docx>html：标题、加粗斜体、下划线、超链接与表格列表', async (t) => {
  const file = makeDocx(t);
  const html = await steps['docx>html'](makeContext(file, 'docx', 'html'));

  assert.ok(html.includes('<h1>季度报告</h1>'), html);
  assert.ok(html.includes('<h2>小节</h2>'), html);
  assert.ok(html.includes('<strong><em>重点</em></strong>'), html);
  assert.ok(html.includes('<u>完成</u>'), html);
  assert.ok(
    html.includes('<a href="https://example.com/a?b=1&amp;c=2">链接</a>'),
    '外链超链接应转成安全 a 标签'
  );
  assert.ok(!html.includes('javascript:'), '非 http(s)/mailto 链接不得输出');
  assert.ok(html.includes('危险链接'), '不安全的超链接应降级为纯文本');
  assert.ok(!/<a href="[^"]*危险链接/.test(html));

  assert.ok(html.includes('<ul>'), html);
  assert.ok(html.includes('<li>第一项</li>'), html);
  assert.ok(html.includes('<li>第二项</li>'), html);

  assert.ok(html.includes('<table>'), html);
  assert.ok(html.includes('<th>名称</th><th>值</th>'), html);
  assert.ok(html.includes('<td>甲<br>第二行</td>'), '单元格内多个段落应合并为一行');
  assert.ok(html.includes('<td>1</td>'), html);

  assert.ok(html.includes('<p>末尾</p>'), '图片 run 应被忽略，只保留文本');
  assert.ok(!html.includes('图片'));
});

test('docx>html：缺少 word/document.xml 时抛中文缺失错误', async (t) => {
  const file = makeDocx(t, { withDocument: false });
  await assert.rejects(
    steps['docx>html'](makeContext(file, 'docx', 'html')),
    (error) => {
      assert.equal(error.code, 'missing-part');
      assert.match(error.message, /word\/document\.xml/);
      return true;
    }
  );
});

test('xlsx>html：共享字符串、内联字符串、数字、布尔、日期、错误与空列补齐', async (t) => {
  const file = makeXlsx(t);
  const html = await steps['xlsx>html'](makeContext(file, 'xlsx', 'html'));

  assert.ok(html.includes('<table>'), html);
  assert.ok(
    html.includes('<tr><th>名称</th><th>数量</th><th>日期</th><th>启用</th><th>错误</th><th>ISO 日期</th></tr>'),
    html
  );
  assert.ok(html.includes('<td>富文本</td><td></td><td>2020-01-01</td><td>TRUE</td>'), '共享字符串与空列 B 应补齐');
  assert.ok(html.includes('<td>#DIV/0!</td>'), html);
  assert.ok(html.includes('<td>2024-05-06T07:08:09</td>'), 't="d" 应原样输出 ISO 日期');
  assert.ok(html.includes('<td>公式结果</td><td>42</td><td>2020-01-01 12:00:00</td><td>FALSE</td>'), '自定义日期格式应带时间');
  assert.ok(!html.includes('&lt;'), '普通文本不应被二次转义');
});

test('xlsx>csv 与 xlsx>tsv：BOM + CRLF，日期换算与空单元格', async (t) => {
  const file = makeXlsx(t);
  const csv = await steps['xlsx>csv'](makeContext(file, 'xlsx', 'csv'));
  assert.equal(
    csv,
    '\uFEFF名称,数量,日期,启用,错误,ISO 日期\r\n'
      + '富文本,,2020-01-01,TRUE,#DIV/0!,2024-05-06T07:08:09\r\n'
      + '公式结果,42,2020-01-01 12:00:00,FALSE,,'
  );

  const tsv = await steps['xlsx>tsv'](makeContext(file, 'xlsx', 'tsv'));
  assert.ok(tsv.startsWith('\uFEFF名称\t数量\t日期\t启用\t错误\tISO 日期\r\n'));
  assert.ok(tsv.includes('富文本\t\t2020-01-01\tTRUE'));
});

test('xlsx：options.sheetIndex 选择工作表，越界抛中文错误', async (t) => {
  const file = makeXlsx(t);

  const second = await steps['xlsx>html'](makeContext(file, 'xlsx', 'html', { sheetIndex: 1 }));
  assert.ok(second.includes('<th>汇总项</th>'), second);
  assert.ok(second.includes('<td>7</td>'), second);
  assert.ok(second.includes('<td>9</td>'), '缺失的行号应被去掉，后续行仍按行号落入表格');
  assert.equal(second.split('<tr>').length - 1, 3, '表头 + 两行数据，不应出现空行');

  const first = await steps['xlsx>html'](makeContext(file, 'xlsx', 'html'));
  assert.ok(first.includes('<th>名称</th>'), '默认应读取第 0 个工作表');

  await assert.rejects(
    steps['xlsx>csv'](makeContext(file, 'xlsx', 'csv', { sheetIndex: 9 })),
    (error) => {
      assert.match(error.message, /工作表序号超出范围/);
      assert.equal(error.code, 'sheet-out-of-range');
      return true;
    }
  );
});

test('xlsx>json：首行做键、空表头与重复表头加后缀、两空格缩进', async (t) => {
  const file = makeXlsx(t);
  const json = await steps['xlsx>json'](makeContext(file, 'xlsx', 'json', { sheetIndex: 2 }));

  assert.deepEqual(JSON.parse(json), [{ A: '1', column2: '2', A_2: '3' }]);
  assert.ok(json.startsWith('[\n  {\n    "A": "1"'), json);

  const main = JSON.parse(await steps['xlsx>json'](makeContext(file, 'xlsx', 'json')));
  assert.deepEqual(main[0], {
    名称: '富文本',
    数量: '',
    日期: '2020-01-01',
    启用: 'TRUE',
    错误: '#DIV/0!',
    'ISO 日期': '2024-05-06T07:08:09',
  });
});

test('listXlsxSheets：按工作簿顺序返回名称，缺工作簿抛中文错误', async (t) => {
  const file = makeXlsx(t);
  assert.deepEqual(await listXlsxSheets(file), [
    { index: 0, name: '销售' },
    { index: 1, name: '汇总' },
    { index: 2, name: '重复表头' },
  ]);

  const empty = makeXlsx(t, { withWorkbook: false });
  await assert.rejects(listXlsxSheets(empty), (error) => {
    assert.equal(error.code, 'missing-part');
    assert.match(error.message, /xl\/workbook\.xml/);
    return true;
  });
});

test('pptx>html：按 sldIdLst 顺序输出，标题占位符作为 h2，跳过表格', async (t) => {
  const file = makePptx(t);
  const html = await steps['pptx>html'](makeContext(file, 'pptx', 'html'));

  assert.equal(html.split('<section class="slide">').length - 1, 2);
  assert.ok(html.includes('<h2>第一页标题</h2>'), html);
  assert.ok(html.includes('<h2>第二页标题</h2>'), html);
  assert.ok(html.includes('<p>第一段</p>'), html);
  assert.ok(html.includes('<p>第二段</p>'), html);
  assert.ok(html.includes('<p>说明一</p>'), html);
  assert.ok(
    html.indexOf('第一页标题') < html.indexOf('第二页标题'),
    '章节顺序必须按 presentation.xml 的 sldIdLst'
  );
  assert.ok(!html.includes('表格单元格'), '表格文本应跳过');
});

test('pptx>html：缺少 presentation.xml 或幻灯片文件时报缺失', async (t) => {
  const missingPresentation = makePptx(t, { withPresentation: false });
  await assert.rejects(
    steps['pptx>html'](makeContext(missingPresentation, 'pptx', 'html')),
    (error) => {
      assert.equal(error.code, 'missing-part');
      assert.match(error.message, /ppt\/presentation\.xml/);
      return true;
    }
  );

  const missingSlides = makePptx(t, { withSlides: false });
  await assert.rejects(
    steps['pptx>html'](makeContext(missingSlides, 'pptx', 'html')),
    (error) => {
      assert.equal(error.code, 'missing-part');
      assert.match(error.message, /slides\/slide2\.xml/);
      return true;
    }
  );
});
