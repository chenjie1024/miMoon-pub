// 订阅内容比较与自动更新排期：忽略无意义排版差异，按启用时间和最近检查时间计算到期。
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeProfileContent,
  sameProfileContent,
  validAutoInterval,
  assertAutoInterval,
  nextAutoUpdateAt,
  isAutoUpdateDue,
  pickDueAutoUpdates,
  nextScheduledAutoUpdate,
} = require('../../electron/main/services/network/subscription-update.cjs');
const {
  AUTO_UPDATE_MIN_MINUTES,
  AUTO_UPDATE_MAX_MINUTES,
  AUTO_UPDATE_DEFAULT_MINUTES,
} = require('../../electron/main/services/network/constants.cjs');

test('订阅比较忽略 BOM、换行和首尾空白，但保留配置字段差异', () => {
  assert.equal(normalizeProfileContent('\uFEFFproxies:\r\n  - name: HK\r\n'), 'proxies:\n  - name: HK');
  assert.equal(sameProfileContent('proxies:\n  - name: HK', '\uFEFFproxies:\r\n  - name: HK\r\n\r\n'), true);
  assert.equal(sameProfileContent('proxies: []', 'proxies: [{name: HK}]'), false);
  assert.equal(sameProfileContent('', '   '), true);
  assert.equal(sameProfileContent(null, undefined), true);
});

test('自动更新间隔只接受整数范围并给出默认值或中文错误', () => {
  assert.equal(validAutoInterval(60), 60);
  assert.equal(validAutoInterval(String(1440)), 1440);
  assert.equal(validAutoInterval(1), AUTO_UPDATE_DEFAULT_MINUTES);
  assert.equal(validAutoInterval(1.5), AUTO_UPDATE_DEFAULT_MINUTES);
  assert.equal(validAutoInterval('nope'), AUTO_UPDATE_DEFAULT_MINUTES);
  assert.equal(validAutoInterval(AUTO_UPDATE_MAX_MINUTES + 1, 100), 100);
  assert.equal(assertAutoInterval(AUTO_UPDATE_MIN_MINUTES), AUTO_UPDATE_MIN_MINUTES);
  assert.equal(assertAutoInterval(AUTO_UPDATE_MAX_MINUTES), AUTO_UPDATE_MAX_MINUTES);
  for (const bad of [AUTO_UPDATE_MIN_MINUTES - 1, AUTO_UPDATE_MAX_MINUTES + 1, 20.5, '60m', null, NaN]) {
    assert.throws(() => assertAutoInterval(bad), /15 分钟至 30 天/);
  }
});

test('下次自动更新取最近检查与启用时间的较晚者，禁用时为 0', () => {
  const record = { enabled: true, intervalMinutes: 60, enabledAt: 1000, lastCheckedAt: 0 };
  assert.equal(nextAutoUpdateAt(record), 1000 + 60 * 60 * 1000);
  assert.equal(nextAutoUpdateAt({ ...record, lastCheckedAt: 5000 }), 5000 + 60 * 60 * 1000);
  assert.equal(nextAutoUpdateAt({ ...record, lastCheckedAt: 500 }), 1000 + 60 * 60 * 1000);
  assert.equal(nextAutoUpdateAt({ ...record, enabled: false }), 0);
  assert.equal(nextAutoUpdateAt({ ...record, enabledAt: 0, lastCheckedAt: 0 }), 0);
  assert.equal(nextAutoUpdateAt({ ...record, intervalMinutes: 1 }), 1000 + AUTO_UPDATE_DEFAULT_MINUTES * 60 * 1000);
  assert.equal(nextAutoUpdateAt(null), 0);
});

test('到期判断包含边界时刻，只挑选带地址的 URL 订阅并按到期时间排序', () => {
  const now = 100_000_000;
  const settings = {
    subscriptionAutoUpdate: {
      a: { enabled: true, intervalMinutes: 60, enabledAt: 0, lastCheckedAt: now - 60 * 60 * 1000 },
      b: { enabled: true, intervalMinutes: 30, enabledAt: 0, lastCheckedAt: now - 30 * 60 * 1000 - 1 },
      c: { enabled: false, intervalMinutes: 30, enabledAt: 0, lastCheckedAt: 0 },
      local: { enabled: true, intervalMinutes: 15, enabledAt: 1, lastCheckedAt: 1 },
      missing: { enabled: true, intervalMinutes: 15, enabledAt: 1, lastCheckedAt: 1 },
    },
  };
  const profiles = [
    { id: 'a', sourceType: 'url', sourceUrl: 'https://a.example/sub' },
    { id: 'b', sourceType: 'url', sourceUrl: 'https://b.example/sub' },
    { id: 'c', sourceType: 'url', sourceUrl: 'https://c.example/sub' },
    { id: 'local', sourceType: 'yaml', sourceUrl: '' },
    { id: 'missing', sourceType: 'url', sourceUrl: 'https://missing.example/sub' },
    { id: 'ghost', sourceType: 'url', sourceUrl: 'https://ghost.example/sub' },
  ];
  assert.equal(isAutoUpdateDue(settings.subscriptionAutoUpdate.a, now), true);
  assert.equal(isAutoUpdateDue(settings.subscriptionAutoUpdate.a, now - 1), false);
  assert.equal(isAutoUpdateDue(settings.subscriptionAutoUpdate.b, now), true);
  const due = pickDueAutoUpdates(profiles, settings, now);
  assert.deepEqual(due.map((item) => item.profileId), ['missing', 'b', 'a']);
  assert.equal(due[0].dueAt, 1 + 15 * 60 * 1000);
  assert.deepEqual(pickDueAutoUpdates(null, null, now), []);
});

test('排期挑选最近一条尚未到期的已启用 URL 订阅，忽略本地配置和尚未启用的记录', () => {
  const now = 100_000_000;
  const settings = {
    subscriptionAutoUpdate: {
      a: { enabled: true, intervalMinutes: 60, enabledAt: 0, lastCheckedAt: now - 30 * 60 * 1000 },
      b: { enabled: true, intervalMinutes: 30, enabledAt: 0, lastCheckedAt: now },
      c: { enabled: false, intervalMinutes: 15, enabledAt: 0, lastCheckedAt: 0 },
      local: { enabled: true, intervalMinutes: 15, enabledAt: 0, lastCheckedAt: now },
    },
  };
  const profiles = [
    { id: 'local', sourceType: 'yaml', sourceUrl: '' },
    { id: 'c', sourceType: 'url', sourceUrl: 'https://c.example/sub' },
    { id: 'a', sourceType: 'url', sourceUrl: 'https://a.example/sub' },
    { id: 'b', sourceType: 'url', sourceUrl: 'https://b.example/sub' },
  ];
  assert.deepEqual(nextScheduledAutoUpdate(profiles, settings), {
    profileId: 'a',
    dueAt: now + 30 * 60 * 1000,
  });
  settings.subscriptionAutoUpdate.b.lastCheckedAt = now - 60 * 60 * 1000;
  assert.deepEqual(nextScheduledAutoUpdate(profiles, settings), {
    profileId: 'b',
    dueAt: now - 30 * 60 * 1000,
  });
  assert.equal(nextScheduledAutoUpdate(profiles, { subscriptionAutoUpdate: {} }), null);
  assert.equal(nextScheduledAutoUpdate(null, null), null);
});
