// 安装、更新与卸载共用的本机路径。
// 用户数据仍在 %APPDATA%\mimoon；大文件与状态放在 %LOCALAPPDATA%\miMoon，避免占用漫游配置。

const path = require('path');
const os = require('os');

// 读取漫游 AppData；环境变量缺失时回退到用户目录。
function roamingAppData() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}

// 读取本地 AppData；环境变量缺失时回退到用户目录。
function localAppData() {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

// 应用用户数据目录，与主进程 app.setPath('userData') 保持一致。
function appDataDir() {
  return path.join(roamingAppData(), 'mimoon');
}

// 数据库与安装标记所在目录。
function userDataDir() {
  return appDataDir();
}

// 安装标记：mode / installDir / version / 快捷方式选择。
function installMarkerPath() {
  return path.join(appDataDir(), 'install.json');
}

// 更新缓存、下载、状态、日志目录。
function localDataDir() {
  return path.join(localAppData(), 'miMoon');
}

function updatesDir() {
  return path.join(localDataDir(), 'updates');
}

function downloadsDir() {
  return path.join(localDataDir(), 'downloads');
}

function stateDir() {
  return path.join(localDataDir(), 'state');
}

// 格式转换的临时工作目录：只存放 PDF 生成用的本地 HTML，用完即删。
function convertWorkDir() {
  return path.join(localDataDir(), 'convert-work');
}

function logsDir() {
  return path.join(localDataDir(), 'logs');
}

function healthPath() {
  return path.join(stateDir(), 'health.json');
}

function applyResultPath() {
  return path.join(stateDir(), 'apply-result.json');
}

function uninstallResultPath() {
  return path.join(stateDir(), 'uninstall-result.json');
}

function updateStatePath() {
  return path.join(stateDir(), 'update.json');
}

module.exports = {
  roamingAppData,
  localAppData,
  appDataDir,
  userDataDir,
  installMarkerPath,
  localDataDir,
  updatesDir,
  downloadsDir,
  stateDir,
  convertWorkDir,
  logsDir,
  healthPath,
  applyResultPath,
  uninstallResultPath,
  updateStatePath,
};
