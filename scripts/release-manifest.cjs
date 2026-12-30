// 生成并签名 release/update.json。
// 用法：node scripts/release-manifest.cjs [--notes <file>] [--minimum 0.1.0] [--rollout 100]

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { canonicalJson } = require('../electron/main/services/updater/canonical.cjs');
const { extractZip } = require('../electron/main/services/updater/zip.cjs');
const { sha256File } = require('../electron/main/services/updater/download.cjs');
const { valid } = require('../electron/main/services/updater/semver.cjs');
const { normalizeManifest } = require('../electron/main/services/updater/manifest.cjs');
const config = require('../electron/main/updater-config.cjs');

const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');

// 读取命令行参数。
function arg(name, fallback = '') {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) return fallback;
  return process.argv[index + 1];
}

// 升级内容只保留“新增”和“修复”两节；安装/卸载/说明等不进入 update.json。
function filterReleaseNotes(raw) {
  const lines = String(raw || '').split(/\r?\n/);
  const output = [];
  let keep = false;
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (heading) {
      keep = /^(新增|修复)$/.test(heading[1].trim());
      if (keep) output.push(line);
      continue;
    }
    if (keep) output.push(line);
  }
  return output.join('\n').trim();
}

// 读取发布说明；没有文件时返回空字符串。
function readNotes() {
  const file = arg('--notes', '');
  if (!file) return '';
  const full = path.isAbsolute(file) ? file : path.join(ROOT, file);
  try {
    const raw = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '').trim();
    return filterReleaseNotes(raw).slice(0, 4000);
  } catch {
    console.error(`读取发布说明失败：${full}`);
    process.exit(1);
  }
}

async function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version);
  if (!valid(version)) {
    console.error(`package.json 版本不是严格 SemVer：${version}`);
    process.exit(1);
  }
  const file = `miMoon-${version}-x64.zip`;
  const zipPath = path.join(RELEASE, file);
  if (!fs.existsSync(zipPath)) {
    console.error(`找不到构建产物：${zipPath}\n请先运行 npm run dist:win`);
    process.exit(1);
  }

  const minimumVersion = arg('--minimum', '');
  if (minimumVersion && !valid(minimumVersion)) {
    console.error('最低版本号不合法');
    process.exit(1);
  }
  const rollout = Number(arg('--rollout', '100'));
  if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) {
    console.error('灰度比例必须是 0–100 的整数');
    process.exit(1);
  }

  const size = fs.statSync(zipPath).size;
  const sha256 = await sha256File(zipPath);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-manifest-'));
  let installedSize = 0;
  let asarSha256 = '';
  try {
    const extracted = await extractZip(zipPath, temp);
    installedSize = extracted.installedSize;
    const asar = path.join(temp, 'resources', 'app.asar');
    if (!fs.existsSync(path.join(temp, 'miMoon.exe')) || !fs.existsSync(asar)) {
      throw new Error('安装包缺少 miMoon.exe 或 resources/app.asar');
    }
    asarSha256 = await sha256File(asar);
  } catch (error) {
    console.error(`检查安装包失败：${error.message}`);
    process.exit(1);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  const packageUrl = `${config.downloadBaseUrl}/miMoon-${version}-x64.zip`;
  // 支持用 --package-url 或 MIMOON_UPDATE_PACKAGE_URL 覆盖地址。
  const overrideUrls = arg('--package-url', process.env.MIMOON_UPDATE_PACKAGE_URL || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const packageUrls = overrideUrls.length ? overrideUrls : [packageUrl];
  const manifest = {
    schemaVersion: 1,
    channel: config.channel,
    version,
    minimumVersion,
    rollout,
    publishedAt: new Date().toISOString(),
    notes: readNotes(),
    releasePage: config.releasePage,
    package: {
      platform: 'win32',
      arch: 'x64',
      format: 'zip',
      file,
      size,
      installedSize,
      sha256,
      asarSha256,
      urls: packageUrls,
    },
  };
  // 先按运行时同一套规则校验一遍，避免把坏清单签出去。
  normalizeManifest(manifest, { channel: config.channel });

  const keyPath =
    process.env.MIMOON_UPDATE_KEY || path.join(os.homedir(), '.mimoon', 'update-keys', 'k1.pem');
  if (!fs.existsSync(keyPath)) {
    console.error(`找不到更新私钥：${keyPath}\n先运行 npm run update:keygen`);
    process.exit(1);
  }
  const keyId = process.env.MIMOON_UPDATE_KID || 'k1';
  const privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
  const message = Buffer.from(canonicalJson({ v: 1, manifest }), 'utf8');
  const signature = crypto.sign(null, message, privateKey).toString('base64');

  const document = { v: 1, manifest, sigs: { [keyId]: signature } };
  fs.mkdirSync(RELEASE, { recursive: true });
  const output = path.join(RELEASE, 'update.json');
  fs.writeFileSync(output, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  // 下载页优先给单文件安装程序；zip 只用于自动更新。
  const installerName = `miMoon-Setup-${version}-x64.exe`;
  const installerPath = path.join(RELEASE, installerName);
  const installerExists = fs.existsSync(installerPath);
  const downloadUrl = installerExists ? `${config.downloadBaseUrl}/${installerName}` : packageUrl;

  // 生成一个可直接放 OSS 的下载页，更新窗口里的“打开发布页”会打开它。
  const page = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta http-equiv="Cache-Control" content="no-cache" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>miMoon ${version}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f7fb; color: #1b1f2a; font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; }
  main { width: min(560px, calc(100vw - 40px)); padding: 32px; border-radius: 20px; background: #fff; box-shadow: 0 20px 60px rgba(30, 24, 70, .12); }
  h1 { margin: 0 0 6px; font-size: 24px; }
  p { color: #6b7280; font-size: 13px; line-height: 1.8; }
  a { display: inline-block; margin-top: 12px; padding: 11px 16px; border-radius: 10px; background: #7c6cf0; color: #fff; text-decoration: none; font-size: 13px; }
  code { font-size: 12px; color: #6b7280; word-break: break-all; }
</style>
</head>
<body>
  <main>
    <h1>miMoon ${version}</h1>
    <p>桌面悬浮 TODO 工作台。${installerExists ? '下载安装程序，运行后进入自绘安装向导。' : '下载 zip 后解压，运行 miMoon.exe 进入自绘安装向导。'}</p>
    <a href="${downloadUrl}">${installerExists ? '下载 Windows 安装程序' : '下载 Windows x64'}</a>
    <p><code>${downloadUrl}</code></p>
    <p>任务数据只保存在本机；更新包会校验签名与哈希。</p>
  </main>
</body>
</html>
`;
  fs.writeFileSync(path.join(RELEASE, 'index.html'), page, 'utf8');

  console.log('已生成签名清单：');
  console.log(`  ${output}`);
  console.log(`  版本：${version}  大小：${size}  安装后：${installedSize}`);
  console.log('  自动更新包（zip）：');
  packageUrls.forEach((url) => console.log(`    ${url}`));
  console.log(`  下载页安装程序：${downloadUrl}`);
  console.log('');
  console.log('上传到 OSS（对象需公共读）：');
  if (installerExists) {
    console.log(
      `  ossutil cp "${installerPath}" oss://${config.oss.bucket}/${config.oss.prefix}/${installerName} --acl public-read -f`
    );
  }
  console.log(
    `  ossutil cp "${zipPath}" oss://${config.oss.bucket}/${config.oss.prefix}/${file} --acl public-read -f`
  );
  console.log(
    `  ossutil cp "${output}" oss://${config.oss.bucket}/${config.oss.prefix}/update.json --acl public-read -f`
  );
  console.log(
    `  ossutil cp "${path.join(RELEASE, 'index.html')}" oss://${config.oss.bucket}/${config.oss.prefix}/index.html --acl public-read -f`
  );
  console.log('');
  console.log('设置缓存头（Cache-Control 是对象元数据，不在文件内容里）：');
  console.log(
    `  ossutil set-meta oss://${config.oss.bucket}/${config.oss.prefix}/update.json Cache-Control:no-cache`
  );
  console.log(
    `  ossutil set-meta oss://${config.oss.bucket}/${config.oss.prefix}/index.html Cache-Control:no-cache`
  );
  console.log(
    `  ossutil set-meta oss://${config.oss.bucket}/${config.oss.prefix}/${file} "Cache-Control:public, max-age=31536000, immutable"`
  );
  if (installerExists) {
    console.log(
      `  ossutil set-meta oss://${config.oss.bucket}/${config.oss.prefix}/${installerName} "Cache-Control:public, max-age=31536000, immutable"`
    );
  }
  console.log('');
  console.log('控制台：对象 → 设置元数据 → HTTP 头 → Cache-Control 填 no-cache。');
  console.log('上传后执行 npm run release:verify -- --online 校验。');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
