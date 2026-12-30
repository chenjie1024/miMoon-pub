// 设置迁移：旧版自动收回默认 8 秒，新版本默认不自动收回。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const { createSettingsStore } = require('../electron/main/services/settings-store.cjs');

test('小手开关默认关闭，保存后重新打开仍然开启', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-hands-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const firstStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const initial = firstStore.load();
    assert.equal(initial.handsEnabled, false);
    assert.equal(initial.handsTypingEnabled, false);
    assert.equal(initial.handsKeycapsEnabled, true);
    assert.equal(initial.handsFollowEnabled, true);
    firstStore.set({
      ...initial,
      handsEnabled: true,
      handsTypingEnabled: true,
      handsKeycapsEnabled: false,
      handsFollowEnabled: false,
    });
    firstStore.save();
    firstStore.close();

    const secondStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const next = secondStore.load();
    assert.equal(next.handsEnabled, true);
    assert.equal(next.handsTypingEnabled, true);
    assert.equal(next.handsKeycapsEnabled, false);
    assert.equal(next.handsFollowEnabled, false);
    secondStore.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('小球动效默认标准，关闭表情保留档位，非法值回退标准', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-motion-'));
  const open = () => createSettingsStore(path.join(dir, 'mimoon.db'), path.join(dir, 'settings.json'));
  let store = open();
  try {
    const initial = store.load();
    assert.equal(initial.ballMotionLevel, 'standard');
    store.set({ ...initial, ballExpressionEnabled: false, ballMotionLevel: 'lively' });
    store.save();
    store.close();
    store = open();
    const saved = store.load();
    assert.equal(saved.ballMotionLevel, 'lively');
    assert.equal(store.set({ ...saved, ballMotionLevel: 'quiet' }).ballMotionLevel, 'quiet');
    assert.equal(store.set({ ...saved, ballMotionLevel: 'unknown' }).ballMotionLevel, 'standard');
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('听歌舞动默认开启，关闭后持久化，非法值回落到开启', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-music-dance-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const firstStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const initial = firstStore.load();
    assert.equal(initial.ballMusicDance, true);
    firstStore.set({ ...initial, ballMusicDance: false });
    firstStore.save();
    firstStore.close();

    const secondStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const next = secondStore.load();
    assert.equal(next.ballMusicDance, false);
    assert.equal(secondStore.set({ ...next, ballMusicDance: 'no' }).ballMusicDance, true);
    secondStore.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('歌词默认关闭，模式和三个开关按白名单保存', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-lyrics-settings-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const first = createSettingsStore(file, path.join(dir, 'settings.json'));
    const initial = first.load();
    assert.equal(initial.lyricsEnabled, false);
    assert.equal(initial.lyricsMode, 'chip');
    assert.equal(initial.lyricsOnlineMatch, false);
    assert.equal(initial.lyricsCardPlayback, false);
    assert.equal(initial.lyricsCardPinned, false);
    assert.equal(initial.lyricsCardPlaced, false);
    assert.equal(initial.lyricsCardX, 0);
    assert.equal(initial.lyricsCardY, 0);
    assert.equal(initial.lyricsTakeoverWidth, 'auto');
    assert.equal(initial.lyricsScript, 'original');
    const next = first.set({
      ...initial,
      lyricsEnabled: true,
      lyricsMode: 'takeover',
      lyricsOnlineMatch: true,
      lyricsCardPlayback: true,
      lyricsCardPinned: true,
      lyricsCardPlaced: true,
      lyricsCardX: 123,
      lyricsCardY: -45,
      lyricsTakeoverWidth: 'fixed',
      lyricsScript: 'simplified',
    });
    assert.equal(next.lyricsMode, 'takeover');
    assert.equal(next.lyricsOnlineMatch, true);
    first.save();
    first.close();

    const second = createSettingsStore(file, path.join(dir, 'settings.json'));
    const restored = second.load();
    assert.equal(restored.lyricsEnabled, true);
    assert.equal(restored.lyricsMode, 'takeover');
    assert.equal(restored.lyricsCardPlayback, true);
    assert.equal(restored.lyricsCardPinned, true);
    assert.equal(restored.lyricsCardPlaced, true);
    assert.equal(restored.lyricsCardX, 123);
    assert.equal(restored.lyricsCardY, -45);
    assert.equal(restored.lyricsTakeoverWidth, 'fixed');
    assert.equal(restored.lyricsScript, 'simplified');
    assert.equal(second.set({ ...restored, lyricsMode: 'bad' }).lyricsMode, 'chip');
    assert.equal(second.set({ ...restored, lyricsTakeoverWidth: 'bad' }).lyricsTakeoverWidth, 'auto');
    assert.equal(second.set({ ...restored, lyricsScript: 'bad' }).lyricsScript, 'original');
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('旧设置里的自动收回默认值迁移为 0，之后的用户选择保持不变', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-settings-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const db = new DatabaseSync(file);
    db.exec(`
      CREATE TABLE app_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    db.prepare(
      'INSERT INTO app_settings (id, payload_json, updated_at) VALUES (1, ?, ?)'
    ).run(
      JSON.stringify({
        noticeSedentaryEnabled: true,
        noticeAutoDismiss: 8,
      }),
      Date.now()
    );
    db.close();

    const firstStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const first = firstStore.load();
    assert.equal(first.noticeAutoDismiss, 0);
    assert.equal(first.noticeAutoDismissMigrated, true);
    firstStore.close();

    const secondStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const second = secondStore.load();
    assert.equal(second.noticeAutoDismiss, 0);
    secondStore.close();

    const thirdStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const third = thirdStore.load();
    thirdStore.set({ ...third, noticeAutoDismiss: 12 });
    thirdStore.save();
    thirdStore.close();

    const fourthStore = createSettingsStore(file, path.join(dir, 'settings.json'));
    const fourth = fourthStore.load();
    assert.equal(fourth.noticeAutoDismiss, 12);
    fourthStore.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('灵动岛材质、紧凑模式和隐藏金额独立持久化，未知材质回到乳白磨砂', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-island-'));
  const open = () => createSettingsStore(path.join(dir, 'data.db'), path.join(dir, 'legacy.json'));
  let store = open();
  try {
    const initial = store.load();
    assert.equal(initial.islandMaterial, 'milk');
    assert.equal(initial.ballMaterial, 'classic');
    store.set({ ...initial, islandMaterial: 'ink', ballMaterial: 'glass', islandCompact: true, islandHideSalary: true });
    store.save();
    store.close();
    store = open();
    const next = store.load();
    assert.equal(next.islandMaterial, 'ink');
    assert.equal(next.ballMaterial, 'glass');
    assert.equal(store.set({ ...next, ballMaterial: 'invalid' }).ballMaterial, 'classic');
    assert.equal(next.islandCompact, true);
    assert.equal(next.islandHideSalary, true);
    assert.equal(next.ballColor, initial.ballColor);
    assert.equal(store.set({ ...next, islandMaterial: 'unknown' }).islandMaterial, 'milk');
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('左键菜单默认六项含网络，按固定顺序去重并最多保留六项', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-ball-menu-'));
  const file = path.join(dir, 'mimoon.db');
  const open = () => createSettingsStore(file, path.join(dir, 'settings.json'));
  let store = open();
  try {
    const initial = store.load();
    const defaultMenu = ['openQuickCreate', 'openSearch', 'openWorkbench', 'openWidgets', 'openNetwork', 'openSettings'];
    assert.deepEqual(initial.ballMenuItems, defaultMenu);

    const custom = store.set({
      ...initial,
      ballMenuItems: ['openSettings', 'openNetwork', 'openSearch', 'openNetwork', 'not-a-command', 42],
    });
    assert.deepEqual(custom.ballMenuItems, ['openSearch', 'openNetwork', 'openSettings']);
    store.save();
    store.close();
    store = open();
    assert.deepEqual(store.load().ballMenuItems, ['openSearch', 'openNetwork', 'openSettings']);

    const all = store.set({
      ...store.load(),
      ballMenuItems: [
        'openSettings',
        'openQuickCreate',
        'openSearch',
        'openWorkbench',
        'openWidgets',
        'openConvert',
        'openNetwork',
      ],
    });
    assert.deepEqual(all.ballMenuItems, [
      'openQuickCreate',
      'openSearch',
      'openWorkbench',
      'openWidgets',
      'openConvert',
      'openNetwork',
    ]);
    for (const invalid of [[], ['unknown'], 'openSearch', null]) {
      assert.deepEqual(store.set({ ...all, ballMenuItems: invalid }).ballMenuItems, defaultMenu);
    }
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
