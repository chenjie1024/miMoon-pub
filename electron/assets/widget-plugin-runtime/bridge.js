// miMoon 小组件插件桥：运行在沙箱 iframe 内，只通过 postMessage 与宿主通信。
// 这里不访问父窗口 DOM、不联网、不读 Node；插件只拿到本文件暴露的白名单 API。

(function () {
  if (window.__mimoonPluginBridge) return;
  window.__mimoonPluginBridge = true;

  const RPC_TIMEOUT = 8000;
  const state = {
    token: '',
    init: null,
    chip: null,
    seq: 0,
    pending: new Map(),
    configListeners: [],
    themeListeners: [],
    dataListeners: [],
    readyListeners: [],
    readyResolve: null,
  };
  const readyPromise = new Promise((resolve) => {
    state.readyResolve = resolve;
  });

  function safeCall(listener, value) {
    try {
      listener(value);
    } catch (error) {
      console.error('[miMoon plugin] listener failed', error);
    }
  }

  function clone(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return null;
    }
  }

  function post(message) {
    try {
      window.parent.postMessage(message, '*');
    } catch (error) {
      console.error('[miMoon plugin] postMessage failed', error);
    }
  }

  // 宿主 RPC：config / storage 都由父窗口转交主进程校验。
  function call(method, params) {
    if (!state.token) return Promise.reject(new Error('miMoon 插件尚未初始化'));
    const requestId = ++state.seq;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        state.pending.delete(requestId);
        reject(new Error('插件宿主响应超时'));
      }, RPC_TIMEOUT);
      state.pending.set(requestId, { resolve, reject, timer });
      post({
        type: 'mimoon:rpc',
        token: state.token,
        method,
        params: params || {},
        requestId,
      });
    });
  }

  function applyTheme(theme) {
    const resolved = theme && theme.resolved === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    for (const listener of state.themeListeners.slice()) {
      safeCall(listener, { ...(theme || {}), resolved });
    }
  }

  function normalizeChip(chip) {
    const source = chip && typeof chip === 'object' ? chip : {};
    const text = String(source.text == null ? '' : source.text)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16);
    const label = String(source.label == null ? '' : source.label)
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 48);
    return { text: text || '--', label: label || text || '' };
  }

  const api = {
    get ready() {
      return readyPromise;
    },
    get instance() {
      return state.init ? { ...state.init.instance } : null;
    },
    get theme() {
      return state.init && state.init.theme ? { ...state.init.theme } : null;
    },
    getConfig() {
      return state.init ? clone(state.init.config) || {} : {};
    },
    setConfig(patch) {
      const value = patch && typeof patch === 'object' ? clone(patch) || {} : {};
      return call('config.set', { patch: value });
    },
    onConfigChange(callback) {
      if (typeof callback === 'function') state.configListeners.push(callback);
      return () => {
        state.configListeners = state.configListeners.filter((item) => item !== callback);
      };
    },
    onThemeChange(callback) {
      if (typeof callback === 'function') state.themeListeners.push(callback);
      return () => {
        state.themeListeners = state.themeListeners.filter((item) => item !== callback);
      };
    },
    // storage 写入后宿主会广播完整数据对象；各 surface 用这个回调实时同步。
    onDataChange(callback) {
      if (typeof callback === 'function') state.dataListeners.push(callback);
      return () => {
        state.dataListeners = state.dataListeners.filter((item) => item !== callback);
      };
    },
    onReady(callback) {
      if (typeof callback !== 'function') return () => {};
      if (state.init) {
        window.queueMicrotask(() => safeCall(callback));
      } else {
        state.readyListeners.push(callback);
      }
      return () => {
        state.readyListeners = state.readyListeners.filter((item) => item !== callback);
      };
    },
    storage: {
      get(key) {
        return call('storage.get', { key: String(key == null ? '' : key) });
      },
      set(key, value) {
        return call('storage.set', {
          key: String(key == null ? '' : key),
          value,
        });
      },
      remove(key) {
        return call('storage.remove', { key: String(key == null ? '' : key) });
      },
      onChange(callback) {
        return api.onDataChange(callback);
      },
    },
    setChip(chip) {
      state.chip = normalizeChip(chip);
      if (state.token) {
        post({ type: 'mimoon:chip', token: state.token, chip: state.chip });
      }
    },
    log(...args) {
      console.log('[miMoon plugin]', ...args);
    },
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'mimoon:init') {
      const token = String(data.token || '');
      if (!token) return;
      if (state.token && state.token !== token) return;
      state.token = token;
      state.init = {
        instance: data.instance && typeof data.instance === 'object' ? data.instance : {},
        config: data.config && typeof data.config === 'object' ? clone(data.config) || {} : {},
        theme: data.theme && typeof data.theme === 'object' ? { ...data.theme } : {},
        hostVersion: Number(data.hostVersion) || 1,
      };
      applyTheme(state.init.theme);
      if (state.readyResolve) {
        state.readyResolve();
        state.readyResolve = null;
      }
      const listeners = state.readyListeners.splice(0);
      for (const listener of listeners) safeCall(listener);
      post({ type: 'mimoon:ready', token: state.token });
      if (state.chip) {
        post({ type: 'mimoon:chip', token: state.token, chip: state.chip });
      }
      document.dispatchEvent(new CustomEvent('mimoon:ready'));
      return;
    }
    if (!state.token || data.token !== state.token) return;
    if (data.type === 'mimoon:config') {
      if (!state.init) return;
      state.init.config = data.config && typeof data.config === 'object' ? clone(data.config) || {} : {};
      for (const listener of state.configListeners.slice()) {
        safeCall(listener, clone(state.init.config) || {});
      }
      return;
    }
    if (data.type === 'mimoon:theme') {
      if (!state.init) return;
      state.init.theme = data.theme && typeof data.theme === 'object' ? { ...data.theme } : {};
      applyTheme(state.init.theme);
      return;
    }
    if (data.type === 'mimoon:data') {
      const payload = data.data && typeof data.data === 'object' ? clone(data.data) || {} : {};
      for (const listener of state.dataListeners.slice()) {
        safeCall(listener, payload);
      }
      return;
    }
    if (data.type === 'mimoon:rpc-result') {
      const entry = state.pending.get(data.requestId);
      if (!entry) return;
      state.pending.delete(data.requestId);
      window.clearTimeout(entry.timer);
      if (data.ok) entry.resolve(data.result);
      else entry.reject(new Error(String(data.error || '插件请求失败')));
    }
  });

  window.mimoonWidget = api;
})();
