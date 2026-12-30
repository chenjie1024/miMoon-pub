// 合并 Windows 辅助进程：脚本拼接顺序与多路输出分派。

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildHelperScript, dispatchHelperLine } = require('../electron/main/services/windows-helper.cjs');
const { buildSetup, parseKeyLine } = require('../electron/main/services/keyboard-watcher.cjs');

function collector() {
  const events = [];
  return {
    events,
    handlers: {
      onForeground: (info) => events.push(['foreground', info]),
      onMouse: (button, phase) => events.push(['mouse', button, phase]),
      onHover: (hit) => events.push(['hover', hit]),
      onPointer: (event) => events.push(['pointer', event]),
      onKey: (payload) => events.push(['key', payload]),
      onFlash: (payload) => events.push(['flash', payload]),
      onWindow: (payload) => events.push(['window', payload]),
      onShellReady: () => events.push(['shell-ready']),
      onShellError: (detail) => events.push(['shell-error', detail]),
    },
  };
}

test('合并脚本包含三段能力，且主循环排在最后', () => {
  const script = buildHelperScript();
  const mouse = script.indexOf('MiMoonMouseHook');
  const keyboard = script.indexOf('MiMoonKeyboardHook');
  const shell = script.indexOf('MiMoonFlashHook');
  const loop = script.indexOf('while ($true) {');
  assert.ok(mouse > 0);
  assert.ok(keyboard > mouse, '键盘钩子排在前台 setup 之后');
  assert.ok(shell > keyboard, '消息 ShellHook 排在键盘钩子之后');
  assert.ok(loop > shell, '前台轮询主循环最后启动');
  assert.match(script, /MiMoonFlashHook\]::StartBackground/);
  assert.match(script, /\$appPid/);
});

test('键盘片段不再自带保活循环，也不会在失败时退出进程', () => {
  const setup = buildSetup(true);
  assert.doesNotMatch(setup, /while \(\$true\)/);
  assert.doesNotMatch(setup, /exit 0/);
  assert.match(setup, /KEY hook failed/);
});

test('键盘 / ShellHook 只在对应开关开启时编进脚本', () => {
  // 两个都关：只留前台轮询 + 鼠标钩子，不加载 WinForms，也不装全局键盘钩子。
  const minimal = buildHelperScript({ keyboard: false, shell: false });
  assert.match(minimal, /MiMoonMouseHook/);
  assert.doesNotMatch(minimal, /MiMoonKeyboardHook/);
  assert.doesNotMatch(minimal, /MiMoonFlashHook/);
  assert.doesNotMatch(minimal, /System\.Windows\.Forms/);
  assert.match(minimal, /while \(\$true\)/);

  const full = buildHelperScript({ keyboard: true, shell: true });
  assert.match(full, /MiMoonKeyboardHook/);
  assert.match(full, /MiMoonFlashHook/);
});

test('按键与键帽：KEY 行解析后交给 onKey', () => {
  const { events, handlers } = collector();
  assert.equal(dispatchHelperLine('KEY 65', handlers), 'key');
  assert.equal(dispatchHelperLine('KEY 32', handlers), 'key');
  assert.deepEqual(events, [
    ['key', { space: false, vkCode: 65 }],
    ['key', { space: true, vkCode: 32 }],
  ]);
  assert.deepEqual(parseKeyLine('KEY 0'), null);
});

test('前台 / hover / 鼠标事件复用原有分派', () => {
  const { events, handlers } = collector();
  dispatchHelperLine('MOUSE xbutton1 down', handlers);
  dispatchHelperLine('MOUSE left down 120 240', handlers);
  dispatchHelperLine('MOUSE wheel', handlers);
  dispatchHelperLine('HOVER {"x":1,"y":2,"width":3,"height":4}', handlers);
  dispatchHelperLine('{"name":"Code","path":"C:\\\\Code.exe","title":"main"}', handlers);
  assert.deepEqual(events[0], ['mouse', 'xbutton1', 'down']);
  assert.deepEqual(events[1], ['pointer', { type: 'left', phase: 'down', x: 120, y: 240 }]);
  assert.deepEqual(events[2], ['pointer', { type: 'wheel' }]);
  assert.deepEqual(events[3], ['hover', { x: 1, y: 2, width: 3, height: 4 }]);
  assert.equal(events[4][0], 'foreground');
  assert.equal(events[4][1].name, 'Code');
});

test('消息 ShellHook 事件：ready / error / flash / 后台小窗', () => {
  const { events, handlers } = collector();
  dispatchHelperLine('{"event":"ready"}', handlers);
  dispatchHelperLine('{"event":"error","message":"register shell hook failed"}', handlers);
  dispatchHelperLine('{"event":"flash","pid":123,"name":"Feishu","path":"C:\\\\feishu.exe"}', handlers);
  dispatchHelperLine(
    '{"event":"window","kind":"created","pid":456,"name":"Weixin","path":"C:\\\\Weixin.exe","width":380,"height":120}',
    handlers
  );
  assert.deepEqual(events, [
    ['shell-ready'],
    ['shell-error', 'register shell hook failed'],
    ['flash', { event: 'flash', pid: 123, name: 'Feishu', path: 'C:\\feishu.exe' }],
    [
      'window',
      {
        event: 'window',
        kind: 'created',
        pid: 456,
        name: 'Weixin',
        path: 'C:\\Weixin.exe',
        width: 380,
        height: 120,
      },
    ],
  ]);
});

test('诊断行与畸形输入不会抛错', () => {
  const { events, handlers } = collector();
  assert.equal(dispatchHelperLine('KEY hook failed', handlers), 'diagnostic');
  assert.equal(dispatchHelperLine('MOUSE hook failed', handlers), 'diagnostic');
  assert.equal(dispatchHelperLine('', handlers), '');
  assert.equal(dispatchHelperLine(null, handlers), '');
  assert.doesNotThrow(() => dispatchHelperLine('{"event":"flash","pid":oops}', handlers));
  assert.equal(events.length, 0);
});
