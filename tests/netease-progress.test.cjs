// 网易云播放日志只用于当前歌曲进度和客户端歌词显隐。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createNeteaseProgress,
  applyToMedia,
  decodeByte,
} = require('../electron/main/services/netease-progress.cjs');

// 日志是逐字节替换；测试写入时用反表编码，读取端必须能还原。
const encodeMap = new Map();
for (let byte = 0; byte < 256; byte += 1) encodeMap.set(decodeByte(byte), byte);
function encodeLog(text) {
  return Buffer.from(text, 'utf8').map((byte) => encodeMap.get(byte));
}

function line(at, event, args = '') {
  const stamp = new Date(at);
  const pad = (value) => String(value).padStart(2, '0');
  const date = `${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(
    stamp.getHours()
  )}:${pad(stamp.getMinutes())}:${pad(stamp.getSeconds())}`;
  return `[1:2:1208/100000:1:INFO:app.cpp(1)] [${date}] 【playing】,"${event}"${
    args ? `,${args}` : ''
  }`;
}

test('从尾部日志恢复歌曲、时长、播放状态与进度', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-netease-'));
  const file = path.join(dir, 'cloudmusic.elog');
  const base = new Date(2026, 11, 8, 10, 0, 0).getTime();
  const lines = [
    '[1:2:1208/100000:1:INFO:http_file.cpp(1)] GET http://example.test/secret',
    line(base, 'playOneTrackInPlayingList', JSON.stringify({
      track: {
        id: '202369',
        name: '画',
        artists: [{ name: '赵雷' }],
        album: { name: '赵小雷' },
        duration: 228133,
      },
    })),
    line(base + 1000, 'native播放资源load完成，开始播放', '{"songId":"202369"}'),
    line(base + 1050, 'native播放state', '1,"202369_x"'),
    line(base + 10000, 'setPlayingPosition', '27.74'),
  ];
  fs.writeFileSync(file, encodeLog(lines.join('\n') + '\n'));
  const progress = createNeteaseProgress({
    filePath: file,
    now: () => base + 15000,
    intervalMs: 60000,
  });
  try {
    await progress.start();
    const snapshot = progress.snapshot();
    assert.ok(snapshot);
    assert.equal(snapshot.title, '画');
    assert.equal(snapshot.artist, '赵雷');
    assert.equal(snapshot.durationMs, 228133);
    assert.equal(snapshot.playing, true);
    assert.equal(snapshot.positionMs, 32740);
    assert.doesNotMatch(JSON.stringify(snapshot), /secret|example/);
  } finally {
    progress.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('打开客户端不清歌，详情页和桌面歌词独立让位，最小化详情页后恢复', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-lyrics-'));
  const file = path.join(dir, 'cloudmusic.elog');
  const progress = createNeteaseProgress({ filePath: file });
  t.after(() => {
    progress.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const now = Date.now();
  fs.writeFileSync(file, encodeLog([
    line(now, 'playOneTrackInPlayingList', '{"name":"测试曲","duration":180000}'),
    line(now, 'native播放state', '1'),
    '',
  ].join('\n')));
  await progress.start();
  const fallback = { source: 'cloudmusic.exe', title: '', progressSource: 'netease-window' };
  const read = (visible = true, pid = 1) =>
    applyToMedia(progress.snapshot(), fallback, now, { visible, pids: [pid] });
  async function append(event) {
    fs.appendFileSync(file, encodeLog('[1:2:1208/100000:1:INFO] ' + event + '\n'));
    await progress.refresh();
  }
  assert.equal(read().title, '测试曲');
  assert.equal(read().playing, true);
  assert.equal(read().clientLyricsVisible, false);
  assert.equal(read(true, 2).title, '');
  await append('【vinyl page】,"vinylPageState$ change to opened"');
  assert.equal(read().clientLyricsVisible, true);
  assert.equal(read(false).clientLyricsVisible, false);
  await append('show window:desktop_lyrics, type:1');
  assert.equal(read(false).clientLyricsVisible, true);
  await append('【vinyl page】,"vinylPageState$ change to closed"');
  assert.equal(read().clientLyricsVisible, true);
  await append('show window:desktop_lyrics, type:0');
  assert.equal(read().clientLyricsVisible, false);
  assert.equal(read().playing, true);
  await append('【playing】,"exitApp"');
  assert.equal(progress.snapshot(), null);
});

test('日志进度只在同一首歌、同一播放状态时覆盖 SMTC', () => {
  const base = {
    playing: true,
    source: 'cloudmusic.exe',
    title: '画',
    artist: '赵雷',
    durationMs: 0,
    positionMs: 0,
    sampledAt: 1,
  };
  const progress = {
    ready: true,
    title: '画',
    artist: '赵雷',
    durationMs: 228133,
    positionMs: 32740,
    playing: true,
  };
  const merged = applyToMedia(progress, base, 5000);
  assert.equal(merged.positionMs, 32740);
  assert.equal(merged.durationMs, 228133);
  assert.equal(merged.sampledAt, 5000);
  assert.equal(merged.progressSource, 'netease-log');
  assert.equal(applyToMedia({ ...progress, title: '其他歌' }, base, 5000).positionMs, 0);
  assert.equal(applyToMedia({ ...progress, playing: false }, base, 5000).positionMs, 0);
  assert.equal(
    applyToMedia(progress, { ...base, source: 'Spotify.exe' }, 5000).positionMs,
    0
  );
});

test('暂停后进度冻结；日志里没有播放事件时返回 null', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-netease-empty-'));
  const file = path.join(dir, 'cloudmusic.elog');
  fs.writeFileSync(file, encodeLog('普通日志\n'));
  const empty = createNeteaseProgress({ filePath: file, now: () => Date.now() });
  try {
    await empty.start();
    assert.equal(empty.snapshot(), null);
  } finally {
    empty.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
