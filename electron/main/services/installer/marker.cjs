// 安装标记：记录当前是安装版还是便携版、安装目录与版本。
// 标记放在 %APPDATA%\mimoon\install.json；卸载与更新都以它为准。

const fs = require('fs');
const path = require('path');

const MODES = ['installed'];

// 将任意输入清洗成可持久化的安装标记。
function sanitizeMarker(input) {
  if (!input || typeof input !== 'object') return null;
  const mode = MODES.includes(input.mode) ? input.mode : null;
  const installDir = typeof input.installDir === 'string' ? path.resolve(input.installDir) : '';
  if (!mode || !installDir) return null;
  const shortcuts = input.shortcuts && typeof input.shortcuts === 'object' ? input.shortcuts : {};
  return {
    mode,
    installDir,
    version: typeof input.version === 'string' ? input.version : '',
    installedAt: typeof input.installedAt === 'string' ? input.installedAt : '',
    statementAcceptedAt:
      typeof input.statementAcceptedAt === 'string' ? input.statementAcceptedAt : '',
    shortcuts: {
      desktop: Boolean(shortcuts.desktop),
      startMenu: Boolean(shortcuts.startMenu),
    },
  };
}

// 读取安装标记；文件不存在或损坏时返回 null。
function readMarker(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return sanitizeMarker(JSON.parse(raw));
  } catch {
    return null;
  }
}

// 原子写入安装标记，避免中途断电留下半个文件。
function writeMarker(filePath, marker) {
  const value = sanitizeMarker(marker);
  if (!value) throw new Error('invalid install marker');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(temporary, filePath);
  return value;
}

// 删除安装标记。
function removeMarker(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // 文件不存在时无需处理。
  }
}

module.exports = {
  MODES,
  sanitizeMarker,
  readMarker,
  writeMarker,
  removeMarker,
};
