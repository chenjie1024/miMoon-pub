// 消息设置：5 个预置应用始终存在，自定义应用限 5 个，路径与开关在主进程侧清洗。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSettingsStore } = require('../electron/main/services/settings-store.cjs');

test('消息应用默认包含 5 个预置项，自定义应用最多 5 个且路径必须是绝对路径', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-message-settings-'));
  const file = path.join(dir, 'mimoon.db');
  try {
    const store = createSettingsStore(file, path.join(dir, 'settings.json'));
    const defaults = store.load();
    assert.equal(defaults.messageEnabled, true);
    assert.equal(defaults.messageMaxBalls, 5);
    assert.deepEqual(
      defaults.messageApps.map((app) => app.id),
      ['feishu', 'wechat', 'qq', 'dingtalk', 'wecom']
    );
    assert.ok(defaults.messageApps.every((app) => app.enabled && !app.custom));

    const custom = (index) => ({
      id: `custom-${index}`,
      name: `应用${index}`,
      path: `C:\\Apps\\App${index}.exe`,
      enabled: true,
      custom: true,
    });
    const next = store.set({
      ...defaults,
      messageEnabled: false,
      messageMaxBalls: 99,
      messageApps: [
        {
          id: 'feishu',
          name: '被改掉的名字',
          path: 'C:\\Apps\\Feishu.exe',
          enabled: false,
          custom: false,
        },
        { id: 'custom-0', name: '相对路径', path: 'Apps\\Bad.exe', custom: true },
        ...Array.from({ length: 7 }, (_, index) => custom(index + 1)),
        { id: 'custom-1', name: '重复项', path: 'C:\\Other\\X.exe', custom: true },
      ],
    });

    assert.equal(next.messageEnabled, false);
    assert.equal(next.messageMaxBalls, 5);
    assert.equal(next.messageApps.length, 10);
    assert.equal(next.messageApps[0].id, 'feishu');
    assert.equal(next.messageApps[0].name, '飞书');
    assert.equal(next.messageApps[0].path, 'C:\\Apps\\Feishu.exe');
    assert.equal(next.messageApps[0].enabled, false);
    const customApps = next.messageApps.filter((app) => app.custom);
    assert.equal(customApps.length, 5);
    assert.equal(customApps[0].id, 'custom-0');
    assert.equal(customApps[0].path, '');
    assert.equal(customApps.find((app) => app.id === 'custom-1').path, 'C:\\Apps\\App1.exe');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
