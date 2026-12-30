// 在线歌词源：LRCLIB。只发送歌名、歌手、专辑和时长，不发送播放历史。
// 返回原始歌词文本，由 service 统一解析、缓存与判断同步/纯文本。

const { version } = require('../../../package.json');

const DEFAULT_BASE = 'https://lrclib.net';
const TIMEOUT_MS = 8000;
const MAX_TEXT = 1024 * 1024;

function clean(value, max = 200) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
}

function normalize(value) {
  return clean(value, 200)
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[\s\-_.·、,，/]+/g, '');
}

function hasVersionMarker(title) {
  return /(live|remix|cover|acoustic|instrumental|demo|remaster|movie ver|tv size|现场|翻唱|伴奏|纯音乐|重制)/i.test(
    clean(title, 200)
  );
}

function similarTitle(a, b) {
  const left = normalize(a);
  const right = normalize(b);
  if (!left || !right) return false;
  // 同名现场版/翻唱版不能因为去掉括号后就当成原版；两边版本标记必须同类。
  if (hasVersionMarker(a) !== hasVersionMarker(b)) return false;
  return left === right || left.includes(right) || right.includes(left);
}

function artistMatches(a, b) {
  const left = clean(a).toLowerCase();
  const right = clean(b).toLowerCase();
  if (!left || !right) return true;
  return left.includes(right) || right.includes(left);
}

function pickSearchItem(items, meta) {
  if (!Array.isArray(items) || !items.length) return null;
  const duration = Number(meta.durationMs) > 0 ? Number(meta.durationMs) / 1000 : 0;
  const candidates = items.filter((item) => {
    if (!item || typeof item !== 'object') return false;
    if (typeof item.syncedLyrics !== 'string' && typeof item.plainLyrics !== 'string') return false;
    if (item.trackName && !similarTitle(item.trackName, meta.title)) return false;
    if (item.artistName && !artistMatches(item.artistName, meta.artist)) return false;
    if (duration > 0 && Number(item.duration) > 0 && Math.abs(Number(item.duration) - duration) > 12) {
      return false;
    }
    return true;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const synced = Number(Boolean(b.syncedLyrics)) - Number(Boolean(a.syncedLyrics));
    if (synced) return synced;
    if (duration > 0) {
      return Math.abs(Number(a.duration) - duration) - Math.abs(Number(b.duration) - duration);
    }
    return 0;
  });
  return candidates[0];
}

function resultFromItem(item) {
  if (!item) return { status: 'none' };
  if (item.instrumental === true) return { status: 'none', instrumental: true };
  const synced = cleanMultiline(item.syncedLyrics);
  if (synced) {
    return {
      status: 'synced',
      lrc: synced,
      source: 'lrclib',
      externalId: item.id == null ? '' : String(item.id),
    };
  }
  const plain = cleanMultiline(item.plainLyrics);
  if (plain) {
    return {
      status: 'plain',
      lrc: plain,
      source: 'lrclib',
      externalId: item.id == null ? '' : String(item.id),
    };
  }
  return { status: 'none' };
}

function cleanMultiline(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!text || text.length > MAX_TEXT) return '';
  return text;
}

function createLyricsProvider({ fetchImpl, baseUrl = DEFAULT_BASE } = {}) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
  const base = String(baseUrl || DEFAULT_BASE).replace(/\/+$/, '');

  async function request(path) {
    if (typeof doFetch !== 'function') throw new Error('no-fetch');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response = null;
    try {
      response = await doFetch(`${base}${path}`, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': `miMoon/${version || '0.0.0'}`,
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    return response;
  }

  async function json(response) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  // 先按精确元数据 get；404 或空结果再 search 一次。网络错误不伪装成“没有歌词”。
  // 手动换版本：返回多条候选及摘要；歌词原文只留在主进程，选中后再写入缓存。
  async function searchCandidates(meta) {
    const title = clean(meta && meta.title, 200);
    if (!title) return [];
    const artist = clean(meta && meta.artist, 200);
    const params = new URLSearchParams();
    params.set('track_name', title);
    if (artist) params.set('artist_name', artist);
    const response = await request(`/api/search?${params.toString()}`);
    if (!response || response.status === 404) return [];
    if (response.status !== 200) throw new Error(`http-${response.status}`);
    const rows = await json(response);
    if (!Array.isArray(rows)) return [];
    const seen = new Set();
    const out = [];
    for (const item of rows) {
      if (!item || typeof item !== 'object') continue;
      if (item.id != null && seen.has(String(item.id))) continue;
      if (item.id != null) seen.add(String(item.id));
      const synced = cleanMultiline(item.syncedLyrics);
      const plain = cleanMultiline(item.plainLyrics);
      if (!synced && !plain) continue;
      out.push({
        id: item.id == null ? '' : String(item.id),
        title: clean(item.trackName || item.name, 200),
        artist: clean(item.artistName, 200),
        album: clean(item.albumName, 200),
        durationMs: Math.max(0, Math.round((Number(item.duration) || 0) * 1000)),
        synced: Boolean(synced),
        plain: Boolean(plain),
        instrumental: item.instrumental === true,
        raw: item,
      });
      if (out.length >= 20) break;
    }
    return out;
  }

  async function fetchLyrics(meta) {
    const title = clean(meta && meta.title, 200);
    const artist = clean(meta && meta.artist, 200);
    if (!title) throw new Error('incomplete');
    const duration = Number(meta && meta.durationMs) > 0 ? Math.round(Number(meta.durationMs) / 1000) : 0;
    const params = new URLSearchParams();
    params.set('track_name', title);
    if (artist) params.set('artist_name', artist);
    const album = clean(meta && meta.album, 200);
    if (album) params.set('album_name', album);
    if (duration > 0) params.set('duration', String(duration));

    const exact = await request(`/api/get?${params.toString()}`);
    if (exact && exact.status === 200) {
      const item = await json(exact);
      if (item && typeof item === 'object') {
        const picked = resultFromItem(item);
        if (picked.status !== 'none') return picked;
        if (item.instrumental === true) return { ...picked, instrumental: true };
      }
    } else if (exact && exact.status !== 404) {
      throw new Error(`http-${exact.status}`);
    }

    const searchParams = new URLSearchParams();
    searchParams.set('track_name', title);
    if (artist) searchParams.set('artist_name', artist);
    const searched = await request(`/api/search?${searchParams.toString()}`);
    if (!searched || searched.status !== 200) {
      if (searched && searched.status === 404) return { status: 'none' };
      throw new Error(`http-${searched ? searched.status : 'unknown'}`);
    }
    const rows = await json(searched);
    const picked = pickSearchItem(rows, { title, artist, durationMs: meta.durationMs });
    return resultFromItem(picked);
  }

  return { fetchLyrics, searchCandidates };
}

module.exports = { createLyricsProvider, pickSearchItem, normalize, resultFromItem };
