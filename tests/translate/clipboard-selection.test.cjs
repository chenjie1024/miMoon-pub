// 剪贴板选区兜底测试：成功、超时、复制失败和异常都必须还原原剪贴板。
const test = require('node:test');
const assert = require('node:assert/strict');

const { readClipboardSelection } = require('../../electron/main/services/clipboard-selection.cjs');

function clipboardFixture(initial, formats = ['text/plain']) {
  let text = initial;
  const writes = [];
  return {
    availableFormats: () => [...formats],
    readText: () => text,
    writeText: (value) => {
      text = String(value);
      writes.push(text);
    },
    setText: (value) => {
      text = value;
    },
    get text() {
      return text;
    },
    writes,
  };
}

function virtualClock() {
  let time = 0;
  return {
    now: () => time,
    schedule: (callback, delay) => {
      time += delay;
      callback();
    },
  };
}

test('存在图片等非文本格式时不触碰剪贴板', async () => {
  const clipboard = clipboardFixture('原文本', ['text/plain', 'image/png']);
  let copyCalls = 0;
  const result = await readClipboardSelection({
    clipboard,
    reader: {
      copy: async () => {
        copyCalls += 1;
        return { ok: true };
      },
    },
  });
  assert.equal(result, null);
  assert.equal(copyCalls, 0);
  assert.equal(clipboard.text, '原文本');
  assert.deepEqual(clipboard.writes, []);
});

test('复制成功后返回选区文本并恢复原文本', async () => {
  const clipboard = clipboardFixture('原文本');
  const clock = virtualClock();
  const result = await readClipboardSelection({
    clipboard,
    reader: {
      copy: async () => {
        clipboard.setText('选中的文本');
        return { ok: true };
      },
    },
    ...clock,
  });
  assert.deepEqual(result, { ok: true, text: '选中的文本', rect: null });
  assert.equal(clipboard.text, '原文本');
  assert.deepEqual(clipboard.writes, ['原文本']);
});

test('原来剪贴板为空或等待超时时都恢复为空文本', async () => {
  const clipboard = clipboardFixture('');
  const clock = virtualClock();
  const timedOut = await readClipboardSelection({
    clipboard,
    reader: {
      copy: async () => {
        clipboard.setText('');
        return { ok: true };
      },
    },
    timeoutMs: 90,
    pollMs: 45,
    ...clock,
  });
  assert.equal(timedOut, null);
  assert.equal(clipboard.text, '');
  assert.deepEqual(clipboard.writes, ['']);
});

test('复制失败或抛异常时也会还原复制前读取到的内容', async () => {
  const failedClipboard = clipboardFixture('原文本');
  const failed = await readClipboardSelection({
    clipboard: failedClipboard,
    reader: {
      copy: async () => {
        failedClipboard.setText('半途写入');
        return { ok: false };
      },
    },
  });
  assert.equal(failed, null);
  assert.equal(failedClipboard.text, '原文本');

  const thrownClipboard = clipboardFixture('原文本');
  await assert.rejects(
    readClipboardSelection({
      clipboard: thrownClipboard,
      reader: {
        copy: async () => {
          thrownClipboard.setText('半途写入');
          throw new Error('copy failed');
        },
      },
    }),
    /copy failed/
  );
  assert.equal(thrownClipboard.text, '原文本');
});
