// 任务工作台存储：状态、任务、子任务、标签、外观的校验与持久化。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { applyStatusLifecycle } = require('./note-tasks.cjs');
const { resolveDatabase } = require('../db/database.cjs');

const MAX_COLUMNS = 20;
const MAX_VISIBLE_COLUMNS = 7;
const FIXED_COLUMN_ID = 'todo';
const COLUMN_TRIM_ORDER = ['review', 'unknown', 'testing', 'backlog', 'doing', 'release', 'done'];
const MAX_TASKS = 4000;
const MAX_NOTE_LENGTH = 8000000;
const MAX_SUBTASKS = 300;
const MAX_SUBTASK_CONTENT = 500000;
const MAX_SUBTASK_NOTE = 4000;
const MAX_SUBTASK_CHILDREN = 100;
const MAX_PREDECESSORS = 100;
const MAX_TAGS = 30;
const BUILTIN_TAGS = [
  { id: 'bug', title: 'BUG' },
  { id: 'feature', title: '需求' },
  { id: 'docs', title: '文档' },
  { id: 'improvement', title: '优化' },
  { id: 'refactor', title: '重构' },
  { id: 'other', title: '其他' },
];
const BUILTIN_TAG_IDS = new Set(BUILTIN_TAGS.map((tag) => tag.id));
const PRIORITIES = ['low', 'normal', 'high'];
const SUBTASK_STATUSES = new Set([
  'backlog',
  'todo',
  'doing',
  'testing',
  'release',
  'done',
  'unknown',
]);
const APPEARANCE_MODES = ['light', 'dark', 'system'];
const APPEARANCE_BACKGROUNDS = ['sun', 'blush', 'solid'];
const DEFAULT_APPEARANCE = Object.freeze({
  mode: 'system',
  background: 'solid',
  solid: '#EEF2FB',
});

const BUILTIN_COLUMNS = [
  { id: 'backlog', title: '待领取', enabled: true },
  { id: 'todo', title: '待办', enabled: true },
  { id: 'doing', title: '进行中', enabled: true },
  { id: 'testing', title: '测试中', enabled: true },
  { id: 'release', title: '待发布', enabled: true },
  { id: 'review', title: '待审核', enabled: false },
  { id: 'unknown', title: '待确认', enabled: true },
  { id: 'done', title: '已完成', enabled: true },
];

const BUILTIN_TITLES = new Map(BUILTIN_COLUMNS.map((column) => [column.id, column.title]));

// 生成带前缀的唯一 ID。
function createId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

// 规范化、去首尾空白并截断文本。
function clampText(value, max) {
  return String(value == null ? '' : value)
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);
}

// 校验 YYYY-MM-DD 是真实日期；空字符串保留“未设置”。
function normalizeDueDate(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? text
    : null;
}

// 校验 HH:MM；空字符串表示清除时间。
function normalizeDueTime(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return '';
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : null;
}

// 转义模型生成的纯文本，追加到富文本备注时不执行任何 HTML。
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 把纯文本追加为段落，保留换行并避免注入标签。
function appendRemarkHtml(existing, value) {
  const text = clampText(value, 4000);
  if (!text) return String(existing || '');
  const lines = text.split('\n').map(escapeHtml).join('<br>');
  const block = `<p>${lines}</p>`;
  const current = String(existing || '');
  return current.trim() ? `${current}${block}` : block;
}

// 校验时间戳，非法值返回 null。
function timestamp(value) {
  return Number.isFinite(value) ? Math.round(value) : null;
}

// 规范化子任务状态并兼容旧的 done 布尔值。
function subtaskStatus(value, done) {
  const raw = String(value || '').toLowerCase();
  const mapped = raw === 'staging' ? 'release' : raw === 'review' ? 'unknown' : raw;
  if (SUBTASK_STATUSES.has(mapped)) return mapped;
  return done ? 'done' : 'todo';
}

// 清洗状态列并补齐缺失的内置状态。
function sanitizeColumns(value) {
  const source = Array.isArray(value) ? value : BUILTIN_COLUMNS;
  const seen = new Set();
  const columns = [];

  for (const raw of source) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) || seen.has(id)) continue;
    if (id === 'staging') continue;
    seen.add(id);
    columns.push({
      id,
      title: clampText(raw.title, 24) || BUILTIN_TITLES.get(id) || '未命名状态',
      enabled: Boolean(raw.enabled),
    });
  }

  for (const column of BUILTIN_COLUMNS) {
    if (seen.has(column.id)) continue;
    seen.add(column.id);
    columns.push({ ...column });
  }

  const todo = columns.find((column) => column.id === FIXED_COLUMN_ID);
  if (todo) {
    todo.enabled = true;
    todo.title = '待办';
  }

  let enabledCount = columns.filter((column) => column.enabled).length;
  if (enabledCount > MAX_VISIBLE_COLUMNS) {
    for (const id of COLUMN_TRIM_ORDER) {
      if (enabledCount <= MAX_VISIBLE_COLUMNS) break;
      const column = columns.find((entry) => entry.id === id);
      if (column && column.enabled) {
        column.enabled = false;
        enabledCount -= 1;
      }
    }
    for (let index = columns.length - 1; index >= 0 && enabledCount > MAX_VISIBLE_COLUMNS; index -= 1) {
      const column = columns[index];
      if (column.id !== FIXED_COLUMN_ID && column.enabled) {
        column.enabled = false;
        enabledCount -= 1;
      }
    }
  }

  if (!columns.some((column) => column.enabled)) {
    if (todo) todo.enabled = true;
    else columns[0].enabled = true;
  }

  if (columns.length > MAX_COLUMNS && todo) {
    return [todo, ...columns.filter((column) => column.id !== FIXED_COLUMN_ID)].slice(0, MAX_COLUMNS);
  }
  return columns.slice(0, MAX_COLUMNS);
}

// 清洗子任务的子任务。
function sanitizeSubtaskChildren(value) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object') continue;
    const title = clampText(raw.title, 500);
    if (!title) continue;
    let id = String(raw.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || seen.has(id)) {
      id = createId('subtask-child');
      while (seen.has(id)) id = createId('subtask-child');
    }
    seen.add(id);
    const done = Boolean(raw.done);
    const status = subtaskStatus(raw.status, done);
    list.push({
      id,
      title,
      done: status === 'done',
      status,
      note: clampText(raw.note ?? raw.remark, MAX_SUBTASK_NOTE),
      remark: clampText(raw.remark ?? raw.note, MAX_SUBTASK_NOTE),
      inReport: raw.inReport !== false,
      detailInReport: raw.detailInReport !== false,
    });
    if (list.length >= MAX_SUBTASK_CHILDREN) break;
  }
  return list;
}

// 清洗子任务及其富文本、备注和子项。
function sanitizeSubtasks(value) {
  const list = [];
  const seen = new Set();
  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object') continue;
    const title = clampText(raw.title, 200);
    if (!title) continue;
    let id = String(raw.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || seen.has(id)) {
      id = createId('subtask');
      while (seen.has(id)) id = createId('subtask');
    }
    seen.add(id);
    const done = Boolean(raw.done);
    const status = subtaskStatus(raw.status, done);
    list.push({
      id,
      title,
      done: status === 'done',
      status,
      content: clampText(raw.content, MAX_SUBTASK_CONTENT),
      note: clampText(raw.note ?? raw.remark, MAX_SUBTASK_NOTE),
      remark: clampText(raw.remark ?? raw.note, MAX_SUBTASK_NOTE),
      inReport: raw.inReport !== false,
      detailInReport: raw.detailInReport !== false,
      children: sanitizeSubtaskChildren(raw.children),
    });
    if (list.length >= MAX_SUBTASKS) break;
  }
  return list;
}

// 转义旧日志合并为 HTML 时的文本。
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => {
    if (char === '&') return '&amp;';
    if (char === '<') return '&lt;';
    if (char === '>') return '&gt;';
    if (char === '"') return '&quot;';
    return '&#39;';
  });
}

// 将旧备注/问题记录迁移为富文本 HTML。
function legacyLogsToHtml(value) {
  const parts = [];
  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object') continue;
    const text = clampText(raw.text, 4000);
    if (!text) continue;
    const label = raw.kind === 'issue' ? '问题' : '备注';
    parts.push(
      `<p><strong>${label}</strong>：${escapeHtml(text).replace(/\n/g, '<br>')}</p>`
    );
    if (parts.length >= 500) break;
  }
  return parts.join('');
}

// 清洗任务标签并保证默认标签始终存在。
function sanitizeTags(value) {
  const custom = [];
  const seenIds = new Set(BUILTIN_TAG_IDS);
  const seenTitles = new Set(BUILTIN_TAGS.map((tag) => tag.title.toLowerCase()));

  for (const raw of Array.isArray(value) ? value : []) {
    if (!raw || typeof raw !== 'object') continue;
    const title = clampText(raw.title, 20);
    if (!title) continue;
    let id = String(raw.id || '').trim();
    if (BUILTIN_TAG_IDS.has(id)) continue;
    const key = title.toLowerCase();
    if (seenTitles.has(key)) continue;
    if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) || seenIds.has(id)) {
      id = createId('tag');
      while (seenIds.has(id)) id = createId('tag');
    }
    seenIds.add(id);
    seenTitles.add(key);
    custom.push({ id, title });
    if (BUILTIN_TAGS.length + custom.length >= MAX_TAGS) break;
  }

  return [...BUILTIN_TAGS.map((tag) => ({ ...tag })), ...custom];
}

// 清洗任务、子任务、标签和依赖关系。
function sanitizeTasks(value, columns, tags) {
  const byId = new Map(columns.map((column) => [column.id, column]));
  const enabled = columns.filter((column) => column.enabled);
  const fallback = enabled.find((column) => column.id === 'todo') || enabled[0] || columns[0];
  const validTagIds = new Set(tags.map((tag) => tag.id));
  const seen = new Set();
  const tasks = [];
  const source = Array.isArray(value) ? value : [];

  for (const raw of source) {
    if (!raw || typeof raw !== 'object') continue;
    const title = clampText(raw.title, 200);
    if (!title) continue;

    let id = String(raw.id || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || seen.has(id)) {
      id = createId('task');
      while (seen.has(id)) id = createId('task');
    }
    seen.add(id);

    const rawColumnId = String(raw.columnId || '');
    const requested = byId.get(rawColumnId === 'staging' ? 'release' : rawColumnId);
    const column = requested && requested.enabled ? requested : fallback;
    const createdAt = Number.isFinite(raw.createdAt) ? Math.round(raw.createdAt) : Date.now();
    const updatedAt = Number.isFinite(raw.updatedAt) ? Math.round(raw.updatedAt) : createdAt;
    const startedAt =
      timestamp(raw.startedAt) ?? (column.id === 'doing' ? createdAt : null);
    const completedAt =
      timestamp(raw.completedAt) ?? (column.id === 'done' ? updatedAt : null);
    const pausedAt =
      timestamp(raw.pausedAt) ??
      (column.id === 'review' || column.id === 'unknown' ? updatedAt : null);
    const hours = Number(raw.workHours);
    const workHours =
      raw.workHours == null || raw.workHours === ''
        ? null
        : Number.isFinite(hours) && hours >= 0
          ? Math.round(hours * 100) / 100
          : null;
    const due = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.due || '')) ? String(raw.due) : '';
    const dueTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.dueTime || ''))
      ? String(raw.dueTime)
      : '';
    const remarks = clampText(raw.remarks, MAX_NOTE_LENGTH) || legacyLogsToHtml(raw.logs);
    const taskTags = Array.from(
      new Set(
        (Array.isArray(raw.tags) ? raw.tags : []).filter((tagId) => typeof tagId === 'string')
      )
    ).filter((tagId) => validTagIds.has(tagId));

    tasks.push({
      id,
      title,
      note: clampText(raw.note, MAX_NOTE_LENGTH),
      remarks,
      priority: PRIORITIES.includes(raw.priority) ? raw.priority : 'normal',
      due,
      dueTime,
      status: column.id,
      columnId: column.id,
      subtasks: sanitizeSubtasks(raw.subtasks),
      predecessorIds: Array.isArray(raw.predecessorIds)
        ? raw.predecessorIds.filter((item) => typeof item === 'string')
        : [],
      dependsOn: Array.isArray(raw.dependsOn)
        ? raw.dependsOn.filter((item) => typeof item === 'string')
        : [],
      tags: taskTags,
      startedAt,
      completedAt,
      pausedAt,
      hiddenAt: timestamp(raw.hiddenAt),
      finalizedAt: timestamp(raw.finalizedAt),
      deletedAt: timestamp(raw.deletedAt),
      workHours,
      createdAt,
      updatedAt,
    });
  }

  const taskIds = new Set(tasks.map((task) => task.id));
  for (const task of tasks) {
    task.predecessorIds = Array.from(new Set(task.predecessorIds))
      .filter((id) => id !== task.id && taskIds.has(id))
      .slice(0, MAX_PREDECESSORS);
  }

  return tasks.slice(0, MAX_TASKS);
}

// 清洗工作台外观配置。
function sanitizeAppearance(value) {
  const source = value && typeof value === 'object' ? value : {};
  const mode = APPEARANCE_MODES.includes(source.mode) ? source.mode : DEFAULT_APPEARANCE.mode;
  const background = APPEARANCE_BACKGROUNDS.includes(source.background)
    ? source.background
    : DEFAULT_APPEARANCE.background;
  const solid = /^#[0-9a-f]{6}$/i.test(String(source.solid || ''))
    ? String(source.solid)
    : DEFAULT_APPEARANCE.solid;
  return { mode, background, solid };
}

// 清洗工作台完整状态。
function sanitize(input = {}) {
  const source = input && typeof input === 'object' ? input : {};
  const columns = sanitizeColumns(source.columns);
  const tags = sanitizeTags(source.tags);
  return {
    columns,
    tags,
    tasks: sanitizeTasks(source.tasks, columns, tags),
    appearance: sanitizeAppearance(source.appearance),
  };
}

// 生成工作台默认数据。
function defaultState() {
  return sanitize({ columns: BUILTIN_COLUMNS, tasks: [] });
}

// 创建任务数据持久化存储实例：设置表与任务表均落在应用 SQLite 数据库。
function createWorkbenchStore(filePath, legacyPath, previousDatabasePath) {
  let state = defaultState();
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  const legacyFile = legacyPath || path.join(path.dirname(databasePath), 'workbench.json');
  const previousDatabase =
    previousDatabasePath || path.join(path.dirname(databasePath), 'workbench.db');
  if (!db && resolved.error) console.error('open workbench sqlite failed', resolved.error);

  // 读取旧版 JSON 工作台数据，用于一次性迁移。
  function readLegacy() {
    for (const file of [legacyFile, `${legacyFile}.bak`]) {
      try {
        const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
        return sanitize(JSON.parse(raw));
      } catch {
        // Try the backup or fall through to defaults.
      }
    }
    return null;
  }

  // 读取上一版独立 workbench.db，用于迁移到应用数据库。
  function readPreviousDatabase() {
    if (!previousDatabase || previousDatabase === databasePath) return null;
    if (!fs.existsSync(previousDatabase)) return null;
    let previous = null;
    try {
      previous = new DatabaseSync(previousDatabase, { readOnly: true });
      const settings = previous
        .prepare(`
          SELECT appearance_mode, appearance_background, appearance_solid,
                 columns_json, tags_json
          FROM workbench_settings
          WHERE id = 1
        `)
        .get();
      if (!settings) return null;
      const tasks = previous
        .prepare('SELECT payload_json FROM workbench_tasks ORDER BY sort_order ASC')
        .all()
        .map((row) => parseJson(row.payload_json, null))
        .filter(Boolean);
      return sanitize({
        columns: parseJson(settings.columns_json, []),
        tags: parseJson(settings.tags_json, []),
        tasks,
        appearance: {
          mode: settings.appearance_mode,
          background: settings.appearance_background,
          solid: settings.appearance_solid,
        },
      });
    } catch {
      return null;
    } finally {
      try {
        if (previous) previous.close();
      } catch {
        // Ignore close failures on an unreadable legacy database.
      }
    }
  }

  // 迁移完成后移除旧 JSON 和旧独立数据库文件。
  function removeLegacyFiles() {
    const files = [
      legacyFile,
      `${legacyFile}.bak`,
      `${legacyFile}.migrated`,
      `${legacyFile}.tmp`,
      previousDatabase,
      `${previousDatabase}-wal`,
      `${previousDatabase}-shm`,
      `${previousDatabase}-journal`,
    ];
    for (const file of files) {
      if (!file || file === databasePath || file === `${databasePath}-wal` || file === `${databasePath}-shm`) {
        continue;
      }
      try {
        fs.unlinkSync(file);
      } catch {
        // Missing or locked legacy files are harmless.
      }
    }
  }

  // 解析数据库中的 JSON 字段。
  function parseJson(value, fallback) {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }

  // 将完整工作台状态写入 SQLite。
  function writeState() {
    if (!db) return;
    const now = Date.now();
    const settings = state.appearance;
    databaseHandle.transaction(() => {
      db.prepare(`
        INSERT INTO workbench_settings (
          id, appearance_mode, appearance_background, appearance_solid,
          columns_json, tags_json, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          appearance_mode = excluded.appearance_mode,
          appearance_background = excluded.appearance_background,
          appearance_solid = excluded.appearance_solid,
          columns_json = excluded.columns_json,
          tags_json = excluded.tags_json,
          updated_at = excluded.updated_at
      `).run(
        settings.mode,
        settings.background,
        settings.solid,
        JSON.stringify(state.columns),
        JSON.stringify(state.tags),
        now
      );
      db.prepare('DELETE FROM workbench_tasks').run();
      const insertTask = db.prepare(`
        INSERT INTO workbench_tasks (id, payload_json, sort_order, updated_at)
        VALUES (?, ?, ?, ?)
      `);
      state.tasks.forEach((task, index) => {
        insertTask.run(task.id, JSON.stringify(task), index, now);
      });
    });
  }

  // 从 SQLite 读取设置与任务并重建内存状态。
  function readState() {
    if (!db) {
      state = readLegacy() || defaultState();
      return state;
    }
    const settings = db
      .prepare(`
        SELECT appearance_mode, appearance_background, appearance_solid,
               columns_json, tags_json
        FROM workbench_settings
        WHERE id = 1
      `)
      .get();
    if (!settings) {
      const legacy = readPreviousDatabase() || readLegacy();
      state = legacy || defaultState();
      try {
        writeState();
        if (legacy) removeLegacyFiles();
      } catch (error) {
        console.error('migrate workbench to sqlite failed', error);
      }
      return state;
    }
    try {
      removeLegacyFiles();
    } catch {
      // Stale legacy files do not affect the authoritative database.
    }

    const tasks = db
      .prepare('SELECT payload_json FROM workbench_tasks ORDER BY sort_order ASC')
      .all()
      .map((row) => parseJson(row.payload_json, null))
      .filter(Boolean);
    state = sanitize({
      columns: parseJson(settings.columns_json, []),
      tags: parseJson(settings.tags_json, []),
      tasks,
      appearance: {
        mode: settings.appearance_mode,
        background: settings.appearance_background,
        solid: settings.appearance_solid,
      },
    });
    return state;
  }

  return {
    filePath: databasePath,
    legacyPath: legacyFile,
    get: () => state,
    set(next) {
      state = sanitize(next);
      return state;
    },
    // 单条新增：只追加一个任务，不让调用方回传整份快照（避免覆盖正在编辑的字段）。
    addTask(input) {
      const source = input && typeof input === 'object' ? input : {};
      const columns = state.columns;
      const enabled = columns.filter((column) => column.enabled);
      const column = enabled.find((entry) => entry.id === FIXED_COLUMN_ID) || enabled[0] || columns[0];
      if (!column) return { ok: false, error: 'column' };
      const now = Date.now();
      const wantedTags = (Array.isArray(source.tags) ? source.tags : [])
        .map((title) => clampText(title, 20))
        .filter(Boolean);
      // 按标题复用已有标签；不存在的标签自动新建，否则 #工作 会被静默丢掉。
      const nextTags = sanitizeTags([
        ...state.tags,
        ...wantedTags.map((title) => ({ id: '', title })),
      ]);
      const wantedSet = new Set(wantedTags.map((title) => title.toLowerCase()));
      const tagIds = nextTags
        .filter((tag) => wantedSet.has(tag.title.toLowerCase()))
        .map((tag) => tag.id);
      const raw = {
        id: createId('task'),
        title: source.title,
        note: '',
        remarks: '',
        priority: PRIORITIES.includes(source.priority) ? source.priority : 'normal',
        due: source.due || '',
        dueTime: source.dueTime || '',
        columnId: column.id,
        status: column.id,
        subtasks: [],
        predecessorIds: [],
        tags: tagIds,
        startedAt: column.id === 'doing' ? now : null,
        completedAt: null,
        pausedAt: column.id === 'review' || column.id === 'unknown' ? now : null,
        hiddenAt: null,
        finalizedAt: null,
        deletedAt: null,
        workHours: null,
        createdAt: now,
        updatedAt: now,
      };
      const nextTasks = sanitizeTasks([...state.tasks, raw], columns, nextTags);
      const task = nextTasks.find((entry) => entry.id === raw.id) || null;
      if (!task) return { ok: false, error: 'invalid' };
      state = { ...state, tags: nextTags, tasks: nextTasks };
      return { ok: true, task };
    },
    // 单条更新：只开放 Agent 需要的备注追加、状态、到期与优先级字段。
    updateTask(input) {
      const source = input && typeof input === 'object' ? input : {};
      const taskId = String(source.taskId || '').trim();
      const task = state.tasks.find(
        (entry) =>
          entry.id === taskId &&
          !entry.deletedAt &&
          !entry.hiddenAt &&
          !entry.finalizedAt
      );
      if (!task) return { ok: false, error: 'missing' };
      const now = Date.now();
      let changed = false;

      if (source.status != null) {
        const column = state.columns.find(
          (entry) => entry.id === String(source.status) && entry.enabled
        );
        if (!column) return { ok: false, error: 'status' };
        if (task.columnId !== column.id) {
          applyStatusLifecycle(task, column.id, now);
          changed = true;
        }
      }
      if (source.appendRemark != null) {
        const next = appendRemarkHtml(task.remarks, source.appendRemark);
        if (next !== task.remarks) {
          task.remarks = next;
          changed = true;
        }
      }
      if ('due' in source) {
        const next = normalizeDueDate(source.due);
        if (next == null) return { ok: false, error: 'due' };
        if (task.due !== next) {
          task.due = next;
          changed = true;
        }
      }
      if ('dueTime' in source) {
        const next = normalizeDueTime(source.dueTime);
        if (next == null) return { ok: false, error: 'dueTime' };
        if (task.dueTime !== next) {
          task.dueTime = next;
          changed = true;
        }
      }
      if (source.priority != null) {
        if (!PRIORITIES.includes(source.priority)) return { ok: false, error: 'priority' };
        if (task.priority !== source.priority) {
          task.priority = source.priority;
          changed = true;
        }
      }
      if (!changed) return { ok: false, error: 'unchanged' };
      task.updatedAt = now;
      state = sanitize(state);
      return { ok: true, task: state.tasks.find((entry) => entry.id === taskId) || null };
    },
    load() {
      return readState();
    },
    save() {
      try {
        writeState();
      } catch (error) {
        console.error('save workbench sqlite failed', error);
      }
    },
    close() {
      if (!db) return;
      if (ownsDatabase && databaseHandle) {
        try {
          databaseHandle.close();
        } catch (error) {
          console.error('close workbench sqlite failed', error);
        }
      }
      db = null;
    },
  };
}

module.exports = { createWorkbenchStore, sanitizeWorkbenchState: sanitize };
