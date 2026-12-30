// 消息球窗口：一个应用一个球，点击打开程序，右上角 × 忽略。
// 只负责绘制与点击，消息来源、排序和屏幕位置都由主进程决定。

(function () {
  const { ref, computed, onMounted, onBeforeUnmount } = Vue;

  const DEFAULT_SETTINGS = {
    ballColor: 'white',
    theme: 'light',
  };

  const MessageView = {
    template: `
      <div
        class="message-stage"
        :class="['dir-' + direction, 'theme-' + theme]"
        :style="stageStyle"
      >
        <transition-group name="message-ball" tag="div" class="message-row">
          <div
            v-for="app in apps"
            :key="app.id"
            class="message-ball"
            :class="{ pulse: pulseId === app.id }"
            :style="ballStyle"
            role="button"
            tabindex="0"
            :title="app.name + '：有新消息，点击打开'"
            :aria-label="app.name + '，有新消息，点击打开'"
            @click="openApp(app)"
            @keydown.enter.prevent="openApp(app)"
            @keydown.space.prevent="openApp(app)"
            @contextmenu.prevent
          >
            <span class="message-ball-shell" aria-hidden="true"></span>
            <img
              v-if="app.icon"
              class="message-ball-icon"
              :src="app.icon"
              alt=""
              draggable="false"
            />
            <span v-else class="message-ball-letter">{{ app.letter }}</span>
            <span class="message-dot" aria-hidden="true"></span>
            <button
              class="message-close"
              type="button"
              :aria-label="'忽略 ' + app.name + ' 的消息'"
              @click.stop="dismiss(app)"
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </transition-group>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const apps = ref([]);
      const direction = ref('left');
      const size = ref(36);
      const gap = ref(8);
      const pad = ref(18);
      const settings = ref({ ...DEFAULT_SETTINGS });
      const theme = ref('light');
      const pulseId = ref('');
      let pulseTimer = 0;
      let lastPulseAt = 0;

      const palette = computed(() => {
        if (!window.MiBallColors) {
          return {
            top: '#ffffff',
            mid: '#efedf8',
            bottom: '#cfc9e4',
            rim: 'rgba(255,255,255,.65)',
            base: '#efedf8',
          };
        }
        return window.MiBallColors.get(settings.value.ballColor, theme.value);
      });

      const stageStyle = computed(() => ({
        '--message-size': size.value + 'px',
        '--message-gap': gap.value + 'px',
        '--message-pad': pad.value + 'px',
      }));

      // 与久坐/喝水通知球一致的平面外观：小球背景色纯色底 + 对比色描边。
      const ballAppearance = computed(() => {
        const base = palette.value.base || '#efedf8';
        const color = window.MiColor || {};
        const ink = color.ensureContrast
          ? color.ensureContrast('#1b1b22', base, 4.5)
          : '#1b1b22';
        const inkRgb = color.rgb ? color.rgb(ink) : [27, 27, 34];
        return {
          base,
          ink,
          line: `rgba(${inkRgb.join(', ')}, 0.16)`,
        };
      });

      const ballStyle = computed(() => ({
        width: size.value + 'px',
        height: size.value + 'px',
        background: ballAppearance.value.base,
        '--message-line': ballAppearance.value.line,
        '--message-ink': ballAppearance.value.ink,
      }));

      // 主进程推送完整状态；图标为应用自身图标（data URL）。
      function apply(payload) {
        if (!payload) return;
        if (Array.isArray(payload.apps)) {
          apps.value = payload.apps.map((app) => ({
            id: String(app.id || ''),
            name: String(app.name || '应用'),
            icon: String(app.icon || ''),
            letter: String(app.name || '?').slice(0, 1),
          })).filter((app) => app.id);
        }
        direction.value = payload.direction === 'up' ? 'up' : 'left';
        size.value = Math.max(18, Math.min(96, Math.round(Number(payload.size) || 36)));
        gap.value = Math.max(0, Math.min(24, Math.round(Number(payload.gap) || 8)));
        const nextPad = Number(payload.pad);
        pad.value = Number.isFinite(nextPad)
          ? Math.max(0, Math.min(24, Math.round(nextPad)))
          : 18;
        if (payload.settings) {
          settings.value = {
            ...DEFAULT_SETTINGS,
            ...payload.settings,
          };
        }
        theme.value = payload.theme === 'dark' ? 'dark' : 'light';

        const pulse = payload.pulse;
        if (pulse && pulse.appId && Number(pulse.at) > lastPulseAt) {
          lastPulseAt = Number(pulse.at);
          triggerPulse(String(pulse.appId));
        }
      }

      // 同一应用再来消息时重放一次挤压/高亮动画。
      function triggerPulse(appId) {
        clearTimeout(pulseTimer);
        pulseId.value = '';
        window.requestAnimationFrame(() => {
          pulseId.value = appId;
        });
        pulseTimer = window.setTimeout(() => {
          pulseId.value = '';
        }, 720);
      }

      // 点击球：主进程负责唤起程序并清除该应用。
      function openApp(app) {
        if (!app || !app.id) return;
        api.openMessageApp(app.id);
      }

      // 右上角 ×：只清除这个应用的消息，不打开程序。
      function dismiss(app) {
        if (!app || !app.id) return;
        api.dismissMessageApp(app.id);
      }

      onMounted(() => {
        api.onMessage(apply);
        api.messageReady();
      });

      onBeforeUnmount(() => {
        clearTimeout(pulseTimer);
      });

      return {
        apps,
        direction,
        size,
        gap,
        pad,
        theme,
        pulseId,
        stageStyle,
        ballStyle,
        openApp,
        dismiss,
      };
    },
  };

  window.MiMessageView = MessageView;
})();
