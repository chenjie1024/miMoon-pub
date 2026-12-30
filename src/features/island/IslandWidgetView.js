// 点击胶囊上的小工具展开简约卡片。
// 实时展示，口粮与牛马卡片可直接微调今日到岗；配置与完整看板在小组件窗口里。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const FALLBACK_SETTINGS = {
    size: 36,
    ballColor: 'white',
    eyeColor: '#1b1b22',
    theme: 'light',
  };

  const IslandWidgetView = {
    components: { WidgetPluginSurface: window.MiWidgetPluginSurface },
    template: `
      <div class="island-widget-stage" :class="placement">
        <div
          :key="widget && widget.id"
          class="island-widget-card" :data-material="settings.islandMaterial"
          :class="widget ? 'type-' + widget.type : ''"
          :style="cardStyle"
        >
          <header class="iw-head">
            <span class="iw-icon">
              <img
                v-if="widget && widget.plugin && widget.plugin.iconUrl"
                class="iw-plugin-icon"
                :src="widget.plugin.iconUrl"
                alt=""
              />
              <span v-else v-html="widgetIcon"></span>
            </span>
            <div class="iw-heading">
              <b :title="subtitle">{{ title }}</b>
              <span v-if="widget && widget.plugin">{{ subtitle }}</span>
              <span v-else-if="salary" class="iw-status" :class="salary.status">{{ salaryStatus }}</span>
              <span v-else-if="countdown" class="iw-status" :class="countdown.status">{{ countdownStatus }}</span>
              <span v-else-if="widget && widget.type === 'focus'" class="iw-status">第 {{ focusSessions + 1 }} 轮</span>
              <span v-else-if="widget && widget.type === 'network-proxy'" class="iw-status">{{ networkSummary.running ? networkSummary.modeText + '模式' : networkSummary.statusText }}</span>
            </div>
            <button
              type="button"
              v-if="salary"
              class="iw-visibility"
              :title="settings.islandHideSalary ? '显示金额' : '隐藏金额'"
              :aria-label="settings.islandHideSalary ? '显示金额' : '隐藏金额'"
              @click="toggleSalaryVisibility"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <path d="M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12Z" />
                <circle cx="12" cy="12" r="3" />
                <path v-if="settings.islandHideSalary" d="M3 3L21 21" stroke-width="2.5" />
              </svg>
            </button>
            <button
              type="button"
              class="iw-close"
              title="关闭"
              aria-label="关闭小组件简略窗口"
              @click="close"
            >×</button>
          </header>

          <template v-if="widget && widget.plugin">
            <div class="iw-plugin-body">
              <widget-plugin-surface
                :widget="widget"
                :plugin="widget.plugin"
                surface="compact"
                :theme="resolvedTheme"
              ></widget-plugin-surface>
            </div>
          </template>

          <template v-else-if="widget && widget.type === 'quick-apps'">
            <div class="iw-quick-body">
              <nav v-if="quickFolders.length" class="iw-quick-rail" aria-label="快捷应用一级目录"
                @wheel="scrollQuickFolders">
                <button
                  v-for="folder in quickFolders"
                  :key="folder.id"
                  :title="folder.name + ' · ' + folder.apps.length + ' 个应用'"
                  :aria-pressed="quickActive && folder.id === quickActive.id"
                  type="button"
                  class="iw-quick-folder"
                  :class="{ active: quickActive && folder.id === quickActive.id }"
                  @mouseenter="hoverQuickFolder(folder)"
                  @focus="hoverQuickFolder(folder)"
                  @click="hoverQuickFolder(folder)"
                >
                  {{ folder.name }}
                </button>
              </nav>
              <div v-else class="iw-empty">
                <span class="iw-empty-icon" v-html="widgetIcon"></span>
                <b>还没有应用目录</b>
                <p>在小工具看板中编辑快捷应用，添加常用应用。</p>
              </div>

              <section v-if="quickActive" :key="quickActive.id" class="iw-quick-flyout">
                <div v-if="quickActive.apps.length" class="iw-quick-apps">
                  <button
                    v-for="app in quickActive.apps"
                    :key="app.id"
                    type="button"
                    class="iw-quick-app"
                    :title="quickAppTitle(app)"
                    @click.stop="openQuickApp(app)"
                  >
                    <span class="iw-quick-app-icon" :style="quickAppStyle(app)">
                      <img v-if="app.icon" :src="app.icon" alt="" draggable="false" />
                      <i v-else>{{ quickAppInitial(quickAppTitle(app)) }}</i>
                    </span>
                    <span>{{ quickAppTitle(app) }}</span>
                  </button>
                </div>
                <p v-else class="iw-quick-empty">这个目录还没有应用</p>
              </section>
            </div>
          </template>

          <template v-else-if="widget && widget.type === 'salary-timer' && salary">
            <section class="iw-hero">
              <div class="iw-amount" :title="money(salary.todayEarned)"><i>¥</i>{{ money(salary.todayEarned) }}</div>
              <p class="iw-hint" :title="salaryHint">{{ salary.startText }} 到岗 · {{ salary.endText }} 下班</p>
            </section>

            <section class="iw-progress">
              <div class="iw-progress-head">
                <span>今日进度</span>
                <b>{{ salaryPercent }}%</b>
              </div>
              <div class="iw-track"><i :style="{ width: salaryPercent + '%' }"></i></div>
              <div class="iw-progress-foot">
                <span class="iw-progress-start">
                  <span class="iw-clock-start-text">{{ salary.startText }}</span>
                  <button
                    v-if="clockFlexEnabled"
                    type="button"
                    class="iw-clock-adjust"
                    title="微调今日到岗时间（同步到牛马倒计时）"
                    @click="openClockAdjust"
                  >微调</button>
                </span>
                <span>{{ salaryFoot }}</span>
                <span>{{ salary.endText }}</span>
              </div>
            </section>

            <section v-if="clockAdjust.open" class="iw-clock-edit" aria-label="微调今日到岗">
              <div class="iw-clock-edit-row">
                <span class="iw-clock-edit-label">到岗</span>
                <input
                  ref="clockInput"
                  v-model="clockAdjust.time"
                  class="iw-clock-input"
                  type="time"
                  step="60"
                  :disabled="clockAdjust.saving"
                  aria-label="今日到岗时间"
                  @keydown.enter.prevent="saveClockAdjust"
                  @keydown.esc.stop.prevent="closeClockAdjust"
                />
                <button
                  type="button"
                  class="iw-clock-btn primary"
                  :disabled="clockAdjust.saving"
                  @click="saveClockAdjust"
                >{{ clockAdjust.saving ? '保存中…' : '保存' }}</button>
                <button
                  type="button"
                  class="iw-clock-btn"
                  :disabled="clockAdjust.saving"
                  @click="closeClockAdjust"
                >取消</button>
              </div>
              <p class="iw-clock-tip" :class="{ 'is-error': clockAdjust.error }">{{ clockAdjust.error || clockTip }}</p>
            </section>
            <section v-else class="iw-stats">
              <div><em>时薪</em><b :title="hourly">¥{{ hourly }}</b></div>
              <div><em>本月累计</em><b :title="monthEarned">¥{{ monthEarned }}</b></div>
              <div><em>工作日</em><b>{{ salary.workdays }} 天</b></div>
            </section>
          </template>

          <template v-else-if="widget && widget.type === 'overtime-countdown' && countdown">
            <section class="iw-hero">
              <div class="iw-countdown">{{ countdown.remainingText }}</div>
              <p class="iw-hint" :title="countdownHint">{{ countdown.startText }} 到岗 · {{ countdown.endText }} 下班</p>
            </section>

            <section class="iw-progress">
              <div class="iw-progress-head">
                <span>今日进度</span>
                <b>{{ countdownPercent }}%</b>
              </div>
              <div class="iw-track"><i :style="{ width: countdownPercent + '%' }"></i></div>
              <div class="iw-progress-foot">
                <span class="iw-progress-start">
                  <span class="iw-clock-start-text">{{ countdown.startText }}</span>
                  <button
                    v-if="clockFlexEnabled"
                    type="button"
                    class="iw-clock-adjust"
                    title="微调今日到岗时间（同步到口粮计时器）"
                    @click="openClockAdjust"
                  >微调</button>
                </span>
                <span>{{ countdown.config.careText }}</span>
                <span>{{ countdown.endText }}</span>
              </div>
            </section>

            <section v-if="clockAdjust.open" class="iw-clock-edit" aria-label="微调今日到岗">
              <div class="iw-clock-edit-row">
                <span class="iw-clock-edit-label">到岗</span>
                <input
                  ref="clockInput"
                  v-model="clockAdjust.time"
                  class="iw-clock-input"
                  type="time"
                  step="60"
                  :disabled="clockAdjust.saving"
                  aria-label="今日到岗时间"
                  @keydown.enter.prevent="saveClockAdjust"
                  @keydown.esc.stop.prevent="closeClockAdjust"
                />
                <button
                  type="button"
                  class="iw-clock-btn primary"
                  :disabled="clockAdjust.saving"
                  @click="saveClockAdjust"
                >{{ clockAdjust.saving ? '保存中…' : '保存' }}</button>
                <button
                  type="button"
                  class="iw-clock-btn"
                  :disabled="clockAdjust.saving"
                  @click="closeClockAdjust"
                >取消</button>
              </div>
              <p class="iw-clock-tip" :class="{ 'is-error': clockAdjust.error }">{{ clockAdjust.error || clockTip }}</p>
            </section>
            <section v-else class="iw-stats">
              <div><em>已工作</em><b>{{ duration(countdown.workedSeconds) }}</b></div>
              <div><em>弹性到岗</em><b>{{ countdown.config.flexMinutes || 0 }} 分钟</b></div>
              <div><em>自动上岛</em><b>{{ autoIslandText }}</b></div>
            </section>
          </template>

          <template v-else-if="widget && widget.type === 'focus'">
            <section class="iw-hero">
              <div class="iw-countdown">{{ focusActive ? focus.remainingText : focusMinutes + ':00' }}</div>
              <p class="iw-hint">{{ focusHint }}</p>
            </section>

            <section class="iw-progress">
              <div class="iw-track"><i :style="{ width: focusPercent + '%' }"></i></div>
              <div class="iw-progress-foot">
                <span>本轮 {{ focusMinutes }} 分钟</span>
                <span>今日已专注 {{ focusTodayText }}</span>
              </div>
            </section>

            <div class="iw-focus-actions">
              <button
                v-if="!focusActive"
                type="button"
                class="iw-action primary"
                @click="startFocus"
              >开始专注</button>
              <template v-else>
                <button type="button" class="iw-action primary" :class="{ pause: focusStatus === 'running' }" @click="toggleFocusPause">
                  {{ focusStatus === 'running' ? '暂停' : '继续' }}
                </button>
                <button type="button" class="iw-action ghost" @click="stopFocus">结束</button>
              </template>
            </div>
          </template>

          <template v-else-if="widget && widget.type === 'network-proxy'">
            <section class="iw-network" :class="{ 'is-offline': !networkSummary.running }">
              <div class="iw-network-head">
                <div>
                  <span>{{ networkSummary.running ? '当前节点' : '代理状态' }}</span>
                  <b :title="networkSummary.running ? (networkSummary.node || '全局代理') : networkSummary.statusText">{{ networkSummary.running ? (networkSummary.node || '全局代理') : networkSummary.statusText }}</b>
                </div>
                <span v-if="networkSummary.running" class="iw-network-delay">{{ networkSummary.delayText }}</span>
              </div>
              <div class="iw-network-ip">
                <span>出口 IP</span>
                <template v-if="networkSummary.running">
                  <template v-if="ipInfo">
                    <img v-if="ipInfo.countryCode" width="16" height="11" alt="" :src="'vendor/country-flags.svg#' + ipInfo.countryCode" />
                    <b :title="ipInfo.isp || ipInfo.ip">{{ ipInfo.ip }}</b>
                    <em v-if="ipInfo.country || ipInfo.countryCode">{{ ipInfo.country || ipInfo.countryCode }}</em>
                  </template>
                  <template v-else>
                    <b :title="ipError || '正在查询出口 IP'">{{ ipLoading ? '查询中…' : '暂不可用' }}</b>
                    <button
                      v-if="!ipLoading"
                      type="button"
                      class="iw-network-ip-retry"
                      :title="ipError || '重新查询出口 IP'"
                      @click="refreshExitIp"
                    >重试</button>
                  </template>
                </template>
                <b v-else class="iw-network-ip-muted">未连接</b>
              </div>
              <div class="iw-network-trend">
                <div class="iw-network-chart-head">
                  <span>实时流量趋势</span>
                  <span class="iw-network-rates"><i>↓ {{ networkSummary.downText }}</i><i>↑ {{ networkSummary.upText }}</i></span>
                </div>
                <svg
                  v-if="networkChart && networkChart.hasData"
                  class="iw-network-chart"
                  viewBox="0 0 170 44"
                  preserveAspectRatio="none"
                  role="img"
                  :aria-label="networkChartLabel"
                >
                  <defs>
                    <linearGradient id="iw-network-down-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stop-color="#16a57f" stop-opacity=".28" />
                      <stop offset="1" stop-color="#16a57f" stop-opacity="0" />
                    </linearGradient>
                    <linearGradient id="iw-network-up-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stop-color="#4c8ee8" stop-opacity=".2" />
                      <stop offset="1" stop-color="#4c8ee8" stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path class="iw-network-grid" d="M2 4H168 M2 23H168 M2 42H168" />
                  <polygon :points="networkChart.downArea" fill="url(#iw-network-down-fill)" />
                  <polygon :points="networkChart.upArea" fill="url(#iw-network-up-fill)" />
                  <polyline class="iw-network-line down" :points="networkChart.downLine" vector-effect="non-scaling-stroke" />
                  <polyline class="iw-network-line up" :points="networkChart.upLine" vector-effect="non-scaling-stroke" />
                </svg>
                <div v-else class="iw-network-chart-wait">{{ networkSummary.running ? '正在采集流量…' : '启动代理后显示实时趋势' }}</div>
              </div>
              <div class="iw-network-options" role="group" aria-label="网络代理快捷开关">
                <button
                  type="button"
                  class="iw-network-option"
                  :class="{ 'is-on': networkSystemProxyOn }"
                  :aria-pressed="networkSystemProxyOn ? 'true' : 'false'"
                  :aria-busy="networkOptionBusy === 'systemProxy' ? 'true' : 'false'"
                  :disabled="networkOptionDisabled"
                  :title="networkSystemProxyTitle"
                  @click="toggleSystemProxy"
                ><i aria-hidden="true"></i><span>系统代理</span></button>
                <button
                  type="button"
                  class="iw-network-option"
                  :class="{ 'is-on': networkTunOn, 'is-pending': networkTunPending }"
                  :aria-pressed="networkTunOn ? 'true' : 'false'"
                  :aria-busy="networkOptionBusy === 'tun' ? 'true' : 'false'"
                  :disabled="networkOptionDisabled"
                  :title="networkTunTitle"
                  @click="toggleTun"
                ><i aria-hidden="true"></i><span>{{ networkTunText }}</span></button>
              </div>
              <div class="iw-network-foot">
                <span :class="{ 'is-error': networkError }" :title="networkError || networkMetaText">{{ networkError || networkMetaText }}</span>
                <button
                  type="button"
                  class="iw-network-toggle"
                  :disabled="networkToggleDisabled"
                  :aria-busy="networkBusy ? 'true' : 'false'"
                  :title="networkError || (networkSummary.running ? '关闭网络代理' : '开启网络代理')"
                  @click="toggleNetworkProxy"
                >{{ networkToggleText }}</button>
              </div>
            </section>
          </template>

          <template v-else-if="widget && widget.type === 'system-monitor'">
            <section class="iw-system" :class="['level-' + primaryMetric.level, { 'is-network': networkPrimary }]">
              <div v-if="networkPrimary" class="iw-net-hero">
                <div><span>↑ 上传</span><b>{{ networkSpeed.up }}</b></div>
                <div><span>↓ 下载</span><b>{{ networkSpeed.down }}</b></div>
              </div>
              <div v-else class="iw-system-summary">
                <div class="iw-dial">
                  <svg viewBox="0 0 92 92" aria-hidden="true">
                    <line v-for="n in 24" :key="n" x1="46" x2="46" y1="3" :y2="n % 2 ? 12 : 8"
                      :transform="'rotate(' + (n - 1) * 15 + ' 46 46)'"
                      :class="{ lit: n <= primaryMetric.ticks }" />
                  </svg>
                  <b>{{ primaryMetric.text }}</b>
                  <span>{{ primaryMetric.label }}</span>
                </div>
                <div class="iw-system-chart">
                  <div class="iw-chart-head">
                    <b>占用趋势</b>
                    <span>{{ primaryMetric.detail }}</span>
                  </div>
                  <svg v-if="systemTrend" viewBox="0 0 170 52" role="img" :aria-label="primaryMetric.label + '近期占用趋势'">
                    <defs>
                      <linearGradient id="iw-trend-fill" x1="0" y1="0" x2="0" y2="1">
                        <stop stop-color="currentColor" stop-opacity=".28" />
                        <stop offset="1" stop-color="currentColor" stop-opacity="0" />
                      </linearGradient>
                    </defs>
                    <path d="M3 5H165 M3 26H165 M3 47H165" stroke="currentColor" stroke-opacity=".24" stroke-dasharray="2 4" />
                    <polygon :points="'3,52 ' + systemTrend.points + ' 165,52'" fill="url(#iw-trend-fill)" />
                    <polyline :points="systemTrend.points" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
                    <circle cx="165" :cy="systemTrend.lastY" r="5" fill="currentColor" opacity=".2" />
                    <circle cx="165" :cy="systemTrend.lastY" r="2.8" fill="currentColor" />
                  </svg>
                  <span v-else class="iw-system-wait">{{ primaryMetric.percent == null ? '暂无采样数据' : '等待下一次采样' }}</span>
                </div>
              </div>
              <div v-for="metric in secondaryMetrics" :key="metric.id" class="iw-system-item" :class="metric.id">
                <span>{{ metric.label }}</span><b>{{ metric.text }}</b>
                <div class="iw-track"><i :style="{ width: (metric.percent ?? 0) + '%' }"></i></div>
              </div>
            </section>
            <div class="iw-system-foot">
              <span>已开机 {{ systemUptimeText }}</span>
              <span v-if="networkPrimary">每 5 秒刷新</span>
              <span v-else>↑ {{ networkSpeed.up }}　↓ {{ networkSpeed.down }}</span>
            </div>
          </template>

          <div v-else class="iw-empty">
            <span class="iw-empty-icon" v-html="widgetIcon"></span>
            <p>{{ widget ? '这个小组件暂时没有简略视图' : '还没有上岛小工具' }}</p>
          </div>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const settings = reactive({ ...FALLBACK_SETTINGS });
      const widget = ref(null);
      const focus = ref(null);
      const samples = ref([]);
      const system = computed(() => samples.value.at(-1));
      const network = ref(null);
      const ipInfo = ref(null);
      const ipLoading = ref(false);
      const ipError = ref('');
      const networkBusy = ref(false);
      const networkOptionBusy = ref('');
      const networkError = ref('');
      const placement = ref('below');
      const themeRevision = ref(0);
      const now = ref(new Date());
      let clockTimer = 0;
      let unwatchSystem = null;
      let ipEpoch = 0;

      function applyTheme() {
        window.MiTheme.apply(settings.theme);
      }

      function tick() {
        now.value = new Date();
        clockTimer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 20);
      }

      const palette = computed(() => {
        if (window.MiBallColors) {
          return window.MiBallColors.get(settings.ballColor, window.MiTheme.resolve(settings.theme), settings.ballMaterial);
        }
        return {
          top: '#ffffff',
          mid: '#efedf8',
          bottom: '#cfc9e4',
          rim: 'rgba(255,255,255,.65)',
          ring: 'rgba(255,255,255,.22)',
          base: '#efedf8',
        };
      });

      const ink = computed(() => {
        const foreground = settings.eyeColor || '#1b1b22';
        if (!window.MiColor) return foreground;
        return window.MiColor.ensureContrast(foreground, palette.value.base, 4.5);
      });

      const cardStyle = computed(() => ({
        '--iw-top': palette.value.top,
        '--iw-mid': palette.value.mid,
        '--iw-bottom': palette.value.bottom,
        '--iw-rim': palette.value.rim,
        '--iw-ring': palette.value.ring,
        '--iw-ink': ink.value,
      }));

      const widgetType = computed(() => (widget.value ? widget.value.type : ''));
      const networkSummary = computed(() =>
        window.MiNetworkGlance
          ? window.MiNetworkGlance.summarize(network.value)
          : {
              available: false,
              running: false,
              statusText: '未连接',
              modeText: '规则',
              node: '',
              delayText: '--',
              downText: '--',
              upText: '--',
              systemProxy: false,
              tun: false,
              routeVersion: 0,
              samples: [],
            }
      );
      const networkChart = computed(() => {
        if (!window.MiNetworkGlance || typeof window.MiNetworkGlance.buildTrafficChart !== 'function') return null;
        return window.MiNetworkGlance.buildTrafficChart(networkSummary.value.samples || [], {
          width: 170,
          height: 44,
          top: 4,
          bottom: 42,
        });
      });
      const networkChartLabel = computed(() => {
        if (!networkChart.value || !networkChart.value.hasData) return '实时流量趋势暂无数据';
        return `最近 ${networkChart.value.count} 个采样点：下载 ${networkSummary.value.downText}，上传 ${networkSummary.value.upText}`;
      });
      const networkToggleText = computed(() => {
        if (networkBusy.value) return networkSummary.value.running ? '关闭中…' : '启动中…';
        if (networkSummary.value.status === 'starting') return '启动中…';
        if (networkSummary.value.status === 'stopping') return '停止中…';
        return networkSummary.value.running ? '关闭代理' : '开启代理';
      });
      const networkToggleDisabled = computed(
        () =>
          networkBusy.value ||
          networkSummary.value.status === 'starting' ||
          networkSummary.value.status === 'stopping'
      );
      const networkOptionBusyState = computed(() => networkOptionBusy.value !== '');
      const networkSystemProxyOn = computed(() => networkSummary.value.systemProxy === true);
      const networkTunOn = computed(
        () => networkSummary.value.tunEnabled === true || networkSummary.value.tun === true
      );
      const networkTunPending = computed(() => networkSummary.value.tunPending === true);
      const networkTunText = computed(() => (networkTunPending.value ? 'TUN 待授权' : 'TUN 模式'));
      const networkOptionDisabled = computed(
        () =>
          networkBusy.value ||
          networkOptionBusyState.value ||
          !networkSummary.value.running ||
          networkSummary.value.status === 'starting' ||
          networkSummary.value.status === 'stopping'
      );
      const networkSystemProxyTitle = computed(() => {
        if (!networkSummary.value.running) return '先开启代理，再设置系统代理';
        return networkSystemProxyOn.value ? '关闭系统代理' : '开启系统代理';
      });
      const networkTunTitle = computed(() => {
        if (!networkSummary.value.running) return '先开启代理，再启用 TUN 模式';
        if (networkTunPending.value) return '等待管理员授权，点击重试';
        return networkTunOn.value ? '关闭 TUN 模式' : '开启 TUN 模式';
      });
      const networkMetaText = computed(() => {
        const summary = networkSummary.value;
        return [summary.modeText + '模式', summary.systemProxy ? '系统代理' : '', summary.tun ? 'TUN' : '']
          .filter(Boolean)
          .join(' · ');
      });

      // 悬停、聚焦或点击顶部目录，切换下方的应用网格。
      const quickFolders = computed(() => {
        if (!widget.value || widgetType.value !== 'quick-apps' || !window.MiQuickApps) return [];
        return window.MiQuickApps.sanitizeConfig(widget.value.config).folders;
      });
      const quickActiveId = ref('');
      const quickActive = computed(
        () => quickFolders.value.find((folder) => folder.id === quickActiveId.value) || null
      );

      function scrollQuickFolders(event) {
        if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY;
      }

      function hoverQuickFolder(folder) {
        quickActiveId.value = folder.id;
      }

      function syncQuickActive() {
        if (widgetType.value !== 'quick-apps' || !quickFolders.value.length) {
          quickActiveId.value = '';
          return;
        }
        if (!quickFolders.value.some((folder) => folder.id === quickActiveId.value)) {
          quickActiveId.value = quickFolders.value[0].id;
        }
      }

      function quickAppTitle(app) {
        return window.MiQuickApps ? window.MiQuickApps.appLabel(app) : (app && app.name) || '应用';
      }

      function quickAppInitial(name) {
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackText(name)
          : String(name || '?').trim().slice(0, 1);
      }

      function quickAppStyle(app) {
        if (app && app.background) return { background: app.background, color: '#fff' };
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackStyle(quickAppTitle(app), app && app.path)
          : {};
      }

      async function openQuickApp(app) {
        if (!widget.value || !app) return;
        const result = await api.openQuickApp(widget.value.id, app.id);
        if (result && result.ok === false) {
          // 简略窗口没有 toast 容器，失败时保持安静。
        }
      }
      const salary = computed(() => {
        if (widgetType.value !== 'salary-timer' || !widget.value || !window.MiSalaryTimer) {
          return null;
        }
        return window.MiSalaryTimer.computeMetrics(
          widget.value.config,
          now.value,
          widget.value.flexClockAt
        );
      });
      const countdown = computed(() => {
        if (
          widgetType.value !== 'overtime-countdown' ||
          !widget.value ||
          !window.MiOvertimeCountdown
        ) {
          return null;
        }
        return window.MiOvertimeCountdown.countdownMetrics(
          widget.value.config,
          now.value,
          widget.value.flexClockAt
        );
      });

      // 今日到岗微调：口粮 / 牛马卡片共用同一个行内编辑区，只改今天的弹性记录。
      const clockAdjust = reactive({
        open: false,
        widgetId: '',
        time: '',
        saving: false,
        error: '',
      });
      const clockInput = ref(null);
      const clockMetrics = computed(() =>
        widgetType.value === 'salary-timer'
          ? salary.value
          : widgetType.value === 'overtime-countdown'
            ? countdown.value
            : null
      );
      const clockFlexEnabled = computed(() => {
        const metrics = clockMetrics.value;
        if (!metrics || !metrics.flex || !metrics.flex.enabled) return false;
        // 口粮计时器今天休息时主进程不会写入到岗记录，直接不显示入口。
        if (widgetType.value === 'salary-timer' && metrics.status === 'rest') return false;
        return true;
      });
      const clockTip = computed(() => {
        const metrics = clockMetrics.value;
        if (!metrics || !metrics.flex || !metrics.flex.enabled) return '';
        return `弹性窗口 ${metrics.flex.start}–${metrics.flex.end} · 仅今天生效`;
      });

      function resetClockAdjust() {
        clockAdjust.open = false;
        clockAdjust.widgetId = '';
        clockAdjust.time = '';
        clockAdjust.saving = false;
        clockAdjust.error = '';
      }

      function openClockAdjust() {
        if (!clockFlexEnabled.value || !widget.value) return;
        clockAdjust.open = true;
        clockAdjust.widgetId = widget.value.id;
        clockAdjust.time = (clockMetrics.value && clockMetrics.value.startText) || '';
        clockAdjust.saving = false;
        clockAdjust.error = '';
        nextTick(() => {
          if (clockInput.value && typeof clockInput.value.focus === 'function') {
            clockInput.value.focus();
          }
        });
      }

      function closeClockAdjust() {
        if (clockAdjust.saving) return;
        resetClockAdjust();
      }

      function clockErrorText(error) {
        if (error === 'at') return '到岗时间不合法';
        if (error === 'day') return '只能微调今天的到岗时间';
        if (error === 'flex') return '未开启弹性到岗或今天休息';
        return '保存失败，请稍后重试';
      }

      // 保存今日到岗：与看板共用 IPC，主进程写完后会广播新的 flexClockAt 刷新卡片。
      async function saveClockAdjust() {
        if (!clockAdjust.open || clockAdjust.saving) return;
        const match = /^(\d{1,2}):(\d{2})$/.exec(String(clockAdjust.time || '').trim());
        if (!match) {
          clockAdjust.error = '请选择到岗时间';
          return;
        }
        const hours = Number(match[1]);
        const minutes = Number(match[2]);
        if (hours > 23 || minutes > 59) {
          clockAdjust.error = '到岗时间不合法';
          return;
        }
        const date = new Date(now.value);
        const at = new Date(
          date.getFullYear(),
          date.getMonth(),
          date.getDate(),
          hours,
          minutes,
          0,
          0
        ).getTime();
        clockAdjust.saving = true;
        clockAdjust.error = '';
        try {
          const result = await api.setWorkClock({ at });
          if (!result || result.ok === false) {
            clockAdjust.error = clockErrorText(result && result.error);
            return;
          }
          resetClockAdjust();
        } catch (error) {
          console.error('save work clock failed', error);
          clockAdjust.error = '保存失败，请稍后重试';
        } finally {
          clockAdjust.saving = false;
        }
      }

      const resolvedTheme = computed(() => {
        themeRevision.value;
        if (!window.MiTheme) return 'light';
        return window.MiTheme.resolve(settings.theme);
      });

      const title = computed(() => {
        if (widget.value && widget.value.plugin) {
          return widget.value.plugin.name || widget.value.name || '小组件';
        }
        if (widgetType.value === 'salary-timer') return '今日已赚口粮';
        if (widgetType.value === 'overtime-countdown') return '距离下班';
        if (widgetType.value === 'focus') return focusStatusLabel.value;
        if (widgetType.value === 'system-monitor') return '系统监控';
        if (widgetType.value === 'network-proxy') return '网络代理';
        if (widgetType.value === 'quick-apps') return '快捷应用';
        return '小组件';
      });
      const subtitle = computed(() => {
        if (widget.value && widget.value.plugin) {
          return `v${widget.value.plugin.version} · 本地插件 · ${widget.value.plugin.description || ''}`
            .trim()
            .slice(0, 80);
        }
        if (widgetType.value === 'salary-timer' && salary.value) {
          const labels = (window.MiSalaryTimer && window.MiSalaryTimer.REST_MODE_LABELS) || {};
          const rest = labels[salary.value.config.restMode] || '';
          const flex = Number(salary.value.config.flexMinutes) || 0;
          const flexText = flex > 0 ? ` · 弹性 ${flex} 分钟` : '';
          return `${salary.value.startText} – ${salary.value.endText}${rest ? ' · ' + rest : ''}${flexText}`;
        }
        if (widgetType.value === 'overtime-countdown' && countdown.value) {
          const lead = Number(countdown.value.config.islandLeadMinutes) || 0;
          const flex = Number(countdown.value.config.flexMinutes) || 0;
          const flexText = flex > 0 ? ` · 弹性 ${flex} 分钟` : '';
          return `${countdown.value.startText} – ${countdown.value.endText} · ${
            lead > 0 ? `下班前 ${lead} 分钟上岛` : '未开启自动上岛'
          }${flexText}`;
        }
        if (widgetType.value === 'focus' && widget.value) {
          const auto = widget.value.config && widget.value.config.autoIsland !== false;
          return `每轮 ${focusMinutes.value} 分钟 · ${auto ? '开始时自动上岛' : '手动上岛'}`;
        }
        if (widgetType.value === 'system-monitor') {
          return '本机实时采样 · 每 5 秒刷新';
        }
        if (widgetType.value === 'network-proxy') {
          return '当前节点、延迟与代理网速';
        }
        if (widgetType.value === 'quick-apps') {
          return `${quickFolders.value.length} 个目录 · 悬停展开应用`;
        }
        return '';
      });
      const widgetIcon = computed(() => {
        const icons = window.HeroIcons || {};
        if (widget.value && widget.value.plugin) return icons.square2Stack || '';
        if (widgetType.value === 'salary-timer') return icons.badgeDollarSign || '';
        if (widgetType.value === 'overtime-countdown') return icons.clock || '';
        if (widgetType.value === 'focus') return icons.clock || '';
        if (widgetType.value === 'system-monitor') return icons.chartBar || '';
        if (widgetType.value === 'network-proxy') return icons.globe || '';
        if (widgetType.value === 'quick-apps') return icons.square2Stack || '';
        return icons.square2Stack || '';
      });

      function money(value, digits = 2) {
        if (settings.islandHideSalary) return '••••';
        const number = Number(value);
        return (Number.isFinite(number) ? number : 0).toFixed(digits);
      }

      function duration(seconds) {
        return window.MiSalaryTimer
          ? window.MiSalaryTimer.formatDuration(seconds)
          : Math.max(0, Math.floor(Number(seconds) || 0)) + ' 秒';
      }

      const salaryStatus = computed(() => {
        if (!salary.value) return '';
        if (salary.value.status === 'working') return '搬砖中';
        if (salary.value.status === 'after') return '今日收工';
        if (salary.value.status === 'before') return '还没开工';
        return salary.value.todayOff ? '今天休息' : salary.value.isWeekendRest ? '周末休息' : '休息日';
      });
      const salaryHint = computed(() => {
        if (!salary.value) return '';
        const metrics = salary.value;
        const flex = metrics.flex;
        const shifted = Boolean(flex && flex.enabled && flex.shiftedMinutes > 0);
        if (metrics.status === 'working') {
          if (shifted) {
            const capText = flex.capped
              ? `已过弹性窗口，按 ${metrics.startText} 起算，${metrics.endText} 下班`
              : `今天 ${metrics.startText} 到岗，${metrics.endText} 下班`;
            return `${capText}，距离下班还有 ${duration(metrics.remainingSeconds)}。`;
          }
          return `距离下班还有 ${duration(metrics.remainingSeconds)}，慢慢赚。`;
        }
        if (metrics.status === 'after') {
          if (shifted) {
            const capText = flex.capped
              ? `已过弹性窗口，按 ${metrics.startText} 起算`
              : `今天 ${metrics.startText} 上班`;
            return `${capText}、${metrics.endText} 下班，口粮已全部到账。`;
          }
          return `今天的口粮已全部到账，共 ¥${money(metrics.todayEarned, 2)}。`;
        }
        if (metrics.status === 'before') {
          if (flex && flex.enabled) {
            return `${metrics.config.workStart} – ${flex.windowEnd} 弹性到岗，今天满勤 ¥${money(metrics.perDay, 2)}。`;
          }
          return `${metrics.config.workStart} 开工，今天满勤 ¥${money(metrics.perDay, 2)}。`;
        }
        if (metrics.todayOff) return '今天已标记休息，口粮暂停累计，安心休息。';
        return metrics.isWeekendRest ? '今天是周末，不累计口粮，好好休息。' : '今天安排了休息，不累计口粮，好好休息。';
      });
      const salaryPercent = computed(() =>
        salary.value ? Math.round(salary.value.dayProgress * 100) : 0
      );
      const salaryFoot = computed(() => {
        if (!salary.value) return '';
        const metrics = salary.value;
        if (metrics.todayOff) return '今天休息，不累计';
        if (metrics.status === 'rest') {
          return metrics.isWeekendRest ? '周末休息，不累计' : '安排休息，不累计';
        }
        if (metrics.status === 'before') return '还没到上班时间';
        if (metrics.status === 'after') return '今日已下班';
        return `${duration(metrics.remainingSeconds)} 后下班`;
      });
      const hourly = computed(() =>
        salary.value ? money(salary.value.perSecond * 3600, 2) : '0.00'
      );
      const monthEarned = computed(() =>
        salary.value ? money(salary.value.monthEarned, 2) : '0.00'
      );

      const countdownStatus = computed(() => {
        if (!countdown.value) return '';
        if (countdown.value.status === 'before') return '还没上班';
        if (countdown.value.status === 'after') return '已下班';
        return '搬砖中';
      });
      const countdownHint = computed(() => {
        if (!countdown.value) return '';
        if (countdown.value.status === 'before') {
          return `${countdown.value.startText} 上班，距离下班还有 ${countdown.value.remainingText}。`;
        }
        if (countdown.value.status === 'after') return '今天已经下班，倒计时归零。';
        const flex = countdown.value.flex;
        if (flex && flex.enabled && flex.shiftedMinutes > 0) {
          return flex.capped
            ? `已过弹性窗口，按 ${countdown.value.startText} 起算，${countdown.value.endText} 下班。`
            : `今天 ${countdown.value.startText} 到岗，${countdown.value.endText} 下班。`;
        }
        return '距离下班还早，先摸一会儿鱼。';
      });
      const countdownPercent = computed(() =>
        countdown.value ? Math.round(countdown.value.progress * 100) : 0
      );
      const autoIslandText = computed(() => {
        if (!countdown.value) return '';
        const lead = Number(countdown.value.config.islandLeadMinutes) || 0;
        return lead > 0 ? `下班前 ${lead} 分钟` : '未开启';
      });

      // 专注钟：状态来自主进程，卡片里可以直接开始 / 暂停 / 结束。
      const focusMinutes = computed(() => {
        const config = widget.value && widget.value.config;
        const raw = Math.round(Number(config && config.minutes));
        return Number.isFinite(raw) ? Math.max(5, Math.min(120, raw)) : 25;
      });
      const focusActive = computed(() => Boolean(focus.value && focus.value.status !== 'idle'));
      const focusStatus = computed(() => (focus.value ? focus.value.status : 'idle'));
      const focusStatusLabel = computed(() => {
        if (focusStatus.value === 'running') return '专注中';
        if (focusStatus.value === 'paused') return '已暂停';
        return '专注钟';
      });
      const focusHint = computed(() => {
        if (focusStatus.value === 'paused') return '已暂停，随时可以继续';
        if (!focusActive.value) return '专注时暂时静音关心提醒';
        const end = new Date(focus.value.endsAt);
        return '预计 ' + end.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + ' 结束';
      });
      const focusPercent = computed(() => {
        const value = focus.value ? Number(focus.value.progress) || 0 : 0;
        return Math.round(Math.max(0, Math.min(1, value)) * 100);
      });
      const focusTodayText = computed(() => {
        const timer = window.MiFocusTimer;
        const ms = focus.value ? Number(focus.value.todayMs) || 0 : 0;
        if (timer) return timer.formatMinutes(ms);
        return Math.round(ms / 60000) + ' 分钟';
      });
      const focusSessions = computed(() =>
        focus.value ? Number(focus.value.todaySessions) || 0 : 0
      );

      // 磁盘不可读时会收到 null，不能把它绘制成 0%。
      function usageOf(entry, id) {
        return entry?.[id] ? window.MiSystemMonitor.metricPercent(entry, id) : null;
      }

      const networkPrimary = computed(() => widget.value?.config?.primary === 'network');
      const networkSpeed = computed(() => window.MiSystemMonitor.formatNetwork(system.value?.network));
      const systemMetrics = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared.PRIMARY_METRICS.filter((metric) => metric.id !== 'network').map((metric) => {
          const percent = usageOf(system.value, metric.id);
          return { ...metric, text: shared.formatPercent(percent), percent };
        });
      });
      const primaryMetric = computed(() => {
        const shared = window.MiSystemMonitor;
        const id = shared.normalizePrimary(widget.value?.config?.primary);
        if (networkPrimary.value) return { id, level: 'normal' };
        const metric = systemMetrics.value.find((item) => item.id === id);
        const data = system.value?.[id];
        let detail = id === 'gpu' ? '最忙引擎' : '';
        if (data?.cores) detail = data.cores + ' 逻辑核';
        if (data?.total) detail = shared.formatBytes(data.used) + ' / ' + shared.formatBytes(data.total);
        return {
          ...metric,
          detail,
          ticks: Math.round((metric.percent ?? 0) * 24 / 100),
          level: shared.levelForPercent(metric.percent),
        };
      });
      const secondaryMetrics = computed(() =>
        systemMetrics.value.filter((metric) => metric.id !== primaryMetric.value.id)
      );
      // 重新打开时会再收到当前快照，同一批采样只画一次。
      function applySystemSample(next) {
        if (!next) {
          samples.value = [];
          return;
        }
        if (next.at && next.at === system.value?.at) return;
        samples.value = [...samples.value.slice(-29), next];
      }

      // 仅连接最近一段连续的有效采样，不补造缺失点。
      const systemTrend = computed(() => {
        const values = samples.value.map((entry) => usageOf(entry, primaryMetric.value.id));
        const recent = values.slice(values.lastIndexOf(null) + 1);
        if (recent.length < 2) return null;
        const ys = recent.map((value) => 47 - value * .42);
        return {
          points: ys.map((y, i) => (3 + i * 162 / (ys.length - 1)) + ',' + y).join(' '),
          lastY: ys.at(-1),
        };
      });
      const systemUptimeText = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared ? shared.formatUptime(system.value && system.value.uptime) : '--';
      });

      function applyFocusState(next) {
        if (next && typeof next === 'object') focus.value = next;
      }

      async function startFocus() {
        const result = await api.startFocus();
        if (result && result.state) applyFocusState(result.state);
      }

      async function toggleFocusPause() {
        const result =
          focusStatus.value === 'running' ? await api.pauseFocus() : await api.resumeFocus();
        if (result && result.state) applyFocusState(result.state);
      }

      async function stopFocus() {
        const result = await api.stopFocus();
        if (result && result.state) applyFocusState(result.state);
      }

      function networkErrorText(error, fallback) {
        const text = String((error && error.message) || error || '').trim();
        const at = text.lastIndexOf('Error: ');
        const clean = (at >= 0 ? text.slice(at + 7) : text).trim();
        return clean || fallback;
      }

      // 出口 IP 随线路变化按需查询，窗口隐藏时不发起额外请求。
      function refreshExitIp() {
        if (!network.value || !network.value.running) return;
        const epoch = ++ipEpoch;
        ipInfo.value = null;
        ipError.value = '';
        ipLoading.value = true;
        (async () => {
          try {
            const info = await api.networkQueryIp();
            if (epoch === ipEpoch) ipInfo.value = info && typeof info === 'object' ? info : null;
          } catch (error) {
            if (epoch === ipEpoch) ipError.value = networkErrorText(error, 'IP 查询失败');
          } finally {
            if (epoch === ipEpoch) ipLoading.value = false;
          }
        })();
      }

      function ensureExitIp() {
        if (!network.value || !network.value.running || ipInfo.value || ipLoading.value) return;
        if (!widget.value || widget.value.type !== 'network-proxy' || document.hidden) return;
        refreshExitIp();
      }

      function applyNetwork(next) {
        const value = next && typeof next === 'object' ? next : null;
        const previous = network.value;
        const routeChanged =
          !previous ||
          !value ||
          previous.running !== value.running ||
          previous.routeVersion !== value.routeVersion;
        network.value = value;
        if (!value || !value.running || routeChanged) {
          ipEpoch += 1;
          ipInfo.value = null;
          ipError.value = '';
          ipLoading.value = false;
          if (value && value.running) ensureExitIp();
        }
      }

      async function toggleNetworkProxy() {
        if (networkToggleDisabled.value) return;
        const shouldStop = networkSummary.value.running;
        networkBusy.value = true;
        networkError.value = '';
        try {
          const result = shouldStop ? await api.networkStop() : await api.networkStart(false);
          if (result && typeof result === 'object' && typeof result.status === 'string') {
            const next = window.MiNetworkGlance ? window.MiNetworkGlance.summarize(result) : null;
            if (next) applyNetwork(next);
            if (!shouldStop && result.status !== 'running' && result.lastError) {
              networkError.value = networkErrorText(result.lastError, '开启代理失败');
            }
          }
        } catch (error) {
          networkError.value = networkErrorText(error, shouldStop ? '关闭代理失败' : '开启代理失败');
        } finally {
          networkBusy.value = false;
        }
      }

      // 系统代理与 TUN 复用网络页同一组 IPC；失败信息交给卡片底部既有提示。
      async function toggleSystemProxy() {
        if (networkOptionDisabled.value) return;
        const enabled = !networkSystemProxyOn.value;
        networkOptionBusy.value = 'systemProxy';
        networkError.value = '';
        try {
          const result = await api.networkSetSystemProxy(enabled);
          if (result && typeof result === 'object' && typeof result.status === 'string') {
            const next = window.MiNetworkGlance ? window.MiNetworkGlance.summarize(result) : null;
            if (next) applyNetwork(next);
          }
        } catch (error) {
          networkError.value = networkErrorText(
            error,
            enabled ? '开启系统代理失败' : '关闭系统代理失败'
          );
        } finally {
          networkOptionBusy.value = '';
        }
      }

      async function toggleTun() {
        if (networkOptionDisabled.value) return;
        const retry = networkTunPending.value;
        const enabled = retry || !networkTunOn.value;
        networkOptionBusy.value = 'tun';
        networkError.value = '';
        try {
          const result = await api.networkSetTun(enabled);
          if (result && typeof result === 'object' && typeof result.status === 'string') {
            const next = window.MiNetworkGlance ? window.MiNetworkGlance.summarize(result) : null;
            if (next) applyNetwork(next);
          }
        } catch (error) {
          networkError.value = networkErrorText(
            error,
            enabled ? (retry ? 'TUN 授权失败' : '开启 TUN 模式失败') : '关闭 TUN 模式失败'
          );
        } finally {
          networkOptionBusy.value = '';
        }
      }

      function onVisibilityChange() {
        if (!document.hidden) ensureExitIp();
      }

      function close() {
        api.closeIslandWidget();
      }

      function onKey(event) {
        if (event.key !== 'Escape') return;
        // 编辑到岗时间时 Esc 只收起编辑区，再按一次才关闭简略窗口。
        if (clockAdjust.open) {
          event.preventDefault();
          closeClockAdjust();
          return;
        }
        close();
      }

      onMounted(async () => {
        tick();
        const initial = await api.getIslandWidget();
        if (initial) {
          Object.assign(settings, initial.settings || {});
          widget.value = initial.widget || null;
          applySystemSample(initial.system);
          applyNetwork(initial.network || null);
          if (initial.placement) placement.value = initial.placement;
          syncQuickActive();
        }
        applyTheme();
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (settings.theme === 'system') {
            themeRevision.value += 1;
            applyTheme();
          }
        });
        api.onSettings((next) => {
          if (!next) return;
          Object.assign(settings, next);
          applyTheme();
        });
        api.onIslandWidgetState((next) => {
          if (!next) return;
          if (next.settings) Object.assign(settings, next.settings);
          if (next.widget !== undefined) {
            const nextWidget = next.widget || null;
            // 切换 / 移除小工具时收起编辑区；同一小工具的时刻更新不打断输入。
            if (
              clockAdjust.open &&
              (!nextWidget || !clockAdjust.widgetId || nextWidget.id !== clockAdjust.widgetId)
            ) {
              resetClockAdjust();
            }
            widget.value = nextWidget;
          }
          if (next.system !== undefined) applySystemSample(next.system);
          if (next.network !== undefined) applyNetwork(next.network || null);
          if (next.placement) placement.value = next.placement;
          syncQuickActive();
          applyTheme();
          ensureExitIp();
        });
        // 专注状态每秒广播一次，卡片里的倒计时与进度跟着走。
        applyFocusState(await api.getFocus());
        api.onFocusState((next) => applyFocusState(next));
        api.onSystemState(applySystemSample);
        if (typeof api.onNetworkState === 'function') {
          api.onNetworkState((next) => {
            applyNetwork(next || null);
          });
        }
        if (typeof api.onNetworkTraffic === 'function') {
          api.onNetworkTraffic((next) => {
            if (window.MiNetworkGlance && network.value) {
              network.value = window.MiNetworkGlance.mergeTraffic(network.value, next);
            }
          });
        }
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('keydown', onKey);
      });

      onBeforeUnmount(() => {
        ipEpoch += 1;
        clearTimeout(clockTimer);
        if (unwatchSystem) unwatchSystem();
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('keydown', onKey);
      });

      return {
        settings,
        widget,
        placement,
        resolvedTheme,
        title,
        subtitle,
        widgetIcon,
        salary,
        countdown,
        salaryStatus,
        toggleSalaryVisibility: api.toggleSalaryVisibility,
        salaryHint,
        salaryPercent,
        salaryFoot,
        hourly,
        monthEarned,
        countdownStatus,
        countdownHint,
        countdownPercent,
        autoIslandText,
        clockAdjust,
        clockInput,
        clockFlexEnabled,
        clockTip,
        openClockAdjust,
        closeClockAdjust,
        saveClockAdjust,
        focus,
        focusMinutes,
        focusActive,
        focusStatus,
        focusHint,
        focusPercent,
        focusTodayText,
        focusSessions,
        networkPrimary,
        networkSpeed,
        primaryMetric,
        systemTrend,
        secondaryMetrics,
        systemUptimeText,
        networkSummary,
        networkChart,
        networkChartLabel,
        networkToggleText,
        networkToggleDisabled,
        networkMetaText,
        ipInfo,
        ipLoading,
        ipError,
        networkBusy,
        networkOptionBusy,
        networkError,
        networkSystemProxyOn,
        networkTunOn,
        networkTunPending,
        networkTunText,
        networkOptionDisabled,
        networkSystemProxyTitle,
        networkTunTitle,
        refreshExitIp,
        toggleNetworkProxy,
        toggleSystemProxy,
        toggleTun,
        quickFolders,
        quickActive,
        hoverQuickFolder,
        scrollQuickFolders,
        quickAppTitle,
        quickAppInitial,
        quickAppStyle,
        openQuickApp,
        startFocus,
        toggleFocusPause,
        stopFocus,
        cardStyle,
        money,
        duration,
        close,
      };
    },
  };

  window.MiIslandWidgetView = IslandWidgetView;
})();
