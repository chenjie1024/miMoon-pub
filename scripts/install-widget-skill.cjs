// 把随应用打包的 mimoon-widget-plugin skill 安装到本机 AI 开发环境。
// 权威源在 electron/assets/widget-plugin-skill；.agents 与 .dsh 都是 gitignore 的本机目录。

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'electron', 'assets', 'widget-plugin-skill');
const TARGETS = [
  path.join(ROOT, '.agents', 'skills', 'mimoon-widget-plugin'),
  path.join(ROOT, '.dsh', 'skills', 'mimoon-widget-plugin'),
];

function copySkill(target) {
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(SOURCE, target, { recursive: true });
}

function main() {
  if (!fs.existsSync(path.join(SOURCE, 'SKILL.md'))) {
    console.error(`找不到 skill 源：${SOURCE}`);
    process.exit(1);
  }
  for (const target of TARGETS) {
    try {
      copySkill(target);
      console.log(`已安装：${path.relative(ROOT, target)}`);
    } catch (error) {
      console.error(`安装失败：${path.relative(ROOT, target)}（${error.message}）`);
      process.exitCode = 1;
    }
  }
}

main();
