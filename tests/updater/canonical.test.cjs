const test = require('node:test');
const assert = require('node:assert/strict');
const { canonicalJson } = require('../../electron/main/services/updater/canonical.cjs');

test('canonical：键序不影响结果', () => {
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalJson({ a: 2, b: 1 }), '{"a":2,"b":1}');
});

test('canonical：嵌套对象、数组与中文保持一致', () => {
  const value = { z: [{ b: 2, a: 1 }], notes: '新增：安装与更新', ok: true, none: null };
  assert.equal(
    canonicalJson(value),
    '{"none":null,"notes":"新增：安装与更新","ok":true,"z":[{"a":1,"b":2}]}'
  );
});

test('canonical：拒绝 undefined 和非有限数字', () => {
  assert.throws(() => canonicalJson({ a: undefined }));
  assert.throws(() => canonicalJson({ a: Number.NaN }));
});
