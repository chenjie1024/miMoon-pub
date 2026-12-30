// 任务栏身份测试：开发态补建带应用图标的开始菜单快捷方式，并清掉抢占 AUMID 的旧快捷方式。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  APP_USER_MODEL_ID,
  DEV_SHORTCUT_NAME,
  hasAppIcon,
  isHijackingShortcut,
  planTaskbarShortcuts,
  ensureDevTaskbarShortcut,
} = require('../electron/main/services/taskbar-identity.cjs');

const ELECTRON = 'C:\\repo\\node_modules\\electron\\dist\\electron.exe';
const APP_ICON = 'C:\\repo\\electron\\assets\\app-icon.ico';
const INSTALLED = 'C:\\Users\\dev\\AppData\\Local\\Programs\\miMoon\\miMoon.exe';
const PROGRAMS = 'C:\\Start Menu\\Programs';
const DEV_PATH = path.join(PROGRAMS, DEV_SHORTCUT_NAME);

// 模拟 Electron 的 shell 快捷方式读写：直接用 JSON 文件代替 .lnk。
function fakeShell(options = {}) {
  return {
    readShortcutLink(linkPath) {
      if (options.failRead) throw new Error('not a shortcut');
      return JSON.parse(fs.readFileSync(linkPath, 'utf8'));
    },
    writeShortcutLink(linkPath, operation, detail) {
      fs.writeFileSync(linkPath, JSON.stringify({ ...detail, operation }));
      return true;
    },
  };
}

// 建立一个临时「开始菜单 Programs」目录，测试结束统一清理。
function withPrograms(seed) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-taskbar-'));
  for (const [name, detail] of Object.entries(seed || {})) {
    fs.writeFileSync(
      path.join(directory, name),
      typeof detail === 'string' ? detail : JSON.stringify(detail)
    );
  }
  return directory;
}

function plan(shortcuts, rootDir = 'C:\\repo') {
  return planTaskbarShortcuts({
    shortcuts: shortcuts.map(([name, detail]) => ({ path: path.join(PROGRAMS, name), detail })),
    electronPath: ELECTRON,
    iconPath: APP_ICON,
    devShortcutPath: DEV_PATH,
    rootDir,
  });
}

test('Electron.lnk（同 AUMID、指向 electron.exe、无图标）被判定为抢占任务栏图标', () => {
  const hijack = isHijackingShortcut({
    linkPath: path.join(PROGRAMS, 'Electron.lnk'),
    detail: { target: ELECTRON, args: '', icon: '', appUserModelId: APP_USER_MODEL_ID },
    electronPath: ELECTRON,
    iconPath: APP_ICON,
  });
  assert.equal(hijack, true);
});

test('已安装的 miMoon.lnk 不参与清理', () => {
  const hijack = isHijackingShortcut({
    linkPath: path.join(PROGRAMS, 'miMoon.lnk'),
    detail: { target: INSTALLED, icon: INSTALLED, appUserModelId: APP_USER_MODEL_ID },
    electronPath: ELECTRON,
    iconPath: APP_ICON,
  });
  assert.equal(hijack, false);
});

test('其他 AUMID 的 Electron 快捷方式不参与清理', () => {
  const hijack = isHijackingShortcut({
    linkPath: path.join(PROGRAMS, 'Electron.lnk'),
    detail: { target: ELECTRON, icon: '', appUserModelId: 'electron.app.Electron' },
    electronPath: ELECTRON,
    iconPath: APP_ICON,
  });
  assert.equal(hijack, false);
});

test('带应用图标的开发快捷方式不会被清理', () => {
  const hijack = isHijackingShortcut({
    linkPath: DEV_PATH,
    detail: {
      target: ELECTRON,
      args: '"C:\\repo"',
      icon: APP_ICON,
      appUserModelId: APP_USER_MODEL_ID,
    },
    electronPath: ELECTRON,
    iconPath: APP_ICON,
  });
  assert.equal(hijack, false);
  assert.equal(hasAppIcon({ icon: APP_ICON.toUpperCase() }, APP_ICON), true);
});

test('只有抢占项时：清理它，并补建带应用图标的开发快捷方式', () => {
  const result = plan([
    ['Electron.lnk', { target: ELECTRON, icon: '', appUserModelId: APP_USER_MODEL_ID }],
    ['Other.lnk', { target: 'C:\\other.exe', icon: 'C:\\other.exe', appUserModelId: 'other.app' }],
  ]);

  assert.deepEqual(result.remove, [path.join(PROGRAMS, 'Electron.lnk')]);
  assert.equal(result.write.path, DEV_PATH);
  assert.equal(result.write.detail.target, ELECTRON);
  assert.equal(result.write.detail.args, '"C:\\repo"');
  assert.equal(result.write.detail.icon, APP_ICON);
  assert.equal(result.write.detail.appUserModelId, APP_USER_MODEL_ID);
});

test('已安装版快捷方式带图标时：只清理抢占项，不再多塞开发快捷方式', () => {
  const result = plan([
    ['Electron.lnk', { target: ELECTRON, icon: '', appUserModelId: APP_USER_MODEL_ID }],
    ['miMoon.lnk', { target: INSTALLED, icon: INSTALLED, appUserModelId: APP_USER_MODEL_ID }],
  ]);

  assert.deepEqual(result.remove, [path.join(PROGRAMS, 'Electron.lnk')]);
  assert.equal(result.write, null);
});

test('已有自己的开发快捷方式时每次都重写（仓库可能搬过家）', () => {
  const result = planTaskbarShortcuts({
    shortcuts: [
      {
        path: DEV_PATH,
        detail: {
          target: ELECTRON,
          args: '"C:\\old"',
          icon: APP_ICON,
          appUserModelId: APP_USER_MODEL_ID,
        },
      },
    ],
    electronPath: ELECTRON,
    iconPath: APP_ICON,
    devShortcutPath: DEV_PATH,
    rootDir: 'C:\\repo',
  });

  assert.equal(result.write.path, DEV_PATH);
  assert.equal(result.write.detail.args, '"C:\\repo"');
});

test('启动时在开始菜单目录里删除抢占项并补建开发快捷方式', () => {
  const directory = withPrograms({
    'Electron.lnk': { target: ELECTRON, args: '', icon: '', appUserModelId: APP_USER_MODEL_ID },
  });
  try {
    const summary = ensureDevTaskbarShortcut({
      app: { getPath: () => directory },
      shell: fakeShell(),
      rootDir: 'C:\\repo',
      iconPath: APP_ICON,
      electronPath: ELECTRON,
      programsDir: directory,
    });

    assert.equal(summary.written, true);
    assert.equal(summary.removed.length, 1);
    assert.equal(fs.existsSync(path.join(directory, 'Electron.lnk')), false);

    const written = JSON.parse(fs.readFileSync(path.join(directory, DEV_SHORTCUT_NAME), 'utf8'));
    assert.equal(written.icon, APP_ICON);
    assert.equal(written.operation, 'create');
    assert.equal(written.appUserModelId, APP_USER_MODEL_ID);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('已安装版快捷方式和抢占项同时存在时只删抢占项，不新增开始菜单项', () => {
  const directory = withPrograms({
    'Electron.lnk': { target: ELECTRON, args: '', icon: '', appUserModelId: APP_USER_MODEL_ID },
    'miMoon.lnk': { target: INSTALLED, icon: INSTALLED, appUserModelId: APP_USER_MODEL_ID },
  });
  try {
    const summary = ensureDevTaskbarShortcut({
      app: { getPath: () => directory },
      shell: fakeShell(),
      rootDir: 'C:\\repo',
      iconPath: APP_ICON,
      electronPath: ELECTRON,
      programsDir: directory,
    });

    assert.equal(summary.removed.length, 1);
    assert.equal(summary.written, false);
    assert.equal(fs.existsSync(path.join(directory, 'Electron.lnk')), false);
    assert.equal(fs.existsSync(path.join(directory, 'miMoon.lnk')), true);
    assert.equal(fs.existsSync(path.join(directory, DEV_SHORTCUT_NAME)), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('再次启动时更新已有开发快捷方式而不是新建', () => {
  const directory = withPrograms({
    [DEV_SHORTCUT_NAME]: {
      target: ELECTRON,
      args: '"C:\\old"',
      icon: APP_ICON,
      appUserModelId: APP_USER_MODEL_ID,
    },
  });
  try {
    const summary = ensureDevTaskbarShortcut({
      app: { getPath: () => directory },
      shell: fakeShell(),
      rootDir: 'C:\\repo',
      iconPath: APP_ICON,
      electronPath: ELECTRON,
      programsDir: directory,
    });

    assert.equal(summary.written, true);
    assert.equal(summary.removed.length, 0);
    const written = JSON.parse(fs.readFileSync(path.join(directory, DEV_SHORTCUT_NAME), 'utf8'));
    assert.equal(written.operation, 'update');
    assert.equal(written.args, '"C:\\repo"');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('快捷方式读不出来时不报错、也不误删', () => {
  const directory = withPrograms({ 'Broken.lnk': 'not a shortcut' });
  try {
    const summary = ensureDevTaskbarShortcut({
      app: { getPath: () => directory },
      shell: fakeShell({ failRead: true }),
      rootDir: 'C:\\repo',
      iconPath: APP_ICON,
      electronPath: ELECTRON,
      programsDir: directory,
    });

    assert.equal(summary.removed.length, 0);
    assert.equal(fs.existsSync(path.join(directory, 'Broken.lnk')), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('开始菜单目录不存在时安静返回', () => {
  const summary = ensureDevTaskbarShortcut({
    app: { getPath: () => 'C:\\missing' },
    shell: fakeShell(),
    rootDir: 'C:\\repo',
    iconPath: APP_ICON,
    electronPath: ELECTRON,
    programsDir: 'C:\\definitely-missing-directory\\Programs',
  });

  assert.equal(summary.written, false);
  assert.equal(summary.removed.length, 0);
  assert.ok(summary.error.length > 0);
});
