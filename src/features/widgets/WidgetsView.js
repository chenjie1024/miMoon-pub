// 小工具窗口：组件看板、组件仓库、插件管理与上屏入口。

(function () {
  const { reactive, ref, computed, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;
  const icons = window.HeroIcons;
  const salary = window.MiSalaryTimer;
  const overtime = window.MiOvertimeCountdown;
  const { BUILTIN_TYPES, REST_OPTIONS, WEEKDAY_OPTIONS } = window.MiWidgetsOptions;
  const helpers = window.MiWidgetsHelpers;
  const {
    defaultDraft,
    formatNumber,
    formatHours,
    pluginDefaultConfig,
    pluginSurfaceLabels,
    pluginSurfaceText,
    flexSuffix,
  } = helpers;

  const WidgetsView = {
    components: {
      FocusScrubber: window.MiFocusScrubber,
      WidgetPluginSurface: window.MiWidgetPluginSurface,
      WidgetRepositoryPanel: window.MiWidgetRepositoryPanel,
    },
    template: `
      <div class="wg">
        <div class="wg-ambient" aria-hidden="true">
          <i class="wg-orb wg-orb-a"></i>
          <i class="wg-orb wg-orb-b"></i>
          <i class="wg-orb wg-orb-c"></i>
          <i class="wg-grain"></i>
        </div>

        <header class="wg-titlebar">
          <div class="wg-brand">
            <img class="wg-mark" src="electron/assets/icon.png" alt="" />
            <span class="wg-brand-name">miMoon 月伴</span>
            <span class="wg-brand-divider"></span>
            <span class="wg-brand-page">小工具</span>
          </div>

          <nav class="wg-tabs" aria-label="小工具页面">
            <span
              class="wg-tab-indicator"
              aria-hidden="true"
              :style="{ transform: tab === 'board' ? 'translateX(0)' : 'translateX(100%)' }"
            ></span>
            <button
              type="button"
              :class="{ active: tab === 'board' }"
              @click="switchTab('board')"
            >
              <span class="icon" v-html="icon('squaresPlus')"></span>
              <span>看板</span>
              <em v-if="widgets.length">{{ widgets.length }}</em>
            </button>
            <button
              type="button"
              :class="{ active: tab === 'library' }"
              @click="switchTab('library')"
            >
              <span class="icon" v-html="icon('square2Stack')"></span>
              <span>组件仓库</span>
            </button>
          </nav>

          <div class="wg-window-actions">
            <button
              class="wg-win-btn"
              type="button"
              aria-label="最小化"
              title="最小化"
              @click="minimizeWindow"
            ><span class="icon" v-html="icon('windowMin')"></span></button>
            <button
              class="wg-win-btn"
              type="button"
              :aria-label="maximized ? '还原' : '最大化'"
              :title="maximized ? '还原' : '最大化'"
              @click="toggleMaximize"
            >
              <span class="wg-max-glyph" aria-hidden="true">
                <svg v-if="!maximized" viewBox="0 0 448 512" xmlns="http://www.w3.org/2000/svg">
                  <path d="M32 32C14.3 32 0 46.3 0 64v96c0 17.7 14.3 32 32 32s32-14.3 32-32V96h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H32zM64 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H64V352zM320 32c-17.7 0-32 14.3-32 32s14.3 32 32 32h64v64c0 17.7 14.3 32 32 32s32-14.3 32-32V64c0-17.7-14.3-32-32-32H320zM448 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H320c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V352z"></path>
                </svg>
                <svg v-else viewBox="0 0 448 512" xmlns="http://www.w3.org/2000/svg">
                  <path d="M160 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V64zM32 320c-17.7 0-32 14.3-32 32s14.3 32 32 32H96v64c0 17.7 14.3 32 32 32s32-14.3 32-32V352c0-17.7-14.3-32-32-32H32zM352 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H352V64zM320 320c-17.7 0-32 14.3-32 32v96c0 17.7 14.3 32 32 32s32-14.3 32-32V384h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H320z"></path>
                </svg>
              </span>
            </button>
            <button
              class="wg-win-btn close"
              type="button"
              aria-label="关闭"
              title="关闭"
              @click="closeWindow"
            ><span class="icon" v-html="icon('close')"></span></button>
          </div>
        </header>

        <main class="wg-main">
          <header class="wg-pagebar">
            <div class="wg-page-heading">
              <span class="wg-eyebrow">{{ tab === 'board' ? 'WIDGET BOARD' : 'WIDGET LIBRARY' }}</span>
              <h1>{{ tab === 'board' ? '小组件看板' : '小组件仓库' }}</h1>
              <p>
                {{ tab === 'board'
                  ? '把常用的小组件钉在这里，随手看一眼今天的状态。'
                  : '挑一个小组件加入看板，第一次添加时完成配置即可。' }}
              </p>
            </div>
            <div class="wg-page-actions">
              <button
                v-if="tab === 'library'"
                class="wg-btn ghost"
                type="button"
                @click="switchTab('board')"
              >
                <span class="icon" v-html="icon('arrowLeft')"></span>
                回到看板
              </button>
              <button
                v-else
                class="wg-btn primary"
                type="button"
                @click="switchTab('library')"
              >
                <span class="icon" v-html="icon('plus')"></span>
                添加小组件
              </button>
            </div>
          </header>

          <div v-if="loading" class="wg-loading">
            <span class="wg-spinner" aria-hidden="true"></span>
            正在读取本地组件…
          </div>

          <template v-else>
            <section v-if="tab === 'board'" class="wg-board">
              <div v-if="!widgets.length" class="wg-empty">
                <span class="wg-empty-icon" v-html="icon('square2Stack')"></span>
                <h2>看板还是空的</h2>
                <p>去组件仓库挑一个小组件，配置好之后它就会出现在这里。</p>
                <button class="wg-btn primary" type="button" @click="switchTab('library')">
                  去组件仓库看看
                </button>
              </div>

              <template v-else>
                <div class="wg-board-grid">
                  <div class="wg-widget-column">
                  <article
                    v-if="quickAppsWidget"
                    class="wg-salary-card wg-quick-card"
                  >
                    <header class="wg-card-head">
                      <div class="wg-card-id">
                        <span class="wg-card-icon" v-html="icon('square2Stack')"></span>
                        <div>
                          <h2>快捷应用</h2>
                          <p>{{ quickFolders.length }} 个一级目录 · {{ quickAppCount }} 个应用</p>
                        </div>
                      </div>
                      <div class="wg-card-tools">
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': quickAppsWidget.onIsland }"
                          :title="quickAppsWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-label="quickAppsWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-pressed="quickAppsWidget.onIsland"
                          @click="toggleIsland(quickAppsWidget)"
                        ><span class="icon" v-html="icon('queueList')"></span></button>
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': quickAppsWidget.onScreen }"
                          :title="quickAppsWidget.onScreen ? '关闭桌面窗口' : '上屏'"
                          :aria-label="quickAppsWidget.onScreen ? '关闭桌面窗口' : '上屏'"
                          :aria-pressed="quickAppsWidget.onScreen"
                          @click="toggleScreen(quickAppsWidget)"
                        ><span class="icon" v-html="icon('desktop')"></span></button>
                        <button
                          type="button"
                          title="设置快捷应用"
                          aria-label="设置快捷应用"
                          @click="openQuickAppsConfig(quickAppsWidget.id)"
                        ><span class="icon" v-html="icon('settings')"></span></button>
                        <button
                          type="button"
                          class="danger"
                          title="从看板移除"
                          aria-label="从看板移除"
                          @click="openRemoveAsk(quickAppsWidget)"
                        ><span class="icon" v-html="icon('trash')"></span></button>
                      </div>
                    </header>

                    <div class="wg-quick-board">
                      <div v-if="quickFolders.length" class="wg-quick-folders">
                        <section
                          v-for="folder in quickFolders"
                          :key="folder.id"
                          class="wg-quick-folder"
                        >
                          <div class="wg-quick-folder-head">
                            <span class="wg-quick-folder-icon"></span>
                            <b>{{ folder.name }}</b>
                            <em>{{ folder.size === '4x2' ? '4×2' : '2×2' }}</em>
                          </div>
                          <div class="wg-quick-apps">
                            <button
                              v-for="app in quickFolderPreview(folder)"
                              :key="app.id"
                              type="button"
                              class="wg-quick-app"
                              :title="quickAppTitle(app)"
                              @click="openQuickAppFromBoard(app)"
                            >
                              <span class="wg-quick-app-icon" :style="quickAppIconStyle(app)">
                                <img v-if="app.icon" :src="app.icon" alt="" />
                                <i v-else>{{ quickAppInitial(quickAppTitle(app)) }}</i>
                              </span>
                              <span>{{ quickAppTitle(app) }}</span>
                            </button>
                            <div
                              v-if="quickFolderHidden(folder)"
                              class="wg-quick-app wg-quick-more"
                              :title="'还有 ' + quickFolderHidden(folder) + ' 个应用'"
                            >
                              <span class="wg-quick-app-icon">+{{ quickFolderHidden(folder) }}</span>
                              <span>更多</span>
                            </div>
                          </div>
                        </section>
                      </div>
                      <div v-else class="wg-quick-empty">
                        <span v-html="icon('square2Stack')"></span>
                        <b>还没有一级目录</b>
                        <p>添加目录，把常用应用收进大文件夹。</p>
                        <button class="wg-btn primary" type="button" @click="openQuickAppsConfig(quickAppsWidget.id)">
                          开始添加
                        </button>
                      </div>
                    </div>
                    <footer class="wg-quick-foot">
                      <span>点应用直接打开 · 点设置管理目录</span>
                      <button type="button" @click="openQuickAppsConfig(quickAppsWidget.id)">编辑快捷应用 <span>›</span></button>
                    </footer>
                  </article>

                  <article
                    v-if="salaryWidget"
                    class="wg-salary-card"
                  >
                    <header class="wg-card-head">
                      <div class="wg-card-id">
                        <span class="wg-card-icon" v-html="icon('clock')"></span>
                        <div>
                          <h2>口粮计时器</h2>
                          <p>
                            {{ salaryRangeText }}
                            <span class="wg-dot">·</span>
                            {{ restModeLabel(salaryWidget.config.restMode) }}
                            <span
                              v-if="salaryWidget.config.flexMinutes > 0"
                              class="wg-flex-tag"
                            >弹性 {{ salaryWidget.config.flexMinutes }} 分钟</span>
                          </p>
                        </div>
                      </div>
                      <div class="wg-card-tools">
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': salaryWidget.onIsland }"
                          :title="salaryWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-label="salaryWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-pressed="salaryWidget.onIsland"
                          @click="toggleIsland(salaryWidget)"
                        ><span class="icon" v-html="icon('queueList')"></span></button>
                        <button
                          type="button"
                          title="设置口粮计时器"
                          aria-label="设置口粮计时器"
                          @click="openEditEditor(salaryWidget)"
                        ><span class="icon" v-html="icon('settings')"></span></button>
                        <button
                          type="button"
                          class="danger"
                          title="从看板移除"
                          aria-label="从看板移除"
                          @click="openRemoveAsk(salaryWidget)"
                        ><span class="icon" v-html="icon('trash')"></span></button>
                      </div>
                    </header>

                    <div class="wg-salary-hero">
                      <div class="wg-salary-topline">
                        <span class="wg-salary-label">今日已赚口粮</span>
                        <span class="wg-status" :class="salaryMetrics.status">
                          <i></i>{{ statusLabel }}
                        </span>
                      </div>
                      <div class="wg-salary-value">
                        <span class="wg-currency">¥</span>
                        <span class="wg-amount">{{ formatNumber(salaryMetrics.todayEarned, 4) }}</span>
                      </div>
                      <p class="wg-salary-hint">{{ statusHint }}</p>
                    </div>

                    <div class="wg-progress">
                      <div class="wg-progress-head">
                        <span>今日进度</span>
                        <b>{{ progressPercent }}%</b>
                      </div>
                      <div class="wg-progress-track">
                        <i :style="{ width: progressPercent + '%' }"></i>
                      </div>
                      <div class="wg-progress-foot">
                        <span class="wg-clock-start">
                          {{ salaryMetrics.startText }}
                          <button
                            type="button"
                            class="wg-clock-adjust"
                            title="微调今日到岗时间（同步到牛马倒计时）"
                            @click="openClockAdjust('salary-timer')"
                          >微调</button>
                        </span>
                        <span>{{ progressFootText }}</span>
                        <span>{{ salaryMetrics.endText }}</span>
                      </div>
                    </div>

                    <div
                      v-if="clockAdjust.open && clockAdjust.type === 'salary-timer'"
                      class="wg-clock-edit"
                    >
                      <div class="wg-clock-edit-head">
                        <b>微调今日到岗</b>
                        <em>{{ clockAdjustWindow ? '弹性窗口 ' + clockAdjustWindow + '，只影响今天' : '只影响今天' }}</em>
                      </div>
                      <div class="wg-clock-edit-row">
                        <input
                          v-model="clockAdjust.time"
                          type="time"
                          step="60"
                          :disabled="clockAdjust.saving"
                          aria-label="今日到岗时间"
                          @keydown.enter.prevent="saveClockAdjust"
                        />
                        <button
                          class="wg-btn primary"
                          type="button"
                          :disabled="clockAdjust.saving"
                          @click="saveClockAdjust"
                        >{{ clockAdjust.saving ? '保存中…' : '保存并同步' }}</button>
                        <button
                          class="wg-btn ghost"
                          type="button"
                          :disabled="clockAdjust.saving"
                          @click="closeClockAdjust"
                        >取消</button>
                      </div>
                      <p class="wg-clock-edit-tip">同一时刻会同时写入口粮计时器与牛马倒计时，仅今天生效。</p>
                    </div>

                    <div class="wg-stats">
                      <div>
                        <em>本月工作日</em>
                        <b>{{ salaryMetrics.workdays }}<small> 天</small></b>
                      </div>
                      <div>
                        <em>每日满勤</em>
                        <b>¥{{ formatNumber(salaryMetrics.perDay, 2) }}</b>
                      </div>
                      <div>
                        <em>每秒口粮</em>
                        <b>¥{{ formatNumber(salaryMetrics.perSecond, 6) }}</b>
                      </div>
                    </div>

                    <footer class="wg-card-foot">
                      <div class="wg-month">
                        <span>本月累计已赚</span>
                        <b>¥{{ formatNumber(salaryMetrics.monthEarned, 4) }}</b>
                        <em>{{ monthLabel }} · 按 {{ salaryMetrics.workdays }} 个工作日折算</em>
                      </div>
                      <button
                        class="wg-off-btn"
                        :class="{ on: salaryMetrics.todayOff }"
                        type="button"
                        :aria-pressed="salaryMetrics.todayOff"
                        @click="toggleTodayOff"
                      >
                        <span class="icon" v-html="icon(salaryMetrics.todayOff ? 'check' : 'pause')"></span>
                        {{ salaryMetrics.todayOff ? '今天休息中' : '今天休息' }}
                      </button>
                    </footer>
                  </article>

                  <article
                    v-if="countdownWidget && countdownMetrics"
                    class="wg-countdown-card"
                  >
                    <header class="wg-card-head">
                      <div class="wg-card-id">
                        <span class="wg-card-icon wg-card-icon-countdown" v-html="icon('clock')"></span>
                        <div>
                          <h2>牛马倒计时</h2>
                          <p>
                            {{ countdownRangeText }}
                            <span class="wg-dot">·</span>
                            {{ countdownWidget.config.islandLeadMinutes > 0
                              ? '下班前 ' + countdownWidget.config.islandLeadMinutes + ' 分钟自动上岛'
                              : '未开启自动上岛' }}
                            <span
                              v-if="countdownWidget.config.flexMinutes > 0"
                              class="wg-flex-tag"
                            >弹性 {{ countdownWidget.config.flexMinutes }} 分钟</span>
                          </p>
                        </div>
                      </div>
                      <div class="wg-card-tools">
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': countdownWidget.onIsland }"
                          :title="countdownWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-label="countdownWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-pressed="countdownWidget.onIsland"
                          @click="toggleIsland(countdownWidget)"
                        ><span class="icon" v-html="icon('queueList')"></span></button>
                        <button
                          type="button"
                          title="设置牛马倒计时"
                          aria-label="设置牛马倒计时"
                          @click="openEditEditor(countdownWidget)"
                        ><span class="icon" v-html="icon('settings')"></span></button>
                        <button
                          type="button"
                          class="danger"
                          title="从看板移除"
                          aria-label="从看板移除"
                          @click="openRemoveAsk(countdownWidget)"
                        ><span class="icon" v-html="icon('trash')"></span></button>
                      </div>
                    </header>

                    <div class="wg-countdown-hero">
                      <div class="wg-salary-topline">
                        <span class="wg-salary-label">距离下班还有</span>
                        <span class="wg-status" :class="countdownMetrics.status">
                          <i></i>{{ countdownStatusLabel }}
                        </span>
                      </div>
                      <div class="wg-countdown-value">{{ countdownMetrics.remainingText }}</div>
                      <p class="wg-salary-hint">{{ countdownStatusHint }}</p>
                    </div>

                    <div class="wg-progress">
                      <div class="wg-progress-head">
                        <span>今日进度</span>
                        <b>{{ countdownProgressPercent }}%</b>
                      </div>
                      <div class="wg-progress-track">
                        <i :style="{ width: countdownProgressPercent + '%' }"></i>
                      </div>
                      <div class="wg-progress-foot">
                        <span>{{ countdownMetrics.startText }}</span>
                        <span>{{ countdownMetrics.status === 'after' ? '已下班' : countdownMetrics.remainingText + ' 后下班' }}</span>
                        <span>{{ countdownMetrics.endText }}</span>
                      </div>
                    </div>

                    <div
                      v-if="clockAdjust.open && clockAdjust.type === 'overtime-countdown'"
                      class="wg-clock-edit"
                    >
                      <div class="wg-clock-edit-head">
                        <b>微调今日到岗</b>
                        <em>{{ clockAdjustWindow ? '弹性窗口 ' + clockAdjustWindow + '，只影响今天' : '只影响今天' }}</em>
                      </div>
                      <div class="wg-clock-edit-row">
                        <input
                          v-model="clockAdjust.time"
                          type="time"
                          step="60"
                          :disabled="clockAdjust.saving"
                          aria-label="今日到岗时间"
                          @keydown.enter.prevent="saveClockAdjust"
                        />
                        <button
                          class="wg-btn primary"
                          type="button"
                          :disabled="clockAdjust.saving"
                          @click="saveClockAdjust"
                        >{{ clockAdjust.saving ? '保存中…' : '保存并同步' }}</button>
                        <button
                          class="wg-btn ghost"
                          type="button"
                          :disabled="clockAdjust.saving"
                          @click="closeClockAdjust"
                        >取消</button>
                      </div>
                      <p class="wg-clock-edit-tip">同一时刻会同时写入口粮计时器与牛马倒计时，仅今天生效。</p>
                    </div>

                    <div class="wg-stats">
                      <div>
                        <em>上班时间</em>
                        <b class="wg-clock-stat">
                          {{ countdownMetrics.startText }}
                          <button
                            type="button"
                            class="wg-clock-adjust"
                            title="微调今日到岗时间（同步到口粮计时器）"
                            @click="openClockAdjust('overtime-countdown')"
                          >微调</button>
                        </b>
                      </div>
                      <div>
                        <em>下班时间</em>
                        <b>{{ countdownMetrics.endText }}</b>
                      </div>
                      <div>
                        <em>自动上岛</em>
                        <b>{{ countdownWidget.config.islandLeadMinutes > 0
                          ? '下班前 ' + countdownWidget.config.islandLeadMinutes + ' 分钟'
                          : '未开启' }}</b>
                      </div>
                    </div>

                    <footer class="wg-card-foot wg-countdown-foot">
                      <div class="wg-month">
                        <span>加班关心</span>
                        <b class="wg-care-text">{{ countdownWidget.config.careText }}</b>
                        <em>顺延后的下班时间 10 分钟后仍未锁屏 / 休眠 / 长时间无操作时提醒</em>
                      </div>
                    </footer>
                  </article>

                  <article v-if="focusWidget" class="wg-salary-card wg-focus-card">
                    <header class="wg-card-head">
                      <div class="wg-card-id">
                        <span class="wg-card-icon wg-card-icon-focus" v-html="icon('clock')"></span>
                        <div>
                          <h2>专注钟</h2>
                          <p>
                            每轮 {{ focusWidget.config.minutes }} 分钟
                            <span class="wg-dot">·</span>
                            {{ focusWidget.config.autoIsland !== false ? '开始时自动上岛' : '手动上岛' }}
                          </p>
                        </div>
                      </div>
                      <div class="wg-card-tools">
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': focusWidget.onIsland }"
                          :title="focusWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-label="focusWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-pressed="focusWidget.onIsland"
                          @click="toggleIsland(focusWidget)"
                        ><span class="icon" v-html="icon('queueList')"></span></button>
                        <button
                          type="button"
                          title="设置专注钟"
                          aria-label="设置专注钟"
                          @click="openEditEditor(focusWidget)"
                        ><span class="icon" v-html="icon('settings')"></span></button>
                        <button
                          type="button"
                          class="danger"
                          title="从看板移除"
                          aria-label="从看板移除"
                          @click="openRemoveAsk(focusWidget)"
                        ><span class="icon" v-html="icon('trash')"></span></button>
                      </div>
                    </header>

                    <div class="wg-focus-hero">
                      <div class="wg-salary-topline">
                        <span class="wg-salary-label">{{ focusActive ? '本轮剩余' : '准备好了就开始' }}</span>
                        <span class="wg-status" :class="focusStatus">
                          <i></i>{{ focusStatusLabel }}
                        </span>
                      </div>
                      <div class="wg-focus-value">
                        {{ focusActive ? focusState.remainingText : focusWidget.config.minutes + ':00' }}
                      </div>
                      <p class="wg-salary-hint">{{ focusHint }}</p>
                    </div>

                    <div class="wg-focus-actions">
                      <button
                        v-if="!focusActive"
                        class="wg-btn primary"
                        type="button"
                        @click="startFocus"
                      >
                        <span class="icon" v-html="icon('clock')"></span>
                        开始专注
                      </button>
                      <template v-else>
                        <button class="wg-btn primary" type="button" @click="toggleFocusPause">
                          <span class="icon" v-html="icon(focusState.status === 'running' ? 'pause' : 'play')"></span>
                          {{ focusState.status === 'running' ? '暂停' : '继续' }}
                        </button>
                        <button class="wg-btn ghost" type="button" @click="stopFocus">提前结束</button>
                      </template>
                    </div>

                    <div class="wg-stats">
                      <div>
                        <em>今日专注</em>
                        <b>{{ focusTodayText }}</b>
                      </div>
                      <div>
                        <em>今日轮次</em>
                        <b>{{ focusState.todaySessions || 0 }}<small> 段</small></b>
                      </div>
                      <div>
                        <em>本轮进度</em>
                        <b>{{ focusProgressPercent }}%</b>
                      </div>
                    </div>
                  </article>

                  <article v-if="networkWidget" class="wg-salary-card wg-system-card wg-network-card">
                    <header class="wg-card-head">
                      <div class="wg-card-id">
                        <span class="wg-card-icon wg-card-icon-network" v-html="icon('globe')"></span>
                        <div>
                          <h2>网络代理</h2>
                          <p>
                            {{ networkSummary.available ? networkSummary.statusText : '等待状态' }}
                            <span class="wg-dot">·</span>
                            {{ networkSummary.modeText }}模式
                          </p>
                        </div>
                      </div>
                      <div class="wg-card-tools">
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': networkWidget.onIsland }"
                          :title="networkWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-label="networkWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-pressed="networkWidget.onIsland"
                          @click="toggleIsland(networkWidget)"
                        ><span class="icon" v-html="icon('queueList')"></span></button>
                        <button
                          type="button"
                          class="danger"
                          title="从看板移除"
                          aria-label="从看板移除"
                          @click="openRemoveAsk(networkWidget)"
                        ><span class="icon" v-html="icon('trash')"></span></button>
                      </div>
                    </header>

                    <div class="wg-system-hero wg-network-hero">
                      <div class="wg-network-node">
                        <span class="wg-network-caption">{{ networkSummary.running ? '当前节点' : '代理状态' }}</span>
                        <b>{{ networkSummary.running ? (networkSummary.node || '全局代理') : networkSummary.statusText }}</b>
                        <small v-if="networkSummary.running">
                          {{ networkSummary.group ? networkSummary.group + ' · ' : '' }}{{ networkSummary.delayText }}
                        </small>
                      </div>
                      <div class="wg-net-hero wg-network-speed">
                        <b>↑ {{ networkSummary.upText }}</b>
                        <b>↓ {{ networkSummary.downText }}</b>
                      </div>
                    </div>

                    <div class="wg-network-foot">
                      <span>{{ networkSummary.modeText }}模式</span>
                      <span :class="{ 'is-on': networkSummary.systemProxy }">系统代理{{ networkSummary.systemProxy ? '已开' : '未开' }}</span>
                      <span :class="{ 'is-on': networkSummary.tun }">TUN {{ networkSummary.tun ? '已开' : '未开' }}</span>
                    </div>
                  </article>

                  <article v-if="systemWidget" class="wg-salary-card wg-system-card">
                    <header class="wg-card-head">
                      <div class="wg-card-id">
                        <span class="wg-card-icon wg-card-icon-system" v-html="icon('chartBar')"></span>
                        <div>
                          <h2>系统监控</h2>
                          <p>
                            主指标 {{ systemMetricLabel }}
                            <span class="wg-dot">·</span>
                            每 5 秒刷新
                          </p>
                        </div>
                      </div>
                      <div class="wg-card-tools">
                        <button
                          type="button"
                          class="wg-island-btn"
                          :class="{ 'is-on-island': systemWidget.onIsland }"
                          :title="systemWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-label="systemWidget.onIsland ? '从灵动岛移除' : '上岛'"
                          :aria-pressed="systemWidget.onIsland"
                          @click="toggleIsland(systemWidget)"
                        ><span class="icon" v-html="icon('queueList')"></span></button>
                        <button
                          type="button"
                          title="设置系统监控"
                          aria-label="设置系统监控"
                          @click="openEditEditor(systemWidget)"
                        ><span class="icon" v-html="icon('settings')"></span></button>
                        <button
                          type="button"
                          class="danger"
                          title="从看板移除"
                          aria-label="从看板移除"
                          @click="openRemoveAsk(systemWidget)"
                        ><span class="icon" v-html="icon('trash')"></span></button>
                      </div>
                    </header>

                    <div class="wg-system-hero">
                      <div v-if="systemPrimary === 'network'" class="wg-net-hero">
                        <b>↑ {{ systemNetwork.up }}</b>
                        <b>↓ {{ systemNetwork.down }}</b>
                      </div>
                      <div v-else class="wg-system-ring" :class="'level-' + systemLevel">
                        <svg viewBox="0 0 120 120" aria-hidden="true">
                          <g
                            v-for="tick in systemTicks"
                            :key="tick.index"
                            :transform="'rotate(' + tick.angle + ' 60 60)'"
                          >
                            <line
                              class="wg-system-tick"
                              :class="{ 'is-active': tick.active }"
                              x1="60"
                              y1="6"
                              x2="60"
                              y2="15"
                            ></line>
                          </g>
                        </svg>
                        <div class="wg-system-ring-text">
                          <b>{{ systemPercentText }}</b>
                          <span>{{ systemMetricLabel }}</span>
                        </div>
                      </div>
                      <div class="wg-system-side">
                        <p class="wg-system-hint">{{ systemHint }}</p>
                      </div>
                    </div>

                    <div class="wg-stats wg-system-stats">
                      <div>
                        <em>内存</em>
                        <b>{{ systemMemoryText }}</b>
                      </div>
                      <div>
                        <em>CPU</em>
                        <b>{{ systemCpuText }}</b>
                      </div>
                      <div>
                        <em>磁盘</em>
                        <b>{{ systemDiskText }}</b>
                      </div>
                      <div>
                        <em>GPU · 最忙引擎</em>
                        <b>{{ systemGpuText }}</b>
                      </div>
                      <div v-if="systemPrimary !== 'network'">
                        <em>网络</em>
                        <b>↑ {{ systemNetwork.up }}</b>
                        <b>↓ {{ systemNetwork.down }}</b>
                      </div>
                      <div>
                        <em>开机</em>
                        <b>{{ systemUptimeText }}</b>
                      </div>
                    </div>
                  </article>

                  <template v-for="widget in pluginWidgets" :key="widget.id">
                    <article v-if="widget.plugin" class="wg-salary-card wg-plugin-card">
                      <header class="wg-card-head">
                        <div class="wg-card-id">
                          <span class="wg-card-icon wg-plugin-icon">
                            <img
                              v-if="widget.plugin.iconUrl"
                              class="wg-plugin-icon-img"
                              :src="widget.plugin.iconUrl"
                              alt=""
                            />
                            <span v-else v-html="icon('square2Stack')"></span>
                          </span>
                          <div>
                            <h2>{{ widget.plugin.name }}</h2>
                            <p>
                              v{{ widget.plugin.version }}
                              <span class="wg-dot">·</span>
                              {{ pluginSurfaceText(widget.plugin) }}
                            </p>
                          </div>
                        </div>
                        <div class="wg-card-tools">
                          <button
                            v-if="widget.plugin.surfaces.island"
                            type="button"
                            class="wg-island-btn"
                            :class="{ 'is-on-island': widget.onIsland }"
                            :title="widget.onIsland ? '从灵动岛移除' : '上岛'"
                            :aria-label="widget.onIsland ? '从灵动岛移除' : '上岛'"
                            :aria-pressed="widget.onIsland"
                            @click="toggleIsland(widget)"
                          ><span class="icon" v-html="icon('queueList')"></span></button>
                          <button
                            v-if="widget.plugin.surfaces.screen"
                            type="button"
                            class="wg-island-btn"
                            :class="{ 'is-on-screen': widget.onScreen }"
                            :title="widget.onScreen ? '从桌面移除' : '上屏'"
                            :aria-label="widget.onScreen ? '从桌面移除' : '上屏'"
                            :aria-pressed="widget.onScreen"
                            @click="toggleScreen(widget)"
                          ><span class="icon" v-html="icon('desktop')"></span></button>
                          <button
                            v-if="widget.plugin.configFields && widget.plugin.configFields.length"
                            type="button"
                            title="设置插件"
                            aria-label="设置插件"
                            @click="openEditEditor(widget)"
                          ><span class="icon" v-html="icon('settings')"></span></button>
                          <button
                            type="button"
                            title="重载插件视图"
                            aria-label="重载插件视图"
                            @click="reloadPluginWidget(widget)"
                          ><span class="icon" v-html="icon('arrowPath')"></span></button>
                          <button
                            type="button"
                            class="danger"
                            title="从看板移除"
                            aria-label="从看板移除"
                            @click="openRemoveAsk(widget)"
                          ><span class="icon" v-html="icon('trash')"></span></button>
                        </div>
                      </header>
                      <div class="wg-plugin-body">
                        <widget-plugin-surface
                          :key="widget.id + ':' + (pluginReloadKeys[widget.id] || 0)"
                          :widget="widget"
                          :plugin="widget.plugin"
                          surface="board"
                          :theme="resolvedTheme"
                          :height="widget.plugin.boardHeight"
                          lazy
                        ></widget-plugin-surface>
                      </div>
                    </article>
                    <article v-else class="wg-salary-card wg-plugin-card wg-plugin-missing">
                      <header class="wg-card-head">
                        <div class="wg-card-id">
                          <span class="wg-card-icon" v-html="icon('file')"></span>
                          <div>
                            <h2>{{ widget.type }}</h2>
                            <p>插件未安装或加载失败</p>
                          </div>
                        </div>
                        <div class="wg-card-tools">
                          <button type="button" title="打开插件目录" aria-label="打开插件目录" @click="openPluginFolder">
                            <span class="icon" v-html="icon('folder')"></span>
                          </button>
                          <button
                            type="button"
                            class="danger"
                            title="从看板移除"
                            aria-label="从看板移除"
                            @click="openRemoveAsk(widget)"
                          ><span class="icon" v-html="icon('trash')"></span></button>
                        </div>
                      </header>
                      <p class="wg-plugin-missing-text">
                        实例配置仍保留在本机。修复或重新放回插件目录后，「重新扫描」即可恢复；也可以从在线组件库重新下载。
                      </p>
                      <button class="wg-btn ghost wg-plugin-missing-action" type="button" @click="openRepoForPlugin(widget.type)">
                        去组件仓库重新下载
                        <span class="icon" v-html="icon('arrowRight')"></span>
                      </button>
                    </article>
                  </template>
                  </div>

                  <aside class="wg-side">
                    <div class="wg-side-card">
                      <span class="wg-side-icon" v-html="icon('square2Stack')"></span>
                      <h3>组件仓库</h3>
                      <p>添加新的小组件，或者查看尚未加入看板的组件。</p>
                      <button class="wg-link-btn" type="button" @click="switchTab('library')">
                        浏览组件仓库
                        <span class="icon" v-html="icon('arrowRight')"></span>
                      </button>
                    </div>
                    <div class="wg-side-card quiet">
                      <span class="wg-side-icon small" v-html="icon('squaresPlus')"></span>
                      <h3>本地优先</h3>
                      <p>组件与配置只保存在本机 SQLite；只有你主动发布的插件源码会上传到你配置的 OSS。</p>
                    </div>
                  </aside>
                </div>
              </template>
            </section>

            <section v-else class="wg-library">
              <widget-repository-panel
                :active="tab === 'library'"
                :theme="resolvedTheme"
                :plugins-rev="pluginsRev"
                :installed="pluginInstalls"
                :board-types="boardTypes"
                :focus-id="repoFocusId"
                @changed="refreshWidgetSnapshot"
                @toast="showToast"
                @add="onRepoAdd"
              ></widget-repository-panel>

              <div class="wg-repo-grid">
                <article class="wg-repo-card wg-repo-card--tool">
                  <header class="wg-repo-head">
                    <span class="wg-repo-icon" v-html="icon('calendar')"></span>
                    <div>
                      <h2>miMoon 日历</h2>
                      <p>月历里按需写日记、记日程，并用标签筛选与统计。</p>
                    </div>
                    <button
                      class="wg-repo-desktop"
                      type="button"
                      :class="{ on: calendarDesktopVisible }"
                      :aria-pressed="calendarDesktopVisible"
                      :title="calendarDesktopVisible ? '关闭桌面日历' : '在桌面显示日历'"
                      :aria-label="calendarDesktopVisible ? '关闭桌面日历' : '在桌面显示日历'"
                      @click="toggleCalendarDesktop"
                    ><span class="icon" v-html="icon('desktop')"></span></button>
                  </header>
                  <ul class="wg-repo-types">
                    <li>桌面</li>
                  </ul>
                  <ul class="wg-repo-tags">
                    <li>日记</li>
                    <li>日程</li>
                    <li>标签统计</li>
                  </ul>
                  <footer class="wg-repo-foot">
                    <span class="wg-repo-state">独立窗口 · 桌面小窗</span>
                    <button class="wg-btn primary" type="button" @click="openCalendar">
                      <span class="icon" v-html="icon('calendar')"></span>
                      打开日历
                    </button>
                  </footer>
                </article>

                <article
                  v-for="item in builtinCatalog"
                  :key="item.type"
                  class="wg-repo-card"
                >
                  <header class="wg-repo-head">
                    <span class="wg-repo-icon" v-html="icon(item.icon)"></span>
                    <div>
                      <h2>{{ item.name }}</h2>
                      <p>{{ item.description }}</p>
                    </div>
                  </header>
                  <ul class="wg-repo-types">
                    <li v-for="type in item.types" :key="item.type + '-' + type">{{ type }}</li>
                  </ul>
                  <ul class="wg-repo-tags">
                    <li v-for="tag in item.tags" :key="tag">{{ tag }}</li>
                  </ul>
                  <div v-if="isAdded(item.type)" class="wg-repo-current">
                    <span class="icon" v-html="icon('check')"></span>
                    已添加到看板
                    <em v-if="widgetForType(item.type)">{{ widgetSummary(widgetForType(item.type)) }}</em>
                  </div>
                  <footer class="wg-repo-foot">
                    <span class="wg-repo-state" :class="{ added: isAdded(item.type) }">
                      {{ isAdded(item.type) ? '已在看板中' : '可直接添加' }}
                    </span>
                    <button
                      v-if="!isAdded(item.type)"
                      class="wg-btn primary"
                      type="button"
                      @click="startAddWidget(item.type)"
                    >
                      <span class="icon" v-html="icon('plus')"></span>
                      添加到看板
                    </button>
                    <button
                      v-else
                      class="wg-btn ghost"
                      type="button"
                      @click="switchTab('board')"
                    >
                      查看看板
                      <span class="icon" v-html="icon('arrowRight')"></span>
                    </button>
                  </footer>
                </article>

                <div class="wg-repo-more">
                  <span class="icon" v-html="icon('plus')"></span>
                  <div>
                    <h3>更多小组件正在路上</h3>
                    <p>内置组件之外，也可以把自己的 HTML/CSS/JS 做成插件，看板、灵动岛与桌面都能用。</p>
                  </div>
                </div>

                <section class="wg-plugin-section">
                  <header class="wg-plugin-section-head">
                    <div>
                      <h3>本地插件</h3>
                      <p>在线下载的插件在上方管理；这里显示手动放进目录的本地插件。</p>
                      <code class="wg-plugin-root" :title="pluginRoot">{{ pluginRoot || '正在读取插件目录…' }}</code>
                    </div>
                    <div class="wg-plugin-actions">
                      <button class="wg-btn ghost" type="button" @click="openPluginFolder">
                        <span class="icon" v-html="icon('folder')"></span>
                        打开插件目录
                      </button>
                      <button class="wg-btn ghost" type="button" @click="reloadPlugins">
                        <span class="icon" v-html="icon('arrowPath')"></span>
                        重新扫描
                      </button>
                      <button class="wg-btn primary" type="button" @click="createSamplePlugin">
                        <span class="icon" v-html="icon('plus')"></span>
                        创建示例插件
                      </button>
                    </div>
                  </header>

                  <div v-if="localPluginCatalog.length || pluginErrors.length" class="wg-repo-grid">
                    <article
                      v-for="plugin in localPluginCatalog"
                      :key="plugin.id"
                      class="wg-repo-card wg-plugin-repo-card"
                    >
                      <header class="wg-repo-head">
                        <span class="wg-repo-icon wg-plugin-repo-icon">
                          <img v-if="plugin.iconUrl" :src="plugin.iconUrl" alt="" />
                          <span v-else v-html="icon('square2Stack')"></span>
                        </span>
                        <div>
                          <h2>{{ plugin.name }}</h2>
                          <p>{{ plugin.description }}</p>
                        </div>
                      </header>
                      <ul class="wg-repo-types">
                        <li v-for="surface in pluginSurfaceLabels(plugin)" :key="plugin.id + '-' + surface">
                          {{ surface }}
                        </li>
                      </ul>
                      <ul class="wg-repo-tags">
                        <li>v{{ plugin.version }}</li>
                        <li v-if="plugin.author">{{ plugin.author }}</li>
                        <li v-if="plugin.multiInstance">可多实例</li>
                      </ul>
                      <div v-if="isAdded(plugin.type)" class="wg-repo-current">
                        <span class="icon" v-html="icon('check')"></span>
                        {{ plugin.multiInstance ? '已添加到看板，可继续添加' : '已添加到看板' }}
                      </div>
                      <footer class="wg-repo-foot">
                        <span class="wg-repo-state" :class="{ added: isAdded(plugin.type) }">
                          {{ isAdded(plugin.type) ? '已在看板中' : '可直接添加' }}
                        </span>
                        <button
                          v-if="!isAdded(plugin.type) || plugin.multiInstance"
                          class="wg-btn primary"
                          type="button"
                          @click="openAddEditor(plugin.type)"
                        >
                          <span class="icon" v-html="icon('plus')"></span>
                          {{ isAdded(plugin.type) ? '再添加一个' : '添加到看板' }}
                        </button>
                        <button v-else class="wg-btn ghost" type="button" @click="switchTab('board')">
                          查看看板
                          <span class="icon" v-html="icon('arrowRight')"></span>
                        </button>
                      </footer>
                    </article>

                    <article
                      v-for="error in pluginErrors"
                      :key="'plugin-error-' + error.folder"
                      class="wg-repo-card wg-plugin-error-card"
                    >
                      <header class="wg-repo-head">
                        <span class="wg-repo-icon" v-html="icon('file')"></span>
                        <div>
                          <h2>{{ error.folder || '插件目录' }}</h2>
                          <p>{{ error.message }}</p>
                        </div>
                      </header>
                      <footer class="wg-repo-foot">
                        <span class="wg-repo-state">不可用</span>
                        <button class="wg-btn ghost" type="button" @click="openPluginFolder">
                          打开插件目录
                        </button>
                      </footer>
                    </article>
                  </div>
                  <p v-else class="wg-plugin-empty">
                    没有本地插件。在线组件库里的插件下载后会显示在上方；点「创建示例插件」可以生成一个可改的模板。
                  </p>
                </section>
              </div>
            </section>
          </template>
        </main>

        <Transition name="wg-modal">
          <div
            v-if="editor.open"
            class="wg-modal-layer"
            @click.self="closeEditor"
            @keydown.esc.stop.prevent="closeEditor"
          >
            <form class="wg-modal" role="dialog" aria-modal="true" aria-labelledby="wg-editor-title" @submit.prevent="saveEditor">
              <header class="wg-modal-head">
                <div>
                  <span class="wg-eyebrow">{{ editorEyebrow }}</span>
                  <h2 id="wg-editor-title">
                    {{ editor.mode === 'add' ? '添加' + widgetTypeName(editor.type) : widgetTypeName(editor.type) + '设置' }}
                  </h2>
                  <p v-if="editor.kind === 'plugin'">{{ editorPluginDescription }}</p>
                  <p v-else-if="editor.type === 'overtime-countdown'">设置上班 / 下班时间、弹性到岗、自动上岛时间和加班关心文案。</p>
                  <p v-else-if="editor.type === 'focus'">挑选每轮时长；开始专注后小球安静下来，胶囊显示进度环。</p>
                  <p v-else-if="editor.type === 'system-monitor'">选择上岛指标。网络显示上传和下载速度，其他指标显示占用率。</p>
                  <p v-else>填写上班时间、弹性到岗、月薪与休息制度，系统会按当月工作日折算每秒口粮。</p>
                </div>
                <button class="wg-modal-close" type="button" aria-label="关闭" :disabled="editor.saving" @click="closeEditor">
                  <span class="icon" v-html="icon('close')"></span>
                </button>
              </header>

              <div
                class="wg-modal-body"
                :class="{ 'is-custom': editor.type === 'salary-timer' && draft.restMode === 'custom' }"
              >
                <template v-if="editor.kind === 'plugin'">
                  <div class="wg-plugin-form">
                    <div v-for="field in editor.fields" :key="field.key" class="wg-plugin-field">
                      <label v-if="field.type === 'boolean'" class="wg-plugin-check">
                        <input
                          v-model="draft.pluginConfig[field.key]"
                          type="checkbox"
                          :disabled="editor.saving"
                        />
                        <span>{{ field.label }}</span>
                      </label>
                      <label v-else class="wg-field">
                        <span>{{ field.label }}<em v-if="field.required"> *</em></span>
                        <input
                          v-if="field.type === 'text'"
                          v-model="draft.pluginConfig[field.key]"
                          type="text"
                          :maxlength="field.maxLength"
                          :placeholder="field.placeholder || ''"
                          :disabled="editor.saving"
                        />
                        <textarea
                          v-else-if="field.type === 'textarea'"
                          v-model="draft.pluginConfig[field.key]"
                          :maxlength="field.maxLength"
                          :placeholder="field.placeholder || ''"
                          :disabled="editor.saving"
                        ></textarea>
                        <input
                          v-else-if="field.type === 'number'"
                          v-model.number="draft.pluginConfig[field.key]"
                          type="number"
                          :min="field.min"
                          :max="field.max"
                          :step="field.step || 1"
                          :placeholder="field.placeholder || ''"
                          :disabled="editor.saving"
                        />
                        <input
                          v-else-if="field.type === 'time'"
                          v-model="draft.pluginConfig[field.key]"
                          type="time"
                          :disabled="editor.saving"
                        />
                        <select
                          v-else-if="field.type === 'select'"
                          v-model="draft.pluginConfig[field.key]"
                          class="wg-plugin-select"
                          :disabled="editor.saving"
                        >
                          <option
                            v-for="option in field.options"
                            :key="option.value"
                            :value="option.value"
                          >{{ option.label }}</option>
                        </select>
                      </label>
                    </div>
                  </div>
                  <p class="wg-preview-note">
                    插件配置会广播到看板、上岛、简约窗口与上屏窗口。更复杂的设置可以在插件自己的界面里调用
                    <code>setConfig()</code>。
                  </p>
                </template>

                <div
                  v-if="editor.kind !== 'plugin' && editor.type !== 'focus' && editor.type !== 'system-monitor'"
                  class="wg-form-row"
                >
                  <label class="wg-field">
                    <span>上班时间</span>
                    <input v-model="draft.workStart" type="time" step="60" :disabled="editor.saving" />
                  </label>
                  <label class="wg-field">
                    <span>下班时间</span>
                    <input v-model="draft.workEnd" type="time" step="60" :disabled="editor.saving" />
                  </label>
                </div>

                <template
                  v-if="editor.kind !== 'plugin' && (editor.type === 'salary-timer' || editor.type === 'overtime-countdown')"
                >
                  <label class="wg-field">
                    <span>弹性时间</span>
                    <div class="wg-days-input">
                      <span>上班后</span>
                      <input
                        v-model.number="draft.flexMinutes"
                        type="number"
                        min="0"
                        :max="maxFlexMinutes"
                        step="5"
                        inputmode="numeric"
                        :disabled="editor.saving"
                        @input="editor.error = ''"
                      />
                      <span>分钟内到岗（0 表示关闭）</span>
                    </div>
                  </label>
                  <p v-if="draft.flexMinutes > 0" class="wg-preview-note">
                    弹性窗口 {{ draftFlexWindow.start }} – {{ draftFlexWindow.end }}：到岗时间在窗口内按实际分钟顺延下班，
                    超过窗口按 {{ draftFlexWindow.end }} 封顶；每天首次唤醒电脑 / 解锁屏幕 / 打开 miMoon 时记录。
                  </p>
                </template>

                <template v-if="editor.type === 'focus'">
                  <focus-scrubber
                    :model-value="draft.focusMinutes"
                    :disabled="editor.saving"
                    @update:model-value="draft.focusMinutes = $event; editor.error = ''"
                  />

                  <div class="wg-toggle-row">
                    <div>
                      <b>开始时自动上岛</b>
                      <span>开始专注后自动把专注钟放上灵动岛，结束或提前结束时自动收起。</span>
                    </div>
                    <label class="wg-toggle">
                      <input
                        v-model="draft.focusAutoIsland"
                        type="checkbox"
                        :disabled="editor.saving"
                      />
                      <i aria-hidden="true"></i>
                    </label>
                  </div>

                  <p class="wg-preview-note">
                    专注期间不弹喝水 / 久坐 / 天气 / 加班关心；应用消息球不受影响。
                  </p>
                </template>

                <template v-if="editor.type === 'system-monitor'">
                  <div class="wg-system-editor">
                    <span class="wg-system-editor-label">岛上显示</span>
                    <div class="wg-system-metrics">
                      <button
                        v-for="metric in systemPrimaryOptions"
                        :key="'system-' + metric.id"
                        type="button"
                        class="wg-system-metric"
                        :class="{ active: draft.systemPrimary === metric.id }"
                        :aria-pressed="draft.systemPrimary === metric.id"
                        :disabled="editor.saving"
                        @click="draft.systemPrimary = metric.id; editor.error = ''"
                      >
                        <b>{{ metric.label }}</b>
                      </button>
                    </div>
                  </div>

                  <p class="wg-preview-note">
                    圆环颜色：低于 60% 绿、60–85% 琥珀、85% 以上红；每 5 秒刷新，数据只在本机读取。
                  </p>
                </template>

                <template v-if="editor.type === 'salary-timer'">
                <label class="wg-field wg-salary-field">
                  <span>每月薪资</span>
                  <div class="wg-money-input">
                    <em>¥</em>
                    <input
                      v-model.number="draft.salary"
                      type="number"
                      min="0"
                      max="10000000"
                      step="100"
                      inputmode="decimal"
                      placeholder="例如 10000"
                      :disabled="editor.saving"
                      @input="editor.error = ''"
                    />
                    <span>元</span>
                  </div>
                </label>

                <fieldset class="wg-rest">
                  <legend>休息制度</legend>
                  <div class="wg-rest-options">
                    <button
                      v-for="option in restOptions"
                      :key="option.id"
                      class="wg-rest-option"
                      :class="{ active: draft.restMode === option.id }"
                      type="button"
                      :aria-pressed="draft.restMode === option.id"
                      :disabled="editor.saving"
                      @click="draft.restMode = option.id; editor.error = ''"
                    >
                      <b>{{ option.label }}</b>
                      <span>{{ option.hint }}</span>
                    </button>
                  </div>
                </fieldset>

                <div v-if="draft.restMode === 'custom'" class="wg-custom-rest">
                  <div class="wg-custom-columns">
                    <div class="wg-custom-weekly">
                      <div class="wg-custom-head">
                        <div>
                          <b>每周固定休息</b>
                          <span>勾选每周固定不上班的星期</span>
                        </div>
                        <em>{{ weekdaySummary }}</em>
                      </div>
                      <div class="wg-weekday-grid">
                        <button
                          v-for="option in weekdayOptions"
                          :key="'weekday-' + option.value"
                          class="wg-weekday-option"
                          :class="{ active: draft.restWeekdays.includes(option.value) }"
                          type="button"
                          :aria-pressed="draft.restWeekdays.includes(option.value)"
                          :disabled="editor.saving"
                          @click="toggleRestWeekday(option.value)"
                        >{{ option.label }}</button>
                      </div>
                    </div>

                    <div class="wg-custom-dates">
                      <div class="wg-calendar-head">
                        <div>
                          <b>额外休息日</b>
                          <span>已选 {{ draft.restDates.length }} 天 · 只影响所选日期</span>
                        </div>
                        <div class="wg-calendar-nav">
                          <button type="button" aria-label="上个月" title="上个月" @click="shiftCalendarMonth(-1)">
                            <span class="icon" v-html="icon('arrowLeft')"></span>
                          </button>
                          <span>{{ calendarTitle }}</span>
                          <button type="button" aria-label="下个月" title="下个月" @click="shiftCalendarMonth(1)">
                            <span class="icon" v-html="icon('arrowRight')"></span>
                          </button>
                        </div>
                      </div>
                      <div class="wg-calendar-weekdays">
                        <span v-for="option in weekdayOptions" :key="'cal-' + option.value">
                          {{ option.short }}
                        </span>
                      </div>
                      <div class="wg-calendar-grid">
                        <template v-for="cell in calendarCells" :key="cell.key">
                          <span v-if="cell.blank" class="wg-calendar-cell blank" aria-hidden="true"></span>
                          <button
                            v-else
                            type="button"
                            class="wg-calendar-cell"
                            :class="{
                              weekly: cell.weekly,
                              selected: cell.selected,
                              today: cell.today,
                            }"
                            :disabled="cell.weekly || editor.saving"
                            :title="cell.weekly ? '每周固定休息' : (cell.selected ? '点击取消额外休息' : '点击设为休息日')"
                            @click="toggleRestDate(cell)"
                          >
                            {{ cell.day }}
                            <i v-if="cell.weekly || cell.selected"></i>
                          </button>
                        </template>
                      </div>
                      <div class="wg-calendar-foot">
                        <span>当月休息 {{ calendarRestCount }} 天</span>
                        <button
                          v-if="draft.restDates.length"
                          class="wg-link-btn"
                          type="button"
                          @click="clearRestDates"
                        >清空额外日期</button>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="wg-preview">
                  <div class="wg-preview-head">
                    <span>按本月折算</span>
                    <em>{{ monthLabel }} · 每日 {{ formatHours(formPreview.dailyMinutes) }}</em>
                  </div>
                  <div class="wg-preview-grid">
                    <div>
                      <em>本月工作日</em>
                      <b>{{ formPreview.workdays }} 天</b>
                    </div>
                    <div>
                      <em>本月休息</em>
                      <b>{{ formPreview.restDays }} 天</b>
                    </div>
                    <div>
                      <em>每秒口粮</em>
                      <b>¥{{ formatNumber(formPreview.perSecond, 6) }}</b>
                    </div>
                    <div>
                      <em>每日满勤</em>
                      <b>¥{{ formatNumber(formPreview.perDay, 2) }}</b>
                    </div>
                  </div>
                  <p v-if="draft.restMode === 'custom'" class="wg-preview-note">
                    自定义月休按「每周固定休息 + 额外日期」从当月工作日中扣除。计时器按上班时段累计，
                    临时休息仍可点卡片上的「今天休息」暂停。
                  </p>
                  <p v-else class="wg-preview-note">
                    休息日不会累计口粮；临时请假也可以在卡片上点「今天休息」。
                  </p>
                </div>
                </template>

                <template v-else-if="editor.type === 'overtime-countdown'">
                  <div class="wg-countdown-form-preview">
                    <div class="wg-preview-head">
                      <span>今日下班倒计时</span>
                      <em>实时预览</em>
                    </div>
                    <div class="wg-countdown-form-value">
                      {{ countdownFormPreview ? countdownFormPreview.remainingText : '--:--:--' }}
                    </div>
                    <p class="wg-preview-note">
                      {{ countdownFormPreview && countdownFormPreview.status === 'after'
                        ? '今天已经下班，倒计时归零。'
                        : '距离下班时间，精确到秒。' }}
                    </p>
                  </div>

                  <label class="wg-field">
                    <span>关心通知文案</span>
                    <div class="wg-money-input">
                      <input
                        v-model="draft.careText"
                        type="text"
                        maxlength="60"
                        placeholder="小牛马,还在加班吗?辛苦啦~"
                        :disabled="editor.saving"
                        @input="editor.error = ''"
                      />
                    </div>
                  </label>

                  <label class="wg-field">
                    <span>自动上岛时间</span>
                    <div class="wg-days-input">
                      <span>下班前</span>
                      <input
                        v-model.number="draft.islandLeadMinutes"
                        type="number"
                        min="0"
                        :max="120"
                        step="1"
                        inputmode="numeric"
                        :disabled="editor.saving"
                        @input="editor.error = ''"
                      />
                      <span>分钟上岛（0 表示不自动）</span>
                    </div>
                  </label>

                  <div class="wg-preview">
                    <div class="wg-preview-head">
                      <span>自动上岛与加班关心</span>
                      <em>每天</em>
                    </div>
                    <p class="wg-preview-note">
                      下班前 {{ draft.islandLeadMinutes || 0 }} 分钟自动把牛马倒计时放到灵动岛；
                      倒计时归零（下班时间）后自动下岛；
                      下班 10 分钟后如果电脑仍在线（未锁屏、休眠、睡眠或长时间无操作），会弹出关心通知：
                      「{{ draft.careText || '小牛马,还在加班吗?辛苦啦~' }}」。
                    </p>
                  </div>
                </template>

                <p v-if="editor.error" class="wg-error">{{ editor.error }}</p>
              </div>

              <footer class="wg-modal-foot">
                <span class="wg-modal-tip">配置只保存在本机</span>
                <button class="wg-btn ghost" type="button" :disabled="editor.saving" @click="closeEditor">取消</button>
                <button class="wg-btn primary" type="submit" :disabled="editor.saving">
                  {{ editor.saving ? '保存中…' : (editor.mode === 'add' ? '保存并添加到看板' : '保存设置') }}
                </button>
              </footer>
            </form>
          </div>
        </Transition>

        <Transition name="wg-modal">
          <div v-if="removeAsk.open" class="wg-modal-layer" @click.self="closeRemoveAsk" @keydown.esc.stop.prevent="closeRemoveAsk">
            <div class="wg-confirm" role="dialog" aria-modal="true" aria-labelledby="wg-remove-title">
              <span class="wg-confirm-icon" v-html="icon('trash')"></span>
              <h2 id="wg-remove-title">移除{{ removeAsk.name || '小组件' }}？</h2>
              <p>看板上的配置会一起删除。之后仍可从组件仓库重新添加。</p>
              <div class="wg-confirm-actions">
                <button class="wg-btn ghost" type="button" @click="closeRemoveAsk">取消</button>
                <button class="wg-btn danger" type="button" :disabled="removeAsk.removing" @click="confirmRemove">
                  {{ removeAsk.removing ? '移除中…' : '移除组件' }}
                </button>
              </div>
            </div>
          </div>
        </Transition>

        <Transition name="wg-toast">
          <div v-if="toast" class="wg-toast">{{ toast }}</div>
        </Transition>
      </div>
    `,
    setup() {
      const tab = ref('board');
      const loading = ref(true);
      const widgets = ref([]);
      const appearanceMode = ref('system');
      // 系统主题变化不会改变 appearanceMode，单独用一个计数器触发 resolvedTheme 重算。
      const themeRevision = ref(0);
      const now = ref(Date.now());
      const toast = ref('');
      const maximized = ref(false);
      // 专注钟运行时状态：每秒由主进程广播。
      const focusState = ref({
        status: 'idle',
        remainingText: '00:00',
        progress: 0,
        todayMs: 0,
        todaySessions: 0,
        minutes: 25,
      });
      // 日历卡片的「桌面」按钮状态：桌面小窗是否正在显示。
      const calendarDesktopVisible = ref(false);
      const editor = reactive({
        open: false,
        mode: 'add',
        kind: 'builtin',
        type: 'salary-timer',
        id: '',
        fields: [],
        saving: false,
        error: '',
      });
      const draft = reactive(defaultDraft());
      const calendarCursor = reactive({
        year: new Date().getFullYear(),
        month: new Date().getMonth(),
      });
      const removeAsk = reactive({
        open: false,
        removing: false,
        id: '',
        name: '',
      });
      // 今日到岗微调：两个时间卡片共用一份编辑状态，保存时同时写两个组件。
      const clockAdjust = reactive({
        open: false,
        type: '',
        time: '',
        saving: false,
      });

      let ticker = 0;
      let toastTimer = 0;
      let unwatchSystem = null;
      let systemStateUnwatch = null;
      let networkStateUnwatch = null;
      let networkTrafficUnwatch = null;

      const catalog = ref([]);
      const pluginErrors = ref([]);
      const pluginInstalls = ref([]);
      const pluginRoot = ref('');
      const pluginsRev = ref(0);
      const repoFocusId = ref('');
      const pluginReloadKeys = reactive({});
      const restOptions = REST_OPTIONS;
      const maxFlexMinutes = salary ? salary.MAX_FLEX_MINUTES : 120;

      const catalogMap = computed(
        () => new Map(catalog.value.map((item) => [item.type, item]))
      );
      const builtinCatalog = computed(() =>
        catalog.value.filter((item) => item.source !== 'plugin')
      );
      const pluginCatalog = computed(() =>
        catalog.value.filter((item) => item.source === 'plugin')
      );
      // 在线安装的插件在「在线组件库」里管理；本地插件区只列手动放进目录的插件。
      const localPluginCatalog = computed(() =>
        pluginCatalog.value.filter((item) => !item.install)
      );
      const pluginWidgets = computed(() =>
        widgets.value.filter((widget) => !BUILTIN_TYPES.has(widget.type))
      );
      const boardTypes = computed(() => widgets.value.map((widget) => widget.type));
      const resolvedTheme = computed(() => {
        themeRevision.value;
        if (!window.MiTheme) return 'light';
        return window.MiTheme.resolve(appearanceMode.value);
      });
      const editorPluginDescription = computed(() => {
        const item = catalogMap.value.get(editor.type);
        if (!item) return '插件未加载，保存后可能无法生效。';
        return item.description || `v${item.version || '1.0.0'} · 本地插件`;
      });

      const quickAppsWidget = computed(
        () => widgets.value.find((widget) => widget.type === 'quick-apps') || null
      );
      const quickFolders = computed(() => {
        if (!quickAppsWidget.value || !window.MiQuickApps) return [];
        return window.MiQuickApps.sanitizeConfig(quickAppsWidget.value.config).folders;
      });
      const quickAppCount = computed(() =>
        window.MiQuickApps
          ? window.MiQuickApps.totalApps(quickAppsWidget.value && quickAppsWidget.value.config)
          : 0
      );
      const salaryWidget = computed(
        () => widgets.value.find((widget) => widget.type === 'salary-timer') || null
      );
      const countdownWidget = computed(
        () => widgets.value.find((widget) => widget.type === 'overtime-countdown') || null
      );
      const focusWidget = computed(
        () => widgets.value.find((widget) => widget.type === 'focus') || null
      );
      const systemState = ref(null);
      const systemWidget = computed(
        () => widgets.value.find((widget) => widget.type === 'system-monitor') || null
      );
      const networkState = ref(null);
      const networkWidget = computed(
        () => widgets.value.find((widget) => widget.type === 'network-proxy') || null
      );
      const networkSummary = computed(() => {
        const shared = window.MiNetworkGlance;
        if (shared) return shared.summarize(networkState.value);
        return {
          available: false,
          running: false,
          statusText: '未连接',
          modeText: '规则',
          group: '',
          node: '',
          delayText: '--',
          upText: '0 B/s',
          downText: '0 B/s',
          systemProxy: false,
          tun: false,
        };
      });
      const systemPrimary = computed(() => {
        const shared = window.MiSystemMonitor;
        const config = systemWidget.value && systemWidget.value.config;
        return shared ? shared.normalizePrimary(config && config.primary) : 'memory';
      });
      const systemPercent = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared ? shared.metricPercent(systemState.value, systemPrimary.value) : null;
      });
      const systemPercentText = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared ? shared.formatPercent(systemPercent.value) : '--';
      });
      const systemLevel = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared ? shared.levelForPercent(systemPercent.value) : 'idle';
      });
      const systemTicks = computed(() => {
        const count = 60;
        const percent = Number(systemPercent.value);
        const ready = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
        const active = Math.round((ready / 100) * count);
        return Array.from({ length: count }, (_, index) => ({
          index,
          angle: (index * 360) / count,
          active: index < active,
        }));
      });
      const systemMetricLabel = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared ? shared.metricLabel(systemPrimary.value) : '内存';
      });
      const systemNetwork = computed(() => window.MiSystemMonitor.formatNetwork(systemState.value?.network));
      const systemGpuText = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared.formatPercent(shared.metricPercent(systemState.value, 'gpu'));
      });
      const systemHint = computed(() => {
        if (systemPrimary.value === 'network') return '↑ 上传 · ↓ 下载 · 本机网络接口合计';
        if (systemPrimary.value === 'gpu') return '显示所有显卡中最忙引擎的占用率';
        return `圆环显示${systemMetricLabel.value}占用 · 数据只在本机读取`;
      });
      const systemMemoryText = computed(() => {
        const shared = window.MiSystemMonitor;
        const memory = systemState.value && systemState.value.memory;
        if (!shared || !memory) return '--';
        return `${shared.formatBytes(memory.used)} / ${shared.formatBytes(memory.total)}`;
      });
      const systemCpuText = computed(() => {
        const shared = window.MiSystemMonitor;
        const cpu = systemState.value && systemState.value.cpu;
        if (!shared || !cpu) return '--';
        return shared.formatPercent(cpu.percent);
      });
      const systemDiskText = computed(() => {
        const shared = window.MiSystemMonitor;
        const disk = systemState.value && systemState.value.disk;
        if (!shared || !disk) return '--';
        return `${shared.formatBytes(disk.used)} / ${shared.formatBytes(disk.total)}`;
      });
      const systemUptimeText = computed(() => {
        const shared = window.MiSystemMonitor;
        return shared ? shared.formatUptime(systemState.value && systemState.value.uptime) : '--';
      });
      const systemPrimaryOptions = computed(() =>
        window.MiSystemMonitor ? window.MiSystemMonitor.PRIMARY_METRICS : []
      );
      const focusActive = computed(() => Boolean(focusState.value && focusState.value.status !== 'idle'));
      const focusStatus = computed(() => (focusState.value ? focusState.value.status : 'idle'));
      const focusStatusLabel = computed(() => {
        if (focusState.value.status === 'running') return '专注中';
        if (focusState.value.status === 'paused') return '已暂停';
        return '未开始';
      });
      const focusHint = computed(() => {
        if (focusState.value.status === 'running') return '先做好这一件，其他事等会儿再说。';
        if (focusState.value.status === 'paused') return '暂停中，想继续随时点继续。';
        return '开始后小球安静下来，胶囊显示进度环与剩余时间。';
      });
      const focusProgressPercent = computed(() => {
        const value = Number(focusState.value.progress) || 0;
        return Math.round(Math.max(0, Math.min(1, value)) * 100);
      });
      const focusTodayText = computed(() => {
        const timer = window.MiFocusTimer;
        const ms = Number(focusState.value.todayMs) || 0;
        if (timer) return timer.formatMinutes(ms);
        return Math.round(ms / 60000) + ' 分钟';
      });
      const editorEyebrow = computed(() => {
        if (editor.kind === 'plugin') return 'WIDGET PLUGIN';
        if (editor.type === 'focus') return 'FOCUS TIMER';
        if (editor.type === 'system-monitor') return 'SYSTEM MONITOR';
        if (editor.type === 'overtime-countdown') return 'COW HORSE COUNTDOWN';
        return 'SALARY TIMER';
      });

      const salaryMetrics = computed(() => {
        if (!salaryWidget.value) return null;
        return salary.computeMetrics(
          salaryWidget.value.config,
          new Date(now.value),
          salaryWidget.value.flexClockAt
        );
      });

      // 卡片标题优先显示今天的实际上下班时间；有弹性记录时会看到 09:21–18:21。
      const salaryRangeText = computed(() => {
        if (!salaryMetrics.value) return '';
        const metrics = salaryMetrics.value;
        // 休息日不展示顺延后的时间，避免看起来像还要上班。
        if (metrics.status === 'rest') {
          return `${metrics.config.workStart} – ${metrics.config.workEnd}`;
        }
        return `${metrics.startText} – ${metrics.endText}`;
      });

      const countdownMetrics = computed(() => {
        if (!countdownWidget.value || !overtime) return null;
        return overtime.countdownMetrics(
          countdownWidget.value.config,
          new Date(now.value),
          countdownWidget.value.flexClockAt
        );
      });

      const countdownRangeText = computed(() => {
        if (!countdownMetrics.value) return '';
        return `${countdownMetrics.value.startText} – ${countdownMetrics.value.endText}`;
      });

      const countdownStatusLabel = computed(() => {
        if (!countdownMetrics.value) return '';
        if (countdownMetrics.value.status === 'before') return '还没上班';
        if (countdownMetrics.value.status === 'after') return '已下班';
        return '搬砖中';
      });

      const countdownStatusHint = computed(() => {
        if (!countdownMetrics.value) return '';
        const metrics = countdownMetrics.value;
        const flex = metrics.flex;
        if (metrics.status === 'before') {
          const windowText =
            flex && flex.enabled ? ` 弹性窗口 ${flex.windowStart} – ${flex.windowEnd}。` : '';
          return `${metrics.startText} 上班，距离下班还有 ${metrics.remainingText}。${windowText}`;
        }
        if (metrics.status === 'after') {
          return '今天已经下班，倒计时归零。';
        }
        const flexText =
          flex && flex.enabled && flex.shiftedMinutes > 0
            ? flex.capped
              ? `已过弹性窗口，按 ${metrics.startText} 起算，${metrics.endText} 下班。`
              : `今天 ${metrics.startText} 到岗，${metrics.endText} 下班。`
            : '';
        return `${flexText}距离下班还早，先摸一会儿鱼。`;
      });

      const countdownProgressPercent = computed(() => {
        if (!countdownMetrics.value) return 0;
        return Math.round(countdownMetrics.value.progress * 100);
      });

      const countdownIslandLabel = computed(() => {
        if (!countdownWidget.value) return '';
        const lead = Number(countdownWidget.value.config.islandLeadMinutes) || 0;
        return lead > 0 ? `下班前 ${lead} 分钟自动上岛` : '未开启自动上岛';
      });

      const countdownFormPreview = computed(() => {
        if (!overtime) return null;
        const config = overtime.sanitizeConfig({
          workStart: draft.workStart,
          workEnd: draft.workEnd,
          flexMinutes: draft.flexMinutes,
          careText: draft.careText,
          islandLeadMinutes: draft.islandLeadMinutes,
        });
        // 编辑已有组件时，预览也带上当天已记录的弹性到岗时刻。
        const clockAt =
          editor.id && countdownWidget.value ? countdownWidget.value.flexClockAt : null;
        return overtime.countdownMetrics(config, new Date(now.value), clockAt);
      });

      // 当前微调面板对应组件的弹性窗口文案；未开弹性时为空。
      const clockAdjustWindow = computed(() => {
        const widget =
          clockAdjust.type === 'salary-timer'
            ? salaryWidget.value
            : clockAdjust.type === 'overtime-countdown'
              ? countdownWidget.value
              : null;
        if (!widget || !salary) return '';
        const window = salary.windowFromWork(salary.normalizeWorkSettings(widget.config));
        return window.enabled ? `${window.start} – ${window.end}` : '';
      });

      const progressPercent = computed(() => {
        if (!salaryMetrics.value) return 0;
        return Math.round(salaryMetrics.value.dayProgress * 100);
      });

      const progressFootText = computed(() => {
        if (!salaryMetrics.value) return '';
        const metrics = salaryMetrics.value;
        if (metrics.todayOff) return '今天休息，不累计';
        if (metrics.status === 'rest') {
          return metrics.isWeekendRest ? '周末休息，不累计' : '安排休息，不累计';
        }
        if (metrics.status === 'before') return '还没到上班时间';
        if (metrics.status === 'after') return '今日已下班';
        return `${formatDuration(metrics.remainingSeconds)} 后下班`;
      });

      const monthLabel = computed(() => {
        const date = new Date(now.value);
        return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`;
      });

      const statusLabel = computed(() => {
        if (!salaryMetrics.value) return '';
        switch (salaryMetrics.value.status) {
          case 'working':
            return '搬砖中';
          case 'after':
            return '今日收工';
          case 'before':
            return '还没开工';
          default:
            return salaryMetrics.value.todayOff ? '今天休息' : '休息日';
        }
      });

      const statusHint = computed(() => {
        if (!salaryMetrics.value) return '';
        const metrics = salaryMetrics.value;
        const flex = metrics.flex;
        const shifted = Boolean(flex && flex.enabled && flex.shiftedMinutes > 0);
        if (metrics.status === 'working') {
          if (shifted) {
            const capText = flex.capped
              ? `已过弹性窗口，按 ${metrics.startText} 起算`
              : `今天 ${metrics.startText} 弹性到岗`;
            return `${capText}，${metrics.endText} 收工；距离下班还有 ${salary.formatDuration(metrics.remainingSeconds)}。`;
          }
          if (flex && flex.enabled) {
            return `弹性窗口 ${flex.windowStart} – ${flex.windowEnd}；距离下班还有 ${salary.formatDuration(metrics.remainingSeconds)}。`;
          }
          return `距离下班还有 ${salary.formatDuration(metrics.remainingSeconds)}，慢慢赚。`;
        }
        if (metrics.status === 'after') {
          if (shifted) {
            const capText = flex.capped
              ? `已过弹性窗口，按 ${metrics.startText} 起算`
              : `今天 ${metrics.startText} 上班`;
            return `${capText}、${metrics.endText} 下班，口粮已全部到账，共 ¥${formatNumber(metrics.todayEarned, 4)}。`;
          }
          return `今天的口粮已全部到账，共 ¥${formatNumber(metrics.todayEarned, 4)}。`;
        }
        if (metrics.status === 'before') {
          if (flex && flex.enabled) {
            return `${metrics.config.workStart} – ${flex.windowEnd} 弹性到岗；唤醒电脑 / 解锁屏幕 / 打开 miMoon 后按实际时间顺延。今天满勤 ¥${formatNumber(metrics.perDay, 2)}。`;
          }
          return `${metrics.config.workStart} 开工，今天满勤 ¥${formatNumber(metrics.perDay, 2)}。`;
        }
        if (metrics.todayOff) {
          return '今天已标记休息，口粮暂停累计，安心休息。';
        }
        return metrics.isWeekendRest
          ? '今天是周末，不累计口粮，好好休息。'
          : '今天安排了休息，不累计口粮，好好休息。';
      });

      const formPreview = computed(() => salary.preview(buildDraftConfig(), new Date(now.value)));

      // 设置表单里的弹性窗口预览；时间非法时由共享清洗回退到默认时段。
      const draftFlexWindow = computed(() =>
        salary.flexWindow({
          workStart: draft.workStart,
          workEnd: draft.workEnd,
          flexMinutes: draft.flexMinutes,
        })
      );

      const todayKey = computed(() => salary.dateKey(new Date(now.value)));

      const calendarTitle = computed(
        () => `${calendarCursor.year} 年 ${calendarCursor.month + 1} 月`
      );

      // 日历按周一开头生成；固定休息星期与额外休息日分开标记。
      const calendarCells = computed(() => {
        const first = new Date(calendarCursor.year, calendarCursor.month, 1);
        const offset = (first.getDay() + 6) % 7;
        const total = salary.daysInMonth(first);
        const weeklySet = new Set(draft.restWeekdays);
        const dateSet = new Set(draft.restDates);
        const cells = [];
        for (let index = 0; index < offset; index += 1) {
          cells.push({ key: `blank-start-${index}`, blank: true });
        }
        for (let day = 1; day <= total; day += 1) {
          const date = new Date(calendarCursor.year, calendarCursor.month, day);
          const key = salary.dateKey(date);
          cells.push({
            key,
            day,
            weekday: date.getDay(),
            weekly: weeklySet.has(date.getDay()),
            selected: dateSet.has(key),
            today: key === todayKey.value,
          });
        }
        while (cells.length % 7 !== 0) {
          cells.push({ key: `blank-end-${cells.length}`, blank: true });
        }
        return cells;
      });

      const calendarRestCount = computed(
        () =>
          calendarCells.value.filter((cell) => !cell.blank && (cell.weekly || cell.selected))
            .length
      );

      const weekdaySummary = computed(() => {
        if (!draft.restWeekdays.length) return '每天都上班';
        const labels = WEEKDAY_OPTIONS.filter((option) =>
          draft.restWeekdays.includes(option.value)
        ).map((option) => option.label);
        return labels.join('、');
      });

      const icon = (name) => icons[name] || '';

      function restModeLabel(mode) {
        return salary.REST_MODE_LABELS[mode] || '双休';
      }

      function formatDuration(seconds) {
        return salary.formatDuration(seconds);
      }

      // 把口粮计时器表单字段转成完整配置；编辑时保留已有的临时休息日。
      function buildDraftConfig(offDates) {
        const existing = salaryWidget.value ? salaryWidget.value.config : null;
        return salary.sanitizeConfig({
          workStart: draft.workStart,
          workEnd: draft.workEnd,
          flexMinutes: draft.flexMinutes,
          salary: draft.salary,
          restMode: draft.restMode,
          restWeekdays: draft.restWeekdays,
          restDates: draft.restDates,
          offDates: offDates || (existing ? existing.offDates : []),
        });
      }

      // 把牛马倒计时表单字段转成配置。
      function buildCountdownConfig() {
        return overtime.sanitizeConfig({
          workStart: draft.workStart,
          workEnd: draft.workEnd,
          flexMinutes: draft.flexMinutes,
          careText: draft.careText,
          islandLeadMinutes: draft.islandLeadMinutes,
        });
      }

      function applyAppearance() {
        if (window.MiTheme) window.MiTheme.apply(appearanceMode.value);
      }

      function applySnapshot(snapshot) {
        if (!snapshot) return;
        widgets.value = Array.isArray(snapshot.widgets) ? snapshot.widgets : [];
        catalog.value = Array.isArray(snapshot.catalog) ? snapshot.catalog : [];
        pluginErrors.value = Array.isArray(snapshot.pluginErrors) ? snapshot.pluginErrors : [];
        pluginInstalls.value = Array.isArray(snapshot.pluginInstalls) ? snapshot.pluginInstalls : [];
        pluginRoot.value = String(snapshot.pluginRoot || '');
        pluginsRev.value = Number(snapshot.pluginsRev) || 0;
        if (snapshot.network !== undefined) networkState.value = snapshot.network || null;
        calendarDesktopVisible.value = Boolean(
          snapshot.calendarDesktop && snapshot.calendarDesktop.visible
        );
        if (
          snapshot.appearance &&
          ['light', 'dark', 'system'].includes(snapshot.appearance.mode)
        ) {
          appearanceMode.value = snapshot.appearance.mode;
        }
        applyAppearance();
      }

      function switchTab(next) {
        if (next !== 'board' && next !== 'library') return;
        tab.value = next;
      }

      function quickFolderLayout(folder) {
        if (!window.MiQuickApps) return { big: [], overflow: [], hidden: 0 };
        return window.MiQuickApps.slotLayout(folder);
      }

      function quickFolderPreview(folder) {
        const layout = quickFolderLayout(folder);
        return [...layout.big, ...layout.overflow].slice(0, 6);
      }

      function quickFolderHidden(folder) {
        return Math.max(0, (folder && folder.apps ? folder.apps.length : 0) - quickFolderPreview(folder).length);
      }

      function quickAppTitle(app) {
        return window.MiQuickApps ? window.MiQuickApps.appLabel(app) : (app && app.name) || '应用';
      }

      function quickAppInitial(name) {
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackText(name)
          : String(name || '?').trim().slice(0, 1);
      }

      function quickAppIconStyle(app) {
        if (app && app.background) return { background: app.background, color: '#fff' };
        return window.MiAppIcon
          ? window.MiAppIcon.fallbackStyle(quickAppTitle(app), app && app.path)
          : {};
      }

      async function openQuickAppFromBoard(app) {
        if (!quickAppsWidget.value || !app) return;
        const result = await api.openQuickApp(quickAppsWidget.value.id, app.id);
        if (result && result.ok === false) showToast(result.error || '应用打开失败');
      }

      async function openQuickAppsConfig(id) {
        const result = await api.openQuickAppsConfig(id);
        if (result && result.ok === false) showToast('打开快捷应用设置失败');
      }

      // 快捷应用没有通用配置表单，直接建空目录并打开专属设置窗口。
      async function createQuickAppsWidget() {
        try {
          const result = await api.addWidget({
            type: 'quick-apps',
            config: window.MiQuickApps ? window.MiQuickApps.defaultConfig() : { folders: [] },
          });
          if (!result || result.error) {
            showToast('添加快捷应用失败');
            return;
          }
          applySnapshot(result);
          const widget = result.widget;
          if (widget) await openQuickAppsConfig(widget.id);
        } catch (error) {
          showToast('添加快捷应用失败');
        }
      }

      // 网络代理没有可编辑项，直接添加并在看板展示实时摘要，需要时由用户手动上岛。
      async function createNetworkWidget() {
        try {
          const result = await api.addWidget({ type: 'network-proxy', config: {} });
          if (!result || result.error) {
            showToast('添加网络代理失败');
            return;
          }
          applySnapshot(result);
          tab.value = 'board';
        } catch (error) {
          showToast('添加网络代理失败');
        }
      }

      function startAddWidget(type) {
        if (type === 'quick-apps') {
          createQuickAppsWidget();
          return;
        }
        if (type === 'network-proxy') {
          createNetworkWidget();
          return;
        }
        openAddEditor(type);
      }

      function isAdded(type) {
        return widgets.value.some((widget) => widget.type === type);
      }

      function widgetForType(type) {
        return widgets.value.find((widget) => widget.type === type) || null;
      }

      function isBuiltinType(type) {
        return BUILTIN_TYPES.has(type);
      }

      function widgetSummary(widget) {
        if (!widget) return '';
        if (widget.plugin) return `v${widget.plugin.version} · ${pluginSurfaceText(widget.plugin)}`;
        if (widget.missing) return '插件缺失，配置仍保留';
        if (widget.type === 'system-monitor') {
          const shared = window.MiSystemMonitor;
          const primary = shared ? shared.normalizePrimary(widget.config.primary) : 'memory';
          return `主指标 ${shared ? shared.metricLabel(primary) : '内存'} · 每 5 秒刷新`;
        }
        if (widget.type === 'network-proxy') return '当前节点 · 延迟 · 实时网速';
        if (widget.type === 'focus') {
          return `每轮 ${widget.config.minutes} 分钟 · ${
            widget.config.autoIsland !== false ? '自动上岛' : '手动上岛'
          }`;
        }
        if (widget.type === 'overtime-countdown') {
          return `${widget.config.workStart} – ${widget.config.workEnd} · ${
            widget.config.islandLeadMinutes > 0
              ? `下班前 ${widget.config.islandLeadMinutes} 分钟上岛`
              : '手动上岛'
          }${flexSuffix(widget.config)}`;
        }
        return `${widget.config.workStart} – ${widget.config.workEnd} · ${restModeLabel(
          widget.config.restMode
        )}${flexSuffix(widget.config)}`;
      }

      // 专注钟状态由主进程广播，页面只做展示与按钮。
      function applyFocusState(next) {
        if (next && typeof next === 'object') focusState.value = next;
      }

      async function startFocus() {
        const result = await api.startFocus();
        if (result && result.state) applyFocusState(result.state);
      }

      async function toggleFocusPause() {
        const result =
          focusState.value.status === 'running' ? await api.pauseFocus() : await api.resumeFocus();
        if (result && result.state) applyFocusState(result.state);
      }

      async function stopFocus() {
        const result = await api.stopFocus();
        if (result && result.state) applyFocusState(result.state);
      }

      function showToast(text) {
        toast.value = text;
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => {
          toast.value = '';
        }, 2600);
      }

      function resetCalendarCursor() {
        const current = new Date(now.value);
        calendarCursor.year = current.getFullYear();
        calendarCursor.month = current.getMonth();
      }

      function openAddEditor(type = 'salary-timer') {
        const definition = catalogMap.value.get(type);
        if (!definition) return;
        const isPlugin = definition.source === 'plugin';
        if (!isPlugin) {
          const kind = ['overtime-countdown', 'focus', 'system-monitor'].includes(type)
            ? type
            : 'salary-timer';
          if (isAdded(kind)) {
            switchTab('board');
            return;
          }
          Object.assign(draft, defaultDraft());
          resetCalendarCursor();
          editor.open = true;
          editor.mode = 'add';
          editor.kind = 'builtin';
          editor.fields = [];
          editor.type = kind;
          editor.id = '';
          editor.saving = false;
          editor.error = '';
          return;
        }
        if (definition.multiInstance !== true && isAdded(type)) {
          switchTab('board');
          return;
        }
        Object.assign(draft, defaultDraft());
        draft.pluginConfig = pluginDefaultConfig(definition.configFields);
        editor.open = true;
        editor.mode = 'add';
        editor.kind = 'plugin';
        editor.fields = definition.configFields || [];
        editor.type = type;
        editor.id = '';
        editor.saving = false;
        editor.error = '';
      }

      // 打开独立日历窗口：日历不是看板组件，只借用组件仓库作为入口。
      function openCalendar() {
        if (api && api.openCalendar) api.openCalendar();
      }

      // 显示 / 隐藏桌面日历小窗；状态由主进程广播回来后刷新。
      function toggleCalendarDesktop() {
        if (api && api.toggleCalendarDesktop) api.toggleCalendarDesktop();
      }

      function openEditEditor(widget) {
        const target = widget || salaryWidget.value;
        if (!target) return;
        if (!isBuiltinType(target.type)) {
          const definition =
            target.plugin || catalogMap.value.get(target.type) || null;
          const fields = definition && definition.configFields ? definition.configFields : [];
          if (!fields.length) return;
          Object.assign(draft, defaultDraft());
          draft.pluginConfig = {
            ...pluginDefaultConfig(fields),
            ...(target.config && typeof target.config === 'object' ? target.config : {}),
          };
          editor.open = true;
          editor.mode = 'edit';
          editor.kind = 'plugin';
          editor.fields = fields;
          editor.type = target.type;
          editor.id = target.id;
          editor.saving = false;
          editor.error = '';
          return;
        }
        const config = target.config;
        Object.assign(draft, defaultDraft());
        resetCalendarCursor();
        if (target.type === 'focus') {
          draft.focusMinutes = config.minutes;
          draft.focusAutoIsland = config.autoIsland !== false;
        } else if (target.type === 'system-monitor') {
          draft.systemPrimary = config.primary || 'memory';
        } else {
          draft.workStart = config.workStart;
          draft.workEnd = config.workEnd;
          draft.flexMinutes = Number(config.flexMinutes) || 0;
          if (target.type === 'overtime-countdown') {
            draft.careText = config.careText;
            draft.islandLeadMinutes = config.islandLeadMinutes;
          } else {
            draft.salary = config.salary;
            draft.restMode = config.restMode;
            draft.restWeekdays = [...(config.restWeekdays || [])];
            draft.restDates = [...(config.restDates || [])];
          }
        }
        editor.open = true;
        editor.mode = 'edit';
        editor.kind = 'builtin';
        editor.fields = [];
        editor.type = target.type;
        editor.id = target.id;
        editor.saving = false;
        editor.error = '';
      }

      // 切换每周固定休息星期；至少保留一天工作日。
      function toggleRestWeekday(day) {
        const selected = draft.restWeekdays.includes(day);
        if (selected) {
          draft.restWeekdays = draft.restWeekdays.filter((value) => value !== day);
        } else {
          if (draft.restWeekdays.length >= 6) {
            editor.error = '至少保留一天工作日，不能把七天都设为休息';
            return;
          }
          draft.restWeekdays = [...draft.restWeekdays, day].sort((a, b) => a - b);
        }
        editor.error = '';
      }

      // 在日历上切换某个具体日期的额外休息。
      function toggleRestDate(cell) {
        if (!cell || cell.blank || cell.weekly) return;
        if (draft.restDates.includes(cell.key)) {
          draft.restDates = draft.restDates.filter((key) => key !== cell.key);
        } else {
          draft.restDates = [...draft.restDates, cell.key].sort();
        }
        editor.error = '';
      }

      function shiftCalendarMonth(delta) {
        const next = new Date(calendarCursor.year, calendarCursor.month + delta, 1);
        calendarCursor.year = next.getFullYear();
        calendarCursor.month = next.getMonth();
      }

      function clearRestDates() {
        draft.restDates = [];
        editor.error = '';
      }

      function closeEditor() {
        if (editor.saving) return;
        editor.open = false;
        editor.error = '';
      }

      function widgetTypeName(type) {
        const item = catalogMap.value.get(type);
        if (item && item.name) return item.name;
        if (type === 'overtime-countdown') return '牛马倒计时';
        if (type === 'focus') return '专注钟';
        if (type === 'system-monitor') return '系统监控';
        if (type === 'salary-timer') return '口粮计时器';
        return type;
      }

      // 系统监控只需要选岛上的主指标。
      function buildSystemConfig() {
        const shared = window.MiSystemMonitor;
        return {
          primary: shared ? shared.normalizePrimary(draft.systemPrimary) : 'memory',
        };
      }

      // 校验表单；返回错误文案或空字符串。
      function validateDraft() {
        if (editor.kind === 'plugin') {
          return helpers.validatePluginDraft(editor.fields, draft.pluginConfig);
        }
        if (editor.type === 'focus') {
          const minutes = Number(draft.focusMinutes);
          if (!Number.isFinite(minutes) || minutes < 5 || minutes > 120) {
            return '每轮时长需要在 5 – 120 分钟之间';
          }
          return '';
        }
        if (editor.type === 'system-monitor') {
          const shared = window.MiSystemMonitor;
          const ids = shared ? shared.PRIMARY_IDS : ['memory'];
          if (!ids.includes(draft.systemPrimary)) return '请选择岛上的主指标';
          return '';
        }

        const start = salary.parseClock(draft.workStart);
        const end = salary.parseClock(draft.workEnd);
        if (start == null) return '请选择上班时间';
        if (end == null) return '请选择下班时间';
        if (start >= end) return '下班时间需要晚于上班时间';

        const flex = Number(draft.flexMinutes);
        if (!Number.isFinite(flex) || flex < 0 || flex > salary.MAX_FLEX_MINUTES) {
          return `弹性时间需要在 0 – ${salary.MAX_FLEX_MINUTES} 分钟之间`;
        }
        if (flex >= end - start) return '弹性时间需要小于每日工作时长';

        if (editor.type === 'overtime-countdown') {
          if (!String(draft.careText || '').trim()) return '请填写关心通知文案';
          const lead = Number(draft.islandLeadMinutes);
          if (!Number.isFinite(lead) || lead < 0 || lead > overtime.MAX_LEAD_MINUTES) {
            return `自动上岛时间需要在 0 – ${overtime.MAX_LEAD_MINUTES} 分钟之间`;
          }
          return '';
        }

        const amount = Number(draft.salary);
        if (!Number.isFinite(amount) || amount <= 0) return '每月薪资需要大于 0';
        if (amount > salary.MAX_SALARY) return '每月薪资超出可填写范围';
        if (draft.restMode === 'custom' && draft.restWeekdays.length >= 7) {
          return '至少保留一天工作日，不能把七天都设为休息';
        }
        return '';
      }

      async function saveEditor() {
        if (editor.saving) return;
        const error = validateDraft();
        if (error) {
          editor.error = error;
          return;
        }
        editor.saving = true;
        editor.error = '';
        try {
          const type = editor.type;
          const name = widgetTypeName(type);
          const config =
            editor.kind === 'plugin'
              ? helpers.buildPluginConfig(editor.fields, draft.pluginConfig)
              : type === 'focus'
                ? helpers.buildFocusConfig(draft)
                : type === 'system-monitor'
                  ? buildSystemConfig()
                  : type === 'overtime-countdown'
                    ? buildCountdownConfig()
                    : buildDraftConfig();
          const result =
            editor.mode === 'add'
              ? await api.addWidget({ type, config })
              : await api.updateWidget(editor.id, config);
          if (!result || result.error) {
            if (result && result.error === 'exists') {
              editor.error = `${name}已经在看板中了`;
            } else if (result && result.error === 'limit') {
              editor.error = '看板最多放 20 个小组件，先移除一个再添加';
            } else if (result && result.error === 'type') {
              editor.error = '插件已失效，请到「组件仓库 → 我的插件」重新扫描';
            } else if (result && result.error === 'config') {
              editor.error = '配置不合法，请检查填写内容';
            } else {
              editor.error = '保存失败，请稍后重试';
            }
            return;
          }
          applySnapshot(result);
          editor.open = false;
          tab.value = 'board';
          showToast(
            editor.mode === 'add'
              ? `${name}已添加到看板`
              : `${name}设置已保存`
          );
        } catch (errorValue) {
          console.error('save widget failed', errorValue);
          editor.error = '保存失败，请稍后重试';
        } finally {
          editor.saving = false;
        }
      }

      function openRemoveAsk(widget) {
        const target = widget || salaryWidget.value;
        if (!target) return;
        removeAsk.open = true;
        removeAsk.removing = false;
        removeAsk.id = target.id;
        removeAsk.name = widgetTypeName(target.type);
      }

      function closeRemoveAsk() {
        if (removeAsk.removing) return;
        removeAsk.open = false;
        removeAsk.id = '';
        removeAsk.name = '';
      }

      async function confirmRemove() {
        if (!removeAsk.id || removeAsk.removing) return;
        removeAsk.removing = true;
        const name = removeAsk.name || '小组件';
        try {
          const result = await api.removeWidget(removeAsk.id);
          if (!result || result.error) {
            closeRemoveAsk();
            showToast('移除失败，请稍后重试');
            return;
          }
          applySnapshot(result);
          removeAsk.open = false;
          removeAsk.id = '';
          removeAsk.name = '';
          showToast(`${name}已从看板移除`);
        } catch (error) {
          console.error('remove widget failed', error);
          showToast('移除失败，请稍后重试');
        } finally {
          removeAsk.removing = false;
        }
      }

      // 把指定小组件放上灵动岛 / 从灵动岛移除。
      async function toggleIsland(widget) {
        const target = widget || salaryWidget.value;
        if (!target) return;
        const next = !target.onIsland;
        const name = widgetTypeName(target.type);
        try {
          const result = await api.setWidgetIsland(target.id, next);
          if (!result || result.error) {
            if (result && result.error === 'island-disabled') {
              showToast('灵动岛总开关已关闭，请先在「设置 → 灵动岛」开启');
            } else {
              showToast('操作失败，请稍后重试');
            }
            return;
          }
          applySnapshot(result);
          showToast(next ? `${name}已上岛` : `${name}已从灵动岛移除`);
        } catch (error) {
          console.error('toggle island failed', error);
          showToast('操作失败，请稍后重试');
        }
      }

      // 把插件实例放上屏幕 / 从屏幕移除。
      async function toggleScreen(widget) {
        const target = widget || salaryWidget.value;
        if (!target) return;
        const next = !target.onScreen;
        const name = widgetTypeName(target.type);
        try {
          const result = await api.setWidgetScreen(target.id, next);
          if (!result || result.error) {
            if (result && result.error === 'surface') {
              showToast('这个插件没有声明上屏视图');
            } else {
              showToast('操作失败，请稍后重试');
            }
            return;
          }
          applySnapshot(result);
          showToast(next ? `${name}已上屏` : `${name}已从桌面移除`);
        } catch (error) {
          console.error('toggle widget screen failed', error);
          showToast('操作失败，请稍后重试');
        }
      }

      // 重载单个插件 iframe，适合改完 HTML/JS 但注册表 rev 还没变化时手动刷新。
      function reloadPluginWidget(widget) {
        if (!widget) return;
        pluginReloadKeys[widget.id] = (pluginReloadKeys[widget.id] || 0) + 1;
      }

      async function openPluginFolder() {
        try {
          const result = await api.openWidgetPluginFolder();
          if (!result || !result.ok) showToast('打开插件目录失败');
        } catch (error) {
          console.error('open widget plugin folder failed', error);
          showToast('打开插件目录失败');
        }
      }

      async function reloadPlugins() {
        try {
          const result = await api.reloadWidgetPlugins();
          if (!result || result.error) {
            showToast('重新扫描失败');
            return;
          }
          applySnapshot(result);
          showToast(`插件已重新扫描（${pluginCatalog.value.length} 个可用）`);
        } catch (error) {
          console.error('reload widget plugins failed', error);
          showToast('重新扫描失败');
        }
      }

      async function createSamplePlugin() {
        try {
          const result = await api.createSampleWidgetPlugin();
          if (!result) return;
          applySnapshot(result);
          const sample = result.sample || {};
          if (sample.ok) {
            showToast('示例插件已创建，可在插件目录中修改');
          } else if (sample.error === 'exists') {
            showToast('示例插件已存在，可直接编辑 hello-widget');
          } else {
            showToast('创建示例插件失败');
          }
        } catch (error) {
          console.error('create sample widget plugin failed', error);
          showToast('创建示例插件失败');
        }
      }

      // 在线组件库变更后重新读一次看板快照，让安装/删除即时反映到卡片。
      async function refreshWidgetSnapshot() {
        try {
          applySnapshot(await api.getWidgets());
        } catch (error) {
          console.error('refresh widgets after repo change failed', error);
        }
      }

      // 看板缺失卡片 → 组件仓库并聚焦到这个插件 id。
      function openRepoForPlugin(type) {
        repoFocusId.value = String(type || '');
        switchTab('library');
      }

      function onRepoAdd(type) {
        startAddWidget(type);
      }

      // 打开今日到岗微调：默认填入当前已解析的上班时间（如 09:21）。
      function openClockAdjust(type) {
        const target = type === 'salary-timer' ? salaryWidget.value : countdownWidget.value;
        const metrics = type === 'salary-timer' ? salaryMetrics.value : countdownMetrics.value;
        if (!target || !metrics) return;
        if (!(Number(target.config.flexMinutes) > 0)) {
          showToast('先在设置里把弹性时间设为大于 0 分钟，再微调今日到岗');
          return;
        }
        clockAdjust.open = true;
        clockAdjust.type = type;
        clockAdjust.time = metrics.startText;
        clockAdjust.saving = false;
      }

      function closeClockAdjust() {
        if (clockAdjust.saving) return;
        clockAdjust.open = false;
        clockAdjust.type = '';
      }

      // 保存今日到岗：两个时间组件写同一时刻，主进程按各自弹性窗口封顶显示。
      async function saveClockAdjust() {
        if (!clockAdjust.open || clockAdjust.saving) return;
        const match = /^(\d{1,2}):(\d{2})$/.exec(String(clockAdjust.time || '').trim());
        if (!match) {
          showToast('请选择到岗时间');
          return;
        }
        const hours = Number(match[1]);
        const minutes = Number(match[2]);
        if (hours > 23 || minutes > 59) {
          showToast('到岗时间不合法');
          return;
        }
        const type = clockAdjust.type;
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
        try {
          const result = await api.setWorkClock({ at });
          if (!result || result.ok === false) {
            showToast(
              result && result.error === 'flex'
                ? '两个时间组件都未开启弹性到岗'
                : result && result.error === 'day'
                  ? '只能微调今天的到岗时间'
                  : '保存失败，请稍后重试'
            );
            return;
          }
          applySnapshot(result);
          clockAdjust.open = false;
          clockAdjust.type = '';
          const total = [salaryWidget.value, countdownWidget.value].filter(Boolean).length;
          const written = result.workClock ? Number(result.workClock.written) : total;
          const expected = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
          const resolved = type === 'salary-timer' ? salaryMetrics.value : countdownMetrics.value;
          if (written < total) {
            showToast('已保存；另一个组件今天休息或未开启弹性到岗');
          } else if (resolved && resolved.startText !== expected) {
            // 选的时刻早于上班时间或超出弹性窗口时，模型会夹取，提示用户实际生效的时间。
            showToast(`已保存；实际按 ${resolved.startText} 计算`);
          } else {
            showToast('今日到岗时间已同步');
          }
        } catch (error) {
          console.error('save work clock failed', error);
          showToast('保存失败，请稍后重试');
        } finally {
          clockAdjust.saving = false;
        }
      }

      // 标记/取消今天的休息日，并立即写入本地数据库。
      async function toggleTodayOff() {
        if (!salaryWidget.value) return;
        // 转成普通对象，避免把 Vue 的响应式 Proxy 交给 IPC 序列化。
        const config = salary.sanitizeConfig(salaryWidget.value.config);
        const today = salary.dateKey(new Date());
        const exists = config.offDates.includes(today);
        const offDates = exists
          ? config.offDates.filter((key) => key !== today)
          : [...config.offDates, today].slice(-180);
        try {
          const result = await api.updateWidget(salaryWidget.value.id, {
            ...config,
            offDates,
          });
          if (result && !result.error) {
            applySnapshot(result);
            showToast(exists ? '已恢复今天的口粮计时' : '今天已标记休息');
          } else {
            showToast('更新失败，请稍后重试');
          }
        } catch (error) {
          console.error('toggle off day failed', error);
          showToast('更新失败，请稍后重试');
        }
      }

      function minimizeWindow() {
        api.minimizeWidgets();
      }

      function toggleMaximize() {
        api.toggleWidgetsMaximize();
      }

      function closeWindow() {
        api.closeWidgets();
      }

      function onWindowKeydown(event) {
        if (event.key !== 'Escape') return;
        if (editor.open) {
          closeEditor();
          return;
        }
        if (clockAdjust.open) {
          closeClockAdjust();
          return;
        }
        if (removeAsk.open) closeRemoveAsk();
      }

      onMounted(async () => {
        try {
          applySnapshot(await api.getWidgets());
        } catch (error) {
          console.error('load widgets failed', error);
        } finally {
          loading.value = false;
        }

        try {
          applyFocusState(await api.getFocus());
        } catch (error) {
          console.error('load focus state failed', error);
        }
        api.onFocusState((next) => applyFocusState(next));

        try {
          systemState.value = await api.getSystemState();
        } catch (error) {
          console.error('load system state failed', error);
        }
        const unwatchSystemState = api.onSystemState((next) => {
          systemState.value = next || null;
        });
        if (typeof unwatchSystemState === 'function') {
          systemStateUnwatch = unwatchSystemState;
        }
        const unwatchNetworkState = api.onNetworkState((next) => {
          networkState.value = next || null;
        });
        if (typeof unwatchNetworkState === 'function') {
          networkStateUnwatch = unwatchNetworkState;
        }
        const unwatchNetworkTraffic = api.onNetworkTraffic((next) => {
          if (networkState.value && window.MiNetworkGlance) {
            networkState.value = window.MiNetworkGlance.mergeTraffic(networkState.value, next);
          }
        });
        if (typeof unwatchNetworkTraffic === 'function') {
          networkTrafficUnwatch = unwatchNetworkTraffic;
        }

        try {
          const windowState = await api.getWidgetsWindowState();
          maximized.value = Boolean(windowState && windowState.maximized);
        } catch {}
        api.onWidgetsWindowState((next) => {
          maximized.value = Boolean(next && next.maximized);
        });
        api.onWidgetsChanged((snapshot) => {
          applySnapshot(snapshot);
        });
        api.onWidgetsAppearance((payload) => {
          if (
            payload &&
            payload.appearance &&
            ['light', 'dark', 'system'].includes(payload.appearance.mode)
          ) {
            appearanceMode.value = payload.appearance.mode;
            applyAppearance();
          }
        });
        if (window.MiTheme) {
          unwatchSystem = window.MiTheme.onSystemChange(() => {
            if (appearanceMode.value === 'system') {
              themeRevision.value += 1;
              applyAppearance();
            }
          });
        }

        ticker = window.setInterval(() => {
          now.value = Date.now();
        }, 250);
        window.addEventListener('keydown', onWindowKeydown);
      });

      onBeforeUnmount(() => {
        window.clearInterval(ticker);
        window.clearTimeout(toastTimer);
        if (unwatchSystem) unwatchSystem();
        if (systemStateUnwatch) systemStateUnwatch();
        if (networkStateUnwatch) networkStateUnwatch();
        if (networkTrafficUnwatch) networkTrafficUnwatch();
        window.removeEventListener('keydown', onWindowKeydown);
      });

      return {
        tab,
        loading,
        widgets,
        quickAppsWidget,
        quickFolders,
        quickAppCount,
        quickFolderPreview,
        quickFolderHidden,
        quickAppTitle,
        quickAppInitial,
        quickAppIconStyle,
        openQuickAppFromBoard,
        openQuickAppsConfig,
        startAddWidget,
        salaryWidget,
        salaryMetrics,
        salaryRangeText,
        countdownWidget,
        countdownMetrics,
        countdownRangeText,
        focusWidget,
        focusState,
        focusActive,
        focusStatus,
        focusStatusLabel,
        focusHint,
        focusProgressPercent,
        focusTodayText,
        networkWidget,
        networkSummary,
        systemWidget,
        systemState,
        systemPrimary,
        systemPrimaryOptions,
        systemPercentText,
        systemLevel,
        systemTicks,
        systemMetricLabel,
        systemHint,
        systemNetwork,
        systemGpuText,
        systemMemoryText,
        systemCpuText,
        systemDiskText,
        systemUptimeText,
        editorEyebrow,
        startFocus,
        toggleFocusPause,
        stopFocus,
        countdownStatusLabel,
        countdownStatusHint,
        countdownProgressPercent,
        countdownIslandLabel,
        countdownFormPreview,
        progressPercent,
        progressFootText,
        monthLabel,
        statusLabel,
        statusHint,
        formPreview,
        draftFlexWindow,
        maxFlexMinutes,
        calendarTitle,
        calendarCells,
        calendarRestCount,
        weekdaySummary,
        editor,
        draft,
        removeAsk,
        clockAdjust,
        clockAdjustWindow,
        toast,
        maximized,
        catalog,
        builtinCatalog,
        pluginCatalog,
        localPluginCatalog,
        pluginErrors,
        pluginInstalls,
        pluginRoot,
        repoFocusId,
        pluginsRev,
        pluginWidgets,
        boardTypes,
        pluginReloadKeys,
        resolvedTheme,
        editorPluginDescription,
        pluginSurfaceLabels,
        pluginSurfaceText,
        restOptions,
        weekdayOptions: WEEKDAY_OPTIONS,
        icon,
        restModeLabel,
        widgetTypeName,
        formatNumber,
        formatHours,
        formatDuration,
        switchTab,
        isAdded,
        widgetForType,
        widgetSummary,
        openAddEditor,
        openCalendar,
        toggleCalendarDesktop,
        calendarDesktopVisible,
        openEditEditor,
        closeEditor,
        saveEditor,
        toggleRestWeekday,
        toggleRestDate,
        shiftCalendarMonth,
        clearRestDates,
        openRemoveAsk,
        closeRemoveAsk,
        confirmRemove,
        toggleIsland,
        toggleScreen,
        reloadPluginWidget,
        openPluginFolder,
        reloadPlugins,
        createSamplePlugin,
        refreshWidgetSnapshot,
        openRepoForPlugin,
        onRepoAdd,
        toggleTodayOff,
        openClockAdjust,
        closeClockAdjust,
        saveClockAdjust,
        minimizeWindow,
        toggleMaximize,
        closeWindow,
      };
    },
  };

  window.MiWidgetsView = WidgetsView;
})();
