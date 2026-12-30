// 本地繁简映射：歌词只在显示时转换，原文和缓存不变。
const test = require('node:test');
const assert = require('node:assert/strict');

const han = require('../src/shared/han-script.js');

test('繁转简保留多音字上下文，并转换常见繁体歌词', () => {
  const cases = [
    ['著名', '著名'],
    ['著作', '著作'],
    ['看著', '看着'],
    ['著急', '着急'],
    ['頭髮', '头发'],
    ['發現', '发现'],
    ['後來', '后来'],
    ['麵條', '面条'],
    ['乾淨', '干净'],
    ['乾坤', '乾坤'],
    ['台灣', '台湾'],
    ['颱風', '台风'],
    ['關係', '关系'],
    ['系統', '系统'],
    ['裡面', '里面'],
    ['皇后', '皇后'],
    ['只有', '只有'],
    ['一隻', '一只'],
    ['鐘', '钟'],
    ['鍾', '钟'],
    ['贊', '赞'],
    ['讚', '赞'],
  ];
  for (const [source, expected] of cases) {
    assert.equal(han.toSimplified(source), expected, source);
  }
  assert.equal(
    han.toSimplified('我帶著比身體重的行李 遊入尼羅河底 黃昏淹沒倒影中的桅杆'),
    '我带着比身体重的行李 游入尼罗河底 黄昏淹没倒影中的桅杆'
  );
});

test('简转繁覆盖常见歌词歧义词，跟随原文时完全不动', () => {
  assert.equal(han.toTraditional('头发 发现 后面 面条 关系 系统 时钟 计划'), '頭髮 發現 後面 麵條 關係 系統 時鐘 計劃');
  assert.equal(han.toTraditional('著名 皇后 只有'), '著名 皇后 只有');
  const original = '我帶著比身體重的行李 遊入尼羅河底';
  assert.equal(han.apply(original, 'original'), original);
  assert.equal(han.apply(original, 'simplified'), '我带着比身体重的行李 游入尼罗河底');
  assert.equal(han.apply('我带着比身体重的行李', 'traditional'), '我帶著比身體重的行李');
});

test('转换结果缓存但不会把原文写回', () => {
  const source = '後來 發現 頭髮';
  const first = han.apply(source, 'simplified');
  const second = han.apply(source, 'simplified');
  assert.equal(first, '后来 发现 头发');
  assert.equal(second, first);
  assert.equal(source, '後來 發現 頭髮');
  assert.equal(han.apply('', 'simplified'), '');
  assert.equal(han.apply('abc', 'unknown'), 'abc');
});
