// 小组件插件宿主：在沙箱 iframe 里加载用户 HTML，通过 postMessage 提供白名单 API。
// 所有配置读写都回到主进程校验；插件拿不到 Node、父窗口 DOM 或网络。

(function () {
  const { computed, onBeforeUnmount, onMounted, ref, watch } = Vue;

  const SURFACE_LABELS = {
    board: '看板',
    island: '上岛',
    compact: '简约窗口',
    screen: '上屏',
  };
  const READY_TIMEOUT = 4000;

  function plain(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch {
      return {};
    }
  }

  function randomToken() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  const WidgetPluginSurface = {
    props: {
      widget: { type: Object, required: true },
      plugin: { type: Object, default: null },
      surface: { type: String, default: 'board' },
      theme: { type: String, default: 'light' },
      lazy: { type: Boolean, default: false },
      height: { type: Number, default: 0 },
      // 在线预览：配置与私有数据只留在组件内存，不写主进程数据库。
      preview: { type: Boolean, default: false },
    },
    emits: ['chip'],
    template: `
      <div
        ref="rootEl"
        class="wps"
        :class="'wps--' + surface"
        :style="rootStyle"
      >
        <iframe
          v-if="shouldMount && src"
          ref="frameEl"
          :key="frameKey"
          class="wps-frame"
          :src="src"
          sandbox="allow-scripts"
          referrerpolicy="no-referrer"
          @load="onFrameLoad"
        ></iframe>
        <div v-else-if="!src" class="wps-missing">
          <b class="wps-missing-title">缺少{{ surfaceLabel }}视图</b>
          <span class="wps-missing-text">
            {{ plugin ? plugin.name : widget.type }} 没有声明 entries.{{ surface }}。
          </span>
        </div>
        <div v-else class="wps-loading">
          <span class="wps-loading-dot" aria-hidden="true"></span>
          正在加载插件…
        </div>
        <div v-if="error" class="wps-error">
          <b class="wps-error-title">插件未响应</b>
          <span class="wps-error-text">{{ error }}</span>
          <button class="wps-retry" type="button" @click="reload">重载</button>
        </div>
      </div>
    `,
    setup(props, { emit }) {
      const api = window.mimoon;
      const rootEl = ref(null);
      const frameEl = ref(null);
      const shouldMount = ref(false);
      const ready = ref(false);
      const error = ref('');
      const frameKey = ref(0);
      let token = '';
      let readyTimer = 0;
      let observer = null;
      let latestData = null;
      let dataUnwatch = null;
      // 预览模式的内存配置/数据：关闭弹层即丢弃，不进入 SQLite。
      let previewConfig = plain(props.widget.config || {});
      const previewData = Object.create(null);

      const src = computed(() => {
        const entries = props.plugin && props.plugin.entries;
        return entries && entries[props.surface] ? entries[props.surface] : '';
      });
      const surfaceLabel = computed(() => SURFACE_LABELS[props.surface] || props.surface);
      const rootStyle = computed(() => {
        if (props.height > 0 && props.surface === 'board') return { height: props.height + 'px' };
        return {};
      });

      function post(message) {
        const frame = frameEl.value;
        if (!frame || !frame.contentWindow) return;
        try {
          frame.contentWindow.postMessage(message, '*');
        } catch (messageError) {
          console.error('post message to widget plugin failed', messageError);
        }
      }

      function sendInit() {
        if (!props.plugin) {
          error.value = '插件未安装或加载失败。';
          return;
        }
        if (!token) token = randomToken();
        error.value = '';
        ready.value = false;
        clearTimeout(readyTimer);
        readyTimer = window.setTimeout(() => {
          if (ready.value) return;
          error.value = '插件在 4 秒内没有响应，可能是脚本报错或入口文件缺失。';
        }, READY_TIMEOUT);
        post({
          type: 'mimoon:init',
          token,
          instance: {
            id: props.widget.id,
            pluginId: props.plugin.id,
            surface: props.surface,
          },
          config: plain(props.preview ? previewConfig : props.widget.config || {}),
          theme: { mode: props.theme, resolved: props.theme },
          hostVersion: 1,
        });
      }

      function onFrameLoad() {
        ready.value = false;
        sendInit();
      }

      function sendConfig() {
        if (!ready.value) return;
        post({
          type: 'mimoon:config',
          token,
          config: plain(props.preview ? previewConfig : props.widget.config || {}),
        });
      }

      function sendTheme() {
        if (!ready.value) return;
        post({
          type: 'mimoon:theme',
          token,
          theme: { mode: props.theme, resolved: props.theme },
        });
      }

      function sendData() {
        if (!ready.value || latestData == null) return;
        post({
          type: 'mimoon:data',
          token,
          data: plain(latestData),
        });
      }

      // 主进程在插件 storage 写入后广播；只接收自己实例的数据。
      function onPluginData(payload) {
        if (props.preview) return;
        if (!payload || payload.id !== props.widget.id) return;
        latestData = payload.data && typeof payload.data === 'object' ? payload.data : {};
        sendData();
      }

      // 插件 RPC：只允许配置与私有 KV，全部经主进程再校验一次。
      async function handleRpc(data) {
        const requestId = data.requestId;
        try {
          const method = String(data.method || '');
          const params = data.params && typeof data.params === 'object' ? data.params : {};
          // 预览：只改内存，不调用主进程，也不广播到其他 surface。
          if (props.preview) {
            if (method === 'config.set') {
              const patch = plain(params.patch || {});
              previewConfig = { ...previewConfig, ...patch };
              post({
                type: 'mimoon:rpc-result',
                token,
                requestId,
                ok: true,
                result: plain(previewConfig),
              });
              post({ type: 'mimoon:config', token, config: plain(previewConfig) });
              return;
            }
            if (method === 'storage.get') {
              const key = String(params.key || '');
              post({
                type: 'mimoon:rpc-result',
                token,
                requestId,
                ok: true,
                result: Object.prototype.hasOwnProperty.call(previewData, key)
                  ? plain(previewData[key])
                  : null,
              });
              return;
            }
            if (method === 'storage.set') {
              const key = String(params.key || '');
              previewData[key] = plain(params.value);
              if (JSON.stringify(previewData).length > 256 * 1024) {
                delete previewData[key];
                throw new Error('预览数据超过 256KB');
              }
              post({ type: 'mimoon:rpc-result', token, requestId, ok: true, result: true });
              post({ type: 'mimoon:data', token, data: plain(previewData) });
              return;
            }
            if (method === 'storage.remove') {
              delete previewData[String(params.key || '')];
              post({ type: 'mimoon:rpc-result', token, requestId, ok: true, result: true });
              post({ type: 'mimoon:data', token, data: plain(previewData) });
              return;
            }
            throw new Error(`预览模式不支持：${method}`);
          }
          if (method === 'config.set') {
            const next = { ...plain(props.widget.config || {}), ...plain(params.patch || {}) };
            const result = await api.updateWidget(props.widget.id, next);
            if (!result || result.error) throw new Error(result && result.error ? result.error : '保存配置失败');
            post({
              type: 'mimoon:rpc-result',
              token,
              requestId,
              ok: true,
              result: plain(result.widget && result.widget.config ? result.widget.config : next),
            });
            return;
          }
          if (method === 'storage.get') {
            const result = await api.getWidgetPluginData(props.widget.id);
            if (!result || !result.ok) throw new Error(result && result.error ? result.error : '读取数据失败');
            const key = String(params.key || '');
            const value = result.data && Object.prototype.hasOwnProperty.call(result.data, key)
              ? result.data[key]
              : null;
            post({ type: 'mimoon:rpc-result', token, requestId, ok: true, result: value });
            return;
          }
          if (method === 'storage.set') {
            const result = await api.setWidgetPluginData(
              props.widget.id,
              String(params.key || ''),
              params.value
            );
            if (!result || !result.ok) throw new Error(result && result.error ? result.error : '保存数据失败');
            post({ type: 'mimoon:rpc-result', token, requestId, ok: true, result: true });
            return;
          }
          if (method === 'storage.remove') {
            const result = await api.removeWidgetPluginData(
              props.widget.id,
              String(params.key || '')
            );
            if (!result || !result.ok) throw new Error(result && result.error ? result.error : '删除数据失败');
            post({ type: 'mimoon:rpc-result', token, requestId, ok: true, result: true });
            return;
          }
          throw new Error(`不支持的插件请求：${method}`);
        } catch (rpcError) {
          post({
            type: 'mimoon:rpc-result',
            token,
            requestId: data.requestId,
            ok: false,
            error: String((rpcError && rpcError.message) || rpcError || '插件请求失败'),
          });
        }
      }

      function onWindowMessage(event) {
        const frame = frameEl.value;
        if (!frame || event.source !== frame.contentWindow) return;
        const data = event.data;
        if (!data || typeof data !== 'object' || data.token !== token) return;
        if (data.type === 'mimoon:ready') {
          clearTimeout(readyTimer);
          ready.value = true;
          error.value = '';
          sendConfig();
          sendTheme();
          sendData();
          return;
        }
        if (data.type === 'mimoon:chip') {
          emit('chip', { id: props.widget.id, chip: data.chip });
          return;
        }
        if (data.type === 'mimoon:rpc') {
          handleRpc(data).catch((rpcError) => {
            console.error('widget plugin rpc failed', rpcError);
          });
        }
      }

      function reload() {
        clearTimeout(readyTimer);
        ready.value = false;
        error.value = '';
        token = randomToken();
        frameKey.value += 1;
        if (!shouldMount.value) shouldMount.value = true;
      }

      watch(
        () => props.widget.config,
        () => {
          if (!props.preview) sendConfig();
        },
        { deep: true }
      );
      watch(
        () => props.theme,
        () => sendTheme()
      );
      watch(src, () => {
        error.value = '';
        if (src.value) reload();
      });

      onMounted(() => {
        window.addEventListener('message', onWindowMessage);
        if (api && typeof api.onWidgetPluginData === 'function') {
          dataUnwatch = api.onWidgetPluginData(onPluginData);
        }
        if (!props.lazy || typeof IntersectionObserver !== 'function') {
          shouldMount.value = true;
          return;
        }
        observer = new IntersectionObserver(
          (entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            shouldMount.value = true;
            if (observer) observer.disconnect();
            observer = null;
          },
          { rootMargin: '120px' }
        );
        if (rootEl.value) observer.observe(rootEl.value);
      });

      onBeforeUnmount(() => {
        window.removeEventListener('message', onWindowMessage);
        clearTimeout(readyTimer);
        if (typeof dataUnwatch === 'function') dataUnwatch();
        dataUnwatch = null;
        if (observer) observer.disconnect();
        observer = null;
      });

      return {
        rootEl,
        frameEl,
        shouldMount,
        error,
        frameKey,
        src,
        surfaceLabel,
        rootStyle,
        onFrameLoad,
        reload,
      };
    },
  };

  window.MiWidgetPluginSurface = WidgetPluginSurface;
})();
