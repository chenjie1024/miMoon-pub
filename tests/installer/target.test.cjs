// 安装目录校验测试：允许中文 / 空格 / 任意盘符，按真实原因拒绝不可安装的位置。
// 覆盖两种真实误判：
// 1. 父目录“允许建文件夹、不允许建文件”时被判成没有写入权限（C 盘根就是这种 ACL）；
// 2. 盘符不存在时也被报成没有写入权限，让用户以为“只能装在 C 盘”。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const target = require('../../electron/main/services/installer/target.cjs');
const runtimePaths = require('../../electron/main/services/runtime/paths.cjs');

const IS_WINDOWS = process.platform === 'win32';

// 建一个临时目录，测试自己负责清理。
function makeTempDir(prefix = 'mimoon-target-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// 找一个本机不存在的盘符根（例如 Z:\）；所有盘符都被占用时返回空串。
function unusedDriveRoot() {
  if (!IS_WINDOWS) return '';
  for (const letter of 'ZYXVUTSRQPONMLKJIHGFEDC') {
    const root = `${letter}:\\`;
    if (!fs.existsSync(root)) return root;
  }
  return '';
}

// 执行 icacls；失败时返回 false，调用方据此跳过用例。
function icacls(args) {
  const result = spawnSync('icacls', args, { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  return result.status === 0;
}

// 取当前用户 SID：icacls 用用户名做拒绝项在部分环境下不生效，用 SID 最稳。
function currentUserSid() {
  const result = spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15000,
  });
  const match = /S-1-5-[0-9-]+/.exec(result.stdout || '');
  return match ? match[0] : '';
}

test('中文与空格目录可以通过校验，且不会创建目标目录', () => {
  const root = makeTempDir('mimoon-中文-');
  const dir = path.join(root, '安装 目录', 'miMoon');
  try {
    const result = target.validateInstallDir(dir);
    assert.equal(result.ok, true);
    assert.equal(result.dir, path.resolve(dir));
    assert.equal(result.exists, false);
    assert.equal(fs.existsSync(dir), false, '校验不应创建目标目录');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('输入会去掉引号、尾随分隔符并展开环境变量', () => {
  const dir = path.join(os.tmpdir(), 'miMoon 测试');
  const expected = path.resolve(dir);
  const longPath = `\\\\?\\${expected}`;
  const cases = [
    `"${dir}"`,
    `“${dir}”`,
    `${dir}\\`,
    longPath,
  ];
  if (IS_WINDOWS) cases.push('%TEMP%\\miMoon 测试');
  for (const input of cases) {
    const result = target.validateInstallDir(input);
    assert.equal(result.ok, true, `${input} 应通过校验`);
    assert.equal(result.dir, expected, `${input} 应被规范化`);
  }
});

test('空输入与相对路径被拒绝', () => {
  assert.equal(target.validateInstallDir('').code, 'empty');
  assert.equal(target.validateInstallDir('   ').code, 'empty');
  assert.equal(target.validateInstallDir('miMoon').code, 'relative');
  if (IS_WINDOWS) assert.equal(target.validateInstallDir('D:miMoon').code, 'relative');
});

test('磁盘根目录被拒绝', { skip: !IS_WINDOWS }, () => {
  const result = target.validateInstallDir('C:\\');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'root');
  assert.match(result.message, /根目录/);
  assert.match(result.hint, /D:\\miMoon/);
});

test('用户数据目录与缓存目录被拒绝', () => {
  const inData = path.join(runtimePaths.appDataDir(), 'miMoon');
  assert.equal(target.validateInstallDir(inData).code, 'appdata');
  const inCache = path.join(runtimePaths.localDataDir(), 'miMoon');
  assert.equal(target.validateInstallDir(inCache).code, 'cachedir');
});

test('安装目录与解压目录互相包含时被拒绝，指向解压目录本身时允许', () => {
  const root = makeTempDir('mimoon-nested-');
  try {
    const sourceDir = path.join(root, '解压目录');
    fs.mkdirSync(sourceDir, { recursive: true });
    assert.equal(
      target.validateInstallDir(path.join(sourceDir, 'miMoon'), { sourceDir }).code,
      'nested'
    );
    assert.equal(target.validateInstallDir(root, { sourceDir }).code, 'nested');
    const same = target.validateInstallDir(sourceDir, { sourceDir });
    assert.equal(same.ok, true);
    assert.equal(same.dir, path.resolve(sourceDir));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('目标位置已存在同名文件时返回 not-directory', () => {
  const root = makeTempDir('mimoon-file-');
  try {
    const file = path.join(root, 'miMoon');
    fs.writeFileSync(file, 'x');
    const result = target.validateInstallDir(file);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'not-directory');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('路径中间有一段是文件时返回 invalid-path', () => {
  const root = makeTempDir('mimoon-enotdir-');
  try {
    const file = path.join(root, 'file.txt');
    fs.writeFileSync(file, 'x');
    const result = target.validateInstallDir(path.join(file, 'miMoon'));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'invalid-path');
    assert.match(result.message, /文件/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('非法字符与 Windows 保留名称被拒绝', { skip: !IS_WINDOWS }, () => {
  assert.equal(target.validateInstallDir('C:\\miMoon<1>').code, 'invalid-path');
  assert.equal(target.validateInstallDir('C:\\miMoon|2').code, 'invalid-path');
  assert.equal(target.validateInstallDir('C:\\CON\\miMoon').code, 'invalid-path');
});

test('超长路径返回 path-too-long', { skip: !IS_WINDOWS }, () => {
  const result = target.validateInstallDir(`C:\\${'目录'.repeat(100)}`);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'path-too-long');
  assert.match(result.message, /路径过长/);
});

test('不存在的盘符报 no-drive，而不是没有写入权限', { skip: !IS_WINDOWS }, (t) => {
  const root = unusedDriveRoot();
  if (!root) {
    t.skip('所有盘符都存在，无法验证');
    return;
  }
  const result = target.validateInstallDir(`${root}miMoon`);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'no-drive');
  assert.match(result.message, /找不到/);
  assert.match(result.hint, /磁盘/);
});

test('父目录只能建文件夹时仍可校验通过（回归：C 盘根误判）', { skip: !IS_WINDOWS }, (t) => {
  const root = makeTempDir('mimoon-probe-');
  const sid = currentUserSid();
  const dir = path.join(root, 'miMoon');
  let denied = false;
  try {
    if (!sid) {
      t.skip('无法确定当前用户 SID');
      return;
    }
    denied = icacls([root, '/deny', `*${sid}:(WD)`]);
    if (!denied) {
      t.skip('icacls 不可用，无法模拟受限 ACL');
      return;
    }
    let fileBlocked = false;
    try {
      fs.writeFileSync(path.join(root, 'probe.txt'), 'x');
    } catch {
      fileBlocked = true;
    }
    if (!fileBlocked) {
      t.skip('当前环境未生效，无法模拟受限 ACL');
      return;
    }
    assert.throws(() => fs.writeFileSync(path.join(root, 'probe-2.txt'), 'x'));
    const result = target.validateInstallDir(dir);
    assert.equal(result.ok, true, '只探测目录时应当通过');
    assert.equal(result.dir, path.resolve(dir));
  } finally {
    if (denied && sid) icacls([root, '/remove:d', `*${sid}`]);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('系统盘根下的一层文件夹可以通过（只探测目录，不探测文件）', { skip: !IS_WINDOWS }, (t) => {
  const drive = `${(process.env.SystemDrive || 'C:').replace(/\\+$/, '')}\\`;
  const dir = path.join(drive, `miMoon-probe-${process.pid}-${Date.now().toString(36)}`);
  let canCreate = true;
  try {
    fs.mkdirSync(dir);
  } catch {
    canCreate = false;
  }
  if (!canCreate) {
    t.skip('当前用户不能在系统盘根创建文件夹');
    return;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    const result = target.validateInstallDir(dir);
    assert.equal(result.ok, true);
    assert.equal(fs.existsSync(dir), false, '校验不应留下探测目录');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('listDrives 返回存在的磁盘与可用空间', { skip: !IS_WINDOWS }, () => {
  const drives = target.listDrives();
  assert.ok(Array.isArray(drives));
  assert.ok(drives.length >= 1);
  const system = `${(process.env.SystemDrive || 'C:').replace(/\\+$/, '').toUpperCase()}\\`;
  assert.ok(drives.some((item) => item.root === system), '应包含系统盘');
  for (const item of drives) {
    assert.match(item.root, /^[A-Z]:\\$/);
    assert.equal(typeof item.freeText, 'string');
  }
});

test('路径包含关系、规范化与大小格式化', { skip: !IS_WINDOWS }, () => {
  assert.equal(target.isSubPath('C:\\a', 'C:\\a\\b'), true);
  assert.equal(target.isSubPath('C:\\a', 'C:\\ab'), false);
  assert.equal(target.isSamePath('C:\\a\\', 'c:/a'), true);
  assert.equal(target.normalizeInstallDir('  D:\\软件\\miMoon\\  ').dir, 'D:\\软件\\miMoon');
  assert.equal(target.formatBytes(0), '0 B');
  assert.equal(target.formatBytes(2048), '2.0 KB');
});
