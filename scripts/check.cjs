// 开发用语法检查脚本：递归检查所有 JS/CJS 文件。

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ROOTS = ['electron', 'src', 'scripts', 'tests'];
const EXTRA_FILES = ['vite.antd.config.mjs'];

// 递归收集脚本文件并执行语法检查。
function walk(relative) {
  const absolute = path.join(ROOT, relative);
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) return walk(child);
    return /\.(js|cjs|mjs)$/.test(entry.name) ? [child] : [];
  });
}

const files = [...ROOTS.flatMap(walk), ...EXTRA_FILES].sort();
for (const file of files) {
  execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'inherit' });
}

console.log(`syntax ok (${files.length} files)`);
