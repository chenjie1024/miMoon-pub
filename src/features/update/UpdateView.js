// 更新窗口视图：检查、下载、安装与失败恢复都在同一个自绘窗口里完成。

(function () {
  const { reactive, ref, computed, onMounted, onUnmounted, watch } = Vue;
  const api = window.mimoon;

  // 字节数转短文本。
  function formatBytes(value) {
    const size = Number(value);
    if (!Number.isFinite(size) || size <= 0) return '0 MB';
    if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  // 上次检查时间的相对描述。
  function relativeTime(timestamp) {
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '尚未检查';
    const diff = Math.max(0, Date.now() - timestamp);
    if (diff < 60 * 1000) return '刚刚检查';
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前检查`;
    if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前检查`;
    return `${Math.floor(diff / 86400000)} 天前检查`;
  }

  const UpdateView = {
    template: `
      <div class="mi-shell">
        <div class="mi-card update-card" :class="{ visible }">
          <header class="mi-head">
            <div class="mi-brand">
              <span class="mi-mark">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z" />
                </svg>
              </span>
              <b>miMoon 月伴 更新</b>
              <span class="mi-tag">v{{ state.currentVersion }}</span>
            </div>
            <button v-if="state.phase !== 'applying'" class="mi-icon-btn" @click="close" aria-label="关闭">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <main class="mi-body">
            <template v-if="state.phase === 'available' || state.phase === 'downloading' || state.phase === 'ready'">
              <div class="update-hero">
                <div>
                  <div class="update-versions">
                    <span class="from">v{{ state.currentVersion }}</span>
                    <span class="arrow">→</span>
                    <span class="to">v{{ state.latest.version }}</span>
                  </div>
                  <p class="update-sub">{{ sizeText }} · {{ dateText }}</p>
                </div>
                <span v-if="state.latest.mandatory" class="update-badge">重要更新</span>
                <span v-else-if="state.latest.skipped" class="update-badge">已跳过</span>
              </div>

              <pre class="update-notes">{{ state.latest.notes || '本次更新包含稳定性改进。' }}</pre>

              <div v-if="state.phase === 'downloading'" class="update-progress">
                <div class="update-bar" aria-hidden="true">
                  <i :style="{ width: percent + '%' }"></i>
                </div>
                <div class="update-meta">
                  <span>{{ percent }}% · {{ downloadText }}</span>
                  <span>正在下载</span>
                </div>
              </div>

              <p v-else-if="state.phase === 'ready'" class="mi-note">{{ readyNote }}</p>

              <p v-else-if="!state.canApply" class="mi-note">
                {{ manualReasonText }}，这次更新需要下载安装包手动安装。
              </p>

              <button
                v-if="state.phase === 'available' && !state.latest.mandatory"
                class="mi-btn link update-skip"
                @click="skip"
              >跳过此版本</button>
            </template>

            <template v-else-if="state.phase === 'checking'">
              <div class="update-center">
                <span class="update-orb busy">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
                    <path d="M20 4v5h-5" />
                  </svg>
                </span>
                <h3>正在检查更新</h3>
                <p>只读取公开的版本文件，不会上传任何数据。</p>
              </div>
            </template>

            <template v-else-if="state.phase === 'up-to-date'">
              <div class="update-center">
                <span class="update-orb">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                </span>
                <h3>已是最新版本</h3>
                <p>{{ checkedText }}。当前 v{{ state.currentVersion }} 不需要更新。</p>
              </div>
            </template>

            <template v-else-if="state.phase === 'applying'">
              <div class="update-center">
                <span class="update-orb busy">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                    <path d="M12 3v9l5 3" />
                    <circle cx="12" cy="12" r="8.5" />
                  </svg>
                </span>
                <h3>正在应用更新</h3>
                <p>miMoon 月伴 即将关闭并自动重启。请不要手动结束进程。</p>
              </div>
            </template>

            <template v-else-if="state.phase === 'disabled'">
              <div class="update-center">
                <span class="update-orb">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                    <circle cx="12" cy="12" r="8.5" />
                    <path d="M12 8v4.5M12 16h.01" />
                  </svg>
                </span>
                <h3>自动更新未启用</h3>
                <p>{{ (state.error && state.error.message) || '还没有配置更新公钥或更新源。' }}</p>
              </div>
            </template>

            <template v-else-if="state.phase === 'manual-required'">
              <div class="update-center">
                <span class="update-orb">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                    <path d="M12 3v11" />
                    <path d="m7 10 5 5 5-5" />
                    <path d="M4 20h16" />
                  </svg>
                </span>
                <h3>需要手动更新</h3>
                <p>{{ (state.error && state.error.message) || '当前运行方式无法自动替换程序文件，请下载安装包手动安装。' }}</p>
              </div>
            </template>

            <template v-else-if="state.phase === 'error'">
              <div class="update-center">
                <span class="update-orb busy">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 8v5" />
                    <path d="M12 16.5h.01" />
                    <circle cx="12" cy="12" r="8.5" />
                  </svg>
                </span>
                <h3>更新没有完成</h3>
                <p>{{ (state.error && state.error.message) || '请稍后重试，或手动下载安装包。' }}</p>
                <span v-if="state.error && state.error.code" class="update-error-code">{{ state.error.code }}</span>
              </div>
            </template>

            <template v-else>
              <div class="update-center">
                <span class="update-orb">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
                    <path d="M20 4v5h-5" />
                  </svg>
                </span>
                <h3>准备检查更新</h3>
                <p>只读取公开的版本文件，不会上传任何数据。</p>
              </div>
            </template>
          </main>

          <footer class="mi-foot">
            <template v-if="state.phase === 'available'">
              <button class="mi-btn ghost left" @click="close">稍后</button>
              <button v-if="state.canApply" class="mi-btn primary" @click="download">下载更新</button>
              <button v-else class="mi-btn primary" @click="openPage">手动下载</button>
            </template>
            <template v-else-if="state.phase === 'downloading'">
              <button class="mi-btn ghost left" @click="cancelDownload">取消</button>
              <button class="mi-btn ghost" @click="close">隐藏</button>
            </template>
            <template v-else-if="state.phase === 'ready'">
              <button v-if="state.autoInstallAt" class="mi-btn ghost left" @click="postpone">稍后安装</button>
              <button v-else class="mi-btn ghost left" @click="close">关闭</button>
              <button v-if="state.canApply" class="mi-btn primary" @click="install">
                {{ state.autoInstallAt ? '立即安装' : '安装并重启' }}
              </button>
              <button v-else class="mi-btn primary" @click="openPage">手动下载</button>
            </template>
            <template v-else-if="state.phase === 'up-to-date'">
              <button class="mi-btn ghost left" @click="close">关闭</button>
              <button class="mi-btn primary" @click="check">再检查一次</button>
            </template>
            <template v-else-if="state.phase === 'error'">
              <button class="mi-btn ghost left" @click="close">关闭</button>
              <button class="mi-btn ghost" @click="openPage">手动下载</button>
              <button class="mi-btn primary" @click="check">重试</button>
            </template>
            <template v-else-if="state.phase === 'manual-required' || state.phase === 'disabled'">
              <button class="mi-btn ghost left" @click="close">关闭</button>
              <button class="mi-btn primary" @click="openPage">打开发布页</button>
            </template>
            <template v-else-if="state.phase === 'applying'">
              <span class="mi-note left">正在完成更新，请稍候…</span>
            </template>
            <template v-else>
              <button class="mi-btn ghost left" @click="close">关闭</button>
            </template>
          </footer>
        </div>
      </div>
    `,
    setup() {
      // 不能自更新时的原因文案：和主进程 manualReason 一一对应。
      const REASON_TEXT = {
        dev: '当前是开发模式运行，无法自动替换程序文件',
        'not-installed': '当前是便携运行、没有安装记录，无法自动替换程序文件',
        'dir-mismatch': '安装目录已经变化，自动更新不可用',
        platform: '当前系统不支持自动更新',
      };
      const state = reactive({
        loaded: false,
        phase: 'idle',
        currentVersion: '',
        latest: null,
        download: null,
        error: null,
        lastCheckedAt: 0,
        nextCheckAt: 0,
        skippedVersion: '',
        canApply: false,
        installSupported: false,
        manualReason: '',
        autoInstallAt: 0,
        downloaded: null,
        applyResult: null,
      });
      const visible = ref(false);

      // 自动安装倒计时需要每秒重算一次显示。
      const now = ref(Date.now());
      let ticker = null;
      watch(
        () => state.autoInstallAt,
        (value) => {
          if (value) {
            now.value = Date.now();
            if (!ticker) {
              ticker = setInterval(() => {
                now.value = Date.now();
              }, 500);
            }
            return;
          }
          if (ticker) {
            clearInterval(ticker);
            ticker = null;
          }
        }
      );
      onUnmounted(() => {
        if (ticker) clearInterval(ticker);
        ticker = null;
      });

      const autoInstallSeconds = computed(() => {
        if (!state.autoInstallAt) return 0;
        return Math.max(0, Math.ceil((state.autoInstallAt - now.value) / 1000));
      });

      const manualReasonText = computed(
        () => REASON_TEXT[state.manualReason] || '当前运行方式无法自动替换程序文件'
      );

      const readyNote = computed(() => {
        if (!state.canApply) {
          return `更新包已下载并通过 SHA-256 校验，但${manualReasonText.value}，请手动下载安装包覆盖安装。`;
        }
        if (autoInstallSeconds.value > 0) {
          return `更新包已下载并通过 SHA-256 校验，${autoInstallSeconds.value} 秒后自动安装并重启。`;
        }
        return '更新包已下载并通过 SHA-256 校验。点“安装并重启”完成更新。';
      });

      const percent = computed(() => {
        if (!state.download || !state.download.total) return 0;
        return Math.max(0, Math.min(100, Number(state.download.percent) || 0));
      });

      const sizeText = computed(() => {
        if (!state.latest) return '';
        return formatBytes(state.latest.size);
      });

      const downloadText = computed(() => {
        if (!state.download) return '';
        return `${formatBytes(state.download.received)} / ${formatBytes(state.download.total)}`;
      });

      const dateText = computed(() => {
        if (!state.latest || !state.latest.publishedAt) return '';
        const date = new Date(state.latest.publishedAt);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleDateString('zh-CN');
      });

      const checkedText = computed(() => relativeTime(state.lastCheckedAt));

      function apply(value) {
        if (!value) return;
        Object.assign(state, value);
        state.loaded = true;
      }

      async function check() {
        if (!api) return;
        const value = await api.checkForUpdates();
        apply(value);
      }

      async function download() {
        await api.downloadUpdate();
      }

      async function cancelDownload() {
        await api.cancelUpdateDownload();
      }

      async function install() {
        await api.installUpdate();
      }

      // 取消排队中的自动安装，包留在本地，随时可以再点“安装并重启”。
      async function postpone() {
        if (!api) return;
        const value = await api.postponeUpdateInstall();
        apply(value);
      }

      async function skip() {
        const value = await api.skipUpdate();
        apply(value);
      }

      function openPage() {
        api.openUpdatePage();
      }

      function close() {
        api.closeUpdateWindow();
      }

      function onKey(event) {
        if (event.key !== 'Escape') return;
        if (state.phase === 'applying') return;
        close();
      }

      onMounted(async () => {
        if (!api) return;
        const value = await api.getUpdateState();
        apply(value);
        api.onUpdateState((next) => apply(next));
        requestAnimationFrame(() => {
          visible.value = true;
        });
        // 打开窗口时如果还没有检查过，主动查一次。
        if (state.phase === 'idle' || state.phase === 'up-to-date') {
          check();
        }
        window.addEventListener('keydown', onKey);
      });

      return {
        state,
        visible,
        percent,
        sizeText,
        dateText,
        downloadText,
        checkedText,
        readyNote,
        manualReasonText,
        check,
        download,
        cancelDownload,
        install,
        postpone,
        skip,
        openPage,
        close,
      };
    },
  };

  window.MiUpdateView = UpdateView;
})();
