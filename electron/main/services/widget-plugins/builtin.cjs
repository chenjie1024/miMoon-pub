// 内置小组件定义：看板/仓库展示信息与配置清洗都收在这里，
// 让 widget-store 只负责持久化，插件注册表也能和内置组件走同一套定义结构。

const { sanitizeConfig, DEFAULT_SALARY_CONFIG } = require('../../../../src/shared/salary-timer.js');
const {
  sanitizeConfig: sanitizeCountdownConfig,
  DEFAULT_COUNTDOWN_CONFIG,
} = require('../../../../src/shared/overtime-countdown.js');
const focusTimer = require('../../../../src/shared/focus-timer.js');
const systemMonitor = require('../../../../src/shared/system-monitor.js');
const quickApps = require('../../../../src/shared/quick-apps.js');

// 内置组件统一声明支持的面；上屏只开放给插件，内置卡片本次不改布局。
const SURFACES = Object.freeze({
  board: true,
  island: true,
  compact: true,
  screen: false,
});

const BUILTIN_WIDGETS = Object.freeze([
  Object.freeze({
    type: 'salary-timer',
    source: 'builtin',
    name: '口粮计时器',
    description: '把月薪拆成每秒，上班时看着口粮一点点长出来。',
    icon: 'badgeDollarSign',
    tags: Object.freeze(['薪资计时', '实时累计', '本地存储']),
    types: Object.freeze(['看板', '上岛']),
    surfaces: SURFACES,
    multiInstance: false,
    defaultConfig: () => ({ ...DEFAULT_SALARY_CONFIG }),
    sanitizeConfig: (value) => sanitizeConfig(value || DEFAULT_SALARY_CONFIG),
  }),
  Object.freeze({
    type: 'overtime-countdown',
    source: 'builtin',
    name: '牛马倒计时',
    description: '距离下班还有多少时间，精确到秒；下班前还能自动上岛。',
    icon: 'clock',
    tags: Object.freeze(['下班倒计时', '自动上岛', '加班关心']),
    types: Object.freeze(['看板', '上岛']),
    surfaces: SURFACES,
    multiInstance: false,
    defaultConfig: () => ({ ...DEFAULT_COUNTDOWN_CONFIG }),
    sanitizeConfig: (value) => sanitizeCountdownConfig(value || DEFAULT_COUNTDOWN_CONFIG),
  }),
  Object.freeze({
    type: 'focus',
    source: 'builtin',
    name: '专注钟',
    description: '一轮 25 分钟起，专注时小球安静下来，胶囊显示进度环和剩余时间。',
    icon: 'clock',
    tags: Object.freeze(['番茄专注', '上岛进度环', '专注免打扰']),
    types: Object.freeze(['看板', '上岛']),
    surfaces: SURFACES,
    multiInstance: false,
    defaultConfig: () => ({ ...focusTimer.DEFAULT_FOCUS_CONFIG }),
    sanitizeConfig: (value) => focusTimer.sanitizeConfig(value || focusTimer.DEFAULT_FOCUS_CONFIG),
  }),
  Object.freeze({
    type: 'system-monitor',
    source: 'builtin',
    name: '系统监控',
    description: '内存、CPU、磁盘、GPU 与上下行网速，每 5 秒刷新，可选择上岛指标。',
    icon: 'chartBar',
    tags: Object.freeze(['内存监控', 'GPU', '网速', '上岛圆环', '本地读取']),
    types: Object.freeze(['看板', '上岛']),
    surfaces: SURFACES,
    multiInstance: false,
    defaultConfig: () => ({ primary: systemMonitor.normalizePrimary('memory') }),
    sanitizeConfig(value) {
      const source = value && typeof value === 'object' ? value : {};
      return { primary: systemMonitor.normalizePrimary(source.primary) };
    },
  }),
  Object.freeze({
    type: 'network-proxy',
    source: 'builtin',
    name: '网络代理',
    description: '在灵动岛和简略卡片上查看当前节点、延迟与代理网速，不用频繁打开网络面板。',
    icon: 'globe',
    tags: Object.freeze(['当前节点', '代理延迟', '实时网速', '上岛']),
    types: Object.freeze(['看板', '上岛']),
    surfaces: SURFACES,
    multiInstance: false,
    defaultConfig: () => ({}),
    sanitizeConfig: () => ({}),
  }),
  Object.freeze({
    type: 'quick-apps',
    source: 'builtin',
    name: '快捷应用',
    description: '把常用应用收进一级大文件夹，点应用直接打开；支持上岛、简洁窗口和独立桌面窗口。',
    icon: 'square2Stack',
    tags: Object.freeze(['应用启动器', '大文件夹', '上屏窗口']),
    types: Object.freeze(['看板', '上岛', '上屏']),
    surfaces: Object.freeze({ board: true, island: true, compact: true, screen: true }),
    multiInstance: false,
    defaultConfig: () => quickApps.defaultConfig(),
    sanitizeConfig: (value) => quickApps.sanitizeConfig(value),
  }),
]);

const BUILTIN_TYPES = Object.freeze(BUILTIN_WIDGETS.map((widget) => widget.type));

// 按类型取内置定义；插件 type 不在这里，调用方需要合并注册表定义。
function getBuiltinDefinition(type) {
  return BUILTIN_WIDGETS.find((widget) => widget.type === type) || null;
}

// 快照里只带可序列化的展示信息，函数不进入渲染层。
function publicBuiltinDefinition(widget) {
  return {
    type: widget.type,
    source: 'builtin',
    name: widget.name,
    description: widget.description,
    icon: widget.icon,
    tags: Array.from(widget.tags),
    types: Array.from(widget.types),
    surfaces: { ...widget.surfaces },
    multiInstance: false,
  };
}

module.exports = {
  BUILTIN_WIDGETS,
  BUILTIN_TYPES,
  getBuiltinDefinition,
  publicBuiltinDefinition,
};
