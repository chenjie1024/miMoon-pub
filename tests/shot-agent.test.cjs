// 截图 Agent 测试：标注优先级、马赛克省略全屏、动作校验与模型消息结构。
const test = require('node:test');
const assert = require('node:assert/strict');

const agent = require('../electron/main/services/shot-agent.cjs');

test('用户标注与马赛克分离，非法标注被丢弃', () => {
  const prepared = agent.prepareUserAnnotations([
    { type: 'rect', rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, color: '#f2483a' },
    { type: 'text', rect: { x: 0.2, y: 0.3, width: 0.2, height: 0.1 }, text: '明天跟进' },
    { type: 'mosaic', rect: { x: 0.5, y: 0.5, width: 0.2, height: 0.2 } },
    { type: 'unknown', rect: { x: 0, y: 0, width: 1, height: 1 } },
  ]);
  assert.equal(prepared.hasMosaic, true);
  assert.equal(prepared.annotations.length, 2);
  assert.equal(prepared.masks.length, 1);
  assert.equal(prepared.annotations[1].text, '明天跟进');
});

test('红框内的 OCR 行优先于选区其他文字', () => {
  const result = agent.classifyRegionOcr(
    {
      lineBoxes: [
        { text: '接口审核中', x: 20, y: 20, width: 100, height: 20 },
        { text: '其他说明', x: 450, y: 300, width: 100, height: 20 },
      ],
    },
    500,
    400,
    [{ type: 'rect', rect: { x: 0, y: 0, width: 0.5, height: 0.4 } }]
  );
  assert.deepEqual(result.focused.map((item) => item.text), ['接口审核中']);
  assert.deepEqual(result.region.map((item) => item.text), ['其他说明']);
  assert.equal(result.focused[0].annotationType, 'rect');
});

test('正常情况附带全屏 OCR，存在马赛克时自动省略全屏上下文', () => {
  const normal = agent.buildEvidence({
    now: new Date(2026, 11, 15, 9, 30).getTime(),
    annotations: [{ type: 'text', rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, text: '跟进' }],
    regionOcr: { text: '接口审核中' },
    fullscreenOcr: { text: '文档标题' },
    hasFullscreen: true,
    includeFullscreen: true,
  });
  assert.equal(normal.includeFullscreen, true);
  assert.equal(normal.fullscreenOcr, '文档标题');
  assert.equal(normal.tomorrow, '2026-12-16');

  const masked = agent.buildEvidence({
    annotations: [{ type: 'mosaic', rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } }],
    regionOcr: { text: '接口审核中' },
    fullscreenOcr: { text: '不应发送的全屏文字' },
    hasFullscreen: true,
    includeFullscreen: true,
  });
  assert.equal(masked.hasMosaic, true);
  assert.equal(masked.includeFullscreen, false);
  assert.equal(masked.fullscreenOcr, '');
});

test('视觉模式把选区与全屏图片作为独立辅助输入，文本模式不发送图片', () => {
  const evidence = agent.buildEvidence({
    annotations: [{ type: 'rect', rect: { x: 0.1, y: 0.1, width: 0.4, height: 0.2 } }],
    regionOcr: { text: '接口审核中' },
    fullscreenOcr: { text: '全屏背景' },
    hasFullscreen: true,
    includeFullscreen: true,
  });
  const textMessages = agent.buildMessages(evidence, { hasVision: false });
  assert.equal(typeof textMessages[1].content, 'string');
  assert.match(textMessages[1].content, /<evidence>/);
  const visionMessages = agent.buildMessages(evidence, {
    hasVision: true,
    regionImage: 'data:image/png;base64,region',
    fullscreenImage: 'data:image/png;base64,full',
  });
  assert.equal(Array.isArray(visionMessages[1].content), true);
  assert.equal(visionMessages[1].content.length, 3);
});

test('模型动作只接受白名单类型，并校验日期、时间和提醒范围', () => {
  const result = agent.sanitizeAgentResult({
    summary: '接口正在审核',
    confidence: 0.88,
    conflicts: ['标注已完成，但截图显示审核中'],
    evidence: [{ source: 'annotation', text: '明天跟进审核' }],
    actions: [
      {
        type: 'create_calendar_event',
        label: '加入日历',
        payload: {
          day: '2026-12-16',
          start: '10:00',
          end: '10:30',
          title: '跟进接口审核',
          body: '查看审核进度',
          tags: ['工作'],
          remindBeforeMinutes: 30,
        },
      },
      {
        type: 'create_workbench_task',
        payload: { title: '确认接口审核', due: '2026-12-16', priority: 'high', tags: ['工作'] },
      },
      { type: 'delete_database', payload: {} },
      { type: 'create_calendar_event', payload: { day: '2026-02-31', start: '10:00', title: '坏日期' } },
    ],
  });
  assert.equal(result.actions.length, 2);
  assert.equal(result.actions[0].id, 'act-1');
  assert.equal(result.actions[0].payload.remindBeforeMinutes, 30);
  assert.equal(result.actions[1].payload.priority, 'high');
  assert.deepEqual(result.conflicts, ['标注已完成，但截图显示审核中']);
});

test('日程提醒缺省 15 分钟，null 表示关闭提醒，空标题与越界时间被拒绝', () => {
  const reminderDefault = agent.sanitizeAction(
    {
      type: 'create_calendar_event',
      payload: { day: '2026-12-16', start: '10:00', title: '跟进' },
    },
    0
  );
  assert.equal(reminderDefault.payload.remindBeforeMinutes, 15);
  const reminderOff = agent.sanitizeAction(
    {
      type: 'create_calendar_event',
      payload: {
        day: '2026-12-16',
        start: '10:00',
        title: '跟进',
        remindBeforeMinutes: null,
      },
    },
    0
  );
  assert.equal(reminderOff.payload.remindBeforeMinutes, null);
  assert.equal(
    agent.sanitizeAction(
      { type: 'create_calendar_event', payload: { day: '2026-12-16', start: '10:00', title: '' } },
      0
    ),
    null
  );
  assert.equal(
    agent.sanitizeAction(
      {
        type: 'create_calendar_event',
        payload: { day: '2026-12-16', start: '10:00', end: '09:00', title: '倒序' },
      },
      0
    ),
    null
  );
});

test('任务上下文带 ID、状态名称与内容摘要，供 Agent 判断是否更新已有任务', () => {
  const evidence = agent.buildEvidence({
    columns: [
      { id: 'todo', title: '待办', enabled: true },
      { id: 'doing', title: '进行中', enabled: true },
    ],
    tasks: [
      {
        id: 'task-api-review',
        title: '跟进支付接口',
        columnId: 'todo',
        priority: 'high',
        note: '<p>等待对方提供沙箱环境</p>',
        remarks: '<p>接口当前处于审核中</p>',
      },
    ],
  });
  assert.deepEqual(evidence.workbenchColumns.map((item) => item.id), ['todo', 'doing']);
  assert.equal(evidence.tasks[0].id, 'task-api-review');
  assert.equal(evidence.tasks[0].statusTitle, '待办');
  assert.equal(evidence.tasks[0].notePreview, '等待对方提供沙箱环境');
  assert.equal(evidence.tasks[0].remarksPreview, '接口当前处于审核中');
});

test('已有任务更新动作只接受真实任务与启用状态，并补充真实标题供确认', () => {
  const result = agent.sanitizeAgentResult({
    summary: '接口审核中，已有相关任务',
    actions: [
      {
        type: 'update_workbench_task',
        reason: '任务与截图中的支付接口一致',
        payload: {
          taskId: 'task-api-review',
          taskTitle: '模型写错的标题',
          status: 'doing',
          appendRemark: '接口状态：审核中',
          priority: 'high',
        },
      },
      {
        type: 'update_workbench_task',
        payload: { taskId: 'task-not-exist', status: 'doing' },
      },
      {
        type: 'update_workbench_task',
        payload: { taskId: 'task-api-review', status: 'disabled-column' },
      },
      {
        type: 'update_workbench_task',
        payload: { taskId: 'task-api-review', priority: 'normal' },
      },
    ],
  });
  assert.equal(result.actions[0].label, '更新任务');
  const validated = agent.validateActionsForContext(result, {
    columns: [
      { id: 'todo', title: '待办', enabled: true },
      { id: 'doing', title: '进行中', enabled: true },
      { id: 'review', title: '待审核', enabled: false },
    ],
    tasks: [
      {
        id: 'task-api-review',
        title: '跟进支付接口',
        columnId: 'todo',
      },
    ],
  });
  assert.equal(validated.actions.length, 1);
  assert.equal(validated.actions[0].payload.taskTitle, '跟进支付接口');
  assert.equal(validated.actions[0].payload.statusTitle, '进行中');
});

test('系统内置提示词覆盖审核时间、任务更新、新建任务、翻译与复制判断', () => {
  const messages = agent.buildMessages(
    agent.buildEvidence({ annotations: [], regionOcr: { text: '' } }),
    { hasVision: false }
  );
  const prompt = messages[0].content;
  assert.match(prompt, /审核中/);
  assert.match(prompt, /下一次检查点/);
  assert.match(prompt, /workday\.defaultFollowup/);
  assert.match(prompt, /update_workbench_task/);
  assert.match(prompt, /没有相关任务/);
  assert.match(prompt, /translate_text/);
  assert.match(prompt, /copy_text/);
  assert.match(prompt, /不要输出隐藏的逐步推理/);
});

test('本地任务召回从大量近期任务中找出较早但语义相关的任务', () => {
  const tasks = [];
  for (let index = 0; index < 45; index += 1) {
    tasks.push({
      id: `task-recent-${index}`,
      title: `普通日常任务 ${index}`,
      columnId: 'todo',
      updatedAt: 2000 + index,
      note: '',
      remarks: '',
    });
  }
  tasks.push({
    id: 'task-payment-review',
    title: '支付接口审核跟进',
    columnId: 'doing',
    updatedAt: 1000,
    note: '等待支付平台返回审核结果',
    remarks: '接口当前处于审核中',
  });
  const evidence = agent.buildEvidence({
    columns: [{ id: 'todo', title: '待办', enabled: true }],
    taskContextIncluded: true,
    tasks,
    regionOcr: { text: '支付接口审核中，需要明天查看进度' },
  });
  assert.equal(evidence.tasks[0].id, 'task-payment-review');
  assert.ok(evidence.tasks.length <= 12);
});

test('关闭任务或日历授权时不向 Agent 提供对应上下文', () => {
  const evidence = agent.buildEvidence({
    taskContextIncluded: false,
    tasks: [{ id: 'task-1', title: '不应发送', columnId: 'todo' }],
    columns: [{ id: 'todo', title: '待办', enabled: true }],
    calendar: {
      included: false,
      events: [{ day: '2026-12-16', start: '10:00', title: '不应发送', kind: 'event' }],
      tags: [{ id: 'tag-1', name: '工作' }],
    },
    includeFullscreen: false,
    fullscreenOcr: { text: '不应发送的全屏文字' },
    hasFullscreen: true,
  });
  assert.equal(evidence.taskContextIncluded, false);
  assert.deepEqual(evidence.tasks, []);
  assert.deepEqual(evidence.workbenchColumns, []);
  assert.equal(evidence.calendar.included, false);
  assert.deepEqual(evidence.calendar.events, []);
  assert.equal(evidence.includeFullscreen, false);
  assert.equal(evidence.fullscreenOcr, '');
});

test('确认前修改只允许关键参数，并保留不可编辑的任务目标', () => {
  const original = agent.sanitizeAgentResult({
    actions: [
      {
        type: 'create_calendar_event',
        payload: {
          day: '2026-12-16',
          start: '10:00',
          end: '10:30',
          title: '跟进审核',
          remindBeforeMinutes: 15,
        },
      },
      {
        type: 'update_workbench_task',
        payload: {
          taskId: 'task-1',
          taskTitle: '跟进支付接口',
          status: 'doing',
          appendRemark: '审核中',
        },
      },
    ],
  });
  const calendar = agent.applyActionPatch(original.actions[0], {
    day: '2026-12-17',
    start: '14:00',
    end: '14:30',
    remindBeforeMinutes: 30,
  });
  assert.equal(calendar.payload.day, '2026-12-17');
  assert.equal(calendar.payload.start, '14:00');
  assert.equal(calendar.payload.remindBeforeMinutes, 30);

  const updated = agent.applyActionPatch(original.actions[1], {
    taskId: 'task-hacked',
    status: 'testing',
    appendRemark: '用户修改后的备注',
    priority: '',
  });
  assert.equal(updated.payload.taskId, 'task-1');
  assert.equal(updated.payload.taskTitle, '跟进支付接口');
  assert.equal(updated.payload.status, 'testing');
  assert.equal(updated.payload.appendRemark, '用户修改后的备注');
  assert.equal(updated.payload.priority, undefined);
  assert.equal(
    agent.applyActionPatch(original.actions[0], { day: '2026-02-31' }),
    null
  );
});

test('日程冲突与可选状态列表由主进程根据真实上下文补充', () => {
  const result = agent.sanitizeAgentResult({
    actions: [
      {
        type: 'create_calendar_event',
        payload: {
          day: '2026-12-16',
          start: '10:00',
          end: '10:30',
          title: '跟进审核',
        },
      },
      {
        type: 'update_workbench_task',
        payload: { taskId: 'task-1', status: 'doing', appendRemark: '审核中' },
      },
    ],
  });
  const validated = agent.validateActionsForContext(result, {
    columns: [
      { id: 'todo', title: '待办', enabled: true },
      { id: 'doing', title: '进行中', enabled: true },
    ],
    tasks: [{ id: 'task-1', title: '跟进支付接口', columnId: 'todo' }],
    calendarIncluded: true,
    calendarEvents: [
      { day: '2026-12-16', start: '10:15', end: '10:45', title: '晨会' },
    ],
  });
  assert.equal(validated.actions[0].payload.calendarChecked, true);
  assert.equal(validated.actions[0].payload.conflicts[0].title, '晨会');
  assert.deepEqual(
    validated.actions[1].payload.statusOptions.map((item) => item.id),
    ['todo', 'doing']
  );
});

test('打卡成功动作支持秒级时间、确认前修改和非今天/未来时间过滤', () => {
  const parsed = agent.sanitizeAgentResult({
    actions: [
      {
        type: 'set_work_clock',
        payload: { day: '2026-12-15', time: '09:23' },
      },
    ],
  });
  assert.equal(parsed.actions[0].label, '更新到岗时间');
  assert.equal(parsed.actions[0].payload.time, '09:23:00');
  const patched = agent.applyActionPatch(parsed.actions[0], {
    day: '2026-12-15',
    time: '09:23:22',
  });
  assert.equal(patched.payload.time, '09:23:22');

  const now = new Date(2026, 11, 15, 10, 0, 0).getTime();
  const targets = [
    { id: 'salary-1', type: 'salary-timer', name: '口粮计时器' },
    { id: 'countdown-1', type: 'overtime-countdown', name: '牛马倒计时' },
  ];
  const valid = agent.validateWorkClockActions(
    {
      actions: [
        {
          ...patched,
          payload: { ...patched.payload, day: '2026-12-15', time: '09:23:22' },
        },
        {
          ...patched,
          id: 'act-2',
          payload: { ...patched.payload, day: '2026-12-14', time: '09:23:22' },
        },
        {
          ...patched,
          id: 'act-3',
          payload: { ...patched.payload, day: '2026-12-15', time: '10:30:00' },
        },
      ],
    },
    { now, targets }
  );
  assert.equal(valid.actions.length, 1);
  assert.deepEqual(valid.actions[0].payload.targetNames, ['口粮计时器', '牛马倒计时']);
  assert.equal(agent.validateWorkClockActions(valid, { now, targets: [] }).actions.length, 0);
});

test('提示词只在明确打卡成功且存在可微调组件时联动工作时钟', () => {
  const messages = agent.buildMessages(
    agent.buildEvidence({
      workClock: { available: true, targets: [{ type: 'salary-timer', name: '口粮计时器' }] },
    }),
    { hasVision: false }
  );
  assert.match(messages[0].content, /打卡成功/);
  assert.match(messages[0].content, /set_work_clock/);
  assert.match(messages[1].content, /口粮计时器/);
});
