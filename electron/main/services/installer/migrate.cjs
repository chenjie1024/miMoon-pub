// 旧版 NSIS 安装的检测与清理。
// 只在本次安装成功后清理，失败时保留旧安装，避免用户既丢了旧版又没装上新版。

const fs = require('fs');
const path = require('path');
const { isSamePath } = require('./target.cjs');
const registry = require('./registry.cjs');

// 列出目录里旧安装器留下的 Uninstall*.exe。
function uninstallerFiles(targetDir) {
  try {
    return fs
      .readdirSync(targetDir)
      .filter((name) => /^Uninstall.*\.exe$/i.test(name))
      .map((name) => path.join(targetDir, name));
  } catch {
    return [];
  }
}

// 检测旧版 NSIS 安装：旧卸载器文件或旧卸载注册表项。
function detectLegacy(targetDir) {
  const files = uninstallerFiles(targetDir);
  const entries = registry.findLegacyEntries();
  const relevant = entries.filter(
    (entry) => !entry.installDir || isSamePath(entry.installDir, targetDir)
  );
  return {
    found: files.length > 0 || entries.length > 0,
    version: relevant[0] ? relevant[0].version : entries[0] ? entries[0].version : '',
    files,
    entries,
    relevantEntries: relevant,
  };
}

// 清理旧安装器留下的文件与注册表项；返回清理结果，失败不抛错。
function cleanupLegacy(targetDir, legacy) {
  const result = { files: 0, keys: 0, failed: [] };
  const files = (legacy && legacy.files) || uninstallerFiles(targetDir);
  for (const file of files) {
    try {
      fs.unlinkSync(file);
      result.files += 1;
    } catch {
      result.failed.push(file);
    }
  }
  const entries = (legacy && legacy.entries) || registry.findLegacyEntries();
  for (const entry of entries) {
    if (!entry || !entry.key) continue;
    if (registry.removeKey(entry.key)) result.keys += 1;
    else result.failed.push(entry.key);
  }
  return result;
}

module.exports = {
  detectLegacy,
  cleanupLegacy,
};
