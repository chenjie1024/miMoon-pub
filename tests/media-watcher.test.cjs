// 听歌状态监听的协议解析：坏行、未知事件、超长来源都要安全丢弃/截断。
const test = require('node:test');
const assert = require('node:assert/strict');

const { SCRIPT, parseMediaEvent } = require('../electron/main/services/media-watcher.cjs');

test('解析 ready / media / error，并忽略 PowerShell 的杂音', () => {
  assert.deepEqual(parseMediaEvent('{"event":"ready"}'), { event: 'ready' });
  assert.deepEqual(parseMediaEvent('{"event":"error"}'), { event: 'error' });
  const parsed = parseMediaEvent(
    '{"event":"media","playing":true,"source":"Spotify.exe","title":"晴天","artist":"周杰伦","album":"叶惠美","durationMs":269000,"positionMs":1200}'
  );
  assert.equal(parsed.event, 'media');
  assert.equal(parsed.playing, true);
  assert.equal(parsed.source, 'Spotify.exe');
  assert.equal(parsed.title, '晴天');
  assert.equal(parsed.durationMs, 269000);
  assert.equal(parsed.positionMs, 1200);
  assert.deepEqual(parseMediaEvent('{"event":"media","playing":false,"source":""}'), {
    event: 'media',
    playing: false,
    source: '',
    title: '',
    artist: '',
    album: '',
    durationMs: 0,
    positionMs: 0,
  });
  for (const line of ['', 'not json', '[]', '{"event":"unknown"}', '{"event":"media","playing":"yes"}']) {
    const result = parseMediaEvent(line);
    assert.ok(result === null || result.playing === false, line);
  }
});

test('来源名会被截断，避免异常 AUMID 把 IPC 撑大', () => {
  const source = 'x'.repeat(400);
  const parsed = parseMediaEvent(JSON.stringify({ event: 'media', playing: true, source }));
  assert.equal(parsed.source.length, 160);
});

test('脚本用播放状态和已知音乐来源筛选，媒体信息只在 metadata 模式读取', () => {
  assert.match(SCRIPT, /GetPlaybackInfo/);
  assert.match(SCRIPT, /PlaybackStatus/);
  assert.match(SCRIPT, /Test-MusicSource/);
  assert.match(SCRIPT, /chrome\|msedge\|firefox/);
  assert.match(SCRIPT, /MIMOON_MEDIA_METADATA/);
  assert.match(SCRIPT, /TryGetMediaPropertiesAsync/);
  assert.doesNotMatch(SCRIPT, /Thumbnail|OpenReadAsync/);
});
