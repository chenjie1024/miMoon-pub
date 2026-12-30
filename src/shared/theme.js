// 主题工具：解析并应用 light/dark/system。

(function () {
  const query = window.matchMedia('(prefers-color-scheme: dark)');

  // 将主题配置解析为 light 或 dark。
  function resolve(theme) {
    if (theme === 'system') return query.matches ? 'dark' : 'light';
    return theme === 'dark' ? 'dark' : 'light';
  }

  // 把解析后的主题应用到文档根节点。
  function apply(theme) {
    document.documentElement.dataset.theme = resolve(theme);
  }

  // 订阅系统主题变化。
  function onSystemChange(callback) {
    const handler = () => callback();
    query.addEventListener('change', handler);
    return () => query.removeEventListener('change', handler);
  }

  window.MiTheme = { resolve, apply, onSystemChange };
})();
