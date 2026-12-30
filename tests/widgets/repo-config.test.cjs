// 在线组件仓库配置测试：URL/OSS 规则、凭据保留、官方别名与对外快照脱敏。
const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../../electron/main/services/widget-repository/config.cjs');

const OFFICIAL = 'https://mimoon.oss-cn-shanghai.aliyuncs.com/widgets/index.json';
const SECRET = 'enc:YWJjZGVmZ2g=';

test('索引地址只接受 HTTPS 且必须以 /index.json 结尾', () => {
  assert.equal(config.sanitizeRepoUrl(OFFICIAL).ok, true);
  assert.equal(config.sanitizeRepoUrl('http://example.com/index.json').ok, false);
  assert.equal(config.sanitizeRepoUrl('https://example.com/other.json').ok, false);
  assert.equal(config.sanitizeRepoUrl('https://example.com/index.json?x=1').ok, false);
  assert.equal(
    config.sanitizeRepoUrl('http://127.0.0.1:4780/repo/index.json', { allowInsecure: true }).ok,
    true
  );
});

test('OSS Endpoint、Bucket 与前缀规则', () => {
  assert.equal(config.sanitizeOssEndpoint('oss-cn-shanghai.aliyuncs.com').ok, true);
  assert.equal(config.sanitizeOssEndpoint('https://oss-cn-shanghai.aliyuncs.com').value, 'oss-cn-shanghai.aliyuncs.com');
  assert.equal(config.sanitizeOssEndpoint('https://oss-cn-shanghai.aliyuncs.com/path').ok, false);
  assert.equal(config.sanitizeOssEndpoint('http://127.0.0.1:4780').ok, false);
  assert.equal(
    config.sanitizeOssEndpoint('http://127.0.0.1:4780', { allowInsecure: true }).ok,
    true
  );
  assert.equal(config.sanitizeBucket('mimoon').ok, true);
  assert.equal(config.sanitizeBucket('b').ok, false);
  assert.equal(config.sanitizePrefix('widgets/plugins').ok, true);
  assert.equal(config.sanitizePrefix('widgets/../x').ok, false);
});

test('个人库配置保留旧 Secret，明确清除时才清空', () => {
  const previous = {
    indexUrl: OFFICIAL,
    publisherId: '11111111-1111-1111-1111-111111111111',
    publisherName: '星晞',
    oss: { endpoint: 'oss-cn-shanghai.aliyuncs.com', bucket: 'mimoon', prefix: 'widgets' },
    accessKeyId: 'AK12345678',
    accessKeyEnc: '',
    accessKeySecretEnc: SECRET,
  };
  const kept = config.sanitizePersonalRepoConfig(
    {
      indexUrl: OFFICIAL,
      publisherName: '星晞',
      ossEndpoint: 'oss-cn-shanghai.aliyuncs.com',
      ossBucket: 'mimoon',
      ossPrefix: 'widgets',
      accessKeyId: 'AK12345678',
    },
    previous
  );
  assert.equal(kept.ok, true, JSON.stringify(kept.errors));
  assert.equal(kept.config.accessKeySecretEnc, SECRET);
  assert.equal(config.hasCredentials(kept.config), true);

  const cleared = config.sanitizePersonalRepoConfig(
    {
      indexUrl: OFFICIAL,
      ossEndpoint: 'oss-cn-shanghai.aliyuncs.com',
      ossBucket: 'mimoon',
      ossPrefix: 'widgets',
      clearCredentials: true,
    },
    previous
  );
  assert.equal(cleared.ok, true, JSON.stringify(cleared.errors));
  assert.equal(cleared.config.accessKeyId, '');
  assert.equal(cleared.config.accessKeySecretEnc, '');
  assert.equal(config.hasCredentials(cleared.config), false);
});

test('读取落库的嵌套 oss 配置不会丢 endpoint/bucket/prefix', () => {
  const saved = {
    indexUrl: OFFICIAL,
    publisherId: '11111111-1111-1111-1111-111111111111',
    publisherName: '星晞',
    oss: { endpoint: 'oss-cn-shanghai.aliyuncs.com', bucket: 'mimoon', prefix: 'widgets' },
    accessKeyId: 'AK12345678',
    accessKeyEnc: '',
    accessKeySecretEnc: SECRET,
  };
  const result = config.sanitizePersonalRepoConfig(saved, config.defaultPersonalRepoConfig());
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.config.oss, saved.oss);
  assert.equal(result.config.accessKeySecretEnc, SECRET);
});

test('更换 AccessKey ID 必须同时提供新 Secret', () => {
  const previous = {
    indexUrl: OFFICIAL,
    publisherId: '11111111-1111-1111-1111-111111111111',
    publisherName: '',
    oss: { endpoint: 'oss-cn-shanghai.aliyuncs.com', bucket: 'mimoon', prefix: 'widgets' },
    accessKeyId: 'AK12345678',
    accessKeyEnc: '',
    accessKeySecretEnc: SECRET,
  };
  const result = config.sanitizePersonalRepoConfig(
    {
      indexUrl: OFFICIAL,
      ossEndpoint: 'oss-cn-shanghai.aliyuncs.com',
      ossBucket: 'mimoon',
      ossPrefix: 'widgets',
      accessKeyId: 'AK87654321',
    },
    previous
  );
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((item) => item.field === 'accessKeySecret'));
});

test('个人库指向官方库时给出 OSS 不一致警告', () => {
  const result = config.sanitizePersonalRepoConfig({
    indexUrl: OFFICIAL,
    ossEndpoint: 'oss-cn-hangzhou.aliyuncs.com',
    ossBucket: 'other-bucket',
    ossPrefix: 'widgets',
    accessKeyId: 'AK12345678',
    accessKeySecretEnc: SECRET,
  });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.warnings.length, 2);
});

test('对外快照不含 Secret，只给掩码与 configured', () => {
  const snapshot = config.publicConfig(
    {
      indexUrl: OFFICIAL,
      publisherId: '11111111-1111-1111-1111-111111111111',
      publisherName: '星晞',
      oss: { endpoint: 'oss-cn-shanghai.aliyuncs.com', bucket: 'mimoon', prefix: 'widgets' },
      accessKeyId: 'AK12345678',
      accessKeyEnc: '',
      accessKeySecretEnc: SECRET,
    },
    { encryptionAvailable: true }
  );
  assert.equal(snapshot.personal.credentialsConfigured, true);
  assert.equal(snapshot.personal.accessKeyIdMasked, 'AK12••••5678');
  assert.equal(Object.prototype.hasOwnProperty.call(snapshot.personal, 'accessKeySecretEnc'), false);
  assert.equal(JSON.stringify(snapshot).includes(SECRET), false);
});
