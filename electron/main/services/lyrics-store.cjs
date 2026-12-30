// 歌词缓存：按歌曲身份保存 LRC 正文、来源、每首偏移与“确认无歌词”的有效期。
// 数据库打不开时退回内存，按钮仍可用。

const { resolveDatabase } = require('../db/database.cjs');

const STATUSES = new Set(['synced', 'plain', 'none']);
const SOURCES = new Set(['manual', 'lrclib']);
const MAX_LRC = 256 * 1024;

function text(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, max);
}

function integer(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

// 把写入内容夹到白名单；歌词正文不在这里解析，解析失败由 service 决定。
function cleanEntry(entry, now = Date.now()) {
  const source = SOURCES.has(entry && entry.source) ? entry.source : 'lrclib';
  const status = STATUSES.has(entry && entry.status) ? entry.status : 'none';
  return {
    key: text(entry && entry.key, 180),
    title: text(entry && entry.title, 200),
    artist: text(entry && entry.artist, 200),
    album: text(entry && entry.album, 200),
    durationMs: integer(entry && entry.durationMs, 0, 24 * 3600 * 1000, 0),
    status,
    source,
    lrc: String((entry && entry.lrc) || '').slice(0, MAX_LRC),
    offsetMs: integer(entry && entry.offsetMs, -3000, 3000, 0),
    externalId: text(entry && entry.externalId, 120),
    updatedAt: integer(entry && entry.updatedAt, 0, Number.MAX_SAFE_INTEGER, now),
    expiresAt: integer(entry && entry.expiresAt, 0, Number.MAX_SAFE_INTEGER, 0),
  };
}

function rowToEntry(row) {
  if (!row) return null;
  return {
    key: row.track_key,
    title: row.title,
    artist: row.artist,
    album: row.album,
    durationMs: Number(row.duration_ms) || 0,
    status: row.status,
    source: row.source,
    lrc: row.lrc || '',
    offsetMs: Number(row.offset_ms) || 0,
    externalId: row.external_id || '',
    updatedAt: Number(row.updated_at) || 0,
    expiresAt: Number(row.expires_at) || 0,
  };
}

function createLyricsStore(filePath) {
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const memory = new Map();
  if (!db && resolved.error) console.error('open lyrics sqlite failed', resolved.error);

  // 常用歌一般就几百首；超过 1000 首时从最旧开始清，避免表无限长。
  if (db) {
    try {
      db.prepare(`
        DELETE FROM lyrics_cache
        WHERE track_key NOT IN (
          SELECT track_key FROM lyrics_cache ORDER BY updated_at DESC LIMIT 1000
        )
      `).run();
    } catch (error) {
      console.error('prune lyrics cache failed', error);
    }
  }

  function get(key) {
    const id = text(key, 180);
    if (!id) return null;
    if (!db) return memory.get(id) ? { ...memory.get(id) } : null;
    try {
      return rowToEntry(db.prepare('SELECT * FROM lyrics_cache WHERE track_key = ?').get(id));
    } catch (error) {
      console.error('read lyrics cache failed', error);
      return memory.get(id) ? { ...memory.get(id) } : null;
    }
  }

  function put(entry) {
    const record = cleanEntry(entry);
    if (!record.key) return null;
    memory.set(record.key, record);
    if (!db) return { ...record };
    try {
      db.prepare(`
        INSERT INTO lyrics_cache (
          track_key, title, artist, album, duration_ms, status, source, lrc,
          offset_ms, external_id, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_key) DO UPDATE SET
          title = excluded.title,
          artist = excluded.artist,
          album = excluded.album,
          duration_ms = excluded.duration_ms,
          status = excluded.status,
          source = excluded.source,
          lrc = excluded.lrc,
          external_id = excluded.external_id,
          updated_at = excluded.updated_at,
          expires_at = excluded.expires_at
      `).run(
        record.key,
        record.title,
        record.artist,
        record.album,
        record.durationMs,
        record.status,
        record.source,
        record.lrc,
        record.offsetMs,
        record.externalId,
        record.updatedAt,
        record.expiresAt
      );
      return { ...record };
    } catch (error) {
      console.error('write lyrics cache failed', error);
      return { ...record };
    }
  }

  // 偏移单独更新，不覆盖正文、来源和有效期。
  function setOffset(key, value) {
    const id = text(key, 180);
    const offsetMs = integer(value, -3000, 3000, 0);
    if (!id) return null;
    const current = get(id);
    if (!current) return null;
    return put({ ...current, offsetMs, updatedAt: Date.now() });
  }

  function remove(key) {
    const id = text(key, 180);
    memory.delete(id);
    if (!db || !id) return;
    try {
      db.prepare('DELETE FROM lyrics_cache WHERE track_key = ?').run(id);
    } catch (error) {
      console.error('delete lyrics cache failed', error);
    }
  }

  function clear() {
    memory.clear();
    if (!db) return;
    try {
      db.prepare('DELETE FROM lyrics_cache').run();
    } catch (error) {
      console.error('clear lyrics cache failed', error);
    }
  }

  function stats() {
    if (!db) return { count: memory.size, bytes: 0 };
    try {
      const row = db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(lrc)), 0) AS bytes FROM lyrics_cache').get();
      return { count: Number(row && row.count) || 0, bytes: Number(row && row.bytes) || 0 };
    } catch {
      return { count: memory.size, bytes: 0 };
    }
  }

  function close() {
    if (!db) return;
    if (ownsDatabase && databaseHandle) {
      try {
        databaseHandle.close();
      } catch {
        // 退出时关闭失败不影响已经写好的数据。
      }
    }
    db = null;
  }

  return { get, put, setOffset, remove, clear, stats, close };
}

module.exports = { createLyricsStore, cleanEntry };
