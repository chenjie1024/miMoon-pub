const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, valid, compare, isNewer } = require('../../electron/main/services/updater/semver.cjs');

test('semver：严格三段的解析与比较', () => {
  assert.deepEqual(parse('0.2.1'), [0, 2, 1]);
  assert.equal(valid('1.2.3'), true);
  assert.equal(valid('1.2'), false);
  assert.equal(valid('v1.2.3'), false);
  assert.equal(valid('1.2.3-beta.1'), false);
  assert.equal(compare('0.2.1', '0.2.0'), 1);
  assert.equal(compare('0.2.0', '0.2.0'), 0);
  assert.equal(compare('0.10.0', '0.9.9'), 1);
  assert.equal(compare('0.2.0', '0.2.1'), -1);
  assert.equal(compare('abc', '0.2.0'), null);
  assert.equal(isNewer('0.2.1', '0.2.0'), true);
  assert.equal(isNewer('0.2.0', '0.2.0'), false);
});
