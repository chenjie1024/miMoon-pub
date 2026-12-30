// 工作台任务导出/导入：生成备份 JSON、校验导入文件，并按任务 id 合并或整体替换。
// 只做纯逻辑，文件读写与对话框留在 index.cjs，方便 Node 测试。

const EXPORT_FORMAT = 'mimoon-workbench';
const EXPORT_VERSION = 1;
// 任务备份都是文本；超过这个体积基本不可能是本应用导出的文件。
const MAX_IMPORT_BYTES = 32 * 1024 * 1024;

// 生成导出文件内容：带上看板与标签，换台机器导入后自定义状态也能还原。
function buildExportPayload(state, meta = {}) {
  const source = state && typeof state === 'object' ? state : {};
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: meta.exportedAt || new Date().toISOString(),
    app: { version: String(meta.appVersion || '') },
    columns: Array.isArray(source.columns) ? source.columns : [],
    tags: Array.isArray(source.tags) ? source.tags : [],
    tasks: Array.isArray(source.tasks) ? source.tasks : [],
  };
}

// 解析导入文件；只校验结构，字段清洗交给 workbench-store 的 sanitize。
function parseImportPayload(raw) {
  const text = String(raw == null ? '' : raw)
    .replace(/^\uFEFF/, '')
    .trim();
  if (!text) return { ok: false, error: '文件是空的' };

  let data = null;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: '不是有效的 JSON 文件' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '文件内容不是工作台任务数据' };
  }
  if (data.version != null && Number(data.version) > EXPORT_VERSION) {
    return { ok: false, error: '文件来自更高版本的 miMoon，请先升级应用' };
  }
  if (!Array.isArray(data.tasks)) {
    return { ok: false, error: '文件里没有任务数据（tasks）' };
  }

  return {
    ok: true,
    data: {
      columns: Array.isArray(data.columns) ? data.columns : [],
      tags: Array.isArray(data.tags) ? data.tags : [],
      tasks: data.tasks,
      exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
      appVersion: data.app && typeof data.app.version === 'string' ? data.app.version : '',
    },
  };
}

// 按 id 把文件里的看板/标签并进现有列表，同 id 以现有为准。
function mergeById(base, extra) {
  const merged = Array.isArray(base) ? [...base] : [];
  const seen = new Set(
    merged.filter((entry) => entry && entry.id).map((entry) => String(entry.id))
  );
  for (const entry of Array.isArray(extra) ? extra : []) {
    if (!entry || typeof entry !== 'object') continue;
    const id = String(entry.id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    merged.push(entry);
  }
  return merged;
}

// 合并导入：同 id 的任务视为同一条（跳过），其余任务追加进现有看板。
function mergeWorkbenchStates(current, incoming) {
  const base = current && typeof current === 'object' ? current : {};
  const extra = incoming && typeof incoming === 'object' ? incoming : {};
  const columns = mergeById(base.columns, extra.columns);
  const tags = mergeById(base.tags, extra.tags);

  const tasks = Array.isArray(base.tasks) ? [...base.tasks] : [];
  const known = new Set(tasks.filter((task) => task && task.id).map((task) => String(task.id)));
  let added = 0;
  let skipped = 0;
  for (const task of Array.isArray(extra.tasks) ? extra.tasks : []) {
    const id = task && typeof task === 'object' && task.id ? String(task.id) : '';
    // 没有 id 的任务（手改过的文件）没法去重，直接跳过。
    if (!id || known.has(id)) {
      skipped += 1;
      continue;
    }
    known.add(id);
    tasks.push(task);
    added += 1;
  }

  return { state: { ...base, columns, tags, tasks }, added, skipped };
}

// 替换导入：保留当前外观，用文件里的看板、标签与任务。
function replaceWorkbenchState(current, incoming) {
  const base = current && typeof current === 'object' ? current : {};
  const extra = incoming && typeof incoming === 'object' ? incoming : {};
  const columns = Array.isArray(extra.columns) && extra.columns.length
    ? extra.columns
    : base.columns;
  const tags = Array.isArray(extra.tags) && extra.tags.length ? extra.tags : base.tags;
  const tasks = Array.isArray(extra.tasks) ? extra.tasks : [];
  return { state: { ...base, columns, tags, tasks }, total: tasks.length };
}

module.exports = {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  MAX_IMPORT_BYTES,
  buildExportPayload,
  parseImportPayload,
  mergeWorkbenchStates,
  replaceWorkbenchState,
};
