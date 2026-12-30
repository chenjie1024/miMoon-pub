// 陪伴编排：大功告成 / 完成 / 逾期 / 台词预算 / 专注与面板事件。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createCompanion,
  overdueCount,
} = require('../electron/main/services/companion.cjs');

function task(id, extra = {}) {
  return { id, title: id, status: 'todo', due: '', finalizedAt: null, ...extra };
}

function harness(options = {}) {
  let now = 1_800_000_000_000;
  const events = [];
  const lines = [];
  const companion = createCompanion({
    getSettings: () => ({ ballExpressionEnabled: true, ballSpeakEnabled: true }),
    emit: (event, payload) => {
      events.push({ event, payload });
      return true;
    },
    speak: (text, meta) => {
      lines.push({ text, meta });
      return true;
    },
    now: () => now,
    random: () => 0.2,
    ...options,
  });
  return {
    companion,
    events,
    lines,
    advance(ms) {
      now += ms;
    },
  };
}

test('检索扫视由最新查询收尾，清空、关窗和取消不会打断其他来源', () => {
  const { companion, events, advance } = harness();
  const first = companion.beginScan('local');
  const last = companion.beginScan('local');
  advance(700);
  first();
  assert.equal(events.at(-1).payload.active, true);
  last();
  assert.deepEqual(events.at(-1), { event: 'scan', payload: { active: false } });

  companion.beginScan('local')();
  assert.equal(events.at(-1).payload.active, true);
  companion.stopScan('local');
  assert.equal(events.at(-1).payload.active, false);

  const end = companion.beginScan('ai');
  companion.stopScan('local');
  assert.equal(events.at(-1).payload.active, true);
  end();
  const count = events.length;
  end();
  assert.equal(events.length, count);
  assert.equal(events.at(-1).payload.active, false);
});

test('进入大功告成才庆祝；只是完成只小弹一下', () => {
  const h = harness();
  const before = [task('a'), task('b')];

  h.companion.taskDiff(before, [task('a', { status: 'done' }), task('b')]);
  assert.equal(h.events.at(-1).event, 'proud');
  assert.equal(h.lines.length, 0);

  const achieved = h.companion.taskDiff(
    before,
    [task('a', { status: 'done', finalizedAt: 1_800_000_100_000 }), task('b')]
  );
  assert.equal(achieved.achieved, 1);
  assert.equal(h.events.at(-1).event, 'celebrate');
  assert.equal(h.lines.length, 1);
  assert.ok(h.lines[0].text.length <= 24);
});

test('连续把多件任务放进奖杯，合并成一句话', () => {
  const h = harness();
  h.companion.taskDiff(
    [task('a'), task('b')],
    [
      task('a', { finalizedAt: 1_800_000_100_000 }),
      task('b', { finalizedAt: 1_800_000_100_000 }),
    ]
  );
  assert.equal(h.lines.length, 1);
  assert.equal(h.lines[0].text, '一口气清了 2 件。');
});

test('逾期统计忽略已完成与大功告成', () => {
  const now = new Date(2026, 10, 26, 10, 0, 0).getTime();
  const tasks = [
    task('a', { due: '2026-11-20' }),
    task('b', { due: '2026-11-20', status: 'done' }),
    task('c', { due: '2026-11-20', finalizedAt: now }),
    task('d', { due: '2026-11-26' }),
    task('e', { due: '2026-12-01' }),
  ];
  assert.equal(overdueCount(tasks, now), 1);
});

test('台词有 4.5 秒预算；force 可以插队', () => {
  const h = harness();
  assert.equal(h.companion.say('第一句'), true);
  h.advance(1000);
  assert.equal(h.companion.say('第二句'), false);
  h.advance(4000);
  assert.equal(h.companion.say('第三句'), true);
  assert.equal(h.companion.say('插队', { force: true }), true);
  assert.deepEqual(
    h.lines.map((line) => line.text),
    ['第一句', '第三句', '插队']
  );
});

test('台词超过 24 字会被截断，换行变空格', () => {
  const h = harness();
  h.companion.say('这是一个特别特别长的句子\n里面还有换行和很多很多字');
  assert.equal(h.lines.length, 1);
  assert.ok(h.lines[0].text.length <= 24);
  assert.ok(!h.lines[0].text.includes('\n'));
});

test('逾期提醒同一天同一数量只说一次，数量变化再说', () => {
  const h = harness();
  h.companion.noteOverdue(2);
  h.companion.noteOverdue(2);
  assert.equal(h.lines.length, 1);
  h.companion.noteOverdue(3);
  assert.equal(h.lines.length, 2);
  h.companion.noteOverdue(0);
  assert.equal(h.lines.length, 2);
  assert.equal(h.events.filter((item) => item.event === 'alert').length, 4);
});

test('面板开合、专注开始结束都发对应事件', () => {
  const h = harness();
  h.companion.notePanel(true);
  assert.deepEqual(h.events.at(-1), { event: 'panel', payload: { open: true } });

  h.companion.noteFocusStart(25);
  assert.deepEqual(h.events.at(-1), { event: 'focus', payload: { active: true } });
  assert.equal(h.lines.at(-1).text, '开始专注，25 分钟。');

  h.companion.noteFocusEnd({ completed: true, minutes: 25 });
  assert.equal(h.events.some((item) => item.event === 'celebrate'), true);
  assert.equal(h.lines.at(-1).text, '25 分钟，干得漂亮。');

  h.companion.noteFocusEnd({ completed: false, minutes: 25 });
  assert.equal(h.lines.at(-1).text, '先停一下，随时回来。');
});

test('关闭表情开关后不再发事件', () => {
  const h = harness({
    getSettings: () => ({ ballExpressionEnabled: false, ballSpeakEnabled: true }),
  });
  h.companion.notePanel(true);
  h.companion.taskDiff([], [task('a')]);
  assert.equal(h.events.length, 0);
});
