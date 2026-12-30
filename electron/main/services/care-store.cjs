// 关心预算存储：记录“哪条关心/日程提醒在什么时候说过”，用于当天去重与每小时/每天限流。
// 只操作自己的表；数据库不可用时退回内存。

const { dayKey } = require('./water-store.cjs');
const { resolveDatabase } = require('../db/database.cjs');

const KINDS = new Set(['care', 'event']);

function createCareStore(filePath) {
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  const memory = new Map();
  if (!db && resolved.error) console.error('open care sqlite failed', resolved.error);

  function shiftDayKey(offsetDays) {
    const date = new Date();
    const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offsetDays);
    return dayKey(shifted);
  }

  if (db) {
    try {
      db.prepare('DELETE FROM care_marks WHERE day < ?').run(shiftDayKey(-60));
    } catch (error) {
      console.error('prune care marks failed', error);
    }
  }

  // 读取某天所有已说过的关心 / 提醒。
  function getToday(day = dayKey()) {
    const key = String(day || dayKey());
    if (!db) {
      return [...memory.values()].filter((row) => row.day === key).map((row) => ({ ...row }));
    }
    try {
      return db
        .prepare('SELECT key, at, kind FROM care_marks WHERE day = ?')
        .all(key)
        .map((row) => ({ key: row.key, at: Number(row.at) || 0, kind: row.kind || 'care' }));
    } catch (error) {
      console.error('read care marks failed', error);
      return [];
    }
  }

  // 写入一条：key 唯一，同 key 重复写会覆盖时间。
  function mark(key, at, day = dayKey(new Date(at)), kind = 'care') {
    const name = String(key || '').trim().slice(0, 80);
    const stamp = Math.max(0, Math.round(Number(at) || 0));
    const dateKey = String(day || dayKey(new Date(stamp || Date.now())));
    const value = { key: name, at: stamp, day: dateKey, kind: KINDS.has(kind) ? kind : 'care' };
    if (!name || !stamp) return null;
    memory.set(name, value);
    if (!db) return { ...value };
    try {
      db.prepare(`
        INSERT INTO care_marks (key, at, day, kind, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          at = excluded.at,
          day = excluded.day,
          kind = excluded.kind,
          updated_at = excluded.updated_at
      `).run(value.key, value.at, value.day, value.kind, Date.now());
      return { ...value };
    } catch (error) {
      console.error('write care mark failed', error);
      return { ...value };
    }
  }

  function has(key, day = dayKey()) {
    const name = String(key || '');
    const dateKey = String(day || dayKey());
    const row = getToday(dateKey).find((item) => item.key === name);
    return Boolean(row);
  }

  function close() {
    if (!db) return;
    if (ownsDatabase && databaseHandle) {
      try {
        databaseHandle.close();
      } catch (error) {
        console.error('close care sqlite failed', error);
      }
    }
    db = null;
  }

  return {
    filePath: databasePath,
    getToday,
    mark,
    has,
    close,
  };
}

module.exports = { createCareStore };
