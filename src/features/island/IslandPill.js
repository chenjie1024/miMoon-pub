// 灵动岛胶囊：时间 / 日期 / 天气。颜色取自小球材质，文字沿用眼睛色并做对比度校正。
// 组件自带秒级时钟，灵动岛窗口和设置页预览共用同一份渲染。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } = Vue;

  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  // 专注环用短刻度展示剩余时间。
  const FOCUS_TICKS = 16;
  const SYSTEM_TICKS = 24;
  const LYRIC_WAVE = `
    <span class="island-wave" :class="{ playing: lyricActive }" aria-hidden="true">
      <i v-for="n in 5" :key="n"></i>
    </span>`;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  // 生成圆环刻度；active 从 12 点方向顺时针点亮。
  function ringTicks(count, fraction) {
    const active = Math.round(clamp(Number(fraction) || 0, 0, 1) * count);
    return Array.from({ length: count }, (_, index) => ({
      index,
      angle: (index * 360) / count,
      active: index < active,
    }));
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  // 灵动岛上的金额固定显示两位小数，保持紧凑不额外加千分位。
  function formatAmount(value) {
    const number = Number(value);
    const safe = Number.isFinite(number) ? number : 0;
    return safe.toFixed(2);
  }

  const IslandPill = {
    props: {
      settings: { type: Object, default: () => ({}) },
      weather: { type: Object, default: null },
      widgets: { type: Array, default: () => [] },
      speech: { type: Object, default: null },
      focus: { type: Object, default: null },
      system: { type: Object, default: null },
      network: { type: Object, default: null },
      schedule: { type: Object, default: null },
      lyrics: { type: Object, default: null },
      // 繁简转换由 IslandView 注入；设置页预览、天气面板不加载映射表。
      scriptConvert: { type: Function, default: null },
      lyricScript: { type: String, default: 'original' },
      theme: { type: String, default: 'light' },
      side: { type: String, default: 'right' },
      preview: { type: Boolean, default: false },
    },
    // 胶囊内容一变化就报一次自然宽度，主进程据此伸缩灵动岛窗口。
    emits: ['measure'],
    template: `
      <div
        ref="pillEl"
        class="island-pill"
        :data-material="settings.islandMaterial"
        :data-compact="settings.islandCompact || null"
        :class="[
          'side-' + side,
          {
            'is-preview': preview,
            'is-stale': stale,
            'is-speaking': speaking,
            'is-takeover': takeover,
            'is-takeover-fixed': takeoverFixed,
          },
        ]"
        :style="pillStyle"
        role="status"
        :aria-label="ariaLabel"
      >
        <template v-if="speaking">
          <span class="island-speech-dot" :class="'tone-' + speechTone" aria-hidden="true"></span>
          <span class="island-speech">{{ speech.text }}</span>
        </template>
        <template v-else-if="takeover">
          <span
            class="island-lyrics island-lyrics--takeover"
            :aria-label="lyricAria"
          >
            ${LYRIC_WAVE}
            <span
              ref="lyricTextEl"
              class="island-lyric-text"
              :class="{ 'is-marquee': lyricMarquee }"
            >
              <span class="island-lyric-inner">{{ takeoverText }}</span>
            </span>
          </span>
        </template>
        <template v-else>
          <span v-if="showTime" class="island-time" data-hint="time">{{ timeText }}</span>
          <span v-if="showDate" class="island-date island-calendar" :data-day="calendarDay" data-hint="date">
            <b class="island-page-day" aria-hidden="true">{{ settings.islandCompact ? now.getDate() : '· ·' }}</b>
            <span v-if="!settings.islandCompact">{{ calendarText }}</span>
          </span>
          <span v-if="showWeather && (showDate || showTime)" class="island-sep" aria-hidden="true"></span>
          <span v-if="showWeather" class="island-weather" data-hint="weather" :class="{ 'is-pending': !weatherReady }">
            <span v-if="regionLabel" class="island-region">{{ regionLabel }}</span>
            <span class="island-weather-icon" v-html="weatherIcon"></span>
            <span class="island-temp">{{ tempText }}</span>
          </span>
          <template v-if="showLyricChip">
            <span
              v-if="showDate || showTime || showWeather"
              class="island-sep"
              aria-hidden="true"
            ></span>
            <span
              class="island-lyrics island-lyrics--chip"
              data-hint="lyrics"
              :aria-label="lyricAria"
            >
              ${LYRIC_WAVE}
              <span
                ref="lyricTextEl"
                class="island-lyric-text"
                :class="{ 'is-marquee': lyricMarquee }"
              >
                <span class="island-lyric-inner">{{ chipText }}</span>
              </span>
            </span>
          </template>
          <template v-for="(widget, index) in widgetItems" :key="widget.id">
            <span
              v-if="showDate || showTime || showWeather || showLyricChip || index > 0"
              class="island-sep"
              aria-hidden="true"
            ></span>
            <span
              v-if="widget.type === 'focus'"
              class="island-widget island-widget--focus"
              :class="{ 'is-paused': widget.paused }"
              :data-widget-id="widget.id"
              data-widget-type="focus"
            >
              <span class="island-focus-ring" aria-hidden="true">
                <svg viewBox="0 0 36 36">
                  <g
                    v-for="tick in widget.ticks"
                    :key="tick.index"
                    :transform="'rotate(' + tick.angle + ' 18 18)'"
                  >
                    <line
                      class="island-focus-tick"
                      :class="{ 'is-active': tick.active }"
                      x1="18"
                      y1="2.5"
                      x2="18"
                      y2="8.5"
                    ></line>
                  </g>
                </svg>
              </span>
              <span class="island-widget-value">{{ widget.value }}</span>
            </span>
            <span
              v-else-if="widget.type === 'system-monitor'"
              class="island-widget island-widget--system"
              :class="'level-' + widget.level"
              :data-widget-id="widget.id"
              data-widget-type="system-monitor"
            >
              <span v-if="widget.speed" class="island-net">
                <span><b>↑</b>{{ widget.speed.up }}</span>
                <span><b>↓</b>{{ widget.speed.down }}</span>
              </span>
              <svg v-else-if="widget.ticks" class="island-pulse island-system-dial" viewBox="0 0 36 36" aria-hidden="true">
                <line
                  v-for="tick in widget.ticks"
                  :key="tick.index"
                  :class="{ 'is-active': tick.active }"
                  :transform="'rotate(' + tick.angle + ' 18 18)'"
                  x1="18" y1="2" x2="18" :y2="tick.index % 2 ? 5 : 9"
                />
              </svg>
              <svg v-else class="island-pulse" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M1 10h4l3-7 4 14 3-9 1.5 2H19" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span v-if="!widget.speed" class="island-widget-value">{{ widget.value }}</span>
            </span>
            <span
              v-else-if="widget.type === 'network-proxy'"
              class="island-widget island-widget--network"
              :class="{ 'is-offline': !widget.running }"
              :data-widget-id="widget.id"
              data-widget-type="network-proxy"
            >
              <span class="island-widget-icon" v-html="widget.icon"></span>
              <span v-if="!settings.islandCompact" class="island-widget-value">{{ widget.value }}</span>
              <span v-if="widget.meta && !settings.islandCompact" class="island-network-meta">{{ widget.meta }}</span>
            </span>
            <span
              v-else-if="widget.plugin"
              class="island-widget island-widget--plugin"
              :data-widget-id="widget.id"
              :data-widget-type="widget.type"
            >
              <img
                v-if="widget.iconUrl"
                class="island-widget-plugin-icon"
                :src="widget.iconUrl"
                alt=""
              />
              <span v-else class="island-widget-icon" v-html="widget.icon"></span>
              <span class="island-widget-value">{{ widget.value }}</span>
            </span>
            <span
              v-else
              class="island-widget"
              :data-widget-id="widget.id"
              :data-widget-type="widget.type"
            >
              <span class="island-widget-icon" v-html="widget.icon"></span>
              <span class="island-widget-value">{{ widget.value }}</span>
            </span>
          </template>
          <template v-if="schedule">
            <span
              v-if="showDate || showTime || showWeather || showLyricChip || widgetItems.length"
              class="island-sep"
              aria-hidden="true"
            ></span>
            <span
              class="island-widget island-schedule"
              data-hint="schedule"
              :data-day="schedule.day"
            >
              <span class="island-widget-icon" v-html="clockIcon"></span>
              <span class="island-widget-value">{{ schedule.start }}</span>
              <span class="island-schedule-title">{{ schedule.title }}</span>
            </span>
          </template>
        </template>
      </div>
    `,
    setup(props, { emit }) {
      const now = ref(new Date());
      // 歌词行只在有音乐时按 250ms 推进；时钟仍然整秒跳。
      const lyricNow = ref(Date.now());
      let lyricTimer = 0;
      const pillEl = ref(null);
      const lyricTextEl = ref(null);
      const lyricMarquee = ref(false);
      let clockTimer = 0;
      let measureFrame = 0;
      let measureObserver = null;
      let contentObserver = null;
      let measuredWidth = 0;
      let lyricMarqueeTimer = 0;

      // 歌词比可视区域宽时，先停一小会儿，再向左滑到句尾；换句会重新从 0 开始。
      function clearLyricMarquee() {
        if (lyricMarqueeTimer) {
          window.clearTimeout(lyricMarqueeTimer);
          lyricMarqueeTimer = 0;
        }
        lyricMarquee.value = false;
        const text = lyricTextEl.value;
        if (!text) return;
        text.classList.remove('is-marquee');
        text.style.removeProperty('--lyric-slide-x');
        text.style.removeProperty('--lyric-slide-duration');
        text.style.removeProperty('max-width');
        text.style.removeProperty('overflow');
      }

      function startLyricMarquee() {
        const text = lyricTextEl.value;
        if (!text) return;
        const inner = text.querySelector('.island-lyric-inner');
        if (!inner) return;
        const takeoverNow = takeover.value;
        const pill = pillEl.value;
        let available = text.clientWidth;
        let windowAvailable = available;
        let waveWidth = 0;
        let padLeft = 0;
        let padRight = 0;
        if (takeoverNow && pill) {
          const style = window.getComputedStyle(pill);
          const wave = text.parentElement.querySelector('.island-wave');
          const gap = Number.parseFloat(window.getComputedStyle(text.parentElement).columnGap) || 0;
          waveWidth = wave ? wave.offsetWidth + gap : 0;
          padLeft = Number.parseFloat(style.paddingLeft) || 0;
          padRight = Number.parseFloat(style.paddingRight) || 0;
          // 窗口可能还在扩展中；判断“是否真的放不下”要用屏幕宽度，而不是旧窗口宽度。
          const screenWidth =
            Number(window.screen && window.screen.availWidth) || window.innerWidth;
          const visiblePill = Math.min(pill.clientWidth, Math.max(0, screenWidth - 48));
          available = Math.max(0, visiblePill - padLeft - padRight - waveWidth);
          windowAvailable = Math.max(
            0,
            Math.min(pill.clientWidth, Math.max(0, window.innerWidth - 48)) -
              padLeft -
              padRight -
              waveWidth
          );
        }
        const innerWidth = inner.offsetWidth;
        if (
          takeoverNow &&
          innerWidth > windowAvailable + 1 &&
          innerWidth <= available + 1
        ) {
          // 这句在屏幕内放得下，但窗口还停在旧宽度：直接补报一次自然宽度。
          emit(
            'measure',
            Math.ceil(waveWidth + innerWidth + padLeft + padRight)
          );
          return;
        }
        if (!available || innerWidth <= available + 1) return;
        const overflow = Math.ceil(innerWidth - available + 6);
        text.style.setProperty('--lyric-slide-x', `-${overflow}px`);
        text.style.setProperty(
          '--lyric-slide-duration',
          `${Math.min(8, Math.max(2.2, overflow / 50))}s`
        );
        if (takeoverNow) {
          // 接管态原本靠整条胶囊不裁剪；超过工作区时把文字框收到可视宽度，滑动才不会压到音符。
          text.style.maxWidth = `${Math.max(0, Math.floor(available))}px`;
          text.style.overflow = 'hidden';
        }
        void text.offsetWidth;
        text.classList.add('is-marquee');
        lyricMarquee.value = true;
      }

      function scheduleLyricMarquee(delay = 1100) {
        clearLyricMarquee();
        if (!props.settings.lyricsEnabled) return;
        lyricMarqueeTimer = window.setTimeout(() => {
          lyricMarqueeTimer = 0;
          startLyricMarquee();
        }, delay);
      }

      // 对齐到整秒刷新，避免秒数跳变时出现半个周期的延迟。
      function tick() {
        now.value = new Date();
        const delay = 1000 - (Date.now() % 1000) + 20;
        clockTimer = window.setTimeout(tick, delay);
      }

      onMounted(tick);
      onBeforeUnmount(() => window.clearTimeout(clockTimer));

      // 量胶囊的自然宽度：临时解除窗口宽度约束，让 flex 容器按内容撑到最宽。
      // 这一帧只读布局不做绘制，读完立刻还原，所以不会闪。
      function measurePill() {
        const el = pillEl.value;
        if (!el) return;
        const previousWidth = el.style.width;
        const previousMax = el.style.maxWidth;
        const lyric = lyricTextEl.value;
        const previousLyricWidth = lyric ? lyric.style.width : '';
        const previousLyricMax = lyric ? lyric.style.maxWidth : '';
        const fixed = takeover.value && takeoverFixed.value;
        let width = 0;
        try {
          if (!fixed) {
            el.style.width = 'max-content';
            el.style.maxWidth = 'none';
          }
          // 接管时歌词文本是 flex 子项，窗口还窄时它可能先按旧宽度收缩；
          // 量胶囊时临时让文本也按 max-content 展开，才能量到这一句的真实宽度。
          // 固定宽度模式不能这样做，否则会把胶囊量成整句宽度。
          if (lyric && takeover.value && !fixed) {
            lyric.style.width = 'max-content';
            lyric.style.maxWidth = 'none';
          }
          // 不能用 getBoundingClientRect：岛出现时有 460ms 的 scale(0.45→1) 入场动画，
          // 带 transform 的宽度会把窗口量小，整条胶囊会被裁到下一句歌词才恢复。
          width = el.offsetWidth;
        } finally {
          if (lyric) {
            lyric.style.width = previousLyricWidth;
            lyric.style.maxWidth = previousLyricMax;
          }
          el.style.width = previousWidth;
          el.style.maxWidth = previousMax;
        }
        if (!width || Math.abs(width - measuredWidth) <= 1) return;
        measuredWidth = width;
        // 左翻时按主进程收到的整数宽度排版，避免文本的亚像素宽度让左缘偏移。
        el.style.setProperty('--island-measured-width', width + 'px');
        emit('measure', width);
      }

      // 观测回调可能一秒内来好几次（时间、金额、日程一起变），合并到下一帧只量一次。
      function scheduleMeasure() {
        if (measureFrame) return;
        measureFrame = window.requestAnimationFrame(() => {
          measureFrame = 0;
          measurePill();
        });
      }

      onMounted(() => {
        measurePill();
        // ResizeObserver 兜住字号 / 高度变化；文本变化被窗口裁掉时它看不出来，
        // 所以再用 MutationObserver 盯住文本与子节点（时间、金额、日程标题）。
        if (typeof ResizeObserver === 'function' && pillEl.value) {
          measureObserver = new ResizeObserver(scheduleMeasure);
          measureObserver.observe(pillEl.value);
        }
        if (typeof MutationObserver === 'function' && pillEl.value) {
          contentObserver = new MutationObserver(scheduleMeasure);
          contentObserver.observe(pillEl.value, {
            subtree: true,
            childList: true,
            characterData: true,
          });
        }
      });

      onBeforeUnmount(() => {
        if (measureFrame) window.cancelAnimationFrame(measureFrame);
        measureFrame = 0;
        if (measureObserver) measureObserver.disconnect();
        if (contentObserver) contentObserver.disconnect();
        measureObserver = null;
        contentObserver = null;
        if (lyricTimer) window.clearInterval(lyricTimer);
        lyricTimer = 0;
      });

      const showTime = computed(() => Boolean(props.settings.islandShowTime));
      const showDate = computed(() => Boolean(props.settings.islandShowDate));
      const showWeather = computed(
        () => Boolean(props.settings.islandShowWeather) && props.settings.weatherEnabled !== false
      );

      // 胶囊高度跟随球径，同时保证文字可读。
      const pillHeight = computed(() =>
        clamp(Math.round((Number(props.settings.size) || 36) * 0.92), 30, 40)
      );

      const timeText = computed(() => {
        const date = now.value;
        const base = pad2(date.getHours()) + ':' + pad2(date.getMinutes());
        return props.settings.islandShowSeconds === false
          ? base
          : base + ':' + pad2(date.getSeconds());
      });

      const dateText = computed(() => {
        const date = now.value;
        return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}`;
      });

      // 上岛日历：按设置里的格式渲染当前日期；没有共享模块时退回旧写法。
      const calendarDay = computed(() => {
        const date = now.value;
        return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
      });

      const calendarText = computed(() => {
        if (!window.MiCalendarFormat) return dateText.value;
        return (
          window.MiCalendarFormat.format(calendarDay.value, props.settings.islandCalendarFormat) ||
          dateText.value
        );
      });

      const palette = computed(() => {
        if (window.MiBallColors) {
          return window.MiBallColors.get(props.settings.ballColor, props.theme, props.settings.ballMaterial);
        }
        return props.theme === 'dark'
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

      // 文字用眼睛色，但必须和球面底色保持可读对比度。
      const ink = computed(() => {
        const foreground = props.settings.eyeColor || '#1b1b22';
        if (!window.MiColor) return foreground;
        return window.MiColor.ensureContrast(foreground, palette.value.base, 4.5);
      });

      const weatherReady = computed(() => Boolean(props.weather && props.weather.available));
      const stale = computed(() => Boolean(weatherReady.value && props.weather.stale));

      // 说话态：胶囊只显示这一句话，说完自动回到时间 / 天气。
      const speaking = computed(() => Boolean(props.speech && props.speech.text));
      const speechTone = computed(() =>
        (props.speech && props.speech.tone) || 'calm'
      );

      // 听歌信息来自主进程的歌词快照；岛上只负责选当前一句和决定是否接管。
      const lyricTrack = computed(() => (props.lyrics && props.lyrics.track) || null);
      const lyricsEnabled = computed(() => props.settings.lyricsEnabled === true);
      const lyricsMode = computed(() =>
        props.settings.lyricsMode === 'takeover' ? 'takeover' : 'chip'
      );
      const lyricPlayback = computed(() => {
        // lyricNow 在这里建立依赖，让 computed 跟着 250ms 的歌词时钟重算。
        void lyricNow.value;
        const transport = (props.lyrics && props.lyrics.transport) || {};
        const playing = Boolean(transport.playing);
        const duration = Math.max(0, Number(transport.durationMs) || 0);
        const sampledAt = Math.max(0, Number(transport.sampledAt) || 0);
        const base = Math.max(0, Number(transport.positionMs) || 0);
        const elapsed = playing && sampledAt > 0 ? Math.max(0, lyricNow.value - sampledAt) : 0;
        const positionMs = Math.min(base + elapsed, duration > 0 ? duration : Number.MAX_SAFE_INTEGER);
        return { playing, positionMs, duration };
      });
      const lyricOffsetMs = computed(() =>
        Number(props.lyrics && props.lyrics.lyrics && props.lyrics.lyrics.offsetMs) || 0
      );
      const currentLyricLine = computed(() => {
        const data = props.lyrics;
        const track = lyricTrack.value;
        if (!track || !data || !data.lyrics) return '';
        // 纯文本没有时间轴，不能假装“当前句”；只有同步歌词才上岛。
        if (data.lyrics.status !== 'synced') return '';
        if (!window.MiLyrics || !Array.isArray(data.lyrics.lines)) return '';
        return window.MiLyrics.activeLineText(
          data.lyrics.lines,
          (lyricPlayback.value.positionMs - lyricOffsetMs.value) / 1000
        );
      });
      const lyricTitle = computed(() => {
        const track = lyricTrack.value;
        if (!track) return '';
        const title = String(track.title || '').trim();
        const artist = String(track.artist || '').trim();
        return artist ? `${title} · ${artist}` : title || '正在播放';
      });
      const displayLine = computed(() => {
        const text = currentLyricLine.value;
        if (!text || typeof props.scriptConvert !== 'function') return text;
        // 显式读一下字形设置，切换设置时让计算属性重新执行。
        void props.lyricScript;
        return props.scriptConvert(text);
      });
      const takeover = computed(
        () =>
          lyricsEnabled.value &&
          lyricsMode.value === 'takeover' &&
          Boolean(lyricTrack.value)
      );
      const takeoverFixed = computed(
        () =>
          takeover.value &&
          Boolean(props.settings && props.settings.lyricsTakeoverWidth === 'fixed')
      );
      const takeoverText = computed(() => {
        const title = lyricTrack.value?.title || '';
        const line = displayLine.value || title;
        return lyricPlayback.value.playing ? line : line ? `${line} · 已暂停` : '';
      });
      const showLyricChip = computed(
        () =>
          lyricsEnabled.value &&
          lyricsMode.value === 'chip' &&
          Boolean(lyricTrack.value) &&
          !takeover.value
      );
      const chipText = computed(() => {
        if (!lyricTrack.value) return '';
        // 暂停也保留最后一句，避免“明明有歌词却只剩歌名”；没有行时才退回歌名。
        return displayLine.value || lyricTrack.value.title || '';
      });
      const lyricAria = computed(() => {
        const title = lyricTrack.value ? lyricTrack.value.title : '';
        const line = displayLine.value;
        return line ? `正在播放 ${title}：${line}` : `正在播放 ${title}`;
      });
      const lyricActive = computed(
        () => Boolean(lyricTrack.value) && lyricPlayback.value.playing
      );

      // 只有音乐播放时才启动 250ms 的歌词时钟；暂停/无歌立即停掉。
      function setLyricClockActive(active) {
        if (props.preview) return;
        if (active && !lyricTimer) {
          lyricTimer = window.setInterval(() => {
            lyricNow.value = Date.now();
          }, 250);
          return;
        }
        if (!active && lyricTimer) {
          window.clearInterval(lyricTimer);
          lyricTimer = 0;
        }
      }

      watch(lyricActive, setLyricClockActive, { immediate: true });

      // 切 chip / takeover 时立即用当前时钟重算一次，并确保时钟还在跑；
      // 否则窗口重排的瞬间可能还拿着切换前的旧位置，表现成只剩歌名。
      watch(takeover, () => {
        lyricNow.value = Date.now();
        setLyricClockActive(lyricActive.value);
      });

      // 换句、切换 chip/接管、台词让位或窗口变宽后，重新判断是否需要横向滑动。
      watch(
        [
          chipText,
          takeoverText,
          takeover,
          takeoverFixed,
          () => props.settings.islandCompact,
          () => Boolean(props.speech),
        ],
        () => {
          nextTick(() => {
            // 歌词一换就主动再量一次，不等 MutationObserver 的下一帧；
            // 否则新长句可能先被旧窗口裁一帧，看起来像胶囊没长开。
            measurePill();
            scheduleLyricMarquee();
          });
        },
        { flush: 'post' }
      );
      function onLyricWindowResize() {
        scheduleLyricMarquee();
      }
      onMounted(() => {
        nextTick(() => scheduleLyricMarquee());
        window.addEventListener('resize', onLyricWindowResize);
      });
      onBeforeUnmount(() => {
        window.removeEventListener('resize', onLyricWindowResize);
        clearLyricMarquee();
      });

      // 地区名由设置开关控制；默认不显示，不依赖地区数量。
      const regionLabel = computed(() => {
        if (!props.settings.islandShowRegion) return '';
        const weather = props.weather;
        if (!weather) return '';
        return weather.city || weather.regionName || '';
      });

      const weatherInfo = computed(() => {
        if (!weatherReady.value || !window.MiWeather) return null;
        return window.MiWeather.describeWeather(
          props.weather.code,
          props.weather.isDay !== false
        );
      });

      const weatherIcon = computed(() => {
        const icons = window.MiWeatherIcons;
        if (!icons) return '';
        if (!weatherInfo.value) return icons.get('cloudy', false);
        return icons.get(weatherInfo.value.icon, weatherInfo.value.night);
      });

      const tempText = computed(() => {
        if (!weatherReady.value || !window.MiWeather) return '--°';
        return window.MiWeather.temperatureText(props.weather.temperature) || '--°';
      });

      // 日程芯片用单色时钟图标，和天气 / 小工具保持同一套线宽。
      const clockIcon = computed(() => (window.HeroIcons && window.HeroIcons.clock) || '');


      // 上岛小工具：口粮计时器只显示图标 + 今日已赚金额，随秒级时钟刷新。
      const widgetItems = computed(() => {
        const iconSet = window.HeroIcons || {};
        const salary = window.MiSalaryTimer;
        const overtime = window.MiOvertimeCountdown;
        const list = [];
        for (const widget of Array.isArray(props.widgets) ? props.widgets : []) {
          if (!widget) continue;
          if (widget.plugin) {
            // 插件 chip 的图标来自清单，文字由 island 运行时通过 setChip 提供。
            const chip = widget.chip && typeof widget.chip === 'object' ? widget.chip : {};
            const fallbackIcon =
              (widget.plugin.island && widget.plugin.island.icon) || 'square2Stack';
            list.push({
              id: widget.id,
              type: widget.type,
              plugin: true,
              label: String(chip.label || widget.name || widget.plugin.name || '小组件'),
              iconUrl: widget.plugin.iconUrl || '',
              icon: iconSet[fallbackIcon] || iconSet.square2Stack || '',
              value: String(chip.text || '--').slice(0, 16),
            });
            continue;
          }
          if (widget.type === 'salary-timer' && salary) {
            const metrics = salary.computeMetrics(
              widget.config,
              now.value,
              widget.flexClockAt
            );
            list.push({
              id: widget.id,
              type: widget.type,
              label: '口粮计时器',
              icon: iconSet.badgeDollarSign || '',
              value: props.settings.islandHideSalary ? '••••' : formatAmount(metrics.todayEarned),
            });
          } else if (widget.type === 'overtime-countdown' && overtime) {
            const metrics = overtime.countdownMetrics(
              widget.config,
              now.value,
              widget.flexClockAt
            );
            list.push({
              id: widget.id,
              type: widget.type,
              label: '牛马倒计时',
              icon: iconSet.clock || '',
              value: metrics.remainingText,
            });
          } else if (widget.type === 'focus') {
            // 专注芯片：空闲时显示配置时长（点开就能开始），进行中显示圆环 + 剩余。
            const state = props.focus;
            const idle = !state || state.status === 'idle';
            const progress = idle ? 0 : clamp(Number(state.progress) || 0, 0, 1);
            const minutes = Math.max(
              1,
              Math.round(Number(widget.config && widget.config.minutes) || 25)
            );
            list.push({
              id: widget.id,
              type: 'focus',
              label: idle ? '专注钟' : state.status === 'paused' ? '专注已暂停' : '专注中',
              value: idle ? minutes + ':00' : state.remainingText || '00:00',
              paused: !idle && state.status === 'paused',
              // 空闲时整圈点亮，开始后随着剩余时间减少逐格熄灭。
              ticks: ringTicks(FOCUS_TICKS, idle ? 1 : 1 - progress),
            });
          } else if (widget.type === 'quick-apps') {
            // 快捷应用芯片：显示目录数量；紧凑窗口里再展开具体目录。
            const config =
              window.MiQuickApps && window.MiQuickApps.sanitizeConfig
                ? window.MiQuickApps.sanitizeConfig(widget.config)
                : { folders: [] };
            const folders = Array.isArray(config.folders) ? config.folders : [];
            list.push({
              id: widget.id,
              type: 'quick-apps',
              label: '快捷应用',
              icon: iconSet.square2Stack || '',
              value: folders.length ? `${folders.length} 个目录` : '去添加',
            });
          } else if (widget.type === 'network-proxy') {
            const glance = window.MiNetworkGlance
              ? window.MiNetworkGlance.summarize(props.network)
              : null;
            const running = Boolean(glance && glance.running);
            const meta = running
              ? [glance.node, glance.node && glance.delay != null ? glance.delayText : '']
                  .filter(Boolean)
                  .join(' · ') || `${glance.modeText}模式`
              : running || !glance || !glance.available
                ? ''
                : `${glance.modeText}模式`;
            list.push({
              id: widget.id,
              type: 'network-proxy',
              label: '网络代理',
              icon: iconSet.globe || '',
              value: running
                ? `↓ ${glance.downText} ↑ ${glance.upText}`
                : glance && glance.available
                  ? glance.statusText
                  : '未连接',
              meta,
              running,
            });
          } else if (widget.type === 'system-monitor') {
            // 系统监控图标按当前主指标的占用率分级。
            const shared = window.MiSystemMonitor;
            const primary = shared
              ? shared.normalizePrimary(widget.config && widget.config.primary)
              : 'memory';
            if (primary === 'network') {
              const speed = shared.formatNetwork(props.system?.network);
              list.push({
                id: widget.id,
                type: 'system-monitor',
                label: '网络',
                value: `↑ ${speed.up} · ↓ ${speed.down}`,
                speed,
                level: 'normal',
              });
              continue;
            }
            const compact = props.settings.islandCompact;
            const percent = shared ? shared.metricPercent(props.system, primary) : null;
            list.push({
              id: widget.id,
              type: 'system-monitor',
              label: `系统监控 ${shared ? shared.metricLabel(primary) : ''}`.trim(),
              value: shared ? shared.formatPercent(percent) : '--',
              level: shared ? shared.levelForPercent(percent) : 'idle',
              ticks: compact ? ringTicks(SYSTEM_TICKS, (percent ?? 0) / 100) : null,
            });
          }
        }
        return list;
      });

      // 只记悬浮对象，提示内容与芯片共用响应式数据，紧凑态也遵守金额隐藏设置。
      function hintFor(kind, widgetId) {
        if (props.preview || speaking.value || takeover.value) return null;
        if (widgetId) {
          const item = widgetItems.value.find((widget) => String(widget.id) === widgetId);
          return item && {
            kind: item.type,
            label: item.label,
            value: item.meta ? `${item.value} · ${item.meta}` : item.value,
          };
        }
        if ((kind === 'time' && showTime.value) || (kind === 'date' && showDate.value)) {
          const date = now.value;
          const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad2).join(':');
          return { kind, label: dateText.value, value: time };
        }
        if (kind === 'weather' && showWeather.value) {
          const city = props.weather?.city || props.weather?.regionName || '天气';
          const detail = [weatherInfo.value?.label, tempText.value].filter(Boolean).join(' ');
          const value = weatherReady.value ? detail : '获取中…';
          return { kind, label: city, value: stale.value ? value + ' · 上次' : value };
        }
        if (kind === 'lyrics' && showLyricChip.value) {
          const value = lyricActive.value ? displayLine.value || '播放中' : '已暂停';
          return { kind, label: lyricTitle.value, value };
        }
        if (kind === 'schedule' && props.schedule) {
          return { kind, label: '日程 ' + props.schedule.start, value: props.schedule.title };
        }
        return null;
      }

      const ariaLabel = computed(() => {
        if (speaking.value) return props.speech.text;
        const parts = [];
        if (showDate.value) parts.push(calendarText.value);
        if (showTime.value) parts.push(timeText.value);
        if (showWeather.value) {
          if (regionLabel.value) parts.push(regionLabel.value);
          if (!weatherReady.value) {
            parts.push('天气获取中');
          } else {
            const temperature = Number(props.weather.temperature);
            const value = Number.isFinite(temperature) ? Math.round(temperature) : '--';
            parts.push(
              `${weatherInfo.value ? weatherInfo.value.label : '天气'} ${value} 度`
            );
          }
        }
        for (const item of widgetItems.value) {
          parts.push(`${item.label} ${item.value}${item.meta ? ' ' + item.meta : ''}`);
        }
        if (props.schedule) {
          parts.push(`日程 ${props.schedule.start} ${props.schedule.title}`);
        }
        return parts.join('，') + '；点击时间记一件事，点击日历看节日与日程，点击天气看预报';
      });

      const pillStyle = computed(() => {
        const height = pillHeight.value;
        const timeSize = clamp(Math.round(height * 0.39 * 10) / 10, 11.5, 13.5);
        return {
          height: height + 'px',
          '--island-h': height + 'px',
          '--island-top': palette.value.top,
          '--island-mid': palette.value.mid,
          '--island-bottom': palette.value.bottom,
          '--island-rim': palette.value.rim,
          '--island-ring': palette.value.ring,
          '--island-shade': palette.value.shade,
          '--island-ink': ink.value,
          '--island-gap': Math.round(height * 0.24) + 'px',
          '--island-pad': Math.round(height * 0.42) + 'px',
          '--island-time-size': timeSize + 'px',
          '--island-date-size': Math.round(timeSize * 8) / 10 + 'px',
          '--island-temp-size': Math.round(timeSize * 9.4) / 10 + 'px',
          '--island-icon-size': Math.round(height * 0.46) + 'px',
          '--island-speech-size': Math.round(timeSize * 1.02 * 10) / 10 + 'px',
        };
      });

      return {
        pillEl,
        now,
        lyricActive,
        lyricTextEl,
        lyricMarquee,
        showTime,
        showDate,
        showWeather,
        timeText,
        dateText,
        calendarDay,
        calendarText,
        weatherReady,
        stale,
        regionLabel,
        weatherInfo,
        weatherIcon,
        tempText,
        clockIcon,
        widgetItems,
        speaking,
        speechTone,
        takeover,
        takeoverFixed,
        takeoverText,
        showLyricChip,
        chipText,
        hintFor,
        lyricAria,
        ariaLabel,
        pillStyle,
      };
    },
  };

  window.MiIslandPill = IslandPill;
})();
