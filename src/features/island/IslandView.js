// 灵动岛窗口视图：时间 / 日期 / 多地区天气胶囊 / 上岛小工具。
// 窗口默认点击穿透；指针进入胶囊后由渲染层临时开启交互，点击展开天气或小工具简略窗口。

(function () {
  const { computed, onBeforeUnmount, onMounted, reactive, ref, watch } = Vue;

  const FALLBACK_SETTINGS = {
    size: 36,
    ballColor: 'white',
    eyeColor: '#1b1b22',
    theme: 'light',
    islandEnabled: true,
    islandShowTime: true,
    islandShowSeconds: true,
    islandShowDate: false,
    islandShowWeather: true,
    islandShowRegion: false,
    islandWeatherRegions: [{ id: 'auto', name: '自动定位', city: '' }],
    islandWeatherActive: 'auto',
  };

  const IslandView = {
    components: {
      IslandPill: window.MiIslandPill,
      WidgetPluginSurface: window.MiWidgetPluginSurface,
    },
    template: `
      <div
        ref="stageRef"
        class="island-stage"
        :class="['stage-' + side, { hovering }]"
        @pointermove="onMove"
        @pointerleave="onLeave"
        @click="onClick"
        @contextmenu.prevent.capture="onContextMenu"
      >
        <transition name="island">
          <island-pill
            v-if="ready && visible"
            ref="pillRef"
            :settings="settings"
            :weather="weather"
            :widgets="pillWidgets"
            :speech="speech"
            :focus="focus"
            :system="system"
            :network="network"
            :schedule="schedule"
            :lyrics="clientLyricsVisible ? null : lyrics"
            :script-convert="convertLyric"
            :lyric-script="settings.lyricsScript || 'original'"
            :theme="theme"
            :side="side"
            @measure="onPillMeasure"
          />
        </transition>
        <transition name="island-tip">
          <div
            v-if="hoverHint"
            class="island-hover-tip"
            :class="{ 'is-above': hoverHint.above }"
            :style="hoverHint.style"
            :data-material="settings.islandMaterial"
            :data-type="hoverHint.kind"
            role="tooltip"
          >
            <i aria-hidden="true"></i>
            <span>{{ hoverHint.label }}</span>
            <strong>{{ hoverHint.value }}</strong>
          </div>
        </transition>
        <div
          v-if="ready && visible && controlsEligible"
          class="island-controls"
          :class="{ 'is-visible': lyricsControlsShown }"
          @pointerdown.stop
          @click.stop
        >
          <span v-if="mediaError" class="island-control-error" role="status">播放器未响应</span>
          <template v-else>
            <button
              class="island-control"
              type="button"
              :disabled="mediaPending"
              aria-label="上一首"
              title="上一首"
              @click="controlMedia('previous')"
              v-html="mediaIcons.previous"
            ></button>
            <button
              class="island-control"
              type="button"
              :disabled="mediaPending"
              :aria-label="lyricsPlaying ? '暂停' : '播放'"
              :title="lyricsPlaying ? '暂停' : '播放'"
              @click="controlMedia('toggle')"
              v-html="lyricsPlaying ? mediaIcons.pause : mediaIcons.play"
            ></button>
            <button
              class="island-control"
              type="button"
              :disabled="mediaPending"
              aria-label="下一首"
              title="下一首"
              @click="controlMedia('next')"
              v-html="mediaIcons.next"
            ></button>
          </template>
        </div>
        <div v-if="ready && visible" class="island-plugin-runtimes" aria-hidden="true">
          <widget-plugin-surface
            v-for="widget in pluginIslandWidgets"
            :key="widget.id + ':' + (widget.plugin.rev || 0)"
            :widget="widget"
            :plugin="widget.plugin"
            surface="island"
            :theme="theme"
            @chip="onPluginChip"
          ></widget-plugin-surface>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const settings = reactive({ ...FALLBACK_SETTINGS });
      const weather = ref(null);
      const widgets = ref([]);
      const pluginChips = reactive({});
      const speech = ref(null);
      const focus = ref(null);
      const system = ref(null);
      const network = ref(null);
      const schedule = ref(null);
      const lyrics = ref(null);
      const clientLyricsVisible = ref(false);
      const cardOpen = ref(false);
      const mediaIcons = window.MiMediaIcons || {};
      const mediaPending = ref(false);
      const mediaError = ref(false);
      const lyricsControlsShown = ref(false);
      let mediaPendingTimer = 0;
      let lyricsControlsTimer = 0;
      const side = ref('right');
      const visible = ref(false);
      const ready = ref(false);
      const theme = ref('light');
      const hovering = ref(false);
      const stageRef = ref(null);
      const pillRef = ref(null);
      const hintTarget = ref(null);
      let unwatchSystem = null;
      let unwatchLyricsState = null;
      let unwatchLyricsPosition = null;
      let lyricsResyncAt = 0;
      let lyricsRevision = 0;

      const pluginIslandWidgets = computed(() =>
        widgets.value.filter((widget) => widget && widget.plugin)
      );

      // 插件 chip 由隐藏运行时通过 setChip 提供文字；合并后再交给胶囊渲染。
      const pillWidgets = computed(() =>
        widgets.value.map((widget) => {
          if (!widget || !widget.plugin) return widget;
          return {
            ...widget,
            chip: pluginChips[widget.id] || null,
          };
        })
      );

      function onPluginChip(payload) {
        if (!payload || !payload.id) return;
        pluginChips[payload.id] = payload.chip || null;
      }

      function applyIslandWidgets(next) {
        const list = Array.isArray(next) ? next : [];
        widgets.value = list;
        const ids = new Set(list.map((widget) => widget.id));
        for (const id of Object.keys(pluginChips)) {
          if (!ids.has(id)) delete pluginChips[id];
        }
      }

      // 主题与球体颜色共用同一套解析逻辑。
      function applyTheme() {
        window.MiTheme.apply(settings.theme);
        theme.value = window.MiTheme.resolve(settings.theme);
      }

      // 指针是否落在当前胶囊矩形内（胶囊宽度随内容变化）。
      function insidePill(x, y) {
        const stage = stageRef.value;
        if (!stage) return false;
        const pill = stage.querySelector('.island-pill');
        if (!pill) return false;
        const rect = pill.getBoundingClientRect();
        return (
          x >= rect.left - 2 &&
          x <= rect.right + 2 &&
          y >= rect.top - 2 &&
          y <= rect.bottom + 2
        );
      }

      // 事件 target 可能被透明层/子元素吃掉；按坐标再找一次 chip，右键更稳。
      function widgetAtPoint(x, y) {
        const stage = stageRef.value;
        if (!stage) return null;
        const chips = stage.querySelectorAll('.island-widget[data-widget-id]');
        for (const chip of chips) {
          const rect = chip.getBoundingClientRect();
          if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1) {
            return chip;
          }
        }
        return null;
      }

      // 胶囊会禁用部分元素的指针事件，因此也按坐标判断歌词区域。
      function lyricAtPoint(x, y) {
        const stage = stageRef.value;
        const el = stage && stage.querySelector('.island-lyrics');
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1) {
          return el;
        }
        return null;
      }

      // 轻提示沿用岛窗口的阴影留白，不占用胶囊测宽，也不另开窗口。
      const hoverHint = computed(() => {
        const target = hintTarget.value;
        const pill = pillRef.value;
        if (!visible.value || !target?.isConnected || !pill || cardOpen.value) return null;
        const detail = pill.hintFor(target.dataset.hint, target.dataset.widgetId);
        if (!detail) return null;
        const rect = target.getBoundingClientRect();
        const x = Math.round(rect.left + rect.width / 2);
        return {
          ...detail,
          above: window.screenY + window.innerHeight > screen.availTop + screen.availHeight,
          style: { ...pill.pillStyle, height: '21px', '--hint-x': x + 'px' },
        };
      });

      // 切换悬停状态，并让主进程临时打开 / 关闭整窗点击。
      function setHovering(next) {
        const value = Boolean(next) && visible.value;
        if (!value) hintTarget.value = null;
        if (value === hovering.value) return;
        hovering.value = value;
        api.setIslandInteractive(value);
      }

      function onMove(event) {
        if (!visible.value) {
          setHovering(false);
          return;
        }
        const overPill = insidePill(event.clientX, event.clientY);
        const overControls = insideControls(event.clientX, event.clientY);
        hintTarget.value = overPill ? event.target.closest('[data-hint], [data-widget-id]') : null;
        setHovering(overPill || overControls);
        scheduleLyricsControls(overPill || overControls);
      }

      function insideControls(x, y) {
        const stage = stageRef.value;
        const el = stage && stage.querySelector('.island-controls');
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1;
      }

      function onLeave() {
        setHovering(false);
        scheduleLyricsControls(false);
      }

      function scheduleLyricsControls(show) {
        if (!controlsEligible.value) {
          lyricsControlsShown.value = false;
          return;
        }
        clearTimeout(lyricsControlsTimer);
        if (show) {
          lyricsControlsShown.value = true;
          return;
        }
        // 给从歌词移到下方按钮留一点时间，避免经过间隙时闪一下。
        lyricsControlsTimer = window.setTimeout(() => {
          lyricsControlsShown.value = false;
        }, 240);
      }

      const controlsEligible = computed(
        () =>
          settings.lyricsEnabled === true &&
          settings.lyricsMode === 'takeover' &&
          !clientLyricsVisible.value &&
          !speech.value &&
          !cardOpen.value &&
          Boolean(lyrics.value && lyrics.value.track)
      );
      const lyricsPlaying = computed(
        () => Boolean(lyrics.value && lyrics.value.transport && lyrics.value.transport.playing)
      );
      watch(controlsEligible, (value) => {
        if (value) return;
        clearTimeout(lyricsControlsTimer);
        lyricsControlsShown.value = false;
      });

      async function controlMedia(action) {
        if (!controlsEligible.value || mediaPending.value) return;
        if (!['previous', 'next', 'toggle'].includes(action)) return;
        const started = Date.now();
        mediaPending.value = true;
        try {
          const result = await api.controlLyricsPlayback(action);
          mediaError.value = !result?.ok;
        } catch {
          mediaError.value = true;
        }
        // 慢请求返回前不接收第二次点击，播放图标只跟随播放器回报。
        if (!ready.value) return;
        const wait = mediaError.value ? 1400 : Math.max(0, 700 - (Date.now() - started));
        mediaPendingTimer = window.setTimeout(() => {
          mediaPending.value = false;
          mediaError.value = false;
        }, wait);
      }

      // 请求期间若已收到更新的完整广播，则丢弃旧响应。漏掉切歌广播时允许新快照替换旧歌。
      async function refreshLyricsSnapshot() {
        if (!settings.lyricsEnabled || !visible.value) return;
        const revision = ++lyricsRevision;
        try {
          const payload = await api.getLyrics();
          if (revision === lyricsRevision && payload?.state) lyrics.value = payload.state;
        } catch (error) {
          console.warn('读取歌词快照失败', error);
        }
      }

      watch(
        [visible, () => settings.lyricsEnabled, () => settings.lyricsMode],
        () => {
          if (!settings.lyricsEnabled) {
            lyricsRevision++;
            lyrics.value = null;
            return;
          }
          refreshLyricsSnapshot();
        },
        { flush: 'post' }
      );

      // 胶囊量到自然宽度后交给主进程：窗口跟着内容伸缩，日程标题不再被裁。
      function onPillMeasure(width) {
        if (typeof api.setIslandWidth === 'function') api.setIslandWidth(width);
      }

      // 字形数据只在岛上加载；设置页预览和天气面板复用 IslandPill 时保持原文。
      function convertLyric(text) {
        const script = settings.lyricsScript;
        if (!text || !script || script === 'original' || !window.MiHanScript) return text;
        return window.MiHanScript.apply(text, script);
      }

      function onClick(event) {
        hintTarget.value = null;
        if (!visible.value) return;
        if (!insidePill(event.clientX, event.clientY)) return;
        // 正在说话时点一下只是收起台词，不打开天气。
        if (speech.value) {
          speech.value = null;
          api.dismissIslandSpeech();
          return;
        }
        // 点击上岛小工具时打开它自己的简略窗口；日历芯片打开日历简要面板；
        // 天气区域打开预报，其余区域打开输入条。
        const target = event.target;
        // 歌词 chip / 接管条：先在坐标上找一次，透明层吃掉 target 时也能命中。
        const lyricEl =
          (target && typeof target.closest === 'function'
            ? target.closest('.island-lyrics')
            : null) || lyricAtPoint(event.clientX, event.clientY);
        if (lyricEl) {
          if (api.toggleLyricsCard) api.toggleLyricsCard();
          return;
        }
        const widgetEl =
          (target && typeof target.closest === 'function'
            ? target.closest('.island-widget[data-widget-id]')
            : null) || widgetAtPoint(event.clientX, event.clientY);
        if (widgetEl) {
          const id = widgetEl.getAttribute('data-widget-id');
          if (id) {
            api.toggleIslandWidget(id);
            return;
          }
        }
        const scheduleEl =
          target && typeof target.closest === 'function'
            ? target.closest('.island-schedule[data-day]')
            : null;
        if (scheduleEl) {
          const day = scheduleEl.getAttribute('data-day');
          if (day && api.openCalendar) api.openCalendar(day);
          return;
        }
        const calendarEl =
          target && typeof target.closest === 'function'
            ? target.closest('.island-calendar')
            : null;
        if (calendarEl) {
          if (api.toggleCalendarBrief) api.toggleCalendarBrief();
          return;
        }
        const weatherEl =
          target && typeof target.closest === 'function'
            ? target.closest('.island-weather')
            : null;
        if (weatherEl) {
          api.toggleForecast();
          return;
        }
        api.toggleQuickAdd();
      }

      // 右键上岛小工具 chip：打开它对应的玻璃菜单。
      // 时间 / 天气 / 日程暂不响应右键（用户选择只给小工具）。
      function onContextMenu(event) {
        hintTarget.value = null;
        if (!visible.value) return;
        if (!insidePill(event.clientX, event.clientY)) return;
        const target = event.target;
        // 歌词右键优先于小工具：打开歌词菜单（打开播放卡片 / 下岛）。
        const lyricEl =
          (target && typeof target.closest === 'function'
            ? target.closest('.island-lyrics')
            : null) || lyricAtPoint(event.clientX, event.clientY);
        if (lyricEl) {
          if (typeof api.openLyricsMenu !== 'function') return;
          const rect = lyricEl.getBoundingClientRect();
          api.openLyricsMenu({
            anchor: {
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            },
          });
          return;
        }
        const widgetEl =
          (target && typeof target.closest === 'function'
            ? target.closest('.island-widget[data-widget-id]')
            : null) || widgetAtPoint(event.clientX, event.clientY);
        if (!widgetEl) return;
        const id = widgetEl.getAttribute('data-widget-id');
        if (!id || !api.openIslandWidgetMenu) return;
        const rect = widgetEl.getBoundingClientRect();
        api.openIslandWidgetMenu({
          id,
          anchor: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          },
        });
      }

      watch(visible, (next) => {
        if (!next) setHovering(false);
      });

      onMounted(async () => {
        const initial = await api.getIsland();
        if (initial) {
          Object.assign(settings, initial.settings || {});
          if (initial.state) {
            side.value = initial.state.side === 'left' ? 'left' : 'right';
            visible.value = Boolean(initial.state.visible);
            cardOpen.value = Boolean(initial.state.cardOpen);
            clientLyricsVisible.value = Boolean(initial.state.clientLyricsVisible);
          }
          weather.value = initial.weather || null;
          applyIslandWidgets(initial.widgets);
          speech.value = initial.speech || null;
          focus.value = initial.focus || null;
          system.value = initial.system || null;
          network.value = initial.network || null;
          schedule.value = initial.schedule || null;
          lyrics.value = initial.lyrics && initial.lyrics.state ? initial.lyrics.state : null;
        }
        applyTheme();
        ready.value = true;
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (settings.theme === 'system') applyTheme();
        });

        api.onSettings((next) => {
          if (!next) return;
          Object.assign(settings, next);
          applyTheme();
        });
        api.onIslandState((next) => {
          if (!next) return;
          side.value = next.side === 'left' ? 'left' : 'right';
          visible.value = Boolean(next.visible);
          cardOpen.value = Boolean(next.cardOpen);
          clientLyricsVisible.value = Boolean(next.clientLyricsVisible);
        });
        api.onWeatherState((next) => {
          weather.value = next || null;
        });
        api.onIslandWidgets((next) => {
          applyIslandWidgets(next);
        });
        // 台词：主进程会先按文字重算窗口宽度，再把这句话发过来。
        api.onIslandSpeech((next) => {
          if (!next) return;
          if (next.clear) {
            speech.value = null;
            return;
          }
          speech.value = next;
        });
        api.onFocusState((next) => {
          focus.value = next || null;
        });
        api.onSystemState((next) => {
          system.value = next || null;
        });
        if (typeof api.onNetworkState === 'function') {
          api.onNetworkState((next) => {
            network.value = next || null;
          });
        }
        if (typeof api.onNetworkTraffic === 'function') {
          api.onNetworkTraffic((next) => {
            if (window.MiNetworkGlance && network.value) {
              network.value = window.MiNetworkGlance.mergeTraffic(network.value, next);
            }
          });
        }
        api.onIslandSchedule((next) => {
          schedule.value = next || null;
        });
        if (api.onLyricsState) {
          unwatchLyricsState = api.onLyricsState((payload) => {
            if (!payload?.state) return;
            lyricsRevision++;
            lyrics.value = payload.state;
          });
        }
        if (api.onLyricsPosition) {
          unwatchLyricsPosition = api.onLyricsPosition((next) => {
            if (!next || !settings.lyricsEnabled) return;
            const currentKey = lyrics.value?.track?.key;
            if (!lyrics.value?.transport || (next.key && next.key !== currentKey)) {
              refreshLyricsSnapshot();
              return;
            }
            lyrics.value.transport.playing = Boolean(next.playing);
            lyrics.value.transport.positionMs = Number(next.positionMs) || 0;
            lyrics.value.transport.durationMs = Number(next.durationMs) || 0;
            lyrics.value.transport.sampledAt = Number(next.sampledAt) || 0;
            lyrics.value.transport.estimated = Boolean(next.estimated);
            lyrics.value.transport.progressSource = String(next.progressSource || 'none');
            if (lyrics.value.lyrics && Number.isFinite(Number(next.offsetMs))) {
              lyrics.value.lyrics.offsetMs = Number(next.offsetMs) || 0;
            }
            // 进度事件没有歌词行。加载中错过完整广播时，限频补读本地快照。
            const status = lyrics.value.lyrics?.status;
            if ((status === 'loading' || status === 'idle') && Date.now() - lyricsResyncAt > 2000) {
              lyricsResyncAt = Date.now();
              refreshLyricsSnapshot();
            }
          });
        }
      });

      onBeforeUnmount(() => {
        ready.value = false;
        lyricsRevision++;
        if (unwatchSystem) unwatchSystem();
        if (typeof unwatchLyricsState === 'function') unwatchLyricsState();
        if (typeof unwatchLyricsPosition === 'function') unwatchLyricsPosition();
        clearTimeout(mediaPendingTimer);
        clearTimeout(lyricsControlsTimer);
        api.setIslandInteractive(false);
      });

      return {
        settings,
        weather,
        widgets,
        speech,
        focus,
        system,
        network,
        schedule,
        lyrics,
        clientLyricsVisible,
        side,
        visible,
        ready,
        theme,
        hovering,
        stageRef,
        pillRef,
        hoverHint,
        pillWidgets,
        pluginIslandWidgets,
        onPluginChip,
        onMove,
        onLeave,
        onClick,
        onContextMenu,
        onPillMeasure,
        convertLyric,
        mediaIcons,
        controlsEligible,
        lyricsControlsShown,
        lyricsPlaying,
        mediaPending,
        mediaError,
        controlMedia,
      };
    },
  };

  window.MiIslandView = IslandView;
})();
