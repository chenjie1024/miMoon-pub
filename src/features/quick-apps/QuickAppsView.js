// 快捷应用桌面窗口：宿主标题栏 + 大文件夹网格。
// 窗口可缩放、置顶可切换；尺寸和位置由主进程保存。

(function () {
  const { computed, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const QuickAppsView = {
    components: { QuickAppsGrid: window.MiQuickAppsGrid },
    template: `
      <div class="qa-window-stage" :class="'theme-' + theme">
        <div class="qa-window">
          <header class="qa-window-bar">
            <span class="qa-grip" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
            <span class="qa-window-mark" v-html="launcherIcon" aria-hidden="true"></span>
            <div class="qa-window-title">
              <b>快捷应用</b>
              <span v-if="payload.widget">{{ folderCount }} 个目录 · {{ appCount }} 个应用</span>
            </div>
            <div class="qa-window-actions">
              <button
                type="button"
                class="qa-win-btn"
                :class="{ active: payload.topmost }"
                :title="payload.topmost ? '取消置顶' : '窗口置顶'"
                :aria-pressed="payload.topmost"
                @click="toggleTopmost"
              >
                <span v-html="topmostIcon"></span>
              </button>
              <button type="button" class="qa-win-btn" title="编辑快捷应用" @click="openConfig">
                <span v-html="settingsIcon"></span>
              </button>
              <button type="button" class="qa-win-btn close" title="关闭" @click="closeWindow">×</button>
            </div>
          </header>

          <quick-apps-grid
            v-if="payload.widget"
            :widget="payload.widget"
            @open-app="openApp"
          ></quick-apps-grid>
          <div v-else class="qa-window-empty">
            <span v-html="launcherIcon"></span>
            <b>快捷应用不可用</b>
            <span>请打开看板重新编辑</span>
          </div>
          <div class="qa-resize-grip" title="拖动调整窗口大小" @pointerdown="startResize"></div>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const payload = reactive({ widget: null, settings: {}, topmost: true });
      const theme = ref('light');
      const error = ref('');
      const launcherIcon = (window.HeroIcons && window.HeroIcons.square2Stack) || '';
      const topmostIcon = (window.HeroIcons && window.HeroIcons.pin) || '⌖';
      const settingsIcon = (window.HeroIcons && window.HeroIcons.settings) || '⚙';
      let unsubscribe = null;

      const folderCount = computed(() =>
        payload.widget && payload.widget.config && Array.isArray(payload.widget.config.folders)
          ? payload.widget.config.folders.length
          : 0
      );
      const appCount = computed(() =>
        window.MiQuickApps ? window.MiQuickApps.totalApps(payload.widget && payload.widget.config) : 0
      );

      function apply(next) {
        if (!next || !next.widget) return;
        payload.widget = next.widget;
        payload.settings = next.settings || payload.settings;
        payload.topmost = next.topmost !== false;
        const mode = (next.settings && next.settings.theme) || 'light';
        theme.value =
          mode === 'dark' ||
          (mode === 'system' &&
            window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches)
            ? 'dark'
            : 'light';
        if (window.MiTheme) window.MiTheme.apply(mode);
      }

      async function loadState() {
        try {
          const state = await api.getQuickApps();
          if (state) apply(state);
          else error.value = '没有读取到快捷应用';
        } catch (cause) {
          error.value = '读取失败';
        }
      }

      async function openApp(app) {
        if (!app || !payload.widget) return;
        const result = await api.openQuickApp(payload.widget.id, app.id);
        if (result && result.ok === false) error.value = result.error || '打开失败';
      }

      async function toggleTopmost() {
        const next = !payload.topmost;
        const result = await api.setQuickAppsTopmost(next);
        if (result && result.ok) payload.topmost = Boolean(result.topmost);
      }

      function openConfig() {
        if (payload.widget) api.openQuickAppsConfig(payload.widget.id);
      }

      function closeWindow() {
        api.closeQuickApps();
      }

      // 透明无边框窗口在部分 Windows 主题下边缘不好拖，补一个右下角拖拽手柄。
      function startResize(event) {
        if (event.button !== 0) return;
        event.preventDefault();
        const handle = event.currentTarget;
        const startX = event.screenX;
        const startY = event.screenY;
        const startWidth = window.outerWidth || 480;
        const startHeight = window.outerHeight || 558;
        if (handle.setPointerCapture) handle.setPointerCapture(event.pointerId);
        const move = (next) => {
          window.mimoon.resizeQuickApps(
            Math.round(startWidth + (next.screenX - startX)),
            Math.round(startHeight + (next.screenY - startY))
          );
        };
        const stop = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', stop);
          handle.removeEventListener('pointercancel', stop);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', stop);
        handle.addEventListener('pointercancel', stop);
      }

      onMounted(() => {
        unsubscribe = api.onQuickAppsState((next) => apply(next));
        loadState();
      });

      onBeforeUnmount(() => {
        if (typeof unsubscribe === 'function') unsubscribe();
      });

      return {
        payload,
        theme,
        error,
        launcherIcon,
        topmostIcon,
        settingsIcon,
        folderCount,
        appCount,
        openApp,
        toggleTopmost,
        openConfig,
        closeWindow,
        startResize,
      };
    },
  };

  window.MiQuickAppsView = QuickAppsView;
})();
