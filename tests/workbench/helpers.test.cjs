// 工作台纯配置与格式计算测试：确保从主视图抽离后的行为保持不变。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

function loadHelpers() {
  let uuidSequence = 0;
  const sandbox = {
    window: {},
    crypto: {
      randomUUID: () => `uuid-${++uuidSequence}`,
    },
  };
  sandbox.window.crypto = sandbox.crypto;
  vm.createContext(sandbox);
  for (const relative of [
    'src/features/workbench/WorkbenchOptions.js',
    'src/features/workbench/WorkbenchHelpers.js',
  ]) {
    const file = path.join(ROOT, relative);
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: relative });
  }
  return {
    options: sandbox.window.MiWorkbenchOptions,
    helpers: sandbox.window.MiWorkbenchHelpers,
  };
}

const { options, helpers } = loadHelpers();

test('日期格式与截止日展示按本地自然日计算', () => {
  const today = new Date(2026, 11, 16, 9, 30);
  assert.equal(helpers.localToday(today), '2026-12-16');
  assert.equal(helpers.formatDateInput(today), '2026-12-16');
  assert.equal(helpers.formatDue('2026-12-16', '', today), '今天');
  assert.equal(helpers.formatDue('2026-12-16', '18:00', today), '今天 18:00');
  assert.equal(helpers.formatDue('2027-01-05', '', today), '1/5');
  assert.equal(helpers.formatDue('invalid', '', today), 'invalid');
});

test('逾期判断排除已完成、大功告成和当天到期任务', () => {
  const today = new Date(2026, 11, 16, 9, 30);
  assert.equal(helpers.isOverdue({ due: '2026-12-15', columnId: 'todo' }, today), true);
  assert.equal(helpers.isOverdue({ due: '2026-12-16', columnId: 'todo' }, today), false);
  assert.equal(helpers.isOverdue({ due: '2026-12-15', columnId: 'done' }, today), false);
  assert.equal(
    helpers.isOverdue({ due: '2026-12-15', columnId: 'todo', finalizedAt: 1 }, today),
    false
  );
});

test('状态、优先级与标签配色保持确定性映射', () => {
  assert.equal(helpers.accentFor({ id: 'todo' }), options.COLUMN_ACCENTS.todo);
  assert.equal(
    helpers.accentFor({ id: 'custom-status' }),
    helpers.accentFor({ id: 'custom-status' })
  );
  assert.match(helpers.accentFor({ id: 'custom-status' }), /^#[0-9a-f]{6}$/);
  assert.equal(helpers.priorityLabel('high'), '高');
  assert.equal(helpers.priorityLabel('unknown'), '中');
  assert.equal(helpers.isBuiltinTag({ id: 'bug' }), true);
  assert.equal(helpers.isBuiltinTag({ id: 'custom' }), false);
  assert.equal(helpers.tagAccent({ id: 'bug' }), options.TAG_COLORS.bug);
  assert.equal(helpers.tagAccent(null), options.TAG_COLORS.other);
});

test('全部任务搜索文本包含状态、优先级、截止日和标签', () => {
  const columns = [
    { id: 'doing', title: '进行中' },
    { id: 'done', title: '已完成' },
  ];
  const tags = [
    { id: 'bug', title: '缺陷' },
    { id: 'api', title: '接口' },
  ];
  const text = helpers.allTaskSearchText(
    {
      title: '修复登录',
      columnId: 'doing',
      priority: 'high',
      due: '2026-12-18',
      tags: ['bug', 'api'],
    },
    columns,
    tags
  );
  for (const keyword of ['修复登录', '进行中', '高', '2026-12-18', '缺陷', '接口']) {
    assert.match(text, new RegExp(keyword));
  }
  assert.match(
    helpers.allTaskSearchText({ title: '归档', finalizedAt: 1, columnId: 'done' }, columns, tags),
    /大功告成/
  );
  assert.equal(helpers.allTaskSearchText(null, columns, tags), '');
});

test('便签尺寸与透明度清洗会钳制边界并回退非法值', () => {
  assert.equal(helpers.noteInt(350.6, 260, 620, 336), 351);
  assert.equal(helpers.noteInt(100, 260, 620, 336), 260);
  assert.equal(helpers.noteInt('bad', 260, 620, 336), 336);
  assert.equal(helpers.noteOpacity(0.1, 0.94), 0.4);
  assert.equal(helpers.noteOpacity(1.6, 0.94), 1);
  assert.equal(helpers.noteOpacity('bad', 0.94), 0.94);
});

test('工时计算使用注入数据源并保留空值语义', () => {
  const weekly = {
    taskWorkMs: (task, now) => (task.id === 'empty' ? null : now - 1000),
    formatWorkHours: (duration) => `${duration / 3600000} 小时`,
  };
  assert.equal(helpers.taskWorkHours({ id: 'task' }, 3601000, weekly), 1);
  assert.equal(helpers.taskWorkHours({ id: 'empty' }, 3601000, weekly), null);
  assert.equal(helpers.taskWorkHoursText({ id: 'task' }, 3601000, weekly), '1 小时');
  assert.equal(helpers.taskWorkHoursText(null, 3601000, weekly), '');
});

test('工时暂停态包含自动暂停的任务，但排除已完成任务', () => {
  assert.equal(helpers.isTaskPaused({ columnId: 'doing', pausedAt: 1000 }), true);
  assert.equal(helpers.isTaskPaused({ columnId: 'review', pausedAt: 1000 }), true);
  assert.equal(helpers.isTaskPaused({ columnId: 'doing', pausedAt: null }), false);
  assert.equal(helpers.isTaskPaused({ columnId: 'doing' }), false);
  assert.equal(helpers.isTaskPaused({ columnId: 'done', pausedAt: 1000 }), false);
  assert.equal(helpers.isTaskPaused(null), false);
});

test('唯一 ID 与大功告成时间格式保持原格式', () => {
  assert.equal(helpers.uid('task'), 'task-uuid-1');
  assert.equal(
    helpers.achievedDate({ finalizedAt: new Date(2026, 10, 26, 16, 20).getTime() }),
    '11月26日 16:20'
  );
  assert.equal(helpers.achievedDate({}), '');
});
