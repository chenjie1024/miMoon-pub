// 凭据编解码：把 safeStorage 加密与密文形状校验集中到一处。
// 不直接 require electron，便于 node:test 注入假的 safeStorage 做单测。

const SECRET_BLOB = /^(enc|plain):[A-Za-z0-9+/=]{8,2048}$/;

// 只接受本模块自己生成的密文形状；非法值一律回空，避免坏配置卡死。
function sanitizeSecretBlob(value) {
  const text = String(value == null ? '' : value).trim();
  return SECRET_BLOB.test(text) ? text : '';
}

// 创建编解码器；safeStorage 可以是 electron.safeStorage，也可以是测试替身。
function createSecretCodec(safeStorage) {
  function available() {
    if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function') return false;
    try {
      return safeStorage.isEncryptionAvailable() === true;
    } catch {
      return false;
    }
  }

  // 加密失败或系统加密不可用时退化为 plain: + base64，与翻译凭据保持一致。
  function encrypt(value) {
    const text = String(value == null ? '' : value);
    if (!text) return '';
    if (available()) {
      try {
        return 'enc:' + safeStorage.encryptString(text).toString('base64');
      } catch {
        // 落到 plain 分支，至少保证功能可用。
      }
    }
    return 'plain:' + Buffer.from(text, 'utf8').toString('base64');
  }

  // 解密失败返回空串；调用方按“未配置凭据”处理。
  function decrypt(blob) {
    const text = String(blob == null ? '' : blob);
    if (!text) return '';
    try {
      if (text.startsWith('enc:')) {
        return safeStorage.decryptString(Buffer.from(text.slice(4), 'base64'));
      }
      if (text.startsWith('plain:')) {
        return Buffer.from(text.slice(6), 'base64').toString('utf8');
      }
    } catch {
      return '';
    }
    return '';
  }

  return { available, encrypt, decrypt };
}

module.exports = {
  SECRET_BLOB,
  sanitizeSecretBlob,
  createSecretCodec,
};
