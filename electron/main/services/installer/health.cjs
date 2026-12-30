// 启动健康标记：安装/更新完成后，新版本启动时写一个短期标记，
// 安装器与更新脚本据此判断“新版真的能起来”，失败则回滚。

const fs = require('fs');
const path = require('path');
const { healthPath } = require('../runtime/paths.cjs');

// 写入健康标记；失败不影响应用启动。
function writeHealth(version, extra = {}) {
  try {
    const file = healthPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    const payload = {
      version: String(version || ''),
      at: new Date().toISOString(),
      ...extra,
    };
    fs.writeFileSync(temporary, `${JSON.stringify(payload)}\n`, 'utf8');
    fs.renameSync(temporary, file);
    return true;
  } catch {
    return false;
  }
}

// 读取健康标记。
function readHealth() {
  try {
    return JSON.parse(fs.readFileSync(healthPath(), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

// 删除健康标记，避免安装器读到上一次启动的旧记录。
function clearHealth() {
  try {
    fs.unlinkSync(healthPath());
  } catch {
    // 文件不存在时无需处理。
  }
}

// 等待指定版本写出健康标记；超时返回 null。
function waitForHealth(version, timeoutMs = 25000) {
  const expected = String(version || '');
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tick = () => {
      const health = readHealth();
      if (health && health.version === expected) {
        resolve(health);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(null);
        return;
      }
      setTimeout(tick, 250);
    };
    tick();
  });
}

module.exports = {
  writeHealth,
  readHealth,
  clearHealth,
  waitForHealth,
};
