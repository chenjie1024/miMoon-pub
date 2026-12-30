// 应用图标兜底：纯色背景 + 首字母/首字。
const test = require('node:test');
const assert = require('node:assert/strict');
const appIcon = require('../src/shared/app-icon-fallback.js');

test('无图标时中文取首字，英文取首字母', () => {
  assert.equal(appIcon.fallbackText('微信'), '微');
  assert.equal(appIcon.fallbackText('飞书'), '飞');
  assert.equal(appIcon.fallbackText('vs code'), 'V');
  assert.equal(appIcon.fallbackText('DBX'), 'D');
  assert.equal(appIcon.fallbackText(''), '?');
});

test('兜底背景是稳定纯色，不使用渐变', () => {
  const first = appIcon.fallbackBackground('C:\\Apps\\Weixin.exe');
  const second = appIcon.fallbackBackground('C:\\Apps\\Weixin.exe');
  assert.equal(first, second);
  assert.match(first, /^hsl\(\d+ 52% 46%\)$/);
  assert.equal(first.includes('gradient'), false);
  assert.deepEqual(appIcon.fallbackStyle('微信', 'C:\\Apps\\Weixin.exe'), {
    background: first,
    color: '#fff',
  });
});
