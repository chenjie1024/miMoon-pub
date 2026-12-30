// 快捷键规范化与侧键映射测试：保证设置页写入的字符串能被主进程直接注册。

const test = require('node:test');
const assert = require('node:assert/strict');

const shortcuts = require('../src/shared/shortcuts.js');

test('快捷键按 Ctrl / Alt / Shift / Super 固定顺序规范化', () => {
  assert.equal(shortcuts.normalizeAccelerator('shift+alt+a'), 'Alt+Shift+A');
  assert.equal(shortcuts.normalizeAccelerator('Alt + Shift + A'), 'Alt+Shift+A');
  assert.equal(shortcuts.normalizeAccelerator('control+alt+s'), 'Ctrl+Alt+S');
  assert.equal(shortcuts.normalizeAccelerator('cmdorctrl+f'), 'Ctrl+F');
});

test('功能键与截图键可以不带修饰键，字母必须带修饰键', () => {
  assert.equal(shortcuts.normalizeAccelerator('F1'), 'F1');
  assert.equal(shortcuts.normalizeAccelerator('F24'), 'F24');
  assert.equal(shortcuts.normalizeAccelerator('PrintScreen'), 'PrintScreen');
  assert.equal(shortcuts.normalizeAccelerator('A'), '');
  assert.equal(shortcuts.normalizeAccelerator('Ctrl'), '');
  assert.equal(shortcuts.normalizeAccelerator('Ctrl+A+B'), '');
  assert.equal(shortcuts.normalizeAccelerator(''), '');
  assert.equal(shortcuts.normalizeAccelerator(null), '');
});

test('方向键与标点键可以参与组合', () => {
  assert.equal(shortcuts.normalizeAccelerator('Ctrl+ArrowUp'), 'Ctrl+Up');
  assert.equal(shortcuts.normalizeAccelerator('Alt+minus'), 'Alt+-');
  assert.equal(shortcuts.normalizeAccelerator('Alt+`'), 'Alt+`');
});

test('快捷键展示文本与规范化结果一致', () => {
  assert.equal(shortcuts.describeAccelerator('alt+shift+a'), 'Alt + Shift + A');
  assert.equal(shortcuts.describeAccelerator('F3'), 'F3');
  assert.equal(shortcuts.describeAccelerator(''), '');
});

test('键盘事件生成快捷键', () => {
  assert.equal(shortcuts.acceleratorFromEvent({ ctrlKey: true, code: 'KeyS' }), 'Ctrl+S');
  assert.equal(
    shortcuts.acceleratorFromEvent({ altKey: true, shiftKey: true, code: 'KeyA' }),
    'Alt+Shift+A'
  );
  assert.equal(shortcuts.acceleratorFromEvent({ code: 'F5' }), 'F5');
  assert.equal(shortcuts.acceleratorFromEvent({ code: 'Digit3' }), '');
  assert.equal(shortcuts.acceleratorFromEvent({ ctrlKey: true, code: 'ArrowDown' }), 'Ctrl+Down');
});

test('鼠标侧键标识与展示文本只接受后退与前进', () => {
  assert.equal(shortcuts.normalizeMouseButton('XBUTTON1'), 'xbutton1');
  assert.equal(shortcuts.normalizeMouseButton('xbutton2'), 'xbutton2');
  assert.equal(shortcuts.normalizeMouseButton('middle'), '');
  assert.equal(shortcuts.normalizeMouseButton(null), '');
  assert.equal(shortcuts.mouseButtonLabel('xbutton1'), '鼠标侧键（后退）');
  assert.equal(shortcuts.mouseButtonLabel('xbutton2'), '鼠标侧键（前进）');
  assert.equal(shortcuts.mouseButtonLabel(''), '');
});
