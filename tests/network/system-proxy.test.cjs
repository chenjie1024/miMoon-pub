// Windows 当前用户系统代理：注册表输出解析、快照/应用/恢复命令与备份匹配。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  INTERNET_SETTINGS_KEY,
  parseRegistryOutput,
  createSystemProxyAdapter,
  isBackupApplied,
} = require('../../electron/main/services/network/system-proxy.cjs');

test('解析 reg query 的 REG_DWORD / REG_SZ 值并忽略无关键', () => {
  const text = [
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x1',
    '    ProxyServer    REG_SZ    127.0.0.1:7890',
    '    ProxyOverride    REG_SZ    localhost;127.*;<local>',
    '    User-Agent    REG_SZ    something',
    '    AutoDetect    REG_DWORD    0x0',
  ].join('\r\n');
  const parsed = parseRegistryOutput(text);
  assert.deepEqual(Object.keys(parsed).sort(), ['ProxyEnable', 'ProxyOverride', 'ProxyServer']);
  assert.equal(parsed.ProxyEnable.value, '1');
  assert.equal(parsed.ProxyEnable.type, 'DWORD');
  assert.equal(parsed.ProxyServer.value, '127.0.0.1:7890');
  assert.equal(parsed.ProxyOverride.value, 'localhost;127.*;<local>');
  assert.deepEqual(parseRegistryOutput('garbage'), {});
});

test('系统代理适配器写入三项值、刷新 WinINet，并能按快照恢复或删除不存在值', () => {
  const calls = [];
  let refreshes = 0;
  const runner = (args) => {
    calls.push(args);
    return '';
  };
  const adapter = createSystemProxyAdapter({ runner, refresh: () => (refreshes += 1), platform: 'win32' });
  assert.equal(adapter.platform, 'win32');

  const empty = adapter.snapshot();
  assert.equal(empty.ProxyEnable.value, '');
  assert.equal(empty.ProxyEnable.exists, false);
  assert.equal(empty.ProxyServer.type, 'SZ');

  calls.length = 0;
  adapter.applyProxy(7890, 'localhost;127.*');
  assert.equal(refreshes, 1);
  assert.deepEqual(calls[0], ['add', INTERNET_SETTINGS_KEY, '/v', 'ProxyEnable', '/t', 'REG_DWORD', '/d', '1', '/f']);
  assert.ok(calls[1].includes('ProxyServer'));
  assert.ok(calls[1].includes('REG_SZ'));
  assert.ok(calls[1].includes('127.0.0.1:7890'));
  assert.ok(calls[2].includes('localhost;127.*'));

  calls.length = 0;
  const backup = {
    ProxyEnable: { exists: true, type: 'DWORD', value: '0' },
    ProxyServer: { exists: true, type: 'SZ', value: 'corp:8080' },
    ProxyOverride: { exists: false, type: 'SZ', value: '' },
  };
  adapter.restoreProxy(backup);
  assert.deepEqual(calls[0].slice(0, 3), ['add', INTERNET_SETTINGS_KEY, '/v']);
  assert.equal(calls[0].includes('ProxyEnable'), true);
  assert.equal(calls[0].includes('0'), true);
  assert.equal(calls[2][0], 'delete');
  assert.equal(calls[2].includes('ProxyOverride'), true);
  assert.equal(refreshes, 2);

  calls.length = 0;
  adapter.restoreProxy({ ProxyEnable: backup.ProxyEnable, ProxyServer: backup.ProxyServer });
  assert.equal(calls.length, 2);
  assert.equal(calls.some((call) => call.includes('ProxyOverride')), false);
  assert.equal(refreshes, 3);
});

test('注册表读取失败不能当成三项都不存在', () => {
  const adapter = createSystemProxyAdapter({ runner() { throw new Error('无法读取'); } });
  assert.throws(() => adapter.snapshot(), /无法读取/);
});

test('恢复时仅忽略已不存在的值，删除被拒绝会报告错误', () => {
  let current = '    ProxyServer    REG_SZ    127.0.0.1:7890';
  const adapter = createSystemProxyAdapter({
    runner([action]) {
      if (action === 'delete') throw new Error('删除失败');
      return current;
    },
    refresh() {},
  });
  const restore = () => adapter.restoreProxy({ ProxyServer: { exists: false } });
  assert.throws(restore, /删除失败/);
  current = '';
  assert.doesNotThrow(restore);
});

test('只有 ProxyEnable=1 且 ProxyServer 等于 applied 时才认为备份仍由本应用应用', () => {
  const backup = {
    applied: { ProxyEnable: 1, ProxyServer: '127.0.0.1:7890', ProxyOverride: 'localhost' },
  };
  const applied = {
    ProxyEnable: { value: '1' },
    ProxyServer: { value: '127.0.0.1:7890' },
  };
  assert.equal(isBackupApplied(backup, applied), true);
  assert.equal(isBackupApplied(backup, { ...applied, ProxyServer: { value: '127.0.0.1:7891' } }), false);
  assert.equal(isBackupApplied(backup, { ...applied, ProxyEnable: { value: '0' } }), false);
  assert.equal(isBackupApplied(null, applied), false);
  assert.equal(isBackupApplied({ applied: backup.applied }, null), false);
});
