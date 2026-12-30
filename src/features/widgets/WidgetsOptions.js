// 小工具静态配置：展示面、内置类型、休息制度与默认草稿。
// 不依赖 DOM/Vue，供 WidgetsView 与 WidgetRepositoryPanel 共同复用。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiWidgetsOptions = api;
})(
  typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this,
  function () {
    const SURFACE_LABELS = {
      board: '看板',
      island: '上岛',
      compact: '简约窗口',
      screen: '上屏',
    };

    // 内置组件保持自定义卡片与配置；插件走通用卡片与字段表单。
    const BUILTIN_TYPES = new Set([
      'salary-timer',
      'overtime-countdown',
      'focus',
      'system-monitor',
      'network-proxy',
      'quick-apps',
    ]);

    const REST_OPTIONS = [
      { id: 'double', label: '双休', hint: '周六、周日' },
      { id: 'single', label: '单休', hint: '仅周日' },
      { id: 'custom', label: '自定义月休', hint: '选星期 / 日期' },
    ];

    const WEEKDAY_OPTIONS = [
      { value: 1, label: '周一', short: '一' },
      { value: 2, label: '周二', short: '二' },
      { value: 3, label: '周三', short: '三' },
      { value: 4, label: '周四', short: '四' },
      { value: 5, label: '周五', short: '五' },
      { value: 6, label: '周六', short: '六' },
      { value: 0, label: '周日', short: '日' },
    ];

    const DEFAULT_DRAFT = {
      workStart: '09:00',
      workEnd: '18:00',
      flexMinutes: 0,
      salary: 10000,
      restMode: 'double',
      restWeekdays: [0, 6],
      restDates: [],
      careText: '小牛马,还在加班吗?辛苦啦~',
      islandLeadMinutes: 5,
      focusMinutes: 25,
      focusAutoIsland: true,
      systemPrimary: 'memory',
      pluginConfig: {},
    };

    return {
      SURFACE_LABELS,
      BUILTIN_TYPES,
      REST_OPTIONS,
      WEEKDAY_OPTIONS,
      DEFAULT_DRAFT,
    };
  }
);
