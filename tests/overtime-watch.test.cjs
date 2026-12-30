// 牛马倒计时巡检：自动上岛与加班关心按天去重。
const test = require('node:test');
const assert = require('node:assert/strict');

const { createOvertimeWatch } = require('../electron/main/services/overtime-watch.cjs');

function makeWatch(overrides = {}) {
  let now = new Date(2026, 10, 23, 17, 54, 0);
  let online = true;
  const calls = { autoIsland: [], autoOff: [], care: [] };
  const watch = createOvertimeWatch({
    now: () => now.getTime(),
    getWidgets: () => [
      {
        id: 'widget-1',
        type: 'overtime-countdown',
        config: {
          workStart: '09:00',
          workEnd: '18:00',
          islandLeadMinutes: 5,
          careText: '辛苦啦',
        },
      },
    ],
    getOnlineState: () => online,
    onAutoIsland: (widget, config) => {
      calls.autoIsland.push({ id: widget.id, config });
      return true;
    },
    onAutoIslandOff: (widget, config) => {
      calls.autoOff.push({ id: widget.id, config });
      return true;
    },
    onCare: (widget, config) => {
      calls.care.push({ id: widget.id, config });
      return true;
    },
    ...overrides,
  });
  return {
    watch,
    calls,
    setNow(value) {
      now = value instanceof Date ? value : new Date(value);
    },
    setOnline(value) {
      online = value;
    },
  };
}

test('下班前进入自动上岛窗口，只执行一次', () => {
  const { watch, calls, setNow } = makeWatch();
  watch.checkNow();
  assert.equal(calls.autoIsland.length, 0);
  setNow(new Date(2026, 10, 23, 17, 55, 0));
  watch.checkNow();
  assert.equal(calls.autoIsland.length, 1);
  watch.checkNow();
  assert.equal(calls.autoIsland.length, 1);
});

test('下班 10 分钟后在线只关心一次，离线时不触发', () => {
  const { watch, calls, setNow, setOnline } = makeWatch();
  setNow(new Date(2026, 10, 23, 18, 10, 0));
  setOnline(false);
  watch.checkNow();
  assert.equal(calls.care.length, 0);
  setOnline(true);
  watch.checkNow();
  assert.equal(calls.care.length, 1);
  assert.equal(calls.care[0].config.careText, '辛苦啦');
  watch.checkNow();
  assert.equal(calls.care.length, 1);
});

test('跨天后重新判断自动上岛与关心', () => {
  const { watch, calls, setNow } = makeWatch();
  setNow(new Date(2026, 10, 23, 18, 10, 0));
  watch.checkNow();
  setNow(new Date(2026, 10, 24, 17, 55, 0));
  watch.checkNow();
  assert.equal(calls.autoIsland.length, 1);
  setNow(new Date(2026, 10, 24, 18, 10, 0));
  watch.checkNow();
  assert.equal(calls.care.length, 2);
});

test('自动上岛失败时下轮重试', () => {
  let attempts = 0;
  const { watch, setNow } = makeWatch({
    onAutoIsland: () => {
      attempts += 1;
      return attempts > 1;
    },
  });
  setNow(new Date(2026, 10, 23, 17, 56, 0));
  watch.checkNow();
  assert.equal(attempts, 1);
  watch.checkNow();
  assert.equal(attempts, 2);
  watch.checkNow();
  assert.equal(attempts, 2);
});

test('reset 清掉某组件当天的完成标记', () => {
  const { watch, calls, setNow } = makeWatch();
  setNow(new Date(2026, 10, 23, 18, 10, 0));
  watch.checkNow();
  assert.equal(calls.care.length, 1);
  watch.reset('widget-1');
  watch.checkNow();
  assert.equal(calls.care.length, 2);
});

test('自动上岛后倒计时归零自动下岛', () => {
  let onIsland = true;
  const offCalls = [];
  const { watch, setNow } = makeWatch({
    getWidgets: () => [
      {
        id: 'widget-1',
        type: 'overtime-countdown',
        onIsland,
        config: {
          workStart: '09:00',
          workEnd: '18:00',
          islandLeadMinutes: 5,
          careText: '辛苦啦',
        },
      },
    ],
    onAutoIslandOff: (widget) => {
      offCalls.push(widget.id);
      onIsland = false;
      return true;
    },
  });
  setNow(new Date(2026, 10, 23, 17, 59, 0));
  watch.checkNow();
  assert.equal(offCalls.length, 0);
  setNow(new Date(2026, 10, 23, 18, 0, 0));
  watch.checkNow();
  assert.equal(offCalls.length, 1);
  watch.checkNow();
  assert.equal(offCalls.length, 1);
});

test('关闭自动上岛时不会自动下岛', () => {
  let onIsland = true;
  const offCalls = [];
  const { watch, setNow } = makeWatch({
    getWidgets: () => [
      {
        id: 'widget-1',
        type: 'overtime-countdown',
        onIsland,
        config: {
          workStart: '09:00',
          workEnd: '18:00',
          islandLeadMinutes: 0,
          careText: '辛苦啦',
        },
      },
    ],
    onAutoIslandOff: (widget) => {
      offCalls.push(widget.id);
      onIsland = false;
      return true;
    },
  });
  setNow(new Date(2026, 10, 23, 18, 10, 0));
  watch.checkNow();
  assert.equal(offCalls.length, 0);
});

test('弹性到岗后自动上岛与加班关心按实际下班时间顺延', () => {
  const clockAt = new Date(2026, 10, 23, 9, 21, 0).getTime();
  const { watch, calls, setNow } = makeWatch({
    getWidgets: () => [
      {
        id: 'widget-1',
        type: 'overtime-countdown',
        config: {
          workStart: '09:00',
          workEnd: '18:00',
          flexMinutes: 30,
          islandLeadMinutes: 5,
          careText: '辛苦啦',
        },
      },
    ],
    getClock: () => clockAt,
  });

  setNow(new Date(2026, 10, 23, 18, 15, 59));
  watch.checkNow();
  assert.equal(calls.autoIsland.length, 0);
  setNow(new Date(2026, 10, 23, 18, 16, 0));
  watch.checkNow();
  assert.equal(calls.autoIsland.length, 1);

  setNow(new Date(2026, 10, 23, 18, 30, 59));
  watch.checkNow();
  assert.equal(calls.care.length, 0);
  setNow(new Date(2026, 10, 23, 18, 31, 0));
  watch.checkNow();
  assert.equal(calls.care.length, 1);
});

test('弹性到岗后自动下岛也顺延到实际下班时间', () => {
  let onIsland = true;
  const offCalls = [];
  const clockAt = new Date(2026, 10, 23, 9, 21, 0).getTime();
  const { watch, setNow } = makeWatch({
    getWidgets: () => [
      {
        id: 'widget-1',
        type: 'overtime-countdown',
        onIsland,
        config: {
          workStart: '09:00',
          workEnd: '18:00',
          flexMinutes: 30,
          islandLeadMinutes: 5,
          careText: '辛苦啦',
        },
      },
    ],
    getClock: () => clockAt,
    onAutoIslandOff: (widget) => {
      offCalls.push(widget.id);
      onIsland = false;
      return true;
    },
  });
  setNow(new Date(2026, 10, 23, 18, 20, 59));
  watch.checkNow();
  assert.equal(offCalls.length, 0);
  setNow(new Date(2026, 10, 23, 18, 21, 0));
  watch.checkNow();
  assert.equal(offCalls.length, 1);
});

test('开启弹性但当天未检测到到岗时，不按标准下班时间提前弹关心', () => {
  const { watch, calls, setNow } = makeWatch({
    getWidgets: () => [
      {
        id: 'widget-1',
        type: 'overtime-countdown',
        config: {
          workStart: '09:00',
          workEnd: '18:00',
          flexMinutes: 30,
          islandLeadMinutes: 5,
          careText: '辛苦啦',
        },
      },
    ],
    getClock: () => null,
  });

  setNow(new Date(2026, 10, 23, 18, 20, 0));
  watch.checkNow();
  assert.equal(calls.care.length, 0);
  setNow(new Date(2026, 10, 23, 19, 0, 0));
  watch.checkNow();
  assert.equal(calls.care.length, 0);
});
