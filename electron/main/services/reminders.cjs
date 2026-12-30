// 久坐与喝水提醒调度：工作时段、空闲/锁屏暂停、目标/间隔两种喝水节奏。
// 只负责决定“什么时候提醒”，不直接操作窗口或数据库，方便单测。

const { dayKey } = require('./water-store.cjs');

const IDLE_BREAK_SECONDS = 600;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const DEFER_DELAY_MS = 15 * 1000;
const DEFER_MAX_MS = 10 * 60 * 1000;
const MAX_RETRIES = 2;
const TICK_MS = 1000;
const GOAL_HORIZON_MINUTES = 9 * 60;
const MIN_INTERVAL = 20;
const MAX_INTERVAL = 180;

// 将 HH:MM 解析为当天分钟数。
function parseClock(value, fallbackMinutes = 0) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  if (!match) return fallbackMinutes;
  return Number(match[1]) * 60 + Number(match[2]);
}

// 把当天分钟数转换为时间戳。
function minutesAt(date, minutes) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    Math.floor(minutes / 60),
    minutes % 60,
    0,
    0
  ).getTime();
}

// 将数值限制在区间内。
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// 只有同一天的上次提示时间才能作为间隔基准，避免跨天累计。
function isSameLocalDay(at, now) {
  const stamp = Number(at) || 0;
  if (stamp <= 0) return false;
  return dayKey(new Date(stamp)) === dayKey(new Date(now));
}

// 读取本地提醒时段；未开启工作时段时返回 enabled=false。
function reminderWindow(now, settings) {
  if (!settings.noticeWorkEnabled) {
    return { enabled: false, allowed: true, inside: true, start: 0, end: 0 };
  }
  const date = new Date(now);
  const weekday = date.getDay();
  const allowed = !settings.noticeWeekdaysOnly || (weekday >= 1 && weekday <= 5);
  if (!allowed) {
    return { enabled: true, allowed: false, inside: false, start: 0, end: 0 };
  }
  const startMinute = parseClock(settings.noticeWorkStart, 9 * 60);
  const endMinute = parseClock(settings.noticeWorkEnd, 18 * 60);
  const start = minutesAt(date, startMinute);
  const end = minutesAt(date, endMinute);
  return {
    enabled: true,
    allowed: true,
    inside: now >= start && now < end,
    start,
    end,
  };
}

// 计算每日目标杯数（向上取整，至少 1 杯）。
function targetCups(settings) {
  const goal = Math.max(1, Number(settings.noticeWaterGoalMl) || 2000);
  const cup = Math.max(1, Number(settings.noticeWaterCupMl) || 250);
  return Math.max(1, Math.ceil(goal / cup));
}

// 按剩余目标与剩余工作时段计算目标模式的下一次间隔（分钟）。
function goalInterval(now, settings, cups) {
  const target = targetCups(settings);
  const remaining = Math.max(0, target - Math.max(0, Number(cups) || 0));
  if (remaining <= 0) return 0;
  const window = reminderWindow(now, settings);
  let minutesLeft;
  if (window.enabled && window.inside) {
    minutesLeft = Math.max(MIN_INTERVAL, (window.end - now) / 60000);
  } else {
    minutesLeft = GOAL_HORIZON_MINUTES;
  }
  return clamp(Math.round(minutesLeft / remaining), MIN_INTERVAL, MAX_INTERVAL);
}

// 计算喝水下一次提醒时间；lastAt 是今天上一次真正弹出提醒的时间。
// 如果上次提示发生在今天，就从上次提示时间起算；否则从当前时间起算。
function nextWaterDue(now, settings, cups, lastAt = 0) {
  if (!settings.noticeWaterEnabled) return 0;
  const window = reminderWindow(now, settings);
  if (window.enabled && !window.inside) return 0;
  const base = isSameLocalDay(lastAt, now) ? Number(lastAt) : now;
  if (settings.noticeWaterMode === 'goal') {
    if (Math.max(0, Number(cups) || 0) >= targetCups(settings)) return 0;
    const interval = goalInterval(now, settings, cups);
    return interval > 0 ? base + interval * 60000 : 0;
  }
  const interval = clamp(
    Math.round(Number(settings.noticeWaterInterval) || 60),
    MIN_INTERVAL,
    MAX_INTERVAL
  );
  return base + interval * 60000;
}

// 计算久坐下一次提醒时间；同样优先使用今天上一次提示时间。
function nextSedentaryDue(now, settings, lastAt = 0) {
  if (!settings.noticeSedentaryEnabled) return 0;
  const window = reminderWindow(now, settings);
  if (window.enabled && !window.inside) return 0;
  const base = isSameLocalDay(lastAt, now) ? Number(lastAt) : now;
  const interval = clamp(
    Math.round(Number(settings.noticeSedentaryInterval) || 45),
    MIN_INTERVAL,
    120
  );
  return base + interval * 60000;
}

// 判断提醒时段是否处于允许状态。
function isReminderTime(now, settings) {
  const window = reminderWindow(now, settings);
  return window.inside;
}

// 创建提醒调度服务。
function createReminderService({
  getSettings,
  waterStore,
  onNotice,
  onState,
  getIdleSeconds,
} = {}) {
  let settings = typeof getSettings === 'function' ? getSettings() : {};
  let timer = null;
  let started = false;
  let active = null;
  let activeSecondary = null;
  let currentDay = dayKey(new Date());
  let cups = waterStore ? waterStore.get(currentDay).cups : 0;
  let ml = waterStore ? waterStore.get(currentDay).ml : 0;
  let lastAt = { water: 0, sedentary: 0 };
  let due = { water: 0, sedentary: 0 };
  let retries = { water: 0, sedentary: 0 };
  let deferredAt = { water: 0, sedentary: 0 };
  let paused = false;
  let idleHigh = false;
  let insidePrev = false;
  let lastClosedAt = 0;
  let lastSignature = '';
  let idSeed = 0;

  // 读取今天是否已有上一次提示记录；只有今天的记录会参与间隔计算。
  function loadMarks(now) {
    const today = dayKey(new Date(now));
    for (const type of ['water', 'sedentary']) {
      lastAt[type] = 0;
      if (!waterStore || typeof waterStore.getMark !== 'function') continue;
      try {
        const mark = waterStore.getMark(type);
        if (!mark || !mark.at) continue;
        const day = mark.day || dayKey(new Date(Number(mark.at)));
        if (day === today) {
          lastAt[type] = Number(mark.at) || 0;
        }
      } catch (error) {
        console.error('load reminder mark failed', error);
      }
    }
  }

  // 重新读取今天的饮水记录。
  function refreshDay(now) {
    const nextDay = dayKey(new Date(now));
    let changed = false;
    if (nextDay !== currentDay) {
      currentDay = nextDay;
      retries = { water: 0, sedentary: 0 };
      deferredAt = { water: 0, sedentary: 0 };
      loadMarks(now);
      changed = true;
    }
    if (waterStore) {
      const today = waterStore.get(currentDay);
      cups = Math.max(0, Number(today.cups) || 0);
      ml = Math.max(0, Number(today.ml) || 0);
    }
    return changed;
  }

  // 根据当前设置与时段重新安排两类提醒。
  function schedule(now) {
    const window = reminderWindow(now, settings);
    const inside = window.inside;
    if (!inside) {
      due.water = 0;
      due.sedentary = 0;
      insidePrev = false;
      return;
    }
    if (!insidePrev || (!due.water && !due.sedentary)) {
      due.water = nextWaterDue(now, settings, cups, lastAt.water);
      due.sedentary = nextSedentaryDue(now, settings, lastAt.sedentary);
      insidePrev = true;
      return;
    }
    if (due.water && !settings.noticeWaterEnabled) due.water = 0;
    if (due.sedentary && !settings.noticeSedentaryEnabled) due.sedentary = 0;
    if (settings.noticeWaterEnabled && !due.water) {
      due.water = nextWaterDue(now, settings, cups, lastAt.water);
    }
  }

  // 暂停/休眠/设置变更后重新排期；今天已有的上次提示时间仍作为间隔基准。
  function resetAfterBreak(now) {
    retries = { water: 0, sedentary: 0 };
    deferredAt = { water: 0, sedentary: 0 };
    refreshDay(now);
    insidePrev = false;
    due = { water: 0, sedentary: 0 };
    schedule(now);
  }

  // 生成提醒内容，窗口与位置由主进程决定。
  function noticePayload(type, now) {
    idSeed += 1;
    return {
      id: `${type}-${now}-${idSeed}`,
      type,
      createdAt: now,
      autoDismissMs: clamp(
        Math.round(Number(settings.noticeAutoDismiss) || 0),
        0,
        30
      ) * 1000,
      message:
        type === 'water'
          ? settings.noticeWaterText
          : settings.noticeSedentaryText,
      water: {
        cups,
        ml,
        goalCups: targetCups(settings),
        goalMl: Math.max(1, Number(settings.noticeWaterGoalMl) || 2000),
        cupMl: Math.max(1, Number(settings.noticeWaterCupMl) || 250),
        mode: settings.noticeWaterMode,
      },
    };
  }

  // 触发一次提醒；窗口不可用时由主进程返回 false，稍后重试。
  // 最多同时保持两条：第二条会从第一条通知球的位置再向左长出来。
  function emit(type, now) {
    if (active && activeSecondary) return false;
    if (active && active.type === type) return false;
    if (activeSecondary && activeSecondary.type === type) return false;
    if (!isReminderTime(now, settings)) return false;
    const payload = noticePayload(type, now);
    let shown = false;
    try {
      shown = onNotice ? onNotice(payload) !== false : false;
    } catch (error) {
      console.error('notify reminder failed', error);
      shown = false;
    }
    if (!shown) {
      deferredAt[type] = deferredAt[type] || now;
      due[type] = now + DEFER_DELAY_MS;
      emitState();
      return false;
    }
    const entry = { id: payload.id, type, startedAt: now };
    if (!active) active = entry;
    else if (!activeSecondary) activeSecondary = entry;
    deferredAt[type] = 0;
    lastAt[type] = now;
    if (waterStore && typeof waterStore.setMark === 'function') {
      try {
        waterStore.setMark(type, now, currentDay);
      } catch (error) {
        console.error('save reminder mark failed', error);
      }
    }
    emitState();
    return true;
  }

  // 定时检查是否到点。
  function tick() {
    const now = Date.now();
    if (!started) return;
    if (refreshDay(now)) {
      // 跨天后重新从今天的记录（如果有）或当前时间排期。
      due = { water: 0, sedentary: 0 };
      insidePrev = false;
      schedule(now);
    }

    if (paused) {
      emitState();
      return;
    }

    let idle = false;
    if (typeof getIdleSeconds === 'function') {
      try {
        idle = (Number(getIdleSeconds()) || 0) >= IDLE_BREAK_SECONDS;
      } catch {
        idle = false;
      }
    }
    if (idle !== idleHigh) {
      idleHigh = idle;
      if (!idleHigh) resetAfterBreak(now);
    }
    if (idleHigh) {
      emitState();
      return;
    }

    const window = reminderWindow(now, settings);
    if (!window.inside) {
      if (insidePrev || due.water || due.sedentary) {
        insidePrev = false;
        due = { water: 0, sedentary: 0 };
        emitState();
      }
      return;
    }

    if (!insidePrev) {
      schedule(now);
      emitState();
      return;
    }

    if (active || activeSecondary) {
      // 第一条还在显示时，另一类到点就紧跟它生成第二条，而不是排队等第一条结束。
      if (active && !activeSecondary) {
        const otherType = active.type === 'water' ? 'sedentary' : 'water';
        const enabled =
          otherType === 'water'
            ? settings.noticeWaterEnabled
            : settings.noticeSedentaryEnabled;
        if (enabled && due[otherType] && due[otherType] <= now) {
          emit(otherType, now);
        }
      }
      emitState();
      return;
    }

    if (now - lastClosedAt < 900) return;

    const candidates = [];
    if (due.water && due.water <= now && settings.noticeWaterEnabled) {
      candidates.push({ type: 'water', at: due.water });
    }
    if (due.sedentary && due.sedentary <= now && settings.noticeSedentaryEnabled) {
      candidates.push({ type: 'sedentary', at: due.sedentary });
    }
    if (!candidates.length) {
      emitState();
      return;
    }
    candidates.sort((a, b) => a.at - b.at || (a.type === 'water' ? -1 : 1));
    const first = candidates[0];
    if (emit(first.type, now) && candidates.length > 1) {
      const second = candidates.find((candidate) => candidate.type !== first.type);
      if (second) emit(second.type, now);
    }
  }

  // 构造状态快照，供设置页显示进度。
  function snapshot() {
    const target = targetCups(settings);
    return {
      day: currentDay,
      water: { day: currentDay, cups, ml },
      goalMl: Math.max(1, Number(settings.noticeWaterGoalMl) || 2000),
      cupMl: Math.max(1, Number(settings.noticeWaterCupMl) || 250),
      goalCups: target,
      mode: settings.noticeWaterMode,
      nextWaterAt: due.water || 0,
      nextSedentaryAt: due.sedentary || 0,
      lastWaterAt: lastAt.water || 0,
      lastSedentaryAt: lastAt.sedentary || 0,
      paused: paused || (idleHigh ? 'idle' : ''),
      inside: insidePrev,
      active: active ? { type: active.type, startedAt: active.startedAt } : null,
      activeSecondary: activeSecondary
        ? { type: activeSecondary.type, startedAt: activeSecondary.startedAt }
        : null,
    };
  }

  // 状态变化时才通知主进程，避免每秒刷 UI。
  function emitState() {
    if (typeof onState !== 'function') return;
    const state = snapshot();
    const signature = JSON.stringify(state);
    if (signature === lastSignature) return;
    lastSignature = signature;
    onState(state);
  }

  // 应用新设置；只有影响时间安排的字段变化时才重置计时。
  function update(nextSettings) {
    const before = settings || {};
    const next = nextSettings || {};
    const timingKeys = [
      'noticeSedentaryEnabled',
      'noticeSedentaryInterval',
      'noticeWaterEnabled',
      'noticeWaterMode',
      'noticeWaterInterval',
      'noticeWaterGoalMl',
      'noticeWaterCupMl',
      'noticeWorkEnabled',
      'noticeWorkStart',
      'noticeWorkEnd',
      'noticeWeekdaysOnly',
    ];
    const changed = timingKeys.some((key) => before[key] !== next[key]);
    settings = next;
    refreshDay(Date.now());
    if (changed) {
      resetAfterBreak(Date.now());
    } else if (!due.water && settings.noticeWaterEnabled) {
      due.water = nextWaterDue(Date.now(), settings, cups);
    }
    emitState();
  }

  // 主进程条件恢复（退出全屏/小白条/面板关闭）时重试被延后的提醒。
  function wake() {
    const now = Date.now();
    for (const type of ['water', 'sedentary']) {
      if (!deferredAt[type]) continue;
      const stale = now - deferredAt[type] > DEFER_MAX_MS;
      deferredAt[type] = 0;
      if (stale) {
        retries[type] = 0;
        due[type] =
          type === 'water'
            ? nextWaterDue(now, settings, cups)
            : nextSedentaryDue(now, settings);
      } else {
        due[type] = now;
      }
    }
    emitState();
  }

  // 窗口关闭后回写结果：done 表示用户确认，timeout/cancelled 表示未确认。
  // 同时存在两条通知时，按 id 精确结束对应那一条。
  function resolveNotice(id, reason = 'timeout') {
    let entry = null;
    if (active && active.id === id) {
      entry = active;
      active = null;
    } else if (activeSecondary && activeSecondary.id === id) {
      entry = activeSecondary;
      activeSecondary = null;
    }
    if (!entry) return null;
    const now = Date.now();
    const type = entry.type;
    lastClosedAt = now;
    refreshDay(now);

    if (reason === 'done' && type === 'water') {
      if (waterStore) {
        const today = waterStore.add(currentDay, settings.noticeWaterCupMl, now);
        cups = Math.max(0, Number(today.cups) || 0);
        ml = Math.max(0, Number(today.ml) || 0);
      } else {
        cups += 1;
        ml += Math.max(1, Number(settings.noticeWaterCupMl) || 250);
      }
    }

    if (reason === 'done') {
      retries[type] = 0;
      due[type] =
        type === 'water'
          ? nextWaterDue(now, settings, cups)
          : nextSedentaryDue(now, settings);
    } else if (retries[type] < MAX_RETRIES) {
      retries[type] += 1;
      due[type] = now + RETRY_DELAY_MS;
    } else {
      retries[type] = 0;
      due[type] =
        type === 'water'
          ? nextWaterDue(now, settings, cups)
          : nextSedentaryDue(now, settings);
    }

    emitState();
    return snapshot();
  }

  // 主动收起当前提醒（例如打开设置、拖动小球）；两条都收。
  function cancelActive(reason = 'cancelled') {
    if (!active && !activeSecondary) return null;
    const ids = [active && active.id, activeSecondary && activeSecondary.id].filter(Boolean);
    let state = null;
    for (const id of ids) {
      state = resolveNotice(id, reason);
    }
    return state;
  }

  // 供主进程在设置变更时判断是否需要取消当前提醒。
  function activeType() {
    return active ? active.type : activeSecondary ? activeSecondary.type : null;
  }

  function start() {
    if (started) return;
    started = true;
    const now = Date.now();
    refreshDay(now);
    loadMarks(now);
    schedule(now);
    timer = setInterval(tick, TICK_MS);
    emitState();
  }

  function stop() {
    started = false;
    clearInterval(timer);
    timer = null;
  }

  function pause() {
    paused = true;
    emitState();
  }

  function resume() {
    paused = false;
    resetAfterBreak(Date.now());
    emitState();
  }

  return {
    start,
    stop,
    pause,
    resume,
    tick,
    update,
    wake,
    resolveNotice,
    cancelActive,
    activeType,
    snapshot,
    // 用于测试与调试
    _internal: { schedule, resetAfterBreak },
  };
}

module.exports = {
  createReminderService,
  parseClock,
  reminderWindow,
  targetCups,
  goalInterval,
  nextWaterDue,
  nextSedentaryDue,
  isReminderTime,
  isSameLocalDay,
  IDLE_BREAK_SECONDS,
  RETRY_DELAY_MS,
  MAX_RETRIES,
};
