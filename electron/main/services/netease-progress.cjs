// 部分网易云版本缺少 SMTC 会话或播放进度。增量读取 cloudmusic.elog 中的播放事件和
// 客户端歌词显隐事件，不保存 URL、Cookie 或日志正文。
//
// 日志编码是逐字节替换（与公开的网易云 elog 解码方式一致），按行增量读取；
// 初始读尾部最近一段，之后只读新增字节。找不到日志/格式变化时返回 null，
// 上层继续使用 SMTC + 本机估算时钟，不影响其他播放器。

const fs = require('fs');
const path = require('path');

const MAX_TAIL = 8 * 1024 * 1024;
const MAX_CARRY = 256 * 1024;
const MAX_LINE = 512 * 1024;
const DEFAULT_INTERVAL = 1000;

function decodeByte(byte) {
  const high = byte >> 4;
  const low = byte & 15;
  return (((high ^ ((low + 8) & 15)) << 4) | ((byte >> 6) << 2) | (3 - (high & 3))) & 255;
}

function decodeBuffer(buffer) {
  const out = Buffer.allocUnsafe(buffer.length);
  for (let i = 0; i < buffer.length; i += 1) out[i] = decodeByte(buffer[i]);
  return out;
}

function localMs(year, month, day, hour, minute, second) {
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

function eventTime(line) {
  const match = /\[(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\]/.exec(line);
  if (!match) return 0;
  return localMs(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6])
  );
}

function clean(value, max = 200) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
}

function parseTrack(value) {
  if (!value || typeof value !== 'object') return null;
  const track = value.track && typeof value.track === 'object' ? value.track : value;
  const title = clean(track.name, 200);
  if (!title) return null;
  const artists = Array.isArray(track.artists)
    ? track.artists.map((artist) => clean(artist && artist.name, 80)).filter(Boolean).join('/')
    : clean(track.artist, 200);
  const album =
    track.album && typeof track.album === 'object'
      ? clean(track.album.name, 200)
      : clean(track.album, 200);
  const durationMs = Math.max(0, Math.round(Number(track.duration) || 0));
  const id = track.id == null ? '' : String(track.id);
  return { id, title, artist: artists, album, durationMs };
}

function initialState(pid = 0) {
  return {
    pid,
    desktopLyrics: false,
    detailLyrics: false,
    id: '',
    title: '',
    artist: '',
    album: '',
    durationMs: 0,
    position: 0,
    playing: false,
    observedAt: 0,
    ready: false,
    lastEventAt: 0,
  };
}

// 窗口切换只影响歌词让位，不能重置正在播放的歌曲或播放时钟。
function parsePlayingLine(line, state) {
  const marker = line.indexOf('【playing】');
  const desktop = line.match(/show window:desktop_lyrics, type:([01])\b/);
  const detail = line.match(/【vinyl page】,"vinylPageState\$ change to (opened|closed)"/);
  if (marker < 0 && !desktop && !detail) return;
  const pid = Number(/^\[(\d+):/.exec(line)?.[1]);
  if (pid && pid !== state.pid) Object.assign(state, initialState(pid));
  if (desktop) state.desktopLyrics = desktop[1] === '1';
  if (detail) state.detailLyrics = detail[1] === 'opened';
  if (marker < 0) return;
  let rest = line.slice(marker + '【playing】'.length).replace(/^,\s*/, '');
  if (rest[0] === '"') rest = rest.slice(1);
  const quote = rest.indexOf('"');
  if (quote < 0) return;
  const event = rest.slice(0, quote);
  let args = rest.slice(quote + 1).replace(/^\s*,\s*/, '');
  const at = eventTime(line) || state.lastEventAt || Date.now();

  if (event === 'exitApp') {
    Object.assign(state, initialState());
    return;
  }

  if (event === 'playOneTrackInPlayingList' || event === 'checkPlayPrivilege') {
    let data = null;
    try {
      data = JSON.parse(args);
    } catch {
      data = null;
    }
    const track = parseTrack(data);
    if (!track) return;
    if (event === 'playOneTrackInPlayingList' && track.id && state.id && track.id !== state.id) {
      // 新歌已经进入播放队列，等 load 完成事件再给进度。
      state.ready = false;
      state.position = 0;
      state.playing = false;
      state.observedAt = 0;
    }
    if (event === 'playOneTrackInPlayingList' || !state.title) {
      state.id = track.id || state.id;
      state.title = track.title;
      state.artist = track.artist;
      state.album = track.album;
      state.durationMs = track.durationMs || state.durationMs;
    }
    state.lastEventAt = at;
    return;
  }

  if (event === 'native播放资源load完成' || event.startsWith('native播放资源load完成')) {
    state.ready = true;
    state.playing = true;
    state.position = 0;
    state.observedAt = at;
    state.lastEventAt = at;
    return;
  }

  if (event === 'setPlayingPosition') {
    const value = Number.parseFloat(String(args).trim());
    if (!Number.isFinite(value) || value < 0) return;
    state.position = value;
    state.observedAt = at;
    state.lastEventAt = at;
    if (state.title) state.ready = true;
    return;
  }

  if (event === 'native播放state') {
    const raw = String(args).trim().replace(/^"|"$/g, '');
    const value = Number.parseInt(raw, 10);
    if (value !== 1 && value !== 2) return;
    // 先按事件时刻结算旧状态，再把状态切到新值。
    if (state.observedAt > 0) {
      const elapsed = Math.max(0, at - state.observedAt) / 1000;
      if (state.playing) state.position += elapsed;
    }
    state.playing = value === 1;
    state.observedAt = at;
    state.lastEventAt = at;
    if (state.title) state.ready = true;
    return;
  }

  if (
    event === 'native播放结束---' ||
    event.includes('native播放结束') ||
    event === 'onPlayEnd handle reason' ||
    event === 'jump2Track'
  ) {
    state.playing = false;
    state.ready = false;
    state.observedAt = at;
    state.lastEventAt = at;
  }
}

function createNeteaseProgress({ filePath, now = Date.now, intervalMs = DEFAULT_INTERVAL } = {}) {
  const logPath =
    filePath ||
    path.join(process.env.LOCALAPPDATA || '', 'NetEase', 'CloudMusic', 'cloudmusic.elog');
  const state = initialState();
  let offset = 0;
  let initialized = false;
  let carry = Buffer.alloc(0);
  let timer = 0;
  let busy = false;
  let stopped = true;

  function resetState() {
    Object.assign(state, initialState());
    carry = Buffer.alloc(0);
  }

  function feed(buffer, { skipPartial = false } = {}) {
    // 编码是逐字节替换，换行符本身也被替换；必须先整体解码再按 0x0A 切行。
    let data = decodeBuffer(buffer);
    if (skipPartial) {
      const newline = data.indexOf(10);
      if (newline < 0) return;
      data = data.subarray(newline + 1);
    }
    if (carry.length) {
      data = Buffer.concat([carry, data]);
      carry = Buffer.alloc(0);
    }
    let start = 0;
    for (let i = 0; i < data.length; i += 1) {
      if (data[i] !== 10) continue;
      const lineBytes = data.subarray(start, i);
      start = i + 1;
      if (lineBytes.length > MAX_LINE) continue;
      parsePlayingLine(lineBytes.toString('utf8').replace(/\r$/, ''), state);
    }
    if (start < data.length) {
      carry = data.subarray(start);
      if (carry.length > MAX_CARRY) carry = Buffer.alloc(0);
    }
  }

  async function refresh() {
    if (busy || stopped) return;
    busy = true;
    try {
      let stat = null;
      try {
        stat = await fs.promises.stat(logPath);
      } catch {
        resetState();
        offset = 0;
        initialized = false;
        return;
      }
      if (!stat.isFile() || stat.size === 0) {
        resetState();
        offset = 0;
        initialized = false;
        return;
      }
      if (stat.size < offset) {
        offset = 0;
        initialized = false;
        resetState();
      }
      let readFrom = offset;
      let first = false;
      if (!initialized) {
        readFrom = Math.max(0, stat.size - MAX_TAIL);
        first = readFrom > 0;
      } else if (stat.size - readFrom > MAX_TAIL) {
        // 日志长时间没读、积累了过多 HTTP 行时只补最近的播放事件。
        readFrom = stat.size - MAX_TAIL;
        first = true;
      }
      if (stat.size <= readFrom) return;
      const length = stat.size - readFrom;
      const buffer = Buffer.alloc(length);
      const handle = await fs.promises.open(logPath, 'r');
      try {
        await handle.read(buffer, 0, length, readFrom);
      } finally {
        await handle.close();
      }
      offset = stat.size;
      initialized = true;
      feed(buffer, { skipPartial: first });
    } catch {
      // 文件被占用、写入中途或路径不可读时保持上一次快照；下一轮再试。
    } finally {
      busy = false;
    }
  }

  function snapshot() {
    if (!state.ready || !state.title) return null;
    const at = now();
    let position = state.position;
    if (state.playing && state.observedAt > 0) {
      position += Math.max(0, at - state.observedAt) / 1000;
    }
    if (state.durationMs > 0) position = Math.min(position, state.durationMs);
    return {
      pid: state.pid,
      desktopLyrics: state.desktopLyrics,
      detailLyrics: state.detailLyrics,
      id: state.id,
      title: state.title,
      artist: state.artist,
      album: state.album,
      durationMs: state.durationMs,
      positionMs: Math.max(0, Math.round(position * 1000)),
      playing: state.playing,
      observedAt: state.observedAt,
      ready: true,
    };
  }

  async function start() {
    if (!stopped) return;
    stopped = false;
    await refresh();
    if (stopped) return;
    timer = setInterval(() => {
      void refresh();
    }, intervalMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = 0;
    offset = 0;
    initialized = false;
    resetState();
  }

  return { start, stop, refresh, snapshot, path: logPath };
}

// 优先相信 SMTC。有些版本只有窗口标题，主窗口隐藏时则只采信本次运行的日志。
function applyToMedia(progress, media, at = Date.now(), cloudMusic) {
  if (!progress?.ready || !/cloudmusic|netease/i.test(media?.source)) return media;
  const sameProcess = cloudMusic?.pids.includes(progress.pid);
  if (cloudMusic && !sameProcess) return media;
  const nativeFallback = media.progressSource === 'netease-window';
  const title = String(progress.title || '').trim().toLowerCase();
  const mediaTitle = String(media.title || '').trim().toLowerCase();
  if (!title || (!mediaTitle && !sameProcess)) return media;
  if (mediaTitle && !title.includes(mediaTitle) && !mediaTitle.includes(title)) return media;
  const normalizeArtist = (name) => String(name || '').replace(/[、/\s]+/g, '').toLowerCase();
  const artist = normalizeArtist(progress.artist);
  const mediaArtist = normalizeArtist(media.artist);
  if (artist && mediaArtist && !artist.includes(mediaArtist) && !mediaArtist.includes(artist)) {
    return media;
  }
  const result = {
    ...media,
    title: media.title || progress.title,
    artist: media.artist || progress.artist,
    clientLyricsVisible: Boolean(progress.desktopLyrics || (progress.detailLyrics && cloudMusic?.visible)),
  };
  if (!nativeFallback && Boolean(progress.playing) !== Boolean(media.playing)) return result;
  if (nativeFallback) {
    result.playing = Boolean(progress.playing);
    result.album = progress.album || media.album;
  }
  return {
    ...result,
    positionMs: Math.max(0, Math.round(Number(progress.positionMs) || 0)),
    durationMs:
      Number(progress.durationMs) > 0
        ? Math.max(0, Math.round(Number(progress.durationMs)))
        : media.durationMs,
    sampledAt: Math.max(0, Math.round(Number(at) || Date.now())),
    progressSource: 'netease-log',
  };
}

module.exports = {
  createNeteaseProgress,
  applyToMedia,
  decodeByte,
  decodeBuffer,
  parsePlayingLine,
  parseTrack,
};
