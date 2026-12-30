// 全局键盘钩子的输出解析：动画模式只报按键/空格；键帽模式额外带物理键值。

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseKeyLine } = require('../electron/main/services/keyboard-watcher.cjs');

test('键盘钩子区分普通按键、空格与键帽模式下的物理键值', () => {
  assert.deepEqual(parseKeyLine('KEY'), { space: false, vkCode: null });
  assert.deepEqual(parseKeyLine('KEY SPACE'), { space: true, vkCode: null });
  assert.deepEqual(parseKeyLine('KEY 65'), { space: false, vkCode: 65 });
  assert.deepEqual(parseKeyLine('KEY 32'), { space: true, vkCode: 32 });
  assert.deepEqual(parseKeyLine('  KEY 48  '), { space: false, vkCode: 48 });
  assert.equal(parseKeyLine('HOVER {}'), null);
  assert.equal(parseKeyLine('KEY 0x41'), null);
  assert.equal(parseKeyLine('KEY 999999'), null);
  assert.equal(parseKeyLine(''), null);
});

test('键盘事件独立携带当下按住的修饰键，松开后恢复单键', () => {
  assert.deepEqual(parseKeyLine('KEY 83 5'), { space: false, vkCode: 83, modifierMask: 5 });
  assert.deepEqual(parseKeyLine('KEY 32 15'), { space: true, vkCode: 32, modifierMask: 15 });
  assert.deepEqual(parseKeyLine('KEY 83'), { space: false, vkCode: 83 });
  assert.equal(parseKeyLine('KEY 83 16'), null);
  assert.equal(parseKeyLine('KEY 83 -1'), null);
});
