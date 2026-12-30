// 日历上岛日期格式的单元测试。
const test = require('node:test');
const assert = require('node:assert/strict');
const format = require('../../src/shared/calendar-format.js');

test('上岛日期按所选格式输出', () => {
  assert.equal(format.format('2026-11-27', 'iso'), '2026-11-27');
  assert.equal(format.format('2026-11-27', 'slash'), '2026/11/27');
  assert.equal(format.format('2026-11-27', 'md'), '11/27');
  assert.equal(format.format('2026-11-27', 'md-dash'), '11-27');
  assert.equal(format.format('2026-11-27', 'cn'), '11月27日');
  assert.equal(format.format('2026-11-27', 'weekday'), '星期五');
  assert.equal(format.format('2026-11-27', 'weekday-short'), '周五');
  assert.equal(format.format('2026-11-27', 'md-weekday'), '11/27 周五');
});

test('星期文案覆盖周日与非法日期', () => {
  assert.equal(format.format('2026-11-29', 'weekday'), '星期日');
  assert.equal(format.format('2026-11-29', 'weekday-short'), '周日');
  assert.equal(format.format('2026-02-31', 'iso'), '');
  assert.equal(format.format('', 'iso'), '');
});

test('未知格式回落到 MM/dd，宽度与选项表一致', () => {
  assert.equal(format.resolve('nope'), format.DEFAULT_ID);
  assert.equal(format.format('2026-11-27', 'nope'), '11/27');
  assert.equal(format.labelOf('nope'), 'MM/dd');
  for (const item of format.FORMATS) {
    assert.ok(item.width > 0, `${item.id} 应有宽度估算`);
    assert.equal(format.widthOf(item.id), item.width);
  }
  assert.equal(format.FORMATS.length, 8);
});
