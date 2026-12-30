// 上岛小工具右键菜单：打开卡片 / 下岛。
// 独立透明窗口，由主进程锚定被右键的 chip；渲染层只负责玻璃外观与键盘操作。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const IslandMenuView = {
    template: `
      <div
        ref="stageRef"
        class="im-stage"
        :class="placement"
        @mousedown.self="close"
        @contextmenu.prevent
      >
        <div
          class="im-card"
          :style="cardStyle"
          role="menu"
          aria-label="上岛小工具菜单"
          @keydown.esc.prevent="close"
        >
          <div class="im-head">
            <img
              v-if="payload.iconUrl"
              class="im-head-icon-img"
              :src="payload.iconUrl"
              alt=""
              aria-hidden="true"
            />
            <span v-else class="im-head-icon" v-html="typeIcon" aria-hidden="true"></span>
            <span class="im-title">{{ typeName }}</span>
          </div>
          <div class="im-sep" aria-hidden="true"></div>
          <button
            class="im-item"
            type="button"
            role="menuitem"
            @click="run('open')"
            @keydown.down.prevent="focusItem(1)"
            @keydown.up.prevent="focusItem(-1)"
          >
            <span class="im-item-icon" v-html="icons.arrowRight" aria-hidden="true"></span>
            <span class="im-item-text">打开卡片</span>
          </button>
          <button
            class="im-item im-item--down"
            type="button"
            role="menuitem"
            @click="run('remove')"
            @keydown.down.prevent="focusItem(1)"
            @keydown.up.prevent="focusItem(-1)"
          >
            <span class="im-item-icon" v-html="icons.queueList" aria-hidden="true"></span>
            <span class="im-item-text">下岛</span>
          </button>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const payload = reactive({
        kind: 'widget',
        id: '',
        type: '',
        name: '',
        icon: '',
        iconUrl: '',
        placement: 'below',
        settings: { ballColor: 'white', eyeColor: '#1b1b22', theme: 'light' },
      });
      const stageRef = ref(null);
      const busy = ref(false);
      let unwatchSystem = null;

      function applyTheme() {
        window.MiTheme.apply(payload.settings.theme);
      }

      const palette = computed(() => {
        if (window.MiBallColors) {
          return window.MiBallColors.get(
            payload.settings.ballColor,
            window.MiTheme.resolve(payload.settings.theme)
          );
        }
        return {
          top: '#ffffff',
          mid: '#efedf8',
          bottom: '#cfc9e4',
          rim: 'rgba(255,255,255,.65)',
          base: '#efedf8',
        };
      });

      const ink = computed(() => {
        const foreground = payload.settings.eyeColor || '#1b1b22';
        if (!window.MiColor) return foreground;
        return window.MiColor.ensureContrast(foreground, palette.value.base, 4.5);
      });

      const cardStyle = computed(() => ({
        '--im-top': palette.value.top,
        '--im-mid': palette.value.mid,
        '--im-bottom': palette.value.bottom,
        '--im-rim': palette.value.rim,
        '--im-ink': ink.value,
      }));

      const placement = computed(() =>
        payload.placement === 'above' ? 'above' : 'below'
      );

      const typeName = computed(() => payload.name || '上岛小工具');
      const typeIcon = computed(() => {
        const icons = window.HeroIcons || {};
        return icons[payload.icon] || icons.square2Stack || '';
      });
      const icons = computed(() => {
        const set = window.HeroIcons || {};
        // 下岛用「队列 / 移出」图标，和用户给的 SVG 一致（HeroIcons.queueList）。
        return { arrowRight: set.arrowRight || '', queueList: set.queueList || '' };
      });

      // 键盘上下移动时在两项之间循环。
      function focusItem(delta) {
        const stage = stageRef.value;
        if (!stage) return;
        const items = Array.from(stage.querySelectorAll('.im-item'));
        if (!items.length) return;
        const current = items.indexOf(document.activeElement);
        const next = items[(current + delta + items.length) % items.length] || items[0];
        if (next) next.focus();
      }

      function focusFirst() {
        nextTick(() => {
          const stage = stageRef.value;
          const first = stage ? stage.querySelector('.im-item') : null;
          if (first) first.focus();
        });
      }

      function apply(next) {
        if (!next) return;
        payload.kind = next.kind === 'lyrics' ? 'lyrics' : 'widget';
        if (next.id) payload.id = String(next.id);
        if (next.type) payload.type = String(next.type);
        payload.name = String(next.name || '');
        payload.icon = String(next.icon || '');
        payload.iconUrl = String(next.iconUrl || '');
        if (next.placement) payload.placement = next.placement;
        if (next.settings) Object.assign(payload.settings, next.settings);
        applyTheme();
        focusFirst();
      }

      function close() {
        if (api.closeIslandMenu) api.closeIslandMenu();
      }

      async function run(action) {
        if (busy.value) return;
        busy.value = true;
        try {
          await api.islandMenuAction(action);
        } catch (error) {
          console.error('island menu action failed', error);
        } finally {
          busy.value = false;
        }
      }

      onMounted(async () => {
        const initial = await api.getIslandMenu();
        if (initial) apply(initial);
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (payload.settings.theme === 'system') applyTheme();
        });
        api.onIslandMenuState((next) => apply(next));
        focusFirst();
      });

      onBeforeUnmount(() => {
        if (unwatchSystem) unwatchSystem();
      });

      return {
        payload,
        stageRef,
        placement,
        cardStyle,
        typeName,
        typeIcon,
        icons,
        run,
        close,
        focusItem,
      };
    },
  };

  window.MiIslandMenuView = IslandMenuView;
})();
