// 便签窗口视图：固定任务列表、任务与子任务状态，以及窗口控制。

(function () {
  const { reactive, ref, computed, nextTick, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;
  const icons = window.HeroIcons;

  const SKINS = ['glass', 'frost', 'midnight', 'paper'];
  const SUBTASK_LABELS = { todo: '待办', doing: '进行中', done: '完成' };
  const SUBTASK_FLOW = { todo: 'doing', doing: 'done', done: 'todo' };

  // 把数值限制在整数区间内，非法值回退原值。
  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
  }

  // 把透明度限制在可读区间内。
  function clampOpacity(value, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.round(Math.max(0.4, Math.min(1, number)) * 100) / 100;
  }

  const NoteView = {
    template: `
      <div
        class="note-window note-skin"
        :data-skin="settings.skin"
        :style="{ '--note-opacity': settings.opacity }"
      >
        <section class="note-shell" :class="{ 'is-collapsed': collapsed }">
          <header class="note-head">
            <div class="note-brand">
              <span class="note-orb" aria-hidden="true"></span>
              <span class="note-brand-copy">
                <b>便签</b>
                <small>{{ summary }}</small>
              </span>
            </div>

            <div class="note-tools">
              <button
                class="note-tool note-tool--create"
                type="button"
                :class="{ on: composerOpen }"
                :title="composerOpen ? '收起新建任务' : '快捷创建任务'"
                :aria-label="composerOpen ? '收起新建任务' : '快捷创建任务'"
                :aria-expanded="composerOpen"
                @click="toggleComposer"
              ><span class="icon" v-html="icon('plus')"></span></button>

              <button
                class="note-tool note-tool--collapse"
                type="button"
                :class="{ on: collapsed }"
                :title="collapsed ? '展开列表' : '收起列表'"
                :aria-label="collapsed ? '展开列表' : '收起列表'"
                :aria-expanded="!collapsed"
                @click="toggleCollapsed"
              ><span class="icon" v-html="icon(collapsed ? 'chevronDown' : 'chevronUp')"></span></button>

              <button
                class="note-tool note-tool--pin"
                type="button"
                :class="{ on: settings.alwaysOnTop }"
                :title="settings.alwaysOnTop ? '取消置顶' : '窗口置顶'"
                :aria-label="settings.alwaysOnTop ? '取消置顶' : '窗口置顶'"
                :aria-pressed="settings.alwaysOnTop"
                @click="toggleAlwaysOnTop"
              ><span class="icon" v-html="icon('pin')"></span></button>

              <button
                class="note-tool note-tool--through"
                type="button"
                :class="{ on: settings.clickThrough }"
                :title="settings.clickThrough ? '关闭鼠标穿透' : '开启鼠标穿透'"
                :aria-label="settings.clickThrough ? '关闭鼠标穿透' : '开启鼠标穿透'"
                :aria-pressed="settings.clickThrough"
                @click="toggleClickThrough"
              ><span class="icon" v-html="icon('cursor')"></span></button>

              <button
                class="note-tool close"
                type="button"
                title="关闭便签"
                aria-label="关闭便签"
                @click="closeWindow"
              ><span class="icon" v-html="icon('close')"></span></button>
            </div>
          </header>

          <div v-if="settings.clickThrough && !collapsed" class="note-through" role="status">
            <span class="note-through-dot" aria-hidden="true"></span>
            鼠标穿透中 · 移到右上角按钮区即可恢复
          </div>

          <div v-if="!collapsed" class="note-body">
            <form
              v-if="composerOpen"
              class="note-composer"
              @submit.prevent="submitComposer"
              @keydown.esc.stop.prevent="closeComposer"
            >
              <header class="note-composer-head">
                <b>新建任务</b>
                <button class="note-composer-close" type="button" aria-label="收起新建任务" @click="closeComposer">
                  <span class="icon" v-html="icon('close')"></span>
                </button>
              </header>

              <input
                ref="composerInput"
                v-model="draftTitle"
                class="note-composer-input"
                maxlength="200"
                autocomplete="off"
                placeholder="任务标题"
                aria-label="任务标题"
                :disabled="composerSaving"
                @input="composerError = ''"
              />

              <div class="note-composer-status" role="radiogroup" aria-label="任务状态">
                <button
                  v-for="column in enabledColumns"
                  :key="'composer-' + column.id"
                  class="note-composer-pill"
                  type="button"
                  :class="{ active: draftColumnId === column.id }"
                  :style="{ '--col-accent': column.accent }"
                  :aria-pressed="draftColumnId === column.id"
                  :disabled="composerSaving"
                  @click="draftColumnId = column.id"
                ><i></i>{{ column.title }}</button>
              </div>

              <p v-if="composerError" class="note-composer-error">{{ composerError }}</p>

              <footer class="note-composer-foot">
                <span class="note-composer-hint">只填标题也能创建</span>
                <button class="note-composer-cancel" type="button" :disabled="composerSaving" @click="closeComposer">取消</button>
                <button
                  class="note-composer-submit"
                  type="submit"
                  :disabled="composerSaving || !enabledColumns.length"
                >{{ composerSaving ? '创建中…' : '创建并固定' }}</button>
              </footer>
            </form>

            <div v-if="loading" class="note-state">正在读取便签…</div>

            <div v-else-if="error" class="note-state">
              <div>
                <p>{{ error }}</p>
                <button class="note-link" type="button" @click="load">重新读取</button>
              </div>
            </div>

            <div v-else-if="!tasks.length" class="note-empty">
              <span class="note-empty-mark"><span class="icon" v-html="icon('note')"></span></span>
              <b>还没有固定的任务</b>
              <p>右键任务卡片，或点右上角 + 快捷新建任务。</p>
              <button class="note-link" type="button" @click="openWorkbench">打开工作台</button>
            </div>

            <template v-else>
              <div class="note-list" role="list">
                <article
                  v-for="task in tasks"
                  :key="task.id"
                  class="note-task"
                  :class="{ 'is-focus': focusId === task.id }"
                  :data-note-task="task.id"
                  role="listitem"
                >
                  <header class="note-task-head">
                    <button
                      class="note-status"
                      type="button"
                      :class="{ open: statusTaskId === task.id }"
                      :style="{ '--col-accent': accentOf(task.columnId) }"
                      :title="'任务状态：' + columnTitle(task.columnId) + '（点击修改）'"
                      :aria-expanded="statusTaskId === task.id"
                      @click="toggleStatusPicker(task.id)"
                    >
                      <i></i>
                      <span>{{ columnTitle(task.columnId) }}</span>
                      <span class="icon note-status-caret" v-html="icon(statusTaskId === task.id ? 'chevronUp' : 'chevronDown')"></span>
                    </button>

                    <button
                      class="note-unpin"
                      type="button"
                      title="移出便签"
                      aria-label="移出便签"
                      @click="unpin(task)"
                    ><span class="icon" v-html="icon('close')"></span></button>
                  </header>

                  <p
                    class="note-task-title"
                    title="在工作台中打开"
                    @click="openTask(task)"
                  >{{ task.title }}</p>

                  <p v-if="task.preview" class="note-task-preview">{{ task.preview }}</p>

                  <ul v-if="task.subtasks.length" class="note-subtasks">
                    <li
                      v-for="sub in task.subtasks"
                      :key="sub.id"
                      class="note-subtask"
                      :class="'is-' + sub.status"
                    >
                      <span class="note-subtask-title" :title="sub.title">{{ sub.title }}</span>
                      <button
                        class="note-subtask-state"
                        :class="'is-' + sub.status"
                        type="button"
                        :title="'子任务状态：' + subtaskLabel(sub.status) + '（点击切换）'"
                        @click="cycleSubtask(task, sub)"
                      ><i></i>{{ subtaskLabel(sub.status) }}</button>
                    </li>
                  </ul>

                  <div v-if="statusTaskId === task.id" class="note-status-row">
                    <button
                      v-for="column in enabledColumns"
                      :key="column.id"
                      class="note-status-pill"
                      type="button"
                      :class="{ active: task.columnId === column.id }"
                      :style="{ '--col-accent': column.accent }"
                      @click="setStatus(task, column.id)"
                    ><i></i>{{ column.title }}</button>
                  </div>
                </article>
              </div>

              <footer class="note-foot">
                <span class="note-foot-hint">右键工作台任务可继续固定</span>
                <button class="note-link" type="button" @click="openWorkbench">工作台</button>
              </footer>
            </template>
          </div>
        </section>

        <div v-if="toast" class="note-toast" role="status">{{ toast }}</div>
      </div>
    `,
    // 初始化便签数据、窗口状态与全部交互方法。
    setup() {
      const settings = reactive({
        skin: 'glass',
        width: 336,
        height: 480,
        opacity: 0.94,
        alwaysOnTop: true,
        clickThrough: false,
        collapsed: false,
      });
      const tasks = ref([]);
      const columns = ref([]);
      const loading = ref(true);
      const error = ref('');
      const statusTaskId = ref('');
      const focusId = ref('');
      const toast = ref('');
      const composerOpen = ref(false);
      const composerSaving = ref(false);
      const composerError = ref('');
      const composerInput = ref(null);
      const draftTitle = ref('');
      const draftColumnId = ref('');
      let toastTimer = 0;
      let focusTimer = 0;

      const icon = (name) => (icons && icons[name]) || '';
      const collapsed = computed(() => Boolean(settings.collapsed));
      const enabledColumns = computed(() => columns.value.filter((column) => column.enabled));
      const summary = computed(() => {
        const count = tasks.value.length;
        if (!count) return collapsed.value ? '等待固定任务' : '右键任务卡片固定';
        return collapsed.value ? `${count} 个固定任务` : `${count} 个任务 · 固定中`;
      });

      // 快捷创建任务默认落在待办，否则落在第一个启用状态。
      function defaultColumnId() {
        const todo = enabledColumns.value.find((column) => column.id === 'todo');
        if (todo) return todo.id;
        return enabledColumns.value.length ? enabledColumns.value[0].id : '';
      }

      // 合并主进程推送的便签快照。
      function applySnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return;
        if (snapshot.settings && typeof snapshot.settings === 'object') {
          const next = snapshot.settings;
          if (SKINS.includes(next.skin)) settings.skin = next.skin;
          settings.width = clampInt(next.width, 260, 620, settings.width);
          settings.height = clampInt(next.height, 320, 900, settings.height);
          settings.opacity = clampOpacity(next.opacity, settings.opacity);
          settings.alwaysOnTop = Boolean(next.alwaysOnTop);
          settings.clickThrough = Boolean(next.clickThrough);
          settings.collapsed = Boolean(next.collapsed);
        }
        tasks.value = Array.isArray(snapshot.pinned) ? snapshot.pinned : [];
        columns.value = Array.isArray(snapshot.columns) ? snapshot.columns : [];
        if (window.MiTheme) window.MiTheme.apply(snapshot.appearance || 'system');
        if (statusTaskId.value && !tasks.value.some((task) => task.id === statusTaskId.value)) {
          statusTaskId.value = '';
        }
        if (
          composerOpen.value &&
          !enabledColumns.value.some((column) => column.id === draftColumnId.value)
        ) {
          draftColumnId.value = defaultColumnId();
        }
        loading.value = false;
        error.value = '';
      }

      // 首次读取便签数据。
      async function load() {
        loading.value = true;
        error.value = '';
        try {
          applySnapshot(await api.getNoteState());
        } catch (loadError) {
          console.error('load note state failed', loadError);
          error.value = '读取便签失败，请稍后重试。';
        } finally {
          loading.value = false;
        }
      }

      // 查询状态列主题色。
      function accentOf(columnId) {
        const column = columns.value.find((item) => item.id === columnId);
        return column ? column.accent : '#7f89a3';
      }

      // 查询状态列标题。
      function columnTitle(columnId) {
        const column = columns.value.find((item) => item.id === columnId);
        return column ? column.title : '未分类';
      }

      // 子任务状态文案。
      function subtaskLabel(status) {
        return SUBTASK_LABELS[status] || SUBTASK_LABELS.todo;
      }

      // 显示顶部短提示。
      function showToast(message) {
        toast.value = message;
        if (toastTimer) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
          toast.value = '';
          toastTimer = 0;
        }, 2600);
      }

      // 展开或收起某个任务的状态选择。
      function toggleStatusPicker(taskId) {
        statusTaskId.value = statusTaskId.value === taskId ? '' : taskId;
      }

      // 修改任务状态。
      async function setStatus(task, columnId) {
        statusTaskId.value = '';
        if (!task || task.columnId === columnId) return;
        try {
          applySnapshot(await api.setNoteTaskStatus(task.id, columnId));
        } catch (updateError) {
          console.error('set note task status failed', updateError);
          showToast('状态更新失败，请重试');
        }
      }

      // 按 待办 → 进行中 → 完成 → 待办 轮换子任务状态。
      async function cycleSubtask(task, sub) {
        if (!task || !sub) return;
        const next = SUBTASK_FLOW[sub.status] || 'todo';
        try {
          applySnapshot(await api.setNoteSubtaskStatus(task.id, sub.id, next));
        } catch (updateError) {
          console.error('set note subtask status failed', updateError);
          showToast('子任务状态更新失败');
        }
      }

      // 把任务移出便签。
      async function unpin(task) {
        if (!task) return;
        try {
          applySnapshot(await api.unpinNoteTask(task.id));
          showToast('已移出便签');
        } catch (unpinError) {
          console.error('unpin note task failed', unpinError);
          showToast('移出失败，请重试');
        }
      }

      // 在工作台打开任务详情。
      function openTask(task) {
        if (!task) return;
        api.openNoteTask(task.id);
      }

      // 打开工作台。
      function openWorkbench() {
        api.openWorkbench();
      }

      // 关闭便签窗口。
      function closeWindow() {
        api.closeNote();
      }

      // 打开快捷创建任务表单；收起状态会先展开列表。
      function openComposer() {
        composerOpen.value = true;
        composerError.value = '';
        if (
          !draftColumnId.value ||
          !enabledColumns.value.some((column) => column.id === draftColumnId.value)
        ) {
          draftColumnId.value = defaultColumnId();
        }
        if (collapsed.value) {
          settings.collapsed = false;
          api.setNoteWindow({ collapsed: false }).then(applySnapshot).catch(() => {});
        }
        nextTick(() => {
          if (composerInput.value) composerInput.value.focus();
        });
      }

      // 收起快捷创建任务表单并清空草稿。
      function closeComposer() {
        composerOpen.value = false;
        composerSaving.value = false;
        composerError.value = '';
        draftTitle.value = '';
      }

      // 切换快捷创建任务表单。
      function toggleComposer() {
        if (composerOpen.value) closeComposer();
        else openComposer();
      }

      // 创建任务并固定到便签。
      async function submitComposer() {
        if (composerSaving.value) return;
        const title = draftTitle.value.trim();
        if (!title) {
          composerError.value = '请输入任务标题';
          nextTick(() => {
            if (composerInput.value) composerInput.value.focus();
          });
          return;
        }
        if (!enabledColumns.value.length) {
          composerError.value = '暂无可用的任务状态';
          return;
        }
        const columnId = draftColumnId.value || defaultColumnId();
        composerSaving.value = true;
        composerError.value = '';
        try {
          const snapshot = await api.createNoteTask({ title, columnId });
          if (!snapshot) throw new Error('empty snapshot');
          if (snapshot.error === 'limit') {
            applySnapshot(snapshot);
            closeComposer();
            showToast('任务已创建，但便签最多固定 40 个');
            return;
          }
          if (snapshot.error) {
            composerError.value = '创建失败，请重试';
            return;
          }
          applySnapshot(snapshot);
          closeComposer();
          showToast('已创建任务并固定到便签');
          if (snapshot.createdTaskId) focusTask(snapshot.createdTaskId);
        } catch (createError) {
          console.error('create note task failed', createError);
          composerError.value = '创建失败，请重试';
        } finally {
          composerSaving.value = false;
        }
      }

      // 收起或展开列表。
      async function toggleCollapsed() {
        settings.collapsed = !settings.collapsed;
        try {
          applySnapshot(await api.setNoteWindow({ collapsed: settings.collapsed }));
        } catch (collapseError) {
          console.error('toggle note collapse failed', collapseError);
        }
      }

      // 切换窗口置顶。
      async function toggleAlwaysOnTop() {
        settings.alwaysOnTop = !settings.alwaysOnTop;
        try {
          applySnapshot(await api.setNoteWindow({ alwaysOnTop: settings.alwaysOnTop }));
        } catch (topError) {
          console.error('toggle note always on top failed', topError);
        }
      }

      // 切换鼠标穿透。
      async function toggleClickThrough() {
        settings.clickThrough = !settings.clickThrough;
        try {
          applySnapshot(await api.setNoteWindow({ clickThrough: settings.clickThrough }));
        } catch (throughError) {
          console.error('toggle note click through failed', throughError);
        }
        if (settings.clickThrough) showToast('已开启鼠标穿透 · 右上角按钮可恢复');
      }

      // 工作台固定任务后滚动到目标卡片并高亮。
      function focusTask(taskId) {
        const id = String(taskId || '');
        if (!id) return;
        focusId.value = id;
        if (focusTimer) window.clearTimeout(focusTimer);
        focusTimer = window.setTimeout(() => {
          focusId.value = '';
          focusTimer = 0;
        }, 1800);
        nextTick(() => {
          const node = document.querySelector('[data-note-task="' + id + '"]');
          if (node && typeof node.scrollIntoView === 'function') {
            node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          }
        });
      }

      // 点击卡片外部时收起状态选择。
      function onDocumentPointerDown(event) {
        if (!statusTaskId.value) return;
        const target = event.target;
        if (target instanceof Element && target.closest('.note-task')) return;
        statusTaskId.value = '';
      }

      // Esc 优先收起新建表单，其次收起状态选择。
      function onKeydown(event) {
        if (event.key !== 'Escape') return;
        if (composerOpen.value) {
          event.preventDefault();
          closeComposer();
          return;
        }
        if (statusTaskId.value) {
          statusTaskId.value = '';
        }
      }

      onMounted(() => {
        api.onNoteChanged((snapshot) => applySnapshot(snapshot));
        api.onNoteFocus((payload) => focusTask(payload && payload.taskId));
        window.addEventListener('pointerdown', onDocumentPointerDown, true);
        window.addEventListener('keydown', onKeydown);
        load();
      });

      onBeforeUnmount(() => {
        if (toastTimer) window.clearTimeout(toastTimer);
        if (focusTimer) window.clearTimeout(focusTimer);
        window.removeEventListener('pointerdown', onDocumentPointerDown, true);
        window.removeEventListener('keydown', onKeydown);
      });

      return {
        settings,
        tasks,
        columns,
        loading,
        error,
        statusTaskId,
        focusId,
        toast,
        composerOpen,
        composerSaving,
        composerError,
        composerInput,
        draftTitle,
        draftColumnId,
        collapsed,
        enabledColumns,
        summary,
        icon,
        load,
        accentOf,
        columnTitle,
        subtaskLabel,
        toggleStatusPicker,
        setStatus,
        cycleSubtask,
        unpin,
        openTask,
        openWorkbench,
        closeWindow,
        toggleComposer,
        closeComposer,
        submitComposer,
        toggleCollapsed,
        toggleAlwaysOnTop,
        toggleClickThrough,
      };
    },
  };

  window.MiNoteView = NoteView;
})();
