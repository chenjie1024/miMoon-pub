// 本地搜索编排：把文件索引、工作台任务和快捷操作合并成一次搜索结果。
// 打开文件前会再次校验路径确实位于当前索引范围内，避免渲染层越权访问任意路径。

const fs = require('fs');
const path = require('path');
const {
  createSearchEngine,
  isPathInside,
  tokenize,
} = require('./file-search-engine.cjs');

const MAX_FILE_RESULTS = 60;
const MAX_TASK_RESULTS = 6;
const MAX_QUERY_CHARS = 120;

// 搜索窗里的快捷操作；关键词用于和输入内容一起过滤。
const ACTIONS = Object.freeze([
  Object.freeze({
    id: 'new-task',
    label: '新建任务',
    hint: '操作',
    icon: 'plus',
    keywords: '新建 任务 create quick add',
  }),
  Object.freeze({
    id: 'workbench',
    label: '打开工作台',
    hint: '页面',
    icon: 'workbench',
    keywords: '工作台 看板 workbench board',
  }),
  Object.freeze({
    id: 'widgets',
    label: '打开小工具',
    hint: '页面',
    icon: 'square2Stack',
    keywords: '小工具 组件 widgets tools',
  }),
  Object.freeze({
    id: 'convert',
    label: '打开格式转换',
    hint: '工具',
    icon: 'arrowPath',
    keywords: '格式 转换 convert 图片 pdf 文档',
  }),
  Object.freeze({
    id: 'settings',
    label: '打开设置',
    hint: '页面',
    icon: 'settings',
    keywords: '设置 偏好 settings',
  }),
  Object.freeze({
    id: 'rebuild',
    label: '重建文件索引',
    hint: '搜索',
    icon: 'arrowPath',
    keywords: '重建 刷新 索引 rebuild reindex search',
  }),
]);

// 去掉富文本标签，只保留用于匹配的文字。
function plainText(value) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 清洗查询词：单行、限长；空字符串表示展示快捷操作与索引状态。
function normalizeQuery(value) {
  return String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_CHARS);
}

// 按标题、备注和状态列搜索工作台任务。
function searchTasks(board, text, limit = MAX_TASK_RESULTS) {
  const tokens = tokenize(text);
  if (!tokens.length || !board || !Array.isArray(board.tasks)) return [];
  const fullQuery = tokens.join(' ');
  const columns = new Map(
    (Array.isArray(board.columns) ? board.columns : []).map((column) => [column.id, column])
  );
  const matches = [];
  for (const task of board.tasks) {
    if (!task || task.deletedAt) continue;
    const title = String(task.title || '').trim();
    const note = plainText(task.note);
    const column = columns.get(task.columnId);
    const columnTitle = column ? String(column.title || '') : '未分类';
    const haystack = `${title} ${note} ${columnTitle}`.toLowerCase();
    if (!tokens.every((token) => haystack.includes(token))) continue;
    const lowerTitle = title.toLowerCase();
    let score = 500;
    if (lowerTitle === fullQuery) score = 1000;
    else if (lowerTitle.startsWith(tokens[0])) score = 820;
    else if (lowerTitle.includes(tokens[0])) score = 680;
    if (note.toLowerCase().includes(tokens[0])) score -= 10;
    matches.push({
      score,
      updatedAt: Number(task.updatedAt) || 0,
      item: {
        id: task.id,
        label: title || '未命名任务',
        hint: columnTitle,
        groupLabel: '任务',
      },
    });
  }
  matches.sort((left, right) => right.score - left.score || right.updatedAt - left.updatedAt);
  return matches.slice(0, limit).map((match) => match.item);
}

// 按输入过滤快捷操作；空查询展示最常用的三项。
function searchActions(text) {
  const tokens = tokenize(text);
  const list = tokens.length ? ACTIONS : ACTIONS.slice(0, 4);
  return list
    .filter(
      (action) =>
        !tokens.length ||
        tokens.every((token) =>
          `${action.label} ${action.keywords}`.toLowerCase().includes(token)
        )
    )
    .slice(0, 4)
    .map((action) => ({
      id: action.id,
      label: action.label,
      hint: action.hint,
      icon: action.icon,
      groupLabel: '操作',
    }));
}

// 创建本地搜索服务。
function createFileSearch({
  cachePath = '',
  getRoots,
  getBoard,
  openPath,
  revealPath,
  onStatus,
} = {}) {
  const engine = createSearchEngine({ cachePath, onStatus });

  // 读取当前设置中的搜索范围。
  function rootsFromSettings() {
    try {
      const roots = typeof getRoots === 'function' ? getRoots() : [];
      return Array.isArray(roots) ? roots : [];
    } catch {
      return [];
    }
  }

  // 启动索引；优先加载快照，没有快照时后台扫描。
  function start(options) {
    return engine.start(rootsFromSettings(), options);
  }

  // 搜索范围变化后重建索引。
  function setRoots(roots) {
    return engine.start(Array.isArray(roots) ? roots : rootsFromSettings());
  }

  // 合并文件、任务与操作结果。
  function query(payload) {
    const text = normalizeQuery(payload && payload.text);
    const started = performance.now();
    const fileResult = text
      ? engine.query(text, MAX_FILE_RESULTS)
      : { items: [], total: engine.status().entries, tookMs: 0 };
    const tasks = text ? searchTasks(getBoard ? getBoard() : null, text) : [];
    const actions = searchActions(text);
    return {
      text,
      files: fileResult.items,
      tasks,
      actions,
      total: fileResult.total,
      tookMs: Math.max(1, Math.round((performance.now() - started) * 10) / 10),
      status: engine.status(),
    };
  }

  // 校验路径确实在当前索引范围内，防止渲染层构造任意路径。
  function pathAllowed(filePath) {
    const roots = engine.getRoots();
    return roots.some((root) => isPathInside(filePath, root));
  }

  // 打开搜索到的文件 / 文件夹，或直接在资源管理器中定位。
  async function openFile(payload) {
    const raw = payload && typeof payload === 'object' ? payload : {};
    const text = String(raw.path == null ? '' : raw.path).trim();
    if (!text || text.length > 1024 || !path.isAbsolute(text)) {
      return { ok: false, error: '路径无效' };
    }
    let resolved = '';
    try {
      resolved = path.resolve(text);
    } catch {
      return { ok: false, error: '路径无效' };
    }
    if (!pathAllowed(resolved)) return { ok: false, error: '不在索引范围内' };
    let realPath = resolved;
    try {
      // 目录联接 / 符号链接可能把索引内的路径指向索引范围外，按真实路径再校验一次。
      realPath = await fs.promises.realpath(resolved);
    } catch {
      return { ok: false, error: '文件或文件夹已不存在' };
    }
    if (!pathAllowed(realPath)) return { ok: false, error: '不在索引范围内' };
    try {
      const info = await fs.promises.stat(realPath);
      if (!info.isFile() && !info.isDirectory()) {
        return { ok: false, error: '无法打开该类型' };
      }
    } catch {
      return { ok: false, error: '文件或文件夹已不存在' };
    }
    if (raw.reveal) {
      try {
        revealPath(realPath);
      } catch (error) {
        return { ok: false, error: String((error && error.message) || error || '定位失败') };
      }
      return { ok: true };
    }
    try {
      const error = await openPath(realPath);
      if (error) return { ok: false, error: String(error) };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error || '打开失败') };
    }
    return { ok: true };
  }

  // 状态快照，供设置页和搜索窗展示。
  function status() {
    return engine.status();
  }

  // 强制重建索引。
  function rebuild() {
    return engine.rebuild();
  }

  // 闲置时释放内存索引与目录监听（保留快照），下次 search 会自动 start 恢复。
  function pause() {
    return engine.pause();
  }

  // 退出应用时释放监听与定时器。
  function stop() {
    engine.stop();
  }

  return {
    start,
    setRoots,
    query,
    openFile,
    rebuild,
    pause,
    stop,
    status,
    actions: ACTIONS,
  };
}

module.exports = {
  MAX_FILE_RESULTS,
  MAX_TASK_RESULTS,
  ACTIONS,
  normalizeQuery,
  plainText,
  searchTasks,
  searchActions,
  createFileSearch,
};
