// 工作台纯计算逻辑：日期、逾期、主题色、标签色与便签参数规范化。
// 不依赖 Vue 响应式状态，可被 WorkbenchView 与 Node 测试共同复用。

(function (root, factory) {
  const options =
    typeof window !== 'undefined' ? window.MiWorkbenchOptions : root.MiWorkbenchOptions;
  const api = factory(options);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiWorkbenchHelpers = api;
})(
  typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this,
  function (options) {
    const {
      COLUMN_ACCENTS,
      CUSTOM_ACCENTS,
      PRIORITY_LABELS,
      BUILTIN_TAG_IDS,
      TAG_COLORS,
      TAG_FALLBACK_COLORS,
    } = options;

    const pad = (value) => String(value).padStart(2, '0');

    function dayKey(value = new Date()) {
      return typeof value === 'string' ? value : localToday(value);
    }

    // 返回本地时区的今天日期字符串；date 参数用于测试注入。
    function localToday(date = new Date()) {
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    // 生成带前缀的前端唯一 ID。
    function uid(prefix) {
      const runtime = typeof window !== 'undefined' ? window : null;
      if (runtime && runtime.crypto && typeof runtime.crypto.randomUUID === 'function') {
        return `${prefix}-${runtime.crypto.randomUUID()}`;
      }
      return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    }

    // 把日期格式化为日期输入框值。
    function formatDateInput(date) {
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    // 计算状态列的主题色。
    function accentFor(column) {
      if (COLUMN_ACCENTS[column.id]) return COLUMN_ACCENTS[column.id];
      let hash = 0;
      for (let index = 0; index < column.id.length; index += 1) {
        hash = (hash * 31 + column.id.charCodeAt(index)) >>> 0;
      }
      return CUSTOM_ACCENTS[hash % CUSTOM_ACCENTS.length];
    }

    // 返回优先级的中文名称。
    function priorityLabel(priority) {
      return PRIORITY_LABELS[priority] || PRIORITY_LABELS.normal;
    }

    // 判断标签是否为默认标签。
    function isBuiltinTag(tag) {
      return Boolean(tag && BUILTIN_TAG_IDS.has(tag.id));
    }

    // 计算标签的主题色。
    function tagAccent(tag) {
      if (!tag) return TAG_COLORS.other;
      if (TAG_COLORS[tag.id]) return TAG_COLORS[tag.id];
      let hash = 0;
      for (let index = 0; index < tag.id.length; index += 1) {
        hash = (hash * 31 + tag.id.charCodeAt(index)) >>> 0;
      }
      return TAG_FALLBACK_COLORS[hash % TAG_FALLBACK_COLORS.length];
    }

    // 格式化截止日期的显示文本；有时间时一起显示。
    function formatDue(due, dueTime, today = new Date()) {
      const [year, month, day] = due.split('-').map(Number);
      if (!year || !month || !day) return due;
      const dateText = due === dayKey(today) ? '今天' : `${month}/${day}`;
      return dueTime ? `${dateText} ${dueTime}` : dateText;
    }

    // 判断任务是否已经逾期。
    function isOverdue(task, today = new Date()) {
      return Boolean(
        task.due && task.due < dayKey(today) && task.columnId !== 'done' && !task.finalizedAt
      );
    }

    // 生成全部任务页的模糊搜索文本。
    function allTaskSearchText(task, columns = [], tags = []) {
      if (!task) return '';
      const columnTitle = columns.find((column) => column.id === task.columnId)?.title || '未分类';
      const tagNames = (Array.isArray(task.tags) ? task.tags : [])
        .map((id) => tags.find((tag) => tag.id === id)?.title || '')
        .filter(Boolean);
      return [
        task.title,
        task.finalizedAt ? '大功告成' : columnTitle,
        columnTitle,
        priorityLabel(task.priority),
        task.due,
        ...tagNames,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
    }

    // 格式化时间戳用于详情展示。
    function formatTime(timestamp) {
      if (!timestamp) return '—';
      return new Date(timestamp).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }

    // 格式化全部任务表格中的完整日期。
    function formatTableTime(timestamp) {
      if (!timestamp) return '—';
      return new Date(timestamp).toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }

    // 校验并规范化纯色值。
    function normalizeSolid(value) {
      return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : '';
    }

    function weeklySource(weekly) {
      if (weekly) return weekly;
      return typeof window !== 'undefined' && window.MiWeekly ? window.MiWeekly : null;
    }

    // 读取任务折合工时小时数。
    function taskWorkHours(task, now, weekly) {
      const source = weeklySource(weekly);
      if (!task || !source) return null;
      const duration = source.taskWorkMs(task, now == null ? Date.now() : now);
      return duration == null ? null : duration / 3600000;
    }

    // 看板卡片上的当前工时；人工工时优先，否则按运行时长折算。
    function taskWorkHoursText(task, now, weekly) {
      const source = weeklySource(weekly);
      if (!task || !source) return '';
      const duration = source.taskWorkMs(task, now);
      return duration == null ? '' : source.formatWorkHours(duration);
    }

    // 任务是否处于工时暂停态；已完成任务不再计入暂停。
    function isTaskPaused(task) {
      return Boolean(task && task.pausedAt) && task.columnId !== 'done';
    }

    // 把数值限制在整数区间内，非法值回退原值。
    function noteInt(value, min, max, fallback) {
      const number = Number(value);
      if (!Number.isFinite(number)) return fallback;
      return Math.max(min, Math.min(max, Math.round(number)));
    }

    // 把透明度限制在 40%–100%。
    function noteOpacity(value, fallback) {
      const number = Number(value);
      if (!Number.isFinite(number)) return fallback;
      return Math.round(Math.max(0.4, Math.min(1, number)) * 100) / 100;
    }

    // 大功告成日期，例：11月26日 16:20。
    function achievedDate(task) {
      const stamp = Number(task && task.finalizedAt);
      if (!stamp) return '';
      const date = new Date(stamp);
      return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(
        date.getMinutes()
      )}`;
    }

    return {
      uid,
      localToday,
      formatDateInput,
      accentFor,
      priorityLabel,
      isBuiltinTag,
      tagAccent,
      formatDue,
      isOverdue,
      allTaskSearchText,
      formatTime,
      formatTableTime,
      normalizeSolid,
      taskWorkHours,
      taskWorkHoursText,
      isTaskPaused,
      noteInt,
      noteOpacity,
      achievedDate,
    };
  }
);
