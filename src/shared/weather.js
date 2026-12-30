// 天气编码：把 Open-Meteo 的 WMO weather_code 转成图标类别与中文描述。
// 主进程、灵动岛和设置页共用同一套映射，避免三处对同一个天气码给出不同文案。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiWeather = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 类别只用于选图标；具体描述保留天气强弱。
  const WMO = Object.freeze({
    0: { icon: 'clear', label: '晴' },
    1: { icon: 'partly', label: '晴间多云' },
    2: { icon: 'partly', label: '多云' },
    3: { icon: 'overcast', label: '阴' },
    45: { icon: 'fog', label: '雾' },
    48: { icon: 'fog', label: '雾凇' },
    51: { icon: 'drizzle', label: '小毛毛雨' },
    53: { icon: 'drizzle', label: '毛毛雨' },
    55: { icon: 'drizzle', label: '浓毛毛雨' },
    56: { icon: 'drizzle', label: '冻毛毛雨' },
    57: { icon: 'drizzle', label: '浓冻毛毛雨' },
    61: { icon: 'rain', label: '小雨' },
    63: { icon: 'rain', label: '中雨' },
    65: { icon: 'rain', label: '大雨' },
    66: { icon: 'rain', label: '冻雨' },
    67: { icon: 'rain', label: '强冻雨' },
    71: { icon: 'snow', label: '小雪' },
    73: { icon: 'snow', label: '中雪' },
    75: { icon: 'snow', label: '大雪' },
    77: { icon: 'snow', label: '米雪' },
    80: { icon: 'rain', label: '小阵雨' },
    81: { icon: 'rain', label: '阵雨' },
    82: { icon: 'rain', label: '强阵雨' },
    85: { icon: 'snow', label: '小阵雪' },
    86: { icon: 'snow', label: '强阵雪' },
    95: { icon: 'thunder', label: '雷阵雨' },
    96: { icon: 'thunder', label: '雷阵雨伴小冰雹' },
    99: { icon: 'thunder', label: '雷阵雨伴冰雹' },
  });

  const FALLBACK = Object.freeze({ icon: 'cloudy', label: '多云' });

  // 把任意天气码收敛为合法整数，缺失或非法值返回 null。
  function normalizeCode(code) {
    if (code == null || code === '') return null;
    const value = Number(code);
    if (!Number.isFinite(value)) return null;
    return Math.max(0, Math.min(99, Math.round(value)));
  }

  // 返回天气码对应的图标类别与中文描述。
  function describeWeather(code, isDay) {
    const normalized = normalizeCode(code);
    const entry = normalized == null ? null : WMO[normalized];
    const base = entry || FALLBACK;
    return {
      code: normalized,
      icon: base.icon,
      label: base.label,
      // 晴天与多云的夜间图标使用月亮，其他天气码昼夜一致。
      night: Boolean(entry) && !isDay && (base.icon === 'clear' || base.icon === 'partly'),
    };
  }

  // 温度取整并格式化为“16°”；缺失或非法值返回 null。
  function temperatureText(value) {
    if (value == null || value === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    return Math.round(number) + '°';
  }

  return {
    WMO,
    describeWeather,
    normalizeCode,
    temperatureText,
  };
});
