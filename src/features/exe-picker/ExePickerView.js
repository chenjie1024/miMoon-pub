// 运行中程序 / 窗口选择窗口：消息自定义 exe 列出程序，自动避让按「录屏选窗口」的方式展示缩略图网格。

(function () {
  const { ref, computed, onMounted, onBeforeUnmount, nextTick } = Vue;

  const ExePickerView = {
    template: `
      <div class="picker-root" :class="{ 'mode-windows': mode === 'windows' }" @keydown.esc.stop.prevent="cancel">
        <div class="picker-card" :class="{ visible }">
          <header class="picker-head">
            <div class="picker-heading">
              <h2>{{ title }}</h2>
              <p>{{ headingHint }}</p>
            </div>
            <button class="picker-close" type="button" aria-label="关闭" @click="cancel">×</button>
          </header>

          <div class="picker-search">
            <span class="picker-search-icon" aria-hidden="true">⌕</span>
            <input
              ref="searchEl"
              v-model="query"
              type="search"
              class="picker-search-input"
              :placeholder="searchPlaceholder"
              :aria-label="searchLabel"
              @keydown.enter.prevent="chooseFirst"
            />
            <button
              v-if="mode === 'windows'"
              class="picker-refresh"
              type="button"
              :disabled="loading"
              aria-label="刷新窗口列表"
              @click="reload"
            >
              <span class="picker-refresh-glyph" :class="{ spinning: loading }" aria-hidden="true">↻</span>
              {{ loading ? '读取中' : '刷新' }}
            </button>
            <label v-else class="picker-system">
              <input v-model="showSystem" type="checkbox" />
              <span>系统进程</span>
            </label>
          </div>

          <div v-if="loading && !itemCount" class="picker-loading">
            <span class="picker-spinner" aria-hidden="true"></span>
            {{ mode === 'windows' ? '正在读取当前窗口…' : '正在读取运行中的程序…' }}
          </div>

          <div v-else-if="mode === 'windows'" class="picker-grid" role="listbox" aria-label="当前窗口">
            <button
              v-for="win in filteredWindows"
              :key="win.id"
              type="button"
              class="picker-window"
              :class="{ active: selectedPath === win.path }"
              role="option"
              :aria-selected="selectedPath === win.path"
              @click="select(win)"
            >
              <span class="picker-shot">
                <img v-if="win.thumb" :src="win.thumb" alt="" draggable="false" />
                <span v-else class="picker-shot-fallback" aria-hidden="true">
                  <img v-if="win.icon" :src="win.icon" alt="" draggable="false" />
                  <span v-else>{{ (win.name || '窗').slice(0, 1) }}</span>
                </span>
                <span v-if="win.maximized" class="picker-shot-tag">最大化</span>
                <span class="picker-shot-choose">选择避让</span>
              </span>
              <span class="picker-window-foot">
                <span class="picker-window-icon" aria-hidden="true">
                  <img v-if="win.icon" :src="win.icon" alt="" draggable="false" />
                  <span v-else>{{ (win.name || '窗').slice(0, 1) }}</span>
                </span>
                <span class="picker-window-text">
                  <span class="picker-window-title" :title="win.title">{{ win.title }}</span>
                  <span class="picker-window-app">{{ win.name }}</span>
                </span>
              </span>
            </button>
            <p v-if="!filteredWindows.length" class="picker-empty picker-grid-empty">
              {{ windows.length ? '没有匹配的窗口' : '没有可选择的窗口，点击刷新重试' }}
            </p>
          </div>

          <div v-else class="picker-list" role="listbox" aria-label="运行中的程序">
            <button
              v-for="app in filtered"
              :key="app.path"
              type="button"
              class="picker-row"
              :class="{ active: selectedPath === app.path, system: app.system }"
              role="option"
              :aria-selected="selectedPath === app.path"
              @click="select(app)"
            >
              <span class="picker-icon" aria-hidden="true">
                <img v-if="app.icon" :src="app.icon" alt="" draggable="false" />
                <span v-else>{{ app.name.slice(0, 1) }}</span>
              </span>
              <span class="picker-main">
                <span class="picker-name">
                  {{ app.name }}
                  <em v-if="app.title">· {{ app.title }}</em>
                </span>
                <span class="picker-path">{{ app.path }}</span>
              </span>
              <span class="picker-badge" v-if="app.system">系统</span>
              <span class="picker-choose">选择</span>
            </button>
            <p v-if="!filtered.length" class="picker-empty">没有匹配的运行中程序</p>
          </div>

          <footer class="picker-foot">
            <button v-if="mode !== 'windows'" class="btn ghost mini" type="button" @click="browse">浏览其他 .exe…</button>
            <span class="picker-count">{{ countText }}</span>
            <button class="btn ghost mini" type="button" @click="cancel">取消</button>
          </footer>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const apps = ref([]);
      const windows = ref([]);
      const mode = ref('apps');
      const title = ref('选择运行中的程序');
      const selectedPath = ref('');
      const query = ref('');
      const showSystem = ref(false);
      const loading = ref(true);
      const visible = ref(false);
      const searchEl = ref(null);
      let readyTimer = 0;

      const isWindows = computed(() => mode.value === 'windows');
      const itemCount = computed(() => (isWindows.value ? windows.value.length : apps.value.length));
      const headingHint = computed(() =>
        isWindows.value
          ? '选择一个正在运行的窗口；该程序最大化或全屏时自动避让'
          : '选择一个正在运行的程序；图标、路径和窗口标题来自本机'
      );
      const searchPlaceholder = computed(() =>
        isWindows.value ? '搜索窗口标题或程序名' : '搜索程序名、窗口标题或路径'
      );
      const searchLabel = computed(() =>
        isWindows.value ? '搜索当前窗口' : '搜索运行中的程序'
      );
      const countText = computed(() =>
        isWindows.value ? `${filteredWindows.value.length} 个窗口` : `${filtered.value.length} 个程序`
      );

      const filtered = computed(() => {
        const text = query.value.trim().toLowerCase();
        return apps.value
          .filter((app) => {
            if (!showSystem.value && app.system) return false;
            if (!text) return true;
            return [app.name, app.process, app.path, app.title]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(text);
          })
          .slice(0, 120);
      });

      const filteredWindows = computed(() => {
        const text = query.value.trim().toLowerCase();
        return windows.value
          .filter((win) => {
            if (!text) return true;
            return [win.title, win.name, win.process, win.path]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(text);
          })
          .slice(0, 120);
      });

      // 主进程下发标题、模式、程序/窗口列表、当前选择与加载状态。
      function apply(state) {
        if (!state) return;
        if (state.mode === 'windows' || state.mode === 'apps') mode.value = state.mode;
        if (typeof state.title === 'string' && state.title) title.value = state.title;
        if (Array.isArray(state.apps)) apps.value = state.apps;
        if (Array.isArray(state.windows)) windows.value = state.windows;
        if (typeof state.selectedPath === 'string') selectedPath.value = state.selectedPath;
        if (typeof state.loading === 'boolean') loading.value = state.loading;
        if (state.theme && window.MiTheme) window.MiTheme.apply(state.theme);
        if (!loading.value) {
          nextTick(() => {
            if (searchEl.value) searchEl.value.focus();
          });
        }
      }

      // 点击卡片立即采用；主进程会关闭窗口并把结果交给设置页。
      function select(app) {
        if (!app || !app.path) return;
        api.exePickerSelect({ path: app.path, name: app.name, process: app.process });
      }

      function chooseFirst() {
        const list = isWindows.value ? filteredWindows.value : filtered.value;
        if (list.length) select(list[0]);
      }

      function reload() {
        if (loading.value) return;
        api.exePickerReload();
      }

      async function browse() {
        const file = await api.exePickerBrowse();
        if (file && file.path) {
          api.exePickerSelect({
            path: file.path,
            name: file.name || '',
            process: file.process || '',
          });
        }
      }

      function cancel() {
        api.exePickerCancel();
      }

      onMounted(() => {
        api.onExePickerState(apply);
        api.exePickerReady();
        readyTimer = window.setTimeout(() => {
          visible.value = true;
        }, 30);
      });

      onBeforeUnmount(() => {
        clearTimeout(readyTimer);
      });

      return {
        apps,
        windows,
        mode,
        title,
        selectedPath,
        query,
        showSystem,
        loading,
        visible,
        searchEl,
        isWindows,
        itemCount,
        headingHint,
        searchPlaceholder,
        searchLabel,
        countText,
        filtered,
        filteredWindows,
        select,
        chooseFirst,
        reload,
        browse,
        cancel,
      };
    },
  };

  window.MiExePickerView = ExePickerView;
})();
