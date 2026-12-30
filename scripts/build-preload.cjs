// 沙箱 preload 只能 require('electron')，本地 API 模块必须在创建窗口前合并。
const path = require('node:path');
const { build } = require('vite');

const ROOT = path.resolve(__dirname, '..');

async function buildPreload(destination) {
  await build({
    root: ROOT,
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      target: 'chrome120',
      outDir: path.dirname(destination),
      emptyOutDir: false,
      lib: {
        entry: path.join(ROOT, 'electron', 'preload', 'index.cjs'),
        formats: ['cjs'],
        fileName: () => path.basename(destination),
      },
      rolldownOptions: { external: ['electron'] },
    },
  });
}

if (require.main === module) {
  buildPreload(process.argv[2]).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { buildPreload };
