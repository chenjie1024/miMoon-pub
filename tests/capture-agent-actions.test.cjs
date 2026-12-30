// 截图 Agent 动作纯逻辑测试：编辑范围、标签解析、草稿、预览参数与确认补丁。
const test = require('node:test');
const assert = require('node:assert/strict');

const agentActions = require('../src/features/capture/capture-agent-actions.js');

test('可编辑动作范围只包含四类写入动作', () => {
  for (const type of [
    'create_workbench_task',
    'update_workbench_task',
    'create_calendar_event',
    'set_work_clock',
  ]) {
    assert.equal(agentActions.assistantActionEditable({ type }), true);
  }
  assert.equal(agentActions.assistantActionEditable({ type: 'copy_text' }), false);
  assert.equal(agentActions.assistantActionEditable(null), false);
});

test('标签解析去重、去空、限长并最多保留五个', () => {
  assert.equal(agentActions.assistantTagsText(['工作', '紧急']), '工作, 紧急');
  assert.equal(agentActions.assistantTagsText(null), '');
  assert.deepEqual(agentActions.parseAssistantTags(' 工作，紧急,工作,  , 一, 二, 三, 四, 五'), [
    '工作',
    '紧急',
    '一',
    '二',
    '三',
  ]);
  assert.deepEqual(agentActions.parseAssistantTags(null), []);
});

test('任务、日程与到岗动作生成独立草稿并支持预览覆盖', () => {
  const task = {
    type: 'create_workbench_task',
    payload: {
      title: '跟进接口',
      due: '2026-12-18',
      dueTime: '10:00',
      priority: 'high',
      tags: ['工作', '接口'],
    },
  };
  const draft = agentActions.assistantActionDraft(task);
  assert.deepEqual(draft, {
    title: '跟进接口',
    due: '2026-12-18',
    dueTime: '10:00',
    priority: 'high',
    tagsText: '工作, 接口',
  });
  assert.deepEqual(
    agentActions.assistantPreviewPayload({ ...task, editing: false, draft }),
    task.payload
  );
  const preview = agentActions.assistantPreviewPayload({
    ...task,
    editing: true,
    draft: { ...draft, title: '已修改', tagsText: '工作，新标签' },
  });
  assert.equal(preview.title, '已修改');
  assert.deepEqual(preview.tags, ['工作', '新标签']);

  const updateAction = {
    type: 'update_workbench_task',
    payload: {
      status: 'doing',
      statusOptions: [
        { id: 'doing', title: '进行中' },
        { id: 'done', title: '已完成' },
      ],
    },
  };
  const updateDraft = agentActions.assistantActionDraft(updateAction);
  assert.equal(updateDraft.status, 'doing');
  const updatePreview = agentActions.assistantPreviewPayload({
    ...updateAction,
    editing: true,
    draft: { ...updateDraft, status: 'done' },
  });
  assert.equal(updatePreview.statusTitle, '已完成');

  const calendar = {
    type: 'create_calendar_event',
    payload: { title: '评审', day: '2026-12-20', start: '14:00', end: '15:00' },
  };
  assert.equal(agentActions.assistantActionDraft(calendar).remindBeforeMinutes, 15);
  assert.equal(
    agentActions.assistantActionDraft({
      type: 'create_calendar_event',
      payload: { remindBeforeMinutes: null },
    }).remindBeforeMinutes,
    null
  );
  const clock = { type: 'set_work_clock', payload: { day: '2026-12-16', time: '09:21:10' } };
  assert.deepEqual(agentActions.assistantActionDraft(clock), {
    day: '2026-12-16',
    time: '09:21:10',
  });
  assert.equal(agentActions.assistantActionDraft({ type: 'copy_text', payload: {} }), null);
});

test('确认补丁只包含当前动作类型允许修改的字段', () => {
  const createPatch = agentActions.assistantActionPatch({
    type: 'create_workbench_task',
    payload: { id: 'locked', type: 'locked' },
    originalPayload: {},
    draft: {
      title: '新任务',
      due: '',
      dueTime: '',
      priority: 'normal',
      tagsText: '工作，重复,工作',
    },
  });
  assert.deepEqual(createPatch, {
    title: '新任务',
    due: '',
    dueTime: '',
    priority: 'normal',
    tags: ['工作', '重复'],
  });
  assert.equal('id' in createPatch, false);
  assert.equal('type' in createPatch, false);

  const updatePatch = agentActions.assistantActionPatch({
    type: 'update_workbench_task',
    payload: { taskId: 'task-1' },
    originalPayload: { due: '', priority: 'normal' },
    draft: {
      status: 'doing',
      appendRemark: '补充说明',
      due: '2026-12-19',
      dueTime: '',
      priority: 'high',
    },
  });
  assert.deepEqual(updatePatch, {
    status: 'doing',
    appendRemark: '补充说明',
    due: '2026-12-19',
    priority: 'high',
  });

  const calendarPatch = agentActions.assistantActionPatch({
    type: 'create_calendar_event',
    payload: {},
    originalPayload: {},
    draft: {
      title: '评审',
      day: '2026-12-20',
      start: '14:00',
      end: '15:00',
      remindBeforeMinutes: null,
      tagsText: '工作',
    },
  });
  assert.deepEqual(calendarPatch, {
    title: '评审',
    day: '2026-12-20',
    start: '14:00',
    end: '15:00',
    remindBeforeMinutes: null,
    tags: ['工作'],
  });
  assert.equal(
    agentActions.assistantActionPatch({ type: 'copy_text', payload: {}, draft: {} }),
    undefined
  );
  assert.equal(agentActions.assistantActionPatch({ type: 'create_workbench_task' }), undefined);
});
