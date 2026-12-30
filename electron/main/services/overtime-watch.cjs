// 牛马倒计时：定时检查自动上岛与下班 10 分钟后的加班关心通知。

const overtime = require('../../../src/shared/overtime-countdown.js');

// 返回本地 YYYY-MM-DD，用于按天去重。
function localDateKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
    value.getDate()
  ).padStart(2, '0')}`;
}

// 创建倒计时巡检服务；回调返回 true 表示动作已完成，可标记当天不再重复。
function createOvertimeWatch({
  getWidgets,
  getOnlineState,
  getClock,
  onAutoIsland,
  onAutoIslandOff,
  onCare,
  now = () => Date.now(),
  intervalMs = 15000,
  logger = console,
}) {
  let timer = null;
  let currentDay = '';
  const autoIslandDone = new Set();
  const autoOffDone = new Set();
  const careDone = new Set();

  function tick() {
    const current = new Date(now());
    const day = localDateKey(current);
    if (day !== currentDay) {
      currentDay = day;
      autoIslandDone.clear();
      autoOffDone.clear();
      careDone.clear();
    }

    const widgets = (getWidgets() || []).filter(
      (widget) => widget && widget.type === 'overtime-countdown'
    );
    for (const widget of widgets) {
      const config = overtime.sanitizeConfig(widget.config);
      // 弹性到岗记录决定今天的实际下班时间；读取失败时退回标准时间。
      let clockAt = null;
      try {
        clockAt = getClock ? getClock(widget, current) : null;
      } catch (error) {
        logger.error('overtime clock read failed', error);
        clockAt = null;
      }
      const times = overtime.workTimes(config, current, clockAt);
      // key 带上实际下班时间，弹性/配置变化后不会沿用旧的一天状态。
      const endKey = times.end.getTime();
      const autoKey = `${widget.id}:${day}:${endKey}:${times.config.islandLeadMinutes}`;
      if (
        times.config.islandLeadMinutes > 0 &&
        overtime.autoIslandDue(times.config, current, clockAt) &&
        !autoIslandDone.has(autoKey)
      ) {
        try {
          if (onAutoIsland && onAutoIsland(widget, times.config)) {
            autoIslandDone.add(autoKey);
          }
        } catch (error) {
          logger.error('overtime auto island failed', error);
        }
      }

      // 自动上岛的倒计时归零（实际下班时间）后自动下岛；手动开启（lead=0）不处理。
      const autoOffKey = `${widget.id}:${day}:${endKey}:off`;
      if (
        times.config.islandLeadMinutes > 0 &&
        widget.onIsland &&
        current.getTime() >= times.end.getTime() &&
        !autoOffDone.has(autoOffKey)
      ) {
        try {
          if (onAutoIslandOff && onAutoIslandOff(widget, times.config)) {
            autoOffDone.add(autoOffKey);
          }
        } catch (error) {
          logger.error('overtime auto island off failed', error);
        }
      }

      // 开启弹性到岗但当天还没有检测到首次活动时，实际下班时间未知；
      // 不能拿标准下班时间提前弹关心，等记录出现后再按顺延时间判断。
      if (times.config.flexMinutes > 0 && clockAt == null) continue;
      const careKey = `${widget.id}:${day}:${endKey}`;
      if (careDone.has(careKey)) continue;
      if (!overtime.careDue(times.config, current, clockAt)) continue;
      let online = false;
      try {
        online = Boolean(getOnlineState && getOnlineState());
      } catch (error) {
        logger.error('overtime online state failed', error);
        online = false;
      }
      if (!online) continue;
      try {
        if (onCare && onCare(widget, times.config)) {
          careDone.add(careKey);
        }
      } catch (error) {
        logger.error('overtime care notice failed', error);
      }
    }
  }

  return {
    start() {
      if (timer) return;
      tick();
      timer = setInterval(tick, Math.max(1000, Number(intervalMs) || 15000));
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
    // 组件配置修改后清掉该组件的当天状态，让新设置可以重新判断。
    reset(widgetId) {
      const prefix = `${String(widgetId || '')}:`;
      for (const key of [...autoIslandDone]) {
        if (key.startsWith(prefix)) autoIslandDone.delete(key);
      }
      for (const key of [...autoOffDone]) {
        if (key.startsWith(prefix)) autoOffDone.delete(key);
      }
      for (const key of [...careDone]) {
        if (key.startsWith(prefix)) careDone.delete(key);
      }
    },
    snapshot() {
      return {
        autoIslandDone: [...autoIslandDone],
        autoOffDone: [...autoOffDone],
        careDone: [...careDone],
      };
    },
  };
}

module.exports = { createOvertimeWatch, localDateKey };
