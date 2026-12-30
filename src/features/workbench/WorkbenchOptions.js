// 工作台静态配置：状态、优先级、外观、便签与标签的只读选项。
// 不依赖 DOM/Vue，供 WorkbenchView 与 Node 测试共同复用。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiWorkbenchOptions = api;
})(
  typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this,
  function () {
    const BUILTIN_IDS = new Set([
      'backlog',
      'todo',
      'doing',
      'testing',
      'release',
      'review',
      'unknown',
      'done',
    ]);

    const PROGRAMMER_COLUMNS = ['backlog', 'todo', 'doing', 'testing', 'release', 'done'];
    const CLERICAL_COLUMNS = ['todo', 'doing', 'done'];

    const COLUMN_ACCENTS = {
      backlog: '#7f89a3',
      todo: '#5b7cf0',
      doing: '#e9923f',
      testing: '#3aab96',
      release: '#8b6ce8',
      review: '#d97878',
      unknown: '#d97878',
      done: '#35a46a',
    };

    const CUSTOM_ACCENTS = ['#6f8ff5', '#39a9bd', '#cc8550', '#a078da', '#4fae78', '#cf6f92'];

    const MAX_COLUMNS = 20;
    const MAX_VISIBLE_COLUMNS = 7;
    const FIXED_COLUMN_ID = 'todo';
    const ALL_PRESET_COLUMNS = [
      'backlog',
      'todo',
      'doing',
      'testing',
      'release',
      'unknown',
      'done',
    ];

    const PRIORITY_LABELS = { low: '低', normal: '中', high: '高' };

    const PRESETS = [
      {
        id: 'programmer',
        title: '程序员',
        description: '领取、待办、开发、测试、发布',
      },
      {
        id: 'clerical',
        title: '文职',
        description: '待办、进行中、已完成',
      },
      {
        id: 'all',
        title: '全部状态',
        description: '启用核心 7 个状态',
      },
    ];

    const appearanceModes = [
      { id: 'light', label: '白昼' },
      { id: 'dark', label: '黑夜' },
      { id: 'system', label: '跟随系统' },
    ];

    const backgroundPresets = [
      {
        id: 'sun',
        label: '暖光',
        note: '#FFFFD0 → #D2CDFF',
        style: { background: 'linear-gradient(135deg, #FFFFD0 0%, #D2CDFF 100%)' },
      },
      {
        id: 'blush',
        label: '霞雾',
        note: '#DBDDFF → #FFD0D0',
        style: { background: 'linear-gradient(135deg, #DBDDFF 0%, #FFD0D0 100%)' },
      },
    ];

    const solidSwatches = ['#EEF2FB', '#FFF7E6', '#EAF8F2', '#F5ECFF'];

    const settingsSections = [
      { id: 'appearance', label: '外观', note: '主题与背景', accent: '#8ca7ff' },
      { id: 'tags', label: '任务标签', note: '默认与自定义', accent: '#68c9b7' },
      { id: 'status', label: '状态模块', note: '流程与模板', accent: '#a58af5' },
      { id: 'note', label: '便签', note: '尺寸与皮肤', accent: '#6ec7bd' },
    ];

    const noteSizePresets = [
      { id: 'compact', label: '小巧', width: 300, height: 400 },
      { id: 'standard', label: '标准', width: 336, height: 480 },
      { id: 'wide', label: '宽屏', width: 420, height: 620 },
    ];

    const noteSkins = [
      { id: 'glass', label: '液态玻璃', note: '通透高光 · 默认' },
      { id: 'frost', label: '磨砂白', note: '柔和哑光' },
      { id: 'midnight', label: '午夜蓝', note: '深色低亮' },
      { id: 'paper', label: '暖纸', note: '奶油质感' },
    ];

    const BUILTIN_TAG_IDS = new Set(['bug', 'feature', 'docs', 'improvement', 'refactor', 'other']);

    const TAG_COLORS = {
      bug: '#e46472',
      feature: '#6f8cff',
      docs: '#3ab7a3',
      improvement: '#e2a53a',
      refactor: '#a17cf2',
      other: '#8d97a9',
    };

    const TAG_FALLBACK_COLORS = ['#df7f9d', '#7c9cf5', '#55b7a8', '#e0a952', '#a987ef', '#8f9aac'];

    return {
      BUILTIN_IDS,
      PROGRAMMER_COLUMNS,
      CLERICAL_COLUMNS,
      COLUMN_ACCENTS,
      CUSTOM_ACCENTS,
      MAX_COLUMNS,
      MAX_VISIBLE_COLUMNS,
      FIXED_COLUMN_ID,
      ALL_PRESET_COLUMNS,
      PRIORITY_LABELS,
      PRESETS,
      appearanceModes,
      backgroundPresets,
      solidSwatches,
      settingsSections,
      noteSizePresets,
      noteSkins,
      BUILTIN_TAG_IDS,
      TAG_COLORS,
      TAG_FALLBACK_COLORS,
    };
  }
);
