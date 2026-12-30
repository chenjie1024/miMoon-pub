// 歌词编排：媒体会话 → 本地缓存 / LRCLIB → 解析后的行与位置，广播给灵动岛和歌词卡。
// 不在渲染层联网或读文件；同一个时间只允许一个在线请求，切歌后旧结果直接丢弃。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const shared = require('../../../src/shared/lyrics.js');
const { resultFromItem } = require('./lyrics-provider.cjs');

const MAX_IMPORT = shared.MAX_TEXT;
const NEGATIVE_TTL = 7 * 24 * 3600 * 1000;

function clean(value, max = 200) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
}

function clampNumber(value, min, max, fallback = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

function emptyMedia() {
  return {
    playing: false,
    source: '',
    title: '',
    artist: '',
    album: '',
    durationMs: 0,
    positionMs: 0,
    sampledAt: 0,
    progressSource: '',
  };
}

function sanitizeMedia(input) {
  return {
    playing: Boolean(input && input.playing),
    source: clean(input && input.source, 160),
    title: clean(input && input.title, 200),
    artist: clean(input && input.artist, 200),
    album: clean(input && input.album, 200),
    durationMs: clampNumber(input && input.durationMs, 0, 24 * 3600 * 1000),
    positionMs: clampNumber(input && input.positionMs, 0, 24 * 3600 * 1000),
    sampledAt: clampNumber(input && input.sampledAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
    progressSource: input && input.progressSource === 'netease-log' ? 'netease-log' : '',
  };
}

function normalize(value) {
  return clean(value, 200)
    .toLowerCase()
    .replace(/[\s\-_.·、,，/]+/g, '');
}

function trackKey(media) {
  const duration = Math.round((Number(media && media.durationMs) || 0) / 1000);
  const raw = [normalize(media.title), normalize(media.artist), normalize(media.album), duration].join('|');
  return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 24);
}

// 同一个播放器里，歌名相同、时长差不超过 3 秒（或其中一边未知）、歌手不冲突，就当成同一首。
function sameSong(a, b) {
  if (!a || !b) return false;
  if (normalize(a.title) !== normalize(b.title)) return false;
  const ad = Number(a.durationMs) || 0;
  const bd = Number(b.durationMs) || 0;
  if (ad > 0 && bd > 0 && Math.abs(ad - bd) > 3000) return false;
  const aa = normalize(a.artist);
  const ba = normalize(b.artist);
  if (aa && ba && aa !== ba && !aa.includes(ba) && !ba.includes(aa)) return false;
  return true;
}

function idleSnapshot() {
  return {
    track: null,
    lyrics: {
      status: 'idle',
      source: '',
      lines: [],
      offsetMs: 0,
      error: '',
      instrumental: false,
    },
    transport: {
      playing: false,
      positionMs: 0,
      durationMs: 0,
      sampledAt: 0,
      estimated: false,
      progressSource: 'none',
    },
  };
}

function decodeText(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (bytes.length > MAX_IMPORT) return '';
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.subarray(3).toString('utf8');
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      return bytes.toString('utf8');
    }
  }
}

function createLyricsService({ store, provider, getSettings, onState } = {}) {
  let media = emptyMedia();
  let current = idleSnapshot();
  let key = '';
  let seq = 0;
  // 有些播放器（例如当前版本的网易云）SMTC 只给歌名不给进度。
  // 这时从第一次看到“正在播放”开始用本机时钟估算位置；它不是播放器真进度，
  // 但能让歌词跟着播放推进，暂停/切歌/恢复也会重置或冻结。
  let estimate = { key: '', accumulatedMs: 0, startedAt: 0, playing: false };
  // 换版本搜索的候选只保留在主进程；渲染层只拿 token 和摘要。
  let candidates = new Map();
  let candidateKey = '';
  let candidateSeq = 0;

  function settings() {
    return getSettings ? getSettings() || {} : {};
  }

  function enabled() {
    return settings().lyricsEnabled === true;
  }

  function online() {
    return settings().lyricsOnlineMatch === true;
  }

  function emit(full = true) {
    if (typeof onState !== 'function') return;
    onState(
      {
        ...current,
        track: current.track ? { ...current.track } : null,
        lyrics: { ...current.lyrics, lines: current.lyrics.lines.slice() },
        transport: { ...current.transport },
      },
      { positionOnly: !full }
    );
  }

  // 只用序号丢弃旧结果：在线请求本身有 8 秒超时，切歌后即使返回也不会写进当前状态。
  function abort() {
    seq += 1;
  }

  function clear(message = '') {
    abort();
    key = '';
    current = idleSnapshot();
    if (message) current.lyrics.error = message;
    emit(true);
  }

  function applyEntry(entry, track, transport) {
    const parsed =
      entry.status === 'synced'
        ? shared.parseLrc(entry.lrc)
        : entry.status === 'plain'
          ? shared.parsePlain(entry.lrc)
          : null;
    if (entry.status !== 'none' && (!parsed || parsed.rejected || !parsed.lines.length)) {
      return false;
    }
    current = {
      track,
      lyrics: {
        status: entry.status,
        source: entry.source,
        lines: parsed ? parsed.lines : [],
        offsetMs: shared.clampOffset(entry.offsetMs),
        error: '',
        instrumental: false,
      },
      transport,
    };
    key = entry.key;
    return true;
  }

  function loadFromStore(track) {
    if (!store) return null;
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.status === 'none') {
      if (Number(entry.expiresAt) && Number(entry.expiresAt) <= Date.now()) return null;
      current = {
        track,
        lyrics: {
          status: 'none',
          source: entry.source,
          lines: [],
          offsetMs: shared.clampOffset(entry.offsetMs),
          error: '',
          instrumental: false,
        },
        transport: current.transport,
      };
      return entry;
    }
    return applyEntry(entry, track, current.transport) ? entry : null;
  }

  function trackPayload(track) {
    return {
      key,
      title: track.title,
      artist: track.artist,
      album: track.album,
      durationMs: track.durationMs,
      source: track.source,
    };
  }

  function transportPayload(mediaState) {
    const playing = Boolean(mediaState.playing);
    const actualPosition = Math.max(0, Number(mediaState.positionMs) || 0);
    const durationMs = Math.max(0, Number(mediaState.durationMs) || 0);
    const sampledAt = Math.max(0, Number(mediaState.sampledAt) || Date.now());
    const hasTimeline = durationMs > 0 || actualPosition > 0;
    const identity = [
      normalize(mediaState.title),
      normalize(mediaState.artist),
      clean(mediaState.source, 160),
    ].join('|');
    if (hasTimeline) {
      // 播放器给了真时间线就以它为准，并让估算器跟着校一次。
      estimate = {
        key: identity,
        accumulatedMs: actualPosition,
        // 若之后时间线又消失，从真实位置继续估算，而不是从 0 重新开始。
        startedAt: playing ? sampledAt - actualPosition : 0,
        playing,
      };
      const source =
        mediaState.progressSource === 'netease-log' ? 'netease-log' : 'smtc';
      return {
        playing,
        positionMs: actualPosition,
        durationMs,
        sampledAt,
        estimated: false,
        progressSource: source,
      };
    }
    if (estimate.key !== identity) {
      estimate = {
        key: identity,
        accumulatedMs: 0,
        startedAt: playing ? sampledAt : 0,
        playing,
      };
    } else if (playing && !estimate.startedAt) {
      estimate.startedAt = sampledAt - estimate.accumulatedMs;
      estimate.playing = true;
    } else if (!playing && estimate.startedAt) {
      estimate.accumulatedMs = Math.max(0, sampledAt - estimate.startedAt);
      estimate.startedAt = 0;
      estimate.playing = false;
    }
    const positionMs =
      playing && estimate.startedAt
        ? Math.max(0, sampledAt - estimate.startedAt)
        : Math.max(0, estimate.accumulatedMs);
    return {
      playing,
      positionMs,
      durationMs: 0,
      sampledAt,
      estimated: true,
      progressSource: 'estimated',
    };
  }

  function saveNone(track) {
    if (!store) return;
    store.put({
      key,
      ...trackPayload(track),
      status: 'none',
      source: 'lrclib',
      lrc: '',
      offsetMs: 0,
      updatedAt: Date.now(),
      expiresAt: Date.now() + NEGATIVE_TTL,
    });
  }

  function saveLyrics(track, fetched) {
    if (!store) return;
    const parsed =
      fetched.status === 'synced' ? shared.parseLrc(fetched.lrc) : shared.parsePlain(fetched.lrc);
    if (!parsed || parsed.rejected || !parsed.lines.length) return null;
    const lrc = fetched.status === 'synced' ? fetched.lrc : parsed.lines.map((line) => line.text).join('\n');
    const previous = store.get(key);
    const entry = store.put({
      key,
      ...trackPayload(track),
      status: fetched.status,
      source: fetched.source || 'lrclib',
      lrc,
      offsetMs: previous ? previous.offsetMs : 0,
      externalId: fetched.externalId || '',
      updatedAt: Date.now(),
      expiresAt: 0,
    });
    return entry ? { entry, parsed } : null;
  }

  async function fetchOnline(track, { manual = false } = {}) {
    if (!provider) return { ok: false, error: 'no-provider' };
    if (!track) return { ok: false, error: 'no-track' };
    if (!online()) return { ok: false, error: 'online-off' };
    const token = ++seq;
    // 已有歌词时后台重查不闪 loading；没有歌词时才显示加载。
    if (!current.lyrics.lines.length) {
      current.lyrics.status = 'loading';
      current.lyrics.error = '';
      emit(true);
    }
    try {
      const fetched = await provider.fetchLyrics({
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
        key,
      });
      if (token !== seq) return { ok: false, error: 'stale' };
      if (!fetched || fetched.status === 'none') {
        saveNone(track);
        current = {
          track: trackPayload(track),
          lyrics: {
            status: 'none',
            source: 'lrclib',
            lines: [],
            offsetMs: current.lyrics.offsetMs || 0,
            error: '',
            instrumental: Boolean(fetched && fetched.instrumental),
          },
          transport: current.transport,
        };
        emit(true);
        return { ok: true, status: 'none' };
      }
      const saved = saveLyrics(track, fetched);
      if (!saved) {
        if (token !== seq) return { ok: false, error: 'stale' };
        current.lyrics.status = 'error';
        current.lyrics.error = 'invalid';
        emit(true);
        return { ok: false, error: 'invalid' };
      }
      if (token !== seq) return { ok: false, error: 'stale' };
      current = {
        track: trackPayload(track),
        lyrics: {
          status: fetched.status,
          source: fetched.source || 'lrclib',
          lines: saved.parsed.lines,
          offsetMs: saved.entry.offsetMs,
          error: '',
          instrumental: false,
        },
        transport: current.transport,
      };
      emit(true);
      return { ok: true, status: fetched.status };
    } catch (error) {
      if (token !== seq) return { ok: false, error: 'stale' };
      current.lyrics.status = 'error';
      current.lyrics.error = error && error.name === 'AbortError' ? 'timeout' : 'network';
      emit(true);
      return { ok: false, error: current.lyrics.error };
    }
  }

  function beginTrack(nextMedia) {
    const track = {
      title: nextMedia.title,
      artist: nextMedia.artist,
      album: nextMedia.album,
      durationMs: nextMedia.durationMs,
      source: nextMedia.source,
    };
    abort();
    key = trackKey(nextMedia);
    current = {
      track: trackPayload(track),
      lyrics: {
        status: 'loading',
        source: '',
        lines: [],
        offsetMs: 0,
        error: '',
        instrumental: false,
      },
      transport: transportPayload(nextMedia),
    };
    emit(true);
    const hit = loadFromStore(track);
    if (hit) {
      current.transport = transportPayload(nextMedia);
      emit(true);
      return;
    }
    if (!online()) {
      current.lyrics.status = 'none';
      current.lyrics.error = '';
      emit(true);
      return;
    }
    void fetchOnline(track);
  }

  function updateMedia(nextMedia) {
    const next = sanitizeMedia(nextMedia);
    media = next;
    if (!enabled() || !next.title) {
      if (current.track || current.lyrics.status !== 'idle') clear();
      return;
    }
    if (!current.track) {
      beginTrack(next);
      return;
    }
    const previous = current.track;
    const same = sameSong(previous, next);
    if (!same) {
      beginTrack(next);
      return;
    }
    const nextKey = trackKey(next);
    const metadataChanged =
      previous.title !== next.title ||
      previous.artist !== next.artist ||
      previous.album !== next.album ||
      Number(previous.durationMs) !== Number(next.durationMs) ||
      previous.source !== next.source;
    const keyChanged = nextKey !== key;
    current.transport = transportPayload(next);
    if (keyChanged) {
      // 时长/歌手从空补全时换 key，但不清空正在看的歌词；缓存命中则顺手换到完整版本。
      key = nextKey;
      const entry = store ? store.get(key) : null;
      if (entry && entry.status !== 'none' && entry.expiresAt === 0) {
        const track = {
          title: next.title,
          artist: next.artist,
          album: next.album,
          durationMs: next.durationMs,
          source: next.source,
        };
        if (applyEntry(entry, trackPayload(track), current.transport)) {
          emit(true);
          return;
        }
      }
      current.track = {
        key,
        title: next.title,
        artist: next.artist,
        album: next.album,
        durationMs: next.durationMs,
        source: next.source,
      };
      // 时长/歌手刚补全时 key 变了，之前没词就趁现在重新找一次。
      if (!current.lyrics.lines.length && online() && current.lyrics.status !== 'loading') {
        void fetchOnline({
          title: next.title,
          artist: next.artist,
          album: next.album,
          durationMs: next.durationMs,
          source: next.source,
        });
        return;
      }
    } else {
      current.track = {
        ...current.track,
        title: next.title,
        artist: next.artist,
        album: next.album,
        durationMs: next.durationMs,
        source: next.source,
      };
    }
    emit(keyChanged || metadataChanged);
  }

  // 手动换版本：可改歌名/歌手，返回候选摘要；原文留在主进程，选中后才落缓存。
  async function searchCandidates(query = {}) {
    if (!provider || typeof provider.searchCandidates !== 'function') {
      return { ok: false, error: 'no-provider' };
    }
    if (!current.track) return { ok: false, error: 'no-track' };
    const keyNow = key;
    const title = clean(
      Object.prototype.hasOwnProperty.call(query, 'title') ? query.title : current.track.title,
      200
    );
    const artist = clean(
      Object.prototype.hasOwnProperty.call(query, 'artist') ? query.artist : current.track.artist,
      200
    );
    const album = clean(
      Object.prototype.hasOwnProperty.call(query, 'album') ? query.album : current.track.album,
      200
    );
    if (!title) return { ok: false, error: 'empty-title' };
    const token = ++candidateSeq;
    candidateKey = keyNow;
    candidates = new Map();
    try {
      const rows = await provider.searchCandidates({
        title,
        artist,
        album,
        durationMs: current.track.durationMs,
      });
      if (token !== candidateSeq || key !== keyNow) return { ok: false, error: 'stale' };
      let index = 0;
      const results = [];
      for (const row of Array.isArray(rows) ? rows : []) {
        const raw = row && row.raw;
        if (!raw) continue;
        const candidateToken = `${token}-${index++}`;
        candidates.set(candidateToken, raw);
        results.push({
          token: candidateToken,
          id: row.id,
          title: row.title,
          artist: row.artist,
          album: row.album,
          durationMs: row.durationMs,
          synced: row.synced,
          plain: row.plain,
          instrumental: row.instrumental,
        });
      }
      return { ok: true, results };
    } catch (error) {
      if (token !== candidateSeq) return { ok: false, error: 'stale' };
      return {
        ok: false,
        error: error && error.name === 'AbortError' ? 'timeout' : 'network',
      };
    }
  }

  function applyCandidate(token) {
    if (!current.track) return { ok: false, error: 'no-track' };
    if (key !== candidateKey) return { ok: false, error: 'stale' };
    const raw = candidates.get(String(token || ''));
    if (!raw) return { ok: false, error: 'candidate-missing' };
    const fetched = resultFromItem(raw);
    if (!fetched || fetched.status === 'none') return { ok: false, error: 'invalid' };
    const saved = saveLyrics(current.track, fetched);
    if (!saved) return { ok: false, error: 'invalid' };
    current = {
      track: current.track,
      lyrics: {
        status: fetched.status,
        source: fetched.source || 'lrclib',
        lines: saved.parsed.lines,
        offsetMs: saved.entry.offsetMs,
        error: '',
        instrumental: false,
      },
      transport: current.transport,
    };
    candidates = new Map();
    candidateKey = '';
    emit(true);
    return { ok: true, status: fetched.status };
  }

  function importBuffer(buffer, filename = '') {
    if (!current.track) return { ok: false, error: 'no-track' };
    const text = decodeText(buffer);
    if (!text) return { ok: false, error: 'empty' };
    const parsed = shared.parseAny(text);
    if (parsed.rejected || !parsed.lines.length) return { ok: false, error: 'invalid' };
    const keyNow = key || trackKey({
      title: current.track.title,
      artist: current.track.artist,
      album: current.track.album,
      durationMs: current.track.durationMs,
    });
    const lrc = parsed.synced ? text : parsed.lines.map((line) => line.text).join('\n');
    const previous = store ? store.get(keyNow) : null;
    const entry = store
      ? store.put({
          key: keyNow,
          title: current.track.title,
          artist: current.track.artist,
          album: current.track.album,
          durationMs: current.track.durationMs,
          status: parsed.synced ? 'synced' : 'plain',
          source: 'manual',
          lrc,
          offsetMs: previous ? previous.offsetMs : 0,
          updatedAt: Date.now(),
          expiresAt: 0,
        })
      : null;
    key = keyNow;
    current = {
      track: { ...current.track, key: keyNow },
      lyrics: {
        status: parsed.synced ? 'synced' : 'plain',
        source: 'manual',
        lines: parsed.lines,
        offsetMs: entry ? entry.offsetMs : current.lyrics.offsetMs,
        error: '',
        instrumental: false,
      },
      transport: current.transport,
    };
    emit(true);
    return { ok: true, status: current.lyrics.status, filename: clean(filename, 200) };
  }

  function importFile(filePath) {
    if (!current.track) return { ok: false, error: 'no-track' };
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size > MAX_IMPORT) return { ok: false, error: 'too-large' };
      return importBuffer(fs.readFileSync(filePath), path.basename(filePath));
    } catch {
      return { ok: false, error: 'read-failed' };
    }
  }

  function setOffset(value) {
    if (!current.track || !['synced', 'plain'].includes(current.lyrics.status)) {
      return { ok: false, error: 'no-lyrics' };
    }
    const offsetMs = shared.clampOffset(value);
    const saved = store ? store.setOffset(key, offsetMs) : null;
    current.lyrics.offsetMs = offsetMs;
    if (!saved && store) {
      // 极端情况下缓存行被清理，仍把当前偏移写回去，避免用户点了没反应。
      store.put({
        key,
        ...current.track,
        status: current.lyrics.status,
        source: current.lyrics.source,
        lrc:
          current.lyrics.status === 'synced'
            ? current.lyrics.lines
                .map((line) => `[${formatTime(line.t)}]${line.text}`)
                .join('\n')
            : current.lyrics.lines.map((line) => line.text).join('\n'),
        offsetMs,
        updatedAt: Date.now(),
        expiresAt: 0,
      });
    }
    emit(true);
    return { ok: true, offsetMs };
  }

  function formatTime(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const minutes = Math.floor(total / 60);
    const rest = total - minutes * 60;
    return `${String(minutes).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
  }

  async function retry() {
    if (!current.track) return { ok: false, error: 'no-track' };
    if (!online()) return { ok: false, error: 'online-off' };
    if (store) store.remove(key);
    return fetchOnline(
      {
        title: current.track.title,
        artist: current.track.artist,
        album: current.track.album,
        durationMs: current.track.durationMs,
        source: current.track.source,
      },
      { manual: true }
    );
  }

  function refreshSettings(previous = {}) {
    const now = settings();
    if (!now.lyricsEnabled) {
      if (current.track || current.lyrics.status !== 'idle') clear();
      return;
    }
    if (previous.lyricsEnabled === false) {
      if (media.title) updateMedia(media);
      return;
    }
    if (!now.lyricsOnlineMatch && current.lyrics.status === 'loading') {
      abort();
      current.lyrics.status = 'none';
      emit(true);
    }
    if (now.lyricsOnlineMatch && previous.lyricsOnlineMatch === false && current.track) {
      if (['none', 'error'].includes(current.lyrics.status)) {
        void fetchOnline(
          {
            title: current.track.title,
            artist: current.track.artist,
            album: current.track.album,
            durationMs: current.track.durationMs,
            source: current.track.source,
          },
          { manual: true }
        );
      }
    }
  }

  function getSnapshot() {
    return {
      ...current,
      track: current.track ? { ...current.track } : null,
      lyrics: { ...current.lyrics, lines: current.lyrics.lines.slice() },
      transport: { ...current.transport },
    };
  }

  function getStats() {
    return store ? store.stats() : { count: 0, bytes: 0 };
  }

  function clearCache() {
    if (store) store.clear();
    return getStats();
  }

  function dispose() {
    abort();
    current = idleSnapshot();
  }

  return {
    updateMedia,
    refreshSettings,
    retry,
    searchCandidates,
    applyCandidate,
    importBuffer,
    importFile,
    setOffset,
    getSnapshot,
    getStats,
    clearCache,
    dispose,
    _trackKey: trackKey,
    _sameSong: sameSong,
  };
}

module.exports = {
  createLyricsService,
  trackKey,
  sameSong,
  sanitizeMedia,
  decodeText,
};
