// 自动避让窗口选择器：EnumWindows 行解析、窗口过滤与 desktopCapturer source 对齐。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseWindowRows,
  buildWindowChoices,
} = require('../electron/main/services/exe-picker-windows.cjs');

function windowRow(overrides = {}) {
  return {
    hwnd: '101',
    pid: 2000,
    title: 'Visual Studio Code',
    className: 'Chrome_WidgetWin_1',
    path: 'C:\\Tools\\VSCode\\Code.exe',
    width: 1200,
    height: 800,
    maximized: false,
    minimized: false,
    toolWindow: false,
    appWindow: true,
    hasOwner: false,
    ...overrides,
  };
}

test('parseWindowRows：按 EnumWindows 的 14 列字段解析并丢弃非法行', () => {
  const fields = [
    '0101',
    '2000',
    'Visual Studio Code',
    'Chrome_WidgetWin_1',
    'C:\\Tools\\VSCode\\Code.exe',
    '-10',
    '20',
    '1200',
    '800',
    '1',
    '0',
    '0',
    '1',
    '0',
  ];
  const raw = [
    fields.join('\t'),
    ['bad-hwnd', '2000', 'x', 'c', 'C:\\a.exe', '0', '0', '1', '1', '0', '0', '0', '0', '0'].join('\t'),
    ['102', '0', 'x', 'c', 'C:\\a.exe', '0', '0', '1', '1', '0', '0', '0', '0', '0'].join('\t'),
    ['103', '2001', '', 'c', 'C:\\a.exe', '0', '0', '1', '1', '0', '0', '0', '0', '0'].join('\t'),
    'not enough columns',
  ].join('\r\n');

  assert.deepEqual(parseWindowRows(raw), [
    {
      hwnd: '0101',
      pid: 2000,
      title: 'Visual Studio Code',
      className: 'Chrome_WidgetWin_1',
      path: 'C:\\Tools\\VSCode\\Code.exe',
      width: 1200,
      height: 800,
      maximized: true,
      minimized: false,
      toolWindow: false,
      appWindow: true,
      hasOwner: false,
    },
  ]);
  assert.deepEqual(parseWindowRows(''), []);
});

test('buildWindowChoices：过滤壳层与工具窗，按 HWND 对齐缩略图并兜底按标题匹配', () => {
  const rows = [
    windowRow({ hwnd: '0101' }),
    windowRow({ hwnd: '102', pid: 9999, title: 'miMoon', path: 'C:\\App\\miMoon.exe' }),
    windowRow({
      hwnd: '103',
      title: '设置',
      className: 'ApplicationFrameWindow',
      path: 'C:\\Windows\\System32\\ApplicationFrameHost.exe',
    }),
    windowRow({ hwnd: '104', title: '浮层', toolWindow: true, appWindow: false }),
    windowRow({ hwnd: '105', title: '工具窗', toolWindow: true, appWindow: true }),
    windowRow({ hwnd: '106', title: '带 owner 的浮窗', hasOwner: true, appWindow: false }),
    windowRow({ hwnd: '107', title: '非 exe', path: 'C:\\Tools\\readme.txt' }),
    windowRow({ hwnd: '108', title: '无路径', path: '' }),
    windowRow({
      hwnd: '109',
      title: '聊天窗口',
      path: 'C:\\Apps\\Weird Name!.exe',
      maximized: true,
      minimized: true,
    }),
    windowRow({ hwnd: '110', title: '同名窗口 A', path: 'C:\\A\\Same.exe' }),
    windowRow({ hwnd: '111', title: '同名窗口 B', path: 'C:\\B\\Same.exe' }),
  ];
  const sources = [
    {
      id: 'window:101:7',
      name: 'Code 编辑器',
      thumb: 'data:image/jpeg;base64,AAA',
      appIcon: 'data:image/png;base64,BBB',
    },
    { id: 'window:109:0', name: '聊天窗口', thumb: '', appIcon: '' },
    { id: 'window:999:0', name: '同名窗口 B', thumb: 'data:image/jpeg;base64,CCC', appIcon: '' },
  ];

  const choices = buildWindowChoices(rows, sources, 9999);
  assert.deepEqual(
    choices.map((choice) => choice.id),
    ['0101', '105', '109', '110', '111']
  );
  assert.deepEqual(choices[0], {
    id: '0101',
    title: 'Visual Studio Code',
    path: 'C:\\Tools\\VSCode\\Code.exe',
    name: 'Code',
    process: 'code',
    className: 'Chrome_WidgetWin_1',
    width: 1200,
    height: 800,
    maximized: false,
    minimized: false,
    thumb: 'data:image/jpeg;base64,AAA',
    icon: 'data:image/png;base64,BBB',
  });
  assert.equal(choices[1].title, '工具窗');
  assert.equal(choices[1].thumb, '');
  assert.equal(choices[2].name, 'Weird Name!');
  assert.equal(choices[2].process, 'weird name');
  assert.equal(choices[2].maximized, true);
  assert.equal(choices[2].minimized, true);

  // 110 的同名 source 已被前一个窗口按 HWND 用掉；111 才能拿到按标题兜底的 source。
  assert.equal(choices[3].thumb, '');
  assert.equal(choices[4].thumb, 'data:image/jpeg;base64,CCC');
  assert.equal(choices[4].name, 'Same');
  assert.equal(choices[4].process, 'same');
});
