// 关心预算：把“逾期积压 / 连续工作 / 任务清零 / 周五傍晚 / 月底 / 深夜 / 日程临近”
// 变成克制的关心球——每小时最多 1 条、每天最多 6 条，同一事件只说一次。
//
// 服务只做判断，不碰窗口：交付通过注入的 showNotice；说过什么写进 care_marks。

const { dayKey } = require('./water-store.cjs');

const TICK_MS = 60 * 1000;
const CARE_MAX_PER_DAY = 6;
const CARE_GAP_MS = 60 * 60 * 1000;
const IDLE_BREAK_SECONDS = 300;
const STRETCH_MS = 2 * 60 * 60 * 1000;
const EVENT_LEAD_MINUTES = 15;
const OVERDUE_MIN = 2;

// 把 HH:MM 转成当天分钟数。
function parseClock(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// 读取单条日程的提前量；旧日程缺字段沿用 15 分钟，null 表示关闭提醒。
function eventLeadMinutes(entry) {
  const value = entry && entry.remindBeforeMinutes;
  if (value === null) return -1;
  if (value == null || value === '') return EVENT_LEAD_MINUTES;
  const minutes = Number(value);
  if (!Number.isFinite(minutes)) return EVENT_LEAD_MINUTES;
  return Math.max(0, Math.min(1440, Math.round(minutes)));
}

function clampText(value, max) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function daysInMonth(date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

// 今天之前、还没完成也没大功告成的任务。
function overdueTasks(tasks, day) {
  return tasks.filter(
    (task) =>
      task &&
      !task.deletedAt &&
      !task.hiddenAt &&
      !task.finalizedAt &&
      task.status !== 'done' &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(task.due || '')) &&
      String(task.due) < day
  );
}

function dueTodayTasks(tasks, day) {
  return tasks.filter(
    (task) =>
      task &&
      !task.deletedAt &&
      !task.hiddenAt &&
      !task.finalizedAt &&
      task.status !== 'done' &&
      String(task.due || '') === day
  );
}

// 还没结束的任务（不含完成列与大功告成）。
function runningTasks(tasks) {
  return tasks.filter(
    (task) =>
      task &&
      !task.deletedAt &&
      !task.hiddenAt &&
      !task.finalizedAt &&
      task.status !== 'done'
  );
}

function createCareService(options = {}) {
  const store = options.store || null;
  const getSettings =
    typeof options.getSettings === 'function' ? options.getSettings : () => ({});
  const getBoard = typeof options.getBoard === 'function' ? options.getBoard : () => ({});
  const getCalendar =
    typeof options.getCalendar === 'function' ? options.getCalendar : () => ({});
  const getIdleSeconds =
    typeof options.getIdleSeconds === 'function' ? options.getIdleSeconds : () => 0;
  const isFocus = typeof options.isFocus === 'function' ? options.isFocus : () => false;
  const isFullscreen =
    typeof options.isFullscreen === 'function' ? options.isFullscreen : () => false;
  const isLocked = typeof options.isLocked === 'function' ? options.isLocked : () => false;
  const isMeeting = typeof options.isMeeting === 'function' ? options.isMeeting : () => false;
  const showNotice =
    typeof options.showNotice === 'function' ? options.showNotice : () => false;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const setIntervalImpl =
    typeof options.setInterval === 'function' ? options.setInterval : setInterval;
  const clearIntervalImpl =
    typeof options.clearInterval === 'function' ? options.clearInterval : clearInterval;

  let timer = null;
  let activeSince = 0;
  let dayCache = '';
  let marks = [];
  let markKeys = new Set();

  function refreshMarks(day) {
    if (!store) {
      marks = [];
      markKeys = new Set();
      return;
    }
    if (day !== dayCache) {
      dayCache = day;
      activeSince = 0;
    }
    try {
      marks = store.getToday(day) || [];
    } catch (error) {
      console.error('read care marks failed', error);
      marks = [];
    }
    markKeys = new Set(marks.map((row) => row.key));
  }

  // 记录“已经说过”；写入失败不影响本次交付。
  function remember(key, at, day, kind) {
    if (!store) return;
    try {
      store.mark(key, at, day, kind);
    } catch (error) {
      console.error('save care mark failed', error);
    }
    markKeys.add(key);
  }

  // 连续活动计时：空闲 5 分钟以上视为休息，清零。
  function sampleActivity(at) {
    let idle = 0;
    try {
      idle = Number(getIdleSeconds()) || 0;
    } catch {
      idle = 0;
    }
    if (idle >= IDLE_BREAK_SECONDS) {
      activeSince = 0;
      return;
    }
    if (!activeSince) activeSince = at - idle * 1000;
  }

  // 今天最近一条还没开始、且进入自身提前提醒窗口的日程。
  function nextEvent(entries, date) {
    const today = dayKey(date);
    const minuteNow = date.getHours() * 60 + date.getMinutes();
    const candidates = entries
      .filter(
        (entry) =>
          entry &&
          entry.kind === 'event' &&
          entry.day === today &&
          !entry.done &&
          String(entry.title || '').trim() &&
          parseClock(entry.start) != null &&
          eventLeadMinutes(entry) >= 0
      )
      .map((entry) => ({
        entry,
        start: parseClock(entry.start),
        lead: eventLeadMinutes(entry),
      }))
      .sort((left, right) => left.start - right.start);
    for (const candidate of candidates) {
      const diff = candidate.start - minuteNow;
      if (diff >= 0 && diff <= candidate.lead) {
        return { ...candidate, diff };
      }
    }
    return null;
  }

  function careBudget() {
    const careMarks = marks.filter((row) => row.kind !== 'event');
    if (careMarks.length >= CARE_MAX_PER_DAY) return { ok: false, reason: 'day' };
    const lastAt = careMarks.reduce((max, row) => Math.max(max, Number(row.at) || 0), 0);
    if (lastAt && now() - lastAt < CARE_GAP_MS) return { ok: false, reason: 'hour' };
    return { ok: true, reason: '', count: careMarks.length, lastAt };
  }

  // 按优先级列出今天还能说的关心；每条带唯一 key 与文案。
  function buildCandidates(context) {
    const list = [];
    const { date, day, hour, minute, weekday, tasks, settings } = context;
    const overdue = overdueTasks(tasks, day);
    if (hour >= 9 && hour < 21 && overdue.length >= OVERDUE_MIN) {
      list.push({
        key: 'overdue',
        message: `有 ${overdue.length} 件事过期了，挑一件先做？`,
      });
    }

    const dueToday = dueTodayTasks(tasks, day);
    if (hour >= 9 && hour < 21 && dueToday.length) {
      const first = [...dueToday].sort((left, right) =>
        String(left.dueTime || '').localeCompare(String(right.dueTime || ''))
      )[0];
      const firstText = [first.dueTime, clampText(first.title, 16)].filter(Boolean).join(' ');
      list.push({
        key: 'due-today',
        message: `今天有 ${dueToday.length} 件事到期${firstText ? '：' + firstText : ''}。`,
      });
    }

    // 久坐提醒开着时不再重复“连续两小时”，避免两条通知挨在一起。
    if (
      settings.noticeSedentaryEnabled === false &&
      hour >= 9 &&
      hour < 22 &&
      activeSince &&
      context.at - activeSince >= STRETCH_MS &&
      !isFocus()
    ) {
      list.push({ key: 'stretch', message: '连着两小时了，起来走两步。' });
    }

    const live = tasks.filter((task) => task && !task.deletedAt && !task.hiddenAt);
    const completedToday = tasks.some((task) => {
      const stamp = Number((task && (task.completedAt || task.finalizedAt)) || 0);
      return stamp > 0 && dayKey(new Date(stamp)) === day;
    });
    if (hour >= 9 && hour < 23 && live.length && !runningTasks(tasks).length && completedToday) {
      list.push({ key: 'cleared', message: '今天的任务清空了，收工吧。' });
    }

    if (weekday === 5 && minute >= 17 * 60 + 30 && minute < 19 * 60) {
      list.push({ key: 'friday', message: '周五了，手上的事能留到下周一吗？' });
    }

    if (date.getDate() >= daysInMonth(date) - 2 && hour >= 18) {
      list.push({ key: 'month-end', message: '月底了，别忘了收尾。' });
    }

    if (hour >= 23 || hour < 3) {
      list.push({ key: 'late', message: '很晚了，还在忙吗？' });
    }
    return list;
  }

  // 每次检查：日程提醒优先，其次才是预算内的关心。
  function check() {
    const at = now();
    const date = new Date(at);
    const day = dayKey(date);
    const settings = getSettings() || {};
    if (isLocked()) return { delivered: '', reason: 'locked' };
    refreshMarks(day);
    sampleActivity(at);

    const calendar = getCalendar() || {};
    const entries = Array.isArray(calendar.entries) ? calendar.entries : [];
    const event = nextEvent(entries, date);
    if (event) {
      const key = `event-${event.entry.id}-${event.entry.day}-${event.entry.start}`;
      if (!markKeys.has(key)) {
        const minutes = event.diff;
        const title = clampText(event.entry.title, 18);
        const message = minutes <= 0 ? `${event.entry.start} ${title}，现在开始。` : `${event.entry.start} ${title}，${minutes} 分钟后开始。`;
        const shown = showNotice({
          id: `care-${key}-${at}`,
          type: 'schedule',
          message,
          autoDismissMs: 0,
          noticeSide: 'left',
          urgent: true,
        });
        if (shown) {
          remember(key, at, day, 'event');
          return { delivered: key, kind: 'event', reason: '' };
        }
        return { delivered: '', reason: 'notice-busy' };
      }
    }

    // 关闭「关心预算」只停普通关心；日程提醒是功能提醒，继续工作。
    if (settings.careEnabled === false) {
      return { delivered: '', reason: 'disabled' };
    }

    // 专注、全屏、会议里不弹普通关心；日程提醒不受影响。
    if (isFocus() || isFullscreen() || isMeeting()) {
      return { delivered: '', reason: 'quiet' };
    }

    const budget = careBudget();
    if (!budget.ok) return { delivered: '', reason: `budget-${budget.reason}` };

    const board = getBoard() || {};
    const tasks = Array.isArray(board.tasks) ? board.tasks : [];
    const candidates = buildCandidates({
      at,
      date,
      day,
      hour: date.getHours(),
      minute: date.getHours() * 60 + date.getMinutes(),
      weekday: date.getDay(),
      tasks,
      settings,
    });
    for (const candidate of candidates) {
      if (markKeys.has(candidate.key)) continue;
      const shown = showNotice({
        id: `care-${candidate.key}-${at}`,
        type: 'care',
        message: candidate.message,
        autoDismissMs: 0,
        noticeSide: 'left',
      });
      if (shown) {
        remember(candidate.key, at, day, 'care');
        return { delivered: candidate.key, kind: 'care', reason: '' };
      }
      return { delivered: '', reason: 'notice-busy' };
    }
    return { delivered: '', reason: 'none' };
  }

  function start() {
    if (timer) return;
    timer = setIntervalImpl(check, TICK_MS);
  }

  function stop() {
    if (!timer) return;
    clearIntervalImpl(timer);
    timer = null;
  }

  // 供设置页/调试查看：今天的关心预算使用情况。
  function getState() {
    const at = now();
    const day = dayKey(new Date(at));
    refreshMarks(day);
    const careMarks = marks.filter((row) => row.kind !== 'event');
    return {
      day,
      count: careMarks.length,
      maxPerDay: CARE_MAX_PER_DAY,
      lastAt: careMarks.reduce((max, row) => Math.max(max, Number(row.at) || 0), 0),
      activeSince,
    };
  }

  return {
    start,
    stop,
    check,
    getState,
    // 供测试与主进程读取。
    get activeSince() {
      return activeSince;
    },
  };
}

module.exports = {
  createCareService,
  overdueTasks,
  dueTodayTasks,
  runningTasks,
  parseClock,
  CARE_MAX_PER_DAY,
  CARE_GAP_MS,
  EVENT_LEAD_MINUTES,
  eventLeadMinutes,
};
