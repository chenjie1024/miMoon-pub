// 数据层集成测试：12 个业务 store 共享同一连接，关闭单个 store 不影响主连接。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openAppDatabase } = require('../../electron/main/db/database.cjs');
const { createSettingsStore } = require('../../electron/main/services/settings-store.cjs');
const { createWorkbenchStore } = require('../../electron/main/services/workbench-store.cjs');
const { createWidgetStore } = require('../../electron/main/services/widget-store.cjs');
const {
  createWidgetRepoStore,
} = require('../../electron/main/services/widget-repository/store.cjs');
const { createCalendarStore } = require('../../electron/main/services/calendar-store.cjs');
const { createAiStore } = require('../../electron/main/services/ai-store.cjs');
const { createNoteStore } = require('../../electron/main/services/note-store.cjs');
const { createWaterStore } = require('../../electron/main/services/water-store.cjs');
const { createFocusStore } = require('../../electron/main/services/focus-store.cjs');
const { createCareStore } = require('../../electron/main/services/care-store.cjs');
const { createLyricsStore } = require('../../electron/main/services/lyrics-store.cjs');
const { createNetworkStore } = require('../../electron/main/services/network/store.cjs');

function fakeCodec() {
  return {
    encrypt: (value) => 'enc:' + Buffer.from(String(value)).toString('base64'),
    decrypt: (value) =>
      value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString('utf8') : '',
  };
}

test('12 个业务 store 共用单一数据库连接，写入、关闭与重开均正常', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-store-integration-'));
  const file = path.join(dir, 'mimoon.db');
  let handle = null;
  const stores = [];
  try {
    handle = openAppDatabase(file);
    assert.equal(handle.ok, true);

    const settings = createSettingsStore(handle, path.join(dir, 'settings.json'));
    const workbench = createWorkbenchStore(
      handle,
      path.join(dir, 'workbench.json'),
      path.join(dir, 'workbench.db')
    );
    const widgets = createWidgetStore(handle);
    const widgetRepo = createWidgetRepoStore(handle);
    const calendar = createCalendarStore(handle);
    const ai = createAiStore(handle, { codec: fakeCodec() });
    const note = createNoteStore(handle);
    const water = createWaterStore(handle);
    const focus = createFocusStore(handle);
    const care = createCareStore(handle);
    const lyrics = createLyricsStore(handle);
    const network = createNetworkStore(handle);
    stores.push(
      settings,
      workbench,
      widgets,
      widgetRepo,
      calendar,
      ai,
      note,
      water,
      focus,
      care,
      lyrics,
      network
    );

    const now = Date.now();
    const day = '2026-12-16';

    settings.load();
    settings.set({ ...settings.get(), noticeAutoDismiss: 12 });
    settings.save();

    workbench.load();
    assert.equal(workbench.addTask({ title: '共享连接集成测试' }).ok, true);
    workbench.save();

    widgets.load();
    assert.equal(widgets.add('salary-timer', { flexMinutes: 15 }).ok, true);
    widgets.save();

    assert.equal(widgetRepo.saveConfig({ personal: { configured: true } }), true);
    assert.equal(
      widgetRepo.upsertInstall({
        id: 'hello-widget',
        version: '1.0.0',
        repoId: 'personal',
        repoUrl: 'https://example.com/index.json',
        sha256: 'a'.repeat(64),
      }),
      true
    );

    calendar.load();
    assert.equal(calendar.saveEntry({ day, kind: 'diary', body: '集成测试日记' }).ok, true);

    ai.load();
    assert.equal(ai.save({ enabled: true, consent: true }, 'sk-integration').ok, true);
    assert.equal(ai.runtime().apiKey, 'sk-integration');

    note.load();
    note.set({ ...note.get(), pinnedTaskIds: ['task-pinned'] });
    note.save();

    assert.equal(water.add(day, 250, now).ml, 250);
    assert.equal(
      focus.saveActive({
        sessionId: 'focus-integration',
        day,
        startedAt: now,
        totalMs: 25 * 60 * 1000,
        status: 'running',
      }),
      true
    );
    assert.equal(care.mark('integration-care', now, day, 'care').key, 'integration-care');
    assert.equal(
      lyrics.put({
        key: 'track-integration',
        status: 'plain',
        source: 'manual',
        lrc: '[00:00]hello',
        updatedAt: now,
      }).key,
      'track-integration'
    );
    network.addProfile({
      id: 'network-integration',
      name: '集成测试订阅',
      rawYaml: 'proxies: []\n',
      nodeCount: 0,
    });
    assert.equal(network.saveSettings({ mixedPort: 7890 }).mixedPort, 7890);

    // 模拟退出时逐个关闭：共享连接必须保持可用，不能被单个 store 提前关闭。
    lyrics.close();
    settings.close();
    workbench.close();
    widgetRepo.close();
    widgets.close();
    calendar.close();
    note.close();
    water.close();
    focus.close();
    care.close();
    ai.close();
    network.close();

    assert.equal(handle.isOpen(), true);
    const counts = {};
    for (const table of [
      'app_settings',
      'workbench_tasks',
      'widgets',
      'widget_repo_settings',
      'widget_plugin_installs',
      'calendar_entries',
      'ai_settings',
      'note_settings',
      'note_pinned_tasks',
      'water_days',
      'focus_sessions',
      'care_marks',
      'lyrics_cache',
      'network_settings',
      'network_profiles',
    ]) {
      counts[table] = handle.db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;
    }
    assert.equal(counts.app_settings, 1);
    assert.equal(counts.workbench_tasks, 1);
    assert.equal(counts.widgets, 1);
    assert.equal(counts.widget_repo_settings, 1);
    assert.equal(counts.widget_plugin_installs, 1);
    assert.equal(counts.calendar_entries, 1);
    assert.equal(counts.ai_settings, 1);
    assert.equal(counts.note_settings, 1);
    assert.equal(counts.note_pinned_tasks, 1);
    assert.equal(counts.water_days, 1);
    assert.equal(counts.focus_sessions, 1);
    assert.equal(counts.care_marks, 1);
    assert.equal(counts.lyrics_cache, 1);
    assert.equal(counts.network_settings, 1);
    assert.equal(counts.network_profiles, 1);
    handle.close();
    handle = null;

    handle = openAppDatabase(file);
    assert.equal(handle.ok, true);
    assert.equal(handle.schemaVersion, 4);
    assert.equal(handle.migration.applied.length, 0);
    assert.equal(handle.db.prepare('SELECT COUNT(*) AS total FROM workbench_tasks').get().total, 1);
    assert.equal(
      handle.db.prepare('SELECT COUNT(*) AS total FROM network_profiles').get().total,
      1
    );
  } finally {
    for (const store of stores) {
      try {
        store.close();
      } catch {
        // 清理阶段吞掉重复关闭异常。
      }
    }
    if (handle) handle.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
