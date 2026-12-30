// 悬浮球表情状态机：基础态 / 覆盖态优先级、睡眠规则、超时回落与眼睛姿态预设。
const test = require('node:test');
const assert = require('node:assert/strict');

const expression = require('../src/shared/ball-expression.js');

// 固定时间，便于断言超时行为。
const T0 = 1_800_000_000_000;

function machine() {
  return expression.createMachine({ reducedMotion: false });
}

test('每个名字都有姿态预设，未知名字回退待机', () => {
  const names = [
    'idle',
    'curious',
    'sleepy',
    'sleep',
    'wake',
    'squish',
    'attentive',
    'thinking',
    'celebrate',
    'proud',
    'happy',
    'miss',
    'alert',
    'error',
    'focus',
    'listening',
    'dance',
    'glance',
    'stretch',
  ];
  for (const name of names) {
    const pose = expression.presetFor(name);
    assert.ok(Number.isFinite(pose.length), name);
    assert.ok(Number.isFinite(pose.spacing), name);
    assert.ok(pose.length > 0 && pose.length <= 1.4, name);
  }
  assert.equal(expression.presetFor('missing').length, 1);
});

test('悬停好奇、离开回待机；按压与松手互相对应', () => {
  const m = machine();
  assert.equal(m.snapshot().base, 'idle');
  assert.equal(m.dispatch('hover', { value: true }, T0).overlay, 'curious');
  assert.equal(m.dispatch('hover', { value: false }, T0 + 100).overlay, null);
  m.dispatch('press', {}, T0);
  assert.equal(m.snapshot().overlay, 'squish');
  assert.deepEqual(m.snapshot().pose, expression.PRESETS.idle);
  m.dispatch('release', {}, T0 + 100);
  assert.equal(m.snapshot().overlay, null);
});

test('覆盖态按优先级抢占，错误压过庆祝与好奇', () => {
  const m = machine();
  m.dispatch('celebrate', {}, T0);
  assert.equal(m.snapshot().overlay, 'celebrate');
  m.dispatch('hover', { value: true }, T0 + 10);
  assert.equal(m.snapshot().overlay, 'celebrate');
  m.dispatch('error', {}, T0 + 20);
  assert.equal(m.snapshot().overlay, 'error');
});

test('覆盖态到点自动回落，回到当前基础态而不是硬编码待机', () => {
  const m = machine();
  m.dispatch('focus', { active: true }, T0);
  m.dispatch('celebrate', {}, T0);
  assert.equal(m.snapshot().overlay, 'celebrate');
  const next = m.tick(T0 + expression.OVERLAY_MS.celebrate + 10);
  assert.equal(next.overlay, null);
  assert.equal(next.base, 'focus');
});

test('睡眠只被按压或错误唤醒，告警与悬停不吵醒', () => {
  const m = machine();
  m.dispatch('sleep', {}, T0);
  assert.equal(m.snapshot().base, 'sleep');

  m.dispatch('alert', { count: 3 }, T0 + 10);
  m.dispatch('hover', { value: true }, T0 + 20);
  assert.equal(m.snapshot().base, 'sleep');
  assert.equal(m.snapshot().overlay, null);

  m.dispatch('error', {}, T0 + 30);
  assert.equal(m.snapshot().base, 'idle');
  assert.equal(m.snapshot().overlay, 'error');

  m.dispatch('sleep', {}, T0 + 100);
  m.dispatch('press', {}, T0 + 200);
  assert.equal(m.snapshot().base, 'idle');
  assert.equal(m.snapshot().overlay, 'squish');
});

test('连续完成合并庆祝，不会一直重置成新的动画', () => {
  const m = machine();
  m.dispatch('celebrate', { count: 1 }, T0);
  const first = m.snapshot();
  m.dispatch('celebrate', { count: 2 }, T0 + 300);
  const second = m.snapshot();
  assert.equal(first.overlay, 'celebrate');
  assert.equal(second.overlay, 'celebrate');
  // 合并只延长到 400ms 以内，不会因为第二件又播满 1.2 秒。
  assert.equal(m.tick(T0 + expression.OVERLAY_MS.celebrate + 10).overlay, null);
});

test('打开设置变倾听，逾期变告警，关闭设置按告警状态回落', () => {
  const m = machine();
  m.dispatch('panel', { open: true }, T0);
  assert.equal(m.snapshot().base, 'attentive');
  m.dispatch('alert', { count: 2 }, T0 + 10);
  assert.equal(m.snapshot().base, 'attentive');
  m.dispatch('panel', { open: false }, T0 + 20);
  assert.equal(m.snapshot().base, 'alert');
  m.dispatch('alert', { count: 0 }, T0 + 30);
  assert.equal(m.snapshot().base, 'idle');
});

test('专注优先于告警，结束后回到告警或待机', () => {
  const m = machine();
  m.dispatch('alert', { count: 1 }, T0);
  m.dispatch('focus', { active: true }, T0 + 10);
  assert.equal(m.snapshot().base, 'focus');
  m.dispatch('panel', { open: true }, T0 + 20);
  assert.equal(m.snapshot().base, 'attentive');
  m.dispatch('focus', { active: false }, T0 + 30);
  assert.equal(m.snapshot().base, 'alert');
});

test('专注中关闭设置、锁屏恢复后仍然保持专注，结束后恢复听歌', () => {
  const m = machine();
  m.dispatch('music', { playing: true }, T0);
  m.dispatch('focus', { active: true }, T0 + 10);
  m.dispatch('panel', { open: true }, T0 + 20);
  assert.equal(m.dispatch('panel', { open: false }, T0 + 30).base, 'focus');
  m.dispatch('sleep', {}, T0 + 40);
  assert.equal(m.dispatch('wake', {}, T0 + 50).base, 'focus');
  assert.equal(m.dispatch('focus', { active: false }, T0 + 60).base, 'listening');
});

test('姿态合成：squish 只让身体形变，眼睛保持基础态', () => {
  const m = machine();
  m.dispatch('focus', { active: true }, T0);
  m.dispatch('press', {}, T0 + 10);
  const state = m.snapshot();
  assert.equal(state.base, 'focus');
  assert.equal(state.overlay, 'squish');
  assert.deepEqual(state.pose, expression.PRESETS.focus);
});

test('听歌是基础态：暂停回待机，告警和面板优先，结束后回到听歌', () => {
  const m = machine();
  m.dispatch('music', { playing: true }, T0);
  assert.equal(m.snapshot().base, 'listening');
  assert.deepEqual(m.snapshot().pose, expression.PRESETS.listening);
  assert.equal(m.dispatch('music', { playing: false }, T0 + 10).base, 'idle');

  m.dispatch('music', { playing: true }, T0 + 20);
  m.dispatch('alert', { count: 1 }, T0 + 30);
  assert.equal(m.snapshot().base, 'alert');
  m.dispatch('panel', { open: true }, T0 + 40);
  assert.equal(m.snapshot().base, 'attentive');
  m.dispatch('panel', { open: false }, T0 + 50);
  assert.equal(m.snapshot().base, 'alert');
  m.dispatch('alert', { count: 0 }, T0 + 60);
  assert.equal(m.snapshot().base, 'listening');
});

test('舞动是低优先级覆盖态，到点回到听歌而不是硬编码待机', () => {
  const m = machine();
  m.dispatch('music', { playing: true }, T0);
  assert.equal(m.dispatch('dance', {}, T0).overlay, 'dance');
  assert.deepEqual(m.snapshot().pose, expression.PRESETS.dance);
  // 用户悬停时舞动让位，不会被舞蹈压住。
  m.dispatch('hover', { value: true }, T0 + 20);
  assert.equal(m.snapshot().overlay, 'curious');
  m.dispatch('hover', { value: false }, T0 + 30);
  m.dispatch('dance', {}, T0 + 40);
  assert.equal(m.tick(T0 + 40 + expression.OVERLAY_MS.dance + 10).overlay, null);
  assert.equal(m.snapshot().base, 'listening');
});

test('音乐不吵醒睡眠，暂停后回到正确的基础态', () => {
  const m = machine();
  m.dispatch('music', { playing: true }, T0);
  m.dispatch('sleep', {}, T0 + 10);
  assert.equal(m.snapshot().base, 'sleep');
  m.dispatch('music', { playing: false }, T0 + 20);
  assert.equal(m.snapshot().base, 'sleep');
  m.dispatch('press', {}, T0 + 30);
  assert.equal(m.snapshot().base, 'idle');
  assert.equal(m.snapshot().overlay, 'squish');
});

test('舞步按 60/30/10 抽取，并排除上一套保证不连续重复', () => {
  const plans = expression.DANCE_PLANS;
  assert.deepEqual(
    plans.map((plan) => plan.id),
    ['a', 'b', 'c']
  );
  assert.equal(
    plans.reduce((sum, plan) => sum + plan.weight, 0),
    100
  );
  const pick = (last, roll) => expression.pickDancePlan(last, () => roll);
  // 排除 A 后 B/C 按 30:10 归一化；0.74 落在 B，0.76 落到 C。
  assert.equal(pick('a', 0.74).id, 'b');
  assert.equal(pick('a', 0.76).id, 'c');
  // 排除 B 后 A/C 按 60:10 归一化。
  assert.equal(pick('b', 0.85).id, 'a');
  assert.equal(pick('b', 0.87).id, 'c');
  // 排除 C 后 A/B 按 60:30 归一化。
  assert.equal(pick('c', 0.65).id, 'a');
  assert.equal(pick('c', 0.68).id, 'b');

  let last = '';
  for (const roll of [0.1, 0.9, 0.3, 0.7, 0.2, 0.8]) {
    const plan = pick(last, roll);
    assert.notEqual(plan.id, last);
    last = plan.id;
  }
});

test('舞动波形：两遍左→右，右眼滞后，边界外归零', () => {
  const wave = expression.danceWaveY;
  assert.equal(wave(0, 0), 0);
  assert.equal(wave(1, 0), 0);
  // 第一遍：左眼先抬，右眼 120ms 后才开始。
  assert.ok(wave(0, 100) > 0);
  assert.equal(wave(1, 100), 0);
  assert.ok(wave(0, 275) > 4);
  assert.ok(wave(1, 275) > 0);
  // 550ms 处第一遍结束；第二遍在 550–1100ms 之间。
  assert.ok(Math.abs(wave(0, 550)) < 1e-9);
  assert.ok(wave(0, 825) > 3);
  // 左眼第二遍在 1100ms 结束；右眼最晚 1220ms 左右结束。
  assert.equal(wave(0, 1101), 0);
  assert.equal(wave(1, 1221), 0);
  assert.equal(wave(0, -1), 0);
  assert.equal(wave(0, Number.NaN), 0);
});

test('待机小动作：看别处会倾斜到点回落，伸懒腰不打断专注，睡眠中一律不演', () => {
  const m = machine();
  const glance = m.dispatch('glance', {}, T0);
  assert.equal(glance.overlay, 'glance');
  assert.equal(glance.pose.tilt, expression.PRESETS.glance.tilt);
  assert.equal(m.tick(T0 + expression.OVERLAY_MS.glance + 10).overlay, null);

  // 待机小动作优先级垫底：专注中、悬停中都不抢。
  m.dispatch('focus', { active: true }, T0 + 100);
  assert.equal(m.dispatch('stretch', {}, T0 + 110).overlay, 'stretch');
  m.dispatch('hover', { value: true }, T0 + 120);
  assert.equal(m.snapshot().overlay, 'curious');

  // 睡眠中连看别处都不该发生。
  const sleeping = machine();
  sleeping.dispatch('sleep', {}, T0);
  assert.equal(sleeping.dispatch('glance', {}, T0 + 10).overlay, null);
  assert.equal(sleeping.dispatch('stretch', {}, T0 + 20).overlay, null);
  assert.equal(sleeping.snapshot().base, 'sleep');
});
