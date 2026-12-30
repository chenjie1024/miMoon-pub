// 陪伴编排：把“任务状态 / 逾期 / 面板 / 专注 / 离开又回来”翻译成表情事件与一句台词。
// 只做判断与文案，不碰窗口：发事件用 emit，说话用注入的 speak（主进程负责灵动岛）。

const MAX_SPEECH_CHARS = 24;
// 两条台词至少间隔 4.5 秒，避免“完成 +1”连刷时像弹幕。
const SPEECH_GAP_MS = 4500;
// 完成合并窗口：1.5 秒内连续完成算一口气清掉。
const COMPLETE_BURST_MS = 1500;

const LINES = Object.freeze({
  welcome: ['在呢。', '我在这儿。'],
  completed: ['又清掉一件。', '完成 +1。', '这件也拿下了。', '不错，继续。'],
  achieved: ['大功告成。', '这件，彻底拿下了。', '收工，放进奖杯。'],
  completedBurst: '一口气清了 %s 件。',
  overdue: '有 %s 件事过期了。',
  focusStart: '开始专注，%s 分钟。',
  focusDone: '%s 分钟，干得漂亮。',
  focusStop: '先停一下，随时回来。',
  returned: '你回来啦。',
});

function localDayKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

// 台词统一单行、限长，避免把换行带进胶囊。
function cleanLine(value) {
  return String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SPEECH_CHARS);
}

// 统计逾期任务：截止日期早于今天且未完成，且没有进「大功告成」。
function overdueCount(tasks, now = Date.now()) {
  const today = localDayKey(new Date(now));
  let count = 0;
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task || task.status === 'done' || task.finalizedAt) continue;
    const due = String(task.due || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) continue;
    if (due < today) count += 1;
  }
  return count;
}

function createCompanion(options = {}) {
  const getSettings =
    typeof options.getSettings === 'function' ? options.getSettings : () => ({});
  const emit = typeof options.emit === 'function' ? options.emit : () => false;
  const speak = typeof options.speak === 'function' ? options.speak : () => false;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const random = typeof options.random === 'function' ? options.random : Math.random;

  let lastSpeakAt = 0;
  let lastLineIndex = -1;
  let lastCompleteAt = 0;
  let completeBurst = 0;
  let lastAlert = { day: '', count: 0 };
  let greeted = false;
  let focusActive = false;
  let scan = null;

  function settings() {
    return getSettings() || {};
  }

  function expressionEnabled() {
    return settings().ballExpressionEnabled !== false;
  }

  function speechEnabled() {
    return settings().ballSpeakEnabled !== false;
  }

  // 从文案池里挑一句，尽量不连续重复。
  function pick(list) {
    if (!Array.isArray(list) || !list.length) return '';
    if (list.length === 1) return list[0];
    let index = Math.floor(random() * list.length) % list.length;
    if (index === lastLineIndex) index = (index + 1) % list.length;
    lastLineIndex = index;
    return list[index];
  }

  // 发一句台词；被预算、开关或窗口状态挡住时返回 false。
  function say(text, options = {}) {
    const line = cleanLine(text);
    if (!line || !speechEnabled()) return false;
    const at = now();
    if (!options.force && at - lastSpeakAt < SPEECH_GAP_MS) return false;
    const shown = speak(line, { tone: options.tone || 'calm', ttl: options.ttl }) !== false;
    if (shown) lastSpeakAt = at;
    return shown;
  }

  function push(event, payload) {
    if (!expressionEnabled()) return false;
    emit(event, payload || {});
    return true;
  }

  // 应用启动：睁眼 + 一句“在呢”（每次启动只说一次）。
  function greet() {
    push('wake');
    if (greeted) return false;
    greeted = true;
    return say(pick(LINES.welcome), { tone: 'calm' });
  }

  // 工作台快照对比：新增只弹一下，完成走庆祝 + 台词。
  function taskDiff(beforeTasks, afterTasks) {
    const before = Array.isArray(beforeTasks) ? beforeTasks : [];
    const after = Array.isArray(afterTasks) ? afterTasks : [];
    const known = new Map();
    for (const task of before) known.set(String(task && task.id), task);
    let done = 0;
    let achieved = 0;
    let added = 0;
    for (const task of after) {
      const id = String(task && task.id);
      const prev = known.get(id);
      if (!prev) {
        added += 1;
        continue;
      }
      if (prev.status !== 'done' && task.status === 'done') done += 1;
      // 大功告成才是任务的最终状态：进奖杯才算“彻底完成”。
      if (!prev.finalizedAt && task.finalizedAt) achieved += 1;
    }

    const at = now();
    if (achieved > 0) {
      completeBurst =
        at - lastCompleteAt <= COMPLETE_BURST_MS ? completeBurst + achieved : achieved;
      lastCompleteAt = at;
      push('celebrate', { count: completeBurst });
      const line =
        completeBurst > 1
          ? LINES.completedBurst.replace('%s', String(completeBurst))
          : pick(LINES.achieved);
      say(line, { tone: 'happy', ttl: 4000 });
    } else if (done > 0) {
      // 只是完成、还没进奖杯：小小弹一下，不抢庆祝。
      push('proud', { count: done });
    } else if (added > 0) {
      push('proud', { count: added });
    }

    return { added, done, completed: achieved, achieved };
  }

  // 逾期数量变化：琥珀棱边，只在当天第一次出现或数量变化时提醒一次。
  function noteOverdue(count) {
    const value = Math.max(0, Math.round(Number(count) || 0));
    push('alert', { count: value });
    if (!value) {
      lastAlert = { day: localDayKey(new Date(now())), count: 0 };
      return false;
    }
    const day = localDayKey(new Date(now()));
    if (lastAlert.day === day && lastAlert.count === value) return false;
    lastAlert = { day, count: value };
    return say(LINES.overdue.replace('%s', String(value)), { tone: 'care', force: true });
  }

  // 面板开合：倾听 / 收回。
  function notePanel(open) {
    return push('panel', { open: Boolean(open) });
  }

  // 专注开始：安静下来，并报一句时长。
  function noteFocusStart(minutes) {
    focusActive = true;
    push('focus', { active: true });
    return say(LINES.focusStart.replace('%s', String(Math.round(Number(minutes) || 25))), {
      tone: 'focus',
      ttl: 3200,
      force: true,
    });
  }

  // 专注结束：完成就庆祝，中途停止只安抚一句。
  function noteFocusEnd(summary = {}) {
    focusActive = false;
    push('focus', { active: false });
    const completed = Boolean(summary.completed);
    if (completed) {
      push('celebrate', { count: 1 });
      return say(LINES.focusDone.replace('%s', String(Math.round(Number(summary.minutes) || 25))), {
        tone: 'happy',
        ttl: 4200,
        force: true,
      });
    }
    return say(LINES.focusStop, { tone: 'calm', ttl: 3000, force: true });
  }

  // 离开一段时间后回来：眼神一亮，说一句。
  function noteReturn(minutesAway) {
    push('return');
    const away = Number(minutesAway) || 0;
    return say(LINES.returned, { tone: 'calm', force: away >= 10, ttl: 3000 });
  }

  function noteError() {
    return push('error');
  }

  // 同一时间只有最新的查询拥有收尾权。短查询至少扫视一遍，清空和关闭立即停止。
  function stopScan(source) {
    if (scan?.source !== source) return;
    clearTimeout(scan.timer);
    scan = null;
    push('scan', { active: false });
  }

  function beginScan(source) {
    if (!expressionEnabled() || focusActive) return;
    if (scan) clearTimeout(scan.timer);
    const current = { source, at: now(), timer: null };
    scan = current;
    push('scan', { active: true });
    return () => {
      if (scan !== current) return;
      const delay = source === 'local' ? 650 - (now() - current.at) : 0;
      if (delay <= 0) stopScan(source);
      else current.timer = setTimeout(() => stopScan(source), delay);
    };
  }

  function noteThinking(ttl) {
    return push('thinking', { ttl });
  }

  return {
    greet,
    taskDiff,
    noteOverdue,
    notePanel,
    noteFocusStart,
    noteFocusEnd,
    noteReturn,
    noteError,
    noteThinking,
    beginScan,
    stopScan,
    say,
    // 供主进程判断“专注中”，也方便单测。
    isFocusActive: () => focusActive,
  };
}

module.exports = { createCompanion, overdueCount, localDayKey, cleanLine, LINES };
