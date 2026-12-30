// 凭据编解码测试：enc/plain 往返、密文形状校验与解密失败回空。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  sanitizeSecretBlob,
  createSecretCodec,
} = require('../../electron/main/services/secret-codec.cjs');

function fakeSafeStorage(available) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (value) => Buffer.from(`encrypted:${value}`, 'utf8'),
    decryptString: (buffer) => {
      const text = buffer.toString('utf8');
      if (!text.startsWith('encrypted:')) throw new Error('bad ciphertext');
      return text.slice('encrypted:'.length);
    },
  };
}

test('密文形状只接受 enc/plain 前缀与 base64 长度范围', () => {
  assert.equal(sanitizeSecretBlob('enc:YWJjZGVmZ2g='), 'enc:YWJjZGVmZ2g=');
  assert.equal(sanitizeSecretBlob('plain:YWJjZGVmZ2g='), 'plain:YWJjZGVmZ2g=');
  assert.equal(sanitizeSecretBlob('nope:YWJjZGVmZ2g='), '');
  assert.equal(sanitizeSecretBlob('enc:short'), '');
  assert.equal(sanitizeSecretBlob(null), '');
});

test('系统加密可用时走 enc 并可以解密回原文', () => {
  const codec = createSecretCodec(fakeSafeStorage(true));
  assert.equal(codec.available(), true);
  const blob = codec.encrypt('secret123');
  assert.match(blob, /^enc:/);
  assert.equal(codec.decrypt(blob), 'secret123');
});

test('系统加密不可用时退化为 plain base64', () => {
  const codec = createSecretCodec(fakeSafeStorage(false));
  assert.equal(codec.available(), false);
  const blob = codec.encrypt('secret123');
  assert.match(blob, /^plain:/);
  assert.equal(codec.decrypt(blob), 'secret123');
});

test('空值与坏密文回空，不抛异常', () => {
  const codec = createSecretCodec(fakeSafeStorage(true));
  assert.equal(codec.encrypt(''), '');
  assert.equal(codec.decrypt(''), '');
  assert.equal(codec.decrypt('enc:not-base64'), '');
  assert.equal(codec.decrypt('plain:%%%'), '');
});
