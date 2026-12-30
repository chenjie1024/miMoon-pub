// 录屏面板的“返回/关闭”应退出整个截图会话，不再回落截图主界面。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function openingTag(source, tag) {
  const start = source.indexOf(tag);
  assert.notEqual(start, -1, '找不到 ' + tag);
  return source.slice(start, source.indexOf('>', start));
}

test('录屏面板与录屏列表的关闭事件直接取消整次截图会话', () => {
  const view = fs.readFileSync(path.join(ROOT, 'src/features/capture/CaptureView.js'), 'utf8');
  const recording = openingTag(view, '<recording-view');
  assert.match(recording, /@close="cancel"/);
  assert.doesNotMatch(recording, /@close="closePanel"/);
  const library = openingTag(view, '<recording-library-view');
  assert.match(library, /@close="cancel"/);
  assert.doesNotMatch(library, /@close="closePanel"/);
});

test('录屏列表按 Esc 时也退出整次截图会话', () => {
  const view = fs.readFileSync(path.join(ROOT, 'src/features/capture/CaptureView.js'), 'utf8');
  const start = view.indexOf('function onKeyDown');
  const handler = view.slice(start, view.indexOf('if (textEditor.active) return;', start));
  assert.match(handler, /panel\.value === 'recordings'\) cancel\(\)/);
});
