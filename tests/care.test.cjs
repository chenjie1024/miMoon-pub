// 关心预算：规则、每小时/每天限流、去重与日程提醒。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createCareService,
  CARE_MAX_PER_DAY,
} = require('../electron/main/services/care.cjs');

function dayKeyOf(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function harness(options = {}) {
  let now = new Date(2026, 10, 26, 10, 0, 0).getTime();
  const marks = new Map();
  const store = {
    getToday(day) {
      return [...marks.values()]
        .filter((row) => row.day === day)
        .map((row) => ({ ...row }));
    },
    mark(key, at, day, kind) {
      marks.set(key, { key, at, day, kind });
      return { ...marks.get(key) };
    },
  };
  const notices = [];
  const context = {
    board: options.board || { tasks: [] },
    calendar: options.calendar || { entries: [] },
    idle: options.idle == null ? 0 : options.idle,
    focus: Boolean(options.focus),
    fullscreen: Boolean(options.fullscreen),
    meeting: Boolean(options.meeting),
    locked: Boolean(options.locked),
    enabled: options.enabled !== false,
    showOk: options.showOk !== false,
    settings: options.settings || {},
  };
  const service = createCareService({
    store,
    getSettings: () => ({ careEnabled: context.enabled, ...context.settings }),
    getBoard: () => context.board,
    getCalendar: () => context.calendar,
    getIdleSeconds: () => context.idle,
    isFocus: () => context.focus,
    isFullscreen: () => context.fullscreen,
    isLocked: () => context.locked,
    isMeeting: () => context.meeting,
    showNotice: (payload) => {
      if (!context.showOk) return false;
      notices.push(payload);
      return true;
    },
    now: () => now,
  });
  return {
    service,
    notices,
    marks,
    context,
    advance(ms) {
      now += ms;
    },
    setNow(value) {
      now = value instanceof Date ? value.getTime() : value;
    },
    today() {
      return dayKeyOf(new Date(now));
    },
  };
}

function task(id, extra = {}) {
  return { id, title: id, status: 'todo', due: '', finalizedAt: null, ...extra };
}

test('逾期积压：两件以上才提醒，同一天只说一次', () => {
  const h = harness({
    board: {
      tasks: [
        task('a', { due: '2026-11-20' }),
        task('b', { due: '2026-11-24' }),
      ],
    },
  });
  const first = h.service.check();
  assert.equal(first.delivered, 'overdue');
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0].message, /2 件事过期/);
  assert.equal(h.notices[0].type, 'care');

  const second = h.service.check();
  assert.equal(second.delivered, '');
  assert.equal(h.notices.length, 1);
});

test('关心预算：每小时最多 1 条，每天最多 6 条', () => {
  const h = harness({
    board: { tasks: [task('a', { due: '2026-11-20' }), task('b', { due: '2026-11-24' })] },
  });
  assert.equal(h.service.check().delivered, 'overdue');
  // 半小时后换一个理由（今天到期）也会被每小时预算挡住。
  h.context.board = { tasks: [task('c', { due: '2026-11-26' })] };
  h.advance(30 * 60 * 1000);
  assert.equal(h.service.check().reason, 'budget-hour');
  assert.equal(h.notices.length, 1);

  // 直接塞满今天的 6 条关心记录，任何规则都不再弹。
  const day = h.today();
  for (let index = 0; index < CARE_MAX_PER_DAY; index += 1) {
    h.marks.set(`seed-${index}`, {
      key: `seed-${index}`,
      at: index + 1,
      day,
      kind: 'care',
    });
  }
  h.advance(2 * 60 * 60 * 1000);
  assert.equal(h.service.check().reason, 'budget-day');
});

test('专注、全屏、会议里不弹普通关心', () => {
  const h = harness({
    board: { tasks: [task('a', { due: '2026-11-20' }), task('b', { due: '2026-11-24' })] },
    meeting: true,
  });
  const result = h.service.check();
  assert.equal(result.reason, 'quiet');
  assert.equal(h.notices.length, 0);
});

test('连续活动两小时提醒起身；空闲会重新计时', () => {
  const h = harness({ settings: { noticeSedentaryEnabled: false } });
  assert.equal(h.service.check().delivered, '');
  h.advance(2 * 60 * 60 * 1000);
  const stretch = h.service.check();
  assert.equal(stretch.delivered, 'stretch');
  assert.match(h.notices.at(-1).message, /起来走两步/);

  // 休息 5 分钟后重新开始计时，不会立刻又提醒。
  h.context.idle = 400;
  h.service.check();
  h.context.idle = 0;
  h.advance(30 * 60 * 1000);
  assert.equal(h.service.check().delivered, '');
});

test('久坐提醒开着时不再重复“连续两小时”', () => {
  const h = harness({ settings: { noticeSedentaryEnabled: true } });
  h.service.check();
  h.advance(2 * 60 * 60 * 1000);
  assert.equal(h.service.check().delivered, '');
});

test('任务清零、周五傍晚、深夜各有一次', () => {
  const completedAt = new Date(2026, 10, 26, 9, 0, 0).getTime();
  const cleared = harness({
    board: { tasks: [task('a', { status: 'done', completedAt })] },
  });
  assert.equal(cleared.service.check().delivered, 'cleared');

  // 只有昨天完成的旧任务时，不把今天说成“清空了”。
  const stale = harness({
    board: {
      tasks: [task('a', { status: 'done', completedAt: new Date(2026, 10, 25, 9).getTime() })],
    },
  });
  assert.equal(stale.service.check().delivered, '');

  const friday = harness();
  friday.setNow(new Date(2026, 10, 27, 17, 40, 0));
  assert.equal(friday.service.check().delivered, 'friday');

  const late = harness();
  late.setNow(new Date(2026, 10, 26, 23, 30, 0));
  assert.equal(late.service.check().delivered, 'late');
});

test('日程提前 15 分钟提醒，不占关心预算、不受专注阻挡', () => {
  const h = harness({
    focus: true,
    calendar: {
      entries: [
        {
          id: 'event-1',
          day: '2026-11-26',
          kind: 'event',
          title: '评审',
          start: '10:10',
          end: '10:40',
          done: false,
        },
      ],
    },
  });
  const first = h.service.check();
  assert.equal(first.kind, 'event');
  assert.equal(h.notices.length, 1);
  assert.equal(h.notices[0].type, 'schedule');
  assert.equal(h.notices[0].urgent, true);
  assert.match(h.notices[0].message, /10 分钟后开始/);

  assert.equal(h.service.check().delivered, '');
  assert.equal(h.notices.length, 1);
});

test('关闭关心预算只停普通关心，日程提醒照常', () => {
  const off = harness({
    enabled: false,
    board: { tasks: [task('a', { due: '2026-11-20' }), task('b', { due: '2026-11-24' })] },
  });
  assert.equal(off.service.check().reason, 'disabled');
  assert.equal(off.notices.length, 0);

  const withEvent = harness({
    enabled: false,
    calendar: {
      entries: [
        {
          id: 'event-2',
          day: '2026-11-26',
          kind: 'event',
          title: '站会',
          start: '10:12',
          end: '10:30',
          done: false,
        },
      ],
    },
  });
  const result = withEvent.service.check();
  assert.equal(result.kind, 'event');
  assert.equal(withEvent.notices.length, 1);
});

test('通知窗口忙时不算说过，下一次还能再试', () => {
  const h = harness({
    board: { tasks: [task('a', { due: '2026-11-20' }), task('b', { due: '2026-11-24' })] },
    showOk: false,
  });
  assert.equal(h.service.check().reason, 'notice-busy');
  assert.equal(h.service.check().reason, 'notice-busy');
});

test('日程使用自定义提前量，null 关闭提醒', () => {
  const custom = harness({
    calendar: {
      entries: [
        {
          id: 'event-30',
          day: '2026-11-26',
          kind: 'event',
          title: '客户会议',
          start: '10:30',
          end: '11:00',
          done: false,
          remindBeforeMinutes: 30,
        },
      ],
    },
  });
  assert.equal(custom.service.check().kind, 'event');
  assert.match(custom.notices[0].message, /30 分钟后开始/);

  const off = harness({
    calendar: {
      entries: [
        {
          id: 'event-off',
          day: '2026-11-26',
          kind: 'event',
          title: '静默日程',
          start: '10:05',
          end: '10:30',
          done: false,
          remindBeforeMinutes: null,
        },
      ],
    },
  });
  assert.equal(off.service.check().delivered, '');
  assert.equal(off.notices.length, 0);
});
