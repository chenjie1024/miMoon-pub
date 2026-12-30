// 应用搜索：开始菜单快捷方式、运行中程序、排序与白名单打开。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  searchApps,
  collectShortcutApps,
  collectSystemApps,
  createAppSearch,
} = require('../electron/main/services/app-search.cjs');

test('应用搜索按名称优先排序，并支持中文与路径匹配', () => {
  const apps = [
    { id: 'a', name: '微信', path: 'C:\\Apps\\Weixin.exe' },
    { id: 'b', name: '微信输入法', path: 'C:\\Apps\\WeChatInput.exe' },
    { id: 'c', name: 'Visual Studio Code', path: 'C:\\Apps\\Code.exe' },
  ];
  assert.deepEqual(
    searchApps(apps, '微信').map((app) => app.id),
    ['a', 'b']
  );
  assert.deepEqual(
    searchApps(apps, 'code').map((app) => app.id),
    ['c']
  );
  assert.equal(searchApps(apps, '').length, 0);
});

test('系统设置优先于同名快捷方式，并支持 cmd 别名', () => {
  const apps = [
    {
      id: 'sogou',
      name: '设置',
      path: 'C:\\Start Menu\\搜狗输入法\\设置.lnk',
      source: 'shortcut',
      description: '快捷方式 · 搜狗输入法',
    },
    {
      id: 'system-settings',
      name: '设置',
      path: 'ms-settings:',
      source: 'system',
      description: 'Windows 系统设置',
    },
    {
      id: 'system-cmd',
      name: '命令提示符',
      path: 'C:\\Windows\\System32\\cmd.exe',
      source: 'system',
      aliases: ['cmd'],
      description: 'Windows 命令提示符',
    },
  ];
  assert.deepEqual(
    searchApps(apps, '设置').map((app) => app.id),
    ['system-settings', 'sogou']
  );
  assert.deepEqual(
    searchApps(apps, 'cmd').map((app) => app.id),
    ['system-cmd']
  );
});

test('系统应用目录包含设置、cmd 和计算器', () => {
  const apps = collectSystemApps();
  const settings = apps.find((app) => app.id === 'system:settings');
  assert.equal(settings && settings.path, 'ms-settings:');
  assert.equal(settings && settings.source, 'system');
  assert.ok(apps.some((app) => app.id === 'system:cmd'));
  assert.ok(apps.some((app) => app.id === 'system:calculator'));
});

test('系统应用目录回退到用户 App Execution Alias，System32 优先', () => {
  const systemDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-sys-'));
  const aliasDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-alias-'));
  try {
    fs.writeFileSync(path.join(systemDir, 'notepad.exe'), '');
    fs.writeFileSync(path.join(aliasDir, 'mspaint.exe'), '');
    fs.writeFileSync(path.join(aliasDir, 'notepad.exe'), '');
    const apps = collectSystemApps({ systemDir, aliasDir });
    const paint = apps.find((app) => app.id === 'system:paint');
    assert.equal(paint && paint.path, path.join(aliasDir, 'mspaint.exe'));
    assert.equal(paint && paint.alias, true);
    const notepad = apps.find((app) => app.id === 'system:notepad');
    assert.equal(notepad && notepad.path, path.join(systemDir, 'notepad.exe'));
    assert.equal(notepad && notepad.alias, false);
    assert.ok(apps.some((app) => app.id === 'system:settings'));
  } finally {
    fs.rmSync(systemDir, { recursive: true, force: true });
    fs.rmSync(aliasDir, { recursive: true, force: true });
  }
});

test('中文连写查询命中应用名，但不误伤同前缀应用', () => {
  const apps = [
    {
      id: 'paint',
      name: '画图',
      path: 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\mspaint.exe',
      source: 'system',
    },
    { id: 'paint3d', name: '画图 3D', path: 'C:\\Apps\\Paint3D.exe', source: 'shortcut' },
    {
      id: 'task',
      name: '任务管理器',
      path: 'C:\\Windows\\System32\\Taskmgr.exe',
      source: 'system',
    },
  ];
  assert.deepEqual(searchApps(apps, '画图应用').map((app) => app.id), ['paint']);
  assert.deepEqual(searchApps(apps, '打开画图').map((app) => app.id), ['paint']);
  assert.deepEqual(searchApps(apps, '画图').map((app) => app.id), ['paint', 'paint3d']);
  assert.deepEqual(searchApps(apps, '任务清单').map((app) => app.id), []);
});

test('文件资源管理器从 Windows 根目录登记', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-winroot-'));
  const systemDir = path.join(root, 'System32');
  try {
    fs.mkdirSync(systemDir);
    fs.writeFileSync(path.join(root, 'explorer.exe'), '');
    const apps = collectSystemApps({ systemDir, aliasDir: '' });
    const explorer = apps.find((app) => app.id === 'system:explorer');
    assert.equal(explorer && explorer.path, path.join(root, 'explorer.exe'));
    assert.equal(explorer && explorer.alias, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('带「打开」前缀且省略名称前缀时仍能命中', () => {
  const apps = [
    {
      id: 'explorer',
      name: '文件资源管理器',
      path: 'C:\\Windows\\explorer.exe',
      source: 'system',
      aliases: ['文件资源管理器', '资源管理器', 'explorer', '此电脑'],
    },
  ];
  assert.deepEqual(searchApps(apps, '打开资源管理器').map((app) => app.id), ['explorer']);
  assert.deepEqual(searchApps(apps, '打开 资源管理器').map((app) => app.id), ['explorer']);
  assert.deepEqual(searchApps(apps, '打开任务清单').map((app) => app.id), []);
});

test('快捷方式扫描跳过卸载项并去重', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-apps-'));
  try {
    fs.mkdirSync(path.join(dir, '工作'));
    fs.writeFileSync(path.join(dir, '微信.lnk'), '');
    fs.writeFileSync(path.join(dir, '工作', 'VS Code.lnk'), '');
    fs.writeFileSync(path.join(dir, '工作', 'VS Code 副本.lnk'), '');
    fs.writeFileSync(path.join(dir, '卸载微信.lnk'), '');
    const apps = collectShortcutApps([dir]);
    assert.deepEqual(
      apps.map((app) => app.name).sort(),
      ['VS Code', 'VS Code 副本', '微信'].sort()
    );
    assert.ok(apps.every((app) => /\.lnk$/i.test(app.path)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('应用服务只打开目录内应用，并支持运行中程序补充', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-app-search-'));
  try {
    fs.writeFileSync(path.join(dir, '微信.lnk'), '');
    const opened = [];
    const external = [];
    const service = createAppSearch({
      roots: [dir],
      listRunning: async () => [
        { path: 'C:\\Apps\\Weixin.exe', process: 'Weixin', title: '微信', system: false },
      ],
      openPath: async (target) => {
        opened.push(target);
        return '';
      },
      openExternal: async (target) => {
        external.push(target);
      },
    });
    await service.ensureLoaded();
    const results = service.search('微信');
    assert.equal(results.length, 1);
    assert.equal(results[0].name, '微信');
    assert.equal(results[0].source, 'shortcut');
    assert.deepEqual(await service.open(results[0].id), { ok: true });
    assert.equal(opened.length, 1);
    const settings = service.search('设置').find((app) => app.source === 'system');
    assert.ok(settings);
    assert.deepEqual(await service.open(settings.id), { ok: true });
    assert.deepEqual(external, ['ms-settings:']);
    assert.deepEqual(await service.open('lnk:not-registered'), {
      ok: false,
      error: '应用不在搜索目录中',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
