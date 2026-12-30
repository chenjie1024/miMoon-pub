// 网络代理的共享速览：灵动岛、简略卡片与看板只看这份脱敏摘要，不接触订阅原文或节点完整列表。
// 主进程负责生成摘要，渲染层只负责把实时流量补丁合并进摘要。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiNetworkGlance = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const STATUS_TEXT = Object.freeze({
    stopped: '已停止',
    starting: '启动中',
    running: '运行中',
    stopping: '停止中',
    error: '运行异常',
  });
  const MODE_TEXT = Object.freeze({ rule: '规则', global: '全局', direct: '直连' });

  function nonNegative(value) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : 0;
  }

  function formatRate(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value < 0) return '--';
    if (value < 1024) return Math.round(value) + ' B/s';
    let unit = 1;
    if (value >= 1024 ** 3) unit = 3;
    else if (value >= 1024 ** 2) unit = 2;
    const rate = value / 1024 ** unit;
    return rate.toFixed(rate < 10 ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][unit] + '/s';
  }

  function formatDelay(value) {
    if (value === null || value === undefined || value === '') return '--';
    const delay = Number(value);
    if (!Number.isFinite(delay) || delay < 0) return '--';
    return Math.round(delay) + ' ms';
  }

  // 只保留图表需要的三个数值；数量封顶在 60 个，避免把整段流量历史传给每个窗口。
  function normalizeSamples(samples) {
    if (!Array.isArray(samples)) return [];
    return samples
      .filter((item) => item && typeof item === 'object')
      .slice(-60)
      .map((item) => ({
        at: nonNegative(item.at),
        up: nonNegative(item.up),
        down: nonNegative(item.down),
      }));
  }

  // 简约卡片只用路径字符串绘图，无 DOM 依赖，方便和看板复用同一份坐标计算。
  function buildTrafficChart(samples, options) {
    const list = normalizeSamples(samples);
    const raw = options && typeof options === 'object' ? options : {};
    const width = nonNegative(raw.width) || 170;
    const height = nonNegative(raw.height) || 44;
    const top = Math.min(nonNegative(raw.top), height - 1);
    const bottom = Math.min(Math.max(nonNegative(raw.bottom) || height - 2, top + 1), height);
    if (!list.length) {
      return { hasData: false, downLine: '', upLine: '', downArea: '', upArea: '', maxRate: 0, count: 0 };
    }
    let maxRate = 0;
    for (const item of list) maxRate = Math.max(maxRate, item.up, item.down);
    const scaleMax = Math.max(maxRate, 1);
    const padX = Math.min(2, width / 4);
    const xAt = (index) =>
      list.length === 1 ? width / 2 : padX + (index / (list.length - 1)) * (width - padX * 2);
    const yAt = (value) => bottom - (value / scaleMax) * (bottom - top);
    const build = (key) =>
      list
        .map((item, index) => `${xAt(index).toFixed(1)},${yAt(item[key]).toFixed(1)}`)
        .join(' ');
    const downLine = build('down');
    const upLine = build('up');
    return {
      hasData: true,
      downLine,
      upLine,
      downArea: `0,${bottom} ${downLine} ${width},${bottom}`,
      upArea: `0,${bottom} ${upLine} ${width},${bottom}`,
      maxRate,
      count: list.length,
    };
  }

  function emptySummary() {
    return {
      available: false,
      running: false,
      status: 'stopped',
      statusText: '未连接',
      mode: 'rule',
      modeText: '规则',
      group: '',
      node: '',
      delay: null,
      delayText: '--',
      up: 0,
      down: 0,
      upTotal: 0,
      downTotal: 0,
      upText: formatRate(0),
      downText: formatRate(0),
      live: false,
      systemProxy: false,
      tun: false,
      tunEnabled: false,
      tunPending: false,
      routeVersion: 0,
      samples: [],
    };
  }

  function pickNode(snapshot) {
    const quick = snapshot && snapshot.nodeQuick;
    if (!quick || typeof quick !== 'object') return { group: '', node: '', delay: null };
    const groups = Array.isArray(quick.groups) ? quick.groups : [];
    const primary = groups.find((entry) => entry && entry.group === quick.group) || quick;
    const current = String(primary.current || quick.current || '');
    const nodes = Array.isArray(primary.nodes) ? primary.nodes : [];
    const match = nodes.find((node) => node && (node.current || node.name === current)) || null;
    const delay = match && match.delay !== null && match.delay !== undefined ? Number(match.delay) : null;
    return {
      group: String(primary.group || quick.group || ''),
      node: current || (match && match.name) || '',
      delay: Number.isFinite(delay) && delay >= 0 ? delay : null,
    };
  }

  // 主进程发送给岛/卡片/看板的唯一快照格式；白名单字段之外一律不带走。
  function summarize(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return emptySummary();
    // 主进程已经把原始快照压成摘要；渲染层再次归一化时必须保持幂等，
    // 否则节点、速率和 TUN 状态会被当成不存在的原始字段丢掉。
    if (snapshot.available === false) return emptySummary();
    if (snapshot.available === true && typeof snapshot.statusText === 'string') {
      const status = STATUS_TEXT[snapshot.status] ? snapshot.status : 'stopped';
      const delay =
        snapshot.delay === null || snapshot.delay === undefined || snapshot.delay === ''
          ? null
          : Number(snapshot.delay);
      const safeDelay = Number.isFinite(delay) && delay >= 0 ? delay : null;
      return {
        available: true,
        running: status === 'running',
        status,
        statusText: STATUS_TEXT[status],
        mode: MODE_TEXT[snapshot.mode] ? snapshot.mode : 'rule',
        modeText: MODE_TEXT[snapshot.mode] || MODE_TEXT.rule,
        group: String(snapshot.group || ''),
        node: String(snapshot.node || ''),
        delay: safeDelay,
        delayText: formatDelay(safeDelay),
        up: nonNegative(snapshot.up),
        down: nonNegative(snapshot.down),
        upTotal: nonNegative(snapshot.upTotal),
        downTotal: nonNegative(snapshot.downTotal),
        upText: formatRate(nonNegative(snapshot.up)),
        downText: formatRate(nonNegative(snapshot.down)),
        live: snapshot.live === true,
        systemProxy: snapshot.systemProxy === true,
        tun: snapshot.tun === true,
        tunEnabled: snapshot.tunEnabled === true,
        tunPending: snapshot.tunPending === true,
        routeVersion: nonNegative(snapshot.routeVersion),
        samples: normalizeSamples(snapshot.samples),
      };
    }
    const status = STATUS_TEXT[snapshot.status] ? snapshot.status : 'stopped';
    const traffic = snapshot.traffic && typeof snapshot.traffic === 'object' ? snapshot.traffic : {};
    const picked = pickNode(snapshot);
    return {
      available: true,
      running: status === 'running',
      status,
      statusText: STATUS_TEXT[status],
      mode: MODE_TEXT[snapshot.mode] ? snapshot.mode : 'rule',
      modeText: MODE_TEXT[snapshot.mode] || MODE_TEXT.rule,
      group: picked.group,
      node: picked.node,
      delay: picked.delay,
      delayText: formatDelay(picked.delay),
      up: nonNegative(traffic.up),
      down: nonNegative(traffic.down),
      upTotal: nonNegative(traffic.upTotal),
      downTotal: nonNegative(traffic.downTotal),
      upText: formatRate(nonNegative(traffic.up)),
      downText: formatRate(nonNegative(traffic.down)),
      live: traffic.live === true,
      systemProxy: snapshot.systemProxy === true,
      tun: Boolean(snapshot.tun && snapshot.tun.active === true),
      tunEnabled: Boolean(snapshot.tun && snapshot.tun.enabled === true),
      tunPending: Boolean(snapshot.tun && snapshot.tun.pending === true),
      routeVersion: nonNegative(snapshot.routeVersion),
      samples: normalizeSamples(traffic.samples),
    };
  }

  function trafficPatch(traffic) {
    const value = traffic && typeof traffic === 'object' ? traffic : {};
    return {
      up: nonNegative(value.up),
      down: nonNegative(value.down),
      upTotal: nonNegative(value.upTotal),
      downTotal: nonNegative(value.downTotal),
      live: value.live === true,
      upText: formatRate(nonNegative(value.up)),
      downText: formatRate(nonNegative(value.down)),
      samples: normalizeSamples(value.samples),
    };
  }

  function mergeTraffic(summary, patch) {
    if (!summary) return summary;
    const next = trafficPatch(patch);
    if (!patch || !Array.isArray(patch.samples)) next.samples = normalizeSamples(summary.samples);
    return Object.assign({}, summary, next);
  }

  return {
    STATUS_TEXT,
    MODE_TEXT,
    formatRate,
    formatDelay,
    summarize,
    trafficPatch,
    mergeTraffic,
    buildTrafficChart,
  };
});
