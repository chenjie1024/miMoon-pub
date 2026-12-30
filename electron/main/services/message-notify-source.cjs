// 系统通知来源：只读 Windows 通知数据库，按通知应用标识匹配消息应用。
// 不读取通知正文；只有应用把新消息投递到 Windows 通知中心时才会命中。
// 飞书/微信大多使用自己的弹窗，因此这里作为任务栏闪动之外的辅助来源。

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const POLL_MS = 10000;

// 通知数据库里可能出现的应用标识片段。
const IDENTIFIERS = {
  feishu: ['feishu', 'lark', 'bytedance'],
  wechat: ['wechat', 'weixin'],
  qq: ['tencent.qq', '\\qq.exe', '/qq.exe', 'qq.exe'],
  dingtalk: ['dingtalk', 'dingding'],
  wecom: ['wxwork', 'wework', 'wecom'],
};

function createNotificationSource({ getApps, onNotify, onStatus } = {}) {
  const local = process.env.LOCALAPPDATA || '';
  const dbPath = local
    ? path.join(local, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
    : '';
  let timer = null;
  let started = false;
  // 已处理到的最大通知 Id；首次轮询只建立基线，不补发历史通知。
  let lastMaxId = null;
  let lastStatus = '';

  // 上报状态，避免每次轮询重复通知渲染层。
  function status(state, detail) {
    const key = `${state}|${detail || ''}`;
    if (key === lastStatus) return;
    lastStatus = key;
    if (typeof onStatus === 'function') onStatus({ state, detail: detail || '' });
  }

  // 根据应用配置生成匹配片段。
  function identifiersFor(app) {
    if (IDENTIFIERS[app.id]) return IDENTIFIERS[app.id];
    const file = String(app.path || '').split(/[\\/]/).pop() || '';
    const stem = file.replace(/\.exe$/i, '').toLowerCase();
    return stem ? [stem, file.toLowerCase()] : [];
  }

  // 把通知的 PrimaryId 匹配到已启用的消息应用。
  function matchApp(primaryId) {
    const text = String(primaryId || '').toLowerCase();
    if (!text) return null;
    for (const app of getApps() || []) {
      if (!app.enabled) continue;
      if (identifiersFor(app).some((token) => token && text.includes(token))) return app;
    }
    return null;
  }

  // 轮询通知库：先比最大 Id，没变化就只做一次索引查找直接返回；
  // 有新增时再按 Id 区间取新到的 toast，避免每轮全表 JOIN。
  function poll() {
    if (!dbPath || !fs.existsSync(dbPath)) {
      status('unavailable', '未找到系统通知数据库');
      return;
    }
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare('SELECT COALESCE(MAX(Id), 0) AS maxId FROM Notification').get();
      const maxId = Number(row && row.maxId) || 0;
      // 首次轮询或数据库被系统重置（Id 变小）时只更新基线，不补发历史通知。
      if (lastMaxId === null || maxId <= lastMaxId) {
        lastMaxId = maxId;
        status('running');
        return;
      }
      const rows = db
        .prepare(
          `SELECT n.Id AS id, h.PrimaryId AS primaryId
             FROM Notification n
             JOIN NotificationHandler h ON h.RecordId = n.HandlerId
            WHERE n.Type = 'toast' AND n.Id > ?`
        )
        .all(lastMaxId);
      lastMaxId = maxId;
      for (const item of rows) {
        const app = matchApp(item.primaryId);
        if (app && typeof onNotify === 'function') {
          onNotify({ appId: app.id, source: 'toast' });
        }
      }
      status('running');
    } catch (error) {
      status('unavailable', '系统通知库暂时不可读');
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // Closing a read-only handle is best effort.
        }
      }
    }
  }

  function start() {
    if (started) return;
    started = true;
    status('starting');
    poll();
    timer = setInterval(poll, POLL_MS);
  }

  function stop() {
    if (!started) return;
    started = false;
    clearInterval(timer);
    timer = null;
    lastMaxId = null;
    status('stopped');
  }

  return { start, stop, poll };
}

module.exports = { createNotificationSource };
