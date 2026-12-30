// 划词翻译窗口：小球态只显示一个「译」球，点开后换成结果面板。
// 状态全部由主进程推送（translate:state），渲染层不自己发翻译请求。

(function () {
  const { computed, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const FALLBACK_STATE = {
    mode: 'hidden',
    panel: '',
    text: '',
    src: '',
    dst: '',
    from: '',
    to: '',
    message: '',
    cached: false,
    theme: 'light',
    hasCredentials: false,
  };

  const LANG_LABELS = { cn: '中文', en: '英文', ja: '日文', ko: '韩文' };

  const TranslateView = {
    template: `
      <div class="tr-stage" :class="[state.mode, state.panel]">
        <button
          v-if="state.mode === 'ball'"
          class="tr-ball"
          type="button"
          title="翻译选中的文字"
          aria-label="翻译选中的文字"
          @click="onBall"
        >
          <span>译</span>
        </button>

        <section v-else-if="state.mode === 'panel'" class="tr-card" @keydown.esc.prevent="close">
          <header class="tr-head">
            <span class="tr-lang">
              <template v-if="state.from || state.to">
                {{ langLabel(state.from) }}<i>→</i>{{ langLabel(state.to) }}
              </template>
              <template v-else>划词翻译</template>
              <em v-if="state.cached">缓存</em>
            </span>
            <button class="tr-icon" type="button" title="关闭" aria-label="关闭" @click="close">✕</button>
          </header>

          <div v-if="state.panel === 'setup'" class="tr-body">
            <p class="tr-lead">填入讯飞「机器翻译（新）」的凭据，只在本机加密保存。</p>
            <p class="tr-note">也可以在小球设置 → 翻译里填；填完这里就不用再管。</p>
            <label class="tr-field">
              <span>APPID</span>
              <input v-model.trim="form.appId" type="text" autocomplete="off" spellcheck="false" placeholder="控制台里的 APPID" />
            </label>
            <label class="tr-field">
              <span>APIKey</span>
              <input v-model.trim="form.apiKey" type="password" autocomplete="off" spellcheck="false" placeholder="32 位 APIKey" />
            </label>
            <label class="tr-field">
              <span>APISecret</span>
              <input v-model.trim="form.apiSecret" type="password" autocomplete="off" spellcheck="false" placeholder="32 位 APISecret" />
            </label>
            <p v-if="error" class="tr-error">{{ error }}</p>
            <div class="tr-actions">
              <button class="tr-btn is-primary" type="button" :disabled="saving" @click="save">
                {{ saving ? '保存中…' : '保存并翻译' }}
              </button>
              <button class="tr-btn" type="button" @click="close">关闭</button>
            </div>
          </div>

          <div v-else-if="state.panel === 'loading'" class="tr-body">
            <p class="tr-origin">{{ state.text }}</p>
            <p class="tr-loading"><span class="tr-dot"></span><span class="tr-dot"></span><span class="tr-dot"></span> 翻译中…</p>
          </div>

          <div v-else-if="state.panel === 'result'" class="tr-body">
            <p class="tr-origin" :style="originStyle">{{ state.text }}</p>
            <p class="tr-result">{{ state.dst }}</p>
            <div class="tr-actions">
              <button class="tr-btn is-primary" type="button" @click="copy">{{ copied ? '已复制' : '复制译文' }}</button>
              <button class="tr-btn" type="button" @click="swap">换个方向</button>
              <button class="tr-btn is-ghost" type="button" @click="close">关闭</button>
            </div>
          </div>

          <div v-else-if="state.panel === 'error'" class="tr-body">
            <p class="tr-origin">{{ state.text }}</p>
            <p class="tr-error">{{ state.message }}</p>
            <div class="tr-actions">
              <button class="tr-btn is-primary" type="button" @click="retry">再试一次</button>
              <button class="tr-btn" type="button" @click="close">关闭</button>
            </div>
          </div>
        </section>
      </div>
    `,
    setup() {
      const api = window.mimoon || {};
      const state = reactive({ ...FALLBACK_STATE });
      const form = reactive({ appId: '', apiKey: '', apiSecret: '' });
      const saving = ref(false);
      const error = ref('');
      const copied = ref(false);
      let copiedTimer = null;
      let unwatchTheme = null;

      function applyTheme() {
        if (window.MiTheme) window.MiTheme.apply(state.theme || 'light');
      }

      function langLabel(code) {
        return LANG_LABELS[code] || code || '原文';
      }

      const originStyle = computed(() => ({ '-webkit-line-clamp': state.panel === 'result' ? 2 : 6 }));

      function apply(next) {
        if (!next) return;
        Object.assign(state, next);
        if (state.theme) applyTheme();
        if (next.panel === 'setup' && !form.appId && next.appId) form.appId = next.appId;
        if (state.panel !== 'setup') error.value = '';
      }

      function onBall() {
        if (api.translateBallClick) api.translateBallClick();
      }

      function close() {
        if (api.translateClose) api.translateClose();
      }

      async function save() {
        if (saving.value) return;
        error.value = '';
        if (!form.appId || !form.apiKey || !form.apiSecret) {
          error.value = '三项都要填';
          return;
        }
        saving.value = true;
        try {
          const result = await api.translateSaveCredentials({
            appId: form.appId,
            apiKey: form.apiKey,
            apiSecret: form.apiSecret,
          });
          if (!result || !result.ok) {
            error.value = (result && result.message) || '保存失败，检查一下凭据';
            return;
          }
          form.apiKey = '';
          form.apiSecret = '';
        } finally {
          saving.value = false;
        }
      }

      async function copy() {
        const result = await api.translateCopy();
        if (!result || !result.ok) return;
        copied.value = true;
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => {
          copied.value = false;
        }, 1200);
      }

      function swap() {
        if (api.translateSwap) api.translateSwap();
      }

      function retry() {
        if (api.translateRetry) api.translateRetry();
      }

      onMounted(async () => {
        const initial = await api.getTranslateState();
        apply(initial);
        applyTheme();
        if (window.MiTheme) {
          unwatchTheme = window.MiTheme.onSystemChange(() => {
            if (state.theme === 'system') applyTheme();
          });
        }
        if (api.onTranslateState) api.onTranslateState(apply);
      });

      onBeforeUnmount(() => {
        clearTimeout(copiedTimer);
        if (unwatchTheme) unwatchTheme();
      });

      return {
        state,
        form,
        saving,
        error,
        copied,
        originStyle,
        langLabel,
        onBall,
        close,
        save,
        copy,
        swap,
        retry,
      };
    },
  };

  window.MiTranslateView = TranslateView;
})();
