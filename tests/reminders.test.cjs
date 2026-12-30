// 提醒调度的纯函数与时序测试。

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseClock,
  reminderWindow,
  targetCups,
  goalInterval,
  nextWaterDue,
  nextSedentaryDue,
  createReminderService,
  isSameLocalDay,
} = require('../electron/main/services/reminders.cjs');

// 以本地时间构造周一 10:00。
function mondayAt(hour, minute = 0) {
  return new Date(2026, 10, 23, hour, minute, 0, 0).getTime();
}

function baseSettings(extra = {}) {
  return {
    noticeSedentaryEnabled: true,
    noticeSedentaryInterval: 45,
    noticeWaterEnabled: true,
    noticeWaterMode: 'interval',
    noticeWaterInterval: 60,
    noticeWaterGoalMl: 2000,
    noticeWaterCupMl: 250,
    noticeWorkEnabled: true,
    noticeWorkStart: '09:00',
    noticeWorkEnd: '18:00',
    noticeWeekdaysOnly: true,
    noticeAutoDismiss: 8,
    noticeWaterText: '该喝水啦~',
    noticeSedentaryText: '该起身活动啦~',
    ...extra,
  };
}

test('parseClock 接受 HH:MM 并拒绝非法值', () => {
  assert.equal(parseClock('09:30'), 570);
  assert.equal(parseClock('23:59'), 1439);
  assert.equal(parseClock('24:00', 60), 60);
  assert.equal(parseClock('9:30', 75), 75);
  assert.equal(parseClock('', 80), 80);
});

test('工作时段与工作日判断', () => {
  const settings = baseSettings();
  const inside = reminderWindow(mondayAt(10), settings);
  assert.equal(inside.inside, true);
  assert.equal(inside.allowed, true);

  const before = reminderWindow(mondayAt(8, 30), settings);
  assert.equal(before.inside, false);

  const weekend = new Date(2026, 10, 22, 10, 0, 0, 0).getTime();
  assert.equal(reminderWindow(weekend, settings).inside, false);
  assert.equal(reminderWindow(weekend, baseSettings({ noticeWeekdaysOnly: false })).inside, true);

  const disabled = reminderWindow(mondayAt(2), baseSettings({ noticeWorkEnabled: false }));
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.inside, true);
});

test('每日目标杯数向上取整', () => {
  assert.equal(targetCups({ noticeWaterGoalMl: 2000, noticeWaterCupMl: 250 }), 8);
  assert.equal(targetCups({ noticeWaterGoalMl: 2000, noticeWaterCupMl: 300 }), 7);
  assert.equal(targetCups({ noticeWaterGoalMl: 500, noticeWaterCupMl: 500 }), 1);
});

test('目标模式在工作时段内按剩余时间分配间隔', () => {
  const settings = baseSettings({ noticeWaterMode: 'goal' });
  const now = mondayAt(9);
  const interval = goalInterval(now, settings, 0);
  assert.equal(interval, 68);
  assert.equal(nextWaterDue(now, settings, 0), now + interval * 60000);
  assert.equal(nextWaterDue(now, settings, 8), 0);
  assert.equal(nextWaterDue(mondayAt(8), settings, 0), 0);
});

test('固定间隔模式与久坐提醒排期', () => {
  const settings = baseSettings();
  const now = mondayAt(10);
  assert.equal(nextWaterDue(now, settings, 0), now + 60 * 60000);
  assert.equal(nextSedentaryDue(now, settings), now + 45 * 60000);
  assert.equal(
    nextWaterDue(mondayAt(8), settings, 0),
    0,
    '工作时段之外不排期'
  );
});

test('今天已有上次提示时间时从该时间起算，昨天的不参与', () => {
  const settings = baseSettings();
  const now = mondayAt(15, 30);
  const lastToday = new Date(2026, 10, 23, 15, 21, 22, 0).getTime();
  assert.equal(isSameLocalDay(lastToday, now), true);
  assert.equal(nextWaterDue(now, settings, 0, lastToday), lastToday + 60 * 60000);
  assert.equal(nextSedentaryDue(now, settings, lastToday), lastToday + 45 * 60000);

  const lastYesterday = new Date(2026, 10, 22, 15, 21, 22, 0).getTime();
  assert.equal(isSameLocalDay(lastYesterday, now), false);
  assert.equal(nextWaterDue(now, settings, 0, lastYesterday), now + 60 * 60000);
  assert.equal(nextSedentaryDue(now, settings, lastYesterday), now + 45 * 60000);
});

test('启动时读取今天的上次提示记录并沿用间隔', (t) => {
  const realNow = Date.now;
  const now = mondayAt(15, 30);
  Date.now = () => now;
  let service = null;
  t.after(() => {
    if (service) service.stop();
    Date.now = realNow;
  });
  const last = new Date(2026, 10, 23, 15, 21, 22, 0).getTime();
  const marks = {
    water: { kind: 'water', at: last, day: '2026-11-23' },
    sedentary: { kind: 'sedentary', at: last, day: '2026-11-23' },
  };
  service = createReminderService({
    getSettings: () => baseSettings(),
    waterStore: {
      get: () => ({ day: '2026-11-23', cups: 0, ml: 0 }),
      add: () => ({ day: '2026-11-23', cups: 1, ml: 250 }),
      getMark: (type) => marks[type] || null,
      setMark: (type, at, day) => {
        marks[type] = { kind: type, at, day };
      },
    },
    onNotice: () => true,
    getIdleSeconds: () => 0,
  });
  service.start();
  const state = service.snapshot();
  assert.equal(state.lastWaterAt, last);
  assert.equal(state.lastSedentaryAt, last);
  assert.equal(state.nextWaterAt, last + 60 * 60000);
  assert.equal(state.nextSedentaryAt, last + 45 * 60000);
});

test('不是今天的记录不会沿用到今天', (t) => {
  const realNow = Date.now;
  const now = mondayAt(15, 30);
  Date.now = () => now;
  let service = null;
  t.after(() => {
    if (service) service.stop();
    Date.now = realNow;
  });
  const last = new Date(2026, 10, 22, 15, 21, 22, 0).getTime();
  const marks = {
    water: { kind: 'water', at: last, day: '2026-11-22' },
    sedentary: { kind: 'sedentary', at: last, day: '2026-11-22' },
  };
  service = createReminderService({
    getSettings: () => baseSettings(),
    waterStore: {
      get: () => ({ day: '2026-11-23', cups: 0, ml: 0 }),
      add: () => ({ day: '2026-11-23', cups: 1, ml: 250 }),
      getMark: (type) => marks[type] || null,
      setMark: (type, at, day) => {
        marks[type] = { kind: type, at, day };
      },
    },
    onNotice: () => true,
    getIdleSeconds: () => 0,
  });
  service.start();
  const state = service.snapshot();
  assert.equal(state.lastWaterAt, 0);
  assert.equal(state.lastSedentaryAt, 0);
  assert.equal(state.nextWaterAt, now + 60 * 60000);
  assert.equal(state.nextSedentaryAt, now + 45 * 60000);
});

test('提醒真正显示时写入今天的上次提示时间', (t) => {
  const realNow = Date.now;
  let now = mondayAt(10);
  Date.now = () => now;
  let service = null;
  t.after(() => {
    if (service) service.stop();
    Date.now = realNow;
  });
  let received = null;
  const marks = {};
  service = createReminderService({
    getSettings: () => baseSettings({ noticeSedentaryEnabled: false }),
    waterStore: {
      get: () => ({ day: '2026-11-23', cups: 0, ml: 0 }),
      add: () => ({ day: '2026-11-23', cups: 1, ml: 250 }),
      getMark: (type) => marks[type] || null,
      setMark: (type, at, day) => {
        marks[type] = { kind: type, at, day };
      },
    },
    onNotice: (payload) => {
      received = payload;
      return true;
    },
    getIdleSeconds: () => 0,
  });
  service.start();
  now += 60 * 60000 + 1;
  service.tick();
  assert.ok(received);
  assert.equal(marks.water.at, now);
  assert.equal(marks.water.day, '2026-11-23');
  assert.equal(service.snapshot().lastWaterAt, now);
});

test('久坐和喝水同时到点时同时保持两条通知', (t) => {
  const realNow = Date.now;
  let now = mondayAt(10);
  Date.now = () => now;
  let service = null;
  t.after(() => {
    if (service) service.stop();
    Date.now = realNow;
  });
  const shown = [];
  service = createReminderService({
    getSettings: () =>
      baseSettings({
        noticeWaterInterval: 20,
        noticeSedentaryInterval: 20,
      }),
    waterStore: {
      get: () => ({ day: '2026-11-23', cups: 0, ml: 0 }),
      add: () => ({ day: '2026-11-23', cups: 1, ml: 250 }),
      getMark: () => null,
      setMark: () => {},
    },
    onNotice: (payload) => {
      shown.push(payload);
      return true;
    },
    getIdleSeconds: () => 0,
  });
  service.start();
  now += 20 * 60000 + 1;
  service.tick();
  assert.deepEqual(
    shown.slice(0, 2).map((item) => item.type),
    ['water', 'sedentary']
  );
  const state = service.snapshot();
  assert.equal(state.active && state.active.type, 'water');
  assert.equal(state.activeSecondary && state.activeSecondary.type, 'sedentary');

  service.resolveNotice(shown[0].id, 'done');
  const afterFirst = service.snapshot();
  assert.equal(afterFirst.active, null);
  assert.equal(afterFirst.activeSecondary && afterFirst.activeSecondary.type, 'sedentary');

  service.resolveNotice(shown[1].id, 'done');
  const afterSecond = service.snapshot();
  assert.equal(afterSecond.active, null);
  assert.equal(afterSecond.activeSecondary, null);
});

test('到点触发、点击完成并累计饮水', (t) => {
  const realNow = Date.now;
  let now = mondayAt(10);
  Date.now = () => now;
  let service = null;
  t.after(() => {
    if (service) service.stop();
    Date.now = realNow;
  });
  let received = null;
  let today = { day: '2026-11-23', cups: 0, ml: 0 };
  const store = {
    get: () => ({ ...today }),
    add: (_day, amount) => {
      today = { ...today, cups: today.cups + 1, ml: today.ml + amount };
      return { ...today };
    },
  };
  service = createReminderService({
    // 这个用例只验证喝水；关掉久坐，避免先触发久坐。
    getSettings: () => baseSettings({ noticeSedentaryEnabled: false }),
    waterStore: store,
    onNotice: (payload) => {
      received = payload;
      return true;
    },
    getIdleSeconds: () => 0,
  });
  service.start();
  assert.equal(received, null);

  now += 60 * 60000 + 1;
  service.tick();
  assert.ok(received);
  assert.equal(received.type, 'water');
  assert.equal(received.message, '该喝水啦~');

  const state = service.resolveNotice(received.id, 'done');
  assert.equal(today.cups, 1);
  assert.equal(today.ml, 250);
  assert.equal(state.nextWaterAt, now + 60 * 60000);
});

test('未确认时 5 分钟后重提，最多两次', (t) => {
  const realNow = Date.now;
  let now = mondayAt(10);
  Date.now = () => now;
  let service = null;
  t.after(() => {
    if (service) service.stop();
    Date.now = realNow;
  });
  let received = null;
  service = createReminderService({
    getSettings: () => baseSettings({ noticeSedentaryEnabled: false }),
    waterStore: { get: () => ({ cups: 0, ml: 0 }), add: () => ({ cups: 0, ml: 0 }) },
    onNotice: (payload) => {
      received = payload;
      return true;
    },
    getIdleSeconds: () => 0,
  });
  service.start();
  now += 60 * 60000 + 1;
  service.tick();
  assert.ok(received);

  let state = service.resolveNotice(received.id, 'timeout');
  assert.equal(state.nextWaterAt, now + 5 * 60000);

  received = null;
  now += 5 * 60000 + 1;
  service.tick();
  assert.ok(received);
  state = service.resolveNotice(received.id, 'timeout');
  assert.equal(state.nextWaterAt, now + 5 * 60000);

  received = null;
  now += 5 * 60000 + 1;
  service.tick();
  assert.ok(received);
  state = service.resolveNotice(received.id, 'timeout');
  assert.equal(state.nextWaterAt, now + 60 * 60000);
});
