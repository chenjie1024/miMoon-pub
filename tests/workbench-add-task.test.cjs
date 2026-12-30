// 工作台单条新增：一句话记下只追加一个任务，不要求整份快照。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createWorkbenchStore } = require('../electron/main/services/workbench-store.cjs');

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-wb-add-'));
  const store = createWorkbenchStore(
    path.join(dir, 'mimoon.db'),
    path.join(dir, 'workbench.json'),
    path.join(dir, 'workbench.db')
  );
  store.load();
  return { store, dir };
}

test('addTask 追加一条任务并补全新标签', () => {
  const { store, dir } = tempStore();
  const added = store.addTask({
    title: '见客户',
    due: '2026-11-27',
    dueTime: '10:00',
    priority: 'high',
    tags: ['工作'],
  });
  assert.equal(added.ok, true);
  assert.equal(added.task.title, '见客户');
  assert.equal(added.task.due, '2026-11-27');
  assert.equal(added.task.dueTime, '10:00');
  assert.equal(added.task.priority, 'high');
  assert.equal(added.task.status, 'todo');
  assert.equal(added.task.columnId, 'todo');
  assert.equal(added.task.tags.length, 1);

  const tags = store.get().tags;
  const tag = tags.find((entry) => entry.title === '工作');
  assert.ok(tag);
  assert.equal(added.task.tags[0], tag.id);

  // 第二次用同名标签复用，不重复创建。
  const second = store.addTask({ title: '写周报', due: '', dueTime: '', priority: 'normal', tags: ['工作'] });
  assert.equal(second.ok, true);
  assert.equal(store.get().tags.filter((entry) => entry.title === '工作').length, 1);

  store.save();
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('addTask 重启后保留 dueTime，空标题被拒绝', () => {
  const { store, dir } = tempStore();
  const file = path.join(dir, 'mimoon.db');
  const added = store.addTask({ title: '复盘', due: '2026-11-28', dueTime: '19:30' });
  assert.equal(added.ok, true);
  assert.deepEqual(store.addTask({ title: '   ' }), { ok: false, error: 'invalid' });
  store.save();
  store.close();

  const reopened = createWorkbenchStore(file, path.join(dir, 'workbench.json'), path.join(dir, 'workbench.db'));
  reopened.load();
  const task = reopened.get().tasks.find((entry) => entry.title === '复盘');
  assert.equal(task.dueTime, '19:30');
  reopened.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('updateTask 可修改状态并安全追加备注，不覆盖已有内容', () => {
  const { store, dir } = tempStore();
  const added = store.addTask({ title: '跟进接口审核', priority: 'normal' });
  const taskId = added.task.id;
  const first = store.updateTask({
    taskId,
    status: 'doing',
    priority: 'high',
    due: '2026-12-16',
    dueTime: '10:00',
    appendRemark: '接口正在审核中\n明天查看进度 <script>alert(1)</script>',
  });
  assert.equal(first.ok, true);
  assert.equal(first.task.columnId, 'doing');
  assert.equal(first.task.priority, 'high');
  assert.equal(first.task.due, '2026-12-16');
  assert.equal(first.task.dueTime, '10:00');
  assert.match(first.task.remarks, /接口正在审核中<br>/);
  assert.match(first.task.remarks, /&lt;script&gt;/);
  assert.equal(first.task.remarks.includes('<script>'), false);

  const second = store.updateTask({
    taskId,
    appendRemark: '审核已通过，准备发布。',
  });
  assert.equal(second.ok, true);
  assert.match(second.task.remarks, /准备发布/);
  assert.match(second.task.remarks, /接口正在审核中/);
  assert.deepEqual(store.updateTask({ taskId, status: 'missing-column' }), {
    ok: false,
    error: 'status',
  });
  assert.deepEqual(store.updateTask({ taskId, priority: 'high' }), {
    ok: false,
    error: 'unchanged',
  });

  store.save();
  store.close();
  const reopened = createWorkbenchStore(
    path.join(dir, 'mimoon.db'),
    path.join(dir, 'workbench.json'),
    path.join(dir, 'workbench.db')
  );
  reopened.load();
  const task = reopened.get().tasks.find((entry) => entry.id === taskId);
  assert.equal(task.columnId, 'doing');
  assert.match(task.remarks, /准备发布/);
  reopened.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
