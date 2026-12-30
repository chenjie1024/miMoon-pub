// 消息应用匹配：任务栏闪动只按进程名/路径匹配启用的应用，不读取窗口内容。

const test = require('node:test');
const assert = require('node:assert/strict');

const { matchFlash, samePath, normalizePath } = require('../electron/main/services/message-apps.cjs');

test('预置应用按进程名或 exe 文件名匹配，禁用后不提醒', () => {
  const feishu = { id: 'feishu', path: '', enabled: true, custom: false };
  assert.equal(matchFlash(feishu, { name: 'Feishu', path: 'C:\\Apps\\Feishu.exe' }), true);
  assert.equal(matchFlash(feishu, { name: 'feishu-helper', path: 'C:\\Apps\\FeishuHelper.exe' }), false);
  assert.equal(
    matchFlash({ ...feishu, enabled: false }, { name: 'Feishu', path: 'C:\\Apps\\Feishu.exe' }),
    false
  );
  assert.equal(
    matchFlash({ id: 'wechat', path: '', enabled: true, custom: false }, { name: 'Weixin', path: '' }),
    true
  );

  assert.equal(
    matchFlash({ id: 'qq', path: '', enabled: true, custom: false }, { name: 'QQ', path: '' }),
    true
  );
});

test('自定义应用按完整路径或同名 exe 匹配', () => {
  const custom = {
    id: 'custom-slack',
    path: 'C:\\Apps\\Slack\\slack.exe',
    enabled: true,
    custom: true,
  };
  assert.equal(
    matchFlash(custom, { name: 'slack', path: 'C:\\Apps\\Slack\\slack.exe' }),
    true
  );
  assert.equal(
    matchFlash(custom, { name: 'slack', path: 'D:\\Other\\slack.exe' }),
    true
  );
  assert.equal(
    matchFlash(custom, { name: 'chrome', path: 'C:\\Apps\\Chrome\\chrome.exe' }),
    false
  );
});

test('路径比较忽略大小写、引号和长路径前缀', () => {
  assert.equal(samePath('"C:\\Apps\\Feishu.exe"', 'c:/apps/feishu.exe'), true);
  assert.equal(samePath('\\\\?\\C:\\Apps\\Feishu.exe', 'C:\\Apps\\Feishu.exe'), true);
  assert.equal(normalizePath('C:\\Apps\\Feishu.exe'), 'c:\\apps\\feishu.exe');
});
