// 紧凑岛上网络代理只保留图标：不显示上下行网速，也不显示节点与延迟。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('紧凑岛的网络代理芯片只渲染图标，网速和节点延迟都被隐藏', () => {
  const pill = fs.readFileSync(path.join(ROOT, 'src/features/island/IslandPill.js'), 'utf8');
  const network = pill.slice(pill.indexOf("widget.type === 'network-proxy'"), pill.indexOf("v-else-if=\"widget.plugin\""));
  assert.match(network, /class="island-widget-icon" v-html="widget\.icon"/);
  assert.match(
    network,
    /<span v-if="!settings\.islandCompact" class="island-widget-value">\{\{ widget\.value \}\}<\/span>/,
    '网速在紧凑模式下不应渲染'
  );
  assert.match(
    network,
    /<span v-if="widget\.meta && !settings\.islandCompact" class="island-network-meta">/,
    '节点与延迟在紧凑模式下不应渲染'
  );

  const css = fs.readFileSync(path.join(ROOT, 'src/features/island/island.css'), 'utf8');
  const compactHideRule = css.match(/\.island-pill\[data-compact\][^{]+\.island-widget-value[^{]*\{[^}]*\}/);
  assert.ok(compactHideRule, '应保留紧凑模式隐藏小工具文本的样式规则');
  assert.doesNotMatch(compactHideRule[0], /\.island-widget--network/, '网络代理不能被排除在隐藏网速的规则之外');
});
