// 截图服务测试：文件名、PNG 尺寸解析、重复文件名与二进制转换。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const screenshot = require('../electron/main/services/screenshot.cjs');

// 构造一个只有 PNG 签名与 IHDR 头的最小缓冲区，用于校验尺寸解析。
function pngHeader(width, height) {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

test('截图文件名使用本地时间与秒级时间戳', () => {
  const date = new Date(2026, 10, 23, 14, 32, 31);
  assert.equal(screenshot.shotFileName(date), 'miMoon_2026-11-23_14-32-31.png');
});

test('从 PNG 头读取真实像素尺寸', () => {
  assert.deepEqual(screenshot.pngSize(pngHeader(1920, 1080)), {
    width: 1920,
    height: 1080,
  });
  assert.deepEqual(screenshot.pngSize(pngHeader(3840, 2160)), {
    width: 3840,
    height: 2160,
  });
  assert.equal(screenshot.pngSize(Buffer.alloc(4)), null);
  assert.equal(screenshot.pngSize(Buffer.alloc(24)), null);
});

test('保存截图时同名文件追加序号，不覆盖已有文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-shot-'));
  try {
    const date = new Date(2026, 10, 23, 14, 32, 31);
    const first = screenshot.savePng(Buffer.from('png'), dir, date);
    const second = screenshot.savePng(Buffer.from('png'), dir, date);
    assert.equal(path.basename(first), 'miMoon_2026-11-23_14-32-31.png');
    assert.equal(path.basename(second), 'miMoon_2026-11-23_14-32-31-1.png');
    assert.equal(fs.readFileSync(first, 'utf8'), 'png');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('渲染层传来的二进制统一转成 Buffer', () => {
  const bytes = new Uint8Array([1, 2, 3]);
  assert.deepEqual([...screenshot.toBuffer(bytes)], [1, 2, 3]);
  assert.deepEqual([...screenshot.toBuffer(bytes.buffer)], [1, 2, 3]);
  assert.equal(screenshot.toBuffer(null), null);
  assert.equal(screenshot.toBuffer('text'), null);
});

test('选区矩形取整、夹紧并拒绝过小范围', () => {
  assert.deepEqual(
    screenshot.sanitizeShotRect({ x: 10, y: 20, width: 100, height: 50 }, 1920, 1080),
    { x: 10, y: 20, width: 100, height: 50 }
  );
  assert.deepEqual(
    screenshot.sanitizeShotRect({ x: 1900, y: 1000, width: 100, height: 100 }, 1920, 1080),
    { x: 1900, y: 1000, width: 20, height: 80 }
  );
  assert.deepEqual(
    screenshot.sanitizeShotRect({ x: -20, y: -10, width: 100, height: 60 }, 1920, 1080),
    { x: 0, y: 0, width: 80, height: 50 }
  );
  assert.equal(
    screenshot.sanitizeShotRect({ x: 2000, y: 0, width: 100, height: 100 }, 1920, 1080),
    null
  );
  assert.equal(
    screenshot.sanitizeShotRect({ x: 0, y: 0, width: 3, height: 100 }, 1920, 1080),
    null
  );
  assert.equal(screenshot.sanitizeShotRect(null, 1920, 1080), null);
});

test('高 DPI 下把选区映射到抓屏图片的像素坐标', () => {
  assert.deepEqual(
    screenshot.mapRectToImage({ x: 100, y: 50, width: 200, height: 100 }, 1920, 1080, 3840, 2160),
    { x: 200, y: 100, width: 400, height: 200 }
  );
  assert.deepEqual(
    screenshot.mapRectToImage({ x: 100, y: 50, width: 200, height: 100 }, 1920, 1080, 960, 540),
    { x: 50, y: 25, width: 100, height: 50 }
  );
  assert.deepEqual(
    screenshot.mapRectToImage({ x: 1910, y: 1070, width: 10, height: 10 }, 1920, 1080, 1920, 1080),
    { x: 1910, y: 1070, width: 10, height: 10 }
  );
});
