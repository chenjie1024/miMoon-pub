// 物理键 → 键帽短标签：按物理键显示，Shift 不改变字母/数字，未知键不显示键帽。

const test = require('node:test');
const assert = require('node:assert/strict');
const { labelForVirtualKey, labelForKeyPulse } = require('../electron/main/services/key-labels.cjs');

test('字母、数字、空格与功能键映射为短标签', () => {
  assert.equal(labelForVirtualKey(0x41), 'A');
  assert.equal(labelForVirtualKey(0x4b), 'K');
  assert.equal(labelForVirtualKey(0x5a), 'Z');
  assert.equal(labelForVirtualKey(0x30), '0');
  assert.equal(labelForVirtualKey(0x39), '9');
  assert.equal(labelForVirtualKey(0x60), '0');
  assert.equal(labelForVirtualKey(0x69), '9');
  assert.equal(labelForVirtualKey(0x20), 'Space');
  assert.equal(labelForVirtualKey(0x0d), '↵');
  assert.equal(labelForVirtualKey(0x08), '⌫');
  assert.equal(labelForVirtualKey(0x09), 'Tab');
  assert.equal(labelForVirtualKey(0x1b), 'Esc');
  assert.equal(labelForVirtualKey(0x25), '←');
  assert.equal(labelForVirtualKey(0x28), '↓');
  assert.equal(labelForVirtualKey(0x70), 'F1');
  assert.equal(labelForVirtualKey(0x7b), 'F12');
  assert.equal(labelForVirtualKey(0xba), ';');
  assert.equal(labelForVirtualKey(0xdc), '\\');
});

test('未知键返回 null，不生成键帽', () => {
  assert.equal(labelForVirtualKey(0), null);
  assert.equal(labelForVirtualKey(0x99), null);
  assert.equal(labelForVirtualKey('x'), null);
});

test('两种键帽共用一个组合键标签，同时保留空格、标点和未知键行为', () => {
  assert.equal(labelForKeyPulse({ vkCode: 0x53, modifierMask: 5 }), 'Ctrl + Shift + S');
  assert.equal(labelForKeyPulse({ vkCode: 0x20, modifierMask: 15 }), 'Ctrl + Alt + Shift + Win + Space');
  assert.equal(labelForKeyPulse({ vkCode: 0x6b, modifierMask: 1 }), 'Ctrl + +');
  assert.equal(labelForKeyPulse({ vkCode: 0x53 }), 'S');
  assert.equal(labelForKeyPulse({ vkCode: 0x99, modifierMask: 1 }), null);
});
