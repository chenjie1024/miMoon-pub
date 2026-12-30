// 示例插件逻辑：所有 surface 共用一份；通过 mimoonWidget 读取配置、保存计数、更新胶囊。
(function () {
  const api = window.mimoonWidget;
  if (!api) return;

  let config = {};
  let count = 0;
  let surface = 'board';

  function byRole(role) {
    return document.querySelector('[data-role="' + role + '"]');
  }

  function render() {
    document.body.dataset.tone = config.tone === 'happy' ? 'happy' : 'calm';
    const title = byRole('title');
    if (title) title.textContent = config.title || '今天的心情';
    const countEl = byRole('count');
    if (countEl) countEl.textContent = String(count);
    const hint = byRole('hint');
    if (hint) {
      hint.textContent =
        config.remind === false
          ? '提醒已关闭，数字只在本机记录。'
          : '每点一次 +1，数字保存在本机 SQLite。';
    }
    if (surface === 'island') {
      api.setChip({
        text: String(count),
        label: (config.title || '今天的心情') + '：' + count,
      });
    }
  }

  async function save() {
    await api.storage.set('count', count);
    render();
  }

  async function start() {
    const instance = api.instance || {};
    surface = instance.surface || 'board';
    config = api.getConfig() || {};
    // 其他 surface 写入 storage 后，主进程会广播完整数据；先注册再读初值，避免漏掉。
    api.onDataChange((data) => {
      const next = Number(data && data.count);
      count = Number.isFinite(next) ? Math.max(0, Math.round(next)) : 0;
      render();
    });
    const stored = await api.storage.get('count');
    count = Number.isFinite(Number(stored)) ? Math.max(0, Math.round(Number(stored))) : 0;
    render();
    document.addEventListener('click', (event) => {
      const button =
        event.target && typeof event.target.closest === 'function'
          ? event.target.closest('[data-action]')
          : null;
      if (!button) return;
      const action = button.getAttribute('data-action');
      if (action === 'inc') count += 1;
      else if (action === 'dec') count = Math.max(0, count - 1);
      else if (action === 'reset') count = 0;
      else return;
      save().catch((error) => console.error('[hello-widget] save failed', error));
    });
  }

  api.onReady(() => {
    start().catch((error) => console.error('[hello-widget] start failed', error));
  });
  api.onConfigChange((next) => {
    config = next || {};
    render();
  });
})();
