// 插件开发 skill 自检：frontmatter、参考文件与关键规范不能缺失。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SKILL_DIR = path.join(ROOT, 'electron', 'assets', 'widget-plugin-skill');

function read(relative) {
  return fs.readFileSync(path.join(SKILL_DIR, relative), 'utf8');
}

test('SKILL.md 有合法 frontmatter 并覆盖关键 API', () => {
  const text = read('SKILL.md');
  assert.match(text, /^---\nname: mimoon-widget-plugin\n/m);
  assert.match(text, /^description: .+$/m);
  assert.match(text, /widget\.json/);
  assert.match(text, /window\.mimoonWidget/);
  assert.match(text, /setChip/);
  assert.match(text, /sandbox/);
  assert.match(text, /README\.md/);
  assert.match(text, /validate-widget-plugin\.cjs/);
});

test('references 与模板文件都存在', () => {
  for (const relative of [
    'references/manifest.md',
    'references/api.md',
    'references/security.md',
  ]) {
    assert.ok(fs.existsSync(path.join(SKILL_DIR, relative)), `缺少 ${relative}`);
  }
  assert.ok(
    fs.existsSync(path.join(ROOT, 'electron', 'assets', 'widget-plugin-template', 'widget.json')),
    '缺少示例模板 widget.json'
  );
  const installer = fs.readFileSync(path.join(ROOT, 'scripts', 'install-widget-skill.cjs'), 'utf8');
  assert.match(installer, /\.agents/);
  assert.match(installer, /\.dsh/);
});

test('skill 不承诺联网或 Node 能力', () => {
  const text = read('SKILL.md');
  assert.doesNotMatch(text, /插件可以联网/);
  assert.doesNotMatch(text, /可以使用 Node/);
});
