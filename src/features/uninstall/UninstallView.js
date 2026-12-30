// 卸载窗口视图：确认 → 正在卸载；删除数据需要二次确认。

(function () {
  const { reactive, ref, onMounted, onBeforeUnmount } = Vue;
  const api = window.mimoon;

  const UninstallView = {
    template: `
      <div class="mi-shell">
        <div class="mi-card uninstall-card" :class="{ visible }">
          <header class="mi-head">
            <div class="mi-brand">
              <span class="mi-mark">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z" />
                </svg>
              </span>
              <b>miMoon 月伴</b>
              <span class="mi-tag">v{{ state.version || '—' }}</span>
            </div>
            <button v-if="page !== 'running'" class="mi-icon-btn" @click="close" aria-label="关闭">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <main class="mi-body">
            <template v-if="page === 'running'">
              <div class="uninstall-running">
                <span class="uninstall-spinner" aria-hidden="true"></span>
                <h1 class="mi-title">正在卸载 miMoon 月伴</h1>
                <p class="mi-sub">miMoon 月伴 即将自动关闭，请稍候。程序文件、快捷方式与卸载信息会被清理。</p>
                <p class="mi-note">{{ deleteData ? '本机任务数据也会一并删除。' : '任务与设置会保留在用户数据目录。' }}</p>
              </div>
            </template>

            <template v-else-if="page === 'error'">
              <div class="uninstall-empty">
                <h1 class="mi-title">卸载没有开始</h1>
                <p class="mi-sub">{{ message }}</p>
              </div>
            </template>

            <template v-else-if="!state.canUninstall">
              <div class="uninstall-empty">
                <h1 class="mi-title">没有找到 miMoon 月伴 安装</h1>
                <p class="mi-sub">可能已经是便携运行，或安装信息已被移除。便携模式直接删除所在文件夹即可。</p>
              </div>
            </template>

            <template v-else>
              <div class="uninstall-headline">
                <span class="uninstall-badge">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 7h16" />
                    <path d="M9 7V5h6v2" />
                    <path d="M6 7l1 13h10l1-13" />
                    <path d="M10 11v5M14 11v5" />
                  </svg>
                </span>
                <div>
                  <h1>卸载 miMoon 月伴</h1>
                  <p>将删除程序文件、桌面与开始菜单快捷方式，以及“应用和功能”中的条目。</p>
                </div>
              </div>

              <dl class="uninstall-info">
                <div><dt>版本</dt><dd>{{ state.version }}</dd></div>
                <div><dt>位置</dt><dd>{{ state.installDir }}</dd></div>
                <div><dt>程序大小</dt><dd>{{ state.installSizeText }}</dd></div>
                <div><dt>任务数据</dt><dd>{{ state.dataSizeText }}（默认保留）</dd></div>
              </dl>

              <div class="uninstall-data">
                <div class="uninstall-data-text">
                  <b>同时删除本机任务数据</b>
                  <span>会删除 %APPDATA%\\mimoon 中的任务、设置与工作台数据，不可恢复。默认保留。</span>
                </div>
                <input type="checkbox" v-model="deleteData" @change="arming = false" />
              </div>

              <p v-if="deleteData" class="mi-error">
                再次点击“{{ arming ? '确认删除数据并卸载' : '删除数据并卸载' }}”才会执行。
              </p>
            </template>
          </main>

          <footer class="mi-foot">
            <template v-if="page === 'running'">
              <span class="mi-note left">请勿手动结束进程</span>
            </template>
            <template v-else-if="page === 'error'">
              <button class="mi-btn ghost left" @click="close">关闭</button>
              <button class="mi-btn primary" @click="start">重试</button>
            </template>
            <template v-else-if="!state.canUninstall">
              <button class="mi-btn primary" @click="close">关闭</button>
            </template>
            <template v-else>
              <button class="mi-btn ghost left" @click="close">取消</button>
              <button
                class="mi-btn"
                :class="deleteData ? 'danger' : 'primary'"
                :disabled="!state.loaded"
                @click="start"
              >
                {{ deleteData ? (arming ? '确认删除数据并卸载' : '删除数据并卸载') : '卸载' }}
              </button>
            </template>
          </footer>
        </div>
      </div>
    `,
    setup() {
      const state = reactive({
        loaded: false,
        version: '',
        installDir: '',
        installSizeText: '',
        dataSizeText: '',
        canUninstall: false,
        mode: 'none',
      });
      const page = ref('confirm');
      const visible = ref(false);
      const deleteData = ref(false);
      const arming = ref(false);
      const message = ref('');

      async function load() {
        if (!api) return;
        const value = await api.getUninstallState();
        if (value) Object.assign(state, value);
        state.loaded = true;
        requestAnimationFrame(() => {
          visible.value = true;
        });
      }

      async function start() {
        if (!state.canUninstall) return;
        if (deleteData.value && !arming.value) {
          arming.value = true;
          return;
        }
        // 助手启动要几秒，先切到“正在卸载”，避免界面看起来没反应；失败再退回错误页。
        page.value = 'running';
        const value = await api.startUninstall({ deleteData: deleteData.value });
        if (!value || !value.ok) {
          message.value = (value && value.message) || '无法启动卸载，请稍后重试。';
          page.value = 'error';
        }
      }

      function close() {
        api.closeUninstallWindow();
      }

      function onKey(event) {
        if (event.key !== 'Escape') return;
        if (page.value === 'running') return;
        close();
      }

      onMounted(() => {
        load();
        window.addEventListener('keydown', onKey);
      });

      onBeforeUnmount(() => {
        window.removeEventListener('keydown', onKey);
      });

      return {
        state,
        page,
        visible,
        deleteData,
        arming,
        message,
        start,
        close,
      };
    },
  };

  window.MiUninstallView = UninstallView;
})();
