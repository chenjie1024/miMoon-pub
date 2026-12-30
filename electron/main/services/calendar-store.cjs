// 日历存储：日记、日程、标签与偏好写入应用 SQLite 数据库。
// 只由主进程打开，渲染层通过 calendar:* IPC 读写。

const crypto = require('crypto');
const { resolveDatabase } = require('../db/database.cjs');

const ENTRY_KINDS = ['diary', 'event'];
const TAG_COLORS = ['violet', 'blue', 'green', 'amber', 'rose', 'teal'];
const DEFAULT_TAGS = [
  { name: '工作', color: 'violet' },
  { name: '日常', color: 'blue' },
  { name: '心情', color: 'rose' },
  { name: '运动', color: 'green' },
  { name: '学习', color: 'amber' },
];
const DEFAULT_SETTINGS = {
  weekStart: 1,
  showHoliday: true,
  showPayday: true,
  paydayDay: 15,
  showTaskDue: true,
  // 桌面小窗：位置、置顶与穿透都由这里持久化。
  desktop: { visible: false, x: null, y: null, alwaysOnTop: true, clickThrough: false },
};
const MAX_BODY = 20000;
const MAX_TITLE = 120;
const MAX_TAGS = 30;
const MAX_TAGS_PER_ENTRY = 8;
const MAX_TAG_NAME = 12;
const DEFAULT_EVENT_REMIND_MINUTES = 15;
const MAX_EVENT_REMIND_MINUTES = 1440;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const ENTRY_ID = /^cal-[0-9a-f][0-9a-f-]{7,39}$/i;
const TAG_ID = /^tag-[0-9a-f][0-9a-f-]{7,39}$/i;

// 生成条目主键。
function createEntryId() {
  return `cal-${crypto.randomUUID()}`;
}

// 生成标签主键。
function createTagId() {
  return `tag-${crypto.randomUUID()}`;
}

// 去掉首尾空白与控制字符，并截断到上限。
function clampText(value, limit) {
  const text = String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, limit);
  return text;
}

// 校验日期键：格式正确且不是越界日期。
function normalizeDay(value) {
  const day = String(value || '').trim();
  if (!DAY_KEY.test(day)) return '';
  const parts = day.split('-').map(Number);
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  if (
    date.getFullYear() !== parts[0] ||
    date.getMonth() !== parts[1] - 1 ||
    date.getDate() !== parts[2]
  ) {
    return '';
  }
  return day;
}

// 校验 HH:MM 时间，空字符串表示不设时间。
function normalizeClock(value) {
  const clock = String(value || '').trim();
  if (!clock) return '';
  return CLOCK.test(clock) ? clock : '';
}

// 日程提前提醒分钟数：缺省沿用旧的提前 15 分钟规则，null 表示不提醒。
function normalizeRemindBefore(value) {
  if (value === null) return null;
  if (value == null || value === '') return DEFAULT_EVENT_REMIND_MINUTES;
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return DEFAULT_EVENT_REMIND_MINUTES;
  return Math.max(0, Math.min(MAX_EVENT_REMIND_MINUTES, Math.round(minutes)));
}

// 清洗标签名：去掉换行与多余空白。
function normalizeTagName(value) {
  return clampText(value, MAX_TAG_NAME).replace(/\s+/g, ' ').trim();
}

// 清洗标签列表；未知字段丢弃，顺序即展示顺序。
function sanitizeTags(value) {
  const list = [];
  const seenIds = new Set();
  const seenNames = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object') continue;
    const name = normalizeTagName(raw.name);
    if (!name || seenNames.has(name)) continue;
    let id = String(raw.id || '').trim();
    if (!TAG_ID.test(id) || seenIds.has(id)) id = createTagId();
    seenIds.add(id);
    seenNames.add(name);
    list.push({
      id,
      name,
      color: TAG_COLORS.includes(raw.color) ? raw.color : TAG_COLORS[list.length % TAG_COLORS.length],
      order: list.length,
    });
    if (list.length >= MAX_TAGS) break;
  }
  return list;
}

// 清洗单条记录（日记或日程）。
function sanitizeEntry(raw, tags) {
  if (!raw || typeof raw !== 'object') return null;
  const day = normalizeDay(raw.day);
  if (!day) return null;
  const kind = ENTRY_KINDS.includes(raw.kind) ? raw.kind : '';
  if (!kind) return null;
  const knownTags = new Set((Array.isArray(tags) ? tags : []).map((tag) => tag.id));
  const entryTags = [];
  for (const id of Array.isArray(raw.tags) ? raw.tags : []) {
    const tagId = String(id || '').trim();
    if (!knownTags.has(tagId) || entryTags.includes(tagId)) continue;
    entryTags.push(tagId);
    if (entryTags.length >= MAX_TAGS_PER_ENTRY) break;
  }
  const now = Date.now();
  const createdAt = Number.isFinite(Number(raw.createdAt)) ? Math.round(Number(raw.createdAt)) : now;
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Math.round(Number(raw.updatedAt)) : createdAt;
  return {
    id: ENTRY_ID.test(String(raw.id || '')) ? String(raw.id) : createEntryId(),
    day,
    kind,
    title: kind === 'event' ? clampText(raw.title, MAX_TITLE).trim() : '',
    body: clampText(raw.body, MAX_BODY),
    tags: entryTags,
    start: kind === 'event' ? normalizeClock(raw.start) : '',
    end: kind === 'event' ? normalizeClock(raw.end) : '',
    done: kind === 'event' ? Boolean(raw.done) : false,
    ...(kind === 'event'
      ? { remindBeforeMinutes: normalizeRemindBefore(raw.remindBeforeMinutes) }
      : {}),
    createdAt,
    updatedAt,
  };
}

// 清洗桌面小窗的位置与开关；坐标缺失时留 null，由主进程算默认位置。
function sanitizeDesktop(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const x = Number(source.x);
  const y = Number(source.y);
  return {
    visible: Boolean(source.visible),
    x: Number.isFinite(x) ? Math.round(x) : null,
    y: Number.isFinite(y) ? Math.round(y) : null,
    alwaysOnTop: source.alwaysOnTop !== false,
    clickThrough: Boolean(source.clickThrough),
  };
}

// 清洗偏好设置；旧数据缺少新字段时按默认值补齐。
function sanitizeSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const payday = Math.round(Number(source.paydayDay));
  return {
    weekStart: Number(source.weekStart) === 0 ? 0 : 1,
    showHoliday: source.showHoliday !== false,
    showPayday: source.showPayday !== false,
    paydayDay: Number.isFinite(payday) && payday >= 1 && payday <= 31 ? payday : DEFAULT_SETTINGS.paydayDay,
    showTaskDue: source.showTaskDue !== false,
    desktop: sanitizeDesktop(source.desktop),
  };
}

// 按日期与创建顺序排序，保证日历与列表稳定。
function sortEntries(entries) {
  return entries.slice().sort((left, right) => {
    if (left.day !== right.day) return left.day < right.day ? -1 : 1;
    if (left.kind !== right.kind) return left.kind === 'diary' ? -1 : 1;
    return Number(left.createdAt || 0) - Number(right.createdAt || 0);
  });
}

// 创建日历持久化实例。
function createCalendarStore(filePath) {
  let state = { entries: [], tags: [], settings: { ...DEFAULT_SETTINGS } };
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  if (!db && resolved.error) console.error('open calendar sqlite failed', resolved.error);

  // 读取标签；表为空时写入默认标签，避免首屏空标签栏。
  function readTags() {
    const rows = db
      .prepare('SELECT tag_id, payload_json, sort_order FROM calendar_tags ORDER BY sort_order ASC')
      .all();
    if (!rows.length) {
      const seeded = sanitizeTags(
        DEFAULT_TAGS.map((tag, index) => ({ ...tag, id: createTagId(), order: index }))
      );
      writeTags(seeded);
      return seeded;
    }
    const tags = [];
    for (const row of rows) {
      let payload = null;
      try {
        payload = JSON.parse(row.payload_json);
      } catch {
        payload = null;
      }
      tags.push({ ...(payload || {}), id: row.tag_id, order: row.sort_order });
    }
    return sanitizeTags(tags);
  }

  // 标签整体写回：标签数量少，直接用事务全量替换。
  function writeTags(tags) {
    const now = Date.now();
    databaseHandle.transaction(() => {
      db.prepare('DELETE FROM calendar_tags').run();
      const insert = db.prepare(
        'INSERT INTO calendar_tags (tag_id, payload_json, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      );
      tags.forEach((tag, index) => {
        insert.run(
          tag.id,
          JSON.stringify({ name: tag.name, color: tag.color }),
          index,
          now,
          now
        );
      });
    });
  }

  // 读取全部条目；损坏的 JSON 直接跳过，不让一条脏数据拖垮整个窗口。
  function readEntries() {
    const rows = db
      .prepare('SELECT entry_id, day, kind, payload_json, created_at, updated_at FROM calendar_entries')
      .all();
    const entries = [];
    for (const row of rows) {
      let payload = null;
      try {
        payload = JSON.parse(row.payload_json);
      } catch {
        payload = null;
      }
      const entry = sanitizeEntry(
        {
          ...(payload || {}),
          id: row.entry_id,
          day: row.day,
          kind: row.kind,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
        state.tags
      );
      if (entry) entries.push(entry);
    }
    return sortEntries(entries);
  }

  // 读取偏好；缺失时写回默认值。
  function readSettings() {
    const row = db.prepare('SELECT payload_json FROM calendar_settings WHERE id = 1').get();
    if (!row) {
      const settings = { ...DEFAULT_SETTINGS };
      writeSettings(settings);
      return settings;
    }
    let payload = null;
    try {
      payload = JSON.parse(row.payload_json);
    } catch {
      payload = null;
    }
    return sanitizeSettings(payload);
  }

  // 偏好写回。
  function writeSettings(settings) {
    db.prepare(
      'INSERT INTO calendar_settings (id, payload_json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at'
    ).run(JSON.stringify(settings), Date.now());
  }

  // 单条记录 upsert，避免每次自动保存都重写整张表。
  function writeEntry(entry) {
    db.prepare(
      'INSERT INTO calendar_entries (entry_id, day, kind, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(entry_id) DO UPDATE SET day = excluded.day, kind = excluded.kind, payload_json = excluded.payload_json, updated_at = excluded.updated_at'
    ).run(
      entry.id,
      entry.day,
      entry.kind,
      JSON.stringify({
        title: entry.title,
        body: entry.body,
        tags: entry.tags,
        start: entry.start,
        end: entry.end,
        done: entry.done,
        ...(entry.kind === 'event'
          ? { remindBeforeMinutes: entry.remindBeforeMinutes }
          : {}),
      }),
      entry.createdAt,
      entry.updatedAt
    );
  }

  // 删除单条记录。
  function removeEntryRow(entryId) {
    db.prepare('DELETE FROM calendar_entries WHERE entry_id = ?').run(entryId);
  }

  // 打开数据库并载入全部数据。
  function load() {
    if (!db) {
      state = { entries: [], tags: [], settings: { ...DEFAULT_SETTINGS } };
      return state;
    }
    try {
      state = { entries: [], tags: [], settings: { ...DEFAULT_SETTINGS } };
      state.tags = readTags();
      state.settings = readSettings();
      state.entries = readEntries();
    } catch (error) {
      console.error('read calendar sqlite failed', error);
      state = { entries: [], tags: [], settings: { ...DEFAULT_SETTINGS } };
    }
    return state;
  }

  // 找出某天已有的日记；一天只保留一篇日记。
  function findDiary(day, exceptId) {
    return (
      state.entries.find(
        (entry) => entry.kind === 'diary' && entry.day === day && entry.id !== exceptId
      ) || null
    );
  }

  return {
    filePath: databasePath,
    get: () => state,
    load,
    // 新增或更新一条日记 / 日程。
    saveEntry(raw) {
      const entry = sanitizeEntry(raw, state.tags);
      if (!entry) return { ok: false, error: 'invalid' };
      if (entry.kind === 'diary' && findDiary(entry.day, entry.id)) {
        return { ok: false, error: 'diary-exists' };
      }
      const existing = state.entries.find((item) => item.id === entry.id);
      const next = existing
        ? { ...entry, createdAt: existing.createdAt, updatedAt: Date.now() }
        : { ...entry, createdAt: Date.now(), updatedAt: Date.now() };
      if (!db) return { ok: false, error: 'store' };
      try {
        writeEntry(next);
      } catch (error) {
        console.error('save calendar entry failed', error);
        return { ok: false, error: 'store' };
      }
      state.entries = sortEntries(
        existing
          ? state.entries.map((item) => (item.id === next.id ? next : item))
          : [...state.entries, next]
      );
      return { ok: true, entry: next };
    },
    // 删除一条记录。
    deleteEntry(id) {
      const entryId = String(id || '');
      const exists = state.entries.some((entry) => entry.id === entryId);
      if (!exists) return { ok: false, error: 'missing' };
      if (db) {
        try {
          removeEntryRow(entryId);
        } catch (error) {
          console.error('delete calendar entry failed', error);
          return { ok: false, error: 'store' };
        }
      }
      state.entries = state.entries.filter((entry) => entry.id !== entryId);
      return { ok: true };
    },
    // 保存标签：删除标签时同步从已有条目里摘掉，避免残留脏 ID。
    saveTags(value) {
      const tags = sanitizeTags(value);
      if (!db) return { ok: false, error: 'store' };
      const known = new Set(tags.map((tag) => tag.id));
      const affected = [];
      for (const entry of state.entries) {
        const nextTags = entry.tags.filter((id) => known.has(id));
        if (nextTags.length !== entry.tags.length) {
          affected.push({ ...entry, tags: nextTags, updatedAt: Date.now() });
        }
      }
      try {
        writeTags(tags);
        for (const entry of affected) writeEntry(entry);
      } catch (error) {
        console.error('save calendar tags failed', error);
        return { ok: false, error: 'store' };
      }
      const affectedMap = new Map(affected.map((entry) => [entry.id, entry]));
      state.tags = tags;
      state.entries = state.entries.map((entry) => affectedMap.get(entry.id) || entry);
      return { ok: true, tags, entries: state.entries };
    },
    // 保存偏好。
    saveSettings(patch) {
      const settings = sanitizeSettings({ ...state.settings, ...(patch || {}) });
      if (!db) return { ok: false, error: 'store' };
      try {
        writeSettings(settings);
      } catch (error) {
        console.error('save calendar settings failed', error);
        return { ok: false, error: 'store' };
      }
      state.settings = settings;
      return { ok: true, settings };
    },
    close() {
      if (!db) return;
      if (ownsDatabase && databaseHandle) {
        try {
          databaseHandle.close();
        } catch (error) {
          console.error('close calendar sqlite failed', error);
        }
      }
      db = null;
    },
  };
}

module.exports = {
  createCalendarStore,
  sanitizeEntry,
  sanitizeTags,
  sanitizeSettings,
  sanitizeDesktop,
  DEFAULT_TAGS,
  DEFAULT_SETTINGS,
  TAG_COLORS,
  ENTRY_KINDS,
};
