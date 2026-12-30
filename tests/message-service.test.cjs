// 消息中心：任务栏闪动 → 一个应用一个球；新应用排到最左，最多 5 个。

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

const originalLoad = Module._load;
let flashHandler = null;
let notifyHandler = null;

const watcherMock = {
  startMessageWatcher({ onFlash, onStatus }) {
    flashHandler = onFlash;
    if (onStatus) onStatus({ state: 'running', detail: '' });
    return {
      stop() {
        flashHandler = null;
      },
    };
  },
};

const notifyMock = {
  createNotificationSource({ onNotify }) {
    notifyHandler = onNotify;
    return { start() {}, stop() {} };
  },
};

Module._load = function (request, parent, isMain) {
  if (
    parent &&
    /message-service\.cjs$/.test(parent.filename) &&
    request === './message-watcher.cjs'
  ) {
    return watcherMock;
  }
  if (
    parent &&
    /message-service\.cjs$/.test(parent.filename) &&
    request === './message-notify-source.cjs'
  ) {
    return notifyMock;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { createMessageService } = require('../electron/main/services/message-service.cjs');
Module._load = originalLoad;

const presets = [
  ['feishu', '飞书'],
  ['wechat', '微信'],
  ['qq', 'QQ'],
  ['dingtalk', '钉钉'],
  ['wecom', '企业微信'],
].map(([id, name]) => ({ id, name, path: '', enabled: true, custom: false }));

test('同一应用合并、新应用排到最左、最多保留 5 个', () => {
  const now = Date.now;
  let clock = 100000;
  Date.now = () => clock;
  try {
    const settings = {
      messageEnabled: true,
      messageMaxBalls: 5,
      messageApps: presets.slice(),
    };
    const snapshots = [];
    const events = [];
    const service = createMessageService({
      getSettings: () => settings,
      onActive: (active) => snapshots.push(active),
      onStatus: () => {},
      onEvent: (event) => events.push(event),
    });
    service.start();
    assert.ok(flashHandler);

    flashHandler({ name: 'Feishu', path: 'C:\\Apps\\Feishu.exe' });
    clock += 1000;
    flashHandler({ name: 'Weixin', path: 'C:\\Apps\\Weixin.exe' });
    clock += 1000;
    flashHandler({ name: 'Feishu', path: 'C:\\Apps\\Feishu.exe' });
    assert.deepEqual(service.getActive().map((item) => item.id), ['wechat', 'feishu']);
    assert.equal(events[events.length - 1].kind, 'repeat');
    assert.equal(events[0].kind, 'new');

    for (const name of ['QQ', 'DingTalk', 'WXWork', 'Safari']) {
      clock += 1000;
      flashHandler({ name, path: `C:\\Apps\\${name}.exe` });
    }
    assert.deepEqual(service.getActive().map((item) => item.id), [
      'wecom',
      'dingtalk',
      'qq',
      'wechat',
      'feishu',
    ]);
    assert.equal(service.getActive().length, 5);
    assert.ok(snapshots.length > 0);
    service.stop();
    assert.equal(service.getActive().length, 0);
  } finally {
    Date.now = now;
  }
});

test('禁用的应用不提醒，关闭消息总开关后不再接收', () => {
  const settings = {
    messageEnabled: true,
    messageMaxBalls: 5,
    messageApps: presets.map((app) =>
      app.id === 'wechat' ? { ...app, enabled: false } : { ...app }
    ),
  };
  const service = createMessageService({
    getSettings: () => settings,
    onActive: () => {},
    onStatus: () => {},
    onEvent: () => {},
  });
  service.start();
  flashHandler({ name: 'Weixin', path: 'C:\\Apps\\Weixin.exe' });
  assert.equal(service.getActive().length, 0);

  settings.messageEnabled = false;
  service.update();
  // 关闭总开关后监听源会被停止；即使收到残留事件也不应再产生消息球。
  if (flashHandler) flashHandler({ name: 'Feishu', path: 'C:\\Apps\\Feishu.exe' });
  assert.equal(service.getActive().length, 0);
  service.stop();
});

test('系统通知来源复用同一套活动列表', () => {
  const now = Date.now;
  let clock = 200000;
  Date.now = () => clock;
  try {
    const settings = {
      messageEnabled: true,
      messageMaxBalls: 5,
      messageApps: presets.slice(),
    };
    const service = createMessageService({
      getSettings: () => settings,
      onActive: () => {},
      onStatus: () => {},
      onEvent: () => {},
    });
    service.start();
    assert.ok(notifyHandler);
    notifyHandler({ appId: 'qq', source: 'toast' });
    assert.deepEqual(service.getActive().map((item) => item.id), ['qq']);
    clock += 1000;
    settings.messageApps = settings.messageApps.map((app) =>
      app.id === 'qq' ? { ...app, enabled: false } : app
    );
    service.update();
    assert.equal(service.getActive().length, 0);
    service.stop();
  } finally {
    Date.now = now;
  }
});
