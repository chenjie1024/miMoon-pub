// LRC 解析：时间戳、偏移、多时间戳、纯文本兜底与当前行查找。
const test = require('node:test');
const assert = require('node:assert/strict');

const lyrics = require('../src/shared/lyrics.js');

test('解析基础 LRC、多时间戳并排序', () => {
  const parsed = lyrics.parseLrc(
    '\uFEFF[00:12.50]second\n[00:01.00]first\n[00:05.00][00:08.00]repeat\n'
  );
  assert.equal(parsed.synced, true);
  assert.equal(parsed.rejected, false);
  assert.deepEqual(
    parsed.lines.map((line) => line.text),
    ['first', 'repeat', 'repeat', 'second']
  );
  assert.ok(Math.abs(parsed.lines[0].t - 1) < 1e-9);
  assert.ok(Math.abs(parsed.lines[3].t - 12.5) < 1e-9);
});

test('支持 [mm:ss]、[mm:ss:xx]、逗号小数与文件 offset', () => {
  const parsed = lyrics.parseLrc(
    '[offset:350]\n[00:10]第一句\n[00:20,25]第二句\n[01:02:35]第三句'
  );
  assert.equal(parsed.synced, true);
  assert.ok(Math.abs(parsed.lines[0].t - 9.65) < 1e-9);
  assert.ok(Math.abs(parsed.lines[1].t - 19.9) < 1e-9);
  assert.ok(Math.abs(parsed.lines[2].t - 62) < 1e-9);
});

test('非法时间和元数据行被忽略，正文里的方括号保留', () => {
  const parsed = lyrics.parseLrc(
    '[ti:测试]\n[00:61.00]坏时间\n[00:01.00]唱到[副歌]这里\n[00:02.00]\n'
  );
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].text, '唱到[副歌]这里');
  assert.equal(parsed.lines[1].text, '');
});

test('纯文本不伪造时间轴；parseAny 优先 LRC', () => {
  const plain = lyrics.parsePlain('第一行\n\n第二行\n');
  assert.equal(plain.synced, false);
  assert.deepEqual(plain.lines.map((line) => line.text), ['第一行', '第二行']);
  assert.equal(lyrics.parseAny('[00:01.00]有词').synced, true);
  assert.equal(lyrics.parseAny('只有文本').synced, false);
});

test('findLineIndex 返回最后一条已开始的行，负数和空列表安全', () => {
  const { lines } = lyrics.parseLrc('[00:01.00]a\n[00:05.00]b\n[00:09.00]c');
  assert.equal(lyrics.findLineIndex(lines, 0), -1);
  assert.equal(lyrics.findLineIndex(lines, 4.99), 0);
  assert.equal(lyrics.findLineIndex(lines, 5), 1);
  assert.equal(lyrics.findLineIndex(lines, 100), 2);
  assert.equal(lyrics.findLineIndex([], 1), -1);
  assert.equal(lyrics.findLineIndex(lines, 'x'), -1);
});

test('岛上单行：第一句之前返回空（显示歌名），间奏空行保留上一句', () => {
  const { lines } = lyrics.parseLrc('[00:01.00]a\n[00:05.00]b\n[00:09.00]');
  assert.equal(lyrics.activeLineText(lines, -1), '');
  assert.equal(lyrics.activeLineText(lines, 0.5), '');
  assert.equal(lyrics.activeLineText(lines, 3), 'a');
  assert.equal(lyrics.activeLineText(lines, 6), 'b');
  assert.equal(lyrics.activeLineText(lines, 10), 'b');
  assert.equal(lyrics.activeLineText([], 1), '');
});

test('超限歌词被整体拒绝，偏移被夹在安全范围', () => {
  const huge = 'x'.repeat(1024 * 1024 + 1);
  assert.equal(lyrics.parseLrc(`[00:01.00]${huge}`).rejected, true);
  assert.equal(lyrics.parsePlain(huge).rejected, true);
  assert.equal(lyrics.clampOffset(-99999), -3000);
  assert.equal(lyrics.clampOffset(99999), 3000);
  assert.equal(lyrics.clampOffset('bad'), 0);
});
