// 逐个运行 tests/ 下的 node:test 用例。
// 不使用 node --test：它会为每个文件再 spawn 子进程，在受限环境下会因管道权限失败。
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TESTS = path.join(ROOT, 'tests');

// 递归收集 *.test.cjs。
function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.test\.cjs$/.test(entry.name) ? [full] : [];
  });
}

const files = walk(TESTS).sort();
if (!files.length) {
  console.log('没有测试文件');
  process.exit(0);
}

let failed = false;
for (const file of files) {
  console.log(`\n▶ ${path.relative(ROOT, file)}`);
  const result = spawnSync(process.execPath, [file], { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) failed = true;
}

if (failed) {
  console.error('\n测试存在失败用例');
  process.exit(1);
}
console.log(`\n测试全部通过（${files.length} 个文件）`);
