// 开机自启：读写当前用户的系统登录项，供托盘菜单展示与切换。
// 独立成模块，避免主进程入口继续膨胀；开发态把项目目录作为启动参数。

function createAutoStart({ app, rootDir }) {
  // 生成开机自启所需的登录项参数。
  function loginItemOptions() {
    if (app.isPackaged) {
      return { path: process.execPath, args: [] };
    }
    return {
      path: process.execPath,
      args: [rootDir],
    };
  }

  // 读取系统登录项中的开机自启状态。
  function read() {
    try {
      return Boolean(app.getLoginItemSettings(loginItemOptions()).openAtLogin);
    } catch (error) {
      console.error('read auto start failed', error);
      return false;
    }
  }

  // 写入或取消开机自启。
  function set(enabled) {
    try {
      app.setLoginItemSettings({
        ...loginItemOptions(),
        openAtLogin: Boolean(enabled),
      });
    } catch (error) {
      console.error('set auto start failed', error);
    }
  }

  return { read, set };
}

module.exports = { createAutoStart };
