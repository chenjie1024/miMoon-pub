// 周报共享规则：周窗口、默认勾选、状态文案、工时、两段式文本生成。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MiWeekly = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STATUS_ORDER = ['backlog', 'todo', 'doing', 'testing', 'release', 'done', 'unknown'];
  const TASK_STATUS_LABELS = {
    backlog: '📥 待领取',
    todo: '📋 待办',
    doing: '🔄 推进中',
    testing: '🧪 测试中',
    release: '🚀 待发布',
    done: '✅ 已完成',
    unknown: '❓ 待确认',
  };
  const SUBTASK_STATUS_LABELS = {
    ...TASK_STATUS_LABELS,
    doing: '🔄 进行中',
  };
  const STATUS_TITLES = {
    backlog: '待领取',
    todo: '待办',
    doing: '进行中',
    testing: '测试中',
    release: '待发布',
    done: '已完成',
    unknown: '待确认',
  };
  const TASK_DETAIL_INDENT = '     ';
  const SUBTASK_DETAIL_TRUNCATE_INDENT = '     ';
  const MAX_TASK_DETAIL_LINES = 80;
  const MAX_SUBTASK_DETAIL_LINES = 12;
  // 周报工时显示模式：task 每个任务各显示一行，total 只汇总本周一段。
  const REPORT_WORK_MODES = ['task', 'total'];
  const DEFAULT_REPORT_OPTIONS = { showWork: true, workMode: 'task' };

  // 把旧状态列映射为周报的七状态。
  function normalizeStatus(value) {
    const raw = String(value || '').toLowerCase();
    if (raw === 'staging') return 'release';
    if (raw === 'review') return 'unknown';
    return STATUS_ORDER.includes(raw) ? raw : 'unknown';
  }

  // 读取任务状态。
  function taskStatus(task) {
    return normalizeStatus(task && (task.status || task.columnId));
  }

  // 读取子任务状态，兼容旧的 done 布尔值。
  function subtaskStatus(subtask) {
    const raw = String((subtask && subtask.status) || '').toLowerCase();
    if (raw === 'staging') return 'release';
    if (raw === 'review') return 'unknown';
    if (STATUS_ORDER.includes(raw)) return raw;
    return subtask && subtask.done ? 'done' : 'todo';
  }

  // 读取子任务数组，兼容 children 命名。
  function subtasksOf(item) {
    if (!item) return [];
    if (Array.isArray(item.subtasks)) return item.subtasks;
    if (Array.isArray(item.children)) return item.children;
    return [];
  }

  // 本地时区下周一 00:00 起的一周窗口。
  function getWeekWindow(now = Date.now()) {
    const date = new Date(now);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const start = date.getTime();
    const endDate = new Date(start);
    endDate.setDate(endDate.getDate() + 7);
    const end = endDate.getTime();
    const last = new Date(end - 1);
    const label = `${date.getMonth() + 1}月${date.getDate()}日 – ${last.getMonth() + 1}月${last.getDate()}日`;
    return { start, end, label, startDate: date, endDate };
  }

  // 判断任务是否进入周报候选。
  function isEligibleTask(task) {
    if (!task) return false;
    if (task.deletedAt || task.hiddenAt || task.finalizedAt) return false;
    return taskStatus(task) !== 'backlog';
  }

  // 判断任务是否默认勾选。
  function isDefaultChecked(task, weekStart) {
    if (!isEligibleTask(task)) return false;
    if (taskStatus(task) === 'todo') return true;
    return (
      Number(task.startedAt) >= weekStart ||
      Number(task.completedAt) >= weekStart ||
      Number(task.updatedAt) >= weekStart
    );
  }

  // 判断子任务分支是否还有开放项。
  function hasOpenSubtask(subtasks) {
    for (const item of Array.isArray(subtasks) ? subtasks : []) {
      if (!item || item.inReport === false) continue;
      const status = subtaskStatus(item);
      if (status === 'todo' || status === 'doing') return true;
      if (hasOpenSubtask(subtasksOf(item))) return true;
    }
    return false;
  }

  // 下周计划任务判定：自身或任意开放子任务为 todo/doing。
  function isNextWeekPlanTask(task) {
    if (!isEligibleTask(task)) return false;
    const status = taskStatus(task);
    if (status === 'todo' || status === 'doing') return true;
    return hasOpenSubtask(subtasksOf(task));
  }

  // 计算自然时长；暂停时冻结到 pausedAt。
  function taskDurationMs(task, now = Date.now()) {
    const start = Number(task && task.startedAt);
    if (!Number.isFinite(start) || start <= 0) return null;
    let end = Number(task.completedAt) || now;
    if (Number.isFinite(Number(task.pausedAt)) && Number(task.pausedAt) > 0) {
      end = Math.min(end, Number(task.pausedAt));
    }
    return Math.max(0, end - start);
  }

  // 计算折合工时：人工值优先，否则按 8/24 折算。
  function taskWorkMs(task, now = Date.now()) {
    const hours = task && task.workHours;
    if (hours != null && hours !== '' && Number.isFinite(Number(hours)) && Number(hours) >= 0) {
      return Number(hours) * 3600000;
    }
    const duration = taskDurationMs(task, now);
    return duration == null ? null : (duration * 8) / 24;
  }

  // 8 小时进位的工时格式化。
  function formatWorkHours(ms) {
    if (ms == null || !Number.isFinite(Number(ms))) return '';
    const totalMinutes = Math.max(0, Math.round(Number(ms) / 60000));
    if (totalMinutes < 60) return `${totalMinutes}分钟`;
    const hours = Number(ms) / 3600000;
    if (hours < 8) {
      const rounded = Math.round(hours * 10) / 10;
      return `${rounded}小时`;
    }
    const days = Math.floor(hours / 8);
    const remainHours = Math.round((hours - days * 8) * 10) / 10;
    return remainHours > 0 ? `${days}天${remainHours}小时` : `${days}天`;
  }

  // 清洗周报输出选项；默认值与旧输出保持一致（显示单任务工时）。
  function normalizeReportOptions(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      showWork: source.showWork !== false,
      workMode: REPORT_WORK_MODES.includes(source.workMode)
        ? source.workMode
        : DEFAULT_REPORT_OPTIONS.workMode,
    };
  }

  // 汇总一组任务的折合工时；没有任何可计算工时的任务时返回 null。
  function totalWorkMs(tasks, now = Date.now()) {
    let total = 0;
    let found = false;
    for (const task of Array.isArray(tasks) ? tasks : []) {
      const work = taskWorkMs(task, now);
      if (work == null) continue;
      total += work;
      found = true;
    }
    return found ? total : null;
  }

  // 把 HTML 详情提取为纯文本行；浏览器优先使用 DOMParser。
  function plainTextFromHtml(html) {
    const source = String(html == null ? '' : html);
    if (!source.trim()) return [];
    if (typeof DOMParser !== 'undefined') {
      try {
        const doc = new DOMParser().parseFromString(source, 'text/html');
        const blocks = Array.from(
          doc.body.querySelectorAll('p, li, h1, h2, h3, blockquote')
        );
        if (blocks.length) {
          const lines = [];
          for (const block of blocks) {
            if (block.tagName === 'LI' && block.parentElement.closest('li')) continue;
            const text = (block.textContent || '').replace(/\s+/g, ' ').trim();
            if (text) lines.push(text);
          }
          if (lines.length) return lines;
        }
        return (doc.body.textContent || '')
          .split(/\r?\n/)
          .map((line) => line.replace(/\s+/g, ' ').trim())
          .filter(Boolean);
      } catch {
        // Fall through to the regex parser.
      }
    }
    const decoded = source
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(p|div|li|h[1-3]|blockquote|ul|ol)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'");
    return decoded
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  }

  // 判断任务是否有可输出子任务。
  function hasReportSubtasks(task) {
    return subtasksOf(task).some((item) => item && item.inReport !== false);
  }

  // 生成当前段子任务行。
  function renderCurrentSubtasks(subtasks, depth, lines) {
    const indent = ' '.repeat(5 + Math.max(0, depth - 1) * 2);
    const detailIndent = `${indent}    · `;
    const visible = (Array.isArray(subtasks) ? subtasks : []).filter(
      (item) => item && item.inReport !== false
    );
    visible.forEach((item, index) => {
      const status = subtaskStatus(item);
      const remark = String(item.remark || item.note || '').trim();
      let line = `${indent}${index + 1}. ${String(item.title || '未命名子任务')} ${SUBTASK_STATUS_LABELS[status]}`;
      if (remark) line += `；${remark}`;
      lines.push(line);
      if (item.detailInReport !== false) {
        const detail = plainTextFromHtml(item.content || item.detail || '');
        detail.slice(0, MAX_SUBTASK_DETAIL_LINES).forEach((text) => {
          lines.push(`${detailIndent}${text}`);
        });
        if (detail.length > MAX_SUBTASK_DETAIL_LINES) {
          lines.push(
            `${SUBTASK_DETAIL_TRUNCATE_INDENT}· …（另有 ${detail.length - MAX_SUBTASK_DETAIL_LINES} 条未展开）`
          );
        }
      }
      renderCurrentSubtasks(subtasksOf(item), depth + 1, lines);
    });
  }

  // 生成下周段子任务行：跳过已完成行，上提其开放子孙。
  function renderNextSubtasks(subtasks, depth, lines, counters) {
    const indent = ' '.repeat(5 + Math.max(0, depth - 1) * 2);
    const detailIndent = `${indent}    · `;
    const counter = counters || {};
    for (const item of Array.isArray(subtasks) ? subtasks : []) {
      if (!item || item.inReport === false) continue;
      const status = subtaskStatus(item);
      const children = subtasksOf(item);
      if (status === 'done') {
        renderNextSubtasks(children, depth, lines, counter);
        continue;
      }
      counter[depth] = (counter[depth] || 0) + 1;
      const index = counter[depth];
      const remark = String(item.remark || item.note || '').trim();
      let line = `${indent}${index}. ${String(item.title || '未命名子任务')} ${SUBTASK_STATUS_LABELS[status]}`;
      if (remark) line += `；${remark}`;
      lines.push(line);
      if (item.detailInReport !== false) {
        const detail = plainTextFromHtml(item.content || item.detail || '');
        detail.slice(0, MAX_SUBTASK_DETAIL_LINES).forEach((text) => {
          lines.push(`${detailIndent}${text}`);
        });
        if (detail.length > MAX_SUBTASK_DETAIL_LINES) {
          lines.push(
            `${SUBTASK_DETAIL_TRUNCATE_INDENT}· …（另有 ${detail.length - MAX_SUBTASK_DETAIL_LINES} 条未展开）`
          );
        }
      }
      renderNextSubtasks(children, depth + 1, lines, {});
    }
  }

  // 生成单个任务块；options 决定工时是否输出以及输出粒度。
  function renderTaskBlock(task, section, number, now, options) {
    const report = options || DEFAULT_REPORT_OPTIONS;
    const lines = [`${number}. ${String(task.title || '').trim() || '未命名任务'}`];
    if (section === 'current') {
      const showTaskWork = report.showWork && report.workMode === 'task';
      const work = showTaskWork ? taskWorkMs(task, now) : null;
      const workLabel = work == null ? '' : ` 工时 ${formatWorkHours(work)}`;
      lines.push(`状态：${TASK_STATUS_LABELS[taskStatus(task)]}${workLabel}`);
    }
    const detail = plainTextFromHtml(task.note || task.detail || task.detailHtml || '');
    if (detail.length) {
      lines.push('详情:');
      detail.slice(0, MAX_TASK_DETAIL_LINES).forEach((text, index) => {
        lines.push(`${TASK_DETAIL_INDENT}${index + 1}. ${text}`);
      });
      if (detail.length > MAX_TASK_DETAIL_LINES) {
        lines.push(`  …（另有 ${detail.length - MAX_TASK_DETAIL_LINES} 条详情未展开）`);
      }
    }
    const subtasks = subtasksOf(task);
    const showSubtasks =
      section === 'current' ? hasReportSubtasks(task) : hasOpenSubtask(subtasks);
    if (showSubtasks) {
      lines.push('子任务:');
      if (section === 'current') {
        renderCurrentSubtasks(subtasks, 1, lines);
      } else {
        renderNextSubtasks(subtasks, 1, lines, {});
      }
    }
    return lines.join('\n');
  }

  // 生成完整周报文本；options.showWork 控制是否显示工时，workMode 控制单任务还是总工时。
  function buildReportText(tasks, checkedIds, now = Date.now(), options = {}) {
    const report = normalizeReportOptions(options);
    const checked = new Set(checkedIds || []);
    const selected = (Array.isArray(tasks) ? tasks : [])
      .filter((task) => task && checked.has(task.id) && isEligibleTask(task))
      .sort((left, right) => {
        const statusDiff =
          STATUS_ORDER.indexOf(taskStatus(left)) - STATUS_ORDER.indexOf(taskStatus(right));
        if (statusDiff !== 0) return statusDiff;
        return (Number(left.createdAt) || 0) - (Number(right.createdAt) || 0);
      });
    if (!selected.length) return '（请先在左侧勾选要纳入周报的任务）';
    const current = selected.filter((task) => taskStatus(task) !== 'todo');
    const next = selected.filter((task) => isNextWeekPlanTask(task));
    const currentBlocks = current.map((task, index) =>
      renderTaskBlock(task, 'current', index + 1, now, report)
    );
    // 总工时模式只在「本周工作」段尾补一行合计，任务行不再重复显示工时。
    if (report.showWork && report.workMode === 'total') {
      const total = totalWorkMs(current, now);
      if (total != null) currentBlocks.push(`总工时：${formatWorkHours(total)}`);
    }
    const nextBlocks = next.map((task, index) =>
      renderTaskBlock(task, 'next', index + 1, now, report)
    );
    const parts = ['本周工作:'];
    if (currentBlocks.length) parts.push(currentBlocks.join('\n'));
    parts.push('', '下周计划:');
    if (nextBlocks.length) parts.push(nextBlocks.join('\n'));
    return parts
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // 对候选任务按状态分组。
  function groupCandidates(tasks) {
    const groups = [];
    for (const status of STATUS_ORDER) {
      const list = (Array.isArray(tasks) ? tasks : []).filter(
        (task) => isEligibleTask(task) && taskStatus(task) === status
      );
      if (list.length) {
        groups.push({
          status,
          title: STATUS_TITLES[status],
          tasks: list,
        });
      }
    }
    return groups;
  }

  // 根据任务生成默认勾选集合。
  function defaultCheckedIds(tasks, weekStart) {
    return new Set(
      (Array.isArray(tasks) ? tasks : [])
        .filter((task) => isDefaultChecked(task, weekStart))
        .map((task) => task.id)
    );
  }

  return {
    STATUS_ORDER,
    STATUS_TITLES,
    TASK_STATUS_LABELS,
    SUBTASK_STATUS_LABELS,
    REPORT_WORK_MODES,
    DEFAULT_REPORT_OPTIONS,
    normalizeStatus,
    taskStatus,
    subtaskStatus,
    subtasksOf,
    getWeekWindow,
    isEligibleTask,
    isDefaultChecked,
    isNextWeekPlanTask,
    taskDurationMs,
    taskWorkMs,
    formatWorkHours,
    normalizeReportOptions,
    totalWorkMs,
    plainTextFromHtml,
    buildReportText,
    groupCandidates,
    defaultCheckedIds,
  };
});
