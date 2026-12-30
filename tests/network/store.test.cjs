// 网络代理本地存储：白名单清洗、订阅增删改与 SQLite 生命周期。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { DATABASE_HANDLE } = require('../../electron/main/db/database.cjs');

const { createNetworkStore, validMixedPort, sanitizeSettings } = require('../../electron/main/services/network/store.cjs');

test('设置清洗去掉未知字段与越界端口', () => {
  assert.equal(validMixedPort(17890), 17890);
  assert.equal(validMixedPort(80), 7890);
  assert.equal(validMixedPort('nope'), 7890);
  const settings = sanitizeSettings({
    activeProfileId: ' p1 ',
    mode: 'global',
    systemProxy: 1,
    tunEnabled: true,
    tunStack: 'bogus',
    mixedPort: 99999,
    selections: { ' p1 ': { ' PROXY ': ' HK 01 ' }, empty: {} },
    evil: 'drop-me',
  });
  assert.deepEqual(settings, {
    activeProfileId: 'p1',
    mode: 'global',
    systemProxy: false,
    tunEnabled: true,
    tunStack: 'system',
    mixedPort: 7890,
    selections: { p1: { PROXY: 'HK 01' } },
    nodePreferences: {},
    subscriptionUsage: {},
    subscriptionAutoUpdate: {},
    usageReminder: { enabled: true, thresholdPercent: 10, expireDays: 3, notified: {} },
    proxyBackup: null,
  });
  assert.equal(Object.hasOwn(settings, 'evil'), false);
});

test('流量提醒设置按白名单清洗并保留有效通知记录', () => {
  const settings = sanitizeSettings({
    usageReminder: {
      enabled: false,
      thresholdPercent: 250,
      expireDays: -4,
      notified: {
        p1: { low: 10.9, expire: 1893456000.8, evil: 'drop-me' },
        p2: { low: 0, expire: -1 },
        '': { low: 10 },
        p3: 'bad',
      },
    },
  });
  assert.deepEqual(settings.usageReminder, {
    enabled: false,
    thresholdPercent: 100,
    expireDays: 0,
    notified: { p1: { low: 10, expire: 1893456000 } },
  });
  const fallback = sanitizeSettings({
    usageReminder: { enabled: true, thresholdPercent: 'bad', expireDays: null },
  });
  assert.deepEqual(fallback.usageReminder, {
    enabled: true,
    thresholdPercent: 10,
    expireDays: 0,
    notified: {},
  });
});

test('订阅、设置与代理备份在重新打开数据库后仍然存在', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-store-'));
  const file = path.join(dir, 'mimoon.db');
  let store = null;
  try {
    store = createNetworkStore(file);
    store.saveSettings({
      activeProfileId: 'p1',
      mode: 'rule',
      tunEnabled: true,
      tunStack: 'mixed',
      mixedPort: 17890,
      selections: { p1: { PROXY: 'HK 01' } },
      subscriptionUsage: { p1: { upload: 2, download: 4, total: 10, checkedAt: 123, secret: 'ignored' } },
    });
    const added = store.addProfile({
      id: 'p1',
      name: '机场',
      sourceType: 'url',
      sourceUrl: 'https://example.com/sub.yaml',
      rawYaml: 'proxies: []',
      nodeCount: 3,
    });
    assert.equal(added.id, 'p1');
    assert.equal(added.sourceType, 'url');
    assert.throws(() => store.addProfile({ id: 'p1', rawYaml: 'x' }), /订阅标识重复/);
    const unnamed = store.addProfile({ id: 'p2', rawYaml: 'x' });
    assert.equal(unnamed.name, '未命名订阅');
    assert.equal(unnamed.sourceType, 'yaml');
    assert.equal(store.listProfiles().length, 2);
    assert.equal(store.countProfiles(), 2);
    assert.ok(store.listProfiles().every((item) => !Object.hasOwn(item, 'rawYaml')));
    store.updateProfile('p1', { name: '新名字', rawYaml: 'changed', nodeCount: 9 });
    assert.equal(store.getProfile('p1').name, '新名字');
    assert.equal(store.getProfile('p1').rawYaml, 'changed');
    store.saveSettings({
      proxyBackup: {
        ProxyEnable: { exists: false, type: 'DWORD', value: '' },
        ProxyServer: { exists: true, type: 'SZ', value: 'corp:8080' },
        applied: { ProxyEnable: 1, ProxyServer: '127.0.0.1:17890', ProxyOverride: 'localhost' },
      },
    });
    store.close();

    store = createNetworkStore(file);
    const settings = store.getSettings();
    assert.equal(settings.activeProfileId, 'p1');
    assert.equal(settings.mixedPort, 17890);
    assert.equal(settings.tunStack, 'mixed');
    assert.deepEqual(settings.selections, { p1: { PROXY: 'HK 01' } });
    assert.deepEqual(settings.subscriptionUsage.p1, { upload: 2, download: 4, total: 10, checkedAt: 123, expire: null });
    assert.equal(settings.proxyBackup.ProxyServer.value, 'corp:8080');
    assert.equal(settings.proxyBackup.applied.ProxyEnable, 1);
    assert.equal(store.getProfile('p1').rawYaml, 'changed');
    assert.equal(store.removeProfile('p2'), true);
    assert.equal(store.removeProfile('p2'), false);
    assert.equal(store.listProfiles().length, 1);
  } finally {
    if (store) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('列表和计数在 SQLite 查询阶段跳过 YAML，仅单条详情读取原文', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let reads = 0;
  db.function('read_yaml', () => {
    reads++;
    return 'proxies: []';
  });
  db.exec(`CREATE VIEW network_profiles AS SELECT 'p' AS profile_id, '订阅' AS name,
    'yaml' AS source_type, '' AS source_url, read_yaml() AS raw_yaml,
    1 AS node_count, 1 AS created_at, 1 AS updated_at`);
  const store = createNetworkStore({ ok: true, [DATABASE_HANDLE]: true, db });
  assert.equal(store.countProfiles(), 1);
  assert.equal(store.listProfiles()[0].id, 'p');
  assert.equal(reads, 0);
  assert.equal(store.getProfile('p').rawYaml, 'proxies: []');
  assert.equal(reads, 1);
});

test('没有数据库时退回内存存储，不抛出异常', () => {
  const store = createNetworkStore();
  try {
    store.saveSettings({ mixedPort: 18000 });
    store.addProfile({ id: 'mem', name: '内存', rawYaml: 'x' });
    assert.equal(store.getSettings().mixedPort, 18000);
    assert.equal(store.getProfile('mem').name, '内存');
    assert.equal(store.getProfile('mem').rawYaml, 'x');
    assert.equal(store.countProfiles(), 1);
    assert.equal(Object.hasOwn(store.listProfiles()[0], 'rawYaml'), false);
  } finally {
    store.close();
  }
});

test('自动更新记录按订阅清洗并限制可选状态与间隔', () => {
  const settings = sanitizeSettings({
    subscriptionAutoUpdate: {
      p1: {
        enabled: true,
        intervalMinutes: 999999,
        enabledAt: 10,
        lastCheckedAt: 20,
        lastStatus: 'error',
        lastMethod: 'hot',
        lastMessage: ' 失败原因 ',
        secret: 'drop-me',
      },
      p2: { enabled: 'yes', intervalMinutes: 30, lastStatus: 'bogus', lastMethod: 'bogus' },
      '  ': { enabled: true },
    },
  });
  assert.deepEqual(settings.subscriptionAutoUpdate, {
    p1: {
      enabled: true,
      intervalMinutes: 1440,
      enabledAt: 10,
      lastCheckedAt: 20,
      lastUpdatedAt: 0,
      lastStatus: 'error',
      lastMethod: 'hot',
      lastMessage: '失败原因',
    },
    p2: {
      enabled: false,
      intervalMinutes: 30,
      enabledAt: 0,
      lastCheckedAt: 0,
      lastUpdatedAt: 0,
      lastStatus: '',
      lastMethod: '',
      lastMessage: '',
    },
  });
});

test('节点收藏与最近使用按订阅清洗、去重并限制数量', () => {
  const favorites = Array.from({ length: 105 }, (_, index) => ` 收藏 ${index} `);
  favorites.push('收藏 0', '', 12);
  const recent = Array.from({ length: 15 }, (_, index) => `最近 ${index}`);
  const settings = sanitizeSettings({
    nodePreferences: {
      ' p1 ': { favorites, recent, evil: 'drop-me' },
      bad: { favorites: 'not-array', recent: null },
      p2: { favorites: [' 香港 01 '], recent: ['香港 01'] },
    },
  });
  assert.deepEqual(Object.keys(settings.nodePreferences), ['p1', 'p2']);
  assert.equal(settings.nodePreferences.p1.favorites.length, 100);
  assert.equal(settings.nodePreferences.p1.favorites[0], '收藏 0');
  assert.equal(settings.nodePreferences.p1.recent.length, 12);
  assert.equal(settings.nodePreferences.p1.recent[0], '最近 0');
  assert.equal(Object.hasOwn(settings.nodePreferences.p1, 'evil'), false);
  assert.deepEqual(settings.nodePreferences.p2, { favorites: ['香港 01'], recent: ['香港 01'] });
});

test('订阅回滚副本独立持久化，删除订阅会一并清理且列表不读取 YAML', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-revision-'));
  const file = path.join(dir, 'mimoon.db');
  let store = null;
  try {
    store = createNetworkStore(file);
    store.addProfile({ id: 'p1', name: '机场', rawYaml: 'current', nodeCount: 2 });
    store.addProfile({ id: 'p2', name: '本地', rawYaml: 'local' });
    assert.equal(store.listProfiles()[0].hasPrevious, false);
    assert.equal(store.getRevision('p1'), null);
    store.updateProfile('p1', { rawYaml: 'new-current' });
    store.saveRevision('p1', { rawYaml: 'old-current', nodeCount: 1, savedAt: 12345 });
    const listed = store.listProfiles().find((item) => item.id === 'p1');
    assert.equal(listed.hasPrevious, true);
    assert.equal(listed.revisionSavedAt, 12345);
    assert.equal(store.getRevision('p1').rawYaml, 'old-current');
    assert.equal(store.getProfile('p1').rawYaml, 'new-current');
    store.close();

    store = createNetworkStore(file);
    assert.equal(store.getRevision('p1').rawYaml, 'old-current');
    assert.equal(store.getRevision('p1').nodeCount, 1);
    assert.equal(store.getRevision('p1').savedAt, 12345);
    assert.equal(store.clearRevision('p1'), true);
    assert.equal(store.clearRevision('p1'), false);
    assert.equal(store.getRevision('p1'), null);
    assert.equal(store.listProfiles()[0].hasPrevious, false);
    store.saveRevision('p1', { rawYaml: 'old-current', nodeCount: 1, savedAt: 12345 });
    assert.equal(store.removeProfile('p1'), true);
    assert.equal(store.getRevision('p1'), null);
    store.close();
    store = createNetworkStore(file);
    assert.equal(store.getRevision('p1'), null);
  } finally {
    if (store) store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
