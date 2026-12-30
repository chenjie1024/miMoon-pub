// OCR 服务测试：放大倍率、中文空格整理、引擎输出解析、临时文件清理与错误映射。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ocr = require('../electron/main/services/ocr.cjs');

// 构造带 PNG 签名与 IHDR 的缓冲区；服务只按传入尺寸校验，不解析像素内容。
function pngBuffer(width, height) {
  const buffer = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  buffer.write('test', 24, 'utf8');
  return buffer;
}

function marker(payload) {
  return 'MIMOON_OCR ' + JSON.stringify(payload);
}

test('小图放大 3 倍，中等图 2 倍，大图保持原尺寸', () => {
  assert.deepEqual(ocr.ocrTargetSize(600, 400), { width: 1800, height: 1200, scale: 3 });
  assert.deepEqual(ocr.ocrTargetSize(1600, 900), { width: 4800, height: 2700, scale: 3 });
  assert.deepEqual(ocr.ocrTargetSize(1920, 1080), { width: 3840, height: 2160, scale: 2 });
  assert.deepEqual(ocr.ocrTargetSize(3840, 2160), { width: 3840, height: 2160, scale: 1 });
});

test('放大受 20MP 像素与 9000 长边上限约束，超宽图允许缩小', () => {
  // 3000×2000 原本 2 倍是 24MP，按 20MP 回退到 1.8 倍。
  const medium = ocr.ocrTargetSize(3000, 2000);
  assert.equal(medium.scale, 1.8);
  assert.equal(medium.width, 5400);
  assert.equal(medium.height, 3600);

  // 8K 截图超过 20MP，降到 0.78 倍。
  const huge = ocr.ocrTargetSize(7680, 4320);
  assert.equal(huge.scale, 0.78);
  assert.ok(huge.width <= 9000 && huge.height <= 9000);

  // 超长边直接压到 9000 以内。
  const wide = ocr.ocrTargetSize(12000, 600);
  assert.equal(wide.width, 9000);
  assert.equal(wide.height, 450);
});

test('非法尺寸回退 1 倍，40px 边界仍可识别', () => {
  assert.equal(ocr.ocrScale(0, 0), 1);
  assert.equal(ocr.ocrScale(NaN, 100), 1);
  assert.deepEqual(ocr.ocrTargetSize(40, 40), { width: 120, height: 120, scale: 3 });
});

test('中文逐字空格与全角标点被合并，英文单词间空格保留', () => {
  assert.equal(ocr.cleanOcrLine('设 置 里 的 文 字 识 别'), '设置里的文字识别');
  assert.equal(ocr.cleanOcrLine('会 议 纪 要 ： 本 周'), '会议纪要：本周');
  assert.equal(ocr.cleanOcrLine('（ 测 试 ）'), '（测试）');
  assert.equal(ocr.cleanOcrLine('Hello  world  2026'), 'Hello world 2026');
  assert.equal(ocr.cleanOcrLine('OCR 识 别'), 'OCR 识别');
  // 全角标点紧挨数字 / 英文时也不留空格。
  assert.equal(ocr.cleanOcrLine('电 话 ： 1381234S678'), '电话：1381234S678');
  assert.equal(ocr.cleanOcrLine('0 ， 2 ， 1'), '0，2，1');
  assert.equal(ocr.cleanOcrLine('   '), '');
});

test('语言标签映射为可读名称，未知标签回退原值', () => {
  assert.equal(ocr.languageLabel('zh-Hans-CN'), '简体中文');
  assert.equal(ocr.languageLabel('zh-Hant-TW'), '繁体中文');
  assert.equal(ocr.languageLabel('en-US'), '英语');
  assert.equal(ocr.languageLabel('ja-JP'), '日语');
  assert.equal(ocr.languageLabel(''), '自动');
  assert.equal(ocr.languageLabel('xx-YY'), 'xx-YY');
});

test('解析引擎输出：标记行、错误标记、噪声与损坏 JSON', () => {
  const ok = ocr.parseOcrOutput(`progress noise\n${marker({ ok: true, lang: 'zh-Hans-CN', lines: ['a'] })}\n`);
  assert.equal(ok.ok, true);
  assert.equal(ok.payload.lang, 'zh-Hans-CN');

  assert.deepEqual(ocr.parseOcrOutput('MIMOON_OCR_ERR no-language'), {
    ok: false,
    reason: 'no-language',
  });
  assert.deepEqual(ocr.parseOcrOutput('MIMOON_OCR_ERR something-else'), {
    ok: false,
    reason: 'engine',
  });
  assert.deepEqual(ocr.parseOcrOutput('no marker here'), { ok: false, reason: 'engine' });
  assert.deepEqual(ocr.parseOcrOutput('MIMOON_OCR {broken'), { ok: false, reason: 'engine' });
  assert.deepEqual(ocr.parseOcrOutput(marker({ ok: false, reason: 'timeout' })), {
    ok: false,
    reason: 'timeout',
  });
});

test('识别成功时写入并删除临时文件，返回整理后的多行文本', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ocr-test-'));
  const original = pngBuffer(800, 600);
  let receivedPath = '';
  let receivedDir = '';
  let receivedTarget = null;
  try {
    const service = ocr.createOcr({
      platform: 'win32',
      tmpRoot,
      now: (() => {
        let value = 1000;
        return () => {
          value += 25;
          return value;
        };
      })(),
      runScript: async (imagePath, target) => {
        receivedPath = imagePath;
        receivedDir = path.dirname(imagePath);
        receivedTarget = target;
        assert.ok(fs.existsSync(imagePath), '识别时临时图片应存在');
        assert.deepEqual(fs.readFileSync(imagePath), original);
        return {
          code: 0,
          stdout: marker({
            ok: true,
            lang: 'zh-Hans-CN',
            width: target.width,
            height: target.height,
            lines: [
              { text: '设 置 里 的 文 字', x: 300, y: 600, width: 600, height: 150 },
              'Hello  world',
            ],
          }),
          stderr: '',
        };
      },
    });

    const result = await service.recognizePng(original, { width: 800, height: 600 });
    assert.equal(result.ok, true);
    assert.equal(result.text, '设置里的文字\nHello world');
    assert.equal(result.lines, 2);
    assert.deepEqual(result.lineBoxes, [
      { text: '设置里的文字', x: 100, y: 200, width: 200, height: 50 },
    ]);
    assert.equal(result.lang, 'zh-Hans-CN');
    assert.equal(result.langLabel, '简体中文');
    assert.equal(result.durationMs, 25);
    assert.deepEqual(receivedTarget, { width: 2400, height: 1800, scale: 3 });
    assert.ok(receivedDir.startsWith(tmpRoot), '临时目录应位于测试临时根目录下');
    assert.match(path.basename(receivedDir), /^mimoon-ocr-/);
    assert.deepEqual(fs.readdirSync(tmpRoot), []);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('引擎无语言包、超时与异常都会清理临时目录', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ocr-test-'));
  try {
    const noLang = ocr.createOcr({
      platform: 'win32',
      tmpRoot,
      runScript: async () => ({ code: 2, stdout: 'MIMOON_OCR_ERR no-language', stderr: '' }),
    });
    assert.deepEqual(await noLang.recognizePng(pngBuffer(800, 600), { width: 800, height: 600 }), {
      ok: false,
      reason: 'no-language',
    });

    const timeout = ocr.createOcr({
      platform: 'win32',
      tmpRoot,
      runScript: async () => ({ code: 'timeout', stdout: '', stderr: '' }),
    });
    assert.deepEqual(await timeout.recognizePng(pngBuffer(800, 600), { width: 800, height: 600 }), {
      ok: false,
      reason: 'timeout',
    });

    const thrown = ocr.createOcr({
      platform: 'win32',
      tmpRoot,
      runScript: async () => {
        throw new Error('boom');
      },
    });
    assert.deepEqual(await thrown.recognizePng(pngBuffer(800, 600), { width: 800, height: 600 }), {
      ok: false,
      reason: 'engine',
    });

    assert.deepEqual(fs.readdirSync(tmpRoot), []);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('输入校验：空缓冲、尺寸过小 / 过大、非 Windows 与超大文件', async () => {
  const service = ocr.createOcr({ platform: 'win32', runScript: async () => ({ code: 0, stdout: '' }) });
  assert.deepEqual(await service.recognizePng(Buffer.alloc(0), { width: 100, height: 100 }), {
    ok: false,
    reason: 'invalid',
  });
  assert.deepEqual(await service.recognizePng(pngBuffer(39, 200), { width: 39, height: 200 }), {
    ok: false,
    reason: 'too-small',
  });
  assert.deepEqual(await service.recognizePng(pngBuffer(200, 200), { width: 20001, height: 200 }), {
    ok: false,
    reason: 'too-large',
  });
  assert.deepEqual(await service.recognizePng(pngBuffer(0, 0), { width: 0, height: 0 }), {
    ok: false,
    reason: 'invalid',
  });
  const oversized = Buffer.alloc(ocr.MAX_IMAGE_BYTES + 1);
  assert.deepEqual(await service.recognizePng(oversized, { width: 800, height: 600 }), {
    ok: false,
    reason: 'too-large',
  });

  const unsupported = ocr.createOcr({ platform: 'linux', runScript: async () => ({ code: 0, stdout: '' }) });
  assert.deepEqual(
    await unsupported.recognizePng(pngBuffer(800, 600), { width: 800, height: 600 }),
    { ok: false, reason: 'unsupported' }
  );
});

test('引擎只返回空白文字时按 no-text 处理', async () => {
  const service = ocr.createOcr({
    platform: 'win32',
    runScript: async () => ({ code: 0, stdout: marker({ ok: true, lang: 'zh-Hans-CN', lines: ['   ', ''] }) }),
  });
  assert.deepEqual(await service.recognizePng(pngBuffer(800, 600), { width: 800, height: 600 }), {
    ok: false,
    reason: 'no-text',
  });
});

test('abortAll 在没有活动进程时可以安全调用', () => {
  const service = ocr.createOcr({ platform: 'win32' });
  assert.doesNotThrow(() => service.abortAll());
});
