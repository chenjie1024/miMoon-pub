// 日历日期格式：灵动岛「日历」芯片可选的上岛日期写法。
// 同一份文件在渲染层挂到 window.MiCalendarFormat，在 Node 侧可 require，
// 供主进程按所选格式估算胶囊宽度、测试直接复用。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./calendar-date.js'));
  } else {
    root.MiCalendarFormat = factory(root.MiCalendar);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (calendar) {
  const WEEKDAY_LONG = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

  // width 是按胶囊日期字号（10.4px、等宽数字）估算的像素宽度，宁可略宽也不要裁字。
  const FORMATS = [
    { id: 'iso', label: 'yyyy-MM-dd', sample: '2026-11-27', width: 70 },
    { id: 'slash', label: 'yyyy/MM/dd', sample: '2026/11/27', width: 70 },
    { id: 'md', label: 'MM/dd', sample: '11/27', width: 44 },
    { id: 'md-dash', label: 'MM-dd', sample: '11-27', width: 44 },
    { id: 'cn', label: 'M月D日', sample: '11月27日', width: 60 },
    { id: 'weekday', label: '星期五', sample: '星期五', width: 40 },
    { id: 'weekday-short', label: '周五', sample: '周五', width: 30 },
    { id: 'md-weekday', label: 'MM/dd 周五', sample: '11/27 周五', width: 78 },
  ];
  const DEFAULT_ID = 'md';
  const ID_SET = new Set(FORMATS.map((item) => item.id));

  // 非法或缺失时回落到默认格式，保证老数据仍然能显示。
  function resolve(id) {
    return ID_SET.has(String(id || '')) ? String(id) : DEFAULT_ID;
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  // 把 YYYY-MM-DD 按所选格式渲染成胶囊文案。
  function format(dayKey, formatId) {
    const date = calendar.parseKey(dayKey);
    if (!date) return '';
    const id = resolve(formatId);
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const week = date.getDay();
    switch (id) {
      case 'iso':
        return `${year}-${pad2(month)}-${pad2(day)}`;
      case 'slash':
        return `${year}/${pad2(month)}/${pad2(day)}`;
      case 'md':
        return `${pad2(month)}/${pad2(day)}`;
      case 'md-dash':
        return `${pad2(month)}-${pad2(day)}`;
      case 'cn':
        return `${month}月${day}日`;
      case 'weekday':
        return WEEKDAY_LONG[week];
      case 'weekday-short':
        return `周${WEEKDAY_LONG[week].slice(2)}`;
      case 'md-weekday':
        return `${pad2(month)}/${pad2(day)} 周${WEEKDAY_LONG[week].slice(2)}`;
      default:
        return `${pad2(month)}/${pad2(day)}`;
    }
  }

  // 选项文案：左边是格式样例，设置页下拉框直接用它。
  function labelOf(id) {
    const item = FORMATS.find((entry) => entry.id === resolve(id));
    return item ? item.label : FORMATS[0].label;
  }

  // 估算胶囊里这段日期的宽度。
  function widthOf(id) {
    const item = FORMATS.find((entry) => entry.id === resolve(id));
    return item ? item.width : 44;
  }

  return {
    FORMATS: FORMATS.map((item) => ({ ...item })),
    DEFAULT_ID,
    resolve,
    format,
    labelOf,
    widthOf,
  };
});
