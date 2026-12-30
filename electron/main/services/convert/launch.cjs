// 右键菜单/命令行启动参数解析：从 argv 中提取 --convert 文件与开发态 --user-data。
// 单独成模块便于单元测试，不依赖 Electron。

const fs = require('fs');
const path = require('path');

// 取 --convert 后面的文件路径，直到遇到下一个 -- 参数。
// Explorer 多选时通常每个文件启动一次进程，这里也接受一次传入多个路径。
function extractConvertPaths(argv) {
  const list = Array.isArray(argv) ? argv : [];
  const paths = [];
  let collecting = false;
  for (const raw of list) {
    const arg = String(raw == null ? '' : raw);
    if (arg === '--convert') {
      collecting = true;
      continue;
    }
    if (!collecting) continue;
    if (arg.startsWith('--')) {
      collecting = false;
      continue;
    }
    if (arg) paths.push(arg);
  }
  if (paths.length) return paths;

  // Electron 的 second-instance 会把开关与位置参数重排：
  // 例如 [exe, '--user-data', '--convert', '--allow-...', appDir, dataDir, file]。
  // 此时无法按 --convert 的相邻位置取路径，退化为“只保留存在的绝对文件路径”。
  if (!list.includes('--convert')) return paths;
  const first = String(list[0] == null ? '' : list[0]);
  const skip = new Set();
  if (first) skip.add(path.resolve(first));
  skip.add(path.resolve(process.execPath));
  const seen = new Set();
  for (const raw of list) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text || text.startsWith('--') || !path.isAbsolute(text)) continue;
    const resolved = path.resolve(text);
    if (skip.has(resolved) || seen.has(resolved)) continue;
    try {
      if (!fs.statSync(resolved).isFile()) continue;
    } catch {
      continue;
    }
    seen.add(resolved);
    paths.push(resolved);
  }
  return paths;
}

// 开发态专用：--user-data <绝对路径> 或 --user-data=<绝对路径>。
// 打包版不会调用；调用方必须再次检查 app.isPackaged。
function parseUserDataArg(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (let index = 0; index < list.length; index += 1) {
    const arg = String(list[index] == null ? '' : list[index]);
    let value = '';
    if (arg === '--user-data') value = String(list[index + 1] == null ? '' : list[index + 1]);
    else if (arg.startsWith('--user-data=')) value = arg.slice('--user-data='.length);
    if (!value) continue;
    const resolved = value.trim();
    if (!resolved || resolved.includes('\u0000') || !path.isAbsolute(resolved)) return '';
    return path.resolve(resolved);
  }
  return '';
}

module.exports = {
  extractConvertPaths,
  parseUserDataArg,
};
