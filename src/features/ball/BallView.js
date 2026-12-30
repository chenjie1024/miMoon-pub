// 悬浮球渲染与交互：拖动、菜单、视线、避让状态和粒子动画。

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
    theme: 'light',
    position: 'top',
    ballExpressionEnabled: true,
    ballMotionLevel: 'standard',
    ballMusicDance: true,
    ballMenuItems: [
      'openQuickCreate',
      'openSearch',
      'openWorkbench',
      'openWidgets',
      'openNetwork',
      'openSettings',
    ],
  };

  const api = window.mimoon;
  const icons = window.HeroIcons;
  const PARTICLE_COUNT = 300;
  const MENU_ITEMS = [
    { label: '新建', title: '快速创建任务', icon: 'squaresPlus', action: 'openQuickCreate', color: '#078666' },
    { label: '搜索', title: '搜索本地文件', icon: 'search', action: 'openSearch', color: '#2877e0' },
    { label: '工作台', title: '打开工作台', icon: 'workbench', action: 'openWorkbench', color: '#da7832' },
    { label: '小工具', title: '打开小工具', icon: 'square2Stack', action: 'openWidgets', color: '#8061d8' },
    { label: '转换', title: '打开格式转换', icon: 'arrowPath', action: 'openConvert', color: '#cb527d' },
    { label: '网络', title: '打开网络代理', icon: 'globe', action: 'openNetwork', color: '#0b8a9a' },
    { label: '设置', title: '打开设置', icon: 'settings', action: 'openSettings', color: '#52637d' },
  ];
  // 锤击动画在 30% 处触底（560ms × 30% ≈ 168ms）；键帽从这个时刻开始飘。
  const KEYCAP_LIFE = 760;
  // Eye-tracker values from the reference block: follow 30, bounce 45.
  const EYE_FOLLOW = 30;
  const EYE_BOUNCE = 45;
  const EYE_RADIUS = 140;
  const EYE_BASE_X = 55 / EYE_RADIUS;
  const EYE_PROJECTION_LIMIT = 0.92;
  const EYE_TRACK_STIFFNESS = 0.06;
  // 动画收敛死区：低于这个量在 300 viewBox 里不到 0.2px，肉眼不可见。
  // 欠阻尼弹簧永远回不到精确目标，不收口就会每帧改一次响应式值，让整棵模板一直重渲染。
  const MOTION_EPSILON = 0.0006;
  // 眨眼分三段：闭合 / 睁到过冲 / 落定。单次眨眼太规律，偶发连眨才像活的。
  const BLINK_CLOSE_MS = 90;
  const BLINK_SETTLE_MS = 140;
  // 光标离球面多远开始“探头”，以及最多偏多少像素。
  // 3px 正好落在命中测试的 4px 容错内，不需要跟着改手感阈值。
  const LEAN_MAX = 3;
  const LEAN_REACH = 90;
  // 悬停驻留与离开延迟：鼠标扫过球面时不该闪一下表情。
  const HOVER_IN_MS = 80;
  const HOVER_OUT_MS = 200;
  // 待机小动作：每 30–60 秒挑一件做，只在真正闲着时发生。
  const IDLE_MICRO_MIN_MS = 30000;
  const IDLE_MICRO_MAX_MS = 60000;
  // 听歌舞动：播放后 3–5 秒先来一次，之后 8–12 秒一次；A/B/C 每轮 2.4–3 秒。
  // 它是“偶尔睁眼晃两下”，不是常驻节拍器。
  const DANCE_FIRST_MIN_MS = 3000;
  const DANCE_FIRST_MAX_MS = 5000;
  const DANCE_GAP_MIN_MS = 8000;
  const DANCE_GAP_MAX_MS = 12000;
  // 舞步计划和权重在 shared/ball-expression.js，Node 测试可直接覆盖抽签规则。

  // “看别处”要压住光标方向的时长，比表情时长略短，收尾时靠普通 gaze 事件弹回。
  const GLANCE_HOLD_MS = 900;
  const BLUE_PALETTE = [
    { r: 15, g: 34, b: 155 },
    { r: 48, g: 96, b: 255 },
    { r: 118, g: 218, b: 255 },
  ];
  const GREEN_PALETTE = [
    { r: 10, g: 140, b: 75 },
    { r: 48, g: 220, b: 136 },
    { r: 170, g: 255, b: 205 },
  ];

  const BallView = {
    components: {
      ExplodedOrb: window.MiExplodedOrb,
      LiquidNotice: window.MiLiquidNotice,
    },
    template: `
      <div
        class="stage"
        :class="[expressionClass, danceClass, { avoiding, suspended, 'emerge-start': emerging, dragging: draggingActive, exploded, 'notice-pulling': noticePull }]"
        :style="[noticePullStyle, danceStyle]"
        @pointermove="onMove"
        @pointerdown="onDown"
        @pointerleave="onLeave"
        @contextmenu.prevent="onContextMenu"
      >
        <canvas
          ref="particleCanvas"
          class="particle-canvas"
          :class="{ active: hovering || draggingActive }"
          aria-hidden="true"
        ></canvas>

        <exploded-orb :active="exploded" :settings="settings" />

        <div class="ball-wrap" :style="wrapStyle">
          <!-- 趋近倾斜层：球、小手、键帽一起偏；菜单圆在外面，不受影响。 -->
          <div class="ball-lean" ref="leanEl">
          <div class="ball-motion" ref="motionBody">
          <div class="hands" :class="{ shown: handsVisible }" aria-hidden="true">
            <div
              v-for="hand in handOrbs"
              :key="hand.side"
              class="hand-orb"
              :class="'hand-' + hand.side"
              :style="hand.style"
            >
              <div class="hand-follow" :style="hand.followStyle">
              <svg viewBox="0 0 100 100" width="100%" height="100%">
                <defs>
                  <radialGradient :id="'handGrad-' + hand.side" cx="38%" cy="28%" r="78%">
                    <stop offset="0%" :stop-color="orb.top"/>
                    <stop offset="52%" :stop-color="orb.mid"/>
                    <stop offset="100%" :stop-color="orb.bottom"/>
                  </radialGradient>
                  <radialGradient :id="'handShade-' + hand.side" cx="50%" cy="66%" r="60%">
                    <stop offset="58%" stop-color="rgba(0,0,0,0)"/>
                    <stop offset="100%" :stop-color="orb.shade"/>
                  </radialGradient>
                </defs>
                <circle cx="50" cy="50" r="49.4" :fill="'url(#handGrad-' + hand.side + ')'"/>
                <circle cx="50" cy="50" r="49.4" :fill="'url(#handShade-' + hand.side + ')'"/>
                <circle
                  cx="50"
                  cy="50"
                  r="49.4"
                  fill="none"
                  :stroke="orb.rim"
                  :stroke-width="hand.rim"
                  vector-effect="non-scaling-stroke"
                />
                <circle
                  cx="50"
                  cy="50"
                  :r="hand.innerRadius"
                  fill="none"
                  :stroke="orb.ring"
                  :stroke-width="hand.ring"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
              </div>
            </div>
          </div>

          <div class="keycaps" aria-hidden="true">
            <div
              v-for="cap in keycaps"
              :key="cap.id"
              class="keycap keycap--float"
              :data-keycap="cap.id"
              :style="cap.style"
            >
              <span class="keycap__body"><span class="keycap__face">{{ cap.label }}</span></span>
            </div>
          </div>

          <div class="ball" :class="{ pressed, 'is-blinking': blinking }">
            <svg viewBox="0 0 300 300" width="100%" height="100%">
              <defs>
                <radialGradient id="orbGradient" cx="38%" cy="28%" r="78%">
                  <stop offset="0%" :stop-color="orb.top"/>
                  <stop offset="52%" :stop-color="orb.mid"/>
                  <stop offset="100%" :stop-color="orb.bottom"/>
                </radialGradient>
                <radialGradient id="orbShade" cx="50%" cy="66%" r="60%">
                  <stop offset="58%" stop-color="rgba(0,0,0,0)"/>
                  <stop offset="100%" :stop-color="orb.shade"/>
                </radialGradient>
                <linearGradient v-if="orb.shine" id="orbShine" x2="18%" y2="100%">
                  <stop v-for="stop in orb.shine" :key="stop.offset" :offset="stop.offset" :stop-color="stop.color"/>
                </linearGradient>
                <clipPath id="orbEyeClip">
                  <rect
                    :x="ballShape.x"
                    :y="ballShape.y"
                    :width="ballShape.width"
                    :height="ballShape.height"
                    :rx="ballShape.rx"
                    :ry="ballShape.ry"
                  />
                </clipPath>
              </defs>
              <!-- 身体、双手和键帽共享外层位移，视线和敲击仍在各自的坐标系内。 -->
              <g class="ball-breathe">
                <rect
                  :x="ballShape.x"
                  :y="ballShape.y"
                  :width="ballShape.width"
                  :height="ballShape.height"
                  :rx="ballShape.rx"
                  :ry="ballShape.ry"
                  fill="url(#orbGradient)"
                />
                <rect
                  :x="ballShape.x"
                  :y="ballShape.y"
                  :width="ballShape.width"
                  :height="ballShape.height"
                  :rx="ballShape.rx"
                  :ry="ballShape.ry"
                  fill="url(#orbShade)"
                />
                <rect
                  :x="ballShape.x"
                  :y="ballShape.y"
                  :width="ballShape.width"
                  :height="ballShape.height"
                  :rx="ballShape.rx"
                  :ry="ballShape.ry"
                  :fill="orb.shine ? 'url(#orbShine)' : 'none'"
                  :stroke="orb.rim"
                  stroke-width="1.5"
                />
                <g transform="translate(150 150) scale(0.943) translate(-150 -150)">
                  <rect
                    :x="ballShape.x"
                    :y="ballShape.y"
                    :width="ballShape.width"
                    :height="ballShape.height"
                    :rx="ballShape.rx"
                    :ry="ballShape.ry"
                    fill="none"
                    :stroke="orb.ring"
                    stroke-width="10"
                  />
                </g>
                <g clip-path="url(#orbEyeClip)">
                  <!-- 微漂移层：光标停住时眼睛也不该是一张图；纯 CSS，不占 JS 帧。 -->
                  <g :class="scanning ? 'ball-scan' : 'eye-drift-x'" :data-level="motionLevel">
                    <g class="eye-drift-y">
                      <!-- transform 由 writeEyes() 逐帧写，这里不绑 :transform。 -->
                      <g v-for="(eye, index) in eyeRects" :key="'eye-' + index" ref="eyeEls">
                        <rect
                          class="ball-eye"
                          :x="eye.rect.x"
                          :y="eye.rect.y"
                          :width="eye.rect.width"
                          :height="eye.rect.height"
                          :rx="eye.rect.radius"
                          :fill="eyeInk"
                        />
                      </g>
                    </g>
                  </g>
                </g>
                <!-- 逾期告警：琥珀色棱边每 30 秒轻轻呼吸一次，不整颗球闪。 -->
                <rect
                  class="ball-alert-rim"
                  :x="ballShape.x"
                  :y="ballShape.y"
                  :width="ballShape.width"
                  :height="ballShape.height"
                  :rx="ballShape.rx"
                  :ry="ballShape.ry"
                  fill="none"
                  stroke="#e8a33d"
                  stroke-width="6"
                />
              </g>
            </svg>
            <!-- 头顶随机音符：数量由舞步决定，只在舞动时出现。 -->
            <span
              v-for="note in musicNotes"
              :key="note.id"
              class="ball-note"
              :style="note.style"
              aria-hidden="true"
              v-html="note.svg"
            ></span>
          </div>
          </div>
          </div>
        </div>

        <div class="guides" v-show="draggingActive && guideActive" :style="guideStyle" aria-hidden="true">
          <i v-if="verticalGuide" class="guide-v up"></i>
          <i v-if="verticalGuide" class="guide-v down"></i>
          <i v-if="horizontalGuide" class="guide-h left"></i>
          <i v-if="horizontalGuide" class="guide-h right"></i>
        </div>

        <nav v-if="menuPlacement" class="ball-menu" aria-label="小球快捷菜单"
          :class="[menuPlacement.side, { open: menuOpen, compact: menuPlacement.height < 96,
            narrow: menuPlacement.width < 92, 'icons-only': menuPlacement.width < 75 }]"
          :style="menuStyle" :inert="!menuOpen" @pointerdown.stop>
          <button
            v-for="(item, index) in menuItems"
            :key="item.action"
            :title="item.title"
            :aria-label="item.title"
            :style="{ '--tone': item.color, '--order': index }"
            @click.stop="runMenuItem(item)"
          >
            <span class="icon" v-html="icon(item.icon)"></span>
            <span>{{ item.label }}</span>
          </button>
        </nav>

        <liquid-notice
          v-if="noticeActive && noticePayload"
          ref="noticeRef"
          :active="noticeActive"
          :payload="noticePayload"
          :context="noticePayload.view"
          :settings="settings"
          :theme="resolvedTheme"
          @layout="onNoticeLayout"
          @closed="onNoticeClosed"
        />

        <liquid-notice
          v-if="noticeActiveSecondary && noticePayloadSecondary && noticeContextSecondary"
          ref="noticeRefSecondary"
          :active="noticeActiveSecondary"
          :payload="noticePayloadSecondary"
          :context="noticeContextSecondary"
          :settings="settings"
          :theme="resolvedTheme"
          @layout="onNoticeSecondaryLayout"
          @closed="onNoticeSecondaryClosed"
        />

        <div class="cursor-dot" v-show="cursorVisible" ref="cursorEl" aria-hidden="true"></div>
      </div>
    `,
    // 初始化小球状态、计算样式和交互事件。
    setup() {
      const settings = reactive({ ...DEFAULT });
      const menuOpen = ref(false);
      const avoiding = ref(false);
      const emerging = ref(false);
      const emerge = ref(null);
      const pressed = ref(false);
      const blink = ref(1);
      const motionBody = ref(null);
      const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      const reducedMotion = ref(motionQuery.matches);
      let lastTap = 0;
      let tapCount = 0;
      // 表情状态机：主进程只发事件，基础态 / 覆盖态与回落都在这里算。
      const expressionMachine =
        window.MiBallExpression && window.MiBallExpression.createMachine
          ? window.MiBallExpression.createMachine({
              reducedMotion: reducedMotion.value,
            })
          : null;
      const expressionState = ref(
        expressionMachine
          ? expressionMachine.snapshot()
          : {
              base: 'idle',
              overlay: null,
              pose: { length: 1, tilt: 0, spacing: 110, y: 0, scale: 1, gaze: true },
            }
      );
      // 听歌状态只来自主进程的 SMTC 监听；不含歌名，也不参与模板重渲染以外的逐帧。
      const music = reactive({ playing: false, source: '' });
      const motionLevel = computed(() => {
        if (!settings.ballExpressionEnabled || reducedMotion.value || expressionState.value.base === 'focus') return 'quiet';
        return settings.ballMotionLevel;
      });
      const motionProfile = computed(() => window.MiBallMotion.levels[motionLevel.value]);
      // 舞动是否正在播放。它在当前 A/B/C 舞步的演出里为真，用来启用逐帧波和 CSS 动画。
      const danceActive = ref(false);
      const danceMove = ref('');
      let lastDanceMove = '';
      // 头顶随机音符，和键帽同一套“淡入—上升—淡出”语言；由舞动触发，不常驻。
      const musicNotes = ref([]);
      let noteSeq = 0;
      const noteTimers = new Set();
      let danceTimer = 0;
      let danceEndTimer = 0;
      let danceStart = 0;
      let lastMusicState = { playing: false, source: '' };
      let unwatchMusic = null;
      const draggingActive = ref(false);
      const verticalGuide = ref(false);
      const horizontalGuide = ref(false);
      const cursorVisible = ref(false);
      const hovering = ref(false);
      const exploded = ref(false);
      // 锁屏 / 休眠挂起：渲染层停帧，CSS 呼吸与微漂移一起暂停。
      const suspended = ref(false);
      const particleCanvas = ref(null);
      const noticeRef = ref(null);
      const noticeActive = ref(false);
      const noticePayload = ref(null);
      const noticeOrb = ref(null);
      const noticeOrbSecondary = ref(null);
      const noticeRefSecondary = ref(null);
      const noticeActiveSecondary = ref(false);
      const noticePayloadSecondary = ref(null);
      const noticeContextSecondary = ref(null);
      const noticePull = ref(false);
      const noticePullStyle = reactive({
        '--notice-pull-x': '0',
        '--notice-pull-y': '0',
        '--notice-pull-sx': '1',
        '--notice-pull-sy': '-1',
      });
      // 光标点与眼睛的 transform 走命令式：这两个东西逐帧变，
      // 放进响应式等于每次鼠标移动都让整棵模板重渲染一遍。
      const cursorEl = ref(null);
      const eyeEls = ref([]);
      // 趋近倾斜：偏移动画同样逐帧，不进响应式。
      const leanEl = ref(null);
      const lean = { x: 0, y: 0 };
      const leanTarget = { x: 0, y: 0 };
      let lastLeanWrite = '';
      // 视线是纯运动学量，不进响应式；只有表情、眨眼、按压这类“人速率”的状态才用 ref。
      const gaze = { x: 0, y: 0 };
      const gazeVelocity = { x: 0, y: 0 };
      const target = { x: 0, y: 0 };
      const follow = reactive({ x: 0, y: 0 });
      const followTarget = { x: 0, y: 0 };
      const keycaps = reactive([]);
      let keycapSeq = 0;
      const keycapTimers = new Set();
      const keycapRemoveTimers = new Set();
      const resolvedTheme = ref(window.MiTheme.resolve(settings.theme));

      let start = null;
      let dragging = false;
      // 拖动过程中的屏幕坐标样本，用来估松手速度（投掷惯性）。
      const dragSamples = [];
      let hit = false;
      let alive = true;
      let raf = 0;
      // 是否已经排过一帧：视线 / 左手 / 粒子共用一条 rAF，多次请求要能合并。
      let frameScheduled = false;
      let particleCtx = null;
      let particles = [];
      let greenMix = 0;
      let lineMix = 0;
      let alignRequestedAt = 0;
      let blinkTimer = 0;
      // 眨眼的内层计时器单独收口：卸载时只清外层会漏掉正在进行的这一下。
      const blinkTimers = new Set();
      let hoverInTimer = 0;
      let hoverOutTimer = 0;
      let noticePullTimer = 0;
      let mouseIdleTimer = 0;
      // 表情推进：覆盖态超时用 250ms 轮询，待机 / 睡眠用 5s 检查。
      let expressionTimer = 0;
      let idleTimer = 0;
      let microTimer = 0;
      // 待机小动作“看别处”期间压住光标方向的截止时间；光标静止时主进程不再发
      // gaze 事件，所以还要用 lastAim 记着真实光标方向，到点把眼睛还回去。
      let glanceUntil = 0;
      let glanceTimer = 0;
      const lastAim = { x: 0, y: 0 };
      let lastInteractionAt = Date.now();
      let idleLevel = 0;
      let unwatchEmotion = null;
      let lastGazeX = null;
      let lastGazeY = null;
      let unwatchSystem = null;
      let unwatchKeyPulse = null;
      let unwatchPower = null;
      let leftFollowFrozen = false;
      let nextStrikeSide = 'left';
      const strikeTokens = { left: 0, right: 0 };

      // 计算小球外形：圆角方形或可调横向胶囊。
      const ballShape = computed(() => {
        if (window.MiBallShape) return window.MiBallShape.get(settings);
        return { x: 10, y: 10, width: 280, height: 280, rx: 140, ry: 140 };
      });
      // 计算小球当前的视觉状态，颜色来自内置背景色板。
      const orb = computed(() => {
        if (window.MiBallColors) {
          return window.MiBallColors.get(settings.ballColor, resolvedTheme.value, settings.ballMaterial);
        }
        return resolvedTheme.value === 'dark'
          ? {
              top: '#4b5275',
              mid: '#2b3150',
              bottom: '#151a2c',
              rim: 'rgba(255,255,255,.32)',
              ring: 'rgba(255,255,255,.12)',
              shade: 'rgba(0,0,0,.35)',
              base: '#2b3150',
            }
          : {
              top: '#ffffff',
              mid: '#efedf8',
              bottom: '#cfc9e4',
              rim: 'rgba(255,255,255,.65)',
              ring: 'rgba(255,255,255,.22)',
              shade: 'rgba(80,70,130,.18)',
              base: '#efedf8',
            };
      });
      // 计算当前眼睛颜色。
      const eyeColor = computed(() =>
        window.MiColor.ensureContrast(settings.eyeColor, orb.value.base, 4.5)
      );
      // 判断是否显示拖拽辅助线。
      const guideActive = computed(() => verticalGuide.value || horizontalGuide.value);
      // 计算拖拽辅助线样式。
      const guideStyle = computed(() => ({
        '--guide-offset': settings.size / 2 + 10 + 'px',
      }));
      // 光标点直接写 transform：它每移动一像素就变一次，不值得走一遍模板。
      // 纯平移可交换，所以把自己居中的 -50% 和位置平移合在一条 transform 里。
      function placeCursor(x, y) {
        const element = cursorEl.value;
        if (!element) return;
        element.style.transform =
          'translate(' + x.toFixed(1) + 'px, ' + y.toFixed(1) + 'px) translate(-50%, -50%)';
      }
      // 只渲染用户勾选的入口并沿用固定顺序；空列表或全是未知项时回退默认六项。
      const menuItems = computed(() => {
        const chosen = new Set(
          Array.isArray(settings.ballMenuItems) && settings.ballMenuItems.length
            ? settings.ballMenuItems
            : DEFAULT.ballMenuItems
        );
        const list = MENU_ITEMS.filter((item) => chosen.has(item.action)).slice(0, 6);
        return list.length
          ? list
          : MENU_ITEMS.filter((item) => DEFAULT.ballMenuItems.includes(item.action));
      });
      const menuPlacement = ref(null);
      const sideMenuOpen = computed(() =>
        menuOpen.value && ['left', 'right'].includes(menuPlacement.value?.side)
      );
      watch(sideMenuOpen, (open) => api.setSideMenuOpen(open));
      const menuStyle = computed(() => {
        const { left, top, width, height, columns } = menuPlacement.value;
        const gridColumns = Math.max(1, Number(columns) || 2);
        return {
          left: left + 'px',
          top: top + 'px',
          width: width + 'px',
          height: height + 'px',
          gridTemplateColumns: 'repeat(' + gridColumns + ', minmax(0, 1fr))',
          transformOrigin: clamp(150 - left, 0, width) + 'px ' + clamp(150 - top, 0, height) + 'px',
        };
      });

      // 计算悬浮球外层样式。
      const wrapStyle = computed(() => {
        const style = {
          width: settings.size + 'px',
          height: settings.size + 'px',
          '--ball-size': settings.size + 'px',
        };
        if (emerge.value) {
          style.transform =
            'translate(-50%, -50%) translate(' +
            emerge.value.x +
            'px, ' +
            emerge.value.y +
            'px) scale(' +
            emerge.value.scale +
            ')';
        }
        return style;
      });

      // 计算两侧小手的位置与描边：几何来自 MiBallHands，材质直接复用球体色板。
      const handOrbs = computed(() => {
        const api = window.MiBallHands;
        if (!api) return [];
        const layout = api.get(settings);
        const k = layout.diameter / 9;
        const shadowColor =
          resolvedTheme.value === 'dark' ? 'rgba(0,0,0,.46)' : 'rgba(40,30,80,.24)';
        const filter =
          'drop-shadow(0 ' +
          (1.8 * k).toFixed(2) +
          'px ' +
          (3.2 * k).toFixed(2) +
          'px ' +
          shadowColor +
          ')';
        return ['left', 'right'].map((side) => ({
          side,
          style: {
            left: layout[side].x + 'px',
            top: layout[side].y + 'px',
            width: layout.diameter + 'px',
            height: layout.diameter + 'px',
            filter,
          },
          followStyle:
            side === 'left'
              ? {
                  transform:
                    'translate(' +
                    follow.x.toFixed(2) +
                    'px, ' +
                    follow.y.toFixed(2) +
                    'px)',
                }
              : {},
          rim: layout.rim,
          ring: layout.ring,
          innerRadius: layout.innerRadius,
        }));
      });

      // 小手在菜单、爆炸态与避让时收起；通知球出现时保留（通知画在小手下面）。
      const handsVisible = computed(
        () =>
          Boolean(settings.handsEnabled) &&
          !avoiding.value &&
          !exploded.value &&
          !menuOpen.value
      );

      // 鼠标移动时才给左手一个方向性小位移；停住 160ms 后目标回 0，手回默认位。
      // 这里用相邻两次视线坐标的差值作为“鼠标移动方向/幅度”，不是光标绝对位置。
      function aimHandFollow(moveX, moveY) {
        requestFrame();
        if (!settings.handsEnabled || !settings.handsFollowEnabled) {
          followTarget.x = 0;
          followTarget.y = 0;
          return;
        }
        const next = window.MiBallHands
          ? window.MiBallHands.followOffset(settings, moveX, moveY, 18)
          : { x: 0, y: 0 };
        followTarget.x = next.x;
        followTarget.y = next.y;
        clearTimeout(mouseIdleTimer);
        mouseIdleTimer = setTimeout(() => {
          followTarget.x = 0;
          followTarget.y = 0;
          mouseIdleTimer = 0;
          // 回到零位也是一次位移：动画链可能已经停了，得把它叫醒。
          requestFrame();
        }, 160);
      }

      // 清掉两只手的锤击，避免在隐藏/关闭开关后还停在半路。
      function resetHandStrikes() {
        for (const side of ['left', 'right']) {
          strikeTokens[side] += 1;
          const el = document.querySelector('.hand-orb.hand-' + side);
          if (!el) continue;
          el.getAnimations().forEach((anim) => anim.cancel());
          el.style.transform = '';
        }
        leftFollowFrozen = false;
      }

      // 清掉所有键帽与延迟计时器；隐藏/关闭开关/卸载时调用。
      function clearKeycaps() {
        keycapTimers.forEach((timer) => clearTimeout(timer));
        keycapTimers.clear();
        keycapRemoveTimers.forEach((timer) => clearTimeout(timer));
        keycapRemoveTimers.clear();
        keycaps.splice(0, keycaps.length);
      }

      function spawnKeycap(side, label) {
        if (!settings.handsEnabled || !settings.handsTypingEnabled) return;
        if (!settings.handsKeycapsEnabled || !label || !handsVisible.value) return;
        const hands = window.MiBallHands;
        const anchor = hands.contact(hands.get(settings), side);
        const id = ++keycapSeq;
        const cap = reactive({
          id,
          label,
          style: { left: anchor.x + 'px', top: anchor.y + 'px' },
        });
        keycaps.push(cap);
        if (label.includes(' + ')) nextTick(() => fitKeycap(cap, anchor.x));
        const timer = setTimeout(() => {
          keycapRemoveTimers.delete(timer);
          const index = keycaps.findIndex((cap) => cap.id === id);
          if (index >= 0) keycaps.splice(index, 1);
        }, KEYCAP_LIFE);
        keycapRemoveTimers.add(timer);
      }

      // 键帽以小球为坐标原点，贴边时按实测宽度移回可见的屏幕区域。
      function fitKeycap(cap, anchorX) {
        const node = motionBody.value?.querySelector(`[data-keycap="${cap.id}"]`);
        const parent = node?.offsetParent;
        if (!parent?.offsetWidth) return;
        const { left: parentLeft, width } = parent.getBoundingClientRect();
        const scale = width / parent.offsetWidth;
        const { availLeft = 0, availWidth } = window.screen;
        const left = Math.max(0, availLeft - window.screenX);
        const right = Math.min(window.innerWidth, availLeft + availWidth - window.screenX);
        if (right <= left || !scale) return;
        const halfWidth = node.offsetWidth * scale / 2 + 4;
        const center = right - left >= 2 * halfWidth
          ? clamp(parentLeft + anchorX * scale, left + halfWidth, right - halfWidth)
          : (left + right) / 2;
        cap.style.left = (center - parentLeft) / scale + 'px';
      }

      // 键帽在锤击触底时出现，稍晚于手到达落点；多个键帽各自飘散。
      function scheduleKeycap(side, label) {
        if (!settings.handsKeycapsEnabled || !label) return;
        if (!settings.handsEnabled || !settings.handsTypingEnabled || !handsVisible.value) return;
        const timer = setTimeout(() => {
          keycapTimers.delete(timer);
          if (!alive) return;
          spawnKeycap(side, label);
        }, window.MiBallHands.keycapDelay);
        keycapTimers.add(timer);
      }

      // 手顶接触：手顶落到球体可见底部的 1/4 / 3/4 处，然后弹簧回两侧。
      function playHandStrike(side) {
        const api = window.MiBallHands;
        if (!api) return;
        const layout = api.get(settings);
        const el = document.querySelector('.hand-orb.hand-' + side);
        if (!el) return;
        if (side === 'left') leftFollowFrozen = true;
        const token = (strikeTokens[side] += 1);
        el.getAnimations().forEach((anim) => anim.cancel());
        el.style.transform = '';
        const anim = el.animate(api.strikeFrames(layout, side, follow), api.strikeTiming);
        anim.finished
          .then(() => {
            if (strikeTokens[side] !== token) return;
            if (side === 'left') leftFollowFrozen = false;
          })
          .catch(() => {});
      }

      // 普通键左右交替；空格两只手一起落下。每只手独立取消/重启自己的动画。
      function onBallKeyPulse(payload) {
        if (!settings.handsEnabled || !settings.handsTypingEnabled) return;
        if (!handsVisible.value) return;
        const label = payload && typeof payload.key === 'string' ? payload.key : '';
        if (payload && payload.space) {
          playHandStrike('left');
          playHandStrike('right');
          if (label) scheduleKeycap('space', label);
          return;
        }
        const side = nextStrikeSide;
        nextStrikeSide = side === 'left' ? 'right' : 'left';
        playHandStrike(side);
        if (label) scheduleKeycap(side, label);
      }

      watch(handsVisible, (visible) => {
        if (visible) return;
        resetHandStrikes();
        clearKeycaps();
      });
      watch(
        () => settings.handsTypingEnabled,
        (enabled) => {
          if (enabled) return;
          resetHandStrikes();
          clearKeycaps();
        }
      );
      watch(
        () => settings.handsKeycapsEnabled,
        (enabled) => {
          if (enabled) return;
          clearKeycaps();
        }
      );
      watch(
        () => settings.handsEnabled,
        (enabled) => {
          if (enabled) return;
          resetHandStrikes();
          clearKeycaps();
          clearTimeout(mouseIdleTimer);
          mouseIdleTimer = 0;
          lastGazeX = null;
          lastGazeY = null;
          follow.x = 0;
          follow.y = 0;
          followTarget.x = 0;
          followTarget.y = 0;
        }
      );
      watch(
        () => settings.handsFollowEnabled,
        (enabled) => {
          if (enabled) return;
          clearTimeout(mouseIdleTimer);
          mouseIdleTimer = 0;
          followTarget.x = 0;
          followTarget.y = 0;
        }
      );

      const scanRequested = ref(false);
      const scanning = computed(() => {
        const { base, overlay } = expressionState.value;
        return scanRequested.value && settings.ballExpressionEnabled && !reducedMotion.value &&
          !suspended.value && !exploded.value && !avoiding.value && !pressed.value &&
          !noticeActive.value && !noticeActiveSecondary.value && !overlay &&
          ['idle', 'listening', 'alert', 'sleepy', 'sleep'].includes(base);
      });

      // 关掉表情时保留普通注视、按压与眨眼。
      const currentPose = computed(() => {
        if (!settings.ballExpressionEnabled) return window.MiBallExpression.PRESETS.idle;
        if (scanning.value) return window.MiBallExpression.PRESETS.scan;
        const state = expressionState.value;
        return (
          (state && state.pose) || {
            length: 1,
            tilt: 0,
            spacing: 110,
            y: 0,
            scale: 1,
            gaze: true,
          }
        );
      });

      const expressionClass = computed(() => {
        if (!settings.ballExpressionEnabled) return 'exp-idle';
        const state = expressionState.value || {};
        const parts = ['exp-' + (state.base || 'idle')];
        if (state.overlay) parts.push('exp-ov-' + state.overlay);
        return parts.join(' ');
      });
      const danceStyle = computed(() => ({
        '--dance-lift': window.MiBallMotion.jumpHeight(settings) + 'px',
      }));
      const danceClass = computed(() =>
        danceActive.value &&
        danceMove.value &&
        (expressionState.value || {}).overlay === 'dance'
          ? 'dance-move-' + danceMove.value
          : ''
      );

      // 两枚 I 形眼睛的几何拆成两块：
      // - eyeRects（响应式）：宽度 / 高度 / 圆角只随表情、眨眼、按压变化，是"人速率"；
      // - eyeTransforms（命令式）：坐标与自转跟着光标逐帧变，写进 DOM 而不进响应式 ——
      //   否则每帧一个 gaze 变化就够触发一次整棵模板重渲染（实测每次扫动约 2.5 倍事件数的渲染）。
      const eyeRects = computed(() => {
        const pose = currentPose.value;
        const scale = clamp(Number(pose.scale) || 1, 0.85, 1.2);
        const blinkScale = Math.max(0.02, Math.min(1.2, Number(blink.value) || 1));
        // 按压时身体横撑纵压，眼睛反过来略微睁大：读起来才像“被按到了”，
        // 而不是整颗球等比缩小。宽高一起收，量感才不飘。
        const recoil = pressed.value ? 1.07 : 1;
        const width = 44 * scale * recoil;
        // 眨眼时只缩眼睛高度，不再对整颗眼睛做 scaleY，避免两端被压尖。
        const height =
          120 *
          clamp(Number(pose.length) || 0, 0.1, 1.4) *
          scale *
          blinkScale *
          (2 - recoil);
        const rect = {
          x: (-width / 2).toFixed(2),
          y: (-height / 2).toFixed(2),
          width: width.toFixed(2),
          height: height.toFixed(2),
          // 正常眼睛保持原来的圆角；闭眼高度小于宽度时用半高做端头，保持圆角。
          radius: Math.min(width / 2, height / 2).toFixed(2),
        };
        return [{ rect }, { rect }];
      });

      // 两遍左→右的眼睛波动：左眼先，右眼 120ms 后跟上；每遍一个上弧再落回。
      // 只改眼睛中心 y，不碰模型和模板；没有逐帧响应式。
      function danceWaveY(index) {
        if (!danceActive.value || expressionState.value.overlay !== 'dance') return 0;
        // A 只做呼吸点头，眼睛不再打一套快波，避免“最安静”的方案看起来太忙。
        if (danceMove.value === 'a') return 0;
        const wave =
          window.MiBallExpression && typeof window.MiBallExpression.danceWaveY === 'function'
            ? window.MiBallExpression.danceWaveY(index, performance.now() - danceStart)
            : 0;
        return wave;
      }

      // 球面投影 + 表情的间距 / 倾角 / 上下；返回两只眼睛的 transform 字符串。
      function eyeTransforms() {
        const pose = currentPose.value;
        const spread = clamp((Number(pose.spacing) || 110) / 110, 0.8, 1.25);
        const gazeAllowed = pose.gaze !== false;
        const lookX = gazeAllowed ? gaze.x + (Number(pose.lookX) || 0) * 0.45 : 0;
        const lookY = gazeAllowed ? gaze.y + (Number(pose.lookY) || 0) * 0.45 : 0;
        const yaw = Math.asin(clamp(lookX, -EYE_PROJECTION_LIMIT, EYE_PROJECTION_LIMIT));
        const pitch = -Math.asin(clamp(lookY, -EYE_PROJECTION_LIMIT, EYE_PROJECTION_LIMIT));
        const sinYaw = Math.sin(yaw);
        const cosYaw = Math.cos(yaw);
        const sinPitch = Math.sin(pitch);
        const rotation = 64 * lookX * lookY + (Number(pose.tilt) || 0);
        const lift = (Number(pose.y) || 0) * 1.6;
        const maxX = EYE_RADIUS * 0.84;
        const maxY = EYE_RADIUS * 0.7;
        return [-EYE_BASE_X, EYE_BASE_X].map((x0, eyeIndex) => {
          const z0 = Math.sqrt(Math.max(0, 1 - x0 * x0));
          const x1 = x0 * cosYaw + z0 * sinYaw;
          const z1 = -x0 * sinYaw + z0 * cosYaw;
          const y2 = -z1 * sinPitch;
          const centerX = clamp(150 + x1 * EYE_RADIUS * spread, 150 - maxX, 150 + maxX);
          const centerY = clamp(
            150 + y2 * EYE_RADIUS + lift + danceWaveY(eyeIndex),
            150 - maxY,
            150 + maxY
          );
          return (
            'translate(' +
            centerX.toFixed(2) +
            ' ' +
            centerY.toFixed(2) +
            ') rotate(' +
            rotation.toFixed(2) +
            ')'
          );
        });
      }

      // 把当前视线写进两只眼睛的 transform。
      // 直接比对元素上的现值再决定写不写：比缓存上一帧更抗“元素被重建/重排”。
      function writeEyes() {
        const elements = eyeEls.value;
        if (!elements || elements.length !== 2) return;
        const next = eyeTransforms();
        for (let index = 0; index < 2; index += 1) {
          if (elements[index].getAttribute('transform') === next[index]) continue;
          elements[index].setAttribute('transform', next[index]);
        }
      }

      // 出错时眼睛偏珊瑚色，其余时间沿用用户设置的眼睛色（已做对比度校正）。
      const eyeInk = computed(() => {
        if (settings.ballExpressionEnabled && expressionState.value.overlay === 'error') {
          return window.MiColor.ensureContrast('#e4574a', orb.value.base, 4.5);
        }
        return eyeColor.value;
      });

      // 眨眼时临时关闭眼睛几何过渡，避免高度变化被 220ms 过渡拖慢。
      const blinking = computed(() => Math.abs(Number(blink.value) - 1) > 0.001);

      function react(action, direction) {
        if (!settings.ballExpressionEnabled || reducedMotion.value || suspended.value ||
            pressed.value || exploded.value || avoiding.value || expressionState.value.base === 'focus') return;
        if (action !== 'notice' && (noticeActive.value || noticeActiveSecondary.value)) return;
        window.MiBallMotion.play(motionBody.value, action, settings, direction);
      }

      // 只在状态机接受新表情时做动作，连续完成任务沿用原来的合并规则。
      function dispatchExpression(event, payload = {}) {
        if (!expressionMachine) return;
        const previous = expressionState.value.overlay;
        const next = expressionMachine.dispatch(event, payload);
        expressionState.value = next;
        if (previous === 'dance' && next.overlay !== 'dance') {
          clearMusicNotes();
          window.MiBallMotion.stop(motionBody.value);
        }
        if (event === 'press' || event === 'focus' || event === 'sleep' || event === 'panel') {
          window.MiBallMotion.stop(motionBody.value);
          return;
        }
        if (!next.overlay || previous === next.overlay) return;
        switch (next.overlay) {
          case 'curious':
            react('curious', lastAim.x < 0 ? -1 : 1);
            break;
          case 'wake':
          case 'miss':
            react('wake');
            break;
          case 'error':
            react('puzzle');
            break;
          case 'celebrate':
            react('celebrate');
            break;
          case 'happy':
          case 'proud':
          case 'stretch':
            react(next.overlay);
            break;
        }
      }

      // 舞动只在“真的闲着听歌”时发生：悬停、按压、菜单、面板、通知、避让、
      // 拖动和锁屏都跳过，且不排队——错过就等下一轮。
      function canDanceNow() {
        return (
          alive &&
          !reducedMotion.value &&
          !suspended.value &&
          music.playing &&
          !scanning.value &&
          settings.ballExpressionEnabled !== false &&
          settings.ballMusicDance !== false &&
          !hovering.value &&
          !pressed.value &&
          !draggingActive.value &&
          !menuOpen.value &&
          !exploded.value &&
          !avoiding.value &&
          !noticeActive.value &&
          !noticeActiveSecondary.value &&
          expressionState.value.base === 'listening' &&
          !expressionState.value.overlay
        );
      }

      function randomBetween(min, max) {
        return min + Math.random() * (max - min);
      }

      // 音符是“演出”不是“常驻”：数量由 A/B/C 舞步决定，升起来再淡掉。
      // 和键帽一样只写一次 style，不参与逐帧计算。
      function spawnMusicNotes(noteRange = [1, 2]) {
        if (reducedMotion.value || motionLevel.value === 'quiet') return;
        const icons = window.MiBallNoteIcons || {};
        if (!icons.noteA || !icons.noteB) return;
        const range = Array.isArray(noteRange) ? noteRange : [1, 2];
        const min = Math.max(0, Math.floor(Number(range[0]) || 0));
        const max = Math.max(min, Math.floor(Number(range[1]) || min));
        const notes = [];
        const count = min + Math.floor(Math.random() * (max - min + 1));
        for (let index = 0; index < count; index += 1) {
          const id = ++noteSeq;
          const warm = Math.random() < 0.1;
          const svg = warm
            ? icons.noteWarm
            : Math.random() < 0.5
              ? icons.noteA
              : icons.noteB;
          const hue = Math.round(Math.random() * 360);
          const size = warm ? 17 + Math.random() * 4 : 14 + Math.random() * 6;
          const drift = (Math.random() * 2 - 1) * 16;
          const rotate = (Math.random() * 2 - 1) * 14;
          const rise = 10 + Math.random() * 6;
          const delay = index * 110;
          const note = {
            id,
            svg,
            style: {
              left: `calc(50% + ${drift.toFixed(1)}px)`,
              '--note-rise': rise.toFixed(1) + 'px',
              '--note-rotate': rotate.toFixed(1) + 'deg',
              '--note-delay': delay + 'ms',
              '--note-size': size.toFixed(1) + 'px',
              '--note-bg': `hsl(${hue} 86% 82%)`,
              '--note-fg': `hsl(${hue} 72% 44%)`,
            },
          };
          notes.push(note);
          musicNotes.value.push(note);
          const timer = window.setTimeout(() => {
            noteTimers.delete(timer);
            musicNotes.value = musicNotes.value.filter((item) => item.id !== id);
          }, 2150 + delay);
          noteTimers.add(timer);
        }
        return notes;
      }

      function clearMusicNotes() {
        noteTimers.forEach((timer) => window.clearTimeout(timer));
        noteTimers.clear();
        musicNotes.value = [];
      }

      // 一次舞动结束：收起覆盖态、停掉逐帧波，再安排下一轮。
      function finishDance() {
        clearTimeout(danceEndTimer);
        danceEndTimer = 0;
        danceActive.value = false;
        danceMove.value = '';
        if (!alive) return;
        if (expressionState.value.overlay === 'dance') {
          dispatchExpression('quiet', { id: 'dance' });
        }
        requestFrame();
        scheduleDance(randomBetween(DANCE_GAP_MIN_MS, DANCE_GAP_MAX_MS) * motionProfile.value.interval);
      }

      // 暂停、切歌、关开关时立即取消；不等当前舞步演完。
      function cancelDance() {
        clearTimeout(danceTimer);
        danceTimer = 0;
        clearTimeout(danceEndTimer);
        danceEndTimer = 0;
        danceActive.value = false;
        danceMove.value = '';
        if (expressionState.value.overlay === 'dance') {
          dispatchExpression('quiet', { id: 'dance' });
        }
      }

      // 进入听歌态后安排一次；只有能跳时才真正派发。
      function scheduleDance(delay) {
        clearTimeout(danceTimer);
        danceTimer = 0;
        if (!alive || !music.playing || reducedMotion.value || suspended.value) return;
        danceTimer = window.setTimeout(() => {
          danceTimer = 0;
          if (!canDanceNow()) {
            // 面板/悬停等状态结束后会再轮询一次；这里只是不丢功能。
            scheduleDance(2500);
            return;
          }
          dispatchExpression('dance');
          if (expressionState.value.overlay !== 'dance') {
            scheduleDance(2500);
            return;
          }
          const { DANCE_PLANS, pickDancePlan } = window.MiBallExpression;
          let plan = pickDancePlan(lastDanceMove);
          if (motionLevel.value === 'quiet') plan = DANCE_PLANS[0];
          if (motionLevel.value === 'lively' && lastDanceMove !== 'c') plan = DANCE_PLANS[2];
          danceMove.value = plan.id;
          lastDanceMove = plan.id;
          danceActive.value = true;
          danceStart = performance.now();
          blink.value = 1;
          spawnMusicNotes(plan.notes);
          if (motionLevel.value === 'lively' && plan.id === 'c' && Math.random() < .25) react('turn');
          requestFrame();
          clearTimeout(danceEndTimer);
          danceEndTimer = window.setTimeout(finishDance, plan.durationMs);
        }, delay);
      }

      // 主进程只发“有/没有音乐在播”。设置关闭时本地立即退出听歌态，
      // 不依赖主进程马上停监听进程。
      function applyMusicState(payload) {
        const rawPlaying = Boolean(payload && payload.playing);
        lastMusicState = {
          playing: rawPlaying,
          source: String((payload && payload.source) || '').slice(0, 160),
        };
        const enabled =
          settings.ballExpressionEnabled !== false && settings.ballMusicDance !== false;
        const playing = rawPlaying && enabled;
        if (playing === music.playing) {
          if (!playing) cancelDance();
          return;
        }
        music.playing = playing;
        music.source = lastMusicState.source;
        dispatchExpression('music', { playing });
        if (playing) {
          scheduleDance(randomBetween(DANCE_FIRST_MIN_MS, DANCE_FIRST_MAX_MS));
        } else {
          cancelDance();
        }
        requestFrame();
      }

      // 覆盖态超时回落：没有这一步，celebrate 会一直挂在脸上。
      function startExpressionLoop() {
        clearInterval(expressionTimer);
        expressionTimer = window.setInterval(() => {
          if (!expressionMachine) return;
          const next = expressionMachine.tick(Date.now());
          if (next.overlay !== expressionState.value.overlay) {
            expressionState.value = next;
          }
        }, 250);
      }

      // 用户与小球发生了交互：重置待机计时，睡着时先醒一下。
      function touchInteraction() {
        lastInteractionAt = Date.now();
        if (!idleLevel) return;
        idleLevel = 0;
        dispatchExpression('wake');
      }

      // 无交互推进：3 分钟放慢 / 深夜困倦，15 分钟睡着；专注与倾听时不打断。
      function startIdleWatcher() {
        clearInterval(idleTimer);
        idleTimer = window.setInterval(() => {
          if (!expressionMachine || !settings.ballExpressionEnabled || suspended.value) return;
          const base = expressionState.value.base;
          if (base === 'focus' || base === 'attentive' || base === 'listening') {
            // 听歌时保持清醒，否则 15 分钟没人碰球就会睡过去，舞动也随之消失。
            lastInteractionAt = Date.now();
            return;
          }
          const idleMs = Date.now() - lastInteractionAt;
          if (idleMs >= 15 * 60 * 1000 && idleLevel < 2) {
            idleLevel = 2;
            dispatchExpression('sleep');
            return;
          }
          if (idleMs >= 3 * 60 * 1000 && idleLevel < 1 && base === 'idle') {
            idleLevel = 1;
            const hour = new Date().getHours();
            dispatchExpression('idle', { sleepy: hour >= 23 || hour < 7 });
          }
        }, 5000);
      }

      // 待机小动作只在“真的闲着”时发生：专注、告警、倾听、睡眠、悬停、菜单、
      // 通知、拖动、挂起全部跳过——它不是背景装饰，是“你不管我时我才动”。
      function canIdleAct() {
        const base = expressionState.value.base;
        return (
          !scanning.value &&
          (base === 'idle' || base === 'sleepy') &&
          !expressionState.value.overlay &&
          !pressed.value &&
          !suspended.value &&
          !hovering.value &&
          !menuOpen.value &&
          !exploded.value &&
          !avoiding.value &&
          !draggingActive.value &&
          !noticeActive.value &&
          !noticeActiveSecondary.value
        );
      }

      // 看一眼别处：先压住光标方向，再用视线弹簧把眼睛送过去；
      // 时间到后普通 gaze 事件自然接管，眼睛顺着弹簧弹回光标。
      function glanceSomewhere() {
        const angle = Math.random() * Math.PI * 2;
        const reach = 120 + Math.random() * 120;
        glanceUntil = Date.now() + GLANCE_HOLD_MS;
        dispatchExpression('glance');
        requestFrame();
        aimGazeTarget(Math.cos(angle) * reach, Math.sin(angle) * reach);
        clearTimeout(glanceTimer);
        glanceTimer = window.setTimeout(endGlance, GLANCE_HOLD_MS);
      }

      function endGlance() {
        clearTimeout(glanceTimer);
        glanceTimer = 0;
        glanceUntil = 0;
        dispatchExpression('quiet', { id: 'glance' });
        aimGazeTarget(lastAim.x, lastAim.y);
        requestFrame();
      }

      // 连眨两下；内层计时器进 blinkTimers，卸载时不会漏。
      function blinkTwice() {
        blinkOnce(() => {
          const timer = window.setTimeout(() => {
            blinkTimers.delete(timer);
            blinkOnce();
          }, 140);
          blinkTimers.add(timer);
        });
      }

      function runIdleMicro() {
        if (!canIdleAct()) return;
        if (expressionState.value.base === 'sleepy') {
          react('peek');
          return;
        }
        const roll = Math.random();
        if (motionLevel.value === 'quiet' || roll < .4) glanceSomewhere();
        else if (roll < .66) blinkTwice();
        else if (motionLevel.value === 'lively' && roll > .9) react('spin');
        else dispatchExpression('stretch');
      }

      // 每次重排都重新掷一次间隔：固定节拍会被听出规律。
      function scheduleIdleMicro() {
        clearTimeout(microTimer);
        if (!alive || !settings.ballExpressionEnabled || reducedMotion.value || suspended.value) return;
        microTimer = window.setTimeout(() => {
          microTimer = 0;
          runIdleMicro();
          scheduleIdleMicro();
        }, randomBetween(IDLE_MICRO_MIN_MS, IDLE_MICRO_MAX_MS) * motionProfile.value.interval);
      }


      const icon = (name) => icons[name] || '';

      // 将数值限制在给定范围内。
      function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
      }

      // 按比例混合两个颜色。
      function mixColor(a, b, t) {
        return {
          r: Math.round(a.r + (b.r - a.r) * t),
          g: Math.round(a.g + (b.g - a.g) * t),
          b: Math.round(a.b + (b.b - a.b) * t),
        };
      }

      // 创建爆炸粒子的初始配置。
      function createParticles() {
        const next = [];
        for (let group = 0; group < 12; group += 1) {
          const baseTheta = Math.random() * Math.PI * 2;
          const basePhi = Math.acos(2 * Math.random() - 1);
          const baseShell = 6 + Math.random() * 30;
          const count = 10 + Math.floor(Math.random() * 10);
          for (let index = 0; index < count; index += 1) {
            next.push({
              theta: baseTheta + (Math.random() - 0.5) * 0.42,
              phi: basePhi + (Math.random() - 0.5) * 0.34,
              shell: baseShell + (Math.random() - 0.5) * 11,
              size: 0.7 + Math.random() * 2.2,
              speed: (0.00002 + Math.random() * 0.00008) * (Math.random() < 0.5 ? -1 : 1),
              phase: Math.random() * Math.PI * 2,
              accent: Math.random() < 0.2 ? 2 : Math.random() < 0.5 ? 1 : 0,
              alpha: 0.65 + Math.random() * 0.35,
              cluster: Math.random() < 0.4 ? 2 : 1,
              lineSide: Math.random() < 0.5 ? 0 : 1,
              lineT: Math.random(),
              lineJitter: (Math.random() - 0.5) * 4,
              x: null,
              y: null,
            });
          }
        }
        while (next.length < PARTICLE_COUNT) {
          next.push({
            theta: Math.random() * Math.PI * 2,
            phi: Math.acos(2 * Math.random() - 1),
            shell: 4 + Math.pow(Math.random(), 0.75) * 40,
            size: 0.65 + Math.random() * 1.8,
            speed: (0.00002 + Math.random() * 0.00008) * (Math.random() < 0.5 ? -1 : 1),
            phase: Math.random() * Math.PI * 2,
            accent: Math.random() < 0.2 ? 2 : Math.random() < 0.5 ? 1 : 0,
            alpha: 0.55 + Math.random() * 0.4,
            cluster: 1,
            lineSide: Math.random() < 0.5 ? 0 : 1,
            lineT: Math.random(),
            lineJitter: (Math.random() - 0.5) * 4,
            x: null,
            y: null,
          });
        }
        particles = next.slice(0, PARTICLE_COUNT);
      }

      // 初始化粒子画布和尺寸。
      function setupParticleCanvas() {
        const canvas = particleCanvas.value;
        if (!canvas) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = 300 * dpr;
        canvas.height = 300 * dpr;
        particleCtx = canvas.getContext('2d');
        particleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        createParticles();
        requestFrame();
      }

      // 粒子外观预烘成离屏 sprite：一颗粒子原本要 3 次 arc + 3 次 fillStyle 拼串，
      // 300 颗就是每帧两千多次绘制调用；烘一张图之后每帧只剩一次 drawImage。
      // 颜色只在对齐变绿时变，所以 greenMix 变化超过阈值才重建。
      let spriteCache = { key: '', list: [] };
      const SPRITE_CORE = 6; // sprite 内部核心半径（单位：sprite 像素）
      const SPRITE_GLOW = 3.8; // 光晕半径倍数，与原逐帧绘制的 3.8× 一致
      const spriteRatio = Math.min(2, window.devicePixelRatio || 1);
      const spriteCore = SPRITE_CORE * spriteRatio;

      function particleSprites(palette) {
        const key = palette.map((color) => color.r + ',' + color.g + ',' + color.b).join('|');
        if (spriteCache.key === key) return spriteCache.list;
        const side = Math.ceil(SPRITE_GLOW * spriteCore * 2) + 4;
        const middle = side / 2;
        const glow = palette[2];
        const list = palette.map((color) => {
          const sprite = document.createElement('canvas');
          sprite.width = side;
          sprite.height = side;
          const ctx = sprite.getContext('2d');
          // 三层相对透明度与原来逐帧绘制时一致；粒子的 alpha 由 globalAlpha 统一乘上。
          ctx.fillStyle = 'rgba(' + glow.r + ', ' + glow.g + ', ' + glow.b + ', 0.2)';
          ctx.beginPath();
          ctx.arc(middle, middle, spriteCore * SPRITE_GLOW, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(' + color.r + ', ' + color.g + ', ' + color.b + ', 1)';
          ctx.beginPath();
          ctx.arc(middle, middle, spriteCore, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
          ctx.beginPath();
          ctx.arc(middle, middle, Math.max(0.45, spriteCore * 0.3), 0, Math.PI * 2);
          ctx.fill();
          return sprite;
        });
        spriteCache = { key, list };
        return list;
      }

      // 绘制爆炸粒子并推进其生命周期；由统一动画帧在悬停 / 拖拽时调用。
      function drawParticles(now) {
        if (!particleCtx) return;

        const ctx = particleCtx;
        const activeRadius = settings.size / 2;
        const dragBoost = draggingActive.value;
        const lineOffset = activeRadius + 10;
        const lineLength = 58;
        greenMix += ((guideActive.value ? 1 : 0) - greenMix) * 0.1;
        lineMix += ((guideActive.value ? 1 : 0) - lineMix) * 0.028;
        const palette = BLUE_PALETTE.map((color, index) =>
          mixColor(color, GREEN_PALETTE[index], greenMix)
        );
        const sprites = particleSprites(palette);
        // sprite 里核心半径是 spriteCore，因此要让核心显示成 size，
        // 整张 sprite 的绘制边长就是 size * (sprite 边长 / spriteCore)。
        const spriteSide = sprites[0].width;

        ctx.clearRect(0, 0, 300, 300);
        ctx.globalCompositeOperation = 'source-over';

        for (const particle of particles) {
          const theta =
            particle.theta +
            now * particle.speed * (dragBoost ? 3.4 : 1) +
            (dragBoost ? Math.sin(now * 0.0012 + particle.phase) * 0.06 : 0);
          const reach = activeRadius + 9 + particle.shell;
          const sinPhi = Math.sin(particle.phi);
          const x3 = Math.cos(theta) * sinPhi * reach;
          const y3 = Math.cos(particle.phi) * reach * 0.92;
          const z3 = Math.sin(theta) * sinPhi * reach;
          const depth = z3 / reach;
          const perspective = 1 + depth * 0.18;
          const wobble = dragBoost ? 2.2 : 0.7;
          const cloudX =
            150 +
            x3 * perspective +
            Math.sin(now * 0.0012 + particle.phase) * wobble;
          const cloudY =
            150 +
            y3 * perspective +
            Math.cos(now * 0.001 + particle.phase * 1.3) * wobble;

          let targetX = cloudX;
          let targetY = cloudY;
          if (verticalGuide.value) {
            targetX = 150 + particle.lineJitter;
            targetY = particle.lineSide
              ? 150 + lineOffset + particle.lineT * lineLength
              : 150 - lineOffset - lineLength + particle.lineT * lineLength;
          } else if (horizontalGuide.value) {
            targetY = 150 + particle.lineJitter;
            targetX = particle.lineSide
              ? 150 + lineOffset + particle.lineT * lineLength
              : 150 - lineOffset - lineLength + particle.lineT * lineLength;
          }

          const desiredX = cloudX + (targetX - cloudX) * lineMix;
          const desiredY = cloudY + (targetY - cloudY) * lineMix;
          if (particle.x == null) {
            particle.x = desiredX;
            particle.y = desiredY;
          } else {
            particle.x += (desiredX - particle.x) * 0.14;
            particle.y += (desiredY - particle.y) * 0.14;
          }
          const sx = particle.x;
          const sy = particle.y;

          const depthAlpha = 0.45 + 0.55 * ((depth + 1) / 2);
          const flicker = 0.55 + 0.45 * Math.sin(now * 0.0028 + particle.phase);
          const alpha =
            particle.alpha *
            flicker *
            depthAlpha *
            (dragBoost ? 1.08 : 0.95);
          const size =
            particle.size *
            (0.8 + 0.48 * ((depth + 1) / 2)) *
            (dragBoost ? 1.12 : 1);
          const sprite = sprites[particle.accent];
          const side = (size * spriteSide) / spriteCore;
          // 原来核心用 min(1, alpha*1.1)，这里整体乘同一个系数，光晕相对更亮 10%，肉眼无差。
          ctx.globalAlpha = Math.min(1, alpha * 1.1);

          for (let cluster = 0; cluster < particle.cluster; cluster += 1) {
            const offsetX = cluster === 0 ? 0 : Math.sin(particle.phase + cluster) * 4;
            const offsetY = cluster === 0 ? 0 : Math.cos(particle.phase + cluster) * 4;
            ctx.drawImage(
              sprite,
              sx + offsetX - side / 2,
              sy + offsetY - side / 2,
              side,
              side
            );
          }
        }

        ctx.globalAlpha = 1;
      }

      // 判断坐标是否落在小球外形内。
      // 趋近倾斜会把球体整体平移，命中测试要跟着减掉，否则贴边时会出现“看着在球上却没反应”。
      function insideBall(x, y) {
        const scale = Math.max(0.001, settings.size / 300);
        const viewX = 150 + (x - 150 - lean.x) / scale;
        const viewY = 150 + (y - 150 - lean.y) / scale;
        const shape = ballShape.value;
        const pad = 4 / scale;
        const left = shape.x - pad;
        const top = shape.y - pad;
        const right = shape.x + shape.width + pad;
        const bottom = shape.y + shape.height + pad;
        const rx = Math.min(shape.rx + pad, (right - left) / 2);
        const ry = Math.min(shape.ry + pad, (bottom - top) / 2);
        const innerLeft = left + rx;
        const innerRight = right - rx;
        const innerTop = top + ry;
        const innerBottom = bottom - ry;
        const cx = Math.max(innerLeft, Math.min(innerRight, viewX));
        const cy = Math.max(innerTop, Math.min(innerBottom, viewY));
        const nx = rx > 0 ? (viewX - cx) / rx : viewX < left || viewX > right ? 1 : 0;
        const ny = ry > 0 ? (viewY - cy) / ry : viewY < top || viewY > bottom ? 1 : 0;
        return nx * nx + ny * ny <= 1;
      }

      // 判断坐标是否落在菜单区域。
      function insideMenu(x, y) {
        if (!menuOpen.value || !menuPlacement.value) return false;
        const { left, top, width, height } = menuPlacement.value;
        const dx = x - clamp(x, left, left + width);
        const dy = y - clamp(y, top, top + height);
        return Math.abs(dx) <= 6 && Math.abs(dy) <= 6;
      }

      // 更新小球点击穿透状态。
      function setHit(next) {
        if (next === hit) return;
        hit = next;
        api.setInteractive(next);
      }

      // 通知分离时给小球加一个朝出口方向的挤压动画。
      const pullVectors = {
        left: [-1, 0, 1, -1],
        right: [1, 0, 1, -1],
        up: [0, -1, -1, 1],
        down: [0, 1, -1, 1],
      };

      // 播放小球挤压；direction 由通知布局给出。
      function playNoticePull(direction) {
        const vector = pullVectors[direction] || pullVectors.left;
        noticePullStyle['--notice-pull-x'] = String(vector[0]);
        noticePullStyle['--notice-pull-y'] = String(vector[1]);
        noticePullStyle['--notice-pull-sx'] = String(vector[2]);
        noticePullStyle['--notice-pull-sy'] = String(vector[3]);
        noticePull.value = false;
        requestAnimationFrame(() => {
          noticePull.value = true;
        });
        clearTimeout(noticePullTimer);
        noticePullTimer = window.setTimeout(() => {
          noticePull.value = false;
        }, 1140);
      }

      // 组件计算完最终方向后同步小球挤压，并记下通知球1的位置给通知球2做锚点。
      function onNoticeLayout(info) {
        if (info && info.orb) noticeOrb.value = { ...info.orb };
        playNoticePull(info && info.direction);
        reportNoticeOrbs();
      }

      // 通知球2的位置用于消息球继续向左/向上排。
      function onNoticeSecondaryLayout(info) {
        if (info && info.orb) noticeOrbSecondary.value = { ...info.orb };
        reportNoticeOrbs();
      }

      // 把通知球位置换算成屏幕坐标交给主进程；消息球据此排在最外侧。
      function reportNoticeOrbs() {
        if (!api.reportNoticeOrbs) return;
        const offsetX = Number.isFinite(window.screenX) ? window.screenX : 0;
        const offsetY = Number.isFinite(window.screenY) ? window.screenY : 0;
        const toScreen = (orb) => {
          if (!orb) return null;
          const x = Number(orb.x);
          const y = Number(orb.y);
          const r = Number(orb.r);
          if (![x, y, r].every(Number.isFinite)) return null;
          return {
            x: Math.round(offsetX + x),
            y: Math.round(offsetY + y),
            r: Math.max(0, Math.round(r)),
          };
        };
        api.reportNoticeOrbs({
          primary: toScreen(noticeOrb.value),
          secondary: toScreen(noticeOrbSecondary.value),
        });
      }

      // 通知球收回后清理组件状态。
      function onNoticeClosed(event) {
        noticeActive.value = false;
        noticePayload.value = null;
        noticeOrb.value = null;
        noticePull.value = false;
        reportNoticeOrbs();
        if (event && event.id) {
          api.noticeClosed({ id: event.id, reason: event.reason || 'timeout' });
        }
      }

      // 通知球2从通知球1的左侧边缘再长出来，锚点取球1的最终位置。
      function onNoticeSecondary(payload) {
        const first = noticePayload.value;
        const base = first && first.view;
        const orb = noticeOrb.value;
        if (!payload || !first || !base || !orb) return;
        noticePayloadSecondary.value = payload;
        noticeContextSecondary.value = {
          ...base,
          mode: 'ball',
          anchor: {
            x: orb.x,
            y: orb.y,
            halfW: orb.r,
            halfH: orb.r,
            rx: orb.r,
            ry: orb.r,
            size: settings.size,
          },
          preferred: payload.noticeSide === 'right' ? ['right'] : ['left'],
        };
        noticeActiveSecondary.value = true;
        react('notice');
      }

      // 通知球2收回后只清理球2。
      function onNoticeSecondaryClosed(event) {
        noticeActiveSecondary.value = false;
        noticePayloadSecondary.value = null;
        noticeContextSecondary.value = null;
        noticeOrbSecondary.value = null;
        reportNoticeOrbs();
        if (event && event.id) {
          api.noticeClosed({ id: event.id, reason: event.reason || 'timeout' });
        }
      }

      // 打开设置、进入避让或开菜单时直接收掉两条通知。
      function dropNotice() {
        if (!noticeActive.value && !noticeActiveSecondary.value) return;
        const ids = [
          noticePayload.value && noticePayload.value.id,
          noticePayloadSecondary.value && noticePayloadSecondary.value.id,
        ].filter(Boolean);
        noticeActive.value = false;
        noticeActiveSecondary.value = false;
        noticePayload.value = null;
        noticePayloadSecondary.value = null;
        noticeContextSecondary.value = null;
        noticeOrb.value = null;
        noticeOrbSecondary.value = null;
        noticePull.value = false;
        reportNoticeOrbs();
        for (const id of ids) api.noticeClosed({ id, reason: 'cancelled' });
      }

      // 设置爆炸展开状态并同步动画。
      function setExploded(value) {
        exploded.value = value;
        if (value) dropNotice();
        menuOpen.value = false;
        pressed.value = false;
        draggingActive.value = false;
        verticalGuide.value = false;
        horizontalGuide.value = false;
        hovering.value = false;
        cursorVisible.value = false;
        setHit(false);
      }

      // 请求主进程重新计算小球对齐状态。
      function requestAlignment() {
        const now = performance.now();
        if (now - alignRequestedAt < 120) return;
        alignRequestedAt = now;
        api.requestAlign();
      }

      // 趋近倾斜：光标靠近时球朝它偏几个像素，离开回正。
      // 偏移量比眼睛的“注视”更外显，但只偏 3px，不至于让球看起来在漂。
      function aimLean(dx, dy) {
        const radius = (Number(settings.size) || DEFAULT.size) / 2;
        const distance = Math.hypot(dx, dy);
        const strength =
          distance <= radius ? 1 : Math.max(0, 1 - (distance - radius) / LEAN_REACH);
        const blocked =
          strength <= 0 ||
          menuOpen.value ||
          exploded.value ||
          avoiding.value ||
          draggingActive.value ||
          suspended.value ||
          noticeActive.value ||
          noticeActiveSecondary.value;
        if (blocked) {
          leanTarget.x = 0;
          leanTarget.y = 0;
          return;
        }
        const length = distance || 1;
        const reach = motionLevel.value === 'quiet' ? 0 : LEAN_MAX * strength;
        leanTarget.x = (dx / length) * reach;
        leanTarget.y = (dy / length) * reach;
      }

      // 把 lean 写进 DOM；字符串没变就不碰。
      function writeLean() {
        const element = leanEl.value;
        if (!element) return;
        const next = 'translate(' + lean.x.toFixed(2) + 'px, ' + lean.y.toFixed(2) + 'px)';
        if (next === lastLeanWrite) return;
        lastLeanWrite = next;
        element.style.transform = next;
      }

      // 倾斜用比视线更软的缓动：它是“身体”，不该跟着光标抽。
      function stepLean(delta) {
        const gapX = leanTarget.x - lean.x;
        const gapY = leanTarget.y - lean.y;
        if (Math.abs(gapX) < MOTION_EPSILON && Math.abs(gapY) < MOTION_EPSILON) {
          if (lean.x !== leanTarget.x || lean.y !== leanTarget.y) {
            lean.x = leanTarget.x;
            lean.y = leanTarget.y;
            writeLean();
          }
          return false;
        }
        const ease = Math.min(1, 0.16 * delta);
        lean.x += gapX * ease;
        lean.y += gapY * ease;
        writeLean();
        return true;
      }

      // 根据视线偏移计算球面朝向。只算朝向、不做唤醒：待机小动作也用它。
      function aimGazeTarget(dx, dy) {
        const distance = Math.hypot(dx, dy);
        if (distance < 0.6) {
          target.x = 0;
          target.y = 0;
          return;
        }
        const focus = Math.max(60, Math.min(300, 300) * 0.28);
        const reach = Math.min(
          0.85,
          Math.tanh(distance / focus) * (EYE_FOLLOW / 100) * 1.5
        );
        target.x = (dx / distance) * reach;
        target.y = (dy / distance) * reach;
      }

      function aimByOffset(dx, dy) {
        // 任何一次瞄准都要把动画链叫醒；静止时这条链是停着的。
        requestFrame();
        aimLean(dx, dy);
        lastAim.x = dx;
        lastAim.y = dy;
        if (Date.now() < glanceUntil) return;
        aimGazeTarget(dx, dy);
      }

      // 处理小球上的鼠标移动。
      function onMove(event) {
        if (exploded.value) {
          setHit(false);
          return;
        }
        const x = event.clientX;
        const y = event.clientY;
        placeCursor(x, y);
        if (insideBall(x, y)) {
          if (glanceUntil) endGlance();
          touchInteraction();
        }
        const noticeHit =
          (noticeRef.value ? noticeRef.value.hitTest(x, y) : false) ||
          (noticeRefSecondary.value ? noticeRefSecondary.value.hitTest(x, y) : false);
        setHit(insideBall(x, y) || insideMenu(x, y) || noticeHit);
        if (noticeRef.value) noticeRef.value.pointerMove(x, y);
        if (noticeRefSecondary.value) noticeRefSecondary.value.pointerMove(x, y);
        const wasHovering = hovering.value;
        hovering.value = insideBall(x, y) && !avoiding.value;
        cursorVisible.value = hovering.value || dragging;
        if (hovering.value) requestAlignment();
        // 指针离开球体时解除避让暂停，窗口重新回到前台后再次收缩。
        if (
          wasHovering &&
          !hovering.value &&
          !menuOpen.value &&
          !dragging &&
          !avoiding.value &&
          !emerging.value &&
          !exploded.value
        ) {
          api.notifyBallLeave();
        }

        aimByOffset(x - 150, y - 150);

        if (start) {
          const dx = event.screenX - start.x;
          const dy = event.screenY - start.y;
          if (!dragging && Math.hypot(dx, dy) > 4) {
            dragging = true;
            draggingActive.value = true;
            menuOpen.value = false;
          }
          if (dragging) {
            api.dragMove(dx, dy);
            pushDragSample(event.screenX, event.screenY, performance.now());
          }
        }
      }

      // 松手速度：取最后一小段位移除以时间，样本太短容易受单帧抖动影响。
      function pushDragSample(x, y, at) {
        dragSamples.push({ x, y, at });
        if (dragSamples.length > 8) dragSamples.shift();
      }

      function releaseVelocity() {
        if (dragSamples.length < 2) return null;
        const last = dragSamples[dragSamples.length - 1];
        let first = dragSamples[0];
        for (let index = dragSamples.length - 2; index >= 0; index -= 1) {
          first = dragSamples[index];
          if (last.at - first.at >= 70) break;
        }
        const span = Math.max(8, last.at - first.at);
        return {
          vx: ((last.x - first.x) / span) * 1000,
          vy: ((last.y - first.y) / span) * 1000,
        };
      }

      // 处理鼠标离开小球。
      function onLeave() {
        if (dragging) return;
        if (noticeRef.value) noticeRef.value.pointerLeave();
        if (noticeRefSecondary.value) noticeRefSecondary.value.pointerLeave();
        target.x = 0;
        target.y = 0;
        // 光标走了，视线与倾斜都要回正；主进程的 gaze 可能还在低频采样，这里主动排一帧。
        // 小动作的“看别处”也一并取消，否则它到点会把眼睛还回一个已经过期的方向。
        glanceUntil = 0;
        clearTimeout(glanceTimer);
        glanceTimer = 0;
        leanTarget.x = 0;
        leanTarget.y = 0;
        requestFrame();
        hovering.value = false;
        verticalGuide.value = false;
        horizontalGuide.value = false;
        cursorVisible.value = false;
        setHit(false);
        menuOpen.value = false;
        // 离开小球窗口时同样解除避让暂停。
        if (!avoiding.value && !emerging.value) api.notifyBallLeave();
      }

      // 处理小球按下并开始拖动。
      function onDown(event) {
        if (exploded.value || event.button !== 0) return;
        if (!insideBall(event.clientX, event.clientY)) return;
        event.preventDefault();
        touchInteraction();
        api.dragStart();
        start = { x: event.screenX, y: event.screenY };
        dragging = false;
        dragSamples.length = 0;
        pushDragSample(event.screenX, event.screenY, performance.now());
        hovering.value = true;
        cursorVisible.value = true;
        requestAlignment();
        pressed.value = true;
        requestFrame();
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
      }

      // 处理拖动释放并吸附。
      function onUp(event) {
        if (exploded.value) return;
        if (!start) return;
        const wasDragging = dragging;
        start = null;
        dragging = false;
        draggingActive.value = false;
        verticalGuide.value = false;
        horizontalGuide.value = false;
        pressed.value = false;
        requestFrame();
        if (event) {
          placeCursor(event.clientX, event.clientY);
          hovering.value = insideBall(event.clientX, event.clientY);
          cursorVisible.value = hovering.value;
          if (hovering.value) requestAlignment();
        }
        if (wasDragging) {
          // 甩得够快的话主进程会接着滑行并反弹，速度不够就照常吸附。
          const velocity = releaseVelocity();
          tapCount = 0;
          react('land', velocity?.vx < 0 ? -1 : 1);
          api.dragEnd(velocity).then((next) => {
            if (next) Object.assign(settings, next);
          });
        } else {
          api.dragCancel();
          const now = performance.now();
          tapCount = now - lastTap < 650 ? tapCount + 1 : 1;
          lastTap = now;
          if (tapCount === 2) react('puzzle');
          else if (tapCount >= 3) {
            react('stomp');
            tapCount = 0;
          } else react('tap');
          menuOpen.value = !menuOpen.value;
          if (menuOpen.value) {
            setHit(true);
            dropNotice();
          }
        }
      }

      // 取消当前拖动。
      function onCancel() {
        if (!start) return;
        const wasDragging = dragging;
        start = null;
        dragging = false;
        draggingActive.value = false;
        verticalGuide.value = false;
        horizontalGuide.value = false;
        pressed.value = false;
        hovering.value = false;
        cursorVisible.value = false;
        requestFrame();
        if (wasDragging) {
          api.dragEnd().then((next) => {
            if (next) Object.assign(settings, next);
          });
        } else {
          api.dragCancel();
        }
      }

      // 右键球：收起球内菜单，交给主进程弹应用菜单（与托盘同一套自绘菜单）。
      function onContextMenu() {
        if (exploded.value) return;
        menuOpen.value = false;
        cursorVisible.value = false;
        if (api.openBallMenu) api.openBallMenu();
      }

      function runMenuItem(item) {
        menuOpen.value = false;
        cursorVisible.value = false;
        setHit(false);
        if (typeof api[item.action] === 'function') api[item.action]();
      }

      // 单次眨眼：闭合 → 睁到 1.06 过冲 → 落回 1；完全睁开后回调 done。
      function blinkOnce(done) {
        blink.value = 0.08;
        const closeTimer = window.setTimeout(() => {
          blinkTimers.delete(closeTimer);
          blink.value = 1.06;
          const settleTimer = window.setTimeout(() => {
            blinkTimers.delete(settleTimer);
            blink.value = 1;
            if (done) done();
          }, BLINK_SETTLE_MS);
          blinkTimers.add(settleTimer);
        }, BLINK_CLOSE_MS);
        blinkTimers.add(closeTimer);
      }

      // 安排下一次眨眼动画；睡着时不眨（眼睛本来就是一条缝，再眨会闪）。
      // 少数情况补一下连眨：固定单次眨眼看久了会像定时器。
      function scheduleBlink() {
        blinkTimer = window.setTimeout(
          () => {
            if (suspended.value || expressionState.value.base === 'sleep' || expressionState.value.overlay === 'dance') {
              // 舞动期间不眨眼，避免刚睁开就收回去；听歌态现在和待机一样自然睁眼，
              // 不再需要专门停掉眨眼。
              scheduleBlink();
              return;
            }
            if (motionLevel.value === 'lively' && !scanning.value && !expressionState.value.overlay &&
                !pressed.value && !noticeActive.value && Math.random() < .2) {
              react('wink');
              scheduleBlink();
              return;
            }
            blinkOnce(() => {
              if (Math.random() < motionProfile.value.doubleBlink) {
                blinkTimer = window.setTimeout(() => blinkOnce(scheduleBlink), 120);
                return;
              }
              scheduleBlink();
            });
          },
          randomBetween(2400, 5200) * Math.sqrt(motionProfile.value.interval)
        );
      }

      // 驱动小球的连续动画帧。
      // 上一帧的时间戳；0 表示动画链已经停了，恢复时按一帧积分。
      let lastFrameAt = 0;

      // 视线弹簧推进一帧；返回是否还在动。
      function stepGaze(delta) {
        const damping = 0.34 - (EYE_BOUNCE / 100) * 0.22;
        gazeVelocity.x +=
          ((target.x - gaze.x) * EYE_TRACK_STIFFNESS - gazeVelocity.x * damping) * delta;
        gazeVelocity.y +=
          ((target.y - gaze.y) * EYE_TRACK_STIFFNESS - gazeVelocity.y * damping) * delta;
        gaze.x += gazeVelocity.x * delta;
        gaze.y += gazeVelocity.y * delta;
        // settleGaze 返回“还在动”，两根轴都要收口：
        // 用 || 短路会让另一根轴在收敛那一帧被跳过。
        const movingX = settleGaze('x');
        const movingY = settleGaze('y');
        return movingX || movingY;
      }

      // 死区收敛：进入死区就直接写成目标并清掉速度。
      // 弹簧是欠阻尼的（damping 0.241 < 临界 0.49），不收口永远回不到精确目标，
      // 每帧一个 1e-9 的变化就够触发一次整棵模板重渲染。
      function settleGaze(axis) {
        const distance = Math.abs(target[axis] - gaze[axis]);
        if (distance < MOTION_EPSILON && Math.abs(gazeVelocity[axis]) < MOTION_EPSILON) {
          if (gaze[axis] !== target[axis]) gaze[axis] = target[axis];
          gazeVelocity[axis] = 0;
          return false;
        }
        return true;
      }

      // 左手跟随走同一条时钟；锤击进行中（冻结）不推进。
      function stepFollow(delta) {
        if (leftFollowFrozen) return false;
        const followEase = Math.min(1, 0.14 * delta);
        follow.x += (followTarget.x - follow.x) * followEase;
        follow.y += (followTarget.y - follow.y) * followEase;
        const doneX = Math.abs(followTarget.x - follow.x) < MOTION_EPSILON;
        const doneY = Math.abs(followTarget.y - follow.y) < MOTION_EPSILON;
        if (doneX) follow.x = followTarget.x;
        if (doneY) follow.y = followTarget.y;
        return !(doneX && doneY);
      }

      // 排一帧；已经排过就复用，保证视线 / 左手 / 粒子多次请求只占一个帧。
      // 挂起期间一律不排：锁屏后不该还有东西在跑。
      function requestFrame() {
        if (!alive || suspended.value || frameScheduled) return;
        frameScheduled = true;
        raf = requestAnimationFrame(tick);
      }

      // 唯一的动画帧：视线、左手跟随、粒子都在这一条链上。
      // 三者都静止时不再排下一帧——球的窗口是常驻的，空闲时必须真的空闲下来。
      function tick(now) {
        frameScheduled = false;
        if (!alive) return;
        const stamp = typeof now === 'number' ? now : performance.now();
        const delta = lastFrameAt ? clamp((stamp - lastFrameAt) / 16.67, 0.1, 2.5) : 1;
        lastFrameAt = stamp;

        const particlesActive = hovering.value || draggingActive.value;
        const danceFrame = danceActive.value;
        const gazeActive = stepGaze(delta);
        const followActive = stepFollow(delta);
        const leanActive = stepLean(delta);
        // 眼睛的坐标每帧直接写 DOM；字符串没变就不碰，描边这类静态属性也不重排。
        writeEyes();
        if (particlesActive) drawParticles(stamp);

        if (gazeActive || followActive || leanActive || particlesActive || danceFrame) {
          requestFrame();
          return;
        }
        // 彻底静止：下次恢复时按一帧积分，不用一段很长的间隔去跳。
        lastFrameAt = 0;
      }

      // 应用当前主题到小球视图。
      function applyTheme() {
        window.MiTheme.apply(settings.theme);
        resolvedTheme.value = window.MiTheme.resolve(settings.theme);
      }

      watch(() => settings.theme, applyTheme);

      function updateMotionPreference() {
        reducedMotion.value = motionQuery.matches;
      }

      // 改档和暂停时立即停止旧动作，避免已排队的舞步沿用旧强度。
      watch([() => settings.ballMotionLevel, () => settings.ballExpressionEnabled, reducedMotion, suspended], () => {
        window.MiBallMotion.stop(motionBody.value);
        if (glanceUntil) endGlance();
        if (!settings.ballExpressionEnabled) {
          scanRequested.value = false;
          idleLevel = 0;
          dispatchExpression('ready');
        }
        cancelDance();
        scheduleDance(randomBetween(DANCE_FIRST_MIN_MS, DANCE_FIRST_MAX_MS));
        scheduleIdleMicro();
        aimLean(lastAim.x, lastAim.y);
        requestFrame();
      });

      watch([exploded, avoiding], ([open, hidden]) => {
        if (open || hidden) window.MiBallMotion.stop(motionBody.value);
      });

      // 悬停 → 好奇；按压 → 挤压；松手回基础态。
      // 进入要驻留 80ms、离开要等 200ms 才回落：鼠标扫过球面时不会闪一下表情。
      watch(hovering, (value) => {
        clearTimeout(hoverInTimer);
        clearTimeout(hoverOutTimer);
        hoverInTimer = 0;
        hoverOutTimer = 0;
        // 悬停决定粒子层要不要画，动画链得跟着醒。
        requestFrame();
        if (value) {
          hoverInTimer = window.setTimeout(() => {
            hoverInTimer = 0;
            if (!menuOpen.value && !pressed.value && !scanning.value && settings.ballExpressionEnabled) {
              dispatchExpression('hover', { value: true });
            }
          }, HOVER_IN_MS);
          return;
        }
        hoverOutTimer = window.setTimeout(() => {
          hoverOutTimer = 0;
          dispatchExpression('hover', { value: false });
        }, HOVER_OUT_MS);
      });
      watch(pressed, (value) => dispatchExpression(value ? 'press' : 'release'));

      // 表情切了、按下了、眨眼了，眼睛的间距 / 倾角 / 上下会变；这些在 transform 里，
      // 所以要一帧把新姿态写进去（形状本身由 eyeRects 的响应式负责）。
      watch(currentPose, () => requestFrame());

      // 锁屏 / 休眠：直接掐掉已排的帧，并靠 requestFrame 的守卫挡住新的；解锁后自动恢复。
      watch(suspended, (value) => {
        if (value) {
          cancelAnimationFrame(raf);
          frameScheduled = false;
          lastFrameAt = 0;
          return;
        }
        requestFrame();
      });

      // 初始化小球数据、事件监听和动画循环。
      onMounted(async () => {
        motionQuery.addEventListener('change', updateMotionPreference);
        // 眼睛的 transform 是命令式写的，挂载后先落一帧，避免首帧眼睛停在原点闪一下。
        writeEyes();
        const state = await api.getSettings();
        if (state && state.settings) Object.assign(settings, state.settings);
        applyTheme();
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (settings.theme === 'system') applyTheme();
        });

        api.onSettings((next) => {
          const positionChanged = next.position !== settings.position;
          const menuChanged =
            JSON.stringify(next.ballMenuItems) !== JSON.stringify(settings.ballMenuItems);
          const musicSettingChanged =
            next.ballMusicDance !== settings.ballMusicDance ||
            next.ballExpressionEnabled !== settings.ballExpressionEnabled;
          Object.assign(settings, next);
          if (positionChanged) menuOpen.value = false;
          // 菜单入口变了就收起旧菜单并重新量一次占位，避免仍按六项网格定位。
          if (menuChanged) {
            menuOpen.value = false;
            requestAlignment();
          }
          // 开关变化时用最近一次媒体状态重新判断，不必等下一轮采样。
          if (musicSettingChanged) applyMusicState(lastMusicState);
        });
        if (api.getMusicState) {
          api.getMusicState().then(applyMusicState).catch(() => {});
        }
        if (api.onBallMusic) {
          unwatchMusic = api.onBallMusic((payload) => applyMusicState(payload));
        }
        api.onBallAvoidEnter(() => {
          dropNotice();
          exploded.value = false;
          menuOpen.value = false;
          cursorVisible.value = false;
          hovering.value = false;
          draggingActive.value = false;
          verticalGuide.value = false;
          horizontalGuide.value = false;
          emerge.value = null;
          emerging.value = false;
          avoiding.value = true;
          setHit(false);
        });
        api.onBallAvoidExit(() => {
          exploded.value = false;
          cursorVisible.value = false;
          hovering.value = false;
          emerge.value = null;
          emerging.value = false;
          avoiding.value = false;
          setHit(false);
        });
        api.onBallAlign((payload) => {
          if (payload?.menu) menuPlacement.value = payload.menu;
          verticalGuide.value = Boolean(payload && payload.xCentered);
          horizontalGuide.value = Boolean(payload && payload.nearSide && payload.yCentered);
        });
        api.onBallExplode(() => setExploded(true));
        api.onBallAssemble(() => setExploded(false));
        api.onNotice((payload) => {
          if (!payload) return;
          noticePayload.value = payload;
          noticeActive.value = true;
          if (danceActive.value) {
            cancelDance();
            scheduleDance(randomBetween(DANCE_GAP_MIN_MS, DANCE_GAP_MAX_MS));
          }
          react('notice');
        });
        if (api.onNoticeSecondary) {
          api.onNoticeSecondary((payload) => onNoticeSecondary(payload));
        }
        api.onNoticeHide((payload) => {
          const id = payload && payload.id;
          if (
            noticeRef.value &&
            (!id || (noticePayload.value && payload.id === noticePayload.value.id))
          ) {
            noticeRef.value.retract('cancelled');
          }
          if (
            noticeRefSecondary.value &&
            (!id ||
              (noticePayloadSecondary.value && payload.id === noticePayloadSecondary.value.id))
          ) {
            noticeRefSecondary.value.retract('cancelled');
          }
        });
        api.onBallGaze((payload) => {
          if (!payload) return;
          const dx = Number(payload.dx) || 0;
          const dy = Number(payload.dy) || 0;
          // 用相邻两次视线坐标的差值判断鼠标移动方向；停住后没有新事件，由定时器回位。
          const moveX = lastGazeX == null ? 0 : dx - lastGazeX;
          const moveY = lastGazeY == null ? 0 : dy - lastGazeY;
          lastGazeX = dx;
          lastGazeY = dy;
          aimByOffset(dx, dy);
          aimHandFollow(moveX, moveY);
        });
        if (api.onBallKeyPulse) {
          unwatchKeyPulse = api.onBallKeyPulse((payload) => onBallKeyPulse(payload));
        }
        api.onBallEmerge((payload) => {
          exploded.value = false;
          avoiding.value = false;
          cursorVisible.value = false;
          hovering.value = false;
          emerging.value = true;
          // 从避让条回来等于“重新出现”，先醒一下再回基础态。
          lastInteractionAt = Date.now();
          idleLevel = 0;
          dispatchExpression('wake');
          emerge.value = {
            x: Number(payload && payload.offsetX) || 0,
            y: Number(payload && payload.offsetY) || 0,
            scale: Math.max(0.05, Math.min(1, Number(payload && payload.scale) || 1)),
          };
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              emerge.value = null;
              emerging.value = false;
            });
          });
        });

        // 情绪事件：主进程只说“发生了什么”，表情由本地状态机决定。
        if (api.onBallEmotion) {
          unwatchEmotion = api.onBallEmotion((payload) => {
            if (!payload || !payload.event) return;
            if (payload.event === 'scan') {
              if (scanRequested.value === payload.active) return;
              scanRequested.value = payload.active;
              if (!payload.active) return;
              if (danceActive.value) finishDance();
              if (glanceUntil) endGlance();
              if (['curious', 'stretch', 'wake'].includes(expressionState.value.overlay)) {
                dispatchExpression('quiet');
              }
              if (scanning.value) window.MiBallMotion.stop(motionBody.value);
              return;
            }
            dispatchExpression(payload.event, payload);
            if (payload.event === 'wake' || payload.event === 'return') {
              lastInteractionAt = Date.now();
              idleLevel = 0;
            }
          });
        }
        // 锁屏 / 休眠：停帧 + 暂停 CSS 呼吸，解锁后恢复。
        if (api.onBallPower) {
          unwatchPower = api.onBallPower((payload) => {
            suspended.value = Boolean(payload && payload.suspended);
          });
        }
        dispatchExpression('ready');
        startExpressionLoop();
        startIdleWatcher();
        scheduleIdleMicro();

        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        setupParticleCanvas();
        scheduleBlink();
        requestFrame();
      });

      // 卸载时清理动画、监听器和定时器。
      onBeforeUnmount(() => {
        if (sideMenuOpen.value) api.setSideMenuOpen(false);
        alive = false;
        motionQuery.removeEventListener('change', updateMotionPreference);
        window.MiBallMotion.stop(motionBody.value);
        cancelAnimationFrame(raf);
        frameScheduled = false;
        lastFrameAt = 0;
        clearTimeout(blinkTimer);
        blinkTimers.forEach((timer) => clearTimeout(timer));
        blinkTimers.clear();
        clearTimeout(hoverInTimer);
        clearTimeout(hoverOutTimer);
        clearTimeout(noticePullTimer);
        clearTimeout(mouseIdleTimer);
        clearInterval(expressionTimer);
        clearInterval(idleTimer);
        clearTimeout(microTimer);
        clearTimeout(glanceTimer);
        clearTimeout(danceTimer);
        clearTimeout(danceEndTimer);
        danceTimer = 0;
        danceEndTimer = 0;
        danceActive.value = false;
        danceMove.value = '';
        clearMusicNotes();
        clearKeycaps();
        if (unwatchSystem) unwatchSystem();
        if (typeof unwatchKeyPulse === 'function') unwatchKeyPulse();
        if (typeof unwatchEmotion === 'function') unwatchEmotion();
        if (typeof unwatchPower === 'function') unwatchPower();
        if (typeof unwatchMusic === 'function') unwatchMusic();
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      });

      return {
        settings,
        menuOpen,
        avoiding,
        emerging,
        pressed,
        motionBody,
        scanning,
        motionLevel,
        danceStyle,
        draggingActive,
        hovering,
        exploded,
        suspended,
        particleCanvas,
        noticeRef,
        noticeActive,
        noticePayload,
        noticeRefSecondary,
        noticeActiveSecondary,
        noticePayloadSecondary,
        noticeContextSecondary,
        noticePull,
        noticePullStyle,
        onNoticeLayout,
        onNoticeSecondaryLayout,
        onNoticeClosed,
        onNoticeSecondary,
        onNoticeSecondaryClosed,
        verticalGuide,
        horizontalGuide,
        guideActive,
        guideStyle,
        cursorVisible,
        cursorEl,
        leanEl,
        orb,
        eyeColor,
        handOrbs,
        handsVisible,
        keycaps,
        wrapStyle,
        ballShape,
        menuPlacement,
        menuStyle,
        menuItems,
        eyeRects,
        eyeEls,
        eyeInk,
        expressionClass,
        danceClass,
        blinking,
        music,
        musicNotes,
        icon,
        onMove,
        onLeave,
        onDown,
        runMenuItem,
        onContextMenu,
      };
    },
  };

  window.MiBallView = BallView;
})();
