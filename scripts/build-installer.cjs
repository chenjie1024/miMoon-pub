// 把 release/win-unpacked 打包成单文件安装程序：7z SFX + 自绘安装向导。
// 用户下载到一个 exe；运行后解压到临时目录并启动 `miMoon.exe --setup`。
// 更新用的 zip 仍由 electron-builder 产出，不对外作为下载入口。

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const ROOT = path.resolve(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const WIN_UNPACKED = path.join(RELEASE, 'win-unpacked');
const BUILD_DIR = path.join(RELEASE, 'installer-build');
const SEVEN_ZIP = process.env.SEVEN_ZIP || 'C:\\Program Files\\7-Zip\\7z.exe';
const SFX_MODULE =
  process.env.SFX_MODULE ||
  [
    path.join(ROOT, 'build', 'sfx', '7zS.sfx'),
    path.join(ROOT, 'build', 'sfx', '7zSD.sfx'),
    path.join(path.dirname(SEVEN_ZIP), '7zS.sfx'),
    path.join(path.dirname(SEVEN_ZIP), '7zSD.sfx'),
  ].find((candidate) => fs.existsSync(candidate)) ||
  path.join(ROOT, 'build', 'sfx', '7zS.sfx');
const RCEDIT = path.join(ROOT, 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || ROOT,
    encoding: 'utf8',
    windowsHide: true,
    stdio: options.capture ? 'pipe' : 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${path.basename(command)} 退出码 ${result.status}`);
  }
  return result;
}

function readVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return pkg.version;
}

async function concatenate(files, output) {
  async function* chunks() {
    for (const file of files) {
      for await (const chunk of fs.createReadStream(file)) yield chunk;
    }
  }
  await pipeline(Readable.from(chunks()), fs.createWriteStream(output));
}

function setIcon(installer, version) {
  if (!fs.existsSync(RCEDIT)) {
    console.warn('未找到 rcedit，安装程序保留 7-Zip 默认图标');
    return;
  }
  const fileVersion = /^\d+\.\d+\.\d+\.\d+$/.test(version) ? version : `${version}.0`;
  const result = spawnSync(
    RCEDIT,
    [
      installer,
      '--set-icon',
      path.join(ROOT, 'build', 'icon.ico'),
      '--set-file-version',
      fileVersion,
      '--set-product-version',
      fileVersion,
      '--set-version-string',
      'ProductName',
      'miMoon',
      '--set-version-string',
      'FileDescription',
      'miMoon 安装程序',
      '--set-version-string',
      'CompanyName',
      '星晞',
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  if (result.status !== 0) {
    console.warn(`rcedit 设置图标/版本失败：${(result.stderr || '').trim() || result.status}`);
  }
}

async function main() {
  if (!fs.existsSync(path.join(WIN_UNPACKED, 'miMoon.exe'))) {
    throw new Error('release/win-unpacked/miMoon.exe 不存在，请先执行 electron-builder');
  }
  if (!fs.existsSync(SEVEN_ZIP)) {
    throw new Error(`未找到 7-Zip：${SEVEN_ZIP}；可通过 SEVEN_ZIP 环境变量指定`);
  }
  if (!fs.existsSync(SFX_MODULE)) {
    throw new Error(
      `未找到安装器 SFX 模块：${SFX_MODULE}\n` +
        '需要 7-Zip 的 7zS.sfx（不是 7z.sfx）；可放到 build/sfx/7zS.sfx'
    );
  }

  const version = readVersion();
  const installer = path.join(RELEASE, `miMoon-Setup-${version}-x64.exe`);
  const payload = path.join(BUILD_DIR, 'payload.7z');
  const config = path.join(BUILD_DIR, 'sfx-config.txt');
  const sfxModule = path.join(BUILD_DIR, 'sfx-module.exe');

  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  fs.mkdirSync(BUILD_DIR, { recursive: true });

  fs.writeFileSync(
    config,
    [
      ';!@Install@!UTF-8!',
      'Title="miMoon Setup"',
      'RunProgram="miMoon.exe --setup"',
      'GUIMode="2"',
      ';!@InstallEnd@!',
      '',
    ].join('\r\n'),
    'utf8'
  );

  console.log('压缩安装负载…');
  run(SEVEN_ZIP, ['a', '-t7z', '-mx=9', '-mmt=on', payload, '*'], {
    cwd: WIN_UNPACKED,
    capture: false,
  });

  console.log('拼接自解压安装程序…');
  // 先给 SFX 模块设置图标和版本，再拼接 archive；rcedit 会丢弃 PE 后面的覆盖数据，
  // 所以不能在拼接完成的安装程序上再调用 rcedit。
  fs.copyFileSync(SFX_MODULE, sfxModule);
  setIcon(sfxModule, version);
  await concatenate([sfxModule, config, payload], installer);

  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
  const size = fs.statSync(installer).size;
  console.log(`已生成 ${path.relative(ROOT, installer)}（${(size / 1024 / 1024).toFixed(1)} MB）`);
}

main().catch((error) => {
  console.error(`生成安装程序失败：${error.message}`);
  process.exit(1);
});
