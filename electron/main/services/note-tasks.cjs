// 便签任务映射：把工作台任务转换为便签快照，并处理状态迁移。

const SUBTASK_STATUSES = new Set(['todo', 'doing', 'done']);

const COLUMN_ACCENTS = {
  backlog: '#7f89a3',
  todo: '#5b7cf0',
  doing: '#e9923f',
  testing: '#3aab96',
  release: '#8b6ce8',
  review: '#d97878',
  unknown: '#d97878',
  done: '#35a46a',
};

const CUSTOM_ACCENTS = ['#6f8ff5', '#39a9bd', '#cc8550', '#a078da', '#4fae78', '#cf6f92'];

const ENTITIES = [
  [/&nbsp;/gi, ' '],
  [/&lt;/gi, '<'],
  [/&gt;/gi, '>'],
  [/&quot;/gi, '"'],
  [/&#0*39;/gi, "'"],
  [/&#x0*27;/gi, "'"],
  [/&amp;/gi, '&'],
];

// 去掉富文本标签，得到便签卡片的一行纯文本预览。
function plainText(value, max = 240) {
  let text = String(value == null ? '' : value)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  for (const [pattern, replacement] of ENTITIES) text = text.replace(pattern, replacement);
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

// 计算状态列的主题色，与工作台保持一致。
function columnAccent(id) {
  if (COLUMN_ACCENTS[id]) return COLUMN_ACCENTS[id];
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return CUSTOM_ACCENTS[hash % CUSTOM_ACCENTS.length];
}

// 规范化子任务状态并兼容旧的 done 布尔值。
function subtaskStatusOf(item) {
  const raw = String((item && item.status) || '').toLowerCase();
  if (SUBTASK_STATUSES.has(raw)) return raw;
  return item && item.done ? 'done' : 'todo';
}

// 停用/删除的任务不进入便签。
function isLiveTask(task) {
  return Boolean(task && !task.deletedAt && !task.hiddenAt && !task.finalizedAt);
}

// 把工作台任务转换为便签卡片快照：只保留标题、一行内容与子任务标题。
function toNoteTask(task) {
  if (!isLiveTask(task)) return null;
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  return {
    id: task.id,
    title: String(task.title || ''),
    preview: plainText(task.note),
    columnId: String(task.columnId || task.status || ''),
    updatedAt: Number(task.updatedAt) || 0,
    subtasks: subtasks
      .filter((item) => item && item.title)
      .map((item) => ({
        id: item.id,
        title: String(item.title),
        status: subtaskStatusOf(item),
        done: subtaskStatusOf(item) === 'done',
      })),
  };
}

// 生成便签状态选择用的状态列；保留全部列用于标题与颜色，enabled 决定是否可选。
function noteColumns(columns) {
  return (Array.isArray(columns) ? columns : [])
    .filter((column) => column && column.id)
    .map((column) => ({
      id: column.id,
      title: column.title,
      enabled: Boolean(column.enabled),
      accent: columnAccent(column.id),
    }));
}

// 同步状态迁移产生的时间戳，与工作台 applyStatusLifecycle 保持一致。
function applyStatusLifecycle(task, nextStatus, now) {
  const pausedAt = task.pausedAt;
  task.columnId = nextStatus;
  if ('status' in task) task.status = nextStatus;
  if (nextStatus === 'doing' && !task.startedAt) task.startedAt = now;
  if (nextStatus === 'done') {
    if (!task.completedAt) task.completedAt = now;
  } else {
    task.completedAt = null;
  }
  if (nextStatus === 'review' || nextStatus === 'unknown') {
    if (!task.pausedAt) task.pausedAt = now;
  } else {
    if (pausedAt && task.startedAt) task.startedAt += Math.max(0, now - pausedAt);
    task.pausedAt = null;
  }
}

// 在便签里切换任务状态，返回被修改的任务。
function applyTaskStatus(tasks, columns, taskId, columnId, now) {
  const column = (Array.isArray(columns) ? columns : []).find(
    (entry) => entry.id === columnId && entry.enabled
  );
  if (!column) return null;
  const task = (Array.isArray(tasks) ? tasks : []).find(
    (entry) => entry.id === taskId && isLiveTask(entry)
  );
  if (!task) return null;
  if (task.columnId !== column.id) applyStatusLifecycle(task, column.id, now);
  task.updatedAt = now;
  return task;
}

// 在便签里切换子任务状态，返回被修改的子任务。
function applySubtaskStatus(tasks, taskId, subtaskId, status, now) {
  const task = (Array.isArray(tasks) ? tasks : []).find(
    (entry) => entry.id === taskId && isLiveTask(entry)
  );
  if (!task) return null;
  const subtask = (Array.isArray(task.subtasks) ? task.subtasks : []).find(
    (entry) => entry.id === subtaskId
  );
  if (!subtask) return null;
  const next = SUBTASK_STATUSES.has(status) ? status : 'todo';
  subtask.status = next;
  subtask.done = next === 'done';
  task.updatedAt = now;
  return subtask;
}

// 在便签里快捷创建一个只含标题的工作台任务，按状态列补齐生命周期时间。
function createQuickTask(tasks, columns, input, now, id) {
  const title = String((input && input.title) || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  const taskId = String(id || '');
  if (!title || !taskId) return null;
  const enabled = (Array.isArray(columns) ? columns : []).filter(
    (column) => column && column.enabled
  );
  if (!enabled.length) return null;
  const requested = enabled.find(
    (column) => column.id === String((input && input.columnId) || '')
  );
  const column = requested || enabled.find((entry) => entry.id === 'todo') || enabled[0];
  const task = {
    id: taskId,
    title,
    note: '',
    remarks: '',
    priority: 'normal',
    due: '',
    status: column.id,
    columnId: column.id,
    subtasks: [],
    predecessorIds: [],
    dependsOn: [],
    tags: [],
    startedAt: column.id === 'doing' ? now : null,
    completedAt: column.id === 'done' ? now : null,
    pausedAt: column.id === 'review' || column.id === 'unknown' ? now : null,
    hiddenAt: null,
    finalizedAt: null,
    deletedAt: null,
    workHours: null,
    createdAt: now,
    updatedAt: now,
  };
  const list = Array.isArray(tasks) ? tasks : [];
  list.unshift(task);
  return task;
}

// 生成通知工作台合并的任务补丁，只包含便签可修改的字段。
function taskPatch(task) {
  if (!task) return null;
  return {
    taskId: task.id,
    columnId: task.columnId,
    status: task.status,
    startedAt: task.startedAt ?? null,
    completedAt: task.completedAt ?? null,
    pausedAt: task.pausedAt ?? null,
    updatedAt: task.updatedAt,
    subtasks: (Array.isArray(task.subtasks) ? task.subtasks : []).map((item) => ({
      id: item.id,
      status: subtaskStatusOf(item),
      done: subtaskStatusOf(item) === 'done',
    })),
  };
}

module.exports = {
  SUBTASK_STATUSES,
  plainText,
  columnAccent,
  toNoteTask,
  noteColumns,
  applyStatusLifecycle,
  applyTaskStatus,
  applySubtaskStatus,
  createQuickTask,
  taskPatch,
  isLiveTask,
};
