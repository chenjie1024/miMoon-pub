// 便签状态存储：窗口设置、固定任务与摆放位置的校验与持久化。

const { resolveDatabase } = require('../db/database.cjs');

const NOTE_SKINS = ['glass', 'frost', 'midnight', 'paper'];
const MIN_WIDTH = 260;
const MAX_WIDTH = 620;
const MIN_HEIGHT = 320;
const MAX_HEIGHT = 900;
const MIN_OPACITY = 0.4;
const MAX_PINNED = 40;
const TASK_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

const DEFAULT_NOTE_SETTINGS = Object.freeze({
  skin: 'glass',
  width: 336,
  height: 480,
  opacity: 0.94,
  alwaysOnTop: true,
  clickThrough: false,
  collapsed: false,
});

// 把数值限制在整数区间内，非法值回退默认值。
function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

// 把透明度限制在可读区间并保留两位小数。
function clampOpacity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULT_NOTE_SETTINGS.opacity;
  return Math.round(Math.max(MIN_OPACITY, Math.min(1, number)) * 100) / 100;
}

// 清洗便签窗口设置。
function sanitizeSettings(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    skin: NOTE_SKINS.includes(source.skin) ? source.skin : DEFAULT_NOTE_SETTINGS.skin,
    width: clampInt(
      source.width,
      MIN_WIDTH,
      MAX_WIDTH,
      DEFAULT_NOTE_SETTINGS.width
    ),
    height: clampInt(
      source.height,
      MIN_HEIGHT,
      MAX_HEIGHT,
      DEFAULT_NOTE_SETTINGS.height
    ),
    opacity: clampOpacity(source.opacity),
    alwaysOnTop:
      source.alwaysOnTop === undefined
        ? DEFAULT_NOTE_SETTINGS.alwaysOnTop
        : Boolean(source.alwaysOnTop),
    clickThrough:
      source.clickThrough === undefined
        ? DEFAULT_NOTE_SETTINGS.clickThrough
        : Boolean(source.clickThrough),
    collapsed:
      source.collapsed === undefined
        ? DEFAULT_NOTE_SETTINGS.collapsed
        : Boolean(source.collapsed),
  };
}

// 清洗固定任务 ID 列表：去重、校验格式并限制数量。
function sanitizePinned(value) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    const id = String(raw == null ? '' : raw).trim();
    if (!TASK_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    list.push(id);
    if (list.length >= MAX_PINNED) break;
  }
  return list;
}

// 清洗完整便签状态。
function sanitizeNoteState(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  return {
    settings: sanitizeSettings(source.settings),
    pinnedTaskIds: sanitizePinned(source.pinnedTaskIds),
    x: Number.isFinite(source.x) ? Math.round(source.x) : null,
    y: Number.isFinite(source.y) ? Math.round(source.y) : null,
    visible: Boolean(source.visible),
  };
}

// 生成便签的默认状态。
function defaultNoteState() {
  return sanitizeNoteState({});
}

// 创建便签持久化实例：窗口设置与固定任务分表存放在应用 SQLite 数据库。
function createNoteStore(filePath) {
  let state = defaultNoteState();
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  if (!db && resolved.error) console.error('open note sqlite failed', resolved.error);

  // 将完整便签状态写入 SQLite。
  function writeState() {
    if (!db) return;
    const now = Date.now();
    const settings = state.settings;
    databaseHandle.transaction(() => {
      db.prepare(`
        INSERT INTO note_settings (
          id, skin, width, height, opacity, always_on_top, click_through,
          collapsed, window_x, window_y, visible, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          skin = excluded.skin,
          width = excluded.width,
          height = excluded.height,
          opacity = excluded.opacity,
          always_on_top = excluded.always_on_top,
          click_through = excluded.click_through,
          collapsed = excluded.collapsed,
          window_x = excluded.window_x,
          window_y = excluded.window_y,
          visible = excluded.visible,
          updated_at = excluded.updated_at
      `).run(
        settings.skin,
        settings.width,
        settings.height,
        settings.opacity,
        settings.alwaysOnTop ? 1 : 0,
        settings.clickThrough ? 1 : 0,
        settings.collapsed ? 1 : 0,
        state.x,
        state.y,
        state.visible ? 1 : 0,
        now
      );
      db.prepare('DELETE FROM note_pinned_tasks').run();
      const insertPinned = db.prepare(`
        INSERT INTO note_pinned_tasks (task_id, sort_order, pinned_at)
        VALUES (?, ?, ?)
      `);
      state.pinnedTaskIds.forEach((taskId, index) => {
        insertPinned.run(taskId, index, now);
      });
    });
  }

  // 从 SQLite 读取便签设置与固定任务。
  function readState() {
    if (!db) {
      state = defaultNoteState();
      return state;
    }
    const row = db
      .prepare(`
        SELECT skin, width, height, opacity, always_on_top, click_through,
               collapsed, window_x, window_y, visible
        FROM note_settings
        WHERE id = 1
      `)
      .get();
    const pinned = db
      .prepare('SELECT task_id FROM note_pinned_tasks ORDER BY sort_order ASC')
      .all()
      .map((entry) => entry.task_id);
    if (!row) {
      state = defaultNoteState();
      try {
        writeState();
      } catch (error) {
        console.error('write default note state failed', error);
      }
      return state;
    }
    state = sanitizeNoteState({
      settings: {
        skin: row.skin,
        width: row.width,
        height: row.height,
        opacity: row.opacity,
        alwaysOnTop: Boolean(row.always_on_top),
        clickThrough: Boolean(row.click_through),
        collapsed: Boolean(row.collapsed),
      },
      pinnedTaskIds: pinned,
      x: row.window_x,
      y: row.window_y,
      visible: Boolean(row.visible),
    });
    return state;
  }

  return {
    filePath: databasePath,
    get: () => state,
    set(next) {
      state = sanitizeNoteState(next);
      return state;
    },
    load() {
      return readState();
    },
    save() {
      try {
        writeState();
      } catch (error) {
        console.error('save note sqlite failed', error);
      }
    },
    close() {
      if (!db) return;
      if (ownsDatabase && databaseHandle) {
        try {
          databaseHandle.close();
        } catch (error) {
          console.error('close note sqlite failed', error);
        }
      }
      db = null;
    },
  };
}

module.exports = {
  createNoteStore,
  sanitizeNoteState,
  defaultNoteState,
  DEFAULT_NOTE_SETTINGS,
  NOTE_SKINS,
  MAX_PINNED,
  MIN_WIDTH,
  MAX_WIDTH,
  MIN_HEIGHT,
  MAX_HEIGHT,
  MIN_OPACITY,
};
