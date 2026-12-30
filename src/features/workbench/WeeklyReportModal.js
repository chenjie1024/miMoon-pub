// 周报弹窗：左侧选择任务，右侧只读预览周报文本。
(function () {
  const { ref, computed, reactive, onMounted, onBeforeUnmount } = Vue;
  const weekly = window.MiWeekly;

  // 工时显示选项放在组件外，弹窗关闭后仍保留本次选择；默认与旧输出一致。
  const reportOptions = reactive({ showWork: true, workMode: 'task' });

  // 生成复制/下载使用的本地日期文件名。
  function dateStamp() {
    const date = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  const WeeklyReportModal = {
    props: {
      tasks: { type: Array, default: () => [] },
      weekStart: { type: Number, required: true },
      weekLabel: { type: String, default: '' },
    },
    emits: ['close'],
    template: `
      <div class="weekly-overlay" @click.self="$emit('close')">
        <section class="weekly-modal" role="dialog" aria-modal="true" aria-label="周报">
          <header class="weekly-head">
            <div>
              <span class="weekly-eyebrow">WEEKLY REPORT</span>
              <h2>周报</h2>
              <p>{{ weekLabel }}</p>
            </div>
            <button class="weekly-close" type="button" aria-label="关闭周报" @click="$emit('close')">
              <span class="icon" v-html="icon('close')"></span>
            </button>
          </header>

          <div class="weekly-body">
            <aside class="weekly-picker" aria-label="选择纳入周报的任务">
              <div class="weekly-picker-head">
                <b>选择任务</b>
                <span>已选 {{ checked.size }} 项</span>
              </div>
              <div v-if="groups.length" class="weekly-groups">
                <section v-for="group in groups" :key="group.status" class="weekly-group">
                  <h3>
                    <i :class="'status-' + group.status"></i>
                    {{ group.title }}
                    <em>{{ group.tasks.length }}</em>
                  </h3>
                  <label v-for="task in group.tasks" :key="task.id" class="weekly-task">
                    <span class="weekly-checkbox" :class="{ checked: checked.has(task.id) }">
                      <input
                        type="checkbox"
                        :checked="checked.has(task.id)"
                        @change="toggle(task.id)"
                      />
                      <svg viewBox="0 0 64 64" aria-hidden="true" class="weekly-check-svg">
                        <path
                          d="M 0 16 V 56 A 8 8 90 0 0 8 64 H 56 A 8 8 90 0 0 64 56 V 8 A 8 8 90 0 0 56 0 H 8 A 8 8 90 0 0 0 8 V 16 L 32 48 L 64 16 V 8 A 8 8 90 0 0 56 0 H 8 A 8 8 90 0 0 0 8 V 56 A 8 8 90 0 0 8 64 H 56 A 8 8 90 0 0 64 56 V 16"
                          pathLength="575.0541381835938"
                          class="weekly-check-path"
                        ></path>
                      </svg>
                    </span>
                    <span class="weekly-task-title">{{ task.title || '未命名任务' }}</span>
                  </label>
                </section>
              </div>
              <p v-else class="weekly-empty">暂无可纳入周报的任务。</p>
            </aside>

            <section class="weekly-preview" aria-label="周报预览">
              <div class="weekly-workbar">
                <label class="weekly-work-toggle">
                  <input
                    class="mi-toggle mi-toggle--sm"
                    type="checkbox"
                    role="switch"
                    v-model="reportOptions.showWork"
                  />
                  <span>显示工时</span>
                </label>
                <div
                  class="weekly-work-modes"
                  :class="{ disabled: !reportOptions.showWork }"
                  role="radiogroup"
                  aria-label="工时显示模式"
                >
                  <label :class="{ active: reportOptions.workMode === 'task' }">
                    <input
                      type="radio"
                      name="weekly-work-mode"
                      value="task"
                      v-model="reportOptions.workMode"
                      :disabled="!reportOptions.showWork"
                    />
                    <span>显示单任务时长</span>
                  </label>
                  <label :class="{ active: reportOptions.workMode === 'total' }">
                    <input
                      type="radio"
                      name="weekly-work-mode"
                      value="total"
                      v-model="reportOptions.workMode"
                      :disabled="!reportOptions.showWork"
                    />
                    <span>显示总任务时长</span>
                  </label>
                </div>
              </div>
              <textarea
                ref="textArea"
                class="weekly-text"
                readonly
                :value="reportText"
                aria-label="周报全文"
              ></textarea>
            </section>
          </div>

          <footer class="weekly-foot">
            <span class="weekly-hint">仅生成文本，不会修改任务数据</span>
            <div class="weekly-actions">
              <button class="wb-btn ghost" type="button" @click="$emit('close')">关闭</button>
              <button class="wb-btn ghost" type="button" @click="downloadMarkdown">下载 .md</button>
              <button class="wb-btn primary" type="button" @click="copyReport">
                {{ copied ? '已复制' : '复制全文' }}
              </button>
            </div>
          </footer>
        </section>
      </div>
    `,
    setup(props, { emit }) {
      const textArea = ref(null);
      const copied = ref(false);
      const generatedAt = ref(Date.now());
      const manualChecked = ref(null);
      let copyTimer = 0;

      // 读取周报共享图标。
      function icon(name) {
        return window.HeroIcons && window.HeroIcons[name] ? window.HeroIcons[name] : '';
      }

      // 默认勾选按任务状态和本周活动派生。
      const defaultChecked = computed(() =>
        weekly.defaultCheckedIds(props.tasks, props.weekStart)
      );

      // 手动勾选作为默认值的覆盖层；任务异步加载时默认值仍会自动补齐。
      const checked = computed(() => manualChecked.value ?? defaultChecked.value);

      // 按状态分组展示候选任务。
      const groups = computed(() => {
        const groups = weekly.groupCandidates(props.tasks);
        return groups.map((group) => ({
          ...group,
          tasks: group.tasks.slice().sort((left, right) => {
            return (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0);
          }),
        }));
      });

      // 生成与邮件共享的周报文本。
      const reportText = computed(() =>
        weekly.buildReportText(props.tasks, checked.value, generatedAt.value, reportOptions)
      );

      // 切换单个任务，首次操作时从默认勾选复制。
      function toggle(id) {
        const next = new Set(checked.value);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        manualChecked.value = next;
      }

      // 复制周报，沙箱拒绝时回退到 textarea。
      async function copyReport() {
        const text = reportText.value;
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          const area = textArea.value;
          if (area) {
            area.focus();
            area.select();
            document.execCommand('copy');
          }
        }
        copied.value = true;
        if (copyTimer) window.clearTimeout(copyTimer);
        copyTimer = window.setTimeout(() => {
          copied.value = false;
          copyTimer = 0;
        }, 1500);
      }

      // 下载 Markdown 文件。
      function downloadMarkdown() {
        const blob = new Blob([reportText.value], {
          type: 'text/markdown;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `周报-${dateStamp()}.md`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      // 监听 Escape 关闭弹窗。
      function onKeydown(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          emit('close');
        }
      }

      onMounted(() => {
        window.addEventListener('keydown', onKeydown, true);
      });

      onBeforeUnmount(() => {
        window.removeEventListener('keydown', onKeydown, true);
        if (copyTimer) window.clearTimeout(copyTimer);
      });

      return {
        textArea,
        copied,
        checked,
        reportOptions,
        groups,
        reportText,
        toggle,
        copyReport,
        downloadMarkdown,
        icon,
      };
    },
  };

  window.MiWeeklyReportModal = WeeklyReportModal;
})();
