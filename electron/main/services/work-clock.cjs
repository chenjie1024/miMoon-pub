// 弹性到岗时钟：从系统空闲时间推断当天首次使用电脑的时刻，
// 按组件写入 widget_flex_clocks，供口粮计时器与牛马倒计时顺延上下班时间。

const salary = require('../../../src/shared/salary-timer.js');
const overtime = require('../../../src/shared/overtime-countdown.js');

const CHECK_INTERVAL_MS = 20000;
const ACTIVE_IDLE_SECONDS = 60;
const FLEX_TYPES = new Set(['salary-timer', 'overtime-countdown']);
const FLEX_LABELS = {
  'salary-timer': '口粮计时器',
  'overtime-countdown': '牛马倒计时',
};

// 按组件类型清洗配置；没有弹性设置或休息日时返回 null。
function configFor(widget, current) {
  if (!widget || !FLEX_TYPES.has(widget.type)) return null;
  if (widget.type === 'salary-timer') {
    const config = salary.sanitizeConfig(widget.config);
    if (!config.flexMinutes) return null;
    // 休息日不记录，避免「今天休息」时留下当天到岗时间。
    if (!salary.isWorkday(current, config)) return null;
    return config;
  }
  const config = overtime.sanitizeConfig(widget.config);
  return config.flexMinutes ? config : null;
}

// 创建弹性到岗时钟服务。
function createWorkClock({
  getWidgets,
  getFlexClock,
  setFlexClock,
  getIdleSeconds = () => 0,
  now = () => Date.now(),
  intervalMs = CHECK_INTERVAL_MS,
  onRecorded = null,
  logger = console,
}) {
  let timer = null;

  // 记录某个组件当天首次活动时刻；失败只记日志，不打断其他组件。
  function record(widget, day, at) {
    try {
      const result = setFlexClock(widget.id, day, at);
      if (!result || !result.ok) {
        if (result && result.error) {
          logger.error('work clock write failed', result.error);
        }
        return false;
      }
    } catch (error) {
      logger.error('work clock write failed', error);
      return false;
    }
    if (onRecorded) {
      try {
        onRecorded(widget, at);
      } catch (error) {
        logger.error('work clock notify failed', error);
      }
    }
    return true;
  }

  // 读取某一时刻可手工微调的组件；休息日与未开弹性的组件由 configFor 过滤。
  function manualWidgets(current) {
    const widgets = (getWidgets && getWidgets()) || [];
    return widgets.filter((widget) => configFor(widget, current));
  }

  // 手工微调当天到岗时刻：口粮计时器与牛马倒计时写入同一时刻，
  // 未开启弹性到岗（或口粮计时器今天休息）的组件跳过，避免写入不参与计算的记录。
  function writeManualClock(atInput, nowInput = now()) {
    const at = Math.round(Number(atInput));
    const current = nowInput instanceof Date ? nowInput : new Date(nowInput);
    const atDate = new Date(at);
    if (!Number.isFinite(at) || at <= 0 || Number.isNaN(atDate.getTime())) {
      return { ok: false, error: 'at' };
    }
    // 只允许改今天：旧窗口或跨天操作不能把历史记录改掉。
    const day = salary.dateKey(current);
    if (salary.dateKey(atDate) !== day) return { ok: false, error: 'day' };

    let targets = [];
    try {
      targets = manualWidgets(current);
    } catch (error) {
      logger.error('work clock widgets failed', error);
      return { ok: false, error: 'widgets' };
    }
    if (!targets.length) return { ok: false, error: 'flex' };

    for (const widget of targets) {
      try {
        const result = setFlexClock(widget.id, day, at);
        if (!result || !result.ok) {
          if (result && result.error) logger.error('work clock write failed', result.error);
          return { ok: false, error: 'write' };
        }
      } catch (error) {
        logger.error('work clock write failed', error);
        return { ok: false, error: 'write' };
      }
    }
    // 复用自动记录的广播路径，让看板、灵动岛与加班巡检立即看到新时刻。
    if (onRecorded) {
      try {
        onRecorded(targets[targets.length - 1], at);
      } catch (error) {
        logger.error('work clock notify failed', error);
      }
    }
    return { ok: true, day, written: targets.length };
  }

  // 返回今天可被手工微调的组件摘要，供“看一看”判断打卡联动是否可用。
  function manualTargets(nowInput = now()) {
    let current = null;
    try {
      current = nowInput instanceof Date ? nowInput : new Date(nowInput);
      if (Number.isNaN(current.getTime())) return [];
      return manualWidgets(current).map((widget) => ({
        id: widget.id,
        type: widget.type,
        name: FLEX_LABELS[widget.type] || widget.type,
      }));
    } catch (error) {
      logger.error('work clock targets failed', error);
      return [];
    }
  }

  // 巡检一次：当天还没有记录、人刚在电脑前时写入首次活动时刻。
  // options.ignoreIdle 用于应用启动：打开软件本身就是一次用户活动，
  // 不能因为启动前刚锁屏/刚唤醒时空闲时间偏大就漏掉这次到岗。
  function tick(options = {}) {
    let current;
    try {
      current = new Date(now());
    } catch (error) {
      logger.error('work clock now failed', error);
      return;
    }
    const day = salary.dateKey(current);
    let widgets = [];
    try {
      widgets = (getWidgets && getWidgets()) || [];
    } catch (error) {
      logger.error('work clock widgets failed', error);
      return;
    }

    for (const widget of widgets) {
      const config = configFor(widget, current);
      if (!config) continue;

      let existing = null;
      try {
        existing = getFlexClock(widget.id, day);
      } catch (error) {
        logger.error('work clock read failed', error);
        continue;
      }
      if (existing != null) continue;

      const work = salary.normalizeWorkSettings(config);
      const start = new Date(
        current.getFullYear(),
        current.getMonth(),
        current.getDate(),
        Math.floor(work.startMinutes / 60),
        work.startMinutes % 60,
        0,
        0
      );
      const end = new Date(
        current.getFullYear(),
        current.getMonth(),
        current.getDate(),
        Math.floor(work.endMinutes / 60),
        work.endMinutes % 60,
        0,
        0
      );
      // 还没到上班时间：继续保持标准时间，等窗口开始后再检测。
      if (current.getTime() < start.getTime()) continue;

      let idle = null;
      try {
        idle = Number(getIdleSeconds());
      } catch (error) {
        idle = null;
      }
      if (!Number.isFinite(idle) || idle < 0) continue;
      if (!options.ignoreIdle && idle > ACTIVE_IDLE_SECONDS) continue;

      // 用空闲秒数回推真正开始用电脑的时刻，并夹到上班时间之后。
      const candidate = current.getTime() - idle * 1000;
      const at = Math.max(start.getTime(), Math.min(current.getTime(), candidate));
      // 下班后才第一次活动不再补记到岗：否则会把「下班后打开软件」
      // 误当成迟到，反而顺延出一个已经过期的下班时间。
      if (at >= end.getTime()) continue;
      record(widget, day, at);
    }
  }

  return {
    start() {
      if (timer) return;
      // 启动时的第一次巡检忽略空闲阈值；之后的巡检仍要求刚刚有键鼠活动。
      tick({ ignoreIdle: true });
      timer = setInterval(tick, Math.max(1000, Number(intervalMs) || CHECK_INTERVAL_MS));
      if (timer && typeof timer.unref === 'function') timer.unref();
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    },
    checkNow() {
      tick();
    },
    // 手工微调今天的到岗时刻：口粮计时器与牛马倒计时写同一时刻。
    setManualClock(atInput, nowInput) {
      return writeManualClock(atInput, nowInput);
    },
    manualTargets,
    // 读取某个组件当天的弹性到岗时刻；跨天、无记录或读取失败都返回 null。
    clockAtFor(widget, dayInput) {
      if (!widget || !FLEX_TYPES.has(widget.type)) return null;
      const date = dayInput instanceof Date ? dayInput : new Date(dayInput || now());
      try {
        const at = Number(getFlexClock(widget.id, salary.dateKey(date)));
        return Number.isFinite(at) && at > 0 ? Math.round(at) : null;
      } catch (error) {
        logger.error('work clock read failed', error);
        return null;
      }
    },
    // 测试与排查用：当前巡检参数。
    snapshot() {
      return { intervalMs, activeIdleSeconds: ACTIVE_IDLE_SECONDS, running: Boolean(timer) };
    },
  };
}

module.exports = { createWorkClock, CHECK_INTERVAL_MS, ACTIVE_IDLE_SECONDS };
