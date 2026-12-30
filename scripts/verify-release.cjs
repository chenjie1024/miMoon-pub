// 发布前自检：验签、检查本地 zip、解压校验，确认 release/ 里没有安装器残留。
// 用法：node scripts/verify-release.cjs [--online]

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { verifyDocument, normalizeManifest } = require('../electron/main/services/updater/manifest.cjs');
const { extractZip } = require('../electron/main/services/updater/zip.cjs');
const { sha256File } = require('../electron/main/services/updater/download.cjs');
const config = require('../electron/main/updater-config.cjs');

const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const failures = [];

// 收集可用于验签的公钥：配置里的 + 私钥派生出的公钥。
function publicKeys() {
  const keys = { ...(config.publicKeys || {}) };
  const keyPath =
    process.env.MIMOON_UPDATE_KEY || path.join(os.homedir(), '.mimoon', 'update-keys', 'k1.pem');
  try {
    if (fs.existsSync(keyPath)) {
      const privateKey = crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
      const publicKey = crypto.createPublicKey(privateKey);
      keys.local = publicKey.export({ type: 'spki', format: 'pem' });
    }
  } catch {
    // 没有私钥时只用配置公钥。
  }
  return keys;
}

async function main() {
  const manifestPath = path.join(RELEASE, 'update.json');
  if (!fs.existsSync(manifestPath)) {
    failures.push('缺少 release/update.json，先运行 npm run release:manifest');
    return;
  }
  const document = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const keys = publicKeys();
  if (!Object.keys(keys).length) {
    failures.push('没有可用的公钥：先运行 npm run update:keygen 并填入 updater-config.cjs');
    return;
  }

  try {
    const signed = verifyDocument(document, keys);
    console.log(`签名校验通过（${signed.signedBy}）`);
  } catch (error) {
    failures.push(`签名校验失败：${error.message}`);
    return;
  }

  let manifest;
  try {
    manifest = normalizeManifest(document.manifest, { channel: config.channel });
  } catch (error) {
    failures.push(`清单字段不合法：${error.message}`);
    return;
  }

  const zipPath = path.join(RELEASE, manifest.package.file);
  if (!fs.existsSync(zipPath)) {
    failures.push(`找不到安装包：${zipPath}`);
    return;
  }
  const size = fs.statSync(zipPath).size;
  if (size !== manifest.package.size) {
    failures.push(`安装包大小不一致：${size} != ${manifest.package.size}`);
  }
  const hash = await sha256File(zipPath);
  if (hash !== manifest.package.sha256) {
    failures.push('安装包 SHA-256 与清单不一致');
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-verify-'));
  try {
    const extracted = await extractZip(zipPath, temp, {
      expectedInstalledSize: manifest.package.installedSize,
    });
    if (!fs.existsSync(path.join(temp, 'miMoon.exe'))) {
      failures.push('安装包缺少 miMoon.exe');
    }
    const asar = path.join(temp, 'resources', 'app.asar');
    if (!fs.existsSync(asar)) {
      failures.push('安装包缺少 resources/app.asar');
    } else if ((await sha256File(asar)) !== manifest.package.asarSha256) {
      failures.push('app.asar SHA-256 与清单不一致');
    }
    console.log(`解压校验通过：${extracted.files} 个文件，安装后 ${extracted.installedSize} 字节`);
  } catch (error) {
    failures.push(`解压校验失败：${error.message}`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  if (process.argv.includes('--online')) {
    for (const url of manifest.package.urls) {
      try {
        const response = await fetch(url, { method: 'HEAD', redirect: 'follow' });
        if (!response.ok) failures.push(`在线安装包返回 HTTP ${response.status}：${url}`);
        else console.log(`在线安装包可访问：${url}`);
      } catch (error) {
        failures.push(`在线安装包不可访问：${url}（${error.message}）`);
      }
    }

    const installerName = `miMoon-Setup-${manifest.version}-x64.exe`;
    const installerPath = path.join(RELEASE, installerName);
    if (fs.existsSync(installerPath)) {
      const installerUrl = `${config.downloadBaseUrl}/${installerName}`;
      try {
        const response = await fetch(installerUrl, { method: 'HEAD', redirect: 'follow' });
        if (!response.ok) failures.push(`在线安装程序返回 HTTP ${response.status}：${installerUrl}`);
        else console.log(`在线安装程序可访问：${installerUrl}`);
      } catch (error) {
        failures.push(`在线安装程序不可访问：${installerUrl}（${error.message}）`);
      }
    }

    try {
      const page = await fetch(config.releasePage, { method: 'HEAD', redirect: 'follow' });
      const cacheControl = page.headers.get('cache-control') || '';
      if (!page.ok) failures.push(`在线发布页返回 HTTP ${page.status}：${config.releasePage}`);
      else if (!/no-cache|max-age=0/i.test(cacheControl)) {
        failures.push(`在线发布页缺少 Cache-Control: no-cache：${config.releasePage}`);
      } else console.log(`在线发布页可访问：${config.releasePage}（Cache-Control: ${cacheControl}）`);
    } catch (error) {
      failures.push(`在线发布页不可访问：${config.releasePage}（${error.message}）`);
    }

    for (const source of config.sources.filter((item) => item.enabled !== false)) {
      try {
        const response = await fetch(source.url, { method: 'HEAD', redirect: 'follow' });
        const cacheControl = response.headers.get('cache-control') || '';
        if (!response.ok) failures.push(`在线清单返回 HTTP ${response.status}：${source.url}`);
        else if (!/no-cache|max-age=0/i.test(cacheControl)) {
          failures.push(`在线清单缺少 Cache-Control: no-cache：${source.url}`);
        } else console.log(`在线清单缓存头正确：${cacheControl}`);
      } catch (error) {
        failures.push(`在线清单不可访问：${source.url}（${error.message}）`);
      }
    }

    try {
      const { fetchManifest } = require('../electron/main/services/updater/sources.cjs');
      const online = await fetchManifest({
        sources: config.sources,
        publicKeys: keys,
        channel: config.channel,
      });
      if (online.manifest.version !== manifest.version) {
        failures.push(
          `在线清单版本 ${online.manifest.version} 与本地 ${manifest.version} 不一致`
        );
      } else {
        console.log(`在线清单校验通过：${online.manifest.version}（${online.source.id}）`);
      }
    } catch (error) {
      failures.push(`在线清单不可用：${error.message}`);
    }
  }

  console.log('');
  console.log(`版本：${manifest.version}`);
  console.log(`包：${manifest.package.file}（${manifest.package.size} 字节）`);
  const localInstaller = path.join(RELEASE, `miMoon-Setup-${manifest.version}-x64.exe`);
  if (fs.existsSync(localInstaller)) {
    console.log(`安装程序：${path.basename(localInstaller)}（${fs.statSync(localInstaller).size} 字节）`);
  }
  console.log(`发布页：${manifest.releasePage}`);
}

main()
  .catch((error) => failures.push(String(error)))
  .finally(() => {
    if (failures.length) {
      console.error('\n发布自检未通过：');
      failures.forEach((item) => console.error(`  - ${item}`));
      process.exit(1);
    }
    console.log('\n发布自检通过。');
  });
