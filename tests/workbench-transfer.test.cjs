// 任务导出/导入的单元测试：备份结构、导入校验、合并去重与替换语义。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  buildExportPayload,
  parseImportPayload,
  mergeWorkbenchStates,
  replaceWorkbenchState,
} = require('../electron/main/services/workbench-transfer.cjs');
const {
  sanitizeWorkbenchState,
} = require('../electron/main/services/workbench-store.cjs');

const COLUMNS = [
  { id: 'backlog', title: '待安排', enabled: true },
  { id: 'todo', title: '待办', enabled: true },
  { id: 'doing', title: '进行中', enabled: true },
];
const TAGS = [{ id: 'work', title: '工作' }];

// 构造一个最小可用的任务。
function task(id, overrides = {}) {
  return {
    id,
    title: `任务 ${id}`,
    note: '',
    remarks: '',
    priority: 'normal',
    due: '',
    dueTime: '',
    columnId: 'todo',
    status: 'todo',
    subtasks: [],
    predecessorIds: [],
    tags: [],
    startedAt: null,
    completedAt: null,
    pausedAt: null,
    hiddenAt: null,
    finalizedAt: null,
    deletedAt: null,
    workHours: null,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

test('buildExportPayload：带上格式、版本、看板、标签与任务', () => {
  const payload = buildExportPayload(
    { columns: COLUMNS, tags: TAGS, tasks: [task('a')] },
    { exportedAt: '2026-12-04T00:00:00.000Z', appVersion: '0.2.11' }
  );
  assert.equal(payload.format, EXPORT_FORMAT);
  assert.equal(payload.version, EXPORT_VERSION);
  assert.equal(payload.exportedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(payload.app.version, '0.2.11');
  assert.deepEqual(payload.columns, COLUMNS);
  assert.deepEqual(payload.tags, TAGS);
  assert.equal(payload.tasks.length, 1);
});

test('parseImportPayload：空文件、非 JSON、缺任务、版本过高都给出中文原因', () => {
  assert.equal(parseImportPayload('').ok, false);
  assert.equal(parseImportPayload('   ').ok, false);
  assert.equal(parseImportPayload('not json').ok, false);
  assert.equal(parseImportPayload('[1,2,3]').ok, false);
  assert.equal(parseImportPayload('{"columns":[]}').ok, false);

  const tooNew = JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION + 1, tasks: [] });
  const result = parseImportPayload(tooNew);
  assert.equal(result.ok, false);
  assert.match(result.error, /版本/);
});

test('parseImportPayload：兼容导出结构和手写的纯 state，并容忍 BOM', () => {
  const exported = buildExportPayload(
    { columns: COLUMNS, tags: TAGS, tasks: [task('a'), task('b')] },
    { exportedAt: '2026-12-04T00:00:00.000Z', appVersion: '0.2.11' }
  );
  const parsed = parseImportPayload(`\uFEFF${JSON.stringify(exported)}`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.tasks.length, 2);
  assert.equal(parsed.data.columns.length, 3);
  assert.equal(parsed.data.exportedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(parsed.data.appVersion, '0.2.11');

  const raw = parseImportPayload(JSON.stringify({ tasks: [task('c')] }));
  assert.equal(raw.ok, true);
  assert.equal(raw.data.tasks.length, 1);
  assert.deepEqual(raw.data.columns, []);
  assert.equal(raw.data.exportedAt, '');
});

test('mergeWorkbenchStates：同 id 任务跳过，新任务追加，看板/标签按 id 合并', () => {
  const current = {
    columns: COLUMNS,
    tags: TAGS,
    tasks: [task('a')],
    appearance: { mode: 'light', background: 'sun', solid: '#ffffff' },
  };
  const incoming = {
    columns: [...COLUMNS, { id: 'review', title: '待验收', enabled: true }],
    tags: [...TAGS, { id: 'life', title: '生活' }],
    tasks: [task('a'), task('b'), task('c')],
  };

  const merged = mergeWorkbenchStates(current, incoming);
  assert.equal(merged.added, 2);
  assert.equal(merged.skipped, 1);
  assert.equal(merged.state.tasks.length, 3);
  assert.deepEqual(
    merged.state.columns.map((column) => column.id),
    ['backlog', 'todo', 'doing', 'review']
  );
  assert.deepEqual(
    merged.state.tags.map((tag) => tag.id),
    ['work', 'life']
  );
  // 现有外观不被导入文件覆盖。
  assert.deepEqual(merged.state.appearance, current.appearance);
  // 同一个 id 保留现有那条，不会重复。
  assert.equal(merged.state.tasks.filter((item) => item.id === 'a').length, 1);
});

test('mergeWorkbenchStates：缺 id 的任务跳过，空文件不改变现有任务', () => {
  const current = { columns: COLUMNS, tags: TAGS, tasks: [task('a')] };
  const merged = mergeWorkbenchStates(current, { tasks: [{ title: '没有 id' }] });
  assert.equal(merged.added, 0);
  assert.equal(merged.skipped, 1);
  assert.equal(merged.state.tasks.length, 1);

  const empty = mergeWorkbenchStates(current, { columns: [], tags: [], tasks: [] });
  assert.equal(empty.added, 0);
  assert.equal(empty.state.tasks.length, 1);
});

test('replaceWorkbenchState：保留外观，用文件里的看板/标签/任务替换', () => {
  const current = {
    columns: COLUMNS,
    tags: TAGS,
    tasks: [task('old')],
    appearance: { mode: 'dark', background: 'solid', solid: '#111111' },
  };
  const incoming = {
    columns: [{ id: 'todo', title: '待办', enabled: true }],
    tags: [{ id: 'life', title: '生活' }],
    tasks: [task('x'), task('y')],
  };

  const replaced = replaceWorkbenchState(current, incoming);
  assert.equal(replaced.total, 2);
  assert.deepEqual(
    replaced.state.tasks.map((item) => item.id),
    ['x', 'y']
  );
  assert.deepEqual(replaced.state.tags, incoming.tags);
  assert.deepEqual(replaced.state.appearance, current.appearance);
});

test('replaceWorkbenchState：文件没带看板时沿用当前看板', () => {
  const current = { columns: COLUMNS, tags: TAGS, tasks: [task('old')] };
  const replaced = replaceWorkbenchState(current, { columns: [], tags: [], tasks: [task('x')] });
  assert.deepEqual(replaced.state.columns, COLUMNS);
  assert.deepEqual(replaced.state.tags, TAGS);
});

test('导入内容经过 store 清洗：未知看板回退到待办，超长标题被截断', () => {
  const incoming = {
    columns: [{ id: 'ghost', title: '不存在的看板', enabled: true }],
    tags: [],
    tasks: [task('x', { columnId: 'ghost', title: '标'.repeat(500) })],
  };
  const cleaned = sanitizeWorkbenchState({
    columns: incoming.columns,
    tags: incoming.tags,
    tasks: incoming.tasks,
    appearance: { mode: 'light', background: 'sun', solid: '#ffffff' },
  });
  assert.equal(cleaned.tasks.length, 1);
  // 只给了 ghost 看板时它会被保留，任务跟着落在 ghost 上；换成完全对不上的 id 才回退。
  assert.equal(cleaned.tasks[0].columnId, 'ghost');
  assert.ok(cleaned.tasks[0].title.length <= 200);

  const fallback = sanitizeWorkbenchState({
    columns: COLUMNS,
    tags: [],
    tasks: [task('y', { columnId: 'ghost' })],
    appearance: { mode: 'light', background: 'sun', solid: '#ffffff' },
  });
  assert.equal(fallback.tasks[0].columnId, 'todo');
});
