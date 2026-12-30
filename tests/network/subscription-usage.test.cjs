const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSubscriptionUsage, describeUsage } = require('../../electron/main/services/network/subscription-usage.cjs');

function usage(value, header = 'Subscription-Userinfo') {
  return describeUsage(parseSubscriptionUsage(new Headers({ [header]: value })));
}

test('解析大小写、空白、非整数用量、到期秒数和对象存储响应头，超额时余额归零', () => {
  const result = usage(' download = 10.5; Upload=2.1; TOTAL=50; expire=1800801383; other=1 ');
  assert.equal(result.used, 12);
  assert.equal(result.remaining, 38);
  assert.equal(result.expire, 1800801383);
  assert.ok(result.checkedAt > 0);
  assert.equal(usage('upload=10;download=2;total=8', 'x-amz-meta-subscription-userinfo').remaining, 0);
});

test('缺失、格式错误和不确定配额不显示为零余额', () => {
  assert.equal(parseSubscriptionUsage(new Headers()), null);
  assert.equal(usage('other=10; expire=0; upload=-1; total=no'), null);
  assert.equal(usage('upload=2;download=3;total=0').remaining, null);
  assert.equal(usage('upload=2;total=10').remaining, null);
  assert.equal(usage('upload=0; download=0; total=10').remaining, 10);
});
