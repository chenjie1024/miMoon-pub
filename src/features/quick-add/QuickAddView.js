// 一句话记下：胶囊时间区域展开的输入条。
// Enter 提交，主进程负责解析与落库；这里的解析只用于实时预览。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const FALLBACK_SETTINGS = {
    size: 36,
    ballColor: 'white',
    eyeColor: '#1b1b22',
    theme: 'light',
  };

  const PRIORITY_LABELS = { low: '低', normal: '中', high: '高' };

  const QuickAddView = {
    template: `
      <div class="qa-stage" :class="placement">
        <div class="qa-card" :data-material="settings.islandMaterial" :style="cardStyle">
          <div class="qa-input-row">
            <span class="qa-icon" v-html="modeIcon"></span>
            <input
              ref="inputEl"
              v-model="text"
              class="qa-input"
              type="text"
              maxlength="200"
              autocomplete="off"
              spellcheck="false"
              placeholder="一句话记下，或 /f 搜索、/t 25 专注"
              aria-label="一句话记下"
              @input="error = ''"
              @keydown.enter.prevent="onEnter"
              @keydown.esc.stop.prevent="close"
            />
            <span class="qa-enter">Enter</span>
          </div>

          <div class="qa-preview" :class="{ 'is-error': error, 'is-empty': emptyHint }">
            <template v-if="error">{{ error }}</template>
            <template v-else-if="parsed.kind === 'search'">
              在文件 / 任务 / 操作里搜索「{{ parsed.query || '…' }}」
            </template>
            <template v-else-if="parsed.kind === 'focus'">
              开始专注 {{ parsed.minutes }} 分钟
            </template>
            <template v-else-if="parsed.kind === 'task' && parsed.title">
              <span v-if="dueLabel" class="qa-chip">{{ dueLabel }}</span>
              <span v-if="parsed.tags.length" class="qa-chip">
                {{ parsed.tags.map((tag) => '#' + tag).join(' ') }}
              </span>
              <span v-if="parsed.matched.priority" class="qa-chip is-priority">
                {{ priorityLabel }}
              </span>
              <span class="qa-title">{{ parsed.title }}</span>
            </template>
            <template v-else-if="parsed.kind === 'task'">
              再写点内容，例如「明天10点 见客户 #工作 !高」
            </template>
            <template v-else>例：明天10点 见客户 #工作 !高 · /f 报表 · /t 25</template>
          </div>

          <div class="qa-foot">
            <span>Esc 收起</span>
            <span>点胶囊上的时间也能再打开</span>
          </div>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const settings = reactive({ ...FALLBACK_SETTINGS });
      const text = ref('');
      const error = ref('');
      const submitting = ref(false);
      const placement = ref('below');
      const inputEl = ref(null);
      let unwatchSystem = null;

      function applyTheme() {
        window.MiTheme.apply(settings.theme);
      }

      const palette = computed(() => {
        if (window.MiBallColors) {
          return window.MiBallColors.get(
            settings.ballColor,
            window.MiTheme.resolve(settings.theme),
            settings.ballMaterial
          );
        }
        return { top: '#ffffff', mid: '#efedf8', bottom: '#cfc9e4', rim: 'rgba(255,255,255,.65)', base: '#efedf8' };
      });

      const ink = computed(() => {
        const foreground = settings.eyeColor || '#1b1b22';
        if (!window.MiColor) return foreground;
        return window.MiColor.ensureContrast(foreground, palette.value.base, 4.5);
      });

      const cardStyle = computed(() => ({
        '--qa-top': palette.value.top,
        '--qa-mid': palette.value.mid,
        '--qa-bottom': palette.value.bottom,
        '--qa-rim': palette.value.rim,
        '--qa-ink': ink.value,
      }));

      const parsed = computed(() => {
        if (!window.MiQuickAdd) {
          return { kind: 'empty', matched: {}, tags: [] };
        }
        return window.MiQuickAdd.parse(text.value);
      });

      const dueLabel = computed(() => {
        const value = parsed.value;
        if (!value.due) return '';
        const [year, month, day] = value.due.split('-').map(Number);
        const now = new Date();
        const sameDay =
          now.getFullYear() === year && now.getMonth() + 1 === month && now.getDate() === day;
        const dateText = sameDay ? '今天' : `${month}/${day}`;
        return value.dueTime ? `${dateText} ${value.dueTime}` : dateText;
      });

      const priorityLabel = computed(() => PRIORITY_LABELS[parsed.value.priority] || '中');

      const emptyHint = computed(
        () => !error.value && (parsed.value.kind === 'empty' || !text.value.trim())
      );

      const modeIcon = computed(() => {
        const icons = window.HeroIcons || {};
        if (parsed.value.kind === 'search') return icons.search || '';
        if (parsed.value.kind === 'focus') return icons.clock || '';
        return icons.bolt || '';
      });

      function focusInput() {
        nextTick(() => {
          if (inputEl.value) {
            inputEl.value.focus();
            inputEl.value.select();
          }
        });
      }

      function resetInput() {
        text.value = '';
        error.value = '';
        submitting.value = false;
        focusInput();
      }

      function close() {
        if (api && api.closeQuickAdd) api.closeQuickAdd();
      }

      function onEnter(event) {
        if (event && event.isComposing) return;
        submit();
      }

      async function submit() {
        if (submitting.value) return;
        const value = text.value.trim();
        if (!value) {
          error.value = '先写一句话';
          return;
        }
        submitting.value = true;
        error.value = '';
        try {
          const result = await api.submitQuickAdd(value);
          if (!result || !result.ok) {
            error.value = (result && result.message) || '没记下来，再试一次';
            return;
          }
          resetInput();
        } catch (err) {
          console.error('quick add submit failed', err);
          error.value = '没记下来，再试一次';
        } finally {
          submitting.value = false;
        }
      }

      onMounted(async () => {
        const initial = await api.getQuickAdd();
        if (initial) {
          Object.assign(settings, initial.settings || {});
          if (initial.placement) placement.value = initial.placement;
        }
        applyTheme();
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (settings.theme === 'system') applyTheme();
        });
        api.onSettings((next) => {
          if (!next) return;
          Object.assign(settings, next);
          applyTheme();
        });
        api.onQuickAddState((next) => {
          if (!next) return;
          if (next.settings) Object.assign(settings, next.settings);
          if (next.placement) placement.value = next.placement;
          applyTheme();
          resetInput();
        });
        focusInput();
      });

      onBeforeUnmount(() => {
        if (unwatchSystem) unwatchSystem();
      });

      return {
        text,
        error,
        submitting,
        placement,
        inputEl,
        parsed,
        dueLabel,
        priorityLabel,
        emptyHint,
        modeIcon,
        settings,
        cardStyle,
        onEnter,
        submit,
        close,
      };
    },
  };

  window.MiQuickAddView = QuickAddView;
})();
