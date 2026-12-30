// 专注会话存储：进行中的一轮 + 已完成的历史，写入应用 SQLite。
// 与 water-store 一样带内存兜底：数据库打不开时专注钟仍能运行，只是不能跨重启恢复。

const { dayKey } = require('./water-store.cjs');
const { resolveDatabase } = require('../db/database.cjs');

const ACTIVE_STATUS = new Set(['running', 'paused']);

// 把数据库行转成服务需要的活动会话。
function rowToActive(row) {
  if (!row) return null;
  let state = null;
  try {
    state = JSON.parse(row.state_json);
  } catch {
    state = null;
  }
  if (!state || typeof state !== 'object') return null;
  return {
    sessionId: row.session_id,
    startedAt: Number(row.started_at) || 0,
    plannedMs: Number(row.planned_ms) || 0,
    status: row.status,
    state,
  };
}

// 创建专注会话存储；所有写入都吞掉数据库异常，避免拖垮计时。
function createFocusStore(filePath) {
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  // 数据库不可用时的内存兜底：sessionId -> 记录。
  const memory = new Map();
  if (!db && resolved.error) console.error('open focus sqlite failed', resolved.error);

  // 计算相对今天偏移若干天的本地日键。
  function shiftDayKey(offsetDays) {
    const date = new Date();
    const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate() + offsetDays);
    return dayKey(shifted);
  }

  // 只保留最近 400 天，避免常驻应用无限长表。
  if (db) {
    try {
      db.prepare('DELETE FROM focus_sessions WHERE day < ?').run(shiftDayKey(-400));
    } catch (error) {
      console.error('prune focus sessions failed', error);
    }
  }

  // 读取最近一条未结束的会话（正常最多一条）。
  function loadActive() {
    if (!db) {
      for (const row of memory.values()) {
        if (ACTIVE_STATUS.has(row.status)) return { ...row };
      }
      return null;
    }
    try {
      const row = db
        .prepare(`
          SELECT session_id, started_at, planned_ms, status, state_json
          FROM focus_sessions
          WHERE status IN ('running', 'paused')
          ORDER BY started_at DESC
          LIMIT 1
        `)
        .get();
      return rowToActive(row);
    } catch (error) {
      console.error('read focus session failed', error);
      return null;
    }
  }

  // 写入 / 更新进行中的会话。
  function saveActive(state, now = Date.now()) {
    if (!state || !state.sessionId) return false;
    const record = {
      sessionId: state.sessionId,
      day: String(state.day || dayKey(new Date(now))),
      startedAt: Number(state.startedAt) || now,
      plannedMs: Math.max(0, Number(state.totalMs) || 0),
      status: ACTIVE_STATUS.has(state.status) ? state.status : 'running',
      state,
    };
    memory.set(record.sessionId, record);
    if (!db) return true;
    try {
      db.prepare(`
        INSERT INTO focus_sessions (
          session_id, day, started_at, ended_at, planned_ms, focused_ms, status, state_json, updated_at
        ) VALUES (?, ?, ?, NULL, ?, 0, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          planned_ms = excluded.planned_ms,
          status = excluded.status,
          state_json = excluded.state_json,
          updated_at = excluded.updated_at
      `).run(
        record.sessionId,
        record.day,
        record.startedAt,
        record.plannedMs,
        record.status,
        JSON.stringify(record.state),
        now
      );
      return true;
    } catch (error) {
      console.error('write focus session failed', error);
      return false;
    }
  }

  // 结束一轮：写入实际专注时长与最终状态。
  function finish(state, result = {}, now = Date.now()) {
    if (!state || !state.sessionId) return false;
    const record = {
      sessionId: state.sessionId,
      day: String(state.day || dayKey(new Date(now))),
      startedAt: Number(state.startedAt) || now,
      plannedMs: Math.max(0, Number(state.totalMs) || 0),
      focusedMs: Math.max(0, Math.round(Number(result.focusedMs) || 0)),
      status: String(result.status || 'done'),
    };
    memory.delete(record.sessionId);
    if (!db) return true;
    try {
      db.prepare(`
        INSERT INTO focus_sessions (
          session_id, day, started_at, ended_at, planned_ms, focused_ms, status, state_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          ended_at = excluded.ended_at,
          focused_ms = excluded.focused_ms,
          status = excluded.status,
          state_json = excluded.state_json,
          updated_at = excluded.updated_at
      `).run(
        record.sessionId,
        record.day,
        record.startedAt,
        now,
        record.plannedMs,
        record.focusedMs,
        record.status,
        JSON.stringify({ ...state, status: record.status }),
        now
      );
      return true;
    } catch (error) {
      console.error('finish focus session failed', error);
      return false;
    }
  }

  // 今日统计：只统计完整走完的轮次，中途放弃不计入。
  function stats(day = dayKey()) {
    const key = String(day || dayKey());
    if (!db) {
      let sessions = 0;
      let focusedMs = 0;
      for (const row of memory.values()) {
        if (row.day !== key || row.status !== 'done') continue;
        sessions += 1;
        focusedMs += Number(row.focusedMs) || 0;
      }
      return { day: key, sessions, focusedMs };
    }
    try {
      const row = db
        .prepare(`
          SELECT COUNT(*) AS sessions, COALESCE(SUM(focused_ms), 0) AS focused_ms
          FROM focus_sessions
          WHERE day = ? AND status = 'done'
        `)
        .get(key);
      return {
        day: key,
        sessions: Number(row && row.sessions) || 0,
        focusedMs: Number(row && row.focused_ms) || 0,
      };
    } catch (error) {
      console.error('read focus stats failed', error);
      return { day: key, sessions: 0, focusedMs: 0 };
    }
  }

  function close() {
    if (!db) return;
    if (ownsDatabase && databaseHandle) {
      try {
        databaseHandle.close();
      } catch (error) {
        console.error('close focus sqlite failed', error);
      }
    }
    db = null;
  }

  return {
    filePath: databasePath,
    loadActive,
    saveActive,
    finish,
    stats,
    close,
  };
}

module.exports = { createFocusStore };
