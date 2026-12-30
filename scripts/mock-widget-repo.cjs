// 本地假 OSS / 组件库：手测在线组件库双源、预览、下载与发布。
// 用法：MIMOON_WIDGET_REPO_DEV=1 node scripts/mock-widget-repo.cjs [--port 4780] [--dir <目录>]
// 它不校验签名，只模拟对象的 PUT/GET/DELETE；不要用于真实发布。

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.zip': 'application/zip',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function parseArgs(argv) {
  const args = { port: 4780, dir: path.join(os.tmpdir(), 'mimoon-widget-repo') };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--port') {
      args.port = Number(argv[index + 1]) || args.port;
      index += 1;
    } else if (argv[index] === '--dir') {
      args.dir = path.resolve(argv[index + 1] || args.dir);
      index += 1;
    }
  }
  return args;
}

function safeKey(pathname) {
  let value = '';
  try {
    value = decodeURIComponent(String(pathname || '').replace(/^\/+/, ''));
  } catch {
    return '';
  }
  const parts = value.split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '.' || part === '..')) return '';
  return parts.join('/');
}

function objectPath(dataDir, key) {
  const target = path.resolve(dataDir, key);
  const relative = path.relative(dataDir, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return '';
  return target;
}

function contentTypeFor(key) {
  return MIME[path.extname(key).toLowerCase()] || 'application/octet-stream';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(args.dir, { recursive: true });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${args.port}`);
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (req.method === 'PUT') {
        // /<bucket>/<key> → <key>，bucket 只用于模拟虚拟主机。
        const key = safeKey(url.pathname.replace(/^\/[^/]+\//, ''));
        const target = key ? objectPath(args.dir, key) : '';
        if (!target) {
          res.writeHead(400);
          res.end('bad key');
          return;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, Buffer.concat(chunks));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      if (req.method === 'DELETE') {
        const key = safeKey(url.pathname.replace(/^\/[^/]+\//, ''));
        const target = key ? objectPath(args.dir, key) : '';
        if (target && fs.existsSync(target)) fs.unlinkSync(target);
        res.writeHead(204);
        res.end();
        return;
      }
      // /repo/<key> → <key>；也兼容直接 /<key>。
      const raw = url.pathname.startsWith('/repo/')
        ? url.pathname.slice('/repo/'.length)
        : url.pathname;
      const key = safeKey(raw);
      const target = key ? objectPath(args.dir, key) : '';
      if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'content-type': contentTypeFor(key),
        'cache-control': key.endsWith('/index.json') ? 'no-cache' : 'public, max-age=60',
      });
      res.end(fs.readFileSync(target));
    });
  });

  server.listen(args.port, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${args.port}`;
    console.log(`假组件库已启动：${base}`);
    console.log(`数据目录：${args.dir}`);
    console.log('');
    console.log('在另一个终端启动应用：');
    console.log('  MIMOON_WIDGET_REPO_DEV=1 npm.cmd start');
    console.log('');
    console.log('官方库（可选，先往数据目录放 official/widgets/index.json）：');
    console.log(`  MIMOON_WIDGET_OFFICIAL_INDEX_URL=${base}/repo/official/widgets/index.json`);
    console.log('');
    console.log('个人库发布设置：');
    console.log(`  索引地址：${base}/repo/widgets/index.json`);
    console.log(`  OSS Endpoint：${base}`);
    console.log('  Bucket：mock');
    console.log('  前缀：widgets');
    console.log('  AccessKey ID：AK12345678');
    console.log('  Secret：secret123（假服务不校验签名）');
    console.log('');
    console.log('Ctrl+C 停止。');
  });
}

main();
