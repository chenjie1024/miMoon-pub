// 快捷应用：配置清洗、大文件夹收纳规则。
const test = require('node:test');
const assert = require('node:assert/strict');
const quickApps = require('../src/shared/quick-apps.js');

function app(index) {
  return {
    id: `app-${index}`,
    name: `应用${index}`,
    path: `C:\\Apps\\app${index}.exe`,
    icon: '',
  };
}

test('2×2 大文件夹超过 4 个应用时用 3 大 + 迷你 2×2 收纳', () => {
  const folder = { id: 'work', name: '工作', size: '2x2', apps: [] };
  for (let i = 1; i <= 6; i += 1) folder.apps.push(app(i));
  const layout = quickApps.slotLayout(folder);
  assert.equal(layout.size, '2x2');
  assert.deepEqual(layout.big.map((item) => item.id), ['app-1', 'app-2', 'app-3']);
  assert.deepEqual(layout.overflow.map((item) => item.id), ['app-4', 'app-5', 'app-6']);
  assert.equal(layout.hidden, 0);
});

test('2×2 收纳超过 7 个应用时记录隐藏数量', () => {
  const apps = Array.from({ length: 9 }, (_, index) => app(index + 1));
  const layout = quickApps.slotLayout({ size: '2x2', apps });
  assert.equal(layout.big.length, 3);
  assert.equal(layout.overflow.length, 4);
  assert.equal(layout.hidden, 2);
});

test('4×2 大文件夹超过 8 个应用时用 7 大 + 迷你 2×2 收纳', () => {
  const apps = Array.from({ length: 10 }, (_, index) => app(index + 1));
  const layout = quickApps.slotLayout({ size: '4x2', apps });
  assert.equal(layout.big.length, 7);
  assert.equal(layout.overflow.length, 3);
  assert.equal(layout.hidden, 0);
});

test('配置清洗限制目录、应用和图标，并保留窗口尺寸', () => {
  const config = quickApps.sanitizeConfig({
    folders: [
      {
        id: ' work ',
        name: ' 工作 ',
        size: '4x2',
        apps: [
          {
            id: 'vscode',
            name: 'VS Code',
            title: '代码工具',
            path: 'C:\\Code.exe',
            icon: 'data:image/png;base64,AAAA',
            iconCustom: true,
            background: 'linear-gradient(135deg, #112233, #445566)',
          },
          { id: 'bad', name: '坏图标', path: 'C:\\Bad.exe', icon: 'javascript:alert(1)' },
          { id: 'settings', name: '设置', path: 'ms-settings:', source: 'system' },
          { id: 'website', name: '任意协议', path: 'https://example.com', source: 'shortcut' },
          { id: 'script', name: '脚本', path: 'C:\\script.cmd', source: 'shortcut' },
        ],
      },
    ],
    window: { width: 999, height: 100, topmost: false },
  });
  assert.equal(config.folders[0].name, '工作');
  assert.equal(config.folders[0].size, '4x2');
  assert.equal(config.folders[0].apps.length, 3);
  assert.equal(config.folders[0].apps[0].icon, 'data:image/png;base64,AAAA');
  assert.equal(config.folders[0].apps[0].title, '代码工具');
  assert.equal(config.folders[0].apps[0].iconCustom, true);
  assert.equal(
    config.folders[0].apps[0].background,
    'linear-gradient(135deg, #112233, #445566)'
  );
  assert.equal(quickApps.appLabel(config.folders[0].apps[0]), '代码工具');
  assert.equal(config.folders[0].apps[1].icon, '');
  assert.equal(config.folders[0].apps[2].source, 'system');
  assert.deepEqual(config.window, { width: 720, height: 260, topmost: false });
  assert.equal(quickApps.totalApps(config), 3);
});

test('自定义背景只允许纯色和安全双色渐变', () => {
  assert.equal(quickApps.sanitizeBackground('#AaBbCc'), '#aabbcc');
  assert.equal(
    quickApps.sanitizeBackground('linear-gradient(135deg, #112233, #445566)'),
    'linear-gradient(135deg, #112233, #445566)'
  );
  assert.equal(quickApps.sanitizeBackground('url(javascript:alert(1))'), '');
});

test('启动目标只允许 Windows 应用路径与受控设置 URI', () => {
  assert.equal(quickApps.launchTarget('C:\\Apps\\Code.exe'), 'C:\\Apps\\Code.exe');
  assert.equal(quickApps.launchTarget('D:/Tools/run.LNK'), 'D:/Tools/run.LNK');
  assert.equal(quickApps.launchTarget('ms-settings:display'), 'ms-settings:display');
  assert.equal(quickApps.launchTarget('https://example.com'), '');
  assert.equal(quickApps.launchTarget('file:///C:/Tools/run.exe'), '');
  assert.equal(quickApps.launchTarget('C:\\Tools\\script.cmd'), '');
  assert.equal(quickApps.launchTarget('\\\\server\\share\\run.exe'), '');
});

test('空配置有默认窗口尺寸', () => {
  const config = quickApps.sanitizeConfig({});
  assert.deepEqual(config.folders, []);
  assert.deepEqual(config.window, { width: 480, height: 520, topmost: true });
});
