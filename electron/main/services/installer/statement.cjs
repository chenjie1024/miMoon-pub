// 使用声明：随应用打包，安装时展示并复制到安装目录。

const fs = require('fs');
const path = require('path');

const STATEMENT_FILE = '使用声明.txt';

// 声明文件在 electron/assets/statements.txt，打包后位于 asar 内。
// __dirname 在 asar 中是 electron/main/services/installer，需要向上三层到 electron。
function statementAssetPath() {
  return path.join(__dirname, '..', '..', '..', 'assets', 'statements.txt');
}

// 读取声明文本；失败时返回一句兜底说明，避免安装流程卡死。
function readStatement() {
  try {
    return fs.readFileSync(statementAssetPath(), 'utf8').replace(/^\uFEFF/, '').trim();
  } catch {
    return 'miMoon 使用声明未能加载，请查看安装目录中的许可文件。';
  }
}

// 把声明写入安装目录，文件名保持与旧版本一致。
function writeStatement(installDir, text) {
  const target = path.join(installDir, STATEMENT_FILE);
  fs.writeFileSync(target, `${text || readStatement()}\n`, 'utf8');
  return target;
}

module.exports = {
  STATEMENT_FILE,
  statementAssetPath,
  readStatement,
  writeStatement,
};
