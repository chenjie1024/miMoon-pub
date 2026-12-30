const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  createUpdater,
  resolveInstallContext,
} = require('../../electron/main/services/updater/index.cjs');

// 在临时目录里造一棵 AppData，避免测试碰到本机真实的安装记录与更新状态。
function withTempAppData(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ctx-'));
  const previous = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA };
  process.env.APPDATA = path.join(dir, 'Roaming');
  process.env.LOCALAPPDATA = path.join(dir, 'Local');
  fs.mkdirSync(path.join(process.env.APPDATA, 'mimoon'), { recursive: true });
  try {
    return run({ appData: process.env.APPDATA });
  } finally {
    process.env.APPDATA = previous.APPDATA;
    process.env.LOCALAPPDATA = previous.LOCALAPPDATA;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// 写入安装标记，模拟“安装版”。
function writeMarker(appData, installDir) {
  fs.writeFileSync(
    path.join(appData, 'mimoon', 'install.json'),
    `${JSON.stringify({ mode: 'installed', installDir }, null, 2)}\n`,
    'utf8'
  );
}

// 只够构造 updater 的最小配置；测试不会真的联网检查。
function testConfig() {
  return {
    channel: 'stable',
    sources: [],
    publicKeys: {},
    timeouts: { manifestMs: 1000, downloadStallMs: 1000 },
    intervals: {
      startupDelayMs: 0,
      autoCheckMs: 1000,
      failureRetryMs: 1000,
      manualMinGapMs: 0,
    },
  };
}

test('resolveInstallContext：安装标记目录与 exe 目录一致时才允许自更新', () => {
  const context = resolveInstallContext({
    marker: { mode: 'installed', installDir: 'C:\\Apps\\miMoon' },
    packaged: true,
    platform: 'win32',
    execDir: 'C:\\Apps\\miMoon',
  });
  assert.equal(context.supported, true);
  assert.equal(context.reason, '');
  assert.equal(context.targetDir, 'C:\\Apps\\miMoon');
});

test('resolveInstallContext：大小写和末尾分隔符不影响判断', () => {
  const context = resolveInstallContext({
    marker: { mode: 'installed', installDir: 'c:\\apps\\MIMOON\\' },
    packaged: true,
    platform: 'win32',
    execDir: 'C:\\Apps\\miMoon',
  });
  assert.equal(context.supported, true);
  assert.equal(context.reason, '');
});

test('resolveInstallContext：开发态即使目录一致也不自更新', () => {
  const context = resolveInstallContext({
    marker: { mode: 'installed', installDir: 'C:\\Apps\\miMoon' },
    packaged: false,
    platform: 'win32',
    execDir: 'C:\\Apps\\miMoon',
  });
  assert.equal(context.supported, false);
  assert.equal(context.reason, 'dev');
});

test('resolveInstallContext：没有安装标记时退化为手动下载', () => {
  const context = resolveInstallContext({
    marker: null,
    packaged: true,
    platform: 'win32',
    execDir: 'C:\\Apps\\miMoon',
  });
  assert.equal(context.supported, false);
  assert.equal(context.reason, 'not-installed');
});

test('resolveInstallContext：安装目录被移动时说明原因', () => {
  const context = resolveInstallContext({
    marker: { mode: 'installed', installDir: 'D:\\旧目录\\miMoon' },
    packaged: true,
    platform: 'win32',
    execDir: 'C:\\Apps\\miMoon',
  });
  assert.equal(context.supported, false);
  assert.equal(context.reason, 'dir-mismatch');
  assert.equal(context.targetDir, 'D:\\旧目录\\miMoon');
});

test('更新状态：开发态把原因标成 dev，界面不会假装能自动重启', () => {
  withTempAppData(({ appData }) => {
    writeMarker(appData, path.dirname(process.execPath));
    const updater = createUpdater({
      app: { getVersion: () => '0.2.6', isPackaged: false, quit: () => {} },
      config: testConfig(),
    });
    const state = updater.getState();
    assert.equal(state.canApply, false);
    assert.equal(state.manualReason, 'dev');
    assert.equal(state.autoInstallAt, 0);
    updater.dispose();
  });
});

test(
  '更新状态：安装版且目录一致时可以自动安装',
  { skip: process.platform !== 'win32' ? '仅 Windows 支持自动替换程序文件' : false },
  () => {
    withTempAppData(({ appData }) => {
      writeMarker(appData, path.dirname(process.execPath));
      const updater = createUpdater({
        app: { getVersion: () => '0.2.6', isPackaged: true, quit: () => {} },
        config: testConfig(),
      });
      const state = updater.getState();
      assert.equal(state.canApply, true);
      assert.equal(state.manualReason, '');
      updater.dispose();
    });
  }
);
