// 弹性到岗时钟：从系统空闲时间推断当天首次活动并写库。
const test = require('node:test');
const assert = require('node:assert/strict');

const { createWorkClock } = require('../electron/main/services/work-clock.cjs');
const salary = require('../src/shared/salary-timer.js');

function salaryWidget(extra = {}) {
  return {
    id: 'salary-1',
    type: 'salary-timer',
    config: {
      workStart: '09:00',
      workEnd: '18:00',
      flexMinutes: 30,
      salary: 21000,
      restMode: 'double',
      ...extra,
    },
  };
}

function countdownWidget(extra = {}) {
  return {
    id: 'countdown-1',
    type: 'overtime-countdown',
    config: {
      workStart: '09:00',
      workEnd: '18:00',
      flexMinutes: 30,
      islandLeadMinutes: 5,
      careText: '辛苦啦',
      ...extra,
    },
  };
}

function makeClock(widgets, overrides = {}) {
  let now = new Date(2026, 10, 23, 9, 5, 0).getTime();
  let idle = 20;
  const records = new Map();
  const calls = [];
  const clock = createWorkClock({
    getWidgets: () => widgets,
    getFlexClock: (id, day) => records.get(`${id}:${day}`) ?? null,
    setFlexClock: (id, day, at) => {
      records.set(`${id}:${day}`, at);
      return { ok: true };
    },
    getIdleSeconds: () => idle,
    now: () => now,
    intervalMs: 60000,
    onRecorded: (widget, at) => calls.push({ id: widget.id, at }),
    logger: { error() {} },
    ...overrides,
  });
  return {
    clock,
    records,
    calls,
    setNow(value) {
      now = value instanceof Date ? value.getTime() : Number(value);
    },
    setIdle(value) {
      idle = value;
    },
  };
}

test('窗口内首次活动后口粮与倒计时各记一条', () => {
  const widgets = [salaryWidget(), countdownWidget()];
  const { clock, records, calls } = makeClock(widgets);
  clock.checkNow();

  const expected = new Date(2026, 10, 23, 9, 4, 40).getTime();
  assert.equal(records.get(`salary-1:2026-11-23`), expected);
  assert.equal(records.get(`countdown-1:2026-11-23`), expected);
  assert.equal(calls.length, 2);
  assert.equal(clock.clockAtFor(widgets[0]), expected);
});

test('一天只记录一次，后续巡检不覆盖', () => {
  const { clock, records, calls, setNow, setIdle } = makeClock([salaryWidget()]);
  clock.checkNow();
  const first = records.get(`salary-1:2026-11-23`);

  setNow(new Date(2026, 10, 23, 9, 6, 0));
  setIdle(0);
  clock.checkNow();
  assert.equal(records.get(`salary-1:2026-11-23`), first);
  assert.equal(calls.length, 1);
});

test('超过弹性窗口也记录，交给共享规则封顶到窗口末端', () => {
  const widget = salaryWidget();
  const { clock, records, setNow, setIdle } = makeClock([widget]);
  setNow(new Date(2026, 10, 23, 9, 45, 0));
  setIdle(0);
  clock.checkNow();
  const at = records.get(`salary-1:2026-11-23`);
  assert.equal(at, new Date(2026, 10, 23, 9, 45, 0).getTime());

  const metrics = salary.computeMetrics(
    widget.config,
    new Date(2026, 10, 23, 9, 50, 0),
    at
  );
  assert.equal(metrics.startText, '09:30');
  assert.equal(metrics.endText, '18:30');
  assert.equal(metrics.flex.capped, true);
});

test('未到上班时间或空闲过久时保持标准时间', () => {
  const morning = makeClock([salaryWidget()]);
  morning.setNow(new Date(2026, 10, 23, 8, 50, 0));
  morning.clock.checkNow();
  assert.equal(morning.records.size, 0);

  const idle = makeClock([salaryWidget()]);
  idle.setIdle(61);
  idle.clock.checkNow();
  assert.equal(idle.records.size, 0);
});

test('应用启动本身算一次活动，不受启动时空闲时间偏大影响', () => {
  const started = makeClock([salaryWidget()]);
  started.setIdle(300);
  started.clock.start();
  started.clock.stop();
  assert.equal(
    started.records.get(`salary-1:2026-11-23`),
    new Date(2026, 10, 23, 9, 0, 0).getTime()
  );
});

test('下班后才第一次活动不补记到岗，避免算出已过期的下班时间', () => {
  const late = makeClock([salaryWidget()]);
  late.setNow(new Date(2026, 10, 23, 18, 20, 0));
  late.setIdle(0);
  late.clock.checkNow();
  assert.equal(late.records.size, 0);

  // 下班前 30 秒开始活动仍然记录；封顶逻辑由共享计算处理。
  const beforeEnd = makeClock([salaryWidget()]);
  beforeEnd.setNow(new Date(2026, 10, 23, 17, 59, 30));
  beforeEnd.setIdle(0);
  beforeEnd.clock.checkNow();
  assert.equal(
    beforeEnd.records.get(`salary-1:2026-11-23`),
    new Date(2026, 10, 23, 17, 59, 30).getTime()
  );
});

test('只处理开启弹性、且当天是工作日的组件', () => {
  const offSalary = salaryWidget({ offDates: ['2026-11-23'] });
  const noFlex = countdownWidget({ flexMinutes: 0 });
  const rest = makeClock([offSalary, noFlex]);
  rest.clock.checkNow();
  assert.equal(rest.records.size, 0);

  // 口粮休息日跳过，但牛马倒计时没有休息制度，仍会记录。
  const mixed = makeClock([offSalary, countdownWidget()]);
  mixed.clock.checkNow();
  assert.equal(mixed.records.get(`salary-1:2026-11-23`), undefined);
  assert.equal(
    mixed.records.get(`countdown-1:2026-11-23`),
    new Date(2026, 10, 23, 9, 4, 40).getTime()
  );
});

test('跨天读取不到昨天的记录', () => {
  const widget = salaryWidget();
  const { clock, setNow } = makeClock([widget]);
  clock.checkNow();
  const nextDay = new Date(2026, 10, 24, 9, 5, 0);
  assert.equal(clock.clockAtFor(widget, nextDay), null);
});

test('写库失败时不抛错，继续巡检其他组件', () => {
  const widgets = [salaryWidget(), countdownWidget()];
  const errorCalls = [];
  const { clock, calls } = makeClock(widgets, {
    setFlexClock: (id) => {
      if (id === 'salary-1') return { ok: false, error: 'store' };
      return { ok: true };
    },
    logger: { error: (...args) => errorCalls.push(args) },
  });
  assert.doesNotThrow(() => clock.checkNow());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'countdown-1');
  assert.ok(errorCalls.length >= 1);
});

test('手工微调同时写入口粮计时器与牛马倒计时', () => {
  const widgets = [salaryWidget(), countdownWidget()];
  const { clock, records, calls } = makeClock(widgets);
  const at = new Date(2026, 10, 23, 9, 12, 0).getTime();
  const result = clock.setManualClock(at);
  assert.equal(result.ok, true);
  assert.equal(result.day, '2026-11-23');
  assert.equal(result.written, 2);
  assert.equal(records.get('salary-1:2026-11-23'), at);
  assert.equal(records.get('countdown-1:2026-11-23'), at);
  assert.deepEqual(calls, [{ id: 'countdown-1', at }]);
});

test('手工微调跳过未开弹性与今天休息的组件', () => {
  const off = salaryWidget({ offDates: ['2026-11-23'] });
  const noFlex = countdownWidget({ flexMinutes: 0 });
  const none = makeClock([off, noFlex]);
  assert.equal(none.clock.setManualClock(new Date(2026, 10, 23, 9, 12, 0).getTime()).error, 'flex');
  assert.equal(none.records.size, 0);

  const mixed = makeClock([off, countdownWidget()]);
  const result = mixed.clock.setManualClock(new Date(2026, 10, 23, 9, 12, 0).getTime());
  assert.equal(result.ok, true);
  assert.equal(result.written, 1);
  assert.equal(mixed.records.get('salary-1:2026-11-23'), undefined);
  assert.equal(
    mixed.records.get('countdown-1:2026-11-23'),
    new Date(2026, 10, 23, 9, 12, 0).getTime()
  );
});

test('手工微调只接受今天的时刻', () => {
  const { clock, records } = makeClock([salaryWidget()]);
  const yesterday = clock.setManualClock(new Date(2026, 10, 22, 9, 0, 0).getTime());
  assert.equal(yesterday.ok, false);
  assert.equal(yesterday.error, 'day');
  const invalid = clock.setManualClock('nope');
  assert.equal(invalid.error, 'at');
  assert.equal(records.size, 0);
});

test('手工微调后的当天记录不会被自动巡检覆盖', () => {
  const { clock, records, setNow, setIdle } = makeClock([salaryWidget()]);
  const at = new Date(2026, 10, 23, 9, 12, 0).getTime();
  clock.setManualClock(at);
  setNow(new Date(2026, 10, 23, 9, 30, 0));
  setIdle(0);
  clock.checkNow();
  assert.equal(records.get(`salary-1:2026-11-23`), at);
});

test('manualTargets 只返回今天可微调的组件，并保留秒级时间', () => {
  const widgets = [
    salaryWidget(),
    countdownWidget(),
    countdownWidget({ flexMinutes: 0 }),
    { id: 'other', type: 'weather', config: {} },
  ];
  const { clock, records } = makeClock(widgets);
  assert.deepEqual(
    clock.manualTargets().map((item) => ({ id: item.id, name: item.name })),
    [
      { id: 'salary-1', name: '口粮计时器' },
      { id: 'countdown-1', name: '牛马倒计时' },
    ]
  );
  const at = new Date(2026, 10, 23, 9, 23, 22).getTime();
  assert.equal(clock.setManualClock(at).ok, true);
  assert.equal(records.get('salary-1:2026-11-23'), at);
  assert.equal(records.get('countdown-1:2026-11-23'), at);
});
