// Explorer 右键菜单：命令构造、注册表参数与 --convert/--user-data 解析。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const explorerMenu = require('../../electron/main/services/explorer-menu.cjs');
const { extractConvertPaths, parseUserDataArg } = require('../../electron/main/services/convert/launch.cjs');
const { uninstallScript } = require('../../electron/main/services/uninstall/script.cjs');

test('打包版命令直接指向 exe，并保留 %1 文件占位', () => {
  const command = explorerMenu.buildCommand({
    exePath: 'C:\\Program Files\\miMoon\\miMoon.exe',
    isPackaged: true,
  });
  assert.equal(
    command,
    '"C:\\Program Files\\miMoon\\miMoon.exe" --convert "%1"'
  );
});

test('开发版命令带 app 路径与开发数据目录', () => {
  const command = explorerMenu.buildCommand({
    exePath: 'C:\\repo\\node_modules\\electron\\dist\\electron.exe',
    appPath: 'C:\\repo\\miMoon',
    isPackaged: false,
    userDataPath: 'C:\\Users\\test\\AppData\\Roaming\\mimoon-dev',
  });
  assert.equal(
    command,
    '"C:\\repo\\node_modules\\electron\\dist\\electron.exe" "C:\\repo\\miMoon" ' +
      '--user-data "C:\\Users\\test\\AppData\\Roaming\\mimoon-dev" --convert "%1"'
  );
});

test('非法路径不会生成命令', () => {
  assert.equal(explorerMenu.buildCommand({ exePath: 'relative.exe', isPackaged: true }), '');
  assert.equal(
    explorerMenu.buildCommand({ exePath: 'C:\\a"b\\miMoon.exe', isPackaged: true }),
    ''
  );
  assert.equal(
    explorerMenu.buildCommand({ exePath: 'C:\\electron.exe', appPath: 'relative', isPackaged: false }),
    ''
  );
});

test('注册表参数：菜单文案、图标、多选与 command', () => {
  const commands = explorerMenu.registryCommands({
    exePath: 'C:\\miMoon\\miMoon.exe',
    isPackaged: true,
    iconPath: 'C:\\miMoon\\miMoon.exe',
  });
  assert.equal(commands.length, 4);
  assert.deepEqual(commands[0].slice(0, 2), ['add', explorerMenu.MENU_KEY]);
  assert.ok(commands[0].includes('用 miMoon 转换'));
  assert.ok(commands[1].includes('"C:\\miMoon\\miMoon.exe",0'));
  assert.ok(commands[2].includes('MultiSelectModel'));
  assert.ok(commands[2].includes('Player'));
  assert.ok(commands[3].includes(explorerMenu.MENU_KEY + '\\command'));
  assert.ok(commands[3].some((arg) => String(arg).includes('--convert "%1"')));
});

test('开发版使用独立注册表键与开发文案', () => {
  assert.equal(explorerMenu.menuKey(false), explorerMenu.DEV_MENU_KEY);
  assert.equal(explorerMenu.menuKey(true), explorerMenu.MENU_KEY);
  assert.notEqual(explorerMenu.DEV_MENU_KEY, explorerMenu.MENU_KEY);
  assert.match(explorerMenu.menuLabel(false), /开发/);
  assert.equal(explorerMenu.menuLabel(true), '用 miMoon 转换');
});

test('解析 --convert 后的文件，遇到下一组参数停止', () => {
  assert.deepEqual(
    extractConvertPaths([
      'electron.exe',
      'C:\\repo\\miMoon',
      '--convert',
      'C:\\a.png',
      'C:\\b b.png',
      '--preview-convert',
      'C:\\ignored.png',
    ]),
    ['C:\\a.png', 'C:\\b b.png']
  );
  assert.deepEqual(extractConvertPaths(['--convert']), []);
  assert.deepEqual(extractConvertPaths(['--quit']), []);
});

test('Electron 重排 second-instance 参数后仍能提取文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-convert-args-'));
  try {
    const file = path.join(dir, 'sample.png');
    fs.writeFileSync(file, 'x');
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir);
    // 实测 Electron 45 的 second-instance argv 会把开关挪到前面，路径挪到最后。
    const args = [
      'electron.exe',
      '--user-data',
      '--convert',
      '--allow-file-access-from-files',
      'C:\\app',
      dataDir,
      file,
    ];
    assert.deepEqual(extractConvertPaths(args), [file]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('解析开发态 --user-data，仅接受绝对路径', () => {
  assert.equal(
    parseUserDataArg(['electron.exe', '--user-data', 'C:\\mimoon-dev']),
    'C:\\mimoon-dev'
  );
  assert.equal(
    parseUserDataArg(['electron.exe', '--user-data=C:\\mimoon-dev']),
    'C:\\mimoon-dev'
  );
  assert.equal(parseUserDataArg(['electron.exe', '--user-data', 'relative']), '');
  assert.equal(parseUserDataArg(['electron.exe']), '');
});

test('卸载脚本会删除资源管理器菜单注册表项', () => {
  const script = uninstallScript();
  assert.match(script, /MIMOON_UNINSTALL_EXPLORER_KEY/);
  assert.match(script, /reg\.exe delete/);
});
