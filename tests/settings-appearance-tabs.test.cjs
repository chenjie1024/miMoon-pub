// 小球设置「外观」分组：四个本地页签，不再混入进入灵动岛页的快捷按钮。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('外观页签只有外观 / 位置 / 互动 / 菜单，并与四列分段宽度一致', () => {
  const view = fs.readFileSync(path.join(ROOT, 'src/features/settings/SettingsView.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'src/features/settings/settings.css'), 'utf8');
  const start = view.indexOf(`<div v-if="view === 'appearance'"`);
  const end = view.indexOf(`<div v-else-if="view === 'island'"`, start);
  assert.ok(start >= 0 && end > start, '缺少外观页模板');
  const appearance = view.slice(start, end);
  const tabsStart = appearance.indexOf('<div class="seg appearance-tabs">');
  const tabsEnd = appearance.indexOf('</div>', tabsStart);
  assert.ok(tabsStart >= 0 && tabsEnd > tabsStart, '缺少外观分组页签');
  const tabs = appearance.slice(tabsStart, tabsEnd);

  for (const label of ['外观', '位置', '互动', '菜单']) {
    assert.ok(tabs.includes(`'${label}'`), `缺少分组：${label}`);
  }
  assert.match(tabs, /v-for="tab in \['外观', '位置', '互动', '菜单'\]"/);
  assert.match(tabs, /@click="appearanceTab = tab"/);
  assert.doesNotMatch(tabs, /灵动岛|view\s*=\s*['"]island['"]/);
  assert.equal((tabs.match(/<button\b/g) || []).length, 1, '只应由 v-for 渲染四个分组按钮');
  assert.match(view, /id: 'island', name: '灵动岛'/, '左侧一级入口仍应保留');
  assert.match(css, /\.appearance-tabs\s*\{\s*grid-template-columns:\s*repeat\(4,\s*1fr\);\s*\}/);
});
