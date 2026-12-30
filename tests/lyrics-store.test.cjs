// 歌词缓存：清洗、重开持久化、偏移单独更新和负缓存有效期。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLyricsStore } = require('../electron/main/services/lyrics-store.cjs');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-lyrics-'));
  return { dir, file: path.join(dir, 'mimoon.db') };
}

test('歌词缓存写入、清洗并在重启后保留', () => {
  const { dir, file } = tempFile();
  try {
    const first = createLyricsStore(file);
    const saved = first.put({
      key: 'song-1',
      title: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      durationMs: 269000,
      status: 'synced',
      source: 'manual',
      lrc: '[00:01.00]故事的小黄花',
      offsetMs: 120,
      externalId: 'abc',
      expiresAt: 0,
    });
    assert.equal(saved.offsetMs, 120);
    assert.equal(first.stats().count, 1);
    first.close();

    const second = createLyricsStore(file);
    const restored = second.get('song-1');
    assert.equal(restored.status, 'synced');
    assert.equal(restored.source, 'manual');
    assert.equal(restored.lrc, '[00:01.00]故事的小黄花');
    assert.equal(restored.offsetMs, 120);
    second.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('偏移只改当前行，未知歌曲返回 null', () => {
  const { dir, file } = tempFile();
  try {
    const store = createLyricsStore(file);
    store.put({ key: 'song', title: 'T', status: 'plain', source: 'lrclib', lrc: '文本', offsetMs: 0 });
    const next = store.setOffset('song', 99999);
    assert.equal(next.offsetMs, 3000);
    assert.equal(store.get('song').lrc, '文本');
    assert.equal(store.setOffset('missing', 100), null);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('未知状态/来源回落到安全值，负缓存可以按 key 删除', () => {
  const { dir, file } = tempFile();
  try {
    const store = createLyricsStore(file);
    const saved = store.put({
      key: 'none-1',
      title: '纯音乐',
      status: 'bad',
      source: 'bad',
      expiresAt: 123,
      offsetMs: -9999,
    });
    assert.equal(saved.status, 'none');
    assert.equal(saved.source, 'lrclib');
    assert.equal(saved.offsetMs, -3000);
    store.remove('none-1');
    assert.equal(store.get('none-1'), null);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
