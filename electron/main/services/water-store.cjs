// 每日饮水记录：按本地日历日累计杯数与毫升数，写入应用 SQLite。

const { resolveDatabase } = require('../db/database.cjs');

// 生成本地日历日键，例如 2026-11-23。
function dayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// 计算相对今天偏移若干天的本地日历日键。
function shiftDayKey(offsetDays, date = new Date()) {
  const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offsetDays);
  return dayKey(shifted);
}

// 空记录。
function emptyDay(day) {
  return { day, cups: 0, ml: 0 };
}

// 创建饮水记录存储；数据库不可用时退回内存，避免挡住提醒功能。
function createWaterStore(filePath) {
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  const memory = new Map();
  const marks = new Map();
  const MARK_KINDS = new Set(['water', 'sedentary']);
  if (!db && resolved.error) console.error('open water sqlite failed', resolved.error);

  if (db) {
    try {
      db.prepare('DELETE FROM water_days WHERE day < ?').run(shiftDayKey(-400));
    } catch (error) {
      console.error('prune water days failed', error);
    }
  }

  // 读取某一天的饮水记录。
  function get(day) {
    const key = String(day || dayKey());
    if (!db) return { ...(memory.get(key) || emptyDay(key)) };
    try {
      const row = db
        .prepare('SELECT day, cups, ml FROM water_days WHERE day = ?')
        .get(key);
      if (!row) return emptyDay(key);
      return { day: row.day, cups: Number(row.cups) || 0, ml: Number(row.ml) || 0 };
    } catch (error) {
      console.error('read water day failed', error);
      return emptyDay(key);
    }
  }

  // 记录一次饮水，返回当天最新记录。
  function add(day, amountMl, now = Date.now()) {
    const key = String(day || dayKey());
    const amount = Math.max(0, Math.round(Number(amountMl) || 0));
    if (!db) {
      const current = memory.get(key) || emptyDay(key);
      const next = { day: key, cups: current.cups + 1, ml: current.ml + amount };
      memory.set(key, next);
      return { ...next };
    }
    try {
      db.prepare(`
        INSERT INTO water_days (day, cups, ml, updated_at)
        VALUES (?, 1, ?, ?)
        ON CONFLICT(day) DO UPDATE SET
          cups = cups + 1,
          ml = ml + excluded.ml,
          updated_at = excluded.updated_at
      `).run(key, amount, now);
    } catch (error) {
      console.error('write water day failed', error);
    }
    return get(key);
  }

  // 读取某类提醒最近一次真正弹出的时间与本地日。
  function getMark(kind) {
    const key = String(kind || '');
    if (!MARK_KINDS.has(key)) return null;
    if (!db) return marks.get(key) ? { ...marks.get(key) } : null;
    try {
      const row = db
        .prepare('SELECT kind, at, day FROM reminder_marks WHERE kind = ?')
        .get(key);
      if (!row) return null;
      return {
        kind: row.kind,
        at: Number(row.at) || 0,
        day: String(row.day || ''),
      };
    } catch (error) {
      console.error('read reminder mark failed', error);
      return null;
    }
  }

  // 写入提醒时间；day 用于启动时判断这条记录是否属于今天。
  function setMark(kind, at, day = dayKey(new Date(at))) {
    const key = String(kind || '');
    const stamp = Math.max(0, Math.round(Number(at) || 0));
    const dateKey = String(day || dayKey(new Date(stamp || Date.now())));
    if (!MARK_KINDS.has(key) || stamp <= 0) return null;
    const value = { kind: key, at: stamp, day: dateKey };
    marks.set(key, value);
    if (!db) return { ...value };
    try {
      db.prepare(`
        INSERT INTO reminder_marks (kind, at, day, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(kind) DO UPDATE SET
          at = excluded.at,
          day = excluded.day,
          updated_at = excluded.updated_at
      `).run(key, stamp, dateKey, Date.now());
      return { ...value };
    } catch (error) {
      console.error('write reminder mark failed', error);
      return { ...value };
    }
  }

  // 读取今天，供设置页展示。
  function today() {
    return get(dayKey());
  }

  function close() {
    if (!db) return;
    if (ownsDatabase && databaseHandle) {
      try {
        databaseHandle.close();
      } catch (error) {
        console.error('close water sqlite failed', error);
      }
    }
    db = null;
  }

  return {
    filePath: databasePath,
    dayKey,
    get,
    add,
    today,
    getMark,
    setMark,
    close,
  };
}

module.exports = { createWaterStore, dayKey, shiftDayKey };
