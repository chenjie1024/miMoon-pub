// 在线歌词源：精确 get、失败后 search、纯文本/纯音乐与错误区分。
const test = require('node:test');
const assert = require('node:assert/strict');

const { createLyricsProvider } = require('../electron/main/services/lyrics-provider.cjs');

function response(status, body) {
  return {
    status,
    json: async () => body,
  };
}

test('精确 get 命中同步歌词并优先使用它', async () => {
  const calls = [];
  const provider = createLyricsProvider({
    fetchImpl: async (url) => {
      calls.push(url);
      return response(200, {
        id: 7,
        trackName: '晴天',
        artistName: '周杰伦',
        syncedLyrics: '[00:01.00]故事的小黄花',
        plainLyrics: '故事的小黄花',
      });
    },
  });
  const result = await provider.fetchLyrics({
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    durationMs: 269000,
  });
  assert.equal(result.status, 'synced');
  assert.equal(result.lrc, '[00:01.00]故事的小黄花');
  assert.equal(result.externalId, '7');
  assert.match(calls[0], /\/api\/get\?/);
  assert.match(calls[0], /track_name=/);
});

test('get 404 后 search，并拒绝明显不同版本', async () => {
  const calls = [];
  const provider = createLyricsProvider({
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.includes('/api/get')) return response(404, null);
      return response(200, [
        { id: 1, trackName: '晴天 (Live)', artistName: '周杰伦', duration: 269, syncedLyrics: '[00:01.00]live' },
        { id: 2, trackName: '晴天', artistName: '周杰伦', duration: 270, syncedLyrics: '[00:01.00]studio' },
      ]);
    },
  });
  const result = await provider.fetchLyrics({ title: '晴天', artist: '周杰伦', durationMs: 269000 });
  assert.equal(result.status, 'synced');
  assert.equal(result.lrc, '[00:01.00]studio');
  assert.match(calls[1], /\/api\/search\?/);
});

test('纯文本、纯音乐、空结果分别返回 plain / none', async () => {
  const plainProvider = createLyricsProvider({
    fetchImpl: async () => response(200, { plainLyrics: '只有文本' }),
  });
  assert.equal((await plainProvider.fetchLyrics({ title: 'T', artist: 'A' })).status, 'plain');

  const instrumentalProvider = createLyricsProvider({
    fetchImpl: async () => response(200, { instrumental: true }),
  });
  const instrumental = await instrumentalProvider.fetchLyrics({ title: 'T', artist: 'A' });
  assert.equal(instrumental.status, 'none');
  assert.equal(instrumental.instrumental, true);

  const emptyProvider = createLyricsProvider({
    fetchImpl: async (url) => (url.includes('/api/get') ? response(404, null) : response(200, [])),
  });
  assert.equal((await emptyProvider.fetchLyrics({ title: 'T', artist: 'A' })).status, 'none');
});

test('网络/HTTP 错误抛出，不能写成“确认没有歌词”', async () => {
  const network = createLyricsProvider({
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  await assert.rejects(() => network.fetchLyrics({ title: 'T', artist: 'A' }), /offline/);

  const http = createLyricsProvider({
    fetchImpl: async () => response(503, null),
  });
  await assert.rejects(() => http.fetchLyrics({ title: 'T', artist: 'A' }), /http-503/);
});

test('缺歌名直接拒绝，不请求外部服务', async () => {
  let called = 0;
  const provider = createLyricsProvider({ fetchImpl: async () => { called += 1; } });
  await assert.rejects(() => provider.fetchLyrics({ title: '   ', artist: 'A' }), /incomplete/);
  assert.equal(called, 0);
});

test('手动搜索返回多条候选摘要，并保留原文供选中使用', async () => {
  const provider = createLyricsProvider({
    fetchImpl: async () =>
      response(200, [
        { id: 1, trackName: '晴天', artistName: '周杰伦', albumName: '叶惠美', duration: 269, syncedLyrics: '[00:01.00]a' },
        { id: 2, trackName: '晴天 (Live)', artistName: '周杰伦', albumName: '演唱会', duration: 271, plainLyrics: 'b' },
        { id: 3, trackName: '晴天', artistName: '其他', duration: 269, instrumental: true },
      ]),
  });
  const rows = await provider.searchCandidates({ title: '晴天', artist: '周杰伦' });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].synced, true);
  assert.equal(rows[0].title, '晴天');
  assert.ok(rows[0].raw.syncedLyrics);
  assert.equal(rows[1].plain, true);
});
