// 文件格式探测：魔数优先、扩展名兜底、拒绝加密/旧版/文本二进制。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const detect = require('../../electron/main/services/convert/detect.cjs');
const { buildZip, tempFile } = require('../helpers/zip-fixture.cjs');

function withTempDir(callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-detect-'));
  return Promise.resolve()
    .then(() => callback(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 }));
}

function writeFile(dir, name, bytes, encoding) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes, encoding);
  return file;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const GIF = Buffer.from('GIF89a------', 'ascii');
const BMP = Buffer.from('BM------', 'ascii');
const ICO = Buffer.from([0x00, 0x00, 0x01, 0x00, 0, 0, 0, 0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ', 'ascii'), Buffer.alloc(8)]);
const AVIF = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypavif', 'ascii'), Buffer.alloc(8)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic', 'ascii'), Buffer.alloc(8)]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);

test('图片按魔数识别，扩展名可以纠正', async () => {
  await withTempDir(async (dir) => {
    const png = await detect.detectFormat(writeFile(dir, 'a.png', PNG));
    assert.equal(png.ext, 'png');
    assert.equal(png.error, null);

    const renamed = await detect.detectFormat(writeFile(dir, 'b.png', JPG));
    assert.equal(renamed.ext, 'jpg');

    assert.equal((await detect.detectFormat(writeFile(dir, 'c.gif', GIF))).ext, 'gif');
    assert.equal((await detect.detectFormat(writeFile(dir, 'd.bmp', BMP))).ext, 'bmp');
    assert.equal((await detect.detectFormat(writeFile(dir, 'e.ico', ICO))).ext, 'ico');
    assert.equal((await detect.detectFormat(writeFile(dir, 'f.webp', WEBP))).ext, 'webp');
    assert.equal((await detect.detectFormat(writeFile(dir, 'g.avif', AVIF))).ext, 'avif');
    assert.equal(
      (await detect.detectFormat(writeFile(dir, 'h.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).ext,
      'svg'
    );
  });
});

test('HEIC、PDF、TIFF 给出明确不支持原因', async () => {
  await withTempDir(async (dir) => {
    const heic = await detect.detectFormat(writeFile(dir, 'a.heic', HEIC));
    assert.match(heic.error.message, /HEIC/);

    const pdf = await detect.detectFormat(writeFile(dir, 'a.pdf', '%PDF-1.4\n'));
    assert.match(pdf.error.message, /PDF/);

    const tiff = await detect.detectFormat(
      writeFile(dir, 'a.tiff', Buffer.from([0x49, 0x49, 0x2a, 0x00]))
    );
    assert.match(tiff.error.message, /TIFF/);
  });
});

test('旧版 OLE 文档提示另存为 Office 新格式', async () => {
  await withTempDir(async (dir) => {
    const doc = await detect.detectFormat(writeFile(dir, 'old.doc', OLE));
    assert.equal(doc.kind, 'unsupported');
    assert.match(doc.error.message, /DOCX/);
  });
});

test('文本按扩展名识别，二进制内容被拒绝', async () => {
  await withTempDir(async (dir) => {
    const md = await detect.detectFormat(writeFile(dir, 'note.md', '# hello'));
    assert.equal(md.ext, 'md');
    assert.equal(md.error, null);

    const text = await detect.detectFormat(writeFile(dir, 'log.txt', 'hello'));
    assert.equal(text.ext, 'txt');

    const binary = await detect.detectFormat(
      writeFile(dir, 'fake.txt', Buffer.from([0x68, 0x00, 0x69]))
    );
    assert.equal(binary.error.code, 'not-text');
  });
});

test('扩展名与内容不符时拒绝，而不是当成支持格式', async () => {
  await withTempDir(async (dir) => {
    const fakeDocx = await detect.detectFormat(writeFile(dir, 'fake.docx', 'not a zip'));
    assert.equal(fakeDocx.error.code, 'corrupt');

    const fakePng = await detect.detectFormat(writeFile(dir, 'fake.png', 'not an image'));
    assert.equal(fakePng.error.code, 'decode-failed');

    const unknown = await detect.detectFormat(writeFile(dir, 'a.xyz', 'hello'));
    assert.equal(unknown.kind, 'unsupported');
    assert.match(unknown.error.message, /不支持/);
  });
});

test('ZIP 容器识别 DOCX/EPUB，并拒绝加密包与普通 ZIP', async () => {
  const cases = [
    {
      entries: [
        { name: '[Content_Types].xml', data: '<Types />' },
        { name: 'word/document.xml', data: '<w:document />' },
      ],
      ext: 'docx',
      kind: 'doc',
    },
    {
      entries: [
        { name: 'mimetype', data: 'application/epub+zip' },
        { name: 'META-INF/container.xml', data: '<container />' },
      ],
      ext: 'epub',
      kind: 'ebook',
    },
  ];
  for (const item of cases) {
    const temp = tempFile(buildZip(item.entries));
    try {
      const result = await detect.detectFormat(temp.file);
      assert.equal(result.ext, item.ext);
      assert.equal(result.kind, item.kind);
      assert.equal(result.error, null);
    } finally {
      fs.rmSync(temp.dir, { recursive: true, force: true });
    }
  }

  const encrypted = tempFile(buildZip([{ name: 'EncryptedPackage', data: 'x' }]));
  try {
    const result = await detect.detectFormat(encrypted.file);
    assert.equal(result.error.code, 'encrypted');
    assert.match(result.error.message, /加密/);
  } finally {
    fs.rmSync(encrypted.dir, { recursive: true, force: true });
  }

  const plain = tempFile(buildZip([{ name: 'a.txt', data: 'hello' }]));
  try {
    const result = await detect.detectFormat(plain.file);
    assert.equal(result.error.code, 'unsupported');
  } finally {
    fs.rmSync(plain.dir, { recursive: true, force: true });
  }
});
