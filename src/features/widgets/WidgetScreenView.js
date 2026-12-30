// 上屏小组件窗口：宿主标题栏 + 插件 screen 视图。
// 窗口固定尺寸、透明置顶、可拖动；位置由主进程保存。

(function () {
  const { computed, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const WidgetScreenView = {
    components: { WidgetPluginSurface: window.MiWidgetPluginSurface },
    template: `
      <div class="ws-stage">
        <div class="ws-card">
          <header class="ws-bar">
            <span class="ws-grip" v-html="gripIcon" aria-hidden="true"></span>
            <span class="ws-title" :title="title">{{ title }}</span>
            <button
              class="ws-close"
              type="button"
              title="关闭上屏窗口"
              aria-label="关闭上屏窗口"
              @click="close"
            >×</button>
          </header>
          <div class="ws-body">
            <widget-plugin-surface
              v-if="payload.widget && payload.widget.plugin"
              :widget="payload.widget"
              :plugin="payload.widget.plugin"
              surface="screen"
              :theme="resolvedTheme"
            ></widget-plugin-surface>
            <div v-else class="ws-missing">
              <b>插件不可用</b>
              <span>{{ missingText }}</span>
              <div class="ws-missing-actions">
                <button class="ws-open" type="button" @click="openWidgets">打开小组件</button>
                <button class="ws-open" type="button" :disabled="retrying" @click="reloadPlugins">
                  {{ retrying ? '扫描中…' : '重新扫描插件' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const payload = reactive({
        widget: null,
        settings: { theme: 'light', ballColor: 'white', eyeColor: '#1b1b22' },
      });
      const unwatchSystem = ref(null);
      const retrying = ref(false);
      // 系统主题切换不改变 payload.settings.theme，用计数器让 resolvedTheme 重算。
      const themeRevision = ref(0);

      function applyTheme() {
        if (window.MiTheme) window.MiTheme.apply(payload.settings.theme || 'light');
      }

      function apply(next) {
        if (!next) return;
        payload.widget = next.widget || null;
        if (next.settings) Object.assign(payload.settings, next.settings);
        applyTheme();
      }

      const resolvedTheme = computed(() => {
        themeRevision.value;
        if (!window.MiTheme) return 'light';
        return window.MiTheme.resolve(payload.settings.theme || 'light');
      });

      const title = computed(() => {
        if (!payload.widget) return 'miMoon 小组件';
        if (payload.widget.plugin && payload.widget.plugin.name) return payload.widget.plugin.name;
        return payload.widget.name || '小组件';
      });

      const missingText = computed(() =>
        payload.widget
          ? '插件已被删除或暂时加载失败，重新扫描插件目录后会自动恢复。'
          : '没有读取到小组件实例，可以在看板重新上屏。'
      );

      const gripIcon = computed(() => (window.HeroIcons && window.HeroIcons.cursor) || '');

      function close() {
        if (api.closeWidgetScreen) api.closeWidgetScreen();
      }

      function openWidgets() {
        if (api.openWidgets) api.openWidgets();
      }

      // 插件目录修好后手动重扫；主进程会向所有上屏窗口广播最新状态。
      async function reloadPlugins() {
        if (retrying.value || !api.reloadWidgetPlugins) return;
        retrying.value = true;
        try {
          await api.reloadWidgetPlugins();
        } catch (error) {
          console.error('reload widget plugins from screen failed', error);
        } finally {
          retrying.value = false;
        }
      }

      function onKey(event) {
        if (event.key === 'Escape') close();
      }

      onMounted(async () => {
        // 先订阅再读初值：自动重扫后的广播不会因为监听还没挂上而丢掉。
        api.onWidgetScreenState((next) => apply(next));
        let initial = null;
        try {
          initial = await api.getWidgetScreen();
          apply(initial);
        } catch (error) {
          console.error('load widget screen failed', error);
          initial = null;
        }
        // 实例存在但插件暂时缺失时自动重扫一次；用户也可以点错误层里的按钮。
        if (initial && initial.widget && !initial.widget.plugin) {
          reloadPlugins();
        }
        api.onSettings((next) => {
          if (!next) return;
          if (next.theme) payload.settings.theme = next.theme;
          if (next.ballColor) payload.settings.ballColor = next.ballColor;
          if (next.eyeColor) payload.settings.eyeColor = next.eyeColor;
          applyTheme();
        });
        if (window.MiTheme) {
          unwatchSystem.value = window.MiTheme.onSystemChange(() => {
            if (payload.settings.theme === 'system') {
              themeRevision.value += 1;
              applyTheme();
            }
          });
        }
        window.addEventListener('keydown', onKey);
      });

      onBeforeUnmount(() => {
        if (unwatchSystem.value) unwatchSystem.value();
        window.removeEventListener('keydown', onKey);
      });

      return {
        payload,
        resolvedTheme,
        title,
        missingText,
        gripIcon,
        retrying,
        close,
        openWidgets,
        reloadPlugins,
      };
    },
  };

  window.MiWidgetScreenView = WidgetScreenView;
})();
