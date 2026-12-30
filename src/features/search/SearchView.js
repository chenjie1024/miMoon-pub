// 本地搜索窗：一个输入框同时搜索文件、工作台任务和快捷操作。
// 视觉与工作台 Ctrl+K 面板保持一致，结果由主进程索引异步返回。

(function () {
  const { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } = Vue;

  const icons = window.HeroIcons;
  const api = window.mimoon;
  const BAR_HEIGHT = 56;
  const PANEL_MAX_WIDTH = 580;
  const PANEL_MIN_WIDTH = 340;
  const PANEL_MAX_HEIGHT = 520;
  const MAX_VISIBLE_ROWS = 8;
  const ROW_HEIGHT = 50;
  const GROUP_HEAD_HEIGHT = 26;
  const FOOTER_HEIGHT = 40;
  const FILTER_ROW_HEIGHT = 34;
  const STATUS_LINE_HEIGHT = 28;
  const TOP_RATIO = 0.055;
  const TOP_MIN = 18;
  const CIRCLE_HOLD_MS = 100;
  const QUERY_DEBOUNCE_MS = 45;
  const CLOSE_ANIMATION_MS = 220;

  const SearchView = {
    template: `
      <div
        class="search-root cp-root"
        :class="{ 'is-open': shown }"
        @mousedown.self="requestClose"
      >
        <section
          class="cp-panel search-panel"
          :class="{ 'is-open': expanded, 'has-results': showBody }"
          :style="panelStyle"
          role="dialog"
          aria-modal="true"
          aria-label="本地搜索"
        >
          <header class="cp-bar">
            <span class="cp-search-icon icon" v-html="icon('search')"></span>
            <input
              ref="inputEl"
              v-model="keyword"
              class="cp-input"
              type="text"
              :placeholder="placeholder"
              autocomplete="off"
              spellcheck="false"
              role="combobox"
              aria-autocomplete="list"
              aria-controls="search-results"
              :aria-expanded="showBody"
              :aria-activedescendant="activeDescendant"
              @keydown.down.prevent="move(1)"
              @keydown.up.prevent="move(-1)"
              @keydown.right.prevent="cycleFilter(1)"
              @keydown.left.prevent="cycleFilter(-1)"
              @keydown.enter.exact.prevent="pickActive(false)"
              @keydown.ctrl.enter.prevent="pickActive(true)"
              @keydown.meta.enter.prevent="pickActive(true)"
              @keydown.esc.prevent="requestClose"
              @keydown.tab.prevent
            />
            <span v-if="loading" class="search-loading" aria-label="搜索中"></span>
            <span class="keycap cp-esc"><span class="keycap__body"><span class="keycap__face">Esc</span></span></span>
          </header>

          <div
            v-if="showBody && showFilters"
            class="search-filters"
            role="group"
            aria-label="按文件类型筛选"
          >
            <button
              v-for="chip in filterChips"
              :key="chip.value"
              class="search-filter"
              :class="{ active: filter === chip.value }"
              type="button"
              :aria-pressed="filter === chip.value"
              @mousedown.prevent
              @click="toggleFilter(chip.value)"
            >
              <span>{{ chip.label }}</span>
              <span class="search-filter-count">{{ chip.count }}</span>
            </button>
          </div>

          <div v-if="showBody" id="search-results" class="cp-body search-body" role="listbox">
            <template v-if="sections.length">
              <section v-for="section in sections" :key="section.key" class="cp-section">
                <header v-if="section.label" class="cp-group-head">
                  <span class="cp-group-dot" :style="{ background: section.accent }"></span>
                  <span class="cp-group-label">{{ section.label }}</span>
                  <span class="cp-group-count">{{ section.items.length }}</span>
                </header>
                <ul class="cp-list">
                  <li
                    v-for="row in section.items"
                    :id="'search-item-' + row.index"
                    :key="row.item.key"
                    class="cp-item search-item"
                    :class="{ active: row.index === activeIndex }"
                    role="option"
                    :aria-selected="row.index === activeIndex"
                    @mousedown.prevent="pick(row.item)"
                    @mouseenter="activeIndex = row.index"
                  >
                    <span
                      v-if="row.item.kind === 'file'"
                      class="cp-item-icon search-file-icon"
                      v-html="icon(row.item.isDir ? 'folder' : 'file')"
                    ></span>
                    <span
                      v-else-if="row.item.kind === 'task'"
                      class="cp-item-dot search-task-dot"
                    ></span>
                    <span
                      v-else-if="row.item.kind === 'app'"
                      class="cp-item-icon search-app-icon"
                      :style="row.item.icon ? {} : row.item.fallbackStyle"
                    >
                      <img v-if="row.item.icon" :src="row.item.icon" alt="" />
                      <template v-else>{{ row.item.initial }}</template>
                    </span>
                    <span
                      v-else
                      class="cp-item-icon icon"
                      v-html="icon(row.item.icon)"
                    ></span>
                    <span class="search-item-main">
                      <span class="search-item-name">{{ row.item.label }}</span>
                      <span v-if="row.item.sub" class="search-item-sub">{{ row.item.sub }}</span>
                    </span>
                    <span v-if="row.item.hint" class="cp-item-hint search-item-hint">
                      {{ row.item.hint }}
                    </span>
                  </li>
                </ul>
              </section>
            </template>
            <p v-else-if="isQuerying" class="cp-empty">
              {{ emptyText }}
            </p>
            <div v-if="!isQuerying && statusLine" class="search-status-line">
              <span v-if="statusBusy" class="search-loading" aria-hidden="true"></span>
              <span>{{ statusLine }}</span>
            </div>
          </div>

          <footer v-if="showBody" class="cp-footer search-footer">
            <span class="search-footer-text">{{ footerText }}</span>
            <span class="cp-keys">
              <kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>←</kbd><kbd>→</kbd> 筛选 <kbd>↵</kbd> 打开 <kbd>Esc</kbd>
            </span>
          </footer>
        </section>
      </div>
    `,
    // 初始化搜索、键盘导航与窗口显隐动画。
    setup() {
      const keyword = ref('');
      const shown = ref(false);
      const expanded = ref(false);
      const activeIndex = ref(0);
      const loading = ref(false);
      const acting = ref(false);
      const fileResults = ref([]);
      const appResults = ref([]);
      const taskResults = ref([]);
      const actionResults = ref([]);
      const filter = ref('all');
      const status = ref(null);
      const theme = ref('system');
      const errorText = ref('');
      const tookMs = ref(0);
      const viewportW = ref(window.innerWidth);
      const viewportH = ref(window.innerHeight);
      const inputEl = ref(null);

      let expandTimer = 0;
      let focusTimer = 0;
      let closeTimer = 0;
      let queryTimer = 0;
      let raf = 0;
      let requestSeq = 0;
      let closing = false;

      const icon = (name) => icons[name] || '';
      const isQuerying = computed(() => keyword.value.trim().length > 0);
      const showBody = computed(() => expanded.value);
      const placeholder = computed(() =>
        status.value && status.value.phase === 'scanning'
          ? '正在建立文件索引…'
          : '搜索本地文件、应用、任务或操作…'
      );

      // 取扩展名的小写形式；无扩展名或点开头文件返回空字符串。
      function fileExtension(name) {
        const dot = String(name || '').lastIndexOf('.');
        if (dot <= 0 || dot === name.length - 1) return '';
        return name.slice(dot + 1).toLowerCase().slice(0, 12);
      }

      // 当前选中的筛选：应用只看应用，文件/目录/扩展名只看文件。
      function matchesFileFilter(file) {
        if (filter.value === 'all') return true;
        if (filter.value === 'app' || filter.value === 'task') return false;
        if (filter.value === 'dir') return Boolean(file.isDir);
        if (filter.value === 'file') return !file.isDir;
        if (filter.value.startsWith('ext:')) {
          return !file.isDir && fileExtension(file.name) === filter.value.slice(4);
        }
        return true;
      }

      const filteredFileResults = computed(() =>
        fileResults.value.filter((file) => matchesFileFilter(file))
      );

      // 筛选顺序固定为 全部 → 应用 → 文件；文件夹和扩展名排在文件之后。
      const filterChips = computed(() => {
        const total =
          appResults.value.length +
          fileResults.value.length +
          taskResults.value.length +
          actionResults.value.length;
        const chips = [{ value: 'all', label: '全部', count: total }];
        if (appResults.value.length) {
          chips.push({ value: 'app', label: '应用', count: appResults.value.length });
        }
        let dirs = 0;
        let files = 0;
        const extensions = new Map();
        for (const file of fileResults.value) {
          if (file.isDir) {
            dirs += 1;
            continue;
          }
          files += 1;
          const ext = fileExtension(file.name);
          if (ext) extensions.set(ext, (extensions.get(ext) || 0) + 1);
        }
        if (files) chips.push({ value: 'file', label: '文件', count: files });
        if (taskResults.value.length) {
          chips.push({ value: 'task', label: '任务', count: taskResults.value.length });
        }
        if (dirs) chips.push({ value: 'dir', label: '文件夹', count: dirs });
        const ranked = Array.from(extensions.entries())
          .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
          .slice(0, 6);
        for (const [ext, count] of ranked) {
          chips.push({ value: `ext:${ext}`, label: ext.toUpperCase(), count });
        }
        return chips;
      });

      const showFilters = computed(
        () =>
          isQuerying.value &&
          (appResults.value.length > 0 ||
            fileResults.value.length > 0 ||
            taskResults.value.length > 0)
      );

      const emptyText = computed(() => {
        if (filter.value === 'app') return '没有匹配的应用';
        if (filter.value === 'task') return '没有匹配的任务';
        if (filter.value === 'file') return '没有匹配的文件';
        if (filter.value === 'dir') return '没有匹配的文件夹';
        if (filter.value.startsWith('ext:')) {
          return `没有匹配的 ${filter.value.slice(4).toUpperCase()} 文件`;
        }
        return loading.value ? '正在搜索…' : '没有匹配的文件、应用、任务或操作';
      });

      // 把不同来源的结果合并成按组展示的行。
      const sections = computed(() => {
        const groups = [];
        const showSecondary = filter.value === 'all';
        const showApps = filter.value === 'all' || filter.value === 'app';
        // 应用优先于文件：搜“微信”时不应该被大量文件名结果压在下面。
        if (showApps && appResults.value.length) {
          groups.push({
            key: 'apps',
            label: '应用',
            accent: '#4f7fe8',
            items: appResults.value.map((app) => ({
              kind: 'app',
              key: `app:${app.id}`,
              id: app.id,
              label: app.name,
              sub:
                app.description ||
                (app.source === 'running'
                  ? '正在运行'
                  : app.source === 'system'
                    ? 'Windows 系统应用'
                    : '已安装应用'),
              hint: '应用',
              icon: app.icon || '',
              initial: window.MiAppIcon
                ? window.MiAppIcon.fallbackText(app.name)
                : String(app.name || '?').trim().slice(0, 1),
              fallbackStyle: window.MiAppIcon
                ? window.MiAppIcon.fallbackStyle(app.name, app.path)
                : {},
            })),
          });
        }
        const files = filteredFileResults.value;
        if (files.length) {
          groups.push({
            key: 'files',
            label: '文件',
            accent: '#6f5cf1',
            items: files.map((file) => ({
              kind: 'file',
              key: `file:${file.path}`,
              label: file.name,
              sub: file.dir,
              hint: file.isDir ? '文件夹' : fileHint(file.name),
              path: file.path,
              isDir: file.isDir,
            })),
          });
        }
        // 文件类型筛选只关心文件；应用、任务和操作按各自筛选取舍。
        const showTasks = filter.value === 'all' || filter.value === 'task';
        if (showTasks && taskResults.value.length) {
          groups.push({
            key: 'tasks',
            label: '任务',
            accent: '#4f9d8a',
            items: taskResults.value.map((task) => ({
              kind: 'task',
              key: `task:${task.id}`,
              id: task.id,
              label: task.label,
              sub: '',
              hint: task.hint,
            })),
          });
        }
        if (showSecondary && actionResults.value.length) {
          groups.push({
            key: 'actions',
            label: '操作',
            accent: '#c9963c',
            items: actionResults.value.map((action) => ({
              kind: 'action',
              key: `action:${action.id}`,
              id: action.id,
              label: action.label,
              sub: '',
              hint: '',
              icon: action.icon,
            })),
          });
        }
        let index = 0;
        return groups.map((group) => ({
          ...group,
          items: group.items.map((item) => ({ item, index: index++ })),
        }));
      });

      const rows = computed(() => sections.value.flatMap((section) => section.items));
      const activeDescendant = computed(() =>
        showBody.value && rows.value.length ? `search-item-${activeIndex.value}` : undefined
      );

      // 计算面板宽度与顶部位置。
      const panelTop = computed(() => Math.max(TOP_MIN, Math.round(viewportH.value * TOP_RATIO)));
      const panelWidth = computed(() =>
        Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, viewportW.value - 48))
      );

      // 根据结果数量计算面板高度，超出时由结果区滚动。
      const panelHeight = computed(() => {
        if (!expanded.value) return BAR_HEIGHT;
        const heads = sections.value.length * GROUP_HEAD_HEIGHT;
        const visibleRows = Math.min(rows.value.length, MAX_VISIBLE_ROWS);
        const statusExtra = !isQuerying.value && statusLine.value ? STATUS_LINE_HEIGHT : 0;
        const filterExtra = showFilters.value ? FILTER_ROW_HEIGHT : 0;
        const desired =
          BAR_HEIGHT +
          filterExtra +
          heads +
          visibleRows * ROW_HEIGHT +
          FOOTER_HEIGHT +
          statusExtra;
        const available = Math.max(BAR_HEIGHT + FOOTER_HEIGHT, viewportH.value - panelTop.value - 18);
        return Math.min(desired, PANEL_MAX_HEIGHT, available);
      });

      const panelStyle = computed(() => {
        const width = expanded.value ? panelWidth.value : BAR_HEIGHT;
        return {
          left: `${Math.round((viewportW.value - width) / 2)}px`,
          top: `${panelTop.value}px`,
          width: `${width}px`,
          height: `${expanded.value ? panelHeight.value : BAR_HEIGHT}px`,
        };
      });

      // 只在索引未就绪、没有位置或出错时给一行状态；就绪后靠结果和底栏计数表达。
      const statusLine = computed(() => {
        const current = status.value;
        if (!current) return '索引服务启动中';
        if (current.phase === 'loading') return '正在载入索引…';
        if (current.phase === 'scanning') {
          return `正在建立索引 · ${formatNumber(current.entries || 0)} 项`;
        }
        if (current.phase === 'error') return current.error || '索引暂不可用';
        if (!current.entries) return '尚未添加索引位置';
        return '';
      });

      const statusBusy = computed(
        () =>
          Boolean(status.value) &&
          (status.value.phase === 'loading' || status.value.phase === 'scanning')
      );

      // 底栏只展示结果数量或就绪后的索引总数；构建中与错误由上方状态行表达。
      const footerText = computed(() => {
        if (errorText.value) return errorText.value;
        if (isQuerying.value) {
          if (loading.value) return '正在搜索…';
          const count = rows.value.length;
          return `${count} 个结果${tookMs.value ? ' · ' + Math.round(tookMs.value) + ' ms' : ''}`;
        }
        const current = status.value;
        if (!current || !current.entries) return '';
        if (current.phase !== 'ready') return '';
        return `索引 ${formatNumber(current.entries)} 项`;
      });

      // 文件右侧只标注有意义的类型：文件夹或扩展名；无扩展名不重复“文件”标签。
      function fileHint(name) {
        const dot = String(name || '').lastIndexOf('.');
        if (dot <= 0 || dot === name.length - 1) return '';
        return name.slice(dot + 1).toUpperCase().slice(0, 8);
      }

      // 千分位显示索引数量。
      function formatNumber(value) {
        const number = Number(value) || 0;
        return number.toLocaleString('zh-CN');
      }

      // 应用主题。
      function applyTheme(value) {
        theme.value = value || 'system';
        if (window.MiTheme) window.MiTheme.apply(theme.value);
      }

      // 用最近一次状态更新界面。
      function applyState(next) {
        if (!next) return;
        if (next.status) status.value = next.status;
        if (next.theme) applyTheme(next.theme);
      }

      // 请求一次搜索结果；只接受最新一次响应。
      async function runQuery() {
        const text = keyword.value.trim();
        const seq = ++requestSeq;
        loading.value = true;
        try {
          const result = await api.searchQuery(text);
          if (seq !== requestSeq) return;
          if (!result) {
            errorText.value = '搜索服务没有响应';
            return;
          }
          fileResults.value = Array.isArray(result.files) ? result.files : [];
          appResults.value = Array.isArray(result.apps) ? result.apps : [];
          taskResults.value = Array.isArray(result.tasks) ? result.tasks : [];
          actionResults.value = Array.isArray(result.actions) ? result.actions : [];
          status.value = result.status || status.value;
          tookMs.value = Number(result.tookMs) || 0;
          errorText.value = '';
          if (activeIndex.value >= rows.value.length) activeIndex.value = 0;
        } catch (error) {
          if (seq === requestSeq) errorText.value = '搜索失败，请重试';
        } finally {
          if (seq === requestSeq) loading.value = false;
        }
      }

      // 输入变化后稍作等待再请求，避免每个按键都打一次 IPC。
      watch(keyword, () => {
        errorText.value = '';
        filter.value = 'all';
        activeIndex.value = 0;
        window.clearTimeout(queryTimer);
        if (!keyword.value.trim()) {
          void runQuery();
          return;
        }
        loading.value = true;
        queryTimer = window.setTimeout(() => {
          void runQuery();
        }, QUERY_DEBOUNCE_MS);
      });

      // 点击类型标签筛选；再次点击当前标签恢复全部。
      function toggleFilter(value) {
        filter.value = filter.value === value ? 'all' : value;
        activeIndex.value = 0;
        nextTick(() => {
          const body = document.querySelector('.search-body');
          if (body) body.scrollTop = 0;
        });
      }

      // 左右方向键在「全部 / 应用 / 文件 …」之间切换，保持输入框焦点。
      function cycleFilter(delta) {
        const chips = filterChips.value;
        if (chips.length < 2) return;
        const current = chips.findIndex((chip) => chip.value === filter.value);
        const index = current < 0 ? 0 : current;
        const next = Math.max(0, Math.min(chips.length - 1, index + delta));
        if (next === index) return;
        filter.value = chips[next].value;
        activeIndex.value = 0;
        nextTick(() => {
          const body = document.querySelector('.search-body');
          if (body) body.scrollTop = 0;
        });
      }

      // 切换筛选后高亮重新从第一项开始。
      watch(filter, () => {
        activeIndex.value = 0;
      });

      // 更新视口尺寸与面板布局。
      function onResize() {
        viewportW.value = window.innerWidth;
        viewportH.value = window.innerHeight;
      }

      // 键盘上下移动高亮结果。
      function move(delta) {
        const total = rows.value.length;
        if (!total) return;
        activeIndex.value = (activeIndex.value + delta + total) % total;
        nextTick(() => {
          const item = document.getElementById(`search-item-${activeIndex.value}`);
          if (item) item.scrollIntoView({ block: 'nearest' });
        });
      }

      // 打开文件、工作台任务或执行操作。
      async function pick(item, reveal) {
        if (!item || acting.value) return;
        acting.value = true;
        errorText.value = '';
        try {
          if (item.kind === 'app') {
            const result = await api.openSearchApp(item.id);
            if (result && result.ok === false) {
              errorText.value = result.error || '应用打开失败';
            }
            return;
          }
          if (item.kind === 'file') {
            const result = await api.openSearchFile(item.path, Boolean(reveal));
            if (result && result.ok === false) {
              errorText.value = result.error || '打开失败';
            }
            return;
          }
          if (item.kind === 'task') {
            const result = await api.openSearchTask(item.id);
            if (result && result.ok === false) {
              errorText.value = result.error || '任务打开失败';
            }
            return;
          }
          if (item.kind === 'action') {
            const result = await api.runSearchAction(item.id);
            if (result && result.ok === false) errorText.value = '操作未执行';
          }
        } catch {
          errorText.value = '操作失败，请重试';
        } finally {
          acting.value = false;
        }
      }

      // 回车打开当前高亮项；文件支持 Ctrl+Enter 定位。
      function pickActive(reveal) {
        const row = rows.value[activeIndex.value];
        pick(row && row.item, reveal);
      }

      // 播放收起动画后让主进程隐藏窗口。
      function requestClose() {
        if (closing) return;
        closing = true;
        expanded.value = false;
        shown.value = false;
        window.clearTimeout(closeTimer);
        closeTimer = window.setTimeout(() => {
          api.closeSearch();
        }, CLOSE_ANIMATION_MS);
      }

      // 每次显示都重置输入、结果与动画。
      function onShow() {
        closing = false;
        window.clearTimeout(closeTimer);
        window.clearTimeout(queryTimer);
        requestSeq += 1;
        keyword.value = '';
        filter.value = 'all';
        fileResults.value = [];
        appResults.value = [];
        taskResults.value = [];
        actionResults.value = [];
        activeIndex.value = 0;
        errorText.value = '';
        tookMs.value = 0;
        loading.value = false;
        expanded.value = false;
        shown.value = false;
        void refreshState();
        void runQuery();
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          shown.value = true;
          window.clearTimeout(expandTimer);
          expandTimer = window.setTimeout(() => {
            expanded.value = true;
            window.clearTimeout(focusTimer);
            focusTimer = window.setTimeout(() => {
              if (inputEl.value) inputEl.value.focus();
            }, 80);
          }, CIRCLE_HOLD_MS);
        });
      }

      // 主进程主动隐藏时立即复位，下一次 show 再播放动画。
      function onHide() {
        window.clearTimeout(queryTimer);
        closing = false;
        window.clearTimeout(expandTimer);
        window.clearTimeout(focusTimer);
        window.clearTimeout(closeTimer);
        requestSeq += 1;
        expanded.value = false;
        shown.value = false;
      }

      // 拉取索引状态与主题。
      async function refreshState() {
        try {
          const next = await api.getSearchState();
          applyState(next);
        } catch {
          // 状态读取失败不影响搜索窗口显示。
        }
      }

      // 主进程推送索引进度。
      function onStatus(next) {
        if (!next) return;
        const wasBuilding =
          status.value &&
          (status.value.phase === 'scanning' || status.value.phase === 'loading');
        status.value = next;
        // 首次索引完成后自动重跑当前查询，避免用户停在“没有匹配”的空结果上。
        if (wasBuilding && next.phase === 'ready' && isQuerying.value) void runQuery();
      }

      // 设置变化时同步主题。
      function onSettings(next) {
        if (next && next.theme) applyTheme(next.theme);
      }

      // 全局 Escape 拖底处理。
      function onWindowKeydown(event) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        requestClose();
      }

      // /f 命令带过来的初始关键词：替换输入并立刻搜索。
      function onPrefill(payload) {
        const text = String((payload && payload.text) || '').trim();
        if (!text) return;
        window.clearTimeout(queryTimer);
        requestSeq += 1;
        keyword.value = text;
        filter.value = 'all';
        activeIndex.value = 0;
        void runQuery();
        nextTick(() => {
          if (inputEl.value) {
            inputEl.value.focus();
            inputEl.value.select();
          }
        });
      }

      // 挂载时注册事件并告诉主进程页面已就绪。
      onMounted(() => {
        window.addEventListener('keydown', onWindowKeydown);
        window.addEventListener('resize', onResize);
        api.onSearchShow(onShow);
        api.onSearchHide(onHide);
        api.onSearchPrefill(onPrefill);
        api.onSearchStatus(onStatus);
        api.onSettings(onSettings);
        api.searchReady();
        void refreshState();
        void runQuery();
      });

      // 卸载时清理动画与事件。
      onBeforeUnmount(() => {
        cancelAnimationFrame(raf);
        window.clearTimeout(expandTimer);
        window.clearTimeout(focusTimer);
        window.clearTimeout(closeTimer);
        window.clearTimeout(queryTimer);
        window.removeEventListener('keydown', onWindowKeydown);
        window.removeEventListener('resize', onResize);
      });

      return {
        keyword,
        filter,
        filterChips,
        showFilters,
        cycleFilter,
        shown,
        expanded,
        activeIndex,
        loading,
        isQuerying,
        showBody,
        sections,
        rows,
        activeDescendant,
        panelStyle,
        placeholder,
        statusLine,
        statusBusy,
        emptyText,
        footerText,
        inputEl,
        icon,
        move,
        toggleFilter,
        pick,
        pickActive,
        requestClose,
      };
    },
  };

  window.MiSearchView = SearchView;
})();
