// 网络代理窗口：展示 mihomo 运行状态，管理订阅、代理组、活动连接与 TUN。
// 渲染层只通过 preload 白名单 API 读写状态，订阅原文和内核进程都留在主进程。

(function () {
  const { ref, reactive, computed, watch, onMounted, onBeforeUnmount } = Vue;

  const TABS = [
    {
      id: 'overview',
      name: '概览',
      icon: 'M4 13h6V4H4v9Zm10 7h6v-9h-6v9ZM4 20h6v-3H4v3Zm10-11h6V4h-6v5Z',
    },
    {
      id: 'profiles',
      name: '订阅',
      icon: 'M4 7c0-1.1.9-2 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z M8 11h8 M8 15h5',
    },
    {
      id: 'proxies',
      name: '节点',
      icon: 'M5 7h14M5 12h14M5 17h14M8 5v4M16 10v4M10 15v4',
    },
    {
      id: 'connections',
      name: '连接',
      icon: 'M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1 1 M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20.1l1-1',
    },
  ];

  const MODES = [
    { id: 'rule', name: '规则', desc: '按规则为不同流量选择线路' },
    { id: 'global', name: '全局', desc: '所有流量都交给当前选择' },
    { id: 'direct', name: '直连', desc: '不经过代理，直接访问网络' },
  ];

  const STACKS = [
    { id: 'system', name: 'System', desc: '使用系统自带的 TUN 协议栈，兼容性优先。' },
    { id: 'gvisor', name: 'gVisor', desc: '用户态协议栈，隔离更严格，适合大多数场景。' },
    { id: 'mixed', name: 'Mixed', desc: 'TCP 走 System，UDP 走 gVisor。' },
  ];

  const STATUS_TEXT = {
    stopped: '已停止',
    starting: '启动中',
    running: '运行中',
    stopping: '停止中',
    error: '运行异常',
  };

  const AUTO_UPDATE_DEFAULT_MINUTES = 1440;
  const AUTO_UPDATE_INTERVALS = [
    { minutes: 180, label: '每3小时' },
    { minutes: 360, label: '每6小时' },
    { minutes: 720, label: '每12小时' },
    { minutes: 1440, label: '每天' },
    { minutes: 4320, label: '每3天' },
    { minutes: 10080, label: '每周' },
  ];
  const AUTO_UPDATE_METHOD_TEXT = { hot: '热重载', restart: '重启内核', saved: '已保存' };
  const REFRESH_RESULT_TEXT = {
    hot: '订阅已更新，热重载生效',
    restart: '订阅已更新，已重启内核生效',
    saved: '订阅已更新，已保存',
    unchanged: '订阅无变化',
  };
  const RECOMMENDED_AIRPORT = {
    name: '悄咪咪',
    host: 'qiaomimi.de',
    url: 'https://qiaomimi.de/#/register?code=7zkShSN6',
  };

  const MAX_PROFILE_YAML = 4 * 1024 * 1024;
  const MAX_PROFILE_COUNT = 30;
  const GROUP_MEMBER_LIMIT = 36;
  const DELAY_CONCURRENCY = 6;
  const NON_TESTABLE = new Set(['REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);
  const PROXY_SORT_OPTIONS = [
    { id: 'original', label: '订阅原顺序' },
    { id: 'delay', label: '延迟从低到高' },
    { id: 'name', label: '名称' },
  ];

  function emptyState() {
    return {
      status: 'stopped',
      busy: false,
      busyLabel: '',
      core: {
        installed: false,
        version: '',
        size: 0,
        downloading: false,
        progress: 0,
        total: 0,
        error: '',
        checking: false,
        checkError: '',
        latestVersion: '',
        updateAvailable: false,
        lastCheckedAt: 0,
      },
      profiles: [],
      activeProfileId: '',
      mode: 'rule',
      mixedPort: 7890,
      systemProxy: false,
      systemProxyActive: false,
      tun: { enabled: false, active: false, stack: 'system', admin: false, pending: false },
      runningPort: 0,
      routeVersion: 0,
      traffic: { up: 0, down: 0, upTotal: 0, downTotal: 0, live: false, samples: [] },
      lastRefresh: null,
      lastError: '',
      nodePreferences: { favorites: [], recent: [] },
      usageReminder: { enabled: true, thresholdPercent: 10, expireDays: 3 },
    };
  }

  function plainObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function normalizeNodePreferences(value) {
    const item = plainObject(value);
    const clean = (list) => (Array.isArray(list)
      ? [...new Set(list.filter((name) => typeof name === 'string' && name))]
      : []);
    return {
      favorites: clean(item.favorites),
      recent: clean(item.recent),
    };
  }

  function normalizeUsageReminder(value) {
    const item = plainObject(value);
    const bounded = (raw, fallback, max) => {
      const number = Number(raw);
      return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.round(number))) : fallback;
    };
    return {
      enabled: item.enabled !== false,
      thresholdPercent: bounded(item.thresholdPercent, 10, 100),
      expireDays: bounded(item.expireDays, 3, 30),
    };
  }

  function emptyAutoUpdate() {
    return {
      enabled: false,
      intervalMinutes: AUTO_UPDATE_DEFAULT_MINUTES,
      enabledAt: 0,
      lastCheckedAt: 0,
      lastUpdatedAt: 0,
      lastStatus: '',
      lastMethod: '',
      lastMessage: '',
      nextUpdateAt: 0,
    };
  }

  function normalizeProfile(value) {
    const item = plainObject(value);
    const auto = plainObject(item.autoUpdate);
    return {
      ...item,
      autoUpdate: {
        ...emptyAutoUpdate(),
        ...auto,
        enabled: auto.enabled === true,
        intervalMinutes: Number(auto.intervalMinutes) || AUTO_UPDATE_DEFAULT_MINUTES,
        lastStatus: typeof auto.lastStatus === 'string' ? auto.lastStatus : '',
        lastMethod: typeof auto.lastMethod === 'string' ? auto.lastMethod : '',
        lastMessage: typeof auto.lastMessage === 'string' ? auto.lastMessage : '',
      },
      canRollback: item.canRollback === true,
    };
  }

  function normalizeLastRefresh(value) {
    const item = plainObject(value);
    if (!item.profileId) return null;
    return {
      ...item,
      profileId: String(item.profileId),
      at: Number(item.at) || 0,
      result: typeof item.result === 'string' ? item.result : '',
      message: typeof item.message === 'string' ? item.message : '',
      hotError: typeof item.hotError === 'string' ? item.hotError : '',
    };
  }

  function messageOf(error, fallback) {
    let text = String((error && error.message) || error || fallback || '操作失败');
    text = text.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
    return text;
  }

  function formatBytes(value) {
    const size = Math.max(0, Number(value) || 0);
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatRate(value) {
    return `${formatBytes(Math.max(0, Number(value) || 0))}/s`;
  }

  function remainingText(usage) {
    return usage?.remaining == null ? '暂未提供' : formatBytes(usage.remaining);
  }

  function usagePercent(usage) {
    return Math.min(100, Math.round(usage.used / usage.total * 1000) / 10);
  }

  function expiryText(expire) {
    const date = new Date(expire * 1000);
    const days = Math.ceil((date.getTime() - Date.now()) / 86400000);
    const status = days > 0 ? `剩余 ${days} 天` : '已到期';
    return `${date.toLocaleDateString('zh-CN')} 到期 · ${status}`;
  }

  function formatTime(value) {
    const time = Number(value) || 0;
    if (!time) return '—';
    const date = new Date(time);
    const now = new Date();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    if (date.getFullYear() === now.getFullYear()) return `${month}月${day}日 ${clock}`;
    return `${date.getFullYear()}/${month}/${day} ${clock}`;
  }

  function autoUpdateIntervalText(minutes) {
    const value = Number(minutes) || AUTO_UPDATE_DEFAULT_MINUTES;
    const preset = AUTO_UPDATE_INTERVALS.find((item) => item.minutes === value);
    if (preset) return preset.label;
    if (value % 1440 === 0) return `每${value / 1440}天`;
    if (value % 60 === 0) return `每${value / 60}小时`;
    return `每${value}分钟`;
  }

  function autoUpdateOptions(auto) {
    const current = Number(plainObject(auto).intervalMinutes) || AUTO_UPDATE_DEFAULT_MINUTES;
    if (AUTO_UPDATE_INTERVALS.some((item) => item.minutes === current)) return AUTO_UPDATE_INTERVALS;
    return [...AUTO_UPDATE_INTERVALS, { minutes: current, label: autoUpdateIntervalText(current) }]
      .sort((left, right) => left.minutes - right.minutes);
  }

  function autoUpdateStatusText(auto) {
    const info = plainObject(auto);
    if (info.lastStatus === 'updated') {
      const method = AUTO_UPDATE_METHOD_TEXT[info.lastMethod] || '';
      return method ? `已更新（${method}）` : '已更新';
    }
    if (info.lastStatus === 'unchanged') return '无变化';
    if (info.lastStatus === 'error') return '失败';
    return '';
  }

  function autoUpdateSummaryVisible(auto) {
    const info = plainObject(auto);
    return info.enabled === true || Boolean(info.lastCheckedAt) || Boolean(info.lastStatus) || Boolean(info.lastMessage);
  }

  function formatNextUpdate(value) {
    const time = Number(value) || 0;
    if (!time) return '尚未排期';
    const diff = time - Date.now();
    if (diff <= 0) return `${formatTime(time)}（即将执行）`;
    const totalMinutes = Math.max(1, Math.ceil(diff / 60000));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    const parts = [];
    if (days) parts.push(`${days} 天`);
    if (hours) parts.push(`${hours} 小时`);
    if (minutes && !days) parts.push(`${minutes} 分钟`);
    const relative = parts.length ? parts.slice(0, 2).join(' ') : '不到 1 分钟';
    return `${formatTime(time)}（约 ${relative}后）`;
  }

  const NetworkView = {
    template: `
      <div class="nw">
        <header class="nw-titlebar">
          <div class="nw-brand">
            <span class="nw-logo" aria-hidden="true"><i></i><i></i><i></i></span>
            <div><b>网络代理</b><span>miMoon Network</span></div>
          </div>
          <div class="nw-title-actions">
            <span class="nw-status" :class="statusClass"><i></i>{{ statusText }}</span>
            <button type="button" class="nw-window-btn" title="最小化" aria-label="最小化" @click="minimize">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 12h14" /></svg>
            </button>
            <button type="button" class="nw-window-btn close" title="关闭窗口" aria-label="关闭窗口" @click="close">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg>
            </button>
          </div>
        </header>

        <div class="nw-body">
          <div class="nw-command">
            <nav class="nw-tabs" :data-tab="tab" aria-label="网络代理页面">
              <button v-for="item in tabs" :key="item.id" type="button"
                :class="{ active: tab === item.id }" :aria-current="tab === item.id ? 'page' : null"
                @click="tab = item.id">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="item.icon" /></svg>
                <span>{{ item.name }}</span>
                <em v-if="item.id === 'profiles' && state.profiles.length">{{ state.profiles.length }}</em>
              </button>
              <span class="nw-tabs-glider" aria-hidden="true"></span>
            </nav>
            <span class="nw-command-note">{{ commandNote }}</span>
          </div>

          <div v-if="errorText" class="nw-alert" role="alert">
            <span class="nw-alert-mark">!</span>
            <p>{{ errorText }}</p>
            <button type="button" class="nw-alert-close" aria-label="关闭提示" @click="dismissError">×</button>
          </div>

          <section v-if="tab === 'overview'" class="nw-page">
            <div class="nw-hero" :class="statusClass">
              <div class="nw-hero-copy">
                <span class="nw-kicker">MIHOMO META · {{ state.core.version || 'v1.19.35' }}</span>
                <div class="nw-hero-title"><span class="nw-pulse"></span><h1>{{ heroTitle }}</h1></div>
                <p>{{ heroDesc }}</p>
                <div class="nw-hero-actions">
                  <button v-if="!isRunning" type="button" class="nw-btn primary big" :disabled="state.busy || !canStart" @click="startProxy(false)">
                    {{ startButtonText }}
                  </button>
                  <button v-else type="button" class="nw-btn big danger-soft" :disabled="state.busy" @click="stopProxy">停止代理</button>
                  <button v-if="state.portConflict && !isRunning" type="button" class="nw-btn"
                    :disabled="state.busy || !canStart" @click="startProxy(true)">本次使用空闲端口启动</button>
                  <span v-if="state.busy && state.busyLabel" class="nw-busy-label">{{ state.busyLabel }}</span>
                </div>
              </div>
              <div class="nw-hero-stats">
                <div><span>混合端口</span><b>{{ state.runningPort || state.mixedPort }}</b></div>
                <div><span>当前订阅</span><b :title="activeProfile ? activeProfile.name : ''">{{ activeProfile ? activeProfile.name : '未选择' }}</b></div>
                <div><span>节点数量</span><b>{{ activeProfile ? (activeProfile.nodeCount ?? '动态获取') : '—' }}</b></div>
                <div v-if="activeProfile?.sourceType === 'url'">
                  <span>订阅剩余流量</span>
                  <button class="nw-hero-usage" type="button" title="查看订阅用量" @click="tab = 'profiles'">{{ remainingText(activeProfile.usage) }} ↗</button>
                </div>
                <div v-else><span>代理模式</span><b>{{ modes.find(item => item.id === state.mode)?.name }}</b></div>
              </div>
            </div>

            <div class="nw-live-grid">
              <div class="nw-card nw-traffic-card">
                <div class="nw-card-head">
                  <div><h2>实时流量</h2><span class="nw-sub">每秒上传 / 下载速率 · 最近 60 秒</span></div>
                  <span class="nw-badge" :class="trafficBadgeClass">{{ trafficBadge }}</span>
                </div>
                <div class="nw-rate-row">
                  <div class="nw-rate-item down"><i></i><span>下载</span><b>{{ formatRate(state.traffic.down) }}</b></div>
                  <div class="nw-rate-item up"><i></i><span>上传</span><b>{{ formatRate(state.traffic.up) }}</b></div>
                </div>
                <div v-if="trafficChart.hasData" class="nw-chart">
                  <svg viewBox="0 0 600 150" preserveAspectRatio="none" role="img" :aria-label="trafficChartLabel">
                    <path class="nw-chart-grid" d="M0 18H600M0 58H600M0 98H600M0 138H600" />
                    <polygon class="nw-chart-area down" :points="trafficChart.downArea" />
                    <polygon class="nw-chart-area up" :points="trafficChart.upArea" />
                    <polyline class="nw-chart-line down" :points="trafficChart.downLine" />
                    <polyline class="nw-chart-line up" :points="trafficChart.upLine" />
                  </svg>
                  <div class="nw-chart-axis"><span>60 秒前</span><span>峰值 {{ formatRate(trafficChart.maxRate) }}</span><span>现在</span></div>
                </div>
                <div v-else class="nw-chart-empty">
                  <span>{{ isRunning ? '正在等待 mihomo 的实时流量样本…' : '启动代理后，这里会实时显示上传与下载趋势。' }}</span>
                </div>
                <div class="nw-chart-totals"><span>本次运行累计</span><b>↑ {{ formatBytes(state.traffic.upTotal) }}</b><b>↓ {{ formatBytes(state.traffic.downTotal) }}</b></div>
              </div>

              <div class="nw-card nw-test-card">
                <div class="nw-card-head">
                  <div><h2>网络测试</h2><span class="nw-sub">{{ state.mode === 'rule' ? '规则分流下，不同网站的出口可能不同' : '通过当前线路测试' }}</span></div>
                  <button type="button" class="nw-btn subtle small" :disabled="!isRunning || state.busy || ipLoading" @click="refreshIp">{{ ipLoading ? '查询中…' : '刷新 IP' }}</button>
                </div>
                <div class="nw-ip" aria-live="polite">
                  <template v-if="ipInfo">
                    <img v-if="ipInfo.countryCode" width="30" height="20" alt="" :src="'vendor/country-flags.svg#' + ipInfo.countryCode" />
                    <div>
                      <b>{{ ipInfo.ip }}</b>
                      <span>{{ ipLocation }}</span>
                      <span v-if="ipInfo.isp || ipInfo.asn">{{ [ipInfo.isp, ipInfo.asn].filter(Boolean).join(' · ') }}</span>
                    </div>
                  </template>
                  <span v-else-if="ipError" class="nw-inline-error">{{ ipError }}</span>
                  <span v-else>{{ ipLoading ? '正在查询出口 IP…' : '点击刷新 IP 或开始测试，查看出口 IP 和所在地区。' }}</span>
                </div>
                <div class="nw-test-metrics">
                  <div><span>延迟</span><b>{{ testLatencyText }}</b><small>{{ testLatencySub }}</small></div>
                  <div><span>下载速度</span><b>{{ testSpeedText }}</b><small>{{ testSpeedSub }}</small></div>
                </div>
                <p v-if="testErrorText" class="nw-inline-error">{{ testErrorText }}</p>
                <div class="nw-test-actions">
                  <button type="button" class="nw-btn primary" :disabled="!isRunning || state.busy || testRunning" @click="runNetworkTest">{{ testRunning ? '正在测试…' : testResult ? '重新测试' : '开始测试' }}</button>
                  <span class="nw-tip">{{ testHint }}</span>
                </div>
              </div>
            </div>

            <div class="nw-card nw-core-card">
              <div class="nw-card-head">
                <div><h2>代理核心</h2><span class="nw-sub">mihomo Meta · 自动检测版本，安装包校验 SHA-256</span></div>
                <div class="nw-core-head-actions">
                  <span class="nw-badge" :class="state.core.installed ? 'ok' : 'warn'">{{ state.core.installed ? '已安装' : '未安装' }}</span>
                  <button v-if="state.core.installed" type="button" class="nw-btn subtle small" :disabled="coreCheckDisabled" @click="checkCoreUpdate(true)">{{ state.core.checking ? '正在检查…' : '检查更新' }}</button>
                </div>
              </div>
              <div v-if="state.core.downloading" class="nw-progress-wrap">
                <div class="nw-progress-label"><span>正在下载并校验内核…</span><span>{{ coreProgressText }}</span></div>
                <div class="nw-progress"><i :style="{ width: corePercent + '%' }"></i></div>
              </div>
              <div v-else-if="!state.core.installed" class="nw-core-missing">
                <p>首次使用需要下载 mihomo 内核。安装包来自官方发布与内置镜像，并由主进程校验 SHA-256。</p>
                <button type="button" class="nw-btn primary" :disabled="state.busy || state.core.checking" @click="downloadCore">下载内核</button>
              </div>
              <template v-else>
                <div class="nw-core-row">
                  <div class="nw-core-version"><strong>{{ state.core.version }}</strong><span>{{ formatBytes(state.core.size) }} · 已校验</span></div>
                  <button type="button" class="nw-btn subtle small" :disabled="coreActionDisabled" @click="downloadCore">重新下载</button>
                </div>
                <div v-if="state.core.updateAvailable" class="nw-core-update">
                  <div><b>发现新版本 {{ state.core.latestVersion }}</b><span>{{ coreUpdateHint }}</span></div>
                  <button type="button" class="nw-btn primary small" :disabled="coreActionDisabled" @click="upgradeCore">升级内核</button>
                </div>
                <p v-else-if="state.core.latestVersion && !state.core.checking" class="nw-tip">已检查更新：当前已是最新版本（{{ state.core.latestVersion }}）。</p>
              </template>
              <p v-if="state.core.checking" class="nw-tip">正在读取本地内核版本并查询最新发布…</p>
              <p v-if="state.core.error" class="nw-inline-error">{{ state.core.error }}</p>
              <p v-if="state.core.checkError" class="nw-inline-error">{{ state.core.checkError }}</p>
            </div>

            <div class="nw-grid">
              <div class="nw-card nw-toggle-card">
                <div class="nw-card-head">
                  <div><h2>系统代理</h2><span class="nw-sub">当前 Windows 用户的 HTTP / HTTPS</span></div>
                  <span class="nw-badge" :class="systemBadgeClass">{{ systemBadge }}</span>
                </div>
                <p class="nw-card-desc">把系统代理指向本机混合端口，并记录原始设置以便停止或退出时恢复。</p>
                <label class="nw-switch-row">
                  <span><b>启用系统代理</b><small>{{ state.systemProxyActive ? '系统代理已经生效' : '启动代理后生效' }}</small></span>
                  <input type="checkbox" class="nw-switch" :checked="state.systemProxy"
                    :disabled="state.busy || (!state.systemProxy && !state.systemProxyActive && !isRunning)"
                    @change="toggleSystemProxy($event.target.checked)" />
                </label>
                <p class="nw-tip">仅修改当前用户；不会接管虚拟网卡或 UDP 流量。</p>
              </div>

              <div class="nw-card nw-toggle-card">
                <div class="nw-card-head">
                  <div><h2>TUN 模式</h2><span class="nw-sub">虚拟网卡接管全机流量</span></div>
                  <span class="nw-badge" :class="tunBadgeClass">{{ tunBadge }}</span>
                </div>
                <p class="nw-card-desc">创建 TUN 网卡接管 TCP / UDP（含不遵守系统代理的程序），需要管理员权限。</p>
                <label class="nw-switch-row">
                  <span><b>启用 TUN 模式</b><small>{{ state.tun.admin ? '当前已是管理员权限' : '开启时将弹出 Windows UAC 确认' }}</small></span>
                  <input type="checkbox" class="nw-switch" :checked="state.tun.enabled"
                    :disabled="state.busy || (!state.tun.enabled && !canStart)"
                    @change="toggleTun($event.target.checked)" />
                </label>
                <p v-if="!state.tun.admin" class="nw-tip warn">当前 miMoon 不是管理员：会通过提权助手单独运行 mihomo，只提升内核权限。</p>
                <div v-if="state.tun.pending && isRunning" class="nw-pending-row">
                  <span>TUN 已保存但尚未生效：请允许管理员授权后重试。</span>
                  <button type="button" class="nw-btn small" :disabled="state.busy" @click="retryTun">立即授权</button>
                </div>
              </div>
            </div>

            <div class="nw-card">
              <div class="nw-card-head">
                <div><h2>代理模式与端口</h2><span class="nw-sub">运行中切换模式即时生效，端口修改需先停止代理</span></div>
              </div>
              <div class="nw-modes">
                <button v-for="item in modes" :key="item.id" type="button" :class="{ active: state.mode === item.id }"
                  :aria-pressed="state.mode === item.id" :disabled="state.busy" @click="setMode(item.id)">
                  <b>{{ item.name }}</b><span>{{ item.desc }}</span>
                </button>
              </div>
              <div class="nw-settings-row">
                <div class="nw-port-box">
                  <span class="nw-label">默认混合端口</span>
                  <div class="nw-port-input">
                    <input type="number" min="1024" max="65535" step="1" v-model="portDraft"
                      :disabled="isRunning || state.busy" aria-label="混合端口" />
                    <button type="button" class="nw-btn subtle small" :disabled="isRunning || state.busy || portDraft === String(state.mixedPort)" @click="applyPort">应用</button>
                  </div>
                  <p v-if="state.runningPort && state.runningPort !== state.mixedPort" class="nw-tip">本次使用 {{ state.runningPort }}，下次启动恢复默认端口</p>
                  <p v-else class="nw-tip">{{ isRunning ? '停止代理后可修改端口' : 'HTTP 与 SOCKS5 共用同一个本机端口' }}</p>
                </div>
                <div class="nw-stack-box">
                  <span class="nw-label">TUN 协议栈</span>
                  <div class="nw-seg">
                    <button v-for="item in stacks" :key="item.id" type="button" :class="{ active: state.tun.stack === item.id }"
                      :disabled="state.busy" @click="setTunStack(item.id)">{{ item.name }}</button>
                  </div>
                  <p class="nw-tip">{{ stackDesc }}</p>
                </div>
              </div>
            </div>

            <div v-if="!state.profiles.length" class="nw-callout">
              <div><b>还没有订阅配置</b><span>导入 Clash / Mihomo YAML 或订阅链接后，就可以启动代理。</span></div>
              <button type="button" class="nw-btn primary small" @click="tab = 'profiles'">添加订阅</button>
            </div>
          </section>

          <section v-else-if="tab === 'profiles'" class="nw-page">
            <div class="nw-profiles">
              <div class="nw-card nw-profile-card">
                <div class="nw-card-head">
                  <div><h2>订阅配置</h2><span class="nw-sub">共 {{ state.profiles.length }} 份 · 最多 {{ maxProfiles }} 份</span></div>
                  <span v-if="activeProfile" class="nw-badge ok">当前：{{ activeProfile.name }}</span>
                </div>
                <div class="nw-reminder" :class="{ 'is-off': !state.usageReminder.enabled }">
                  <div class="nw-reminder-head">
                    <label class="nw-auto-toggle">
                      <input type="checkbox" class="nw-switch" :checked="state.usageReminder.enabled"
                        :disabled="reminderSaving" aria-label="流量与到期提醒"
                        @change="toggleUsageReminder" />
                      <span>流量与到期提醒</span>
                    </label>
                    <span class="nw-reminder-hint">仅查询或刷新到用量后提醒，不后台轮询</span>
                  </div>
                  <div class="nw-reminder-fields">
                    <label title="剩余流量占总流量低于此比例时提醒">
                      <span>剩余流量低于</span>
                      <input type="number" min="1" max="100" step="1" inputmode="numeric"
                        :value="state.usageReminder.thresholdPercent"
                        :disabled="reminderSaving || !state.usageReminder.enabled"
                        aria-label="剩余流量低于百分比" @change="changeReminderThreshold" />
                      <span>%</span>
                    </label>
                    <label title="距离订阅到期不足这些天时提醒">
                      <span>到期前</span>
                      <input type="number" min="1" max="30" step="1" inputmode="numeric"
                        :value="state.usageReminder.expireDays"
                        :disabled="reminderSaving || !state.usageReminder.enabled"
                        aria-label="订阅到期提前提醒天数" @change="changeReminderExpireDays" />
                      <span>天</span>
                    </label>
                  </div>
                </div>
                <div v-if="lastRefreshView" class="nw-last-refresh" :class="'is-' + (lastRefreshView.result || 'idle')" :title="lastRefreshView.tip || null">
                  <span class="nw-last-refresh-dot" aria-hidden="true"></span>
                  <span class="nw-last-refresh-label">{{ lastRefreshView.label }}</span>
                  <span class="nw-last-refresh-text"><b>{{ lastRefreshView.name }}</b> · {{ lastRefreshView.message }}</span>
                  <span v-if="lastRefreshView.at" class="nw-last-refresh-time">{{ formatTime(lastRefreshView.at) }}</span>
                </div>
                <div v-if="!state.profiles.length" class="nw-empty">
                  <b>还没有导入配置</b><span>在右侧添加订阅链接，或粘贴 Clash / Mihomo YAML。</span>
                </div>
                <ul v-else class="nw-profile-list">
                  <li v-for="p in state.profiles" :key="p.id" :class="{ active: p.active }">
                    <span class="nw-profile-icon" aria-hidden="true">
                      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7c0-1.1.9-2 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z" /><path d="M8 12h8M8 15.5h5" /></svg>
                    </span>
                    <div class="nw-profile-main">
                      <div class="nw-profile-name"><b :title="p.name">{{ p.name }}</b><em v-if="p.active">当前使用</em></div>
                      <div class="nw-profile-meta">
                        <span>{{ p.sourceType === 'url' ? '订阅 · ' + (p.sourceHost || '远程') : '本地 YAML' }}</span>
                        <span>{{ p.nodeCount == null ? '动态获取' : p.nodeCount + ' 个节点' }}</span>
                        <span>更新于 {{ formatTime(p.updatedAt) }}</span>
                      </div>
                    </div>
                    <div class="nw-profile-actions">
                      <template v-if="removeArmedId === p.id">
                        <button type="button" class="nw-btn danger small" :disabled="state.busy || profileBusyId === p.id" @click="removeProfile(p)">确认删除</button>
                        <button type="button" class="nw-btn subtle small" @click="removeArmedId = ''">取消</button>
                      </template>
                      <template v-else>
                        <button v-if="!p.active" type="button" class="nw-btn primary small" :disabled="state.busy || profileBusyId === p.id" @click="activateProfile(p)">启用</button>
                        <button v-if="p.sourceType === 'url'" type="button" class="nw-btn subtle small" :disabled="state.busy || profileBusyId === p.id || usageLoading.has(p.id)" @click="refreshProfile(p)">{{ profileBusyId === p.id ? '处理中…' : '刷新配置' }}</button>
                        <button v-if="p.canRollback" type="button" class="nw-btn subtle small" title="回滚到上一份可用配置" :disabled="state.busy || profileBusyId === p.id" @click="rollbackProfile(p)">回滚</button>
                        <button type="button" class="nw-btn subtle small" :disabled="state.busy || profileBusyId === p.id" @click="removeArmedId = p.id">删除</button>
                      </template>
                    </div>
                    <div v-if="p.sourceType === 'url'" class="nw-usage">
                      <div class="nw-usage-head">
                        <b>剩余流量 {{ remainingText(p.usage) }}<template v-if="p.usage?.total"> / {{ formatBytes(p.usage.total) }}</template></b>
                        <button type="button" class="nw-btn subtle small" :disabled="state.busy || usageLoading.has(p.id)" @click="queryUsage(p)">{{ usageLoading.has(p.id) ? '查询中…' : '查询流量' }}</button>
                      </div>
                      <template v-if="p.usage">
                        <div v-if="p.usage.remaining !== null" class="nw-usage-meter">
                          <progress max="100" :value="usagePercent(p.usage)" aria-label="订阅已用流量"></progress>
                          <span>已用 {{ usagePercent(p.usage) }}%</span>
                        </div>
                        <div class="nw-profile-meta">
                          <span v-if="p.usage.upload !== null">上传 {{ formatBytes(p.usage.upload) }}</span>
                          <span v-if="p.usage.download !== null">下载 {{ formatBytes(p.usage.download) }}</span>
                          <span v-if="p.usage.expire">{{ expiryText(p.usage.expire) }}</span>
                          <span>查询于 {{ formatTime(p.usage.checkedAt) }}</span>
                        </div>
                      </template>
                    </div>
                    <div v-if="p.sourceType === 'url'" class="nw-auto">
                      <div class="nw-auto-bar">
                        <label class="nw-auto-toggle">
                          <input type="checkbox" class="nw-switch" :checked="p.autoUpdate.enabled"
                            :disabled="state.busy || profileBusyId === p.id"
                            :aria-label="'自动更新：' + p.name"
                            @change="toggleAutoUpdate(p, $event)" />
                          <span>自动更新</span>
                        </label>
                        <label class="nw-auto-interval">
                          <span>更新间隔</span>
                          <select :value="p.autoUpdate.intervalMinutes"
                            :disabled="state.busy || profileBusyId === p.id"
                            :aria-label="'自动更新间隔：' + p.name"
                            @change="changeAutoUpdateInterval(p, $event)">
                            <option v-for="item in autoUpdateOptions(p.autoUpdate)" :key="item.minutes" :value="item.minutes">{{ item.label }}</option>
                          </select>
                        </label>
                      </div>
                      <template v-if="autoUpdateSummaryVisible(p.autoUpdate)">
                        <div class="nw-auto-summary">
                          <span v-if="p.autoUpdate.enabled" class="nw-auto-next">下次更新：<b>{{ formatNextUpdate(p.autoUpdate.nextUpdateAt) }}</b></span>
                          <span v-if="p.autoUpdate.lastCheckedAt" class="nw-auto-checked">上次检查：{{ formatTime(p.autoUpdate.lastCheckedAt) }}</span>
                          <span v-if="autoUpdateStatusText(p.autoUpdate)" class="nw-auto-status" :class="'is-' + (p.autoUpdate.lastStatus || 'idle')">{{ autoUpdateStatusText(p.autoUpdate) }}</span>
                          <span v-if="!p.autoUpdate.lastCheckedAt && p.autoUpdate.enabled" class="nw-auto-checked">尚未检查</span>
                        </div>
                        <p v-if="p.autoUpdate.lastMessage" class="nw-auto-message" :class="{ error: p.autoUpdate.lastStatus === 'error' }" :title="p.autoUpdate.lastMessage">{{ p.autoUpdate.lastMessage }}</p>
                      </template>
                    </div>
                  </li>
                </ul>
              </div>

              <aside class="nw-side">
                <div class="nw-card nw-add-card">
                  <div class="nw-card-head"><div><h2>添加订阅</h2><span class="nw-sub">配置原文只保存在本机数据库</span></div></div>
                  <div class="nw-seg nw-add-mode">
                    <button type="button" :class="{ active: addMode === 'url' }" @click="addMode = 'url'">订阅链接</button>
                    <button type="button" :class="{ active: addMode === 'yaml' }" @click="addMode = 'yaml'">粘贴 YAML</button>
                  </div>
                  <label class="nw-field">
                    <span>名称（可选）</span>
                    <input v-model="form.name" maxlength="80" placeholder="例如：机场 A" />
                  </label>
                  <template v-if="addMode === 'url'">
                    <label class="nw-field">
                      <span>订阅地址</span>
                      <input v-model.trim="form.url" maxlength="2048" placeholder="https://example.com/subscribe" spellcheck="false" />
                    </label>
                    <p class="nw-tip">支持 https:// 或 http://，最多 4 次跳转。列表只会显示域名，不显示完整地址。</p>
                  </template>
                  <template v-else>
                    <div class="nw-yaml-head">
                      <span>Clash / Mihomo YAML</span>
                      <button type="button" class="nw-btn subtle small" @click="pickYamlFile">选择文件</button>
                      <input ref="fileInput" class="nw-file" type="file" accept=".yaml,.yml,.txt,text/yaml" @change="readYamlFile" />
                    </div>
                    <textarea class="nw-yaml" v-model="form.yaml" wrap="off" spellcheck="false" placeholder="粘贴完整的 YAML 配置…"></textarea>
                    <p v-if="fileLabel" class="nw-tip">已读取：{{ fileLabel }}</p>
                    <p class="nw-tip">最大 4MB；支持 proxies、proxy-groups、rules 等 Clash 配置字段。</p>
                  </template>
                  <button type="button" class="nw-btn primary full" :disabled="submitting || state.busy" @click="submitProfile">{{ submitting ? '正在导入…' : '导入配置' }}</button>
                  <p class="nw-tip nw-add-note">导入不会自动启动代理；启用订阅后点击「启动代理」。</p>
                </div>

                <div class="nw-card nw-recommend-card" aria-label="推荐机场">
                  <div class="nw-card-head nw-recommend-head">
                    <div>
                      <h2>推荐机场</h2>
                      <span class="nw-sub">第三方服务 · 与 miMoon 无关</span>
                    </div>
                    <span class="nw-recommend-host">{{ recommendedAirport.host }}</span>
                  </div>
                  <div class="nw-recommend-main">
                    <div class="nw-recommend-copy">
                      <b>{{ recommendedAirport.name }}</b>
                      <small>推荐链接 · 第三方服务</small>
                    </div>
                    <button type="button" class="nw-btn subtle small nw-recommend-open"
                      :disabled="recommendedOpening" :title="recommendedAirport.url"
                      @click="openRecommendedAirport">
                      {{ recommendedOpening ? '正在打开…' : '前往官网' }}
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>
                    </button>
                  </div>
                  <p class="nw-recommend-note">由第三方运营，与 miMoon 无关；请自行判断并阅读其条款。</p>
                </div>
              </aside>
            </div>
          </section>

          <section v-else-if="tab === 'proxies'" class="nw-page">
            <div class="nw-card">
              <div class="nw-card-head">
                <div><h2>节点与代理组</h2><span class="nw-sub">{{ proxySubtitle }}</span></div>
                <div class="nw-head-actions">
                  <input v-model.trim="proxyQuery" class="nw-search" placeholder="搜索代理组或节点" aria-label="搜索代理组或节点" />
                  <button v-if="delayTask" type="button" class="nw-btn subtle small" :disabled="delayTask.cancelled" @click="delayTask.cancelled = true">{{ delayTask.cancelled ? '停止中' : '停止测试' }} {{ delayTask.done }}/{{ delayTask.total }}</button>
                  <button v-else type="button" class="nw-btn primary small" :disabled="!groups.length || state.busy" @click="testDelays(groups.flatMap(g => g.all))">测试全部延迟</button>
                  <button type="button" class="nw-btn subtle small" :disabled="!isRunning || loadingProxies" @click="loadProxies">刷新</button>
                </div>
              </div>
              <div v-if="isRunning && groups.length" class="nw-proxy-tools">
                <div class="nw-tool-row">
                  <label class="nw-tool">排序
                    <select v-model="proxySort" aria-label="节点排序">
                      <option v-for="item in proxySortOptions" :key="item.id" :value="item.id">{{ item.label }}</option>
                    </select>
                  </label>
                  <label class="nw-check" title="隐去已测试但超时或失败的节点；未测试节点仍保留">
                    <input type="checkbox" v-model="hideUnavailable" /> 隐藏超时节点
                  </label>
                  <label class="nw-check"><input type="checkbox" v-model="favoritesOnly" /> 只看收藏</label>
                  <button type="button" class="nw-btn subtle small"
                    :disabled="!proxyQuery.trim() || !searchTestNames.length || !!delayTask || state.busy"
                    @click="testSearchResults">仅测搜索结果</button>
                </div>
                <p v-if="effectiveRoute" class="nw-route-line">当前生效　<b>{{ effectiveRoute }}</b></p>
              </div>
              <div v-if="!isRunning" class="nw-empty">
                <b>代理尚未运行</b><span>启动网络代理后，这里会列出策略组和可选节点。</span>
                <button type="button" class="nw-btn primary small" @click="tab = 'overview'">前往启动</button>
              </div>
              <p v-else-if="proxyError" class="nw-inline-error">{{ proxyError }}</p>
              <div v-else-if="loadingProxies && !groups.length" class="nw-empty"><span>正在读取代理组…</span></div>
              <div v-else-if="!filteredGroups.length" class="nw-empty">
                <span>{{ emptyProxyText }}</span>
              </div>
              <div v-else class="nw-groups">
                <details v-for="(g, index) in filteredGroups" :key="g.name" class="nw-group" :open="index === 0">
                  <summary>
                    <span class="nw-group-name" :title="g.name">{{ g.name }}</span>
                    <span class="nw-badge plain">{{ g.type }}</span>
                    <span class="nw-group-now" :title="g.now">{{ g.now ? '当前：' + g.now : '' }}</span>
                    <button v-if="g.fixed" type="button" class="nw-btn subtle small" :disabled="state.busy" @click.prevent.stop="restoreAutomatic(g)">恢复自动</button>
                    <span class="nw-group-count">{{ g.all.length }} 个节点</span>
                    <button type="button" class="nw-btn subtle small" :disabled="!!delayTask || state.busy" @click.prevent.stop="testDelays(g.all)">测试本组</button>
                    <button type="button" class="nw-btn subtle small" :disabled="!g.selectable || !!delayTask || state.busy || pickingGroups.has(g.name)"
                      title="测速后选择本组延迟最低的可用节点" @click.prevent.stop="selectFastest(g)">{{ pickingGroups.has(g.name) ? '选择中…' : '选低延迟' }}</button>
                  </summary>
                  <p v-if="g.name === 'GLOBAL' && state.mode !== 'global'" class="nw-tip">全局模式下使用此组。当前模式不会随节点选择改变。</p>
                  <p v-else-if="g.name === 'GLOBAL' && globalRoute.length" class="nw-tip">当前线路　{{ globalRoute.join(' → ') }}</p>
                  <p v-else-if="inactiveParent(g)" class="nw-tip">
                    此组不在当前全局线路中。
                    <button type="button" class="nw-btn subtle small" :disabled="state.busy"
                      @click="chooseProxy(inactiveParent(g), g.name)">将 {{ inactiveParent(g).name }} 切到此组</button>
                  </p>
                  <p v-else-if="g.canFix" class="nw-tip">{{ g.fixed ? '已固定：' + g.fixed : '自动选择中，点击节点可手动固定。' }}</p>
                  <p v-else-if="!g.selectable" class="nw-tip">此策略组由内核调度，仅支持测试延迟。</p>
                  <div class="nw-chips">
                    <div v-for="name in groupMembers(g)" :key="name" class="nw-node" :class="{ active: g.now === name }">
                      <button type="button" class="nw-node-fav" :class="{ on: isFavorite(name) }"
                        :aria-pressed="isFavorite(name)" :aria-label="(isFavorite(name) ? '取消收藏 ' : '收藏 ') + name"
                        :title="isFavorite(name) ? '取消收藏' : '收藏节点'"
                        :disabled="favoritePending.has(name) || state.busy" @click.stop="toggleFavorite(name)">
                        <svg width="15" height="15" viewBox="0 0 24 24" :fill="isFavorite(name) ? 'currentColor' : 'none'"
                          stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
                          <path d="M12 2.8l2.85 5.78 6.38.93-4.62 4.5 1.09 6.36L12 17.37l-5.7 3 1.09-6.36-4.62-4.5 6.38-.93L12 2.8z"/>
                        </svg>
                      </button>
                      <button type="button" class="nw-node-select" :disabled="!g.selectable || state.busy"
                        :aria-pressed="g.now === name" :title="name" @click="chooseProxy(g, name)">
                        <span class="nw-node-name">{{ name }}<em v-if="isRecent(name) && !isFavorite(name)" class="nw-node-recent" title="最近使用">最近</em></span>
                        <small :class="delayClass(name)">{{ delayText(name) }}</small>
                      </button>
                      <button v-if="canTest(name)" type="button" class="nw-node-test" :disabled="!!delayTask || state.busy"
                        :aria-label="'测试 ' + name + ' 的延迟'" title="测试延迟" @click="testDelays([name])">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 2 4 14h7l-.5 8L20 10h-7z"/></svg>
                      </button>
                    </div>
                    <button v-if="hasMoreMembers(g)" type="button" class="nw-btn subtle small nw-more" @click="expandGroup(g.name)">展开全部 {{ groupMemberCount(g) }} 个</button>
                  </div>
                </details>
              </div>
            </div>
          </section>

          <section v-else-if="tab === 'connections'" class="nw-page">
            <div class="nw-card">
              <div class="nw-card-head">
                <div><h2>活动连接</h2><span class="nw-sub">{{ connectionSubtitle }}</span></div>
                <div class="nw-head-actions">
                  <button type="button" class="nw-btn subtle small" :disabled="loadingConnections" @click="loadConnections">刷新</button>
                  <button type="button" class="nw-btn danger-soft small" :disabled="!connections.length || state.busy" @click="closeAllConnections">{{ closeAllArmed ? '确认关闭全部' : '全部关闭' }}</button>
                </div>
              </div>
              <div v-if="!isRunning" class="nw-empty">
                <b>代理尚未运行</b><span>启动后这里会显示经过内核的实时连接。</span>
              </div>
              <p v-else-if="connectionError" class="nw-inline-error">{{ connectionError }}</p>
              <div v-else-if="loadingConnections && !connections.length" class="nw-empty"><span>正在读取活动连接…</span></div>
              <div v-else-if="!connections.length" class="nw-empty"><b>当前没有活动连接</b><span>有流量经过 mihomo 时会实时出现在这里。</span></div>
              <div v-else class="nw-table-wrap">
                <table class="nw-conn-table">
                  <thead><tr><th>主机 / 进程</th><th>网络</th><th>链路</th><th>规则</th><th>流量</th><th></th></tr></thead>
                  <tbody>
                    <tr v-for="item in connections" :key="item.id">
                      <td class="nw-conn-host"><b :title="item.host">{{ item.host || '未知主机' }}</b><small v-if="item.process" :title="item.process">{{ item.process }}</small></td>
                      <td><span class="nw-conn-net">{{ item.network || '—' }}</span><small>{{ item.type }}</small></td>
                      <td class="nw-conn-chain" :title="item.chains.join(' → ')">{{ item.chains.length ? item.chains.join(' → ') : '—' }}</td>
                      <td class="nw-conn-rule" :title="item.rule + (item.rulePayload ? ' · ' + item.rulePayload : '')">{{ item.rule || '—' }}<small>{{ item.rulePayload }}</small></td>
                      <td class="nw-conn-traffic"><span>↑ {{ formatBytes(item.upload) }}</span><span>↓ {{ formatBytes(item.download) }}</span></td>
                      <td><button type="button" class="nw-btn subtle small" :disabled="state.busy" @click="closeConnection(item)">关闭</button></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>

        <transition name="nw-toast">
          <div v-if="toast" class="nw-toast" role="status">{{ toast }}</div>
        </transition>
      </div>
    `,

    setup() {
      const api = window.mimoon;
      const state = ref(emptyState());
      const tab = ref('overview');
      const actionError = ref('');
      const loadError = ref('');
      const dismissedLastError = ref('');
      const toast = ref('');
      const recommendedOpening = ref(false);
      const submitting = ref(false);
      const addMode = ref('url');
      const form = reactive({ name: '', url: '', yaml: '' });
      const fileLabel = ref('');
      const fileInput = ref(null);
      const profileBusyId = ref('');
      const usageLoading = reactive(new Set());
      const reminderSaving = ref(false);
      const removeArmedId = ref('');
      const portDraft = ref('7890');
      const proxyQuery = ref('');
      const proxySort = ref('original');
      const hideUnavailable = ref(false);
      const favoritesOnly = ref(false);
      const favoritePending = reactive(new Set());
      const pickingGroups = reactive(new Set());
      const groups = ref([]);
      const loadingProxies = ref(false);
      const proxyError = ref('');
      const groupExpanded = reactive(new Set());
      const delays = reactive(new Map());
      const testing = reactive(new Set());
      const delayTask = ref(null);
      const connections = ref([]);
      const loadingConnections = ref(false);
      const connectionError = ref('');
      const closeAllArmed = ref(false);
      const testRunning = ref(false);
      const testResult = ref(null);
      const ipInfo = ref(null);
      const ipError = ref('');
      const ipLoading = ref(false);
      let routeEpoch = 0;
      let unsubscribe = null;
      let unsubscribeTraffic = null;
      let unsubscribeOverview;
      let pollTimer = 0;
      let toastTimer = 0;

      function applyState(value) {
        if (!value || typeof value !== 'object') return;
        const base = emptyState();
        const next = { ...base, ...value };
        next.core = { ...base.core, ...plainObject(value.core) };
        next.tun = { ...base.tun, ...plainObject(value.tun) };
        next.profiles = Array.isArray(value.profiles) ? value.profiles.map(normalizeProfile) : [];
        const rawTraffic = plainObject(value.traffic);
        next.traffic = {
          ...base.traffic,
          ...rawTraffic,
          samples: Array.isArray(rawTraffic.samples) ? rawTraffic.samples.slice(-60) : [],
        };
        next.lastRefresh = normalizeLastRefresh(value.lastRefresh);
        next.nodePreferences = normalizeNodePreferences(value.nodePreferences);
        next.usageReminder = normalizeUsageReminder(value.usageReminder);
        const prev = state.value;
        if (next.status !== prev.status || next.activeProfileId !== prev.activeProfileId ||
            next.routeVersion !== prev.routeVersion || next.mode !== prev.mode) {
          routeEpoch += 1;
          testResult.value = null;
          testRunning.value = false;
          ipInfo.value = null;
          ipError.value = '';
          ipLoading.value = false;
          delayTask.value = null;
          testing.clear();
          loadingProxies.value = false;
          if (next.status !== 'running' || next.activeProfileId !== prev.activeProfileId) {
            groups.value = [];
            groupExpanded.clear();
            delays.clear();
          }
        }
        state.value = next;
      }

      const activeProfile = computed(() => state.value.profiles.find((item) => item.id === state.value.activeProfileId) || null);
      const isRunning = computed(() => state.value.status === 'running');
      const canStart = computed(() => state.value.core.installed && Boolean(activeProfile.value));
      const statusText = computed(() => STATUS_TEXT[state.value.status] || '已停止');
      const statusClass = computed(() => state.value.status);
      const heroTitle = computed(() => {
        if (state.value.status === 'running') return '网络代理正在运行';
        if (state.value.status === 'starting') return '正在启动网络代理';
        if (state.value.status === 'stopping') return '正在停止网络代理';
        if (state.value.status === 'error') return '网络代理需要处理';
        return '网络代理已停止';
      });
      const heroDesc = computed(() => {
        if (state.value.status === 'running') {
          if (state.value.mode === 'global' && state.value.globalTarget) {
            return `全局线路　GLOBAL → ${state.value.globalTarget}`;
          }
          return activeProfile.value ? `当前使用「${activeProfile.value.name}」` : '代理已经启动。';
        }
        if (state.value.status === 'starting' || state.value.status === 'stopping') return '正在应用配置，请稍候…';
        if (state.value.portConflict) return '可释放默认端口后重试，或仅本次使用空闲端口。';
        if (state.value.status === 'error') return state.value.lastError || '内核提前退出或启动失败，请检查配置后重试。';
        if (!state.value.core.installed) return '先下载并校验 mihomo 内核，再导入订阅配置。';
        if (!activeProfile.value) return '导入并启用一份订阅配置后即可启动代理。';
        return '内核和订阅已就绪。启动后可通过系统代理或 TUN 模式接管流量。';
      });
      const startButtonText = computed(() => {
        if (state.value.status === 'starting') return '正在启动…';
        if (state.value.status === 'stopping') return '正在停止…';
        return '启动代理';
      });
      const commandNote = computed(() => {
        if (state.value.busy && state.value.busyLabel) return state.value.busyLabel;
        if (state.value.portConflict) return '混合端口冲突';
        if (isRunning.value) return `运行中 · 127.0.0.1:${state.value.runningPort || state.value.mixedPort}`;
        return state.value.core.installed ? '内核就绪' : '等待下载内核';
      });
      const corePercent = computed(() => {
        const total = Number(state.value.core.total) || 0;
        const progress = Number(state.value.core.progress) || 0;
        if (!total) return 8;
        return Math.max(0, Math.min(100, Math.round((progress / total) * 100)));
      });
      const coreProgressText = computed(() => {
        const { progress, total } = state.value.core;
        if (!total) return formatBytes(progress);
        return `${formatBytes(progress)} / ${formatBytes(total)} · ${corePercent.value}%`;
      });
      const coreCheckDisabled = computed(
        () => state.value.busy || state.value.core.checking || state.value.core.downloading
      );
      const coreActionDisabled = computed(
        () =>
          state.value.busy ||
          state.value.core.checking ||
          state.value.core.downloading ||
          isRunning.value
      );
      const coreUpdateHint = computed(() => {
        if (isRunning.value) return '请先停止网络代理，再升级内核。';
        return '升级会替换本地内核，并重新校验 SHA-256。';
      });
      const systemBadge = computed(() => {
        if (state.value.systemProxyActive) return '已生效';
        if (state.value.systemProxy) return '等待启动';
        return '未启用';
      });
      const systemBadgeClass = computed(() => (state.value.systemProxyActive ? 'ok' : state.value.systemProxy ? 'warn' : 'plain'));
      const tunBadge = computed(() => {
        if (state.value.tun.active) return '已接管';
        if (state.value.tun.pending) return '待管理员授权';
        if (state.value.tun.enabled) return '等待启动';
        return '未启用';
      });
      const tunBadgeClass = computed(() => (state.value.tun.active ? 'ok' : state.value.tun.enabled ? 'warn' : 'plain'));
      const stackDesc = computed(() => {
        const item = STACKS.find((entry) => entry.id === state.value.tun.stack) || STACKS[0];
        return item.desc;
      });
      const globalRoute = computed(() => {
        if (state.value.mode !== 'global') return [];
        const byName = new Map(groups.value.map((group) => [group.name, group]));
        const route = new Set();
        let name = 'GLOBAL';
        while (name && !route.has(name)) {
          route.add(name);
          name = byName.get(name)?.now;
        }
        return [...route];
      });
      const effectiveRoute = computed(() => {
        if (!isRunning.value) return '';
        if (state.value.mode === 'direct') return '直连模式（不经过代理节点）';
        if (state.value.mode === 'global' && globalRoute.value.length) return globalRoute.value.join(' → ');
        const quick = plainObject(state.value.nodeQuick);
        if (quick.group) {
          const group = groups.value.find((item) => item.name === quick.group);
          const now = group?.now || quick.current;
          if (now) return `${quick.group} → ${now}`;
        }
        const main = groups.value.find((item) => item.name !== 'GLOBAL' && item.selectable) ||
          groups.value.find((item) => item.selectable) || groups.value[0];
        return main?.now ? `${main.name} → ${main.now}` : '';
      });
      const inactiveParents = computed(() => {
        const parents = new Map();
        for (const name of globalRoute.value) {
          const parent = groups.value.find((group) => group.name === name);
          if (!parent?.selectable) continue;
          for (const child of parent.all) parents.set(child, parent);
        }
        for (const name of globalRoute.value) parents.delete(name);
        return parents;
      });
      const proxySubtitle = computed(() => {
        if (!isRunning.value) return '启动后可查看并切换';
        if (state.value.mode === 'direct') return '当前为直连模式，所选节点将在切换模式后生效';
        return `${groups.value.length} 个代理组 · 点击节点切换，点击闪电测延迟`;
      });
      const connectionSubtitle = computed(() => {
        const upload = connections.value.reduce((sum, item) => sum + (Number(item.upload) || 0), 0);
        const download = connections.value.reduce((sum, item) => sum + (Number(item.download) || 0), 0);
        return `${connections.value.length} 个连接 · ↑ ${formatBytes(upload)} · ↓ ${formatBytes(download)}`;
      });
      const lastRefreshView = computed(() => {
        const last = state.value.lastRefresh;
        if (!last || !last.profileId) return null;
        const profile = state.value.profiles.find((item) => item.id === last.profileId);
        return {
          result: last.result || '',
          label: last.result === 'rollback' ? '最近回滚' : last.result === 'error' ? '最近刷新失败' : '最近刷新',
          name: profile ? profile.name : '已删除的订阅',
          message: last.message || '操作已完成',
          at: last.at || 0,
          tip: last.hotError ? `热重载失败原因：${last.hotError}` : '',
        };
      });
      const filteredGroups = computed(() => {
        const query = proxyQuery.value.trim().toLowerCase();
        return groups.value.filter((group) => {
          const all = Array.isArray(group.all) ? group.all : [];
          const nameMatches = !query || String(group.name).toLowerCase().includes(query);
          const matched = nameMatches ? all : all.filter((name) => String(name).toLowerCase().includes(query));
          if (query && !matched.length) return false;
          if (hideUnavailable.value || favoritesOnly.value) return matched.some((name) => nodePassesFilters(name));
          return true;
        });
      });
      const searchTestNames = computed(() => {
        if (!proxyQuery.value.trim()) return [];
        const names = [];
        for (const group of filteredGroups.value) {
          for (const name of groupMemberChoices(group)) {
            if (canTest(name)) names.push(name);
          }
        }
        return [...new Set(names)];
      });
      const emptyProxyText = computed(() => {
        if (proxyQuery.value.trim()) return '没有匹配的代理组或节点';
        if (favoritesOnly.value) return '当前筛选下没有收藏节点';
        if (hideUnavailable.value) return '当前筛选下没有可显示的节点';
        return '当前配置没有可显示的代理组';
      });
      const trafficBadge = computed(() => {
        if (state.value.traffic.live) return '实时';
        if (isRunning.value) return '等待数据';
        return '未运行';
      });
      const trafficBadgeClass = computed(() => (state.value.traffic.live ? 'ok' : isRunning.value ? 'warn' : 'plain'));
      const trafficChart = computed(() => {
        const list = (Array.isArray(state.value.traffic.samples) ? state.value.traffic.samples : [])
          .slice(-60)
          .map((item) => ({
            at: Number(item && item.at) || 0,
            up: Math.max(0, Number(item && item.up) || 0),
            down: Math.max(0, Number(item && item.down) || 0),
          }));
        if (!list.length) return { hasData: false, downLine: '', upLine: '', downArea: '', upArea: '', maxRate: 0, count: 0 };
        const width = 600;
        const top = 18;
        const bottom = 138;
        let maxRate = 0;
        for (const item of list) maxRate = Math.max(maxRate, item.up, item.down);
        const scaleMax = Math.max(maxRate, 1);
        const xAt = (index) => (list.length === 1 ? width : (index / (list.length - 1)) * width);
        const build = (key) => list
          .map((item, index) => `${xAt(index).toFixed(1)},${(bottom - (item[key] / scaleMax) * (bottom - top)).toFixed(1)}`)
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
      });
      const trafficChartLabel = computed(() => {
        if (!trafficChart.value.hasData) return '实时流量趋势暂无数据';
        return `最近 ${trafficChart.value.count} 个流量采样点，当前下载 ${formatRate(state.value.traffic.down)}，上传 ${formatRate(state.value.traffic.up)}`;
      });
      const ipLocation = computed(() => {
        const info = ipInfo.value;
        return info ? [...new Set([info.country, info.region, info.city].filter(Boolean))].join(' · ') : '';
      });
      const testLatencyText = computed(() => {
        const result = testResult.value;
        if (!result) return '—';
        return result.latencyMs === null || result.latencyMs === undefined ? '未测出' : `${result.latencyMs} ms`;
      });
      const testLatencySub = computed(() => {
        const result = testResult.value;
        if (!result) return 'gstatic.com/generate_204';
        return result.latencyGroup;
      });
      const testSpeedText = computed(() => {
        const result = testResult.value;
        if (!result) return '—';
        if (result.downloadMbps === null || result.downloadMbps === undefined) return '未测出';
        return `${Number(result.downloadMbps).toFixed(2)} Mbps`;
      });
      const testSpeedSub = computed(() => {
        const result = testResult.value;
        if (!result) return '8 MB 公开基准数据';
        if (!result.downloadBytes) return '未下载到测速数据';
        const seconds = Number(result.downloadSeconds) || 0;
        const suffix = result.downloadPartial ? ' · 限时截断' : '';
        return `${formatBytes(result.downloadBytes)} · ${seconds.toFixed(1)} 秒${suffix}`;
      });
      const testErrorText = computed(() => {
        const result = testResult.value;
        if (!result) return '';
        const messages = [];
        if (result.latencyError) messages.push(`延迟：${result.latencyError}`);
        if (result.speedError) messages.push(`速度：${result.speedError}`);
        return messages.join(' · ');
      });
      const testHint = computed(() => {
        if (!isRunning.value) return '启动代理后可测试当前线路。';
        if (testRunning.value) return '正在测试当前线路，最长约 20 秒。';
        return '查询出口 IP，测试延迟并下载最多 8 MB 的测速文件。';
      });
      const errorText = computed(() => {
        if (actionError.value) return actionError.value;
        if (loadError.value) return loadError.value;
        const last = state.value.lastError || '';
        return last && last !== dismissedLastError.value ? last : '';
      });
      const maxProfiles = MAX_PROFILE_COUNT;
      const tabs = TABS;
      const modes = MODES;
      const stacks = STACKS;

      function flash(text) {
        toast.value = text;
        clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
          toast.value = '';
        }, 2600);
      }

      function dismissError() {
        actionError.value = '';
        loadError.value = '';
        dismissedLastError.value = state.value.lastError || '';
      }

      async function perform(task, successText) {
        actionError.value = '';
        dismissedLastError.value = '';
        loadError.value = '';
        try {
          const result = await task();
          if (result && typeof result === 'object' && typeof result.status === 'string') applyState(result);
          if (successText) flash(successText);
          return result;
        } catch (error) {
          actionError.value = messageOf(error);
          return null;
        }
      }

      async function startProxy(useFreePort) {
        await perform(() => api.networkStart(useFreePort), '代理已启动');
      }

      async function stopProxy() {
        await perform(() => api.networkStop(), '代理已停止');
      }

      async function downloadCore() {
        const result = await perform(() => api.networkDownloadCore(), 'mihomo 内核已下载并校验');
        if (result) await silentCheckCoreUpdate();
      }

      async function checkCoreUpdate(force) {
        const result = await perform(() => api.networkCheckCoreUpdate(force === true));
        if (!result) return;
        const core = plainObject(result.core);
        if (core.checkError) {
          actionError.value = String(core.checkError);
          return;
        }
        if (!core.installed) return;
        if (core.updateAvailable) flash(`发现新版本 ${core.latestVersion}`);
        else flash('当前已是最新版本');
      }

      async function silentCheckCoreUpdate() {
        if (typeof api.networkCheckCoreUpdate !== 'function') return;
        try {
          const result = await api.networkCheckCoreUpdate(false);
          if (result && typeof result.status === 'string') applyState(result);
        } catch {}
      }

      async function upgradeCore() {
        if (isRunning.value) {
          actionError.value = '请先停止网络代理，再升级内核';
          return;
        }
        if (!state.value.core.updateAvailable) return;
        const latest = state.value.core.latestVersion;
        const result = await perform(() => api.networkUpgradeCore(), `已升级到 mihomo ${latest}`);
        if (result) await silentCheckCoreUpdate();
      }

      async function toggleSystemProxy(enabled) {
        if (enabled === state.value.systemProxy) return;
        await perform(() => api.networkSetSystemProxy(Boolean(enabled)), enabled ? '系统代理已开启' : '系统代理已恢复');
      }

      async function toggleTun(enabled) {
        if (enabled === state.value.tun.enabled) return;
        await perform(() => api.networkSetTun(Boolean(enabled)), enabled ? 'TUN 模式已启用' : 'TUN 模式已关闭');
      }

      async function retryTun() {
        await perform(() => api.networkSetTun(true), 'TUN 模式已重新应用');
      }

      async function setMode(mode) {
        if (mode === state.value.mode) return;
        await perform(() => api.networkSetMode(mode), '代理模式已切换');
      }

      async function setTunStack(stack) {
        if (stack === state.value.tun.stack) return;
        await perform(() => api.networkSetTunStack(stack), 'TUN 协议栈已切换');
      }

      async function applyPort() {
        const port = Number(portDraft.value);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) {
          actionError.value = '混合端口需为 1024–65535 之间的整数';
          return;
        }
        if (port === state.value.mixedPort) return;
        await perform(() => api.networkSetMixedPort(port), '混合端口已更新');
      }

      async function activateProfile(profile) {
        if (!profile || profile.active) return;
        profileBusyId.value = profile.id;
        try {
          await perform(() => api.networkSetActiveProfile(profile.id), `已启用「${profile.name}」`);
        } finally {
          profileBusyId.value = '';
        }
      }

      async function refreshProfile(profile) {
        if (!profile) return;
        if (state.value.busy || profileBusyId.value === profile.id) return;
        profileBusyId.value = profile.id;
        try {
          const result = await perform(() => api.networkRefreshProfile(profile.id));
          if (!result) return;
          const refresh = plainObject(result.lastRefresh);
          const outcome = String(refresh.result || '');
          if (outcome === 'error') {
            actionError.value = String(refresh.message || '刷新订阅失败');
            return;
          }
          const known = Object.prototype.hasOwnProperty.call(REFRESH_RESULT_TEXT, outcome);
          const sameProfile = !refresh.profileId || refresh.profileId === profile.id;
          const text = known && sameProfile && refresh.message
            ? String(refresh.message)
            : REFRESH_RESULT_TEXT[outcome] || `已刷新「${profile.name}」`;
          flash(text);
        } finally {
          profileBusyId.value = '';
        }
      }

      async function setProfileAutoUpdate(profile, patch, successText) {
        if (!profile || !profile.id) return null;
        if (state.value.busy || profileBusyId.value === profile.id) return null;
        profileBusyId.value = profile.id;
        try {
          return await perform(
            () => api.networkSetProfileAutoUpdate(profile.id, patch),
            successText
          );
        } finally {
          profileBusyId.value = '';
        }
      }

      async function toggleAutoUpdate(profile, event) {
        const input = event && event.target;
        if (!profile || !input) return;
        const auto = plainObject(profile.autoUpdate);
        const previous = auto.enabled === true;
        const enabled = Boolean(input.checked);
        if (enabled === previous) return;
        const result = await setProfileAutoUpdate(
          profile,
          { enabled, intervalMinutes: Number(auto.intervalMinutes) || AUTO_UPDATE_DEFAULT_MINUTES },
          enabled ? '已开启自动更新' : '已关闭自动更新'
        );
        if (!result) input.checked = previous;
      }

      async function changeAutoUpdateInterval(profile, event) {
        const select = event && event.target;
        if (!profile || !select) return;
        const auto = plainObject(profile.autoUpdate);
        const previous = Number(auto.intervalMinutes) || AUTO_UPDATE_DEFAULT_MINUTES;
        const value = Number(select.value);
        if (!Number.isFinite(value) || value === previous) return;
        const result = await setProfileAutoUpdate(
          profile,
          { enabled: auto.enabled === true, intervalMinutes: value },
          `自动更新间隔已设为${autoUpdateIntervalText(value)}`
        );
        if (!result) select.value = String(previous);
      }

      async function updateUsageReminder(patch, successText) {
        reminderSaving.value = true;
        try {
          return await perform(() => api.networkSetUsageReminder(patch), successText);
        } finally {
          reminderSaving.value = false;
        }
      }

      async function toggleUsageReminder(event) {
        const input = event && event.target;
        if (!input) return;
        const previous = state.value.usageReminder.enabled;
        const enabled = Boolean(input.checked);
        if (enabled === previous) return;
        const result = await updateUsageReminder(
          { enabled },
          enabled ? '已开启流量与到期提醒' : '已关闭流量与到期提醒'
        );
        if (!result) input.checked = previous;
      }

      async function changeUsageReminderField(field, event, successText) {
        const input = event && event.target;
        if (!input || !['thresholdPercent', 'expireDays'].includes(field)) return;
        const previous = state.value.usageReminder[field];
        const max = field === 'thresholdPercent' ? 100 : 30;
        const raw = Number(input.value);
        if (!Number.isFinite(raw)) {
          input.value = String(previous);
          return;
        }
        const value = Math.min(max, Math.max(1, Math.round(raw)));
        if (value === previous) {
          input.value = String(previous);
          return;
        }
        const result = await updateUsageReminder({ [field]: value }, successText(value));
        input.value = String(result ? value : previous);
      }

      function changeReminderThreshold(event) {
        return changeUsageReminderField('thresholdPercent', event, (value) => `流量提醒阈值已设为 ${value}%`);
      }

      function changeReminderExpireDays(event) {
        return changeUsageReminderField('expireDays', event, (value) => `到期提醒已设为提前 ${value} 天`);
      }

      async function rollbackProfile(profile) {
        if (!profile || profile.canRollback !== true) return;
        if (state.value.busy || profileBusyId.value === profile.id) return;
        profileBusyId.value = profile.id;
        try {
          const result = await perform(() => api.networkRollbackProfile(profile.id));
          if (!result) return;
          removeArmedId.value = '';
          const refresh = plainObject(result.lastRefresh);
          if (refresh.result === 'error') {
            actionError.value = String(refresh.message || '回滚配置失败');
            return;
          }
          flash(refresh.message ? String(refresh.message) : `已回滚「${profile.name}」到上一份配置`);
        } finally {
          profileBusyId.value = '';
        }
      }

      async function queryUsage(profile) {
        usageLoading.add(profile.id);
        try {
          const result = await perform(() => api.networkQueryUsage(profile.id));
          if (!result) return;
          const current = result.profiles.find((item) => item.id === profile.id);
          flash(current?.usage ? '订阅流量已更新' : '订阅服务商暂未提供流量信息');
        } finally {
          usageLoading.delete(profile.id);
        }
      }

      async function removeProfile(profile) {
        if (!profile) return;
        profileBusyId.value = profile.id;
        try {
          const result = await perform(() => api.networkRemoveProfile(profile.id), '订阅已删除');
          if (result) removeArmedId.value = '';
        } finally {
          profileBusyId.value = '';
        }
      }

      function pickYamlFile() {
        if (fileInput.value) fileInput.value.click();
      }

      async function openRecommendedAirport() {
        if (recommendedOpening.value) return;
        if (!api || typeof api.openExternal !== 'function') {
          flash('无法打开浏览器，请稍后重试');
          return;
        }
        recommendedOpening.value = true;
        try {
          const opened = await api.openExternal(RECOMMENDED_AIRPORT.url);
          if (!opened) flash('无法打开浏览器，请检查系统默认浏览器');
        } catch {
          flash('无法打开浏览器，请检查系统默认浏览器');
        } finally {
          recommendedOpening.value = false;
        }
      }

      async function readYamlFile(event) {
        const input = event && event.target;
        const file = input && input.files && input.files[0];
        if (!file) return;
        try {
          if (file.size > MAX_PROFILE_YAML) throw new Error('YAML 文件超过 4MB 上限');
          const text = await file.text();
          if (typeof text !== 'string' || !text.trim()) throw new Error('YAML 文件内容为空');
          form.yaml = text;
          fileLabel.value = file.name;
          if (!form.name.trim()) form.name = file.name.replace(/\.(ya?ml|txt)$/i, '').slice(0, 80);
          actionError.value = '';
        } catch (error) {
          actionError.value = messageOf(error, '读取 YAML 文件失败');
        } finally {
          if (input) input.value = '';
        }
      }

      async function submitProfile() {
        if (submitting.value) return;
        const payload = { name: form.name.trim() };
        if (addMode.value === 'url') {
          if (!form.url.trim()) {
            actionError.value = '请填写订阅地址';
            return;
          }
          payload.url = form.url.trim();
        } else {
          if (!form.yaml.trim()) {
            actionError.value = '请粘贴 Clash / Mihomo YAML 配置，或选择文件';
            return;
          }
          payload.yaml = form.yaml;
        }
        submitting.value = true;
        try {
          const result = await perform(() => api.networkAddProfile(payload), '订阅配置已导入');
          if (result) {
            form.name = '';
            form.url = '';
            form.yaml = '';
            fileLabel.value = '';
            tab.value = 'overview';
          }
        } finally {
          submitting.value = false;
        }
      }

      async function loadProxies() {
        if (!api || loadingProxies.value || !isRunning.value) return;
        const epoch = routeEpoch;
        loadingProxies.value = true;
        try {
          const result = await api.networkGetProxies();
          if (epoch !== routeEpoch) return;
          const list = result && Array.isArray(result.groups) ? result.groups : [];
          function priority(group) {
            if (group.name === 'GLOBAL') return state.value.mode === 'global' ? 0 : 3;
            return group.type === 'Selector' ? 1 : 2;
          }
          groups.value = list.sort((a, b) => priority(a) - priority(b));
          // 轮询只接收更新的历史，避免覆盖刚完成的节点测试或超时状态。
          for (const [name, node] of Object.entries(result?.nodes || {})) {
            if (node.testedAt > (delays.get(name)?.testedAt || 0)) delays.set(name, node);
          }
          proxyError.value = result && result.error ? String(result.error) : '';
        } catch (error) {
          if (epoch === routeEpoch) proxyError.value = messageOf(error, '读取代理组失败');
        } finally {
          if (epoch === routeEpoch) loadingProxies.value = false;
        }
      }

      function canTest(name) {
        return !NON_TESTABLE.has(name);
      }

      function delayText(name) {
        if (!canTest(name)) return '不适用';
        if (testing.has(name)) return '测试中…';
        const current = delays.get(name);
        if (!current) return '未测试';
        return current.delay ? `${current.delay} ms` : current.error || '不可用';
      }

      function delayClass(name) {
        const current = delays.get(name);
        if (!canTest(name) || !current || testing.has(name)) return '';
        if (!current.delay || current.delay > 300) return 'slow';
        return current.delay > 100 ? 'medium' : 'fast';
      }

      async function testDelays(names) {
        if (!isRunning.value || delayTask.value || state.value.busy) return null;
        // 单独探测各成员，避免 mihomo 的组测速接口解除 URLTest / Fallback 的固定节点。
        const queue = [...new Set(names.filter(canTest))];
        if (!queue.length) {
          flash('没有可测试的节点');
          return null;
        }
        const task = reactive({ done: 0, total: queue.length, cancelled: false });
        delayTask.value = task;
        let index = 0;
        async function worker() {
          while (delayTask.value === task && !task.cancelled && index < queue.length) {
            const name = queue[index++];
            testing.add(name);
            let result;
            try {
              result = await api.networkTestProxy(name);
            } catch {
              result = { delay: null, error: '失败', testedAt: Date.now() };
            }
            if (delayTask.value !== task) return;
            if (result) delays.set(name, result);
            testing.delete(name);
            task.done += 1;
          }
        }
        try {
          await Promise.all(Array.from({ length: Math.min(DELAY_CONCURRENCY, queue.length) }, worker));
        } finally {
          if (delayTask.value === task) delayTask.value = null;
        }
        return task;
      }

      function isFavorite(name) {
        return state.value.nodePreferences.favorites.includes(name);
      }

      function isRecent(name) {
        return state.value.nodePreferences.recent.includes(name);
      }

      // 已测出失败或超时的节点才隐藏；未测试节点保留，否则会没法发起首次测速。
      function nodeUnavailable(name) {
        if (!canTest(name) || testing.has(name)) return false;
        const current = delays.get(name);
        return Boolean(current) && !(Number(current.delay) > 0);
      }

      function nodePassesFilters(name) {
        if (favoritesOnly.value && !isFavorite(name)) return false;
        return !(hideUnavailable.value && nodeUnavailable(name));
      }

      function delayValue(name) {
        const current = delays.get(name);
        const value = Number(current && current.delay);
        return Number.isFinite(value) && value > 0 ? value : Number.POSITIVE_INFINITY;
      }

      function sortNodeNames(names) {
        const list = names.slice();
        if (proxySort.value === 'delay') {
          return list
            .map((name, index) => ({ name, index, delay: delayValue(name) }))
            .sort((left, right) => left.delay - right.delay || left.index - right.index)
            .map((item) => item.name);
        }
        if (proxySort.value === 'name') {
          return list.sort((left, right) => String(left).localeCompare(String(right), 'zh-Hans-CN', {
            numeric: true,
            sensitivity: 'base',
          }));
        }
        return list;
      }

      function groupMemberChoices(group) {
        const all = Array.isArray(group.all) ? group.all : [];
        const query = proxyQuery.value.trim().toLowerCase();
        const groupMatches = !query || String(group.name).toLowerCase().includes(query);
        let names = groupMatches ? all.slice() : all.filter((name) => String(name).toLowerCase().includes(query));
        if (favoritesOnly.value) names = names.filter((name) => isFavorite(name));
        if (hideUnavailable.value) names = names.filter((name) => !nodeUnavailable(name));
        return sortNodeNames(names);
      }

      function groupMembers(group) {
        const members = groupMemberChoices(group);
        if (proxyQuery.value.trim() || groupExpanded.has(group.name)) return members;
        const visible = members.slice(0, GROUP_MEMBER_LIMIT);
        // 原顺序下把当前节点保留在首屏；按延迟/名称排序时保持真正的顺序。
        if (proxySort.value === 'original' && group.now && !visible.includes(group.now) && members.includes(group.now)) {
          visible.unshift(group.now);
        }
        return visible;
      }

      function groupMemberCount(group) {
        return groupMemberChoices(group).length;
      }

      function hasMoreMembers(group) {
        return !proxyQuery.value.trim() && !groupExpanded.has(group.name) && groupMemberCount(group) > GROUP_MEMBER_LIMIT;
      }

      function expandGroup(name) {
        groupExpanded.add(name);
      }

      async function toggleFavorite(name) {
        if (!api || favoritePending.has(name) || state.value.busy) return;
        favoritePending.add(name);
        try {
          const favorite = !isFavorite(name);
          await perform(
            () => api.networkSetNodeFavorite(name, favorite),
            favorite ? `已收藏「${name}」` : `已取消收藏「${name}」`
          );
        } finally {
          favoritePending.delete(name);
        }
      }

      async function testSearchResults() {
        if (!proxyQuery.value.trim()) return null;
        return testDelays(searchTestNames.value);
      }

      async function selectFastest(group) {
        if (!group || !group.selectable || !isRunning.value || delayTask.value || state.value.busy || pickingGroups.has(group.name)) return;
        const candidates = groupMemberChoices(group).filter(canTest);
        if (!candidates.length) {
          flash('本组没有可测试的节点');
          return;
        }
        pickingGroups.add(group.name);
        try {
          const task = await testDelays(candidates);
          if (!task || task.cancelled) return;
          let best = null;
          for (const name of candidates) {
            const value = Number(delays.get(name)?.delay);
            if (!(value > 0)) continue;
            if (!best || value < best.delay) best = { name, delay: value };
          }
          if (!best) {
            flash('测速完成，但没有可用节点');
            return;
          }
          const label = group.canFix ? '已固定' : '已选择';
          const result = await perform(
            () => api.networkSelectProxy(group.name, best.name),
            `${label}低延迟节点「${best.name}」· ${best.delay} ms`
          );
          if (result) await loadProxies();
        } finally {
          pickingGroups.delete(group.name);
        }
      }

      async function chooseProxy(group, name) {
        if (!group || !group.selectable || state.value.busy) return;
        const label = group.canFix ? '已固定' : '已选择';
        const result = await perform(() => api.networkSelectProxy(group.name, name), `${label}「${name}」`);
        if (result) await loadProxies();
      }

      async function restoreAutomatic(group) {
        if (!group.fixed || state.value.busy) return;
        const result = await perform(() => api.networkUnfixProxy(group.name), '已恢复自动选择');
        if (result) await loadProxies();
      }

      async function loadConnections() {
        if (!api || loadingConnections.value || !isRunning.value) return;
        loadingConnections.value = true;
        try {
          const result = await api.networkGetConnections();
          connections.value = result && Array.isArray(result.connections) ? result.connections : [];
          connectionError.value = result && result.error ? String(result.error) : '';
        } catch (error) {
          connectionError.value = messageOf(error, '读取活动连接失败');
        } finally {
          loadingConnections.value = false;
        }
      }

      async function closeConnection(item) {
        if (!item || !item.id) return;
        const result = await perform(() => api.networkCloseConnection(item.id), '连接已关闭');
        if (result) await loadConnections();
      }

      async function closeAllConnections() {
        if (!closeAllArmed.value) {
          closeAllArmed.value = true;
          return;
        }
        closeAllArmed.value = false;
        const result = await perform(() => api.networkCloseAllConnections(), '已关闭全部连接');
        if (result) await loadConnections();
      }

      function applyTraffic(value) {
        if (!value || typeof value !== 'object') return;
        if (state.value.status !== 'running') return;
        const current = state.value.traffic;
        const samples = Array.isArray(value.samples) ? value.samples : current.samples;
        state.value = {
          ...state.value,
          traffic: {
            up: Math.max(0, Number(value.up) || 0),
            down: Math.max(0, Number(value.down) || 0),
            upTotal: Math.max(0, Number(value.upTotal) || 0),
            downTotal: Math.max(0, Number(value.downTotal) || 0),
            live: value.live === true,
            samples: Array.isArray(samples) ? samples.slice(-60) : [],
          },
        };
      }

      async function refreshIp() {
        if (!isRunning.value || ipLoading.value) return;
        const epoch = routeEpoch;
        ipLoading.value = true;
        ipInfo.value = null;
        ipError.value = '';
        try {
          const info = await api.networkQueryIp();
          if (epoch === routeEpoch) ipInfo.value = info;
        } catch (error) {
          if (epoch === routeEpoch) ipError.value = messageOf(error, 'IP 查询失败，请重试');
        } finally {
          if (epoch === routeEpoch) ipLoading.value = false;
        }
      }

      async function runNetworkTest() {
        if (testRunning.value) return;
        if (!isRunning.value) {
          actionError.value = '请先启动网络代理，再测试网络延迟与速度';
          return;
        }
        const epoch = routeEpoch;
        testRunning.value = true;
        testResult.value = null;
        void refreshIp();
        try {
          const result = await api.networkRunTest();
          if (result && epoch === routeEpoch) testResult.value = result;
        } catch (error) {
          if (epoch === routeEpoch) actionError.value = messageOf(error);
        } finally {
          if (epoch === routeEpoch) testRunning.value = false;
        }
      }

      function minimize() {
        if (typeof api.networkMinimize === 'function') api.networkMinimize();
      }

      function close() {
        if (typeof api.networkClose === 'function') api.networkClose();
      }

      function refreshTab() {
        if (tab.value === 'proxies' && isRunning.value) loadProxies();
        if (tab.value === 'connections' && isRunning.value) loadConnections();
      }

      watch(tab, (value) => {
        removeArmedId.value = '';
        closeAllArmed.value = false;
        if (value === 'proxies' && isRunning.value) loadProxies();
        if (value === 'connections' && isRunning.value) loadConnections();
      });

      watch(() => state.value.status, (value) => {
        if (value === 'running') refreshTab();
        if (value === 'stopped' || value === 'error') {
          connections.value = [];
          proxyError.value = '';
          connectionError.value = '';
        }
      });

      watch(() => state.value.mixedPort, (value) => {
        portDraft.value = String(value || 7890);
      });

      onMounted(async () => {
        if (!api) {
          loadError.value = '未找到 miMoon 预加载 API';
          return;
        }
        if (api.onNetworkState) {
          unsubscribe = api.onNetworkState((snapshot) => {
            applyState(snapshot);
            if (snapshot && snapshot.lastError && snapshot.lastError !== dismissedLastError.value) {
              actionError.value = '';
            }
          });
        }
        if (api.onNetworkTraffic) unsubscribeTraffic = api.onNetworkTraffic((traffic) => applyTraffic(traffic));
        unsubscribeOverview = api.onNetworkOverview?.((target) => {
          tab.value = target === 'proxies' ? 'proxies' : 'overview';
          document.querySelector('.nw-body')?.scrollTo(0, 0);
        });
        try {
          const current = await api.getNetworkState();
          if (current) applyState(current);
        } catch (error) {
          loadError.value = messageOf(error, '读取网络代理状态失败');
        }
        if (state.value.core.installed && typeof api.networkCheckCoreUpdate === 'function') {
          void silentCheckCoreUpdate();
        }
        pollTimer = window.setInterval(() => {
          if (document.hidden || !isRunning.value) return;
          if (tab.value === 'proxies') loadProxies();
          else if (tab.value === 'connections') loadConnections();
        }, 3000);
      });

      onBeforeUnmount(() => {
        delayTask.value = null;
        routeEpoch += 1;
        if (unsubscribe) unsubscribe();
        unsubscribe = null;
        if (unsubscribeTraffic) unsubscribeTraffic();
        unsubscribeTraffic = null;
        unsubscribeOverview?.();
        clearInterval(pollTimer);
        clearTimeout(toastTimer);
      });

      return {
        state,
        tab,
        tabs,
        modes,
        stacks,
        activeProfile,
        isRunning,
        canStart,
        statusText,
        statusClass,
        heroTitle,
        heroDesc,
        startButtonText,
        commandNote,
        corePercent,
        coreProgressText,
        coreCheckDisabled,
        coreActionDisabled,
        coreUpdateHint,
        systemBadge,
        systemBadgeClass,
        tunBadge,
        tunBadgeClass,
        stackDesc,
        proxySubtitle,
        globalRoute,
        effectiveRoute,
        inactiveParent: (group) => inactiveParents.value.get(group.name),
        connectionSubtitle,
        filteredGroups,
        searchTestNames,
        emptyProxyText,
        errorText,
        lastRefreshView,
        recommendedAirport: RECOMMENDED_AIRPORT,
        recommendedOpening,
        openRecommendedAirport,
        maxProfiles,
        toast,
        addMode,
        form,
        fileLabel,
        fileInput,
        submitting,
        profileBusyId,
        usageLoading,
        reminderSaving,
        queryUsage,
        remainingText,
        expiryText,
        usagePercent,
        removeArmedId,
        portDraft,
        proxyQuery,
        proxySort,
        proxySortOptions: PROXY_SORT_OPTIONS,
        hideUnavailable,
        favoritesOnly,
        favoritePending,
        pickingGroups,
        groups,
        loadingProxies,
        proxyError,
        delayTask,
        delayText,
        delayClass,
        canTest,
        testDelays,
        restoreAutomatic,
        connections,
        loadingConnections,
        connectionError,
        closeAllArmed,
        testRunning,
        testResult,
        testLatencyText,
        testLatencySub,
        testSpeedText,
        testSpeedSub,
        testErrorText,
        testHint,
        trafficBadge,
        trafficBadgeClass,
        trafficChart,
        trafficChartLabel,
        ipInfo,
        ipLocation,
        ipLoading,
        ipError,
        refreshIp,
        dismissError,
        startProxy,
        stopProxy,
        downloadCore,
        checkCoreUpdate,
        upgradeCore,
        toggleSystemProxy,
        toggleTun,
        retryTun,
        setMode,
        setTunStack,
        applyPort,
        activateProfile,
        refreshProfile,
        setProfileAutoUpdate,
        toggleAutoUpdate,
        changeAutoUpdateInterval,
        toggleUsageReminder,
        changeReminderThreshold,
        changeReminderExpireDays,
        autoUpdateOptions,
        autoUpdateIntervalText,
        autoUpdateStatusText,
        autoUpdateSummaryVisible,
        formatNextUpdate,
        rollbackProfile,
        removeProfile,
        pickYamlFile,
        readYamlFile,
        submitProfile,
        loadProxies,
        isFavorite,
        isRecent,
        groupMembers,
        groupMemberCount,
        hasMoreMembers,
        expandGroup,
        toggleFavorite,
        testSearchResults,
        selectFastest,
        chooseProxy,
        loadConnections,
        closeConnection,
        closeAllConnections,
        runNetworkTest,
        minimize,
        close,
        formatBytes,
        formatRate,
        formatTime,
      };
    },
  };

  window.MiNetworkView = NetworkView;
})();
