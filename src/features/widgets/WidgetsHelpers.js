// 小工具纯计算逻辑：表单草稿、插件元数据、展示格式与字段校验。
// 不依赖 Vue 响应式状态，可被宿主与组件仓库共同复用。

(function (root, factory) {
  const options = typeof window !== 'undefined' ? window.MiWidgetsOptions : root.MiWidgetsOptions;
  const api = factory(options);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiWidgetsHelpers = api;
})(
  typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this,
  function (options) {
    const { SURFACE_LABELS, DEFAULT_DRAFT } = options;

    // 生成一份不与默认对象共享数组引用的表单草稿。
    function defaultDraft() {
      return {
        workStart: DEFAULT_DRAFT.workStart,
        workEnd: DEFAULT_DRAFT.workEnd,
        flexMinutes: DEFAULT_DRAFT.flexMinutes,
        salary: DEFAULT_DRAFT.salary,
        restMode: DEFAULT_DRAFT.restMode,
        restWeekdays: [...DEFAULT_DRAFT.restWeekdays],
        restDates: [],
        careText: DEFAULT_DRAFT.careText,
        islandLeadMinutes: DEFAULT_DRAFT.islandLeadMinutes,
        focusMinutes: DEFAULT_DRAFT.focusMinutes,
        focusAutoIsland: DEFAULT_DRAFT.focusAutoIsland,
        systemPrimary: DEFAULT_DRAFT.systemPrimary,
        pluginConfig: {},
      };
    }

    // 四舍五入并格式化为固定小数位。
    function formatNumber(value, digits) {
      const number = Number(value);
      if (!Number.isFinite(number)) return (0).toFixed(digits);
      return number.toLocaleString('zh-CN', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
    }

    // 把分钟数格式化为小时与分钟。
    function formatHours(minutes) {
      const total = Math.max(0, Math.round(Number(minutes) || 0));
      const hours = Math.floor(total / 60);
      const rest = total % 60;
      if (!rest) return `${hours} 小时`;
      return `${hours} 小时 ${rest} 分`;
    }

    // 使用插件字段定义生成默认配置。
    function pluginDefaultConfig(fields) {
      const config = {};
      for (const field of Array.isArray(fields) ? fields : []) {
        config[field.key] = field.default;
      }
      return config;
    }

    // 按固定顺序输出插件启用的展示面中文名。
    function pluginSurfaceLabels(plugin) {
      if (!plugin || !plugin.surfaces) return [];
      return Object.keys(SURFACE_LABELS)
        .filter((key) => plugin.surfaces[key])
        .map((key) => SURFACE_LABELS[key]);
    }

    function pluginSurfaceText(plugin) {
      const labels = pluginSurfaceLabels(plugin);
      return labels.length ? labels.join(' / ') : '仅看板';
    }

    function surfaceLabel(surface) {
      return SURFACE_LABELS[surface] || surface;
    }

    // 组件仓库卡片摘要里的弹性后缀。
    function flexSuffix(config) {
      const minutes = Number(config && config.flexMinutes) || 0;
      return minutes > 0 ? ` · 弹性 ${minutes} 分钟` : '';
    }

    // 专注钟只需要时长与自动上岛两个字段。
    function buildFocusConfig(values) {
      const source = values || {};
      return {
        minutes: Math.max(5, Math.min(120, Math.round(Number(source.focusMinutes) || 25))),
        autoIsland: source.focusAutoIsland !== false,
      };
    }

    // 只提交插件定义中声明过的配置字段。
    function buildPluginConfig(fields, values) {
      const config = {};
      const source = values || {};
      for (const field of Array.isArray(fields) ? fields : []) {
        config[field.key] = source[field.key];
      }
      return config;
    }

    // 插件字段的客户端校验；主进程还会再清洗一次。
    function validatePluginDraft(fields, values) {
      const config = values || {};
      for (const field of Array.isArray(fields) ? fields : []) {
        const value = config[field.key];
        if (field.required && (value === '' || value == null)) {
          return `请填写「${field.label}」`;
        }
        if (field.type === 'number' && Number.isFinite(Number(value))) {
          const number = Number(value);
          if (field.min != null && number < field.min) {
            return `「${field.label}」不能小于 ${field.min}`;
          }
          if (field.max != null && number > field.max) {
            return `「${field.label}」不能大于 ${field.max}`;
          }
        }
      }
      return '';
    }

    return {
      defaultDraft,
      formatNumber,
      formatHours,
      pluginDefaultConfig,
      pluginSurfaceLabels,
      pluginSurfaceText,
      surfaceLabel,
      flexSuffix,
      buildFocusConfig,
      buildPluginConfig,
      validatePluginDraft,
    };
  }
);
