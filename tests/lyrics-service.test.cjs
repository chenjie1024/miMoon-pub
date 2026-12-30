// 歌词编排：缓存优先、在线兜底、切歌丢弃旧结果、导入与偏移。
const test = require('node:test');
const assert = require('node:assert/strict');

const { createLyricsService, trackKey } = require('../electron/main/services/lyrics-service.cjs');

function fakeStore() {
  const rows = new Map();
  return {
    rows,
    get: (key) => (rows.has(key) ? { ...rows.get(key) } : null),
    put(entry) {
      const row = {
        ...entry,
        offsetMs: Number(entry.offsetMs) || 0,
        expiresAt: Number(entry.expiresAt) || 0,
      };
      rows.set(row.key, row);
      return { ...row };
    },
    setOffset(key, value) {
      if (!rows.has(key)) return null;
      const row = rows.get(key);
      row.offsetMs = value;
      return { ...row };
    },
    remove(key) {
      rows.delete(key);
    },
    clear() {
      rows.clear();
    },
    stats() {
      return { count: rows.size, bytes: 0 };
    },
  };
}

const MEDIA = {
  playing: true,
  source: 'cloudmusic.exe',
  title: '晴天',
  artist: '周杰伦',
  album: '叶惠美',
  durationMs: 269000,
  positionMs: 10000,
  sampledAt: 1000,
};

function createService(overrides = {}) {
  const store = overrides.store || fakeStore();
  const settings = { lyricsEnabled: true, lyricsOnlineMatch: false, ...(overrides.settings || {}) };
  const events = [];
  const provider =
    overrides.provider ||
    {
      fetchLyrics: async () => ({
        status: 'synced',
        source: 'lrclib',
        lrc: '[00:01.00]故事的小黄花\n[00:10.00]从出生那年就飘着',
        externalId: '1',
      }),
    };
  const service = createLyricsService({
    store,
    provider,
    getSettings: () => settings,
    onState: (state, meta) => events.push({ state, meta }),
  });
  return { service, store, settings, events, provider };
}

test('缓存命中直接显示，不请求网络；切歌清空旧词', () => {
  const { service, store, events } = createService();
  const key = trackKey(MEDIA);
  store.put({
    key,
    title: MEDIA.title,
    artist: MEDIA.artist,
    album: MEDIA.album,
    durationMs: MEDIA.durationMs,
    status: 'synced',
    source: 'manual',
    lrc: '[00:01.00]缓存歌词',
    offsetMs: 200,
    expiresAt: 0,
  });
  service.updateMedia(MEDIA);
  const latest = events.at(-1).state;
  assert.equal(latest.lyrics.status, 'synced');
  assert.equal(latest.lyrics.lines[0].text, '缓存歌词');
  assert.equal(latest.lyrics.offsetMs, 200);

  const next = { ...MEDIA, title: '七里香', durationMs: 299000, positionMs: 0 };
  service.updateMedia(next);
  assert.equal(events.at(-1).state.track.title, '七里香');
  assert.equal(events.at(-1).state.lyrics.lines.length, 0);
});

test('在线开启时自动匹配、写入缓存并带来源；关闭时不请求', async () => {
  let calls = 0;
  const provider = {
    fetchLyrics: async () => {
      calls += 1;
      return { status: 'synced', source: 'lrclib', lrc: '[00:01.00]在线歌词' };
    },
  };
  const online = createService({ provider, settings: { lyricsOnlineMatch: true } });
  online.service.updateMedia(MEDIA);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);
  const latest = online.events.at(-1).state;
  assert.equal(latest.lyrics.status, 'synced');
  assert.equal(latest.lyrics.source, 'lrclib');
  assert.equal(online.store.rows.size, 1);

  const offline = createService({ settings: { lyricsOnlineMatch: false } });
  offline.service.updateMedia(MEDIA);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);
  assert.equal(offline.events.at(-1).state.lyrics.status, 'none');
});

test('切歌后旧请求返回也不会覆盖新歌', async () => {
  let resolveFirst = null;
  let calls = 0;
  const provider = {
    fetchLyrics: () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return new Promise(() => {});
    },
  };
  const { service, events } = createService({ provider, settings: { lyricsOnlineMatch: true } });
  service.updateMedia(MEDIA);
  service.updateMedia({ ...MEDIA, title: '新歌', durationMs: 180000, positionMs: 0 });
  resolveFirst({ status: 'synced', source: 'lrclib', lrc: '[00:01.00]旧歌歌词' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const latest = events.at(-1).state;
  assert.equal(latest.track.title, '新歌');
  assert.equal(latest.lyrics.lines.length, 0);
});

test('手动导入优先于在线，偏移单独保存并广播', () => {
  const { service, store, events } = createService({ settings: { lyricsOnlineMatch: false } });
  service.updateMedia(MEDIA);
  const imported = service.importBuffer(Buffer.from('[00:01.00]导入歌词', 'utf8'), 'test.lrc');
  assert.equal(imported.ok, true);
  assert.equal(events.at(-1).state.lyrics.status, 'synced');
  assert.equal(events.at(-1).state.lyrics.source, 'manual');
  assert.equal(store.rows.size, 1);
  const offset = service.setOffset(-500);
  assert.equal(offset.ok, true);
  assert.equal(service.getSnapshot().lyrics.offsetMs, -500);
  assert.equal(store.get(trackKey(MEDIA)).offsetMs, -500);
});

test('负缓存有效期内不再请求，重试会绕过并重新请求', async () => {
  let calls = 0;
  const provider = {
    fetchLyrics: async () => {
      calls += 1;
      return { status: 'none' };
    },
  };
  const { service, store, events, settings } = createService({
    provider,
    settings: { lyricsOnlineMatch: true },
  });
  service.updateMedia(MEDIA);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);
  assert.equal(store.rows.size, 1);
  service.updateMedia({ ...MEDIA, positionMs: 20000 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1, '负缓存有效期内不重复请求');
  const retry = await service.retry();
  assert.equal(retry.ok, true);
  assert.equal(calls, 2);
  void settings;
});

test('播放器只给歌名不给进度时用本机时钟估算，暂停冻结、切歌归零', () => {
  const { service } = createService({ settings: { lyricsOnlineMatch: false } });
  const noProgress = {
    ...MEDIA,
    durationMs: 0,
    positionMs: 0,
    sampledAt: 1000,
  };
  service.updateMedia(noProgress);
  let state = service.getSnapshot();
  assert.equal(state.transport.estimated, true);
  assert.equal(state.transport.progressSource, 'estimated');
  assert.equal(state.transport.positionMs, 0);
  service.updateMedia({ ...noProgress, sampledAt: 2000 });
  state = service.getSnapshot();
  assert.ok(state.transport.positionMs >= 1000 && state.transport.positionMs <= 1100);
  service.updateMedia({ ...noProgress, playing: false, sampledAt: 3000 });
  const paused = service.getSnapshot().transport.positionMs;
  assert.ok(paused >= 2000 && paused <= 2100);
  service.updateMedia({ ...noProgress, sampledAt: 5000, playing: false });
  assert.equal(service.getSnapshot().transport.positionMs, paused);
  service.updateMedia({ ...noProgress, sampledAt: 2500, title: '新歌' });
  state = service.getSnapshot();
  assert.equal(state.transport.positionMs, 0);
  assert.equal(state.transport.estimated, true);

  // 网易云日志拿到真进度后切回真进度；日志消失时从真进度继续估算。
  service.updateMedia({ ...MEDIA, positionMs: 10000, durationMs: 200000, sampledAt: 3000 });
  state = service.getSnapshot();
  assert.equal(state.transport.estimated, false);
  assert.equal(state.transport.progressSource, 'smtc');
  assert.equal(state.transport.positionMs, 10000);
  service.updateMedia({ ...noProgress, sampledAt: 4000 });
  state = service.getSnapshot();
  assert.equal(state.transport.estimated, true);
  assert.ok(state.transport.positionMs >= 11000 && state.transport.positionMs <= 11100);
});

test('关闭歌词立即清空；重新打开用最近一次媒体状态恢复', async () => {
  const { service, settings, events } = createService({ settings: { lyricsOnlineMatch: false } });
  service.updateMedia(MEDIA);
  assert.equal(events.at(-1).state.track.title, '晴天');
  settings.lyricsEnabled = false;
  service.refreshSettings({ lyricsEnabled: true });
  assert.equal(events.at(-1).state.track, null);
  settings.lyricsEnabled = true;
  service.refreshSettings({ lyricsEnabled: false });
  assert.equal(events.at(-1).state.track.title, '晴天');
});

test('手动换版本只返回摘要，选中后写入当前歌曲并采用新歌词', async () => {
  let searchCalls = 0;
  const provider = {
    fetchLyrics: async () => ({ status: 'none' }),
    searchCandidates: async (query) => {
      searchCalls += 1;
      assert.equal(query.title, '晴天');
      assert.equal(query.artist, '周杰伦');
      return [
        {
          id: '9',
          title: '晴天',
          artist: '周杰伦',
          album: '叶惠美',
          durationMs: 269000,
          synced: true,
          plain: false,
          instrumental: false,
          raw: { id: 9, trackName: '晴天', artistName: '周杰伦', syncedLyrics: '[00:01.00]换版本歌词' },
        },
      ];
    },
  };
  const { service, store } = createService({
    provider,
    settings: { lyricsEnabled: true, lyricsOnlineMatch: false },
  });
  service.updateMedia(MEDIA);
  const found = await service.searchCandidates({ title: '晴天', artist: '周杰伦' });
  assert.equal(found.ok, true);
  assert.equal(found.results.length, 1);
  assert.equal(found.results[0].raw, undefined);
  assert.equal(searchCalls, 1);
  const applied = service.applyCandidate(found.results[0].token);
  assert.equal(applied.ok, true);
  assert.equal(service.getSnapshot().lyrics.lines[0].text, '换版本歌词');
  assert.match(store.rows.get(trackKey(MEDIA)).lrc, /换版本歌词/);
  assert.equal(service.applyCandidate(found.results[0].token).ok, false);
});
