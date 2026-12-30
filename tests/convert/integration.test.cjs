// 文本/数据管线的端到端集成：真实步骤模块 + 服务 + 打印 HTML 包装。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createConvertService } = require('../../electron/main/services/convert/service.cjs');
const steps = require('../../electron/main/services/convert/steps.cjs');
const { buildZip, tempFile } = require('../helpers/zip-fixture.cjs');

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 0x20)]);

function withTempDir(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-integration-'));
  return Promise.resolve()
    .then(() => callback(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }));
}

function makeService(captured) {
  return createConvertService({
    codec: {
      convert: async () => ({ ok: false, error: '本用例不应调用图片编码' }),
      probe: async () => ({ ok: false }),
    },
    pdf: {
      render: async (spec) => {
        captured.push(spec);
        return PDF;
      },
    },
    steps: steps.buildSteps(),
    decodeText: (buffer) => steps.decodeText(buffer),
  });
}

async function runJob(service, payload) {
  let resolveFinal;
  const final = new Promise((resolve) => {
    resolveFinal = resolve;
  });
  const result = await service.start(payload, (state) => {
    if (state.phase !== 'running') resolveFinal(state);
  });
  assert.equal(result.ok, true, result.error);
  return final;
}

function payload(items, extra = {}) {
  return Object.assign(
    {
      mode: 'convert',
      items,
      outputMode: 'source',
      outputDir: '',
      quality: 90,
      maxEdge: 0,
    },
    extra
  );
}

test('Markdown 转 HTML/PDF 走真实步骤与文档模板', async () => {
  await withTempDir(async (dir) => {
    const source = path.join(dir, 'note.md');
    fs.writeFileSync(source, '# 标题\n\n正文 **加粗**。');
    const captured = [];
    const service = makeService(captured);

    const htmlState = await runJob(
      service,
      payload([{ key: 'a', path: source, target: 'html' }])
    );
    assert.equal(htmlState.items[0].status, 'done');
    const html = fs.readFileSync(htmlState.items[0].outputPath, 'utf8');
    assert.match(html, /<h1>标题<\/h1>/);
    assert.match(html, /<strong>加粗<\/strong>/);

    const pdfState = await runJob(
      service,
      payload([{ key: 'b', path: source, target: 'pdf' }])
    );
    assert.equal(pdfState.items[0].status, 'done');
    assert.equal(path.extname(pdfState.items[0].outputPath), '.pdf');
    assert.match(captured[0].html, /<title>note<\/title>/);
    assert.match(captured[0].html, /<h1>标题<\/h1>/);
    assert.equal(captured[0].pageSize, 'A4');
    assert.equal(captured[0].footer, true);
  });
});

test('CSV 与 JSON 双向转换', async () => {
  await withTempDir(async (dir) => {
    const csv = path.join(dir, 'data.csv');
    fs.writeFileSync(csv, 'name,age\n张三,18\n李四,20\n');
    const captured = [];
    const service = makeService(captured);

    const jsonState = await runJob(
      service,
      payload([{ key: 'a', path: csv, target: 'json' }])
    );
    const json = JSON.parse(fs.readFileSync(jsonState.items[0].outputPath, 'utf8'));
    assert.deepEqual(json, [
      { name: '张三', age: '18' },
      { name: '李四', age: '20' },
    ]);

    const jsonSource = path.join(dir, 'data.json');
    fs.writeFileSync(jsonSource, JSON.stringify([{ name: 'A', score: 1 }]));
    const csvState = await runJob(
      service,
      payload([{ key: 'b', path: jsonSource, target: 'csv' }])
    );
    const text = fs.readFileSync(csvState.items[0].outputPath, 'utf8');
    assert.ok(text.startsWith('\uFEFF'));
    assert.match(text, /name,score\r\nA,1/);
  });
});

test('TXT 与 HTML 互转', async () => {
  await withTempDir(async (dir) => {
    const txt = path.join(dir, 'plain.txt');
    fs.writeFileSync(txt, '第一行\n第二行');
    const captured = [];
    const service = makeService(captured);

    const htmlState = await runJob(
      service,
      payload([{ key: 'a', path: txt, target: 'html' }])
    );
    const html = fs.readFileSync(htmlState.items[0].outputPath, 'utf8');
    assert.match(html, /<pre class="plain">第一行\n第二行<\/pre>/);

    const htmlSource = path.join(dir, 'page.html');
    fs.writeFileSync(htmlSource, '<h2>标题</h2><p>正文</p>');
    const mdState = await runJob(
      service,
      payload([{ key: 'b', path: htmlSource, target: 'md' }])
    );
    const markdown = fs.readFileSync(mdState.items[0].outputPath, 'utf8');
    assert.match(markdown, /## 标题/);
    assert.match(markdown, /正文/);
  });
});

test('DOCX 转 Markdown/PDF 走真实 Office 步骤', async () => {
  const docx = tempFile(
    buildZip([
      { name: '[Content_Types].xml', data: '<Types />' },
      {
        name: 'word/document.xml',
        data:
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
          '<w:p><w:pPr><w:pStyle w:val="Heading1" /></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>' +
          '<w:p><w:r><w:rPr><w:b /></w:rPr><w:t>加粗内容</w:t></w:r></w:p>' +
          '</w:body></w:document>',
      },
    ])
  );
  try {
    const captured = [];
    const service = makeService(captured);

    const mdState = await runJob(
      service,
      payload([{ key: 'a', path: docx.file, target: 'md' }])
    );
    assert.equal(mdState.items[0].status, 'done', JSON.stringify(mdState.items[0]));
    const markdown = fs.readFileSync(mdState.items[0].outputPath, 'utf8');
    assert.match(markdown, /# 标题/);
    assert.match(markdown, /\*\*加粗内容\*\*/);

    const pdfState = await runJob(
      service,
      payload([{ key: 'b', path: docx.file, target: 'pdf' }])
    );
    assert.equal(pdfState.items[0].status, 'done', JSON.stringify(pdfState.items[0]));
    assert.match(captured[0].html, /标题/);
    assert.match(captured[0].html, /加粗内容/);
  } finally {
    fs.rmSync(docx.dir, { recursive: true, force: true });
  }
});
