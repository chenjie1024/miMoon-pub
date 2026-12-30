// 工作台全局搜索/多选弹窗组件。

(function () {
  const { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } = Vue;

  const icons = window.HeroIcons;
  const BAR_HEIGHT = 56;
  const PANEL_MAX_WIDTH = 580;
  const SIDE_GAP = 32;
  const MAX_RESULTS = 12;
  const MAX_MULTI_RESULTS = 500;
  const MAX_VISIBLE_ROWS = 7;
  const ROW_HEIGHT = 46;
  const GROUP_HEAD_HEIGHT = 26;
  const FOOTER_HEIGHT = 38;
  const MULTI_FOOTER_HEIGHT = 54;
  const TOP_RATIO = 0.14;
  const TOP_MIN = 26;
  const CIRCLE_HOLD_MS = 110;

  const CommandPalette = {
    props: {
      items: { type: Array, default: () => [] },
      mode: { type: String, default: 'single' },
      selectedIds: { type: Array, default: () => [] },
      showAll: { type: Boolean, default: false },
      placeholder: { type: String, default: '搜索任务或命令…' },
      ariaLabel: { type: String, default: '搜索任务' },
      emptyText: { type: String, default: '没有匹配的任务或命令' },
      confirmLabel: { type: String, default: '保存关联' },
    },
    emits: ['close', 'select', 'toggle', 'confirm'],
    template: `
      <Teleport to="body">
        <div
          class="cp-root"
          :class="{ 'is-open': shown }"
          @mousedown.self="requestClose"
        >
          <section
            class="cp-panel"
            :class="{ 'is-open': expanded, 'has-results': showList }"
            :style="panelStyle"
            role="dialog"
            aria-modal="true"
            :aria-label="ariaLabel"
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
                aria-controls="cp-results"
                :aria-expanded="showList"
                :aria-activedescendant="showList && results.length ? 'cp-item-' + activeIndex : undefined"
                @keydown.down.prevent="move(1)"
                @keydown.up.prevent="move(-1)"
                @keydown.enter.exact.prevent="pickActive"
                @keydown.ctrl.enter.prevent="confirmSelection"
                @keydown.meta.enter.prevent="confirmSelection"
                @keydown.esc.prevent="requestClose"
                @keydown.tab.prevent
              />
              <span class="keycap cp-esc"><span class="keycap__body"><span class="keycap__face">Esc</span></span></span>
            </header>

            <div v-if="showList" id="cp-results" class="cp-body" role="listbox" :aria-multiselectable="multiple">
              <template v-if="results.length">
                <section
                  v-for="section in sections"
                  :key="section.key"
                  class="cp-section"
                >
                  <header v-if="section.label" class="cp-group-head">
                    <span
                      class="cp-group-dot"
                      :style="{ background: section.accent || 'var(--cp-accent)' }"
                    ></span>
                    <span class="cp-group-label">{{ section.label }}</span>
                    <span class="cp-group-count">{{ section.items.length }}</span>
                  </header>
                  <ul class="cp-list">
                    <li
                      v-for="row in section.items"
                      :id="'cp-item-' + row.index"
                      :key="row.item.id"
                      class="cp-item"
                      :class="{ active: row.index === activeIndex, 'is-selected': isSelected(row.item) }"
                      role="option"
                      :aria-selected="isSelected(row.item)"
                      @mousedown.prevent="pick(row.item)"
                      @mouseenter="activeIndex = row.index"
                    >
                      <span
                        v-if="row.item.kind === 'task'"
                        class="cp-item-dot"
                        :style="{ background: row.item.color || 'var(--cp-accent)' }"
                      ></span>
                      <span v-else class="cp-item-icon icon" v-html="icon(row.item.icon)"></span>
                      <span class="cp-item-label">{{ row.item.label }}</span>
                      <span v-if="row.item.hint" class="cp-item-hint">{{ row.item.hint }}</span>
                      <span
                        v-if="multiple"
                        class="cp-item-check"
                        :class="{ checked: isSelected(row.item) }"
                        aria-hidden="true"
                      >
                        <span class="icon" v-html="icon('check')"></span>
                      </span>
                    </li>
                  </ul>
                </section>
              </template>
              <p v-else class="cp-empty">{{ emptyText }}</p>
            </div>

            <footer v-if="showList" class="cp-footer" :class="{ 'cp-footer--picker': multiple }">
              <template v-if="multiple">
                <span class="cp-selected-count"><b>{{ selectionCount }}</b> 项已选</span>
                <span class="cp-multi-hint">点击勾选 · Ctrl + Enter 保存</span>
                <div class="cp-multi-actions">
                  <button class="cp-action" type="button" @click="requestClose">取消</button>
                  <button class="cp-action cp-action--primary" type="button" @click="confirmSelection">
                    {{ confirmLabel }}
                  </button>
                </div>
              </template>
              <template v-else>
                <span>{{ results.length }} 个结果</span>
                <span class="cp-keys"><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>↵</kbd> 打开</span>
              </template>
            </footer>
          </section>
        </div>
      </Teleport>
    `,
    // 初始化搜索、结果分组、多选和弹窗动画。
    setup(props, { emit }) {
      const keyword = ref('');
      const shown = ref(false);
      const expanded = ref(false);
      const activeIndex = ref(0);
      const viewportW = ref(window.innerWidth);
      const viewportH = ref(window.innerHeight);
      const inputEl = ref(null);

      let expandTimer = 0;
      let focusTimer = 0;
      let closeTimer = 0;
      let raf = 0;
      let closing = false;

      const icon = (name) => icons[name] || '';
      // 判断当前是否为多选模式。
      const multiple = computed(() => props.mode === 'multiple');
      // 判断是否展开结果列表。
      const showList = computed(() => props.showAll || keyword.value.trim().length > 0);

      // 根据关键词过滤搜索结果。
      const results = computed(() => {
        const term = keyword.value.trim().toLowerCase();
        const source = term
          ? props.items.filter((item) =>
              `${item.label || ''} ${item.keywords || ''} ${item.hint || ''}`.toLowerCase().includes(term)
            )
          : props.items;
        return source.slice(0, multiple.value ? MAX_MULTI_RESULTS : MAX_RESULTS);
      });

      // 按状态分组搜索结果。
      const sections = computed(() => {
        const map = new Map();
        for (let index = 0; index < results.value.length; index += 1) {
          const item = results.value[index];
          const key = item.group || '';
          let section = map.get(key);
          if (!section) {
            section = {
              key,
              label: item.groupLabel || '',
              accent: item.groupAccent || '',
              items: [],
            };
            map.set(key, section);
          }
          section.items.push({ item, index });
        }
        return Array.from(map.values());
      });

      // 构建已选条目的快速查找集合。
      const selectedSet = computed(() => new Set(props.selectedIds));
      // 计算已选条目数量。
      const selectionCount = computed(() => props.selectedIds.length);

      // 取得条目的多选标识。
      function selectedId(item) {
        if (item.selectId != null) return item.selectId;
        if (item.taskId != null) return item.taskId;
        return item.id;
      }

      // 判断条目是否已经被选中。
      function isSelected(item) {
        return selectedSet.value.has(selectedId(item));
      }

      // 计算搜索面板宽度。
      const panelWidth = computed(() =>
        Math.min(PANEL_MAX_WIDTH, Math.max(300, viewportW.value - SIDE_GAP * 2))
      );

      // 计算搜索面板顶部位置。
      const panelTop = computed(() =>
        Math.max(TOP_MIN, Math.round(viewportH.value * TOP_RATIO))
      );

      // 根据结果数量计算面板高度。
      const panelHeight = computed(() => {
        if (!showList.value) return BAR_HEIGHT;
        const rows = Math.min(
          Math.max(results.value.length, 1),
          MAX_VISIBLE_ROWS + (multiple.value ? 1 : 0)
        );
        const groupHeaders = sections.value.reduce(
          (total, section) => total + (section.label ? GROUP_HEAD_HEIGHT : 0),
          0
        );
        const footerHeight = multiple.value ? MULTI_FOOTER_HEIGHT : FOOTER_HEIGHT;
        const desired = BAR_HEIGHT + groupHeaders + rows * ROW_HEIGHT + footerHeight;
        const available = Math.max(
          BAR_HEIGHT + footerHeight,
          viewportH.value - panelTop.value - 24
        );
        return Math.min(desired, multiple.value ? 590 : 440, available);
      });

      // 生成搜索面板的内联样式。
      const panelStyle = computed(() => {
        const width = expanded.value ? panelWidth.value : BAR_HEIGHT;
        return {
          left: `${Math.round((viewportW.value - width) / 2)}px`,
          top: `${panelTop.value}px`,
          width: `${width}px`,
          height: `${expanded.value ? panelHeight.value : BAR_HEIGHT}px`,
        };
      });

      watch(results, () => {
        activeIndex.value = 0;
      });

      // 更新搜索弹窗使用的视口尺寸。
      function onResize() {
        viewportW.value = window.innerWidth;
        viewportH.value = window.innerHeight;
      }

      // 用键盘上下移动高亮结果。
      function move(delta) {
        const total = results.value.length;
        if (!total) return;
        activeIndex.value = (activeIndex.value + delta + total) % total;
        nextTick(() => {
          const item = document.getElementById(`cp-item-${activeIndex.value}`);
          if (item) item.scrollIntoView({ block: 'nearest' });
        });
      }

      // 选择当前条目或切换多选状态。
      function pick(item) {
        if (!item || closing) return;
        if (multiple.value) {
          emit('toggle', item);
          return;
        }
        emit('select', item);
        requestClose();
      }

      // 选择当前高亮结果。
      function pickActive() {
        pick(results.value[activeIndex.value]);
      }

      // 发出多选确认事件。
      function confirmSelection() {
        if (!multiple.value) return;
        emit('confirm', [...props.selectedIds]);
      }

      // 播放收起动画并发出关闭事件。
      function requestClose() {
        if (closing) return;
        closing = true;
        expanded.value = false;
        shown.value = false;
        window.clearTimeout(closeTimer);
        closeTimer = window.setTimeout(() => emit('close'), 240);
      }

      // 处理搜索弹窗的全局 Escape。
      function onWindowKeydown(event) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        requestClose();
      }

      // 挂载时注册全局事件并播放展开动画。
      onMounted(() => {
        window.addEventListener('keydown', onWindowKeydown);
        window.addEventListener('resize', onResize);

        raf = requestAnimationFrame(() => {
          shown.value = true;
          expandTimer = window.setTimeout(() => {
            expanded.value = true;
          }, CIRCLE_HOLD_MS);
        });
        focusTimer = window.setTimeout(() => {
          if (inputEl.value) inputEl.value.focus();
        }, 120);
      });

      // 卸载时清理动画和全局事件。
      onBeforeUnmount(() => {
        cancelAnimationFrame(raf);
        window.clearTimeout(expandTimer);
        window.clearTimeout(focusTimer);
        window.clearTimeout(closeTimer);
        window.removeEventListener('keydown', onWindowKeydown);
        window.removeEventListener('resize', onResize);
      });

      return {
        keyword,
        shown,
        expanded,
        activeIndex,
        inputEl,
        multiple,
        showList,
        results,
        sections,
        selectionCount,
        panelStyle,
        placeholder: computed(() => props.placeholder),
        ariaLabel: computed(() => props.ariaLabel),
        emptyText: computed(() => props.emptyText),
        confirmLabel: computed(() => props.confirmLabel),
        icon,
        isSelected,
        move,
        pick,
        pickActive,
        confirmSelection,
        requestClose,
      };
    },
  };

  window.MiCommandPalette = CommandPalette;
})();
