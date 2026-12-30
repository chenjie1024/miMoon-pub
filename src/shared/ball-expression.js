// miMoon 悬浮球表情状态机：基础态 / 覆盖态的优先级、回落与眼睛姿态预设。
// 只做纯数据与状态运算，不碰 DOM；悬浮球与 Node 测试共用同一份实现。
//
// 语法约定：
// - 基础态（base）同一时间只有一个，由上下文决定（待机 / 困倦 / 告警 / 倾听 / 专注 / 睡眠）。
// - 覆盖态（overlay）叠在基础态上播一次，播完回到当前基础态，绝不硬编码回 idle。
// - 睡眠只被 error 或用户交互（按压 / 打开设置）唤醒，hover 与告警不主动吵醒。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiBallExpression = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 眼睛几何按 300 viewBox 设计：单眼 44×120、双眼中心距 110、眼睛活动半径 140。
  const EYE = Object.freeze({
    width: 44,
    height: 120,
    spacing: 110,
    radius: 140,
    // 中心安全区：眼睛中心最多走到 0.84R / 0.7R，保证任何姿态都不贴玻璃棱边。
    limitX: 0.84,
    limitY: 0.7,
  });

  // 每个预设只描述眼睛的 6 个参数，倾向“极简 I 形竖条”的原创形状语言。
  // length 竖条长度、tilt 倾角、spacing 双眼中心距、y 整体上下、scale 整体缩放。
  const PRESETS = Object.freeze({
    idle: { length: 1, tilt: 0, spacing: 110, y: 0, scale: 1, gaze: true },
    curious: { length: 0.98, tilt: 3, spacing: 112, y: -1, scale: 1.02, gaze: true },
    sleepy: { length: 0.34, tilt: -2, spacing: 108, y: 3, scale: 1, gaze: false },
    sleep: { length: 0.2, tilt: 0, spacing: 110, y: 4, scale: 1, gaze: false },
    wake: { length: 1, tilt: 0, spacing: 110, y: 1, scale: 1, gaze: true },
    squish: { length: 0.9, tilt: 0, spacing: 104, y: 0, scale: 1, gaze: true },
    attentive: { length: 1, tilt: 0, spacing: 110, y: 0, scale: 1, gaze: true },
    scan: { length: 0.88, tilt: 0, spacing: 100, y: -2, scale: 1, gaze: false },
    thinking: { length: 0.86, tilt: -4, spacing: 104, y: -2, scale: 1, gaze: true, lookX: -0.4, lookY: -0.55 },
    celebrate: { length: 0.6, tilt: 10, spacing: 112, y: -3, scale: 1.04, gaze: true },
    proud: { length: 0.52, tilt: 8, spacing: 108, y: -4, scale: 1.04, gaze: true },
    happy: { length: 0.56, tilt: 6, spacing: 110, y: -3, scale: 1.03, gaze: true },
    miss: { length: 1.06, tilt: 0, spacing: 112, y: -1, scale: 1, gaze: true },
    alert: { length: 1, tilt: -6, spacing: 104, y: 0, scale: 1, gaze: true, lookY: 0.25 },
    error: { length: 0.6, tilt: 0, spacing: 100, y: 0, scale: 1, gaze: true },
    focus: { length: 0.5, tilt: 0, spacing: 100, y: 0, scale: 1, gaze: true },
    // 听歌态只保留上下文，不再闭眼抢戏；眼睛和待机一样自然睁着。
    listening: { length: 1, tilt: 0, spacing: 110, y: 0, scale: 1, gaze: true },
    // 舞动不再需要“从闭眼睁开”，保持正常睁眼；左右相位波动由渲染层逐帧加。
    dance: { length: 1, tilt: 0, spacing: 112, y: -1, scale: 1.02, gaze: true },
    // 待机小动作：方向不写死，由 dispatch 的 lookX / lookY 带进来。
    glance: { length: 1, tilt: 2, spacing: 110, y: 0, scale: 1, gaze: true },
    stretch: { length: 1.08, tilt: 0, spacing: 111, y: -2, scale: 1.02, gaze: true },
  });

  // 听歌舞动的眼睛波形：两遍左→右，每遍 550ms，右眼比左眼晚 120ms。
  // 只做“抬起来再落回”，幅度按 300 viewBox 计；渲染层把它加到眼睛中心的 y 上。
  const DANCE_PASS_MS = 550;
  const DANCE_LEAD_MS = 120;
  const DANCE_WAVE = 9;
  const DANCE_PLANS = Object.freeze([
    { id: 'a', weight: 60, durationMs: 2600, notes: [0, 1] },
    { id: 'b', weight: 30, durationMs: 2400, notes: [1, 2] },
    { id: 'c', weight: 10, durationMs: 3000, notes: [2, 3] },
  ]);

  // 按 60/30/10 抽取下一套舞步；排除上一套后再归一化，保证不连续重复。
  function pickDancePlan(lastId, random = Math.random) {
    const pool = DANCE_PLANS.filter((plan) => plan.id !== lastId);
    const total = pool.reduce((sum, plan) => sum + plan.weight, 0);
    let roll = Math.max(0, Math.min(0.999999, Number(random()) || 0)) * total;
    for (const plan of pool) {
      roll -= plan.weight;
      if (roll < 0) return plan;
    }
    return pool[pool.length - 1] || DANCE_PLANS[0];
  }

  function danceWaveY(index, elapsedMs) {
    const eye = Number(index) === 1 ? 1 : 0;
    const elapsed = Number(elapsedMs);
    if (!Number.isFinite(elapsed) || elapsed < 0) return 0;
    const local = (elapsed - DANCE_LEAD_MS * eye) / DANCE_PASS_MS;
    if (local < 0 || local >= 2) return 0;
    const pass = Math.floor(local);
    const phase = local - pass;
    // 第二遍略收一点，避免两遍完全一样像机械复制。
    return Math.sin(Math.PI * phase) * DANCE_WAVE * (pass === 1 ? 0.88 : 1);
  }

  // 基础态优先级：数值大者更“主动”，低优先级不能覆盖高优先级。
  const BASE_RANK = Object.freeze({
    sleep: 0,
    sleepy: 1,
    idle: 2,
    listening: 2.5,
    alert: 3,
    attentive: 4,
    focus: 5,
  });

  // 覆盖态优先级：输入类最高，告警/庆祝高于普通情绪；待机小动作垫底，谁都能压住它。
  const OVERLAY_RANK = Object.freeze({
    squish: 90,
    error: 80,
    celebrate: 70,
    proud: 65,
    thinking: 60,
    miss: 55,
    happy: 50,
    curious: 40,
    glance: 35,
    stretch: 32,
    wake: 30,
    // 听歌舞动是背景小动作：悬停、看别处和真正的情绪都压得住它。
    dance: 25,
  });

  // 一次性演出的默认时长；squish / curious 由交互结束时主动收起。
  const OVERLAY_MS = Object.freeze({
    squish: 1200,
    error: 1600,
    celebrate: 1200,
    proud: 1000,
    thinking: 8000,
    miss: 1300,
    happy: 900,
    curious: 2000,
    glance: 1100,
    stretch: 900,
    wake: 700,
    // 舞步本身由 BallView 按 A/B/C 计划收尾（2.4–3s）；这里只做兜底，不能比最长舞步短。
    dance: 3200,
  });

  // 睡眠中允许播放的覆盖态：只有出错与用户按压能吵醒。
  const AWAKE_OVERLAYS = Object.freeze(['error', 'squish']);

  function presetFor(name) {
    return PRESETS[name] || PRESETS.idle;
  }

  // 基础态与覆盖态合成最终眼睛姿态；squish 不改眼睛，只让身体形变。
  function poseFor(state) {
    const base = (state && state.base) || 'idle';
    const overlay = state && state.overlay;
    if (overlay && overlay !== 'squish' && PRESETS[overlay]) return PRESETS[overlay];
    return presetFor(base);
  }

  function baseRank(name) {
    return Object.prototype.hasOwnProperty.call(BASE_RANK, name) ? BASE_RANK[name] : -1;
  }

  function overlayRank(name) {
    return Object.prototype.hasOwnProperty.call(OVERLAY_RANK, name) ? OVERLAY_RANK[name] : -1;
  }

  // 创建一台状态机。now 可注入，便于单测覆盖超时回落。
  function createMachine(options = {}) {
    let base = 'idle';
    let overlay = null; // { id, until }
    let alertCount = 0;
    let listening = false;
    let focused = false;
    let lastEvent = 'mount';
    const reducedMotion = Boolean(options.reducedMotion);

    // 面板收起或休眠恢复后，专注仍应压住告警、听歌和待机动作。
    function restingBase() {
      if (focused) return 'focus';
      if (alertCount) return 'alert';
      return listening ? 'listening' : 'idle';
    }

    function wakeFromSleep() {
      if (base !== 'sleep') return;
      // 唤醒时延续专注和听歌，睡眠期间积累的告警不抢先展示。
      if (focused) settle('focus');
      else settle(listening ? 'listening' : 'idle');
    }

    function stamp(value) {
      const number = Number(value);
      return Number.isFinite(number) && number > 0 ? number : Date.now();
    }

    // 播放覆盖态；被更高优先级的覆盖态压住时直接忽略。
    function play(id, now, force) {
      if (!PRESETS[id]) return false;
      if (base === 'sleep' && !AWAKE_OVERLAYS.includes(id) && !force) return false;
      if (!force && overlay && overlayRank(overlay.id) > overlayRank(id)) return false;
      const duration = reducedMotion ? Math.min(OVERLAY_MS[id] || 800, 700) : OVERLAY_MS[id] || 900;
      overlay = { id, until: now + duration };
      return true;
    }

    // 收起指定覆盖态；不传 id 时收起任意覆盖态。
    function quiet(id) {
      if (!overlay) return false;
      if (id && overlay.id !== id) return false;
      overlay = null;
      return true;
    }

    // 退回由当前上下文决定的基础态。
    function settle(next) {
      base = next;
      overlay = null;
    }

    // 派发一个应用事件；未知事件只刷新时间戳，不改变表情。
    function dispatch(event, payload = {}, nowInput) {
      const kind = String(event || '');
      const now = stamp(nowInput);
      lastEvent = kind;
      switch (kind) {
        case 'ready':
          focused = false;
          settle(listening ? 'listening' : 'idle');
          break;
        case 'hover':
          if (payload && payload.value) play('curious', now);
          else quiet('curious');
          break;
        case 'press':
          wakeFromSleep();
          play('squish', now, true);
          break;
        case 'release':
          quiet('squish');
          break;
        case 'panel':
          settle(payload && payload.open ? 'attentive' : restingBase());
          break;
        case 'focus':
          focused = Boolean(payload && payload.active);
          settle(restingBase());
          break;
        case 'alert':
          alertCount = Math.max(0, Math.round(Number(payload && payload.count) || 0));
          // 睡眠、专注、倾听时不打断；告警只改“回到哪个基础态”。
          if (base === 'sleep' || base === 'focus' || base === 'attentive') break;
          // 有逾期时别继续跳：先让琥珀棱边把正事说完。
          if (alertCount && overlay && overlay.id === 'dance') overlay = null;
          base = restingBase();
          break;
        case 'music':
          // 听歌是基础态，不是覆盖态：面板/专注/告警/睡眠都比它优先。
          // 暂停只退出听歌态，不把球从告警或面板里拽出来。
          listening = Boolean(payload && payload.playing);
          if (listening) {
            if (base === 'idle' || base === 'sleepy') base = 'listening';
          } else {
            if (overlay && overlay.id === 'dance') overlay = null;
            if (base === 'listening') base = restingBase();
          }
          break;
        case 'celebrate':
          // 连续完成会合并：覆盖态还在就不再重置计时，避免一直转圈。
          if (overlay && overlay.id === 'celebrate') {
            overlay.until = Math.max(overlay.until, now + 400);
            break;
          }
          wakeFromSleep();
          play('celebrate', now, true);
          break;
        case 'proud':
          play('proud', now);
          break;
        case 'happy':
          play('happy', now);
          break;
        case 'error':
          wakeFromSleep();
          play('error', now, true);
          break;
        case 'wake':
          wakeFromSleep();
          play('wake', now, true);
          break;
        case 'return':
          wakeFromSleep();
          play('miss', now, true);
          break;
        case 'thinking':
          play('thinking', now, true);
          break;
        // 待机小动作：看一眼别处 / 轻轻伸一下。方向与时长由渲染层的动画链负责，
        // 这里只提供优先级、倾角与回落。
        case 'glance':
          play('glance', now);
          break;
        case 'stretch':
          play('stretch', now);
          break;
        case 'dance':
          // 渲染层只在 listening 且没有其他覆盖态时请求；这里仍走统一优先级。
          play('dance', now);
          break;
        case 'sleep':
          // 按住 / 拖动时不允许直接睡过去，避免松手后状态错位。
          if (overlay && overlay.id === 'squish') break;
          settle('sleep');
          break;
        case 'idle':
          if (base === 'sleep') break;
          // 听歌时不掉进“困倦”；音乐停下后才允许按夜深程度打盹。
          settle(listening ? 'listening' : payload && payload.sleepy ? 'sleepy' : 'idle');
          break;
        case 'quiet':
          quiet(payload && payload.id);
          break;
        default:
          break;
      }
      return snapshot(now);
    }

    // 惰性推进覆盖态计时；没有 rAF 也能靠定时器调用。
    function tick(nowInput) {
      const now = stamp(nowInput);
      if (overlay && now >= overlay.until) overlay = null;
      return snapshot(now);
    }

    function snapshot() {
      return {
        base,
        overlay: overlay ? overlay.id : null,
        overlayRank: overlay ? overlayRank(overlay.id) : -1,
        pose: poseFor({ base, overlay: overlay ? overlay.id : null }),
        alertCount,
        listening,
        lastEvent,
      };
    }

    return {
      dispatch,
      tick,
      snapshot,
      get base() {
        return base;
      },
      get overlay() {
        return overlay ? overlay.id : null;
      },
      get alertCount() {
        return alertCount;
      },
      get listening() {
        return listening;
      },
    };
  }

  return {
    EYE,
    PRESETS,
    BASE_RANK,
    OVERLAY_RANK,
    OVERLAY_MS,
    DANCE_PASS_MS,
    DANCE_LEAD_MS,
    DANCE_WAVE,
    DANCE_PLANS,
    danceWaveY,
    pickDancePlan,
    presetFor,
    poseFor,
    createMachine,
  };
});
