// 窗口安全加固：所有自绘系统窗口共用。
// 禁止新窗口、页面跳转与内嵌 webview，只加载本地 index.html 与插件协议页面。

function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  // 插件 iframe 只允许停留在 mimoon-plugin；主页面允许 file:// 首次加载与刷新。
  // 父页面 CSP 的 frame-src 也只会放行 mimoon-plugin:，这里是第二道保险。
  win.webContents.on('will-frame-navigate', (event, url) => {
    const target = String(url || (event && event.url) || '');
    if (target.startsWith('mimoon-plugin:')) return;
    if (target.startsWith('file:') && (!event || event.isMainFrame !== false)) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
  });
}

module.exports = { harden };
