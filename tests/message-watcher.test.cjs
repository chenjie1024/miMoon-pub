// 独立消息 ShellHook：必须回到主线程 Application.Run，避免合并宿主后台线程漏闪动。
const test = require('node:test');
const assert = require('node:assert/strict');

const { SCRIPT, parseShellEvent } = require('../electron/main/services/message-watcher.cjs');

test('独立 ShellHook 脚本在主线程启动 Start，而不是 StartBackground', () => {
  assert.match(SCRIPT, /\[MiMoonFlashHook\]::Start\(\)\s*$/);
  assert.doesNotMatch(SCRIPT, /\[MiMoonFlashHook\]::StartBackground\(\)\s*$/);
});

test('ShellHook 输出解析：ready / error / flash', () => {
  assert.deepEqual(parseShellEvent('{"event":"ready"}'), { event: 'ready' });
  assert.deepEqual(parseShellEvent('{"event":"error","message":"boom"}'), {
    event: 'error',
    message: 'boom',
  });
  assert.deepEqual(
    parseShellEvent(
      '{"event":"flash","pid":123,"name":"Weixin","path":"C:\\\\Weixin.exe"}'
    ),
    { event: 'flash', pid: 123, name: 'Weixin', path: 'C:\\Weixin.exe' }
  );
  assert.equal(parseShellEvent('not json'), null);
});
