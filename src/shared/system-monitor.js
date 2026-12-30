// 系统监控的共享口径：主指标、占用率分级、字节 / 时长格式化。
// 主进程与渲染层共用，避免小岛芯片、看板卡片、上岛卡片显示的数值不一致。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiSystemMonitor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PRIMARY_METRICS = [
    { id: 'memory', label: '内存' },
    { id: 'cpu', label: 'CPU' },
    { id: 'disk', label: '磁盘' },
    { id: 'gpu', label: 'GPU' },
    { id: 'network', label: '网络' },
  ];
  const PRIMARY_IDS = PRIMARY_METRICS.map((metric) => metric.id);

  function normalizePrimary(value) {
    return PRIMARY_IDS.includes(value) ? value : 'memory';
  }

  function metricLabel(value) {
    const metric = PRIMARY_METRICS.find((entry) => entry.id === normalizePrimary(value));
    return metric ? metric.label : '内存';
  }

  // 读取某个指标的占用率；没有数据或该指标缺失时返回 null。
  function metricPercent(snapshot, value) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const metric = normalizePrimary(value);
    const group = snapshot[metric];
    if (group?.percent == null) return null;
    const percent = Number(group.percent);
    if (!Number.isFinite(percent)) return null;
    return Math.max(0, Math.min(100, percent));
  }

  // 占用率分级：<60 正常、60–85 偏高、≥85 告急。
  function levelForPercent(percent) {
    if (percent === null || percent === undefined || percent === '') return 'idle';
    const value = Number(percent);
    if (!Number.isFinite(value)) return 'idle';
    if (value >= 85) return 'danger';
    if (value >= 60) return 'warn';
    return 'normal';
  }

  // 统一按 1024 进制显示；小于 1 GB 时退回 MB。
  function formatBytes(bytes, digits = 1) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '--';
    const gb = value / 1024 ** 3;
    if (gb >= 1) return `${gb.toFixed(digits)} GB`;
    const mb = value / 1024 ** 2;
    if (mb >= 1) return `${mb.toFixed(0)} MB`;
    const kb = value / 1024;
    return `${Math.max(1, Math.round(kb))} KB`;
  }

  function formatRate(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '--';
    if (bytes < 1024) return Math.round(bytes) + ' B/s';
    let unit = 1;
    if (bytes >= 1024 ** 3) unit = 3;
    else if (bytes >= 1024 ** 2) unit = 2;
    const rate = bytes / 1024 ** unit;
    return rate.toFixed(rate < 10 ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][unit] + '/s';
  }

  function formatNetwork(network) {
    return { down: formatRate(network?.down), up: formatRate(network?.up) };
  }

  function formatUptime(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    if (!total) return '--';
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days} 天 ${hours} 小时`;
    if (hours > 0) return `${hours} 小时 ${minutes} 分`;
    return `${Math.max(1, minutes)} 分钟`;
  }

  function formatPercent(percent) {
    if (percent === null || percent === undefined || percent === '') return '--';
    const value = Number(percent);
    if (!Number.isFinite(value)) return '--';
    return `${Math.round(Math.max(0, Math.min(100, value)))}%`;
  }

  return {
    PRIMARY_METRICS,
    PRIMARY_IDS,
    normalizePrimary,
    metricLabel,
    metricPercent,
    levelForPercent,
    formatBytes,
    formatNetwork,
    formatUptime,
    formatPercent,
  };
});
