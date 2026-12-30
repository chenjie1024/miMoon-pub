// 设置面板视图。

(function () {
  const { reactive, ref, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;

  const DEFAULT = {
    size: 36,
    ballShape: 'round',
    ballRadius: 78,
    pillWidth: 280,
    pillHeight: 180,
    pillRadius: 100,
    ballColor: 'white',
    ballMaterial: 'classic',
    eyeColor: '#1b1b22',
    handsEnabled: false,
    handsTypingEnabled: false,
    handsKeycapsEnabled: true,
    handsFollowEnabled: true,
    ballExpressionEnabled: true,
    ballMotionLevel: 'standard',
    ballSpeakEnabled: true,
    ballMusicDance: true,
    lyricsEnabled: false,
    lyricsMode: 'chip',
    lyricsOnlineMatch: false,
    lyricsCardPlayback: false,
    lyricsCardPinned: false,
    lyricsCardPlaced: false,
    lyricsCardX: 0,
    lyricsCardY: 0,
    lyricsTakeoverWidth: 'auto',
    lyricsScript: 'original',
    ballThrowEnabled: true,
    ballMenuItems: [
      'openQuickCreate',
      'openSearch',
      'openWorkbench',
      'openWidgets',
      'openNetwork',
      'openSettings',
    ],
    theme: 'light',
    position: 'top',
    ballMargin: 3,
    barMargin: 3,
    avoidEnabled: false,
    avoidAll: false,
    avoidApps: ['chrome', 'edge'],
    avoidCustom: [],
    barColor: '#ffffff',
    barLength: 96,
    barThickness: 8,
    updateAutoCheck: true,
    updateAutoOpen: true,
    noticeSedentaryEnabled: true,
    noticeSedentaryInterval: 45,
    noticeSedentaryText: '该起身活动啦~',
    noticeWaterEnabled: true,
    noticeWaterMode: 'goal',
    noticeWaterInterval: 60,
    noticeWaterGoalMl: 2000,
    noticeWaterCupMl: 250,
    noticeWaterText: '该喝水啦~',
    noticeWorkEnabled: true,
    noticeWorkStart: '09:00',
    noticeWorkEnd: '18:00',
    noticeWeekdaysOnly: true,
    noticeBarMode: 'bar',
    noticeAutoDismiss: 0,
    noticeAutoDismissMigrated: true,
    noticeQuietFullscreen: true,
    noticeQuietFocus: true,
    careEnabled: true,
    translateEnabled: false,
    translateClipboardFallback: true,
    translateDirection: 'cn-en',
    translateAppId: '',
    shotHotkey: 'Alt+Shift+A',
    pinHotkey: 'Alt+Shift+V',
    recordingHotkey: 'Ctrl+Alt+R',
    recordingPauseHotkey: 'Ctrl+Alt+P',
    recordingStopHotkey: 'Ctrl+Alt+S',
    recordingSegmentMinutes: 0,
    recordingSaveDir: '',
    recordingShowMouse: false,
    recordingMouseEffect: 'ripple',
    recordingShowKeys: false,
    recordingResolution: 'source',
    recordingFps: 30,
    recordingQuality: 'standard',
    shotMouseButton: '',
    pinMouseButton: '',
    shotHistoryLimit: 10,
    shotAutoSave: false,
    shotSaveDir: '',
    shotHideSelf: true,
    shotColor: '#f2483a',
    shotLineWidth: 3,
    shotMosaicSize: 12,
    fileSearchHotkey: 'Ctrl+K',
    fileSearchRoots: [],
    fileSearchRootsReady: false,
    convertOutputMode: 'source',
    convertOutputDir: '',
    convertQuality: 90,
    convertMaxEdge: 0,
    convertAutoOpen: false,
    explorerConvert: true,
    islandEnabled: true,
    islandMaterial: 'milk',
    islandCompact: false,
    islandHideSalary: false,
    islandShowTime: true,
    islandShowSeconds: true,
    islandShowDate: false,
    islandCalendarFormat: 'md',
    islandShowWeather: true,
    weatherEnabled: true,
    weatherCareEnabled: true,
    islandShowRegion: false,
    islandWeatherRegions: [{ id: 'auto', name: '自动定位', city: '' }],
    islandWeatherActive: 'auto',
    pureMode: false,
  };

  const api = window.mimoon;
  const icons = window.HeroIcons;
  // 上岛日历的日期格式选项来自共享模块，主进程按同一份表估算胶囊宽度。
  const CALENDAR_FORMATS =
    window.MiCalendarFormat && Array.isArray(window.MiCalendarFormat.FORMATS)
      ? window.MiCalendarFormat.FORMATS
      : [];

  const PAGES = [
    {
      id: 'appearance', name: '外观', title: '小球设置',
      icon: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.6-3.2l-.4-.6A2 2 0 0 1 15.8 14H18a3 3 0 0 0 3-3c0-4.4-4-8-9-8Z M7 12h.1 M10 8h.1 M15 8h.1',
    },
    {
      id: 'island', name: '灵动岛', tabs: ['外观', '显示内容', '天气地区'],
      icon: 'M8 6h8a6 6 0 1 1 0 12H8A6 6 0 1 1 8 6Z M8 11v2 M12 10v4 M16 11v2',
    },
    {
      id: 'lyrics', name: '歌词', tabs: ['显示效果', '匹配与缓存', '播放互动'],
      icon: 'M9 17V6l11-2v11 M9 10l11-2 M9 17a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0 M20 15a3 2.5 0 1 1-6 0 3 2.5 0 1 1 6 0',
    },
    {
      id: 'avoid', name: '自动避让', hint: '应用最大化、全屏、画中画或贴边分屏时，小球收起为小白条。',
      icon: 'M9 3H4v5 M4 3l6 6 M15 3h5v5 M20 3l-6 6 M9 21H4v-5 M4 21l6-6 M15 21h5v-5 M20 21l-6-6',
    },
    {
      id: 'notice', name: '通知与消息', tabs: ['定时提醒', '应用消息', '通知行为', '动画预览'], separate: true,
      icon: 'M6 9a6 6 0 1 1 12 0c0 6 3 6 3 8H3c0-2 3-2 3-8Z M10 20q2 2 4 0',
    },
    {
      id: 'translate', name: '翻译', title: '划词翻译', tabs: ['取词与翻译', '翻译接口'], separate: true,
      icon: 'M3 6h12 M9 3v3 M13 6Q11 14 4 17 M6 9q2 4 6 6 M13 21l4.5-11L22 21 M15 17h5',
    },
    {
      id: 'ai', name: 'AI 助手', tabs: ['截图助手', '模型接口'],
      icon: 'M10 4q1 8 8 9-7 1-8 8-1-7-8-8 7-1 8-9Z M19 2v6 M16 5h6',
    },
    {
      id: 'shot', name: '截图/录屏', title: '截图与录屏', tabs: ['快捷键', '截图与保存', '标注样式', '录屏'],
      icon: 'M4 8V5a1 1 0 0 1 1-1h3 M16 4h3a1 1 0 0 1 1 1v3 M20 16v3a1 1 0 0 1-1 1h-3 M8 20H5a1 1 0 0 1-1-1v-3 M8 8h8v8H8Z',
    },
    {
      id: 'search', name: '搜索与转换', tabs: ['文件搜索', '转换与输出', '图片参数', '系统集成'],
      icon: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z M16 16l5 5',
    },
    {
      id: 'network', name: '网络', title: '网络代理',
      icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z M3 12h18 M12 3c3 3 4.5 6 4.5 9s-1.5 6-4.5 9c-3-3-4.5-6-4.5-9s1.5-6 4.5-9Z',
    },
    {
      id: 'pure', name: '纯净模式',
      icon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z',
    },
    {
      id: 'about', name: '关于', separate: true,
      icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z M12 11v5 M12 7.5v.1',
    },
  ];

  const SettingsView = {
    components: {
      RollingCounter: window.MiRollingCounter,
      NetworkSettings: window.MiNetworkSettings,
      LiquidNotice: window.MiLiquidNotice,
      IslandPill: window.MiIslandPill,
    },
    template: `
      <div class="settings-root">
        <div class="settings-card" :class="{ visible }" :style="cardStyle">
          <aside class="settings-nav">
            <div class="brand" @pointerdown="startWindowDrag">
              <span class="brand-mark" aria-hidden="true"></span>
              <b>月伴设置</b>
            </div>
            <nav ref="settingsNav" class="nav" aria-label="设置目录">
              <span ref="navGlass" class="settings-nav-glass" aria-hidden="true"></span>
              <button v-for="item in pages" :key="item.id"
                :class="{ active: view === item.id, separate: item.separate }"
                :aria-current="view === item.id ? 'page' : null" @click="selectPage(item.id)">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path :d="item.icon" />
                </svg>
                {{ item.name }}
              </button>
            </nav>
          </aside>

          <aside v-if="view === 'appearance'" class="ball-live-preview" aria-label="小球实时预览">
            <div class="preview-caption" @pointerdown="startWindowDrag"><b>miMoon</b><span>实时预览</span></div>
            <svg ref="previewScene" :viewBox="livePreview.viewBox" width="100%" height="100%" aria-hidden="true">
              <defs>
                <radialGradient id="preview-orb" cx="38%" cy="28%" r="78%">
                  <stop offset="0%" :stop-color="livePreview.palette.top"/>
                  <stop offset="52%" :stop-color="livePreview.palette.mid"/>
                  <stop offset="100%" :stop-color="livePreview.palette.bottom"/>
                </radialGradient>
                <linearGradient v-if="livePreview.palette.shine" id="preview-shine" x2="18%" y2="100%">
                  <stop v-for="stop in livePreview.palette.shine" :key="stop.offset" :offset="stop.offset" :stop-color="stop.color"/>
                </linearGradient>
                <clipPath :id="livePreview.clipId">
                  <rect
                    :x="livePreview.x"
                    :y="livePreview.y"
                    :width="livePreview.width"
                    :height="livePreview.height"
                    :rx="livePreview.rx"
                    :ry="livePreview.ry"
                  />
                </clipPath>
              </defs>
              <g ref="motionPreview" class="motion-preview" :style="{ transformOrigin: livePreview.origin }">
                <g v-if="livePreview.hands.length">
                  <circle
                    v-for="(hand, index) in livePreview.hands"
                    :key="'preview-hand-' + index"
                    :class="'preview-hand ' + hand.side"
                    :cx="hand.cx"
                    :cy="hand.cy"
                    :r="hand.r"
                    fill="url(#preview-orb)"
                    :stroke="livePreview.handStroke"
                    stroke-width="0.9" vector-effect="non-scaling-stroke"
                  />
                </g>
                <rect
                  :x="livePreview.x"
                  :y="livePreview.y"
                  :width="livePreview.width"
                  :height="livePreview.height"
                  :rx="livePreview.rx"
                  :ry="livePreview.ry"
                  fill="url(#preview-orb)"
                  :stroke="livePreview.stroke"
                  stroke-width="1" vector-effect="non-scaling-stroke"
                />
                <g :clip-path="'url(#' + livePreview.clipId + ')'">
                  <rect v-if="livePreview.palette.shine" fill="url(#preview-shine)"
                    :x="livePreview.x" :y="livePreview.y" :width="livePreview.width" :height="livePreview.height" />
                  <rect
                    class="ball-eye"
                    v-for="(eye, index) in livePreview.eyes"
                    :key="'preview-eye-' + index"
                    :x="eye.x"
                    :y="eye.y"
                    :width="eye.width"
                    :height="eye.height"
                    :rx="eye.rx"
                    :fill="livePreview.eyeColor"
                  />
                </g>
                <g v-if="settings.handsKeycapsEnabled">
                  <g v-for="cap in livePreview.caps" :key="cap.side" :transform="'translate(' + cap.x + ' ' + cap.y + ')'">
                    <g :class="'preview-key ' + cap.side">
                      <rect :x="-cap.width / 2" y="-5" :width="cap.width" height="10" rx="2.5" fill="white" />
                      <text text-anchor="middle" y="2" font-size="6" fill="#22304b">{{ cap.label }}</text>
                    </g>
                  </g>
                </g>
              </g>
            </svg>
            <button v-if="settings.handsEnabled" type="button" class="preview-play" @click="playTyping">演示敲击</button>
            <button
              type="button"
              class="preview-reset"
              title="恢复默认外观"
              aria-label="恢复默认外观"
              @click.stop="resetAppearanceDefaults"
            >
              <span class="icon" v-html="icon('arrowPath')"></span>
            </button>
          </aside>

          <main ref="settingsMain" class="settings-main">
            <header class="settings-head" @pointerdown="startWindowDrag">
              <div>
                <h2>{{ page.title || page.name }}</h2>
                <p v-if="page.hint">{{ page.hint }}</p>
              </div>
              <button class="icon-btn" @click="close" aria-label="关闭">
                <span class="icon" v-html="icon('close')"></span>
              </button>
            </header>

            <div v-if="page.tabs" class="seg settings-tabs" role="group" :aria-label="page.name + '分组'">
              <button v-for="tab in page.tabs" :key="tab" :class="{ active: currentTab === tab }"
                :aria-pressed="currentTab === tab" @click="activeTab = tab">{{ tab }}</button>
            </div>

            <div v-if="view === 'appearance'" class="settings-body appearance-editor">
              <div class="seg appearance-tabs">
                <button v-for="tab in ['外观', '位置', '互动', '菜单']" :key="tab"
                  :class="{ active: appearanceTab === tab }" @click="appearanceTab = tab">{{ tab }}</button>
              </div>
              <div class="settings-body appearance-fields" :key="appearanceTab">
                <template v-if="appearanceTab === '外观'">
                  <section class="field">
                    <div class="field-title">主题</div>
                    <div class="seg theme">
                      <button
                        v-for="item in themes"
                        :key="item.value"
                        :class="{ active: settings.theme === item.value }"
                        @click="update({ theme: item.value })"
                      >{{ item.label }}</button>
                    </div>
                  </section>
                  <section class="field size-field-inline">
                    <div class="size-inline-row">
                      <div class="field-title">小球大小</div>
                      <div class="size-inline-control">
                        <input type="range" aria-label="小球大小" min="12" max="140"
                          :style="{ '--ratio': ((settings.size - 12) / 128 * 100) + '%' }"
                          v-model.number="settings.size" @change="setNumber('size', settings.size, 12, 140)" />
                        <rolling-counter
                          :model-value="settings.size"
                          :min="12"
                          :max="140"
                          @change="setNumber('size', $event, 12, 140)"
                        />
                        <em>px</em>
                      </div>
                    </div>
                  </section>
                  <section class="field">
                    <div class="field-title shape-title">
                      <span>小球外形</span>
                      <span class="shape-preview" aria-hidden="true">
                        <svg :viewBox="shapePreview.viewBox" width="100%" height="100%">
                          <rect
                            :x="shapePreview.x"
                            :y="shapePreview.y"
                            :width="shapePreview.width"
                            :height="shapePreview.height"
                            :rx="shapePreview.rx"
                            :ry="shapePreview.ry"
                            :fill="shapePreview.fill"
                            :stroke="shapePreview.stroke"
                            stroke-width="3"
                          />
                        </svg>
                      </span>
                    </div>
                    <div class="seg shape">
                      <button
                        :class="{ active: settings.ballShape === 'round' }"
                        @click="update({ ballShape: 'round' })"
                      >圆角</button>
                      <button
                        :class="{ active: settings.ballShape === 'pill' }"
                        @click="update({ ballShape: 'pill' })"
                      >胶囊</button>
                    </div>
                    <div v-if="settings.ballShape !== 'pill'" class="margins shape-radius">
                      <label class="margin-field">
                        <span>圆角比例</span>
                        <input type="range" aria-label="圆角比例" min="0" max="100"
                          :style="{ '--ratio': settings.ballRadius + '%' }"
                          v-model.number="settings.ballRadius" @change="setNumber('ballRadius', settings.ballRadius, 0, 100)" />
                        <rolling-counter
                          :model-value="settings.ballRadius"
                          :min="0"
                          :max="100"
                          @change="setNumber('ballRadius', $event, 0, 100)"
                        />
                        <em>%</em>
                      </label>

                    </div>
                    <div v-else class="pill-shape-fields">
                      <div class="pill-dimension-fields">
                        <label class="margin-field">
                          <span>长度</span>
                          <rolling-counter
                            :model-value="settings.pillWidth"
                            :min="40"
                            :max="400"
                            @change="setNumber('pillWidth', $event, 40, 400)"
                          />
                          <em>px</em>
                        </label>
                        <label class="margin-field">
                          <span>高度</span>
                          <rolling-counter
                            :model-value="settings.pillHeight"
                            :min="40"
                            :max="280"
                            @change="setNumber('pillHeight', $event, 40, 280)"
                          />
                          <em>px</em>
                        </label>
                      </div>
                      <div class="pill-radius-row">
                        <label class="margin-field">
                          <span>圆角</span>
                          <rolling-counter
                            :model-value="settings.pillRadius"
                            :min="0"
                            :max="100"
                            @change="setNumber('pillRadius', $event, 0, 100)"
                          />
                          <em>%</em>
                        </label>
                        <span class="shape-hint">100% 为完整胶囊</span>
                      </div>
                    </div>
                  </section>
                  <section class="field">
                    <div class="field-title">小球材质</div>
                    <div class="material-picker ball-materials">
                      <button v-for="item in ballMaterials" :key="item.id" type="button"
                        :aria-pressed="settings.ballMaterial === item.id" @click="update({ ballMaterial: item.id })">
                        <span aria-hidden="true" :style="materialSwatch(item.id)"></span>
                        {{ item.label }}
                      </button>
                    </div>
                  </section>
                  <section v-if="settings.ballMaterial === 'classic'" class="field">
                    <div class="field-title">小球配色</div>
                    <div class="colors ball-colors">
                      <button
                        v-for="color in ballColors"
                        :key="color.id"
                        class="swatch ball-color-swatch"
                        :class="{ active: settings.ballColor === color.id }"
                        :style="{ background: color.swatch }"
                        :title="color.label"
                        :aria-label="color.label"
                        @click="update({ ballColor: color.id })"
                      ></button>
                    </div>
                  </section>
                  <section class="field">
                    <div class="field-title">眼睛颜色</div>
                    <div class="colors">
                      <button
                        v-for="color in colors"
                        :key="color"
                        class="swatch"
                        :class="{ active: settings.eyeColor.toLowerCase() === color.toLowerCase() }"
                        :style="{ background: color }"
                        :aria-label="color"
                        @click="update({ eyeColor: color })"
                      ></button>
                      <label class="eye-custom">
                        <span>自定义颜色</span>
                        <input
                          type="color"
                          :value="settings.eyeColor"
                          @input="update({ eyeColor: $event.target.value })"
                        />
                      </label>
                    </div>
                  </section>
                </template>
                <template v-else-if="appearanceTab === '位置'">
                  <section class="field">
                    <div class="field-title">显示位置</div>
                    <div class="seg position">
                      <button
                        v-for="item in positions"
                        :key="item.value"
                        :class="{ active: settings.position === item.value }"
                        @click="update({ position: item.value })"
                      >{{ item.label }}</button>
                    </div>
                  </section>
                  <section class="field">
                    <div class="field-title">贴边余量</div>
                    <div class="margins">
                      <label class="margin-field">
                        <span>小球</span>
                        <rolling-counter
                          :model-value="settings.ballMargin"
                          :min="0"
                          :max="32"
                          @change="setMargin('ballMargin', $event)"
                        />
                        <em>px</em>
                      </label>
                      <label class="margin-field">
                        <span>小白条</span>
                        <rolling-counter
                          :model-value="settings.barMargin"
                          :min="0"
                          :max="32"
                          @change="setMargin('barMargin', $event)"
                        />
                        <em>px</em>
                      </label>
                    </div>
                  </section>
                </template>
                <template v-else-if="appearanceTab === '互动'">
                  <section class="field">
                    <div class="field-title">
                      <span>小手</span>
                      <input
                        class="mi-toggle"
                        type="checkbox"
                        role="switch"
                        :checked="settings.handsEnabled"
                        :aria-checked="settings.handsEnabled"
                        aria-label="显示小手"
                        @change="update({ handsEnabled: $event.target.checked })"
                      />
                    </div>
                    <p class="island-hint">在悬浮球两侧各显示一颗小圆球，不带表情；圆角外形按球径 1/4，胶囊按可见高度 1/2。</p>
                    <div class="hands-typing">
                      <div class="field-title">
                        <span class="hands-typing-title">
                          敲键盘动画
                          <em class="hands-typing-tag">全局</em>
                        </span>
                        <input
                          class="mi-toggle"
                          type="checkbox"
                          role="switch"
                          :checked="settings.handsTypingEnabled"
                          :aria-checked="settings.handsTypingEnabled"
                          :disabled="!settings.handsEnabled"
                          aria-label="敲键盘动画"
                          @change="update({ handsTypingEnabled: $event.target.checked })"
                        />
                      </div>
                      <p class="island-hint">每按一个键触发一次；普通键左右交替，空格两只手一起落下。</p>
                    </div>
                    <div class="hands-typing hands-keycaps">
                      <div class="field-title">
                        <span>显示键盘</span>
                        <input
                          class="mi-toggle"
                          type="checkbox"
                          role="switch"
                          :checked="settings.handsKeycapsEnabled"
                          :aria-checked="settings.handsKeycapsEnabled"
                          :disabled="!settings.handsEnabled || !settings.handsTypingEnabled"
                          aria-label="显示键盘"
                          @change="update({ handsKeycapsEnabled: $event.target.checked })"
                        />
                      </div>
                      <p class="island-hint">在敲击落点显示物理键名并向上飘散；只在显示键盘开启时读取键名，不保存、不记录。</p>
                    </div>
                    <div class="hands-typing hands-follow">
                      <div class="field-title">
                        <span>鼠标跟随</span>
                        <input
                          class="mi-toggle"
                          type="checkbox"
                          role="switch"
                          :checked="settings.handsFollowEnabled"
                          :aria-checked="settings.handsFollowEnabled"
                          :disabled="!settings.handsEnabled"
                          aria-label="鼠标跟随"
                          @change="update({ handsFollowEnabled: $event.target.checked })"
                        />
                      </div>
                      <p class="island-hint">鼠标移动时，左手在悬浮球左下角小范围跟随方向；鼠标停住后回到原位。只作用于左手。</p>
                    </div>
                  </section>
                  <section class="field">
                    <div class="field-title">
                      <span>表情</span>
                      <input
                        class="mi-toggle"
                        type="checkbox"
                        role="switch"
                        :checked="settings.ballExpressionEnabled"
                        :aria-checked="settings.ballExpressionEnabled"
                        aria-label="表情"
                        @change="update({ ballExpressionEnabled: $event.target.checked })"
                      />
                    </div>
                    <p class="island-hint">关闭后只保留眨眼、注视和按压反馈。</p>
                    <div v-if="settings.ballExpressionEnabled" class="hands-typing">
                      <div class="field-title">
                        <span>动效强度</span>
                        <button type="button" class="motion-play" :disabled="motionReduced" @click="previewMotion">
                          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                            <path fill="currentColor" d="M4 3.4a1 1 0 0 1 1.5-.86l8 4.6a1 1 0 0 1 0 1.72l-8 4.6a1 1 0 0 1-1.5-.86Z"/>
                          </svg>
                          预览动作
                        </button>
                      </div>
                      <div class="seg motion-level" role="group" aria-label="动效强度">
                        <button type="button" v-for="(option, id) in motionLevels" :key="id"
                          :class="{ active: settings.ballMotionLevel === id }"
                          :aria-pressed="settings.ballMotionLevel === id"
                          @click="selectMotion(id)">{{ option.label }}</button>
                      </div>
                      <p class="island-hint">{{ motionReduced ? '系统已开启减少动态效果，跳跃和旋转已暂停。' : motionLevels[settings.ballMotionLevel].hint }}</p>
                    </div>
                    <div class="hands-typing">
                      <div class="field-title">
                        <span>台词</span>
                        <input
                          class="mi-toggle"
                          type="checkbox"
                          role="switch"
                          :checked="settings.ballSpeakEnabled"
                          :aria-checked="settings.ballSpeakEnabled"
                          :disabled="!settings.islandEnabled"
                          aria-label="台词"
                          @change="update({ ballSpeakEnabled: $event.target.checked })"
                        />
                      </div>
                      <p class="island-hint">在胶囊里说一句短语（完成、逾期、开始专注），说完自动恢复时间与天气；点一下胶囊可以提前收起。</p>
                    </div>
                    <div class="hands-typing">
                      <div class="field-title">
                        <span>投掷惯性</span>
                        <input
                          class="mi-toggle"
                          type="checkbox"
                          role="switch"
                          :checked="settings.ballThrowEnabled"
                          :aria-checked="settings.ballThrowEnabled"
                          aria-label="投掷惯性"
                          @change="update({ ballThrowEnabled: $event.target.checked })"
                        />
                      </div>
                      <p class="island-hint">快速甩动后松手，球会继续滑行一段并撞屏幕边缘反弹，停下后照常靠边；慢慢拖放不受影响。</p>
                    </div>
                  </section>
                </template>
                <template v-else-if="appearanceTab === '菜单'">
                  <section class="field">
                    <div class="field-title">
                      <span>左键快捷菜单</span>
                      <span class="value">{{ ballMenuSelection.length }} / {{ ballMenuMax }}</span>
                    </div>
                    <p class="island-hint">勾选要在左键菜单中显示的入口；最多 {{ ballMenuMax }} 个，至少保留 1 个。</p>
                    <div class="ball-menu-options">
                      <label
                        v-for="item in ballMenuItemOptions"
                        :key="item.action"
                        class="ball-menu-option"
                        :class="{
                          disabled: ballMenuOptionDisabled(item.action),
                          selected: ballMenuChecked(item.action),
                        }"
                        :style="{ '--tone': item.color }"
                      >
                        <span class="ball-menu-option-icon" aria-hidden="true" v-html="icon(item.icon)"></span>
                        <span class="ball-menu-option-copy">
                          <span class="ball-menu-option-label">{{ item.label }}</span>
                          <span class="ball-menu-option-hint">{{ item.title }}</span>
                        </span>
                        <input
                          class="mi-toggle mi-toggle--sm"
                          type="checkbox"
                          :checked="ballMenuChecked(item.action)"
                          :disabled="ballMenuOptionDisabled(item.action)"
                          :aria-label="'在快捷菜单中显示' + item.label"
                          @change="toggleBallMenuItem(item.action, $event.target.checked)"
                        />
                      </label>
                    </div>
                  </section>
                </template>
              </div>
            </div>

            <div v-else-if="view === 'island'" :key="'island-' + currentTab" class="settings-body island-page">
              <section class="field">
                <div class="field-title">
                  <span>显示灵动岛 <span class="value">默认在小球右侧，空间不足时自动移到左侧</span></span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.islandEnabled"
                    :aria-checked="settings.islandEnabled"
                    aria-label="显示灵动岛"
                    @change="update({ islandEnabled: $event.target.checked })"
                  />
                </div>
                <div v-if="settings.islandEnabled && contentSummary !== '未显示'" class="island-preview">
                  <div class="island-demo-ball" :style="demoBallStyle" aria-hidden="true">
                    <i></i><i></i>
                  </div>
                  <island-pill
                    :settings="settings"
                    :weather="weatherState"
                    :theme="noticeTheme"
                    side="right"
                    preview
                  />
                </div>
                <p v-else-if="settings.islandEnabled" class="island-hint">
                  {{ settings.lyricsEnabled ? '播放音乐时显示歌词，已上岛的小工具仍会显示。' : '可在「显示内容」中开启时间、日历或天气，也可以添加上岛小工具。' }}
                </p>
              </section>

              <section v-if="currentTab === '外观'" class="field">
                <div class="field-title">外观材质<span class="value">胶囊和简约卡片同步切换</span></div>
                <div class="material-picker">
                  <button v-for="item in materials" :key="item.id" type="button"
                    :aria-pressed="settings.islandMaterial === item.id"
                    @click="update({ islandMaterial: item.id })">
                    <span :data-material="item.id" :style="item.id === 'ball' ? { background: demoBallStyle.background, color: livePreview.eyeColor } : null">12:36</span>
                    {{ item.label }}
                  </button>
                </div>
                <label class="field-title">
                  紧凑显示
                  <input class="mi-toggle" type="checkbox" role="switch" :checked="settings.islandCompact"
                    @change="update({ islandCompact: $event.target.checked })" />
                </label>
                <label class="field-title">
                  隐藏岛上和简约卡片中的口粮金额
                  <input class="mi-toggle" type="checkbox" role="switch" :checked="settings.islandHideSalary"
                    @change="update({ islandHideSalary: $event.target.checked })" />
                </label>
              </section>

              <section v-if="currentTab === '显示内容'" class="field">
                <div class="field-title">
                  <span>显示内容</span>
                  <span class="value">{{ contentSummary }}</span>
                </div>
                <div class="island-content">
                  <label class="island-check">
                    <span>时间</span>
                    <input
                      class="mi-toggle mi-toggle--sm"
                      type="checkbox"
                      role="switch"
                      :checked="settings.islandShowTime"
                      :aria-checked="settings.islandShowTime"
                      aria-label="显示时间"
                      @change="update({ islandShowTime: $event.target.checked })"
                    />
                  </label>
                  <label class="island-check">
                    <span>日历</span>
                    <input
                      class="mi-toggle mi-toggle--sm"
                      type="checkbox"
                      role="switch"
                      :checked="settings.islandShowDate"
                      :aria-checked="settings.islandShowDate"
                      aria-label="显示日历"
                      @change="update({ islandShowDate: $event.target.checked })"
                    />
                  </label>
                  <label class="island-check">
                    <span>天气</span>
                    <input
                      class="mi-toggle mi-toggle--sm"
                      type="checkbox"
                      role="switch"
                      :checked="settings.islandShowWeather"
                      :aria-checked="settings.islandShowWeather"
                      aria-label="显示天气"
                      @change="update({ islandShowWeather: $event.target.checked })"
                    />
                  </label>
                </div>
                <div class="notice-row island-seconds-row">
                  <span>时间显示秒</span>
                  <input
                    class="mi-toggle mi-toggle--sm"
                    type="checkbox"
                    role="switch"
                    :checked="settings.islandShowSeconds"
                    :aria-checked="settings.islandShowSeconds"
                    aria-label="时间显示秒"
                    :disabled="!settings.islandShowTime"
                    @change="update({ islandShowSeconds: $event.target.checked })"
                  />
                </div>
                <div class="notice-row island-seconds-row">
                  <span>日历格式</span>
                  <select
                    :value="settings.islandCalendarFormat"
                    :disabled="!settings.islandShowDate"
                    aria-label="上岛日历格式"
                    @change="update({ islandCalendarFormat: $event.target.value })"
                  >
                    <option v-for="item in calendarFormats" :key="item.id" :value="item.id">
                      {{ item.label }}
                    </option>
                  </select>
                </div>
                <div class="notice-row island-seconds-row">
                  <span>显示地区名</span>
                  <input
                    class="mi-toggle mi-toggle--sm"
                    type="checkbox"
                    role="switch"
                    :checked="settings.islandShowRegion"
                    :aria-checked="settings.islandShowRegion"
                    aria-label="显示地区名"
                    :disabled="!settings.islandShowWeather"
                    @change="update({ islandShowRegion: $event.target.checked })"
                  />
                </div>
                <p class="island-hint">时间和日期使用本机时区。点击日期可查看最近节日与未来日程。开启天气后可以显示地区名。</p>
              </section>

              <section v-if="currentTab === '天气地区'" class="field">
                <div class="field-title">
                  <span>天气</span>
                  <button
                    class="btn ghost mini"
                    :disabled="weatherLoading || !settings.weatherEnabled"
                    @click="refreshWeather"
                  >{{ weatherLoading ? '获取中…' : '刷新' }}</button>
                </div>
                <div class="notice-row notice-switch-row">
                  <span>天气</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.weatherEnabled"
                    :aria-checked="settings.weatherEnabled"
                    aria-label="天气"
                    @change="update({ weatherEnabled: $event.target.checked })"
                  />
                </div>
              
                <div class="island-regions">
                  <div
                    v-for="region in settings.islandWeatherRegions"
                    :key="region.id"
                    class="island-region-row"
                    :class="{ active: region.id === settings.islandWeatherActive }"
                  >
                    <button
                      type="button"
                      class="island-region-pick"
                      :aria-pressed="region.id === settings.islandWeatherActive"
                      :disabled="!settings.weatherEnabled"
                      @click="selectRegion(region.id)"
                    >
                      <i class="island-region-radio" aria-hidden="true"></i>
                      <span class="island-region-title">{{ region.name }}</span>
                      <span class="island-region-now">{{ regionWeatherText(region.id) }}</span>
                    </button>
                    <button
                      type="button"
                      class="island-region-remove"
                      :disabled="settings.islandWeatherRegions.length <= 1 || !settings.weatherEnabled"
                      :aria-label="'删除 ' + region.name"
                      @click="removeRegion(region.id)"
                    >×</button>
                  </div>
                </div>
                <div class="island-region-add">
                  <input
                    v-model="regionInput"
                    type="text"
                    maxlength="24"
                    :disabled="settings.islandWeatherRegions.length >= 6 || !settings.weatherEnabled"
                    placeholder="添加城市，如 上海"
                    @keydown.enter.prevent="addRegion"
                  />
                  <button
                    class="btn ghost mini"
                    :disabled="settings.islandWeatherRegions.length >= 6 || !regionInput.trim() || !settings.weatherEnabled"
                    @click="addRegion"
                  >添加</button>
                  <button
                    class="btn ghost mini"
                    :disabled="hasAutoRegion || !settings.weatherEnabled"
                    @click="addAutoRegion"
                  >自动定位</button>
                </div>
                <div class="island-weather-line">
                  <i class="island-weather-dot" :class="'state-' + weatherState.status"></i>
                  <span>{{ weatherSummary }}</span>
                  <em v-if="weatherUpdatedText">{{ weatherUpdatedText }}</em>
                </div>
                <p class="island-hint">
                  最多 6 个地区；天气数据来自 Open-Meteo；
                </p>
              </section>
            </div>

            <div v-else-if="view === 'lyrics'" :key="'lyrics-' + currentTab" class="settings-body lyrics-page"
              :class="{ 'lyrics-display': currentTab === '显示效果' }">
              <section v-if="currentTab === '显示效果'" class="field">
                <div class="field-title">
                  <span>显示歌词</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.lyricsEnabled"
                    :aria-checked="settings.lyricsEnabled"
                    aria-label="显示歌词"
                    @change="update({ lyricsEnabled: $event.target.checked })"
                  />
                </div>
                <p class="island-hint">开启后读取 Windows 歌名、歌手、专辑和时长。网易云未提供进度时，从本机日志读取歌曲和进度，不保存日志。</p>
                <div v-if="settings.lyricsEnabled" class="island-preview lyrics-preview">
                  <span class="scene-label">歌词示例</span>
                  <div class="island-demo-ball" :style="demoBallStyle" aria-hidden="true"><i></i><i></i></div>
                  <island-pill :settings="settings" :weather="weatherState" :theme="noticeTheme"
                    :lyrics="lyricsPreview" side="right" preview />
                </div>
                <p v-if="settings.lyricsEnabled && !settings.islandEnabled" class="island-hint">
                  灵动岛已关闭。<button class="settings-link" @click="view = 'island'">前往开启</button>
                </p>
                <p v-else-if="settings.lyricsEnabled && !settings.lyricsOnlineMatch" class="island-hint">
                  仅使用本地歌词和缓存。找不到歌词时显示歌名，可在「匹配与缓存」中开启在线匹配。
                </p>
              </section>

              <section v-if="currentTab === '显示效果'" class="field">
                <div class="field-title">
                  <span>岛上呈现</span>
                  <select
                    :value="settings.lyricsMode"
                    :disabled="!settings.lyricsEnabled"
                    aria-label="岛上歌词呈现方式"
                    @change="update({ lyricsMode: $event.target.value })"
                  >
                    <option value="chip">追加到胶囊</option>
                    <option value="takeover">整条接管胶囊</option>
                  </select>
                </div>
                <p class="island-hint">追加时保留时间、天气和小工具。接管时只显示歌词。点击歌词可打开「正在播放」卡片。</p>
              </section>

              <section v-if="currentTab === '显示效果' && settings.lyricsMode === 'takeover'" class="field">
                <div class="field-title">
                  <span>接管宽度</span>
                  <select
                    :value="settings.lyricsTakeoverWidth"
                    :disabled="!settings.lyricsEnabled"
                    aria-label="接管宽度"
                    @change="update({ lyricsTakeoverWidth: $event.target.value })"
                  >
                    <option value="auto">随句展开</option>
                    <option value="fixed">固定宽度滑动</option>
                  </select>
                </div>
                <p class="island-hint">随句展开时胶囊宽度随歌词变化。选择固定宽度后，长句会自动向左滚动。</p>
              </section>

              <section v-if="currentTab === '显示效果'" class="field">
                <div class="field-title">
                  <span>歌词字形</span>
                  <select
                    :value="settings.lyricsScript"
                    :disabled="!settings.lyricsEnabled"
                    aria-label="歌词字形"
                    @change="update({ lyricsScript: $event.target.value })"
                  >
                    <option value="original">跟随原文</option>
                    <option value="simplified">简体</option>
                    <option value="traditional">繁体</option>
                  </select>
                </div>
                <p class="island-hint">繁简转换只影响显示，本地缓存始终保留歌词原文。</p>
              </section>

              <section v-if="currentTab === '播放互动'" class="field">
                <div class="field-title">
                  <span>小球听歌舞动</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.ballMusicDance"
                    :aria-checked="settings.ballMusicDance"
                    :disabled="!settings.ballExpressionEnabled"
                    aria-label="小球听歌舞动"
                    @change="update({ ballMusicDance: $event.target.checked })"
                  />
                </div>
                <p class="island-hint">随动效强度轻轻点头、摇摆或跳跃，关闭表情后停止舞动。</p>
              </section>

              <section v-if="currentTab === '匹配与缓存'" class="field">
                <div class="field-title">
                  <span>在线匹配</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.lyricsOnlineMatch"
                    :aria-checked="settings.lyricsOnlineMatch"
                    :disabled="!settings.lyricsEnabled"
                    aria-label="在线匹配歌词"
                    @change="update({ lyricsOnlineMatch: $event.target.checked })"
                  />
                </div>
                <p class="island-hint">使用 LRCLIB 匹配歌词；只发送歌名、歌手、专辑和时长，不发送播放历史。结果缓存本地，确认没有歌词后 7 天内不重复联网。</p>

              </section>

              <section v-if="currentTab === '播放互动'" class="field">
                <div class="field-title">
                  <span>卡片播放与暂停</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.lyricsCardPlayback"
                    :aria-checked="settings.lyricsCardPlayback"
                    :disabled="!settings.lyricsEnabled"
                    aria-label="卡片播放暂停"
                    @change="update({ lyricsCardPlayback: $event.target.checked })"
                  />
                </div>
                <p class="island-hint">在「正在播放」卡片中显示播放和暂停按钮。</p>
              </section>

              <section v-if="currentTab === '匹配与缓存'" class="field">
                <div class="field-title">
                  <span>歌词缓存</span>
                  <button class="btn ghost mini" type="button" @click="clearLyricsCache">清理</button>
                </div>
                <p class="island-hint">本地歌词与“确认没有歌词”的记录会被清除；正在播放的歌词在切歌或重新匹配后更新。</p>
              </section>
            </div>

            <div v-else-if="view === 'avoid'" class="settings-body avoid-page">
              <section class="field">
                <div class="field-title">
                  <span>开启自动避让</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.avoidEnabled"
                    :aria-checked="settings.avoidEnabled"
                    aria-label="避让开关"
                    @change="update({ avoidEnabled: $event.target.checked })"
                  />
                </div>
                <div class="avoid-preview">
                  <span class="scene-label">{{ settings.avoidEnabled ? '避让时' : '日常显示' }}</span>
                  <div v-if="settings.avoidEnabled" class="bar-sample"
                    :style="{ width: settings.barLength + 'px', height: settings.barThickness + 'px', background: settings.barColor }"></div>
                  <div v-else class="island-demo-ball" :style="demoBallStyle" aria-hidden="true"><i></i><i></i></div>
                </div>
                <div v-if="settings.avoidEnabled" class="avoid-detail">
                  <div class="seg scope">
                    <button
                      :class="{ active: !settings.avoidAll }"
                      @click="update({ avoidAll: false })"
                    >指定应用</button>
                    <button
                      :class="{ active: settings.avoidAll }"
                      @click="update({ avoidAll: true })"
                    >全部应用</button>
                  </div>

                  <template v-if="!settings.avoidAll">
                    <div class="apps">
                      <label v-for="app in avoidApps" :key="app.id" class="check">
                        <input
                          class="mi-toggle mi-toggle--sm"
                          type="checkbox"
                          role="switch"
                          :checked="settings.avoidApps.includes(app.id)"
                          :aria-checked="settings.avoidApps.includes(app.id)"
                          @change="toggleAvoidApp(app.id, $event.target.checked)"
                        />
                        <span>{{ app.label }}</span>
                      </label>
                    </div>
                    <div v-if="settings.avoidCustom.length" class="custom-apps">
                      <span v-for="name in settings.avoidCustom" :key="name" class="app-chip">
                        {{ name }}
                        <button @click="removeCustomProcess(name)" aria-label="移除">×</button>
                      </span>
                    </div>
                    <div class="custom-add">
                      <input
                        v-model="customInput"
                        type="text"
                        placeholder="进程名，如 Code.exe"
                        @keydown.enter.prevent="addCustomProcess"
                      />
                      <button class="btn ghost mini" @click="addCustomProcess">添加</button>
                    </div>
                    <button class="btn ghost mini custom-pick" @click="pickAvoidProcess">
                      从窗口中选择…
                    </button>
                  </template>
                  <div v-else class="scope-note">所有前台应用（不含 miMoon）</div>

                  <div class="bar-size">
                    <label class="margin-field">
                      <span>长度</span>
                      <rolling-counter
                        :model-value="settings.barLength"
                        :min="48"
                        :max="240"
                        @change="setNumber('barLength', $event, 48, 240)"
                      />
                      <em>px</em>
                    </label>
                    <label class="margin-field">
                      <span>粗细</span>
                      <rolling-counter
                        :model-value="settings.barThickness"
                        :min="8"
                        :max="24"
                        @change="setNumber('barThickness', $event, 8, 24)"
                      />
                      <em>px</em>
                    </label>
                  </div>
                  <div class="bar-color">
                    <span>小白条颜色</span>
                    <label class="custom-color" aria-label="小白条颜色">
                      <input
                        type="color"
                        :value="settings.barColor"
                        @input="update({ barColor: $event.target.value })"
                      />
                    </label>
                  </div>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'notice' && currentTab !== '应用消息'" :key="'notice-' + currentTab" class="settings-body notice-page">
              <section v-if="currentTab === '定时提醒'" class="field">
                <div class="field-title">
                  <span>久坐提醒</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.noticeSedentaryEnabled"
                    :aria-checked="settings.noticeSedentaryEnabled"
                    aria-label="久坐提醒"
                    @change="update({ noticeSedentaryEnabled: $event.target.checked })"
                  />
                </div>
                <div v-if="settings.noticeSedentaryEnabled" class="notice-detail">
                  <div class="notice-row">
                    <span>提醒间隔</span>
                    <span class="notice-row-control">
                      <rolling-counter
                        :model-value="settings.noticeSedentaryInterval"
                        :min="20"
                        :max="120"
                        @change="setNumber('noticeSedentaryInterval', $event, 20, 120)"
                      />
                      <em>分钟</em>
                    </span>
                  </div>
                  <label class="notice-message">
                    <span>悬停文案</span>
                    <input
                      type="text"
                      maxlength="20"
                      :value="settings.noticeSedentaryText"
                      @change="update({ noticeSedentaryText: $event.target.value })"
                    />
                  </label>
                </div>
              </section>

              <section v-if="currentTab === '定时提醒'" class="field">
                <div class="field-title">
                  <span>喝水提醒</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.noticeWaterEnabled"
                    :aria-checked="settings.noticeWaterEnabled"
                    aria-label="喝水提醒"
                    @change="update({ noticeWaterEnabled: $event.target.checked })"
                  />
                </div>
                <div v-if="settings.noticeWaterEnabled" class="notice-detail">
                  <div class="seg notice-mode">
                    <button
                      :class="{ active: settings.noticeWaterMode === 'goal' }"
                      @click="update({ noticeWaterMode: 'goal' })"
                    >每日目标</button>
                    <button
                      :class="{ active: settings.noticeWaterMode === 'interval' }"
                      @click="update({ noticeWaterMode: 'interval' })"
                    >固定间隔</button>
                  </div>

                  <template v-if="settings.noticeWaterMode === 'goal'">
                    <div class="notice-row notice-goal-row">
                      <span>每日目标</span>
                      <span class="notice-goal-values">
                        <span class="notice-goal-input">
                          <input
                            class="notice-number"
                            type="number"
                            min="500"
                            max="5000"
                            step="50"
                            :value="settings.noticeWaterGoalMl"
                            @change="setNumber('noticeWaterGoalMl', $event.target.value, 500, 5000)"
                          />
                          <em>ml</em>
                        </span>
                        <span class="notice-goal-today">
                          今日 {{ waterState.cups }}/{{ waterState.goalCups }} 杯 ·
                          {{ waterState.ml }}/{{ waterState.goalMl }} ml
                        </span>
                      </span>
                    </div>
                    <div class="water-progress">
                      <div class="water-bar"><i :style="{ width: waterPercent + '%' }"></i></div>
                    </div>
                    <div class="notice-row">
                      <span>每次饮水</span>
                      <span class="notice-row-control">
                        <input
                          class="notice-number"
                          type="number"
                          min="30"
                          max="500"
                          step="10"
                          :value="settings.noticeWaterCupMl"
                          @change="setNumber('noticeWaterCupMl', $event.target.value, 30, 500)"
                        />
                        <em>ml</em>
                      </span>
                    </div>
                  </template>
                  <template v-else>
                    <div class="notice-row">
                      <span>提醒间隔</span>
                      <span class="notice-row-control">
                        <rolling-counter
                          :model-value="settings.noticeWaterInterval"
                          :min="20"
                          :max="180"
                          @change="setNumber('noticeWaterInterval', $event, 20, 180)"
                        />
                        <em>分钟</em>
                      </span>
                    </div>
                    <div class="water-progress">
                      <div class="water-progress-head">
                        <span>今日 {{ waterState.cups }}/{{ waterState.goalCups }} 杯</span>
                        <span>{{ waterState.ml }}/{{ waterState.goalMl }} ml</span>
                      </div>
                      <div class="water-bar"><i :style="{ width: waterPercent + '%' }"></i></div>
                    </div>
                  </template>

                  <label class="notice-message">
                    <span>悬停文案</span>
                    <input
                      type="text"
                      maxlength="20"
                      :value="settings.noticeWaterText"
                      @change="update({ noticeWaterText: $event.target.value })"
                    />
                  </label>
                </div>
              </section>

              <section v-if="currentTab === '定时提醒'" class="field">
                <div class="field-title">
                  <span>提醒时段</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.noticeWorkEnabled"
                    :aria-checked="settings.noticeWorkEnabled"
                    aria-label="提醒时段"
                    @change="update({ noticeWorkEnabled: $event.target.checked })"
                  />
                </div>
                <div v-if="settings.noticeWorkEnabled" class="notice-detail">
                  <div class="notice-time-row">
                    <input
                      class="notice-time-input"
                      type="text"
                      maxlength="5"
                      placeholder="09:00"
                      :value="settings.noticeWorkStart"
                      @change="update({ noticeWorkStart: $event.target.value })"
                    />
                    <span>至</span>
                    <input
                      class="notice-time-input"
                      type="text"
                      maxlength="5"
                      placeholder="18:00"
                      :value="settings.noticeWorkEnd"
                      @change="update({ noticeWorkEnd: $event.target.value })"
                    />
                    <label class="check notice-weekday">
                    <span>仅工作日</span>
                      <input
                        class="mi-toggle mi-toggle--sm"
                        type="checkbox"
                        role="switch"
                        :checked="settings.noticeWeekdaysOnly"
                        :aria-checked="settings.noticeWeekdaysOnly"
                        @change="update({ noticeWeekdaysOnly: $event.target.checked })"
                      />
                    </label>
                  </div>
                  
                </div>
              </section>

              <section v-if="currentTab === '通知行为'" class="field">
                <div class="field-title"><span>通知行为</span></div>
                <div class="notice-detail">
                  <div class="notice-row">
                    <span>小白条时</span>
                    <select
                      :value="settings.noticeBarMode"
                      @change="update({ noticeBarMode: $event.target.value })"
                    >
                      <option value="bar">从条上提醒</option>
                      <option value="expand">强行展开小球</option>
                      <option value="silent">静默，恢复后补发</option>
                    </select>
                  </div>
                  <label class="notice-row notice-switch-row">
                    <span>自动收回</span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      role="switch"
                      :checked="autoDismissEnabled"
                      :aria-checked="autoDismissEnabled"
                      @change="toggleAutoDismiss($event.target.checked)"
                    />
                  </label>
                  <div v-if="autoDismissEnabled" class="notice-row">
                    <span>收回时间</span>
                    <span class="notice-row-control">
                      <rolling-counter
                        :model-value="settings.noticeAutoDismiss"
                        :min="4"
                        :max="30"
                        @change="setAutoDismiss($event)"
                      />
                      <em>秒</em>
                    </span>
                  </div>
                  <label class="notice-row notice-switch-row">
                    <span>全屏应用时静默</span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      role="switch"
                      :checked="settings.noticeQuietFullscreen"
                      :aria-checked="settings.noticeQuietFullscreen"
                      @change="update({ noticeQuietFullscreen: $event.target.checked })"
                    />
                  </label>
                  <label class="notice-row notice-switch-row">
                    <span>专注期间静默</span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      role="switch"
                      :checked="settings.noticeQuietFocus"
                      :aria-checked="settings.noticeQuietFocus"
                      @change="update({ noticeQuietFocus: $event.target.checked })"
                    />
                  </label>
                  <label class="notice-row notice-switch-row">
                    <span>关心预算</span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      role="switch"
                      :checked="settings.careEnabled"
                      :aria-checked="settings.careEnabled"
                      @change="update({ careEnabled: $event.target.checked })"
                    />
                  </label>
                  <p class="notice-hint">
                    逾期积压、连续两小时没起身、任务清零、周五傍晚、月底、深夜，以及今天到期的任务；
                    每小时最多 1 条、每天最多 6 条，专注 / 全屏 / 会议时不打扰，
                    同一条当天只说一次。日程开始前 15 分钟不受此预算限制。
                  </p>
                  <label class="notice-row notice-switch-row">
                    <span>天气变化关心</span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      role="switch"
                      :checked="settings.weatherCareEnabled"
                      :aria-checked="settings.weatherCareEnabled"
                      :disabled="!settings.weatherEnabled"
                      @change="update({ weatherCareEnabled: $event.target.checked })"
                    />
                  </label>
                  <p class="notice-hint">
                    08:00–22:00 仅在下雨/下雪/雷暴等降水且与当前天气不同时提醒。
                    需在灵动岛设置里打开天气。
                  </p>
                  <p class="notice-hint">
                    {{ autoDismissEnabled
                      ? '点击通知球才算完成；未点击会按设置时间收回，5 分钟后重提，最多 2 次。'
                      : '点击通知球才算完成；当前不自动收回，通知会一直保留到点击或收起。' }}
                  </p>
                </div>
              </section>

              <section v-if="currentTab === '动画预览'" class="field preview-field">
                <div class="field-title preview-head">
                  <span>通知预览</span>
                  <span class="preview-actions">
                    <button
                      :class="{ active: previewType === 'water' }"
                      @click="choosePreview('water')"
                    >喝水</button>
                    <button
                      :class="{ active: previewType === 'sedentary' }"
                      @click="choosePreview('sedentary')"
                    >久坐</button>
                    <button class="btn ghost mini" @click="playPreview">试一下</button>
                  </span>
                </div>
                <div class="notice-backdrop">
                  <div class="notice-preview">
                    <liquid-notice
                      v-if="previewActive"
                      :key="previewKey"
                      :active="previewActive"
                      :payload="previewPayload"
                      :context="previewContext"
                      :settings="settings"
                      :theme="noticeTheme"
                      demo
                      @closed="previewActive = false"
                    />
                    <span v-if="!previewActive" class="preview-empty">点「试一下」播放灵动岛通知</span>
                  </div>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'notice' && currentTab === '应用消息'" class="settings-body message-page">
              <section class="field">
                <div class="field-title">
                  <span>消息提醒</span>
                  <span class="value">{{ messageStatusText }}</span>
                </div>
                <label class="notice-row notice-switch-row">
                  <span>监听飞书、微信等应用的新消息</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.messageEnabled"
                    :aria-checked="settings.messageEnabled"
                    aria-label="消息提醒"
                    @change="update({ messageEnabled: $event.target.checked })"
                  />
                </label>
                <p class="island-hint">
                  只监听 Windows 任务栏闪动与系统通知，不读取聊天内容。应用需要开启任务栏提醒/闪烁；如果应用把消息完全静默，miMoon 无法感知。
                </p>
              </section>

              <section class="field">
                <div class="field-title">
                  <span>应用</span>
                  <span class="preview-actions">
                    <button class="btn ghost mini" type="button" @click="scanMessageApps">
                      {{ messageScanning ? '检测中…' : '重新检测' }}
                    </button>
                  </span>
                </div>
                <div class="message-app-list">
                  <div
                    v-for="app in messageApps"
                    :key="app.id"
                    class="message-app-row"
                    :class="{ disabled: !app.enabled }"
                  >
                    <span class="message-app-icon" aria-hidden="true">
                      <img v-if="app.icon" :src="app.icon" alt="" draggable="false" />
                      <span v-else>{{ app.name.slice(0, 1) }}</span>
                    </span>
                    <div class="message-app-main">
                      <div class="message-app-head">
                        <span class="message-app-name">{{ app.name }}</span>
                        <input
                          class="mi-toggle mi-toggle--sm"
                          type="checkbox"
                          role="switch"
                          :checked="app.enabled"
                          :aria-checked="app.enabled"
                          :aria-label="app.name + ' 消息提醒'"
                          @change="toggleMessageApp(app, $event.target.checked)"
                        />
                      </div>
                      <span
                        class="message-app-state"
                        :class="{ running: app.running, missing: !app.path }"
                        :title="app.path || ''"
                      >{{ messageAppState(app) }}</span>
                      <div class="message-app-actions">
                        <button class="message-app-link" type="button" @click="pickMessageApp(app)">
                          {{ app.path ? '更改程序' : '选择程序' }}
                        </button>
                        <button class="message-app-link" type="button" @click="testMessageApp(app)">测试</button>
                        <button
                          v-if="app.custom"
                          class="message-app-link danger"
                          type="button"
                          @click="removeMessageApp(app)"
                        >移除</button>
                      </div>
                    </div>
                  </div>
                </div>
                <button class="btn ghost mini message-app-add" type="button" @click="addMessageApp">
                  + 添加应用
                </button>
                <p class="island-hint">点击「选择程序」会列出正在运行的程序并预览图标；也可以浏览其他 .exe。路径与图标都来自本机。</p>
              </section>

              <section class="field">
                <div class="field-title">
                  <span>显示</span>
                  <span class="value">最多 {{ settings.messageMaxBalls || 5 }} 个应用</span>
                </div>
                <p class="island-hint">
                  同一应用只保留一个球，右上角红点表示有新消息；点击球打开对应程序并清除该应用，悬停球可点 × 忽略。
                </p>
                <p class="island-hint">
                  新消息的球会排在当前最左边一条通知球（含喝水/久坐/加班关心）的左边；小球贴左右侧边时，消息球从球的正上方依次排列。
                </p>
              </section>

              <section v-if="messagePreview.length" class="field message-preview-field">
                <div class="field-title">
                  <span>待显示</span>
                  <span class="value">关闭设置后出现在小球旁</span>
                </div>
                <div class="message-preview-row">
                  <div
                    v-for="app in messagePreview"
                    :key="app.id"
                    class="message-preview-ball"
                    :title="app.name + '：有新消息'"
                  >
                    <span class="message-preview-icon">
                      <img v-if="app.icon" :src="app.icon" alt="" />
                      <span v-else>{{ app.name.slice(0, 1) }}</span>
                    </span>
                    <span class="message-preview-dot" aria-hidden="true"></span>
                  </div>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'shot'" :key="'shot-' + currentTab" class="settings-body shot-page">
              <section v-if="currentTab === '快捷键'" class="field">
                <div class="field-title">
                  <span>截图与贴图</span>
                  <span class="value">{{ shotBindingText }} · {{ pinBindingText }}</span>
                </div>
                <div class="shot-actions">
                  <button class="btn primary" type="button" @click="startShot()">立即截图</button>
                  <button class="btn ghost" type="button" @click="startShot(true)">贴图列表</button>
                  <button class="btn ghost" type="button" @click="pinClipboard">贴剪贴板</button>
                </div>
                <p class="island-hint">完成后默认复制到剪贴板；贴图优先取剪贴板图片，没有则补贴最近一次截图。</p>
              </section>

              <section v-if="currentTab === '快捷键'" class="field">
                <div class="field-title">
                  <span>快捷键</span>
                  <span class="value">键盘组合或鼠标侧键</span>
                </div>

                <div class="shot-binding">
                  <span class="shot-binding-label">截图</span>
                  <button
                    class="shot-chip"
                    :class="{
                      recording: recording === 'shot',
                      invalid: bindingInvalid('shot'),
                    }"
                    type="button"
                    @click="beginRecording('shot')"
                  >{{ recording === 'shot' ? '按下组合键或鼠标侧键…' : shotBindingText }}</button>
                  <button
                    class="shot-clear"
                    type="button"
                    :disabled="!settings.shotHotkey && !settings.shotMouseButton"
                    @click="clearShot('shot')"
                  >清除</button>
                </div>
                <div class="shot-binding-state" :class="'state-' + shotStateClass('shot')">
                  {{ shotStateText('shot') }}
                </div>

                <div class="shot-binding">
                  <span class="shot-binding-label">贴图</span>
                  <button
                    class="shot-chip"
                    :class="{
                      recording: recording === 'pin',
                      invalid: bindingInvalid('pin'),
                    }"
                    type="button"
                    @click="beginRecording('pin')"
                  >{{ recording === 'pin' ? '按下组合键或鼠标侧键…' : pinBindingText }}</button>
                  <button
                    class="shot-clear"
                    type="button"
                    :disabled="!settings.pinHotkey && !settings.pinMouseButton"
                    @click="clearShot('pin')"
                  >清除</button>
                </div>
                <div class="shot-binding-state" :class="'state-' + shotStateClass('pin')">
                  {{ shotStateText('pin') }}
                </div>

                <p class="island-hint">
                  一个动作只保留一个绑定：按键盘组合就是键盘快捷键，按鼠标侧键就用侧键触发，两者二选一；按 Esc
                  取消录制。本地搜索仅支持键盘组合；与其他动作或其他程序冲突时会在下方标红提示。侧键依赖 Windows
                  全局监听，若鼠标驱动把侧键映射成
                  键盘组合，会按键盘组合识别。
                </p>
              </section>

              <section v-if="currentTab === '截图与保存'" class="field">
                <label class="field-title">本地截图历史
                  <select :value="settings.shotHistoryLimit" @change="changeHistoryLimit">
                    <option :value="0">关闭并清空</option>
                    <option v-for="n in [5,10,20,50]" :value="n" :key="n">最近 {{ n }} 张</option>
                  </select>
                </label>
                <p class="island-hint">复制、保存和贴图后保留选区及可编辑标注，重启后可查看。减少数量会删除较早记录。</p>
              </section>
              <section v-if="currentTab === '截图与保存'" class="field">
                <div class="field-title"><span>保存</span></div>
                <label class="notice-row notice-switch-row">
                  <span>完成后同时保存文件</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.shotAutoSave"
                    :aria-checked="settings.shotAutoSave"
                    aria-label="完成后同时保存文件"
                    @change="update({ shotAutoSave: $event.target.checked })"
                  />
                </label>
                <div class="shot-dir-row">
                  <span>保存目录</span>
                  <button class="shot-dir-path" type="button" :title="saveDirText" @click="pickShotDir">
                    {{ saveDirText }}
                  </button>
                  <button class="btn ghost mini" type="button" @click="openShotDir">打开</button>
                </div>
                <p class="island-hint">点击目录名可重新选择；自定义目录留空时使用图片目录下的 miMoon。</p>
              </section>

              <section v-if="currentTab === '截图与保存'" class="field">
                <div class="field-title"><span>截图行为</span></div>
                <label class="notice-row notice-switch-row">
                  <span>截图时隐藏小球、灵动岛与设置面板</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.shotHideSelf"
                    :aria-checked="settings.shotHideSelf"
                    aria-label="截图时隐藏 miMoon 浮层"
                    @change="update({ shotHideSelf: $event.target.checked })"
                  />
                </label>
                <p class="island-hint">已贴图会保留在画面里，方便对照或再次截取。</p>
              </section>

              <section v-if="currentTab === '截图与保存'" class="field">
                <div class="field-title"><span>文字识别（OCR）（免费版）</span></div>
                <p class="island-hint">
                  截图工具栏「识别」（Ctrl+O）本地识别、不上传；选区小于 40×40 像素或系统缺少语言包时会给出提示。
                </p>
              </section>

              <section v-if="currentTab === '标注样式'" class="field">
                <div class="field-title"><span>标注默认样式</span></div>
                <div class="shot-style-row">
                  <span>颜色</span>
                  <span class="shot-color-list">
                    <button
                      v-for="color in shotColors"
                      :key="color"
                      class="shot-color"
                      :class="{ active: settings.shotColor.toLowerCase() === color.toLowerCase() }"
                      :style="{ background: color }"
                      :aria-label="color"
                      type="button"
                      @click="update({ shotColor: color })"
                    ></button>
                  </span>
                </div>
                <div class="shot-style-row">
                  <span>线宽</span>
                  <span class="shot-choice-list">
                    <button
                      v-for="width in shotWidths"
                      :key="width"
                      class="shot-choice"
                      :class="{ active: Number(settings.shotLineWidth) === width }"
                      type="button"
                      @click="update({ shotLineWidth: width })"
                    >{{ width }}</button>
                  </span>
                </div>
                <div class="shot-style-row">
                  <span>马赛克</span>
                  <span class="shot-choice-list">
                    <button
                      v-for="cell in shotMosaicSizes"
                      :key="cell"
                      class="shot-choice"
                      :class="{ active: Number(settings.shotMosaicSize) === cell }"
                      type="button"
                      @click="update({ shotMosaicSize: cell })"
                    >{{ cell }}</button>
                  </span>
                </div>
                <div class="shot-footer">
                  <button class="btn ghost mini" type="button" @click="resetShotDefaults">恢复默认</button>
                </div>
              </section>

              <section v-if="currentTab === '录屏'" class="field">
                <div class="field-title">
                  <span>录屏快捷键</span>
                  <span class="value">仅支持键盘组合</span>
                </div>

                <div class="shot-binding">
                  <span class="shot-binding-label">录屏</span>
                  <button
                    class="shot-chip"
                    :class="{
                      recording: recording === 'recording',
                      invalid: bindingInvalid('recording'),
                    }"
                    type="button"
                    @click="beginRecording('recording')"
                  >{{ recording === 'recording' ? '按下键盘组合…' : recordingBindingText }}</button>
                  <button
                    class="shot-clear"
                    type="button"
                    :disabled="!settings.recordingHotkey"
                    @click="clearShot('recording')"
                  >清除</button>
                </div>
                <div class="shot-binding-state" :class="'state-' + shotStateClass('recording')">
                  {{ shotStateText('recording') }}
                </div>

                <div class="shot-binding">
                  <span class="shot-binding-label">暂停 / 继续</span>
                  <button
                    class="shot-chip"
                    :class="{
                      recording: recording === 'recordingPause',
                      invalid: bindingInvalid('recordingPause'),
                    }"
                    type="button"
                    @click="beginRecording('recordingPause')"
                  >{{ recording === 'recordingPause' ? '按下键盘组合…' : recordingPauseBindingText }}</button>
                  <button
                    class="shot-clear"
                    type="button"
                    :disabled="!settings.recordingPauseHotkey"
                    @click="clearShot('recordingPause')"
                  >清除</button>
                </div>
                <div class="shot-binding-state" :class="'state-' + shotStateClass('recordingPause')">
                  {{ shotStateText('recordingPause') }}
                </div>

                <div class="shot-binding">
                  <span class="shot-binding-label">停止录屏</span>
                  <button
                    class="shot-chip"
                    :class="{
                      recording: recording === 'recordingStop',
                      invalid: bindingInvalid('recordingStop'),
                    }"
                    type="button"
                    @click="beginRecording('recordingStop')"
                  >{{ recording === 'recordingStop' ? '按下键盘组合…' : recordingStopBindingText }}</button>
                  <button
                    class="shot-clear"
                    type="button"
                    :disabled="!settings.recordingStopHotkey"
                    @click="clearShot('recordingStop')"
                  >清除</button>
                </div>
                <div class="shot-binding-state" :class="'state-' + shotStateClass('recordingStop')">
                  {{ shotStateText('recordingStop') }}
                </div>

                <p class="island-hint">
                  按 Esc 取消录制。暂停/继续与停止录屏只在录屏进行时生效；与其他动作或其他程序冲突时会在下方标红提示。
                </p>
              </section>

              <section v-if="currentTab === '录屏'" class="field">
                <div class="field-title"><span>录屏保存</span></div>
                <div class="shot-dir-row">
                  <span>保存目录</span>
                  <button class="shot-dir-path" type="button" :title="recordingDirText" @click="pickRecordingDir">
                    {{ recordingDirText }}
                  </button>
                  <button class="btn ghost mini" type="button" @click="openRecordingDir">打开</button>
                </div>
                <p class="island-hint">
                  点击目录名可重新选择；留空时使用图片目录下的 miMoon。录屏列表读取同一目录，可在其中查看、重命名或删除视频。
                </p>
                <div class="shot-actions">
                  <button class="btn ghost" type="button" @click="openRecordingLibrary">打开录屏列表</button>
                </div>
              </section>

              <section v-if="currentTab === '录屏'" class="field">
                <label class="field-title">自动分段录屏
                  <select :value="settings.recordingSegmentMinutes" @change="changeRecordingSegment">
                    <option :value="0">关闭（手动分段）</option>
                    <option v-for="n in [5,10,30,60]" :value="n" :key="n">每 {{ n }} 分钟</option>
                  </select>
                </label>
                <p class="island-hint">录制中可随时点控制条上的「分段」；开启后也会按时自动分段。录屏结束后可在录屏列表中切换分段、重命名或删除视频。</p>
              </section>

              <section v-if="currentTab === '录屏'" class="field">
                <div class="field-title">
                  <span>画质与帧率</span>
                  <button class="btn ghost mini" type="button" @click="applyGameRecording">游戏录制预设</button>
                </div>
                <div class="shot-style-row">
                  <span>分辨率</span>
                  <span class="shot-choice-list">
                    <button class="shot-choice" :class="{ active: settings.recordingResolution === 'source' }"
                      type="button" @click="update({ recordingResolution: 'source' })">原始</button>
                    <button class="shot-choice" :class="{ active: settings.recordingResolution === '4k' }"
                      type="button" @click="update({ recordingResolution: '4k' })">4K</button>
                    <button class="shot-choice" :class="{ active: settings.recordingResolution === '2k' }"
                      type="button" @click="update({ recordingResolution: '2k' })">2K</button>
                    <button class="shot-choice" :class="{ active: settings.recordingResolution === '1080p' }"
                      type="button" @click="update({ recordingResolution: '1080p' })">1080P</button>
                  </span>
                </div>
                <div class="shot-style-row">
                  <span>帧率</span>
                  <span class="shot-choice-list">
                    <button v-for="rate in [30, 60, 120]" :key="rate" class="shot-choice"
                      :class="{ active: Number(settings.recordingFps) === rate }"
                      type="button" @click="update({ recordingFps: rate })">{{ rate }} fps</button>
                  </span>
                </div>
                <div class="shot-style-row">
                  <span>码率</span>
                  <span class="shot-choice-list">
                    <button class="shot-choice" :class="{ active: settings.recordingQuality === 'standard' }"
                      type="button" @click="update({ recordingQuality: 'standard' })">标准</button>
                    <button class="shot-choice" :class="{ active: settings.recordingQuality === 'high' }"
                      type="button" @click="update({ recordingQuality: 'high' })">高</button>
                    <button class="shot-choice" :class="{ active: settings.recordingQuality === 'ultra' }"
                      type="button" @click="update({ recordingQuality: 'ultra' })">超高</button>
                  </span>
                </div>
                <p class="island-hint">
                  分辨率按长边封顶、不会放大；高帧率需要显示器和窗口一起支持。游戏录制预设一键套用 4K 上限、60 fps、高码率。录屏窗口里也可以临时切换，立即生效于下一次录制。
                </p>
              </section>

              <section v-if="currentTab === '录屏'" class="field">
                <div class="field-title">
                  <span>鼠标与键盘</span>
                  <span class="value">叠加在录屏画面中</span>
                </div>
                <label class="notice-row notice-switch-row">
                  <span>高亮鼠标点击位置</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.recordingShowMouse"
                    :aria-checked="settings.recordingShowMouse"
                    aria-label="高亮鼠标点击位置"
                    @change="update({ recordingShowMouse: $event.target.checked })"
                  />
                </label>
                <div v-if="settings.recordingShowMouse" class="shot-style-row">
                  <span>点击特效</span>
                  <span class="shot-choice-list">
                    <button
                      class="shot-choice"
                      :class="{ active: settings.recordingMouseEffect !== 'circle' }"
                      type="button"
                      @click="update({ recordingMouseEffect: 'ripple' })"
                    >水面涟漪</button>
                    <button
                      class="shot-choice"
                      :class="{ active: settings.recordingMouseEffect === 'circle' }"
                      type="button"
                      @click="update({ recordingMouseEffect: 'circle' })"
                    >圆形光晕</button>
                  </span>
                </div>
                <label class="notice-row notice-switch-row">
                  <span>显示键盘按键</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.recordingShowKeys"
                    :aria-checked="settings.recordingShowKeys"
                    aria-label="显示键盘按键"
                    @change="update({ recordingShowKeys: $event.target.checked })"
                  />
                </label>
                <p class="island-hint">
                  鼠标点击会在点击位置用圆形光晕或水面涟漪强调；开启键盘按键后，录屏区域的左下角会显示刚按下的键，键帽样式与小球按键反馈一致。只影响之后开始的录制。
                </p>
                <div class="shot-footer">
                  <button class="btn ghost mini" type="button" @click="resetRecordingDefaults">恢复录屏默认</button>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'search' && currentTab === '文件搜索'" class="settings-body search-page">
              <section class="field">
                <div class="field-title">
                  <span>全局快捷键</span>
                </div>
                <div class="shot-binding">
                  <span class="shot-binding-label">搜索</span>
                  <button
                    class="shot-chip"
                    :class="{
                      recording: recording === 'search',
                      invalid: bindingInvalid('search'),
                    }"
                    type="button"
                    @click="beginRecording('search')"
                  >{{ recording === 'search' ? '按下键盘组合…' : searchBindingText }}</button>
                  <button
                    class="shot-clear"
                    type="button"
                    :disabled="!settings.fileSearchHotkey"
                    @click="clearShot('search')"
                  >清除</button>
                </div>
                <div
                  v-if="bindingInvalid('search')"
                  class="shot-binding-state state-error"
                >
                  {{ shotStateText('search') }}
                </div>
                <div class="shot-actions">
                  <button class="btn primary" type="button" @click="openSearchFromSettings">立即搜索</button>
                  <button class="btn ghost" type="button" @click="rebuildSearch">重建索引</button>
                </div>
              </section>

              <section class="field">
                <div class="field-title">
                  <span>索引位置</span>
                  <span class="value">{{ searchStatusText }}</span>
                </div>
                <p class="island-hint">文件索引仅保存在本机。</p>
                <ul v-if="searchRootList.length" class="search-root-list">
                  <li v-for="root in searchRootList" :key="root" class="search-root-item">
                    <span class="icon search-root-icon" v-html="icon('folder')"></span>
                    <span class="search-root-path" :title="root">{{ root }}</span>
                    <button class="shot-clear" type="button" @click="removeSearchRoot(root)">移除</button>
                  </li>
                </ul>
                <p v-else class="island-hint">尚未添加位置</p>
                <div class="shot-actions">
                  <button class="btn ghost" type="button" @click="addSearchRoot">添加文件夹</button>
                  <button class="btn ghost" type="button" @click="resetSearchRoots">恢复默认</button>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'search'" :key="'convert-' + currentTab" class="settings-body convert-page">
              <section v-if="currentTab === '转换与输出'" class="field">
                <div class="field-title">
                  <span>格式转换</span>
                  <span class="value">本机处理</span>
                </div>
                <p class="island-hint">
                  支持图片、Word / Excel / PPT、Markdown / HTML / TXT / CSV / JSON、EPUB，可导出 PDF。
                </p>
                <div class="shot-actions">
                  <button class="btn primary" type="button" @click="openConvertFromSettings">立即转换</button>
                </div>
              </section>

              <section v-if="currentTab === '转换与输出'" class="field">
                <div class="field-title">默认输出位置</div>
                <div class="seg scope">
                  <button
                    :class="{ active: settings.convertOutputMode !== 'folder' }"
                    @click="update({ convertOutputMode: 'source' })"
                  >源文件旁</button>
                  <button
                    :class="{ active: settings.convertOutputMode === 'folder' }"
                    @click="update({ convertOutputMode: 'folder' })"
                  >指定文件夹</button>
                </div>
                <ul v-if="settings.convertOutputMode === 'folder'" class="search-root-list">
                  <li class="search-root-item">
                    <span class="icon search-root-icon" v-html="icon('folder')"></span>
                    <span class="search-root-path" :title="settings.convertOutputDir || '尚未选择文件夹'">
                      {{ settings.convertOutputDir || '尚未选择文件夹' }}
                    </span>
                    <button class="shot-clear" type="button" @click="pickConvertDir">选择</button>
                  </li>
                </ul>
              </section>

              <section v-if="currentTab === '图片参数'" class="field">
                <div class="field-title">
                  <span>图片质量</span>
                  <span class="value">{{ settings.convertQuality }}（JPG / WebP）</span>
                </div>
                <input
                  class="convert-range"
                  type="range"
                  min="60"
                  max="100"
                  step="1"
                  :value="settings.convertQuality"
                  @change="update({ convertQuality: Number($event.target.value) })"
                />
              </section>

              <section v-if="currentTab === '图片参数'" class="field">
                <div class="field-title">
                  <span>最长边上限</span>
                  <span class="value">0 表示保持原尺寸</span>
                </div>
                <input
                  class="convert-number"
                  type="number"
                  min="0"
                  max="8192"
                  step="1"
                  :value="settings.convertMaxEdge"
                  @change="update({ convertMaxEdge: Number($event.target.value) || 0 })"
                />
              </section>

              <section v-if="currentTab === '转换与输出'" class="field">
                <div class="field-title">完成后</div>
                <label class="about-update-toggle">
                  <span>转换完成后自动打开结果</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    :checked="settings.convertAutoOpen === true"
                    @change="update({ convertAutoOpen: $event.target.checked })"
                  />
                </label>
              </section>

              <section v-if="currentTab === '系统集成'" class="field">
                <div class="field-title">资源管理器</div>
                <label class="about-update-toggle">
                  <span>右键菜单「用 miMoon 转换」</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    :checked="settings.explorerConvert !== false"
                    @change="update({ explorerConvert: $event.target.checked })"
                  />
                </label>
                <p class="island-hint">
                  Windows 11 需要点「显示更多选项」；开发版使用独立的「（开发）」菜单项。
                </p>
              </section>
            </div>

            <network-settings v-else-if="view === 'network'" :visible="visible" @open="openNetworkFromSettings" />

            <div v-else-if="view === 'translate'" :key="'translate-' + currentTab" class="settings-body">
              <section v-if="currentTab === '取词与翻译'" class="field">
                <div class="field-title">划词翻译</div>
                <label class="notice-row notice-switch-row">
                  <span>选中文字后出现翻译球</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="settings.translateEnabled === true"
                    :aria-checked="settings.translateEnabled === true"
                    @change="toggleTranslate($event.target.checked)"
                  />
                </label>
                <p class="notice-hint">
                  打开后，在任意应用里拖选或双击选中文字，选区右下角会出现一个「译」球；
                  点球才会把这一段文字发送到讯飞翻译，不点不发。
                </p>
              </section>

              <section v-if="currentTab === '取词与翻译'" class="field">
                <div class="field-title">默认翻译方向</div>
                <div class="notice-row">
                  <span>选中文字后按</span>
                  <select
                    :value="settings.translateDirection || 'cn-en'"
                    @change="update({ translateDirection: $event.target.value })"
                  >
                    <option value="cn-en">中 → 英</option>
                    <option value="en-cn">英 → 中</option>
                    <option value="auto">自动判断</option>
                  </select>
                </div>
                <p class="notice-hint">
                  默认中 → 英；面板里的「换个方向」只影响当前这一次，不改这里的设置。
                </p>
              </section>

              <section v-if="currentTab === '取词与翻译'" class="field">
                <div class="field-title">取词方式</div>
                <label class="notice-row notice-switch-row">
                  <span>取不到选区时用剪贴板兜底</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    :checked="settings.translateClipboardFallback !== false"
                    @change="update({ translateClipboardFallback: $event.target.checked })"
                  />
                </label>
                <p class="notice-hint">
                  个别应用不暴露选区，会临时模拟一次 Ctrl+C 再把原文还原；终端里、以及剪贴板里是非文本内容时不会这么做。
                </p>
              </section>

              <section v-if="currentTab === '翻译接口'" class="field">
                <div class="field-title">讯飞机器翻译（新）</div>
                <p class="notice-hint">
                  <template v-if="hasTranslateCredentials">
                    凭据已加密保存在本机，APPID：{{ settings.translateAppId }}。
                  </template>
                  <template v-else>
                    在讯飞开放平台创建应用并领取「机器翻译（新）」的免费额度，把三项填进来。
                  </template>
                </p>
                <label class="translate-field">
                  <span>APPID</span>
                  <input
                    v-model.trim="translateForm.appId"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="控制台里的 APPID"
                  />
                </label>
                <label class="translate-field">
                  <span>APIKey</span>
                  <input
                    v-model.trim="translateForm.apiKey"
                    type="password"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="32 位 APIKey"
                  />
                </label>
                <label class="translate-field">
                  <span>APISecret</span>
                  <input
                    v-model.trim="translateForm.apiSecret"
                    type="password"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="32 位 APISecret"
                  />
                </label>
                <div class="translate-actions">
                  <button class="btn ghost mini" :disabled="translateSaving" @click="saveTranslateCredentials">
                    {{ translateSaving ? '保存中…' : '保存凭据' }}
                  </button>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'ai'" :key="'ai-' + currentTab" class="settings-body">
              <section v-if="currentTab === '截图助手'" class="field">
                <div class="field-title">截图 Agent</div>
                <label class="notice-row notice-switch-row">
                  <span>启用「看一看」</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="aiState.enabled === true"
                    :aria-checked="aiState.enabled === true"
                    @change="toggleAiEnabled($event.target.checked)"
                  />
                </label>
                <p class="notice-hint">
                  只有截图编辑器里主动点击「看一看」才会发送当前截图证据与相关任务 / 日程摘要。默认使用
                  DeepSeek OpenAI-compatible 接口，API Key 由你提供并加密保存在本机；不点不发，不保存原始截图和分析结果。
                </p>
              </section>

              <section v-if="currentTab === '模型接口'" class="field">
                <div class="field-title">模型接口</div>
                <p class="notice-hint">
                  <template v-if="aiState.hasKey">API Key 已配置；留空保存会继续沿用原 Key。</template>
                  <template v-else>尚未配置 API Key，请填写后保存。</template>
                </p>
                <label class="translate-field">
                  <span>接口地址</span>
                  <input
                    v-model.trim="aiForm.baseUrl"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="https://api.deepseek.com"
                  />
                </label>
                <label class="translate-field">
                  <span>API Key</span>
                  <input
                    v-model.trim="aiForm.apiKey"
                    type="password"
                    autocomplete="off"
                    spellcheck="false"
                    :placeholder="aiState.hasKey ? '已保存，留空保持不变' : 'sk-...'"
                  />
                </label>
                <label class="translate-field">
                  <span>文本模型</span>
                  <input
                    v-model.trim="aiForm.textModel"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="deepseek-chat"
                  />
                </label>
                <label class="translate-field">
                  <span>视觉模型</span>
                  <input
                    v-model.trim="aiForm.visionModel"
                    type="text"
                    autocomplete="off"
                    spellcheck="false"
                    placeholder="可选；留空时只用本地 OCR 与标注"
                  />
                </label>
                <p class="notice-hint">
                  接口地址必须使用 HTTPS。视觉模型与文本模型共用当前接口和 API Key；留空时不会上传任何截图图片。
                </p>
                <div class="translate-actions">
                  <button class="btn ghost mini" :disabled="aiSaving" @click="saveAiConfig()">
                    {{ aiSaving ? '保存中…' : '保存配置' }}
                  </button>
                  <button class="btn ghost mini" :disabled="aiTesting" @click="testAiConnection">
                    {{ aiTesting ? '测试中…' : '测试连接' }}
                  </button>
                  <button
                    v-if="aiState.hasKey"
                    class="btn ghost mini"
                    :disabled="aiSaving"
                    @click="clearAiApiKey"
                  >清除 Key</button>
                </div>
              </section>

              <section v-if="currentTab === '截图助手'" class="field">
                <div class="field-title">辅助上下文</div>
                <label class="notice-row notice-switch-row">
                  <span>默认附带全屏上下文</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="aiState.includeFullscreen !== false"
                    :aria-checked="aiState.includeFullscreen !== false"
                    @change="toggleAiFullscreen($event.target.checked)"
                  />
                </label>
                <p class="notice-hint">
                  全屏只作为低优先级辅助信息，每次「看一看」仍可临时关闭；截图含马赛克时会自动省略全屏上下文。
                </p>
                <label class="notice-row notice-switch-row">
                  <span>附带任务工作台摘要</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="aiState.includeTaskContext !== false"
                    :aria-checked="aiState.includeTaskContext !== false"
                    @change="toggleAiTaskContext($event.target.checked)"
                  />
                </label>
                <p class="notice-hint">
                  开启后可查找相关任务、追加备注和修改状态；关闭后不读取现有任务，只保留新建任务能力。
                </p>
                <label class="notice-row notice-switch-row">
                  <span>附带日历摘要</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    role="switch"
                    :checked="aiState.includeCalendarContext !== false"
                    :aria-checked="aiState.includeCalendarContext !== false"
                    @change="toggleAiCalendarContext($event.target.checked)"
                  />
                </label>
                <p class="notice-hint">
                  开启后可避开已有日程并提示冲突；关闭后不读取现有日程，仍可创建新的日程建议。
                </p>
              </section>
            </div>

            <div v-else-if="view === 'pure'" class="settings-body pure">
              <section class="field pure-hero" :class="{ on: pureModeOn }">
                <div class="pure-hero-main">
                  <div class="pure-hero-copy">
                    <div class="pure-hero-head">
                      <span class="pure-hero-dot" aria-hidden="true"></span>
                      <h3>{{ pureModeOn ? '纯净模式已开启' : '纯净模式未开启' }}</h3>
                    </div>
                    <p class="pure-hero-desc">
                      开启后自动窗口全部隐藏，仅保留托盘入口：右键菜单与左键工作台。
                    </p>
                  </div>
                  <label class="pure-switch" :title="pureModeOn ? '关闭纯净模式' : '开启纯净模式'">
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      role="switch"
                      :checked="pureModeOn"
                      :aria-checked="pureModeOn"
                      aria-label="纯净模式"
                      @change="update({ pureMode: $event.target.checked })"
                    />
                  </label>
                </div>
                <p class="pure-hero-tip">
                  <span class="pure-tip-label">提示</span>
                  开启时保留当前正在使用的窗口；关闭后自动恢复悬浮球、灵动岛、便签等窗口。
                </p>
              </section>

              <section class="field pure-notes" :class="{ on: pureModeOn }" aria-label="纯净模式说明">
                <div class="pure-note">
                  <span class="pure-note-icon" aria-hidden="true" v-html="icon('desktop')"></span>
                  <div>
                    <b>自动窗口默认隐藏</b>
                    <p>悬浮球、灵动岛、通知、便签、日历桌面、快捷应用、上屏组件与消息球等自动窗口不再出现。</p>
                  </div>
                </div>
                <div class="pure-note">
                  <span class="pure-note-icon" aria-hidden="true" v-html="icon('cursor')"></span>
                  <div>
                    <b>主动打开不受影响</b>
                    <p>从托盘菜单或快捷键打开的功能仍会正常显示。</p>
                  </div>
                </div>
                <div class="pure-note">
                  <span class="pure-note-icon" aria-hidden="true" v-html="icon('bolt')"></span>
                  <div>
                    <b>后台任务保持静默</b>
                    <p>定时提醒、消息监听、更新检查与划词翻译不再弹出窗口，但会继续在后台工作。</p>
                  </div>
                </div>
              </section>
            </div>

            <div v-else-if="view === 'about'" class="settings-body about">
              <div class="about-banner">
                <div class="island-demo-ball" :style="demoBallStyle" aria-hidden="true"><i></i><i></i></div>
                <div class="about-name">miMoon</div>
                <div class="about-version">v{{ appInfo.version }}</div>
              </div>
              <dl class="about-list">
                <div><dt>作者</dt><dd>星晞</dd></div>
                <div><dt>运行环境</dt><dd>Electron {{ appInfo.electron }} · Vue 3</dd></div>
                <div><dt>数据</dt><dd>仅保存在本机</dd></div>
              </dl>

              <div class="about-update">
                <div class="about-update-row">
                  <span class="about-update-status">{{ updateStatusText }}</span>
                  <button class="btn ghost mini" @click="openUpdate">
                    {{ updateInfo.phase === 'available' ? '查看更新' : '检查更新' }}
                  </button>
                </div>
                <label class="about-update-toggle">
                  <span>自动检查更新</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    :checked="settings.updateAutoCheck !== false"
                    @change="update({ updateAutoCheck: $event.target.checked })"
                  />
                </label>
                <label class="about-update-toggle">
                  <span>发现新版本时自动打开窗口</span>
                  <input
                    class="mi-toggle"
                    type="checkbox"
                    :checked="settings.updateAutoOpen !== false"
                    @change="update({ updateAutoOpen: $event.target.checked })"
                  />
                </label>
              </div>

              <div class="about-actions">
                <button class="btn ghost" @click="quit">退出 miMoon</button>
              </div>
            </div>
            <footer v-if="view !== 'about'" class="settings-footer">
              <span role="status">{{ footerText }}</span>
              <button @click="close">完成</button>
            </footer>
          </main>
        </div>
      </div>
    `,
    // 初始化设置面板状态、计算属性和事件。
    setup() {
      const settings = reactive({ ...DEFAULT });
      const appInfo = reactive({ version: '0.1.0', electron: '' });
      const updateInfo = reactive({
        phase: 'idle',
        latest: null,
        download: null,
        error: null,
      });
      const noticeState = reactive({
        water: { cups: 0, ml: 0 },
        goalCups: 8,
        goalMl: 2000,
        cupMl: 250,
        mode: 'goal',
      });
      const previewType = ref('water');
      const previewActive = ref(false);
      const previewKey = ref(0);
      // 每次打开设置都从「外观」开始；这里只是首帧默认值。
      const view = ref('appearance');
      const settingsNav = ref(null);
      const navGlass = ref(null);
      const settingsMain = ref(null);
      let navResizeObserver;
      let navMotion;
      let pageMotion;
      let pendingPage = '';
      let pageSwitch = 0;
      const appearanceTab = ref('外观');
      const materials = [
        { id: 'milk', label: '乳白磨砂' },
        { id: 'ash', label: '雾灰白' },
        { id: 'glass', label: '液态玻璃' },
        { id: 'ink', label: '墨夜' },
        { id: 'ball', label: '跟随小球' },
      ];
      const ballMaterials = [
        { id: 'classic', label: '经典配色' },
        ...materials.filter((item) => item.id !== 'ball'),
      ];
      function materialSwatch(id) {
        const palette = window.MiBallColors.get(settings.ballColor, noticeTheme.value, id);
        return {
          background: `radial-gradient(circle at 38% 28%, ${palette.top}, ${palette.mid} 52%, ${palette.bottom})`,
          color: window.MiColor.ensureContrast(settings.eyeColor, palette.base, 4.5),
          borderColor: palette.rim,
        };
      }
      // 消息：应用列表、监听状态与待显示球预览。
      const messageApps = ref([]);
      const messageActive = ref([]);
      const messageScanning = ref(false);
      const messageStatus = reactive({
        watcher: 'stopped',
        notifications: 'stopped',
        detail: '',
        enabledApps: 0,
        activeCount: 0,
      });
      // 截图与贴图：快捷键绑定状态、保存目录、录制状态与临时提示。
      const shotStatus = reactive({
        registered: {
          shot: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
          pin: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
          search: { kind: 'none', accelerator: '', mouse: '', ok: false, error: '' },
        },
      });
      // 本地搜索：索引状态、默认范围与添加位置提示。
      const searchStatus = ref(null);
      const searchDefaults = ref([]);
      const searchRootList = computed(() =>
        Array.isArray(settings.fileSearchRoots) ? settings.fileSearchRoots : []
      );
      const searchStatusText = computed(() => {
        const current = searchStatus.value;
        if (!current || current.phase === 'idle') return '按需加载 · 搜索时启动';
        if (current.phase === 'loading') return '正在载入索引…';
        if (current.phase === 'scanning') return `正在索引 ${formatCount(current.entries)} 项`;
        if (current.phase === 'error') return '索引失败';
        return `已索引 ${formatCount(current.files)} 个文件`;
      });
      const saveDir = ref('');
      const recordingDir = ref('');
      const recording = ref(null);
      const shotHint = ref('');
      // 划词翻译：本机是否已存凭据、凭据表单与保存提示。
      const hasTranslateCredentials = ref(false);
      const translateForm = reactive({ appId: '', apiKey: '', apiSecret: '' });
      const translateSaving = ref(false);
      const translateMessage = ref('');
      // AI 助手：配置表单与状态；API Key 从不回填，只显示是否已配置。
      const aiState = reactive({
        enabled: false,
        consent: false,
        hasKey: false,
        ready: false,
        baseUrl: 'https://api.deepseek.com',
        textModel: 'deepseek-chat',
        visionModel: '',
        includeFullscreen: true,
        includeTaskContext: true,
        includeCalendarContext: true,
      });
      const aiForm = reactive({
        baseUrl: 'https://api.deepseek.com',
        apiKey: '',
        textModel: 'deepseek-chat',
        visionModel: '',
      });
      const aiSaving = ref(false);
      const aiTesting = ref(false);
      const aiMessage = ref('');
      const shotColors = ['#f2483a', '#ffb020', '#22c55e', '#0ea5e9', '#ffffff', '#16181d'];
      const shotWidths = [2, 3, 5, 8];
      const shotMosaicSizes = [6, 12, 20, 28];
      const page = computed(() => PAGES.find((item) => item.id === view.value));
      const activeTab = ref('');
      const currentTab = computed(() => activeTab.value || page.value.tabs?.[0]);
      watch(view, () => { activeTab.value = ''; });
      watch([view, currentTab], () => {
        stopRecording();
        shotHint.value = '';
      });

      // 纯净模式开关：默认关闭，主进程会在设置页开启时保留当前设置窗口。
      const pureModeOn = computed(() => settings.pureMode === true);

      const footerText = computed(() => {
        if (view.value === 'network') return '打开网络代理可管理订阅、切换节点和测试线路';
        if (view.value === 'pure') {
          return pureModeOn.value ? '纯净模式已开启，设置已自动保存' : '修改后自动保存';
        }
        if (view.value === 'ai' && aiMessage.value) return aiMessage.value;
        if (currentTab.value === '模型接口') return '更改接口后，请点击「保存配置」';
        if (currentTab.value === '翻译接口') {
          return translateMessage.value || '更改凭据后，请点击「保存凭据」';
        }
        return shotHint.value || '修改后自动保存';
      });

      // 预览使用内置示例。设置窗口无需订阅媒体信息或加载繁简转换表。
      const lyricsPreview = computed(() => {
        const text = settings.lyricsScript === 'traditional' ? '月光在窗邊輕輕落下' : '月光在窗边轻轻落下';
        return {
          track: { title: '歌词示例' },
          transport: { playing: true, positionMs: 1000 },
          lyrics: { status: 'synced', lines: [{ t: 0, text }] },
        };
      });

      // 消息监听状态文案。
      const messageStatusText = computed(() => {
        if (!settings.messageEnabled) return '已关闭';
        const apps = settings.messageApps || [];
        if (!apps.some((app) => app.enabled)) return '没有启用的应用';
        if (messageStatus.watcher === 'running') {
          return messageStatus.notifications === 'running'
            ? '正在监听'
            : '正在监听（系统通知未启用）';
        }
        if (messageStatus.watcher === 'starting') return '正在启动监听…';
        if (messageStatus.watcher === 'error') return '监听不可用';
        return '未启动';
      });

      // 设置页里的待显示消息球预览。
      const messagePreview = computed(() => messageActive.value);

      // 计算“小球大小”区域的实时预览。
      const livePreview = computed(() => {
        const shape = window.MiBallShape
          ? window.MiBallShape.get(settings)
          : { x: 10, y: 10, width: 280, height: 280, rx: 140, ry: 140 };
        const theme = window.MiTheme ? window.MiTheme.resolve(settings.theme) : 'light';
        const palette = window.MiBallColors
          ? window.MiBallColors.get(settings.ballColor, theme, settings.ballMaterial)
          : { top: '#ffffff', mid: '#efedf8', bottom: '#cfc9e4', base: '#efedf8' };
        const ballSize = clampNumber(settings.size, 12, 140);
        const factor = ballSize / 300;
        const centerX = 105;
        const centerY = 70;
        const width = shape.width * factor;
        const height = shape.height * factor;
        const eyeWidth = 44 * factor;
        const eyeHeight = 120 * factor;
        const eyeOffset = 55 * factor;
        const eyeColor = window.MiColor
          ? window.MiColor.ensureContrast(settings.eyeColor, palette.base, 4.5)
          : '#1b1b22';
        // 预览按真实像素画小手，位置与球体窗口使用同一份几何。
        const handLayout =
          settings.handsEnabled && window.MiBallHands
            ? window.MiBallHands.get(settings)
            : null;
        const hands = handLayout
          ? ['left', 'right'].map((side) => ({
              side,
              cx: centerX - ballSize / 2 + handLayout[side].x + handLayout.diameter / 2,
              cy: centerY - ballSize / 2 + handLayout[side].y + handLayout.diameter / 2,
              r: handLayout.diameter / 2,
            }))
          : [];
        const caps = handLayout
          ? ['left', 'right', 'space'].map((side, index) => {
              const anchor = window.MiBallHands.contact(handLayout, side);
              return {
                side,
                label: ['A', 'K', 'Space'][index],
                x: centerX - ballSize / 2 + anchor.x,
                y: centerY - ballSize / 2 + anchor.y,
                width: side === 'space' ? 23 : 10,
              };
            })
          : [];
        // 整个场景等比缩放，左右手始终在原始像素坐标系内运动。
        const span = Math.max(100, width + (handLayout ? handLayout.extent * 2 : 0) + 22, height * 2 + 24);
        return {
          handLayout,
          caps,
          viewBox: [centerX - span / 2, centerY - span / 2, span, span].join(' '),
          origin: centerX + 'px ' + centerY + 'px',
          x: centerX - width / 2,
          y: centerY - height / 2,
          width,
          height,
          rx: shape.rx * factor,
          ry: shape.ry * factor,
          palette,
          stroke:
            settings.ballMaterial === 'classic' && settings.ballColor === 'white' && theme !== 'dark'
              ? 'rgba(80,90,110,.24)'
              : theme === 'dark'
                ? 'rgba(255,255,255,.32)'
                : 'rgba(255,255,255,.75)',
          eyes: [-1, 1].map((direction) => ({
            x: centerX + direction * eyeOffset - eyeWidth / 2,
            y: centerY - eyeHeight / 2,
            width: eyeWidth,
            height: eyeHeight,
            rx: 22 * factor,
          })),
          hands,
          // 小手没有眼睛，预览里用稍深的描边保证 1× 尺寸下能看清。
          handStroke:
            theme === 'dark' ? 'rgba(255,255,255,.38)' : 'rgba(70,74,104,.28)',
          eyeColor,
          clipId: 'ball-live-eye-clip',
        };
      });

      const previewScene = ref(null);
      const motionPreview = ref(null);
      const motionLevels = window.MiBallMotion.levels;
      const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      const motionReduced = ref(motionQuery.matches);
      function alignNavGlass() {
        const button = settingsNav.value?.querySelector('button[aria-current="page"]');
        if (!button || !navGlass.value) return;
        navGlass.value.style.top = button.offsetTop + 'px';
        navGlass.value.style.height = button.offsetHeight + 'px';
      }
      function cancelPageSwitch() {
        pageSwitch += 1;
        pendingPage = '';
        pageMotion?.cancel();
        navMotion?.cancel();
        pageMotion = null;
        navMotion = null;
      }
      async function selectPage(id) {
        if (id === pendingPage || (!pendingPage && id === view.value)) return;
        const panel = settingsMain.value;
        if (motionReduced.value || !panel) {
          cancelPageSwitch();
          view.value = id;
          await nextTick();
          alignNavGlass();
          return;
        }
        const switchId = ++pageSwitch;
        pendingPage = id;
        const { opacity, transform } = getComputedStyle(panel);
        pageMotion?.cancel();
        const outgoing = panel.animate([
          { opacity, transform },
          { opacity: 0, transform: 'translateY(-4px) scale(.986, .966)' },
        ], { duration: 78, easing: 'cubic-bezier(.55, 0, .8, .44)', fill: 'forwards' });
        pageMotion = outgoing;
        const finished = await outgoing.finished.then(() => true, () => false);
        if (!finished || switchId !== pageSwitch) return;

        // 从当前高亮的可见位置继续，连点时无需先跑完上一段动画。
        const glass = navGlass.value;
        const fromTop = glass?.getBoundingClientRect().top;
        navMotion?.cancel();
        view.value = id;
        await nextTick();
        if (switchId !== pageSwitch) return;
        pendingPage = '';
        alignNavGlass();
        if (glass && fromTop != null) {
          const distance = fromTop - glass.getBoundingClientRect().top;
          if (Math.abs(distance) > 1) {
            const rebound = -Math.sign(distance) * Math.min(5, Math.abs(distance) * .16);
            navMotion = glass.animate([
              { transform: `translateY(${distance}px) scale(.94, .78)`, offset: 0 },
              { transform: `translateY(${distance * .48}px) scale(.92, 1.23)`, offset: .25 },
              { transform: `translateY(${rebound}px) scale(1.024, .91)`, offset: .73 },
              { transform: 'translateY(0) scale(1)', offset: 1 },
            ], { duration: 335, easing: 'cubic-bezier(.22, .8, .28, 1)' });
          }
        }
        outgoing.cancel();
        const incoming = panel.animate([
          { opacity: 0, transform: 'translateY(13px) scale(.982, .972)', offset: 0 },
          { opacity: 1, transform: 'translateY(-2px) scale(1, 1.008)', offset: .7 },
          { opacity: 1, transform: 'translateY(0) scale(1)', offset: 1 },
        ], { duration: 340, easing: 'cubic-bezier(.22, .75, .24, 1)' });
        pageMotion = incoming;
        await incoming.finished.catch(() => {});
        if (pageMotion === incoming) pageMotion = null;
      }
      function updateMotionPreference() {
        motionReduced.value = motionQuery.matches;
        if (motionReduced.value) {
          const target = pendingPage;
          cancelPageSwitch();
          if (target) view.value = target;
          nextTick(alignNavGlass);
          window.MiBallMotion.stop(motionPreview.value);
        }
      }

      function previewMotion() {
        if (motionReduced.value) return;
        stopTyping();
        window.MiBallMotion.play(motionPreview.value, 'celebrate', settings);
      }

      async function selectMotion(level) {
        if (settings.ballMotionLevel !== level) await update({ ballMotionLevel: level });
        await nextTick();
        previewMotion();
      }

      watch(() => settings.ballExpressionEnabled, (enabled) => {
        if (!enabled) window.MiBallMotion.stop(motionPreview.value);
      });

      function stopTyping() {
        if (!previewScene.value) return;
        previewScene.value.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
      }
      watch(livePreview, stopTyping);

      function playTyping() {
        stopTyping();
        const hands = window.MiBallHands;
        const layout = livePreview.value.handLayout;
        const scene = previewScene.value;
        if (!layout || !scene) return;
        ['left', 'right', 'space'].forEach((key, index) => {
          const delay = index * 320;
          const sides = key === 'space' ? ['left', 'right'] : [key];
          for (const side of sides) {
            scene.querySelector('.preview-hand.' + side).animate(hands.strikeFrames(layout, side), {
              ...hands.strikeTiming,
              fill: 'none',
              delay,
            });
          }
          const cap = scene.querySelector('.preview-key.' + key);
          if (cap) {
            cap.animate([
              { opacity: 0, transform: 'scale(.8)' },
              { opacity: 1, transform: 'scale(1)', offset: .09 },
              { opacity: .96, transform: 'translateY(-1px) scale(1.02)', offset: .38 },
              { opacity: 0, transform: 'translateY(-24px) scale(1.05)' },
            ], { delay: delay + hands.keycapDelay, duration: 700, easing: 'cubic-bezier(.2,.8,.3,1)' });
          }
        });
      }

      // 把任意数值限制在范围内。
      function clampNumber(value, min, max) {
        return Math.min(max, Math.max(min, Number(value) || 0));
      }

      // 通知预览使用的解析后主题。
      const noticeTheme = computed(() =>
        window.MiTheme ? window.MiTheme.resolve(settings.theme) : 'light'
      );

      // 灵动岛天气：主进程天气服务广播的最新状态（多地区）。
      const weatherState = reactive({
        status: 'idle',
        activeId: '',
        regions: [],
        available: false,
        temperature: null,
        code: null,
        isDay: true,
        city: '',
        updatedAt: 0,
        stale: false,
        error: null,
        errorText: '',
      });
      const weatherLoading = computed(() => weatherState.status === 'loading');
      const regionInput = ref('');
      const hasAutoRegion = computed(() =>
        (settings.islandWeatherRegions || []).some((region) => !region.city)
      );

      // 天气状态文案：正常时展示城市、天气与温度，失败时给出原因。
      const weatherSummary = computed(() => {
        if (!settings.weatherEnabled) return '天气已关闭，不请求接口';
        const state = weatherState;
        if (state.available) {
          const desc = window.MiWeather
            ? window.MiWeather.describeWeather(state.code, state.isDay)
            : null;
          const temp = window.MiWeather
            ? window.MiWeather.temperatureText(state.temperature)
            : null;
          const city = state.city || '当前位置';
          const suffix = state.stale
            ? ' · ' + (state.errorText || '数据可能已过期')
            : '';
          return `${city} · ${desc ? desc.label : '天气'} ${temp || '--°'}${suffix}`;
        }
        if (state.status === 'loading') return '正在获取天气…';
        if (state.status === 'error') {
          return `${state.errorText || '天气获取失败'}，可稍后刷新`;
        }
        return '尚未获取天气';
      });

      // 天气更新时间，显示为 HH:mm。
      const weatherUpdatedText = computed(() => {
        if (!settings.weatherEnabled || !weatherState.updatedAt) return '';
        const date = new Date(weatherState.updatedAt);
        const pad = (value) => String(value).padStart(2, '0');
        return `${pad(date.getHours())}:${pad(date.getMinutes())} 更新`;
      });

      // 灵动岛“显示内容”摘要。
      const contentSummary = computed(() => {
        const labels = [];
        if (settings.islandShowTime) labels.push('时间');
        if (settings.islandShowDate) labels.push('日历');
        if (settings.islandShowWeather && settings.weatherEnabled) labels.push('天气');
        return labels.length ? labels.join(' · ') : '未显示';
      });

      // 设置页预览里的小球样式：与当前球色、眼睛色保持一致。
      const demoBallStyle = computed(() => {
        const palette = window.MiBallColors
          ? window.MiBallColors.get(settings.ballColor, noticeTheme.value, settings.ballMaterial)
          : null;
        const size = Math.max(28, Math.min(44, Number(settings.size) || 36));
        return {
          width: size + 'px',
          height: size + 'px',
          background: palette
            ? `linear-gradient(135deg, ${palette.top}, ${palette.mid} 56%, ${palette.bottom})`
            : '#efedf8',
          '--demo-ink': livePreview.value.eyeColor,
          '--demo-rim': livePreview.value.stroke,
        };
      });

      // 地区列表里的实时天气摘要。
      function regionWeatherText(id) {
        const region = (weatherState.regions || []).find((item) => item.id === id);
        if (!region) return '—';
        if (region.available) {
          const temperature = Number(region.temperature);
          return Number.isFinite(temperature) ? Math.round(temperature) + '°' : '—';
        }
        if (region.status === 'loading') return '获取中';
        if (region.errorText) return '失败';
        return '—';
      }

      // 切换胶囊当前展示的地区。
      function selectRegion(id) {
        if (!id || id === settings.islandWeatherActive) return;
        update({ islandWeatherActive: id });
      }

      // 生成地区 id；只在渲染层新增时使用。
      function newRegionId() {
        return (
          'city-' +
          Date.now().toString(36) +
          '-' +
          Math.random().toString(36).slice(2, 6)
        );
      }

      // 添加手动城市地区，并把它设为当前地区。
      function addRegion() {
        const city = String(regionInput.value || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 24);
        if (!city) return;
        const regions = settings.islandWeatherRegions || [];
        if (regions.length >= 6) return;
        if (
          regions.some(
            (region) => (region.city || '').toLowerCase() === city.toLowerCase()
          )
        ) {
          regionInput.value = '';
          return;
        }
        const region = {
          id: newRegionId(),
          name: city.slice(0, 12),
          city,
        };
        update({
          islandWeatherRegions: [...regions, region],
          islandWeatherActive: region.id,
        });
        regionInput.value = '';
      }

      // 添加 / 选中自动定位地区。
      function addAutoRegion() {
        const regions = settings.islandWeatherRegions || [];
        const existing = regions.find((region) => !region.city);
        if (existing) {
          selectRegion(existing.id);
          return;
        }
        if (regions.length >= 6) return;
        const region = { id: 'auto', name: '自动定位', city: '' };
        update({
          islandWeatherRegions: [...regions, region],
          islandWeatherActive: region.id,
        });
      }

      // 删除地区；至少保留一个，删除当前地区时切到第一个。
      function removeRegion(id) {
        const regions = settings.islandWeatherRegions || [];
        if (regions.length <= 1) return;
        const next = regions.filter((region) => region.id !== id);
        if (!next.length) return;
        const active =
          settings.islandWeatherActive === id
            ? next[0].id
            : settings.islandWeatherActive;
        update({ islandWeatherRegions: next, islandWeatherActive: active });
      }

      // 手动刷新天气；最终状态会通过 weather:state 广播回来。
      async function refreshWeather() {
        if (!settings.weatherEnabled) return;
        const next = await api.refreshWeather();
        if (next) Object.assign(weatherState, next);
      }

      // 每日目标对应的杯数（向上取整）。
      const goalCups = computed(() =>
        Math.max(
          1,
          Math.ceil(
            (Number(settings.noticeWaterGoalMl) || 2000) /
              Math.max(1, Number(settings.noticeWaterCupMl) || 250)
          )
        )
      );

      // 自动收回开关：0 表示不自动收回；记住上次开启时的秒数。
      const lastAutoDismiss = ref(8);
      const autoDismissEnabled = computed(
        () => Number(settings.noticeAutoDismiss) > 0
      );

      // 更新自动收回时长，并记录最近一次的非零值。
      function setAutoDismiss(raw) {
        const value = Math.max(4, Math.min(30, Math.round(Number(raw) || 8)));
        lastAutoDismiss.value = value;
        update({ noticeAutoDismiss: value });
      }

      // 切换自动收回；开启时恢复上次时长。
      function toggleAutoDismiss(enabled) {
        if (enabled) {
          update({ noticeAutoDismiss: lastAutoDismiss.value || 8 });
          return;
        }
        if (Number(settings.noticeAutoDismiss) > 0) {
          lastAutoDismiss.value = Number(settings.noticeAutoDismiss);
        }
        update({ noticeAutoDismiss: 0 });
      }

      // 今日饮水进度；杯数来自主进程，目标来自当前设置。
      const waterState = computed(() => {
        const water = noticeState.water || { cups: 0, ml: 0 };
        return {
          cups: Math.max(0, Number(water.cups) || 0),
          ml: Math.max(0, Number(water.ml) || 0),
          goalCups: goalCups.value,
          goalMl: Math.max(1, Number(settings.noticeWaterGoalMl) || 2000),
          cupMl: Math.max(1, Number(settings.noticeWaterCupMl) || 250),
        };
      });

      // 进度条百分比。
      const waterPercent = computed(() =>
        Math.max(
          0,
          Math.min(
            100,
            Math.round(
              (waterState.value.cups / Math.max(1, waterState.value.goalCups)) * 100
            )
          )
        )
      );

      // 快捷键的可读文本。
      function describeShortcut(value) {
        const text =
          window.MiShortcuts && window.MiShortcuts.describeAccelerator
            ? window.MiShortcuts.describeAccelerator(value)
            : '';
        return text || '未绑定';
      }

      // 索引数量按中文千分位展示。
      function formatCount(value) {
        return (Number(value) || 0).toLocaleString('zh-CN');
      }

      // 当前绑定文本：键盘组合或鼠标侧键。
      function bindingText(action) {
        const binding = shotStatus.registered[action] || {};
        if (binding.kind === 'mouse' && binding.mouse) {
          return window.MiShortcuts && window.MiShortcuts.mouseButtonLabel
            ? window.MiShortcuts.mouseButtonLabel(binding.mouse)
            : '鼠标侧键';
        }
        return describeShortcut(binding.accelerator);
      }

      const shotBindingText = computed(() => bindingText('shot'));
      const pinBindingText = computed(() => bindingText('pin'));
      const searchBindingText = computed(() => bindingText('search'));
      const recordingBindingText = computed(() => bindingText('recording'));
      const recordingPauseBindingText = computed(() => bindingText('recordingPause'));
      const recordingStopBindingText = computed(() => bindingText('recordingStop'));
      const saveDirText = computed(() => saveDir.value || '图片目录 / miMoon');
      const recordingDirText = computed(() => recordingDir.value || '图片目录 / miMoon');

      // 键盘绑定是否注册失败（用于录制框标红）。
      function bindingInvalid(action) {
        const binding = shotStatus.registered[action] || {};
        return binding.kind === 'keyboard' && !binding.ok;
      }

      // 绑定状态：空 / 生效 / 失败。
      function shotStateClass(action) {
        const binding = shotStatus.registered[action] || {};
        if (!binding.kind || binding.kind === 'none') return 'empty';
        if (binding.kind === 'mouse') return 'ok';
        return binding.ok ? 'ok' : 'error';
      }

      // 绑定状态文案。
      function shotStateText(action) {
        if (recording.value === action) {
          return action === 'search' || action.startsWith('recording')
            ? '正在录制：按下键盘组合，Esc 取消'
            : '正在录制：按下键盘组合或鼠标侧键，Esc 取消';
        }
        const binding = shotStatus.registered[action] || {};
        if (!binding.kind || binding.kind === 'none') return '未绑定快捷键';
        if (binding.kind === 'mouse') {
          const label =
            window.MiShortcuts && window.MiShortcuts.mouseButtonLabel
              ? window.MiShortcuts.mouseButtonLabel(binding.mouse)
              : '鼠标侧键';
          return '已生效 · ' + label;
        }
        return binding.ok ? '已生效' : binding.error || '组合键未生效';
      }

      // 临时提示，几秒后自动消失。
      function flashShotHint(text) {
        shotHint.value = text;
        clearTimeout(shotHintTimer);
        shotHintTimer = setTimeout(() => {
          shotHint.value = '';
        }, 2400);
      }

      // 合并主进程广播的快捷键状态。
      function applyShotStatus(next) {
        if (!next || !next.registered) return;
        shotStatus.registered = next.registered;
      }

      // 读取截图状态与保存目录。
      async function refreshShotState() {
        const state = await api.getShotState();
        if (!state) return;
        if (state.status) applyShotStatus(state.status);
        saveDir.value = state.saveDir || '';
        recordingDir.value = state.recordingSaveDir || '';
      }

      // 开始录制：接下来的键盘组合或鼠标侧键会覆盖当前绑定。
      async function beginRecording(action) {
        if (recording.value === action) {
          stopRecording();
          return;
        }
        recording.value = action;
        await api.setShotRecording(action);
        flashShotHint(
          action === 'search' || action.startsWith('recording')
            ? '按下键盘组合，Esc 取消'
            : '按下键盘组合或鼠标侧键，Esc 取消'
        );
      }

      // 停止录制并让主进程恢复快捷键注册。
      function stopRecording() {
        if (!recording.value) return;
        recording.value = null;
        api.setShotRecording(null);
      }

      // 主进程识别到侧键后写入设置，并清空键盘组合（二选一）。
      async function onShotMouse(payload) {
        if (!payload || !recording.value) return;
        const action = String(payload.action || '');
        if (action !== recording.value) return;
        // 本地搜索与录屏只支持键盘组合；侧键录制时提示用户改用键盘。
        if (action === 'search' || action.startsWith('recording')) {
          const label = {
            search: '搜索',
            recording: '录屏',
            recordingPause: '暂停/继续',
            recordingStop: '停止录屏',
          }[action];
          flashShotHint(label + '快捷键只支持键盘组合');
          return;
        }
        const button = payload.button;
        if (!button) return;
        const values =
          action === 'shot'
            ? { shotMouseButton: button, shotHotkey: '' }
            : { pinMouseButton: button, pinHotkey: '' };
        stopRecording();
        await update(values);
        flashShotHint('已绑定鼠标侧键');
        window.setTimeout(refreshShotState, 120);
      }

      // 录制键盘组合：必须带修饰键，或使用功能键 / PrintScreen；写入时清空侧键。
      async function onRecordKey(event) {
        if (!recording.value) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          stopRecording();
          return;
        }
        if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(event.key)) return;
        const next =
          window.MiShortcuts && window.MiShortcuts.acceleratorFromEvent
            ? window.MiShortcuts.acceleratorFromEvent(event)
            : '';
        if (!next) {
          flashShotHint('需要 Ctrl / Alt / Shift + 字母，或 F1–F12 / PrintScreen');
          return;
        }
        const action = recording.value;
        const conflict = shortcutConflict(action, next);
        if (conflict) {
          flashShotHint('与「' + conflict + '」快捷键冲突，请换一个组合');
          return;
        }
        const field = {
          shot: 'shotHotkey',
          pin: 'pinHotkey',
          recording: 'recordingHotkey',
          recordingPause: 'recordingPauseHotkey',
          recordingStop: 'recordingStopHotkey',
          search: 'fileSearchHotkey',
        }[action];
        const values =
          action === 'shot'
            ? { [field]: next, shotMouseButton: '' }
            : action === 'pin'
              ? { [field]: next, pinMouseButton: '' }
              : { [field]: next };
        stopRecording();
        await update(values);
        window.setTimeout(refreshShotState, 120);
      }

      // 应用内四个全局快捷键不能重复；写入设置前直接指出冲突的是哪个动作。
      function shortcutConflict(action, accelerator) {
        const normalize = window.MiShortcuts && window.MiShortcuts.normalizeAccelerator;
        const wanted = normalize ? normalize(accelerator) : accelerator;
        if (!wanted) return '';
        const fields = [
          ['shot', '截图', settings.shotHotkey],
          ['pin', '贴图', settings.pinHotkey],
          ['search', '搜索', settings.fileSearchHotkey],
          ['recording', '录屏', settings.recordingHotkey],
          ['recordingPause', '暂停/继续录屏', settings.recordingPauseHotkey],
          ['recordingStop', '停止录屏', settings.recordingStopHotkey],
        ];
        const conflict = fields.find(
          ([id, label, value]) =>
            id !== action &&
            value &&
            (normalize ? normalize(value) : value) === wanted
        );
        return conflict ? conflict[1] : '';
      }

      // 清除一项动作的键盘与侧键绑定。
      function clearShot(action) {
        stopRecording();
        if (action === 'shot') {
          update({ shotHotkey: '', shotMouseButton: '' });
          return;
        }
        if (action === 'search') {
          update({ fileSearchHotkey: '' });
          return;
        }
        if (action === 'recording') {
          update({ recordingHotkey: '' });
          return;
        }
        if (action === 'recordingPause') {
          update({ recordingPauseHotkey: '' });
          return;
        }
        if (action === 'recordingStop') {
          update({ recordingStopHotkey: '' });
          return;
        }
        update({ pinHotkey: '', pinMouseButton: '' });
      }

      function changeHistoryLimit(event) {
        const limit = Number(event.target.value);
        if (limit < settings.shotHistoryLimit &&
            !window.confirm(limit ? '减少数量会删除较早的截图，继续吗？' : '关闭后会清空本地截图历史，继续吗？')) {
          event.target.value = String(settings.shotHistoryLimit);
          return;
        }
        update({ shotHistoryLimit: limit });
      }

      function changeRecordingSegment(event) {
        update({ recordingSegmentMinutes: Number(event.target.value) || 0 });
      }

      function applyGameRecording() {
        stopRecording();
        update({ recordingResolution: '4k', recordingFps: 60, recordingQuality: 'high' });
      }

      function openRecordingLibrary() {
        stopRecording();
        api.openRecordingLibrary();
      }

      // 从设置页立即截图。
      async function startShot(history = false) {
        stopRecording();
        const result = history ? await api.openShotHistory() : await api.startShot();
        if (result && result.ok === false) {
          flashShotHint(result.reason || '暂时无法截图');
        }
      }

      // 把剪贴板图片贴到屏幕上。
      async function pinClipboard() {
        stopRecording();
        const result = await api.pinClipboard();
        if (result && result.ok === false) {
          flashShotHint(
            result.reason === 'empty'
              ? '剪贴板里没有图片，也还没有可重复贴的截图'
              : '暂时无法贴图'
          );
        }
      }

      // 选择自定义保存目录。
      async function pickShotDir() {
        const result = await api.pickShotDir();
        if (!result || !result.ok) return;
        await update({ shotSaveDir: result.path || '' });
        await refreshShotState();
      }

      // 在资源管理器中打开保存目录。
      function openShotDir() {
        api.openShotDir();
      }

      // 选择 / 打开录屏保存目录。
      async function pickRecordingDir() {
        const result = await api.pickRecordingDir();
        if (!result || !result.ok) return;
        await update({ recordingSaveDir: result.path || '' });
        await refreshShotState();
      }

      function openRecordingDir() {
        api.openRecordingDir();
      }

      // 只恢复录屏相关默认值，不影响截图标注与截图保存设置。
      function resetRecordingDefaults() {
        stopRecording();
        update({
          recordingHotkey: DEFAULTS.recordingHotkey,
          recordingPauseHotkey: DEFAULTS.recordingPauseHotkey,
          recordingStopHotkey: DEFAULTS.recordingStopHotkey,
          recordingSegmentMinutes: 0,
          recordingSaveDir: '',
          recordingShowMouse: false,
          recordingMouseEffect: 'ripple',
          recordingShowKeys: false,
          recordingResolution: 'source',
          recordingFps: 30,
          recordingQuality: 'standard',
        });
        window.setTimeout(refreshShotState, 120);
      }

      // 读取本地搜索索引状态与默认位置。
      async function refreshSearchState() {
        const state = await api.getSearchState();
        if (!state) return;
        if (state.status) searchStatus.value = state.status;
        if (Array.isArray(state.defaults) && state.defaults.length) {
          searchDefaults.value = state.defaults;
        }
      }

      // 从设置页立即打开搜索窗口。
      function openSearchFromSettings() {
        stopRecording();
        api.openSearch();
      }

      // 通过系统目录选择器添加索引位置。
      async function addSearchRoot() {
        stopRecording();
        const beforeRoots = searchRootList.value.slice();
        const result = await api.pickSearchRoot();
        if (!result || !result.ok || !result.path) return;
        const next = searchRootList.value.slice();
        if (!next.some((root) => root.toLowerCase() === String(result.path).toLowerCase())) {
          next.push(result.path);
        }
        await update({ fileSearchRoots: next });
        const changed = JSON.stringify(beforeRoots) !== JSON.stringify(searchRootList.value);
        flashShotHint(changed ? '已更新搜索位置' : '已在搜索范围内');
        refreshSearchState().catch(() => {});
      }

      // 移除一个索引位置；下一个位置如果被外层目录覆盖会继续保持去重。
      async function removeSearchRoot(root) {
        const next = searchRootList.value.filter((item) => item !== root);
        await update({ fileSearchRoots: next });
        flashShotHint('已移除搜索位置');
        refreshSearchState().catch(() => {});
      }

      // 恢复首次启动时的用户目录范围。
      async function resetSearchRoots() {
        if (!searchDefaults.value.length) {
          flashShotHint('没有可恢复的默认位置');
          return;
        }
        await update({ fileSearchRoots: searchDefaults.value.slice() });
        flashShotHint('已恢复默认搜索位置');
        refreshSearchState().catch(() => {});
      }

      // 强制重建索引。
      async function rebuildSearch() {
        const state = await api.rebuildSearchIndex();
        if (state) searchStatus.value = state;
        flashShotHint('正在重建文件索引…');
      }

      // 从设置页打开格式转换窗口。
      function openConvertFromSettings() {
        stopRecording();
        api.openConvert();
      }

      // 从设置页打开网络代理窗口。
      function openNetworkFromSettings() {
        stopRecording();
        api.openNetwork();
      }

      // 选择默认输出文件夹；失败时就地提示，不弹系统对话框。
      async function pickConvertDir() {
        const result = await api.convertPickFolder();
        if (!result) return;
        if (result.ok && result.path) {
          await update({ convertOutputDir: result.path, convertOutputMode: 'folder' });
          return;
        }
        if (result.error) flashShotHint(result.error);
      }

      // 恢复截图相关默认值。
      function resetShotDefaults() {
        stopRecording();
        update({
          shotHotkey: 'Alt+Shift+A',
          pinHotkey: 'Alt+Shift+V',
          recordingHotkey: 'Ctrl+Alt+R',
          recordingPauseHotkey: 'Ctrl+Alt+P',
          recordingStopHotkey: 'Ctrl+Alt+S',
          recordingSegmentMinutes: 0,
          recordingSaveDir: '',
          recordingShowMouse: false,
          recordingMouseEffect: 'ripple',
          recordingShowKeys: false,
          recordingResolution: 'source',
          recordingFps: 30,
          recordingQuality: 'standard',
          shotMouseButton: '',
          pinMouseButton: '',
          shotHistoryLimit: 10,
          shotAutoSave: false,
          shotSaveDir: '',
          shotHideSelf: true,
          shotColor: '#f2483a',
          shotLineWidth: 3,
          shotMosaicSize: 12,
        });
        window.setTimeout(refreshShotState, 120);
      }

      // 设置页里的灵动岛通知预览布局。
      const previewContext = {
        stage: { width: 300, height: 200 },
        visible: { left: 0, top: 0, right: 300, bottom: 200 },
        demoBall: { x: 232, y: 100 },
      };

      // 预览通知内容：跟随当前类型、文案与喝水进度。
      const previewPayload = computed(() => {
        const isWater = previewType.value === 'water';
        return {
          id: 'preview-' + previewKey.value,
          type: previewType.value,
          message: isWater ? settings.noticeWaterText : settings.noticeSedentaryText,
          autoDismissMs: 0,
          water: {
            cups: waterState.value.cups,
            ml: waterState.value.ml,
            goalCups: waterState.value.goalCups,
            goalMl: waterState.value.goalMl,
            cupMl: waterState.value.cupMl,
            mode: settings.noticeWaterMode,
          },
        };
      });

      // 重新播放设置页预览。
      function playPreview() {
        previewActive.value = false;
        previewKey.value += 1;
        nextTick(() => {
          previewActive.value = true;
        });
      }

      // 切换预览类型并立即重播。
      function choosePreview(type) {
        previewType.value = type === 'sedentary' ? 'sedentary' : 'water';
        playPreview();
      }

      // 计算“小球外形”标题右侧的实时形状预览。
      const shapePreview = computed(() => {
        const shape = window.MiBallShape
          ? window.MiBallShape.get(settings)
          : { x: 10, y: 10, width: 280, height: 280, rx: 140, ry: 140 };
        const theme = window.MiTheme ? window.MiTheme.resolve(settings.theme) : 'light';
        const palette = window.MiBallColors
          ? window.MiBallColors.get(settings.ballColor, theme, settings.ballMaterial)
          : { base: '#efedf8' };
        return {
          ...shape,
          fill: palette.base,
          stroke:
            settings.ballMaterial === 'classic' && settings.ballColor === 'white' && theme !== 'dark'
              ? 'rgba(80,90,110,.22)'
              : theme === 'dark'
                ? 'rgba(255,255,255,.34)'
                : 'rgba(255,255,255,.72)',
          viewBox: (() => {
            const pad = 12;
            const left = Math.min(shape.x, 0) - pad;
            const top = Math.min(shape.y, 0) - pad;
            const right = Math.max(shape.x + shape.width, 300) + pad;
            const bottom = Math.max(shape.y + shape.height, 300) + pad;
            return `${left} ${top} ${right - left} ${bottom - top}`;
          })(),
        };
      });
      const side = ref('right');
      const visible = ref(false);
      const customInput = ref('');
      // 计算设置面板位置与可见状态。
      const cardStyle = computed(() => ({
        '--slide': side.value === 'left' ? '24px' : '-24px',
      }));
      let leaveTimer = 0;
      let shotHintTimer = 0;
      let unwatchSystem = null;

      const themes = [
        { value: 'light', label: '白昼' },
        { value: 'dark', label: '黑夜' },
        { value: 'system', label: '跟随系统' },
      ];
      const positions = [
        { value: 'free', label: '自由' },
        { value: 'top', label: '顶部' },
        { value: 'left', label: '左侧' },
        { value: 'right', label: '右侧' },
      ];
      const colors = ['#1b1b22', '#3b2d27', '#1f3a5f', '#5b2d55', '#2f4f3f', '#ffffff'];
      const ballColors = window.MiBallColors ? window.MiBallColors.list : [];
      const avoidApps = [
        { id: 'chrome', label: 'Google Chrome' },
        { id: 'edge', label: 'Microsoft Edge' },
      ];

      const icon = (name) => icons[name] || '';

      // 左键快捷菜单可选入口；与 BallView 的 MENU_ITEMS 保持同样的文案、图标与配色。
      const BALL_MENU_MAX = 6;
      const BALL_MENU_OPTIONS = [
        { label: '新建', title: '快速创建任务', icon: 'squaresPlus', action: 'openQuickCreate', color: '#078666' },
        { label: '搜索', title: '搜索本地文件', icon: 'search', action: 'openSearch', color: '#2877e0' },
        { label: '工作台', title: '打开工作台', icon: 'workbench', action: 'openWorkbench', color: '#da7832' },
        { label: '小工具', title: '打开小工具', icon: 'square2Stack', action: 'openWidgets', color: '#8061d8' },
        { label: '转换', title: '打开格式转换', icon: 'arrowPath', action: 'openConvert', color: '#cb527d' },
        { label: '网络', title: '打开网络代理', icon: 'globe', action: 'openNetwork', color: '#0b8a9a' },
        { label: '设置', title: '打开设置', icon: 'settings', action: 'openSettings', color: '#52637d' },
      ];
      const ballMenuSelection = computed(() => {
        const selected = Array.isArray(settings.ballMenuItems) ? settings.ballMenuItems : [];
        return BALL_MENU_OPTIONS.filter((item) => selected.includes(item.action)).map(
          (item) => item.action
        );
      });
      const ballMenuChecked = (action) => ballMenuSelection.value.includes(action);
      const ballMenuOptionDisabled = (action) =>
        ballMenuChecked(action)
          ? ballMenuSelection.value.length <= 1
          : ballMenuSelection.value.length >= BALL_MENU_MAX;
      // 保持固定顺序保存；已选满时不再接收新入口，只剩一个时保留它。
      function toggleBallMenuItem(action, checked) {
        if (!BALL_MENU_OPTIONS.some((item) => item.action === action)) return;
        const selected = new Set(ballMenuSelection.value);
        if (checked) {
          if (selected.size >= BALL_MENU_MAX) return;
          selected.add(action);
        } else {
          if (selected.size <= 1) return;
          selected.delete(action);
        }
        update({
          ballMenuItems: BALL_MENU_OPTIONS.filter((item) => selected.has(item.action)).map(
            (item) => item.action
          ),
        });
      }

      // 应用设置面板的当前主题。
      function applyTheme() {
        window.MiTheme.apply(settings.theme);
      }

      // 更新并持久化一项或多项设置。
      async function update(patch) {
        // Vue 的数组/对象是 Proxy，不能直接结构化克隆给 IPC；先转成普通 JSON。
        const payload = JSON.parse(JSON.stringify(patch == null ? {} : patch));
        const next = await api.updateSettings(payload);
        if (next) Object.assign(settings, next);
      }

      async function clearLyricsCache() {
        if (typeof api.clearLyricsCache !== 'function') return;
        const result = await api.clearLyricsCache();
        flashShotHint(result && result.ok ? '已清理歌词缓存' : '清理失败');
      }

      // 应用状态文案：未找到 / 已找到未运行 / 运行中。
      function messageAppState(app) {
        if (!app || !app.path) return '未找到程序';
        return app.running ? '运行中 · 已监听' : '已找到 · 未运行';
      }

      // 合并主进程推送的消息状态。
      function applyMessageState(state) {
        if (!state) return;
        if (state.status) Object.assign(messageStatus, state.status);
        if (Array.isArray(state.active)) messageActive.value = state.active;
        if (Array.isArray(state.apps)) messageApps.value = state.apps;
      }

      // 重新检测已安装/运行中的应用与图标。
      async function scanMessageApps() {
        if (messageScanning.value) return;
        messageScanning.value = true;
        try {
          const result = await api.scanMessageApps();
          if (result) {
            if (Array.isArray(result.apps)) messageApps.value = result.apps;
            applyMessageState(result.state);
          }
        } finally {
          messageScanning.value = false;
        }
      }

      // 切换某个应用的消息监听开关。
      async function toggleMessageApp(app, checked) {
        if (!app) return;
        const enabled = Boolean(checked);
        messageApps.value = messageApps.value.map((item) =>
          item.id === app.id ? { ...item, enabled } : item
        );
        const configs = (settings.messageApps || []).map((item) =>
          item.id === app.id ? { ...item, enabled } : item
        );
        await update({ messageApps: configs });
      }

      // 为预置应用指定路径，或添加自定义程序。
      async function pickMessageApp(app) {
        const result = await api.pickMessageApp(app ? app.id : '');
        if (!result || !result.ok) return;
        if (result.settings) Object.assign(settings, result.settings);
        if (Array.isArray(result.apps)) messageApps.value = result.apps;
        applyMessageState(result.state);
      }

      // 添加自定义程序。
      function addMessageApp() {
        return pickMessageApp(null);
      }

      // 移除自定义应用；预置应用只能关闭开关。
      async function removeMessageApp(app) {
        if (!app) return;
        const result = await api.removeMessageApp(app.id);
        if (!result || !result.ok) return;
        if (Array.isArray(result.apps)) messageApps.value = result.apps;
        applyMessageState(result.state);
      }

      // 设置页「测试」：模拟一条消息，关闭设置后出现在小球旁。
      async function testMessageApp(app) {
        if (!app) return;
        const result = await api.testMessageApp(app.id);
        if (result) applyMessageState(result.state);
      }

      // 恢复外观区域的系统默认配置。
      async function resetAppearanceDefaults() {
        await update({
          theme: 'light',
          position: 'top',
          ballMargin: 3,
          barMargin: 3,
          size: 36,
          ballShape: 'round',
          ballRadius: 78,
          pillWidth: 280,
          pillHeight: 180,
          pillRadius: 100,
          ballColor: 'white',
          ballMaterial: 'classic',
          eyeColor: '#1b1b22',
          handsEnabled: false,
          handsTypingEnabled: false,
          handsKeycapsEnabled: true,
          handsFollowEnabled: true,
          ballExpressionEnabled: true,
          ballMotionLevel: 'standard',
          ballSpeakEnabled: true,
          ballMusicDance: true,
          lyricsEnabled: false,
          lyricsMode: 'chip',
          lyricsOnlineMatch: false,
          lyricsCardPlayback: false,
          ballThrowEnabled: true,
          ballMenuItems: [...DEFAULT.ballMenuItems],
        });
      }

      // 切换内置应用的自动避让开关。
      function toggleAvoidApp(id, checked) {
        const apps = new Set(settings.avoidApps || []);
        if (checked) apps.add(id);
        else apps.delete(id);
        update({ avoidApps: Array.from(apps) });
      }

      // 更新小球或避让条的边距。
      function setMargin(key, raw) {
        const value = Math.max(0, Math.min(32, Math.round(Number(raw) || 0)));
        update({ [key]: value });
      }

      // 更新数值型设置并限制范围。
      function setNumber(key, raw, min, max) {
        const value = Math.max(min, Math.min(max, Math.round(Number(raw) || min)));
        update({ [key]: value });
      }

      // 划词翻译总开关：打开即视为同意把选中文字发往讯飞。
      function toggleTranslate(checked) {
        translateMessage.value = '';
        update({ translateEnabled: checked === true, translateConsent: checked === true });
      }

      // 保存讯飞凭据：三项都必填；主进程校验后只留密文。
      async function saveTranslateCredentials() {
        if (translateSaving.value) return;
        const appId = translateForm.appId.trim();
        const apiKey = translateForm.apiKey.trim();
        const apiSecret = translateForm.apiSecret.trim();
        if (!appId || !apiKey || !apiSecret) {
          translateMessage.value = 'APPID、APIKey、APISecret 都要填';
          return;
        }
        translateSaving.value = true;
        translateMessage.value = '';
        try {
          const result = await api.saveTranslateCredentials({ appId, apiKey, apiSecret });
          if (!result || !result.ok) {
            translateMessage.value = (result && result.message) || '保存失败，检查一下凭据';
            return;
          }
          hasTranslateCredentials.value = true;
          settings.translateAppId = appId;
          translateForm.apiKey = '';
          translateForm.apiSecret = '';
          translateMessage.value = '已保存，选中文字试试';
        } finally {
          translateSaving.value = false;
        }
      }

      // 把主进程返回的 AI 状态同步到页面；密钥输入框始终保持空白。
      function applyAiState(state) {
        if (!state || typeof state !== 'object') return;
        Object.assign(aiState, state);
        aiForm.baseUrl = aiState.baseUrl || 'https://api.deepseek.com';
        aiForm.textModel = aiState.textModel || 'deepseek-chat';
        aiForm.visionModel = aiState.visionModel || '';
      }

      // 保存 AI 配置；overrides 用于开关切换时只改对应字段。
      async function saveAiConfig(overrides = {}) {
        if (aiSaving.value) return;
        aiSaving.value = true;
        aiMessage.value = '';
        const enabled =
          typeof overrides.enabled === 'boolean' ? overrides.enabled : aiState.enabled === true;
        const consent =
          typeof overrides.consent === 'boolean'
            ? overrides.consent
            : enabled;
        const includeFullscreen =
          typeof overrides.includeFullscreen === 'boolean'
            ? overrides.includeFullscreen
            : aiState.includeFullscreen !== false;
        const includeTaskContext =
          typeof overrides.includeTaskContext === 'boolean'
            ? overrides.includeTaskContext
            : aiState.includeTaskContext !== false;
        const includeCalendarContext =
          typeof overrides.includeCalendarContext === 'boolean'
            ? overrides.includeCalendarContext
            : aiState.includeCalendarContext !== false;
        try {
          const result = await api.saveAiConfig({
            baseUrl: aiForm.baseUrl.trim(),
            apiKey: aiForm.apiKey.trim(),
            textModel: aiForm.textModel.trim(),
            visionModel: aiForm.visionModel.trim(),
            enabled,
            consent,
            includeFullscreen,
            includeTaskContext,
            includeCalendarContext,
          });
          if (!result || !result.ok) {
            aiMessage.value = (result && result.message) || '保存失败，请检查配置';
            aiState.enabled = enabled;
            aiState.consent = consent;
            return;
          }
          applyAiState(result.state);
          aiForm.apiKey = '';
          if (result.state.ready) {
            aiMessage.value = '已保存，截图里点击「看一看」即可使用';
          } else if (!result.state.hasKey) {
            aiMessage.value = '已保存配置，再填写 API Key 后即可启用';
          } else {
            aiMessage.value = '已保存，打开「看一看」开关后即可使用';
          }
        } catch {
          aiMessage.value = '保存失败，请稍后重试';
        } finally {
          aiSaving.value = false;
        }
      }

      // 启用总开关同时记录知情同意；关闭只停用，不删除 Key。
      function toggleAiEnabled(checked) {
        aiState.enabled = checked === true;
        aiState.consent = checked === true;
        saveAiConfig({ enabled: checked === true, consent: checked === true });
      }

      // 修改全屏辅助上下文的默认开关。
      function toggleAiFullscreen(checked) {
        aiState.includeFullscreen = checked === true;
        saveAiConfig({ includeFullscreen: checked === true });
      }

      // 独立授权是否读取任务工作台摘要。
      function toggleAiTaskContext(checked) {
        aiState.includeTaskContext = checked === true;
        saveAiConfig({ includeTaskContext: checked === true });
      }

      // 独立授权是否读取日历摘要并检查日程冲突。
      function toggleAiCalendarContext(checked) {
        aiState.includeCalendarContext = checked === true;
        saveAiConfig({ includeCalendarContext: checked === true });
      }

      // 用已保存的接口与 Key 发一次最小文本请求。
      async function testAiConnection() {
        if (aiTesting.value) return;
        aiTesting.value = true;
        aiMessage.value = '';
        try {
          const result = await api.testAiConnection();
          if (result && result.ok) {
            aiMessage.value = '连接成功';
            return;
          }
          aiMessage.value = (result && result.message) || '连接失败，请检查配置';
        } catch {
          aiMessage.value = '连接失败，请稍后重试';
        } finally {
          aiTesting.value = false;
        }
      }

      // 清除本机保存的 API Key。
      async function clearAiApiKey() {
        if (aiSaving.value) return;
        aiSaving.value = true;
        aiMessage.value = '';
        try {
          const result = await api.clearAiApiKey();
          if (!result || !result.ok) {
            aiMessage.value = (result && result.message) || '清除失败';
            return;
          }
          applyAiState(result.state);
          aiMessage.value = 'API Key 已清除';
        } catch {
          aiMessage.value = '清除失败，请稍后重试';
        } finally {
          aiSaving.value = false;
        }
      }

      // 添加自定义避让进程。
      function addCustomProcess() {
        const name = customInput.value
          .trim()
          .toLowerCase()
          .replace(/\.exe$/i, '')
          .replace(/[^a-z0-9._ -]/g, '')
          .slice(0, 40);
        if (!name) return;
        if (!settings.avoidCustom.includes(name)) {
          update({ avoidCustom: [...settings.avoidCustom, name] });
        }
        customInput.value = '';
      }

      // 移除自定义避让进程。
      function removeCustomProcess(name) {
        update({ avoidCustom: settings.avoidCustom.filter((item) => item !== name) });
      }

      // 从当前窗口缩略图里选一个窗口，把它所属的进程加入避让名单。
      async function pickAvoidProcess() {
        const result = await api.pickAvoidProcess();
        if (!result || !result.ok) return;
        const name = String(result.name || '')
          .toLowerCase()
          .replace(/\.exe$/i, '')
          .replace(/[^a-z0-9._ -]/g, '')
          .slice(0, 40);
        if (!name || settings.avoidCustom.includes(name)) return;
        await update({ avoidCustom: [...settings.avoidCustom, name] });
      }

      // 请求关闭设置面板。
      function close() {
        api.closeSettings();
      }

      // 退出 miMoon。
      function quit() {
        api.quit();
      }

      // 关于页的更新状态文案。
      const updateStatusText = computed(() => {
        const phase = updateInfo.phase;
        if (phase === 'available' && updateInfo.latest) {
          return `发现新版本 ${updateInfo.latest.version}`;
        }
        if (phase === 'downloading' && updateInfo.download) {
          return `正在下载 ${updateInfo.download.percent || 0}%`;
        }
        if (phase === 'ready') return '更新已下载，等待安装';
        if (phase === 'checking') return '正在检查更新…';
        if (phase === 'up-to-date') return '已是最新版本';
        if (phase === 'applying') return '正在应用更新…';
        if (phase === 'error') return '检查更新失败';
        if (phase === 'disabled') return '自动更新未启用';
        return '尚未检查更新';
      });

      // 打开更新窗口；由主进程决定是检查还是展示已发现版本。
      function openUpdate() {
        api.openUpdateWindow();
      }

      // 透明窗口在 Windows 上可能吞掉原生标题栏拖动。固定按下时的屏幕偏移，避免窗口移动后累加误差。
      function startWindowDrag(event) {
        if (event.button !== 0 || !event.isPrimary || event.target.closest('button')) return;
        const header = event.currentTarget;
        const offsetX = event.screenX - window.screenX;
        const offsetY = event.screenY - window.screenY;
        const move = (e) => {
          if (e.pointerId !== event.pointerId) return;
          window.moveTo(Math.round(e.screenX - offsetX), Math.round(e.screenY - offsetY));
        };
        header.setPointerCapture(event.pointerId);
        header.addEventListener('pointermove', move);
        header.addEventListener('lostpointercapture', () => {
          header.removeEventListener('pointermove', move);
        }, { once: true });
      }

      // 处理设置面板内的键盘操作。
      function onKey(event) {
        if (event.key === 'Escape' && !document.querySelector('select:open')) close();
      }

      watch(() => settings.theme, applyTheme);

      // 加载设置并注册主进程事件。
      onMounted(async () => {
        motionQuery.addEventListener('change', updateMotionPreference);
        alignNavGlass();
        navResizeObserver = new ResizeObserver(alignNavGlass);
        if (settingsNav.value) navResizeObserver.observe(settingsNav.value);
        const [state, info, notice, weatherSnapshot, messageSnapshot, aiSnapshot] = await Promise.all([
          api.getSettings(),
          api.getAppInfo(),
          api.getNoticeState(),
          api.getWeather(),
          api.getMessageState(),
          api.getAiState(),
        ]);
        if (state) {
          if (state.settings) Object.assign(settings, state.settings);
          side.value = state.side || 'right';
          hasTranslateCredentials.value = Boolean(state.hasTranslateCredentials);
          translateForm.appId = settings.translateAppId || '';
        }
        if (info) Object.assign(appInfo, info);
        if (notice) Object.assign(noticeState, notice);
        if (weatherSnapshot) Object.assign(weatherState, weatherSnapshot);
        if (messageSnapshot) applyMessageState(messageSnapshot);
        applyAiState(aiSnapshot);
        scanMessageApps().catch(() => {});

        const updateState = await api.getUpdateState();
        if (updateState) Object.assign(updateInfo, updateState);

        applyTheme();
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (settings.theme === 'system') applyTheme();
        });

        window.setTimeout(() => { visible.value = true; }, 30);
        window.addEventListener('keydown', onKey);
        window.addEventListener('keydown', onRecordKey, true);
        // contextBridge 会复制回调返回值，不能把 Object.assign 返回的 Vue Proxy 传回去。
        api.onSettings((next) => {
          Object.assign(settings, next);
        });
        api.onShotStatus(applyShotStatus);
        api.onShotMouseCapture((payload) => onShotMouse(payload));
        refreshShotState().catch(() => {});
        // 本地搜索索引状态：设置页与搜索窗共用同一份进度广播。
        api.onSearchStatus((next) => {
          if (next) searchStatus.value = next;
        });
        refreshSearchState().catch(() => {});
        api.onNoticeState((next) => {
          Object.assign(noticeState, next);
        });
        api.onWeatherState((next) => {
          Object.assign(weatherState, next);
        });
        api.onUpdateState((next) => {
          Object.assign(updateInfo, next);
        });
        api.onMessageState(applyMessageState);
        api.onSettingsEnter((payload) => {
          // 关闭动画未结束就再次打开，不能让上一次的计时器把新面板收起。
          clearTimeout(leaveTimer);
          cancelPageSwitch();
          side.value = payload && payload.side ? payload.side : side.value;
          view.value = 'appearance';
          appearanceTab.value = '外观';
          nextTick(alignNavGlass);
          visible.value = true;
          stopRecording();
          scanMessageApps().catch(() => {});
        });
        api.onSettingsLeave(() => {
          clearTimeout(leaveTimer);
          cancelPageSwitch();
          stopTyping();
          visible.value = false;
          leaveTimer = window.setTimeout(() => api.settingsClosed(), 320);
        });
      });

      // 卸载时移除事件监听和定时器。
      onBeforeUnmount(() => {
        motionQuery.removeEventListener('change', updateMotionPreference);
        navResizeObserver?.disconnect();
        cancelPageSwitch();
        clearTimeout(leaveTimer);
        clearTimeout(shotHintTimer);
        stopRecording();
        if (unwatchSystem) unwatchSystem();
        window.removeEventListener('keydown', onKey);
        window.removeEventListener('keydown', onRecordKey, true);
      });

      return {
        settings,
        appInfo,
        updateInfo,
        noticeState,
        noticeTheme,
        weatherState,
        weatherLoading,
        weatherSummary,
        weatherUpdatedText,
        contentSummary,
        calendarFormats: CALENDAR_FORMATS,
        demoBallStyle,
        regionInput,
        hasAutoRegion,
        regionWeatherText,
        selectRegion,
        addRegion,
        addAutoRegion,
        removeRegion,
        refreshWeather,
        goalCups,
        autoDismissEnabled,
        setAutoDismiss,
        toggleAutoDismiss,
        waterState,
        waterPercent,
        previewType,
        previewActive,
        previewKey,
        previewPayload,
        previewContext,
        playPreview,
        choosePreview,
        updateStatusText,
        openUpdate,
        view,
        page,
        pages: PAGES,
        settingsNav,
        navGlass,
        settingsMain,
        selectPage,
        activeTab,
        currentTab,
        lyricsPreview,
        footerText,
        pureModeOn,
        shapePreview,
        livePreview,
        previewScene,
        motionPreview,
        motionLevels,
        motionReduced,
        previewMotion,
        selectMotion,
        playTyping,
        appearanceTab,
        ballMenuSelection,
        ballMenuItemOptions: BALL_MENU_OPTIONS,
        ballMenuMax: BALL_MENU_MAX,
        ballMenuChecked,
        ballMenuOptionDisabled,
        toggleBallMenuItem,
        materials,
        ballMaterials,
        materialSwatch,
        side,
        visible,
        cardStyle,
        themes,
        positions,
        colors,
        ballColors,
        avoidApps,
        customInput,
        icon,
        update,
        hasTranslateCredentials,
        translateForm,
        translateSaving,
        translateMessage,
        toggleTranslate,
        saveTranslateCredentials,
        aiState,
        aiForm,
        aiSaving,
        aiTesting,
        aiMessage,
        saveAiConfig,
        toggleAiEnabled,
        toggleAiFullscreen,
        toggleAiTaskContext,
        toggleAiCalendarContext,
        testAiConnection,
        clearAiApiKey,
        messageApps,
        messageActive,
        messagePreview,
        messageStatus,
        messageScanning,
        messageStatusText,
        messageAppState,
        scanMessageApps,
        toggleMessageApp,
        pickMessageApp,
        addMessageApp,
        removeMessageApp,
        testMessageApp,
        resetAppearanceDefaults,
        toggleAvoidApp,
        addCustomProcess,
        removeCustomProcess,
        pickAvoidProcess,
        setMargin,
        setNumber,
        recording,
        clearLyricsCache,
        shotColors,
        shotWidths,
        shotMosaicSizes,
        shotBindingText,
        pinBindingText,
        searchBindingText,
        recordingBindingText,
        recordingPauseBindingText,
        recordingStopBindingText,
        saveDirText,
        recordingDirText,
        searchStatusText,
        searchRootList,
        openSearchFromSettings,
        openConvertFromSettings,
        openNetworkFromSettings,
        addSearchRoot,
        removeSearchRoot,
        resetSearchRoots,
        rebuildSearch,
        bindingInvalid,
        shotStateClass,
        shotStateText,
        beginRecording,
        clearShot,
        startShot,
        changeHistoryLimit,
        changeRecordingSegment,
        applyGameRecording,
        openRecordingLibrary,
        pinClipboard,
        pickShotDir,
        openShotDir,
        pickRecordingDir,
        openRecordingDir,
        resetRecordingDefaults,
        resetShotDefaults,
        startWindowDrag,
        close,
        quit,
      };
    },
  };

  window.MiSettingsView = SettingsView;
})();
