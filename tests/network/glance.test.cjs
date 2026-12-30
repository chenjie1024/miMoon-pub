// 灵动岛 / 简约卡片 / 看板共用的网络代理速览摘要和流量补丁。
const test = require('node:test');
const assert = require('node:assert/strict');
const glance = require('../../src/shared/network-glance.js');
const { BUILTIN_TYPES } = require('../../src/features/widgets/WidgetsOptions.js');
const { getBuiltinDefinition, publicBuiltinDefinition } = require('../../electron/main/services/widget-plugins/builtin.cjs');

test('网络速览从主代理组提取当前节点和延迟，只输出脱敏字段', () => {
  const summary = glance.summarize({
    status: 'running',
    mode: 'rule',
    systemProxy: true,
    tun: { active: true, enabled: true, pending: false },
    traffic: { up: 1536, down: 3 * 1024 ** 2, upTotal: 100, downTotal: 200, live: true },
    nodeQuick: {
      group: 'PROXY',
      current: '香港 01',
      groups: [
        { group: 'PROXY', current: '香港 01', nodes: [{ name: '香港 01', delay: 36 }] },
        { group: '游戏服务', current: '日本 02', nodes: [{ name: '日本 02', delay: 52 }] },
      ],
    },
    activeProfile: { rawYaml: 'must-not-leak', sourceUrl: 'https://secret.example' },
    nodes: { '香港 01': { server: 'secret.example' } },
  });

  assert.equal(summary.available, true);
  assert.equal(summary.running, true);
  assert.equal(summary.statusText, '运行中');
  assert.equal(summary.group, 'PROXY');
  assert.equal(summary.node, '香港 01');
  assert.equal(summary.delay, 36);
  assert.equal(summary.delayText, '36 ms');
  assert.equal(summary.upText, '1.5 KB/s');
  assert.equal(summary.downText, '3.0 MB/s');
  assert.equal(summary.live, true);
  assert.equal(summary.systemProxy, true);
  assert.equal(summary.tun, true);
  assert.equal(summary.tunEnabled, true);
  assert.equal(summary.tunPending, false);
  assert.equal(summary.rawYaml, undefined);
  assert.equal(summary.nodes, undefined);
  assert.equal(JSON.stringify(summary).includes('secret.example'), false);
});

test('网络速览对空快照、停止状态与非法延迟给出可展示的缺省值', () => {
  const empty = glance.summarize(null);
  assert.equal(empty.available, false);
  assert.equal(empty.running, false);
  assert.equal(empty.statusText, '未连接');
  assert.equal(empty.delayText, '--');
  assert.equal(empty.upText, '0 B/s');

  const stopped = glance.summarize({
    status: 'stopped',
    mode: 'global',
    nodeQuick: { group: 'PROXY', current: '日本 02', nodes: [{ name: '日本 02', delay: null }] },
  });
  assert.equal(stopped.available, true);
  assert.equal(stopped.running, false);
  assert.equal(stopped.statusText, '已停止');
  assert.equal(stopped.modeText, '全局');
  assert.equal(stopped.group, 'PROXY');
  assert.equal(stopped.node, '日本 02');
  assert.equal(stopped.delay, null);
  assert.equal(glance.summarize({ status: 'running', mode: 'direct' }).modeText, '直连');

  const pending = glance.summarize({
    status: 'running',
    tun: { active: false, enabled: true, pending: true },
  });
  assert.equal(pending.tun, false);
  assert.equal(pending.tunEnabled, true);
  assert.equal(pending.tunPending, true);
});

test('实时流量补丁只更新速率和累计值，不改写节点与可用状态', () => {
  const summary = glance.summarize({
    status: 'running',
    nodeQuick: { group: 'PROXY', current: '香港 01', nodes: [{ name: '香港 01', delay: 36 }] },
  });
  const merged = glance.mergeTraffic(summary, {
    up: 2048,
    down: 4096,
    upTotal: 500,
    downTotal: 700,
    live: true,
    node: '篡改节点',
  });
  assert.equal(merged.node, '香港 01');
  assert.equal(merged.delay, 36);
  assert.equal(merged.available, true);
  assert.equal(merged.running, true);
  assert.equal(merged.upText, '2.0 KB/s');
  assert.equal(merged.downText, '4.0 KB/s');
  assert.equal(merged.upTotal, 500);
  assert.equal(merged.downTotal, 700);
  assert.notEqual(merged, summary);
  assert.equal(summary.downTotal, 0);
  assert.equal(glance.mergeTraffic(null, { up: 1 }), null);
});

test('速率和延迟格式化覆盖边界与无效输入', () => {
  assert.equal(glance.formatRate(0), '0 B/s');
  assert.equal(glance.formatRate(512), '512 B/s');
  assert.equal(glance.formatRate(1024 ** 3 * 1.5), '1.5 GB/s');
  assert.equal(glance.formatRate(-1), '--');
  assert.equal(glance.formatRate('bad'), '--');
  assert.equal(glance.formatDelay(0), '0 ms');
  assert.equal(glance.formatDelay(35.6), '36 ms');
  assert.equal(glance.formatDelay(null), '--');
});

test('摘要再次进入渲染层时保持幂等，并携带趋势采样与路由版本', () => {
  const rawSamples = Array.from({ length: 64 }, (_, index) => ({
    at: index,
    up: index,
    down: index * 2,
    rawYaml: 'must-not-leak',
  }));
  const summary = glance.summarize({
    status: 'running',
    mode: 'global',
    routeVersion: 7,
    systemProxy: true,
    tun: { active: true, enabled: true, pending: false },
    traffic: { up: 2048, down: 4096, upTotal: 10, downTotal: 20, live: true, samples: rawSamples },
    nodeQuick: { group: 'PROXY', current: '香港 01', nodes: [{ name: '香港 01', delay: 36 }] },
  });
  assert.equal(summary.routeVersion, 7);
  assert.equal(summary.samples.length, 60);
  assert.deepEqual(summary.samples[0], { at: 4, up: 4, down: 8 });
  assert.equal(summary.samples.some((sample) => sample.rawYaml !== undefined), false);

  const normalized = glance.summarize(summary);
  assert.equal(normalized.node, '香港 01');
  assert.equal(normalized.delay, 36);
  assert.equal(normalized.downText, '4.0 KB/s');
  assert.equal(normalized.upText, '2.0 KB/s');
  assert.equal(normalized.tun, true);
  assert.equal(normalized.tunEnabled, true);
  assert.equal(normalized.tunPending, false);
  assert.equal(normalized.systemProxy, true);
  assert.equal(normalized.routeVersion, 7);
  assert.deepEqual(normalized.samples, summary.samples);
  assert.deepEqual(glance.summarize(glance.summarize(null)), glance.summarize(null));

  const patched = glance.mergeTraffic(summary, { up: 1024, down: 1024, samples: [{ at: 9, up: 1, down: 2 }] });
  assert.deepEqual(patched.samples, [{ at: 9, up: 1, down: 2 }]);
  const kept = glance.mergeTraffic(summary, { up: 1024, down: 1024 });
  assert.deepEqual(kept.samples, summary.samples);
});

test('趋势图按同一速率尺度生成双线和面积路径，空数据返回占位', () => {
  const chart = glance.buildTrafficChart(
    [
      { at: 1, up: 10, down: 30 },
      { at: 2, up: 20, down: 10 },
      { at: 3, up: 0, down: 20 },
    ],
    { width: 100, height: 44, top: 4, bottom: 42 }
  );
  assert.equal(chart.hasData, true);
  assert.equal(chart.count, 3);
  assert.equal(chart.maxRate, 30);
  assert.equal(chart.downLine, '2.0,4.0 50.0,29.3 98.0,16.7');
  assert.equal(chart.upLine, '2.0,29.3 50.0,16.7 98.0,42.0');
  assert.equal(chart.downArea, '0,42 2.0,4.0 50.0,29.3 98.0,16.7 100,42');
  assert.equal(chart.upArea, '0,42 2.0,29.3 50.0,16.7 98.0,42.0 100,42');

  const single = glance.buildTrafficChart([{ up: 0, down: 0 }], { width: 100, height: 44, top: 4, bottom: 42 });
  assert.equal(single.hasData, true);
  assert.equal(single.maxRate, 0);
  assert.match(single.downLine, /^50\.0,/);
  const empty = glance.buildTrafficChart(null);
  assert.equal(empty.hasData, false);
  assert.equal(empty.count, 0);
  assert.equal(empty.downLine, '');
});

test('网络代理作为内置小组件可添加一次，并且只提供看板与上岛', () => {
  const definition = getBuiltinDefinition('network-proxy');
  assert.ok(definition);
  assert.equal(definition.name, '网络代理');
  assert.equal(definition.icon, 'globe');
  assert.deepEqual(definition.types, ['看板', '上岛']);
  assert.equal(definition.surfaces.screen, false);
  assert.equal(definition.multiInstance, false);
  assert.equal(BUILTIN_TYPES.has('network-proxy'), true);
  assert.deepEqual(publicBuiltinDefinition(definition).surfaces, {
    board: true,
    island: true,
    compact: true,
    screen: false,
  });
});
