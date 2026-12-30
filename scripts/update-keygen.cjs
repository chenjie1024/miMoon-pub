// 生成更新签名密钥：Ed25519 私钥只写到用户目录，公钥打印出来粘贴到 updater-config.cjs。

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const kid = process.argv[2] || 'k1';
const keyDir =
  process.env.MIMOON_UPDATE_KEY_DIR || path.join(os.homedir(), '.mimoon', 'update-keys');
const privatePath = path.join(keyDir, `${kid}.pem`);
const publicPath = path.join(keyDir, `${kid}.pub.pem`);

if (fs.existsSync(privatePath)) {
  console.error(`私钥已存在，拒绝覆盖：${privatePath}`);
  process.exit(1);
}

fs.mkdirSync(keyDir, { recursive: true });
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' });

fs.writeFileSync(privatePath, privatePem, { mode: 0o600 });
fs.writeFileSync(publicPath, publicPem, { mode: 0o644 });

console.log('已生成更新密钥：');
console.log(`  私钥：${privatePath}（请备份到密码管理器，不要提交到仓库）`);
console.log(`  公钥：${publicPath}`);
console.log('');
console.log('把下面这段填进 electron/main/updater-config.cjs 的 publicKeys：');
console.log('');
console.log(`  publicKeys: {`);
console.log(`    '${kid}': \`${publicPem.trim()}\`,`);
console.log(`  },`);
console.log('');
console.log('发布时设置环境变量：');
console.log(`  MIMOON_UPDATE_KEY=${privatePath}`);
console.log(`  MIMOON_UPDATE_KID=${kid}`);
