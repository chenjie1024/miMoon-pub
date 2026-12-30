// 正在播放卡片：歌名 / 进度 / 完整歌词 / 来源与偏移。
// 卡片只做展示和歌词管理；播放/暂停是可选按钮，不加音量、上一首和进度拖动。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } = Vue;

  const DEFAULT_SETTINGS = {
    lyricsEnabled: false,
    lyricsOnlineMatch: false,
    lyricsCardPlayback: false,
    lyricsCardPinned: false,
    lyricsScript: 'original',
    theme: 'light',
  };

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function clockText(ms) {
    const total = Math.max(0, Math.round(Number(ms) / 1000));
    const minutes = Math.floor(total / 60);
    return `${minutes}:${pad(total % 60)}`;
  }

  const NowPlayingView = {
    template: `
      <div class="np-stage">
        <section class="np-card" :data-material="settings.islandMaterial" role="dialog" aria-label="正在播放与歌词">
          <header
            class="np-head"
            :class="{ 'is-locked': settings.lyricsCardPinned }"
            @pointerdown="beginDrag"
          >
            <span class="np-kicker">正在播放</span>
            <span class="np-badge" :class="'is-' + statusTone">{{ statusLabel }}</span>
            <div class="np-head-actions">
              <button
                class="np-icon"
                type="button"
                aria-label="搜索其他版本"
                title="搜索其他版本"
                @click="openSearch"
                v-html="icons.search"
              ></button>
              <button
                class="np-icon"
                :class="{ 'is-active': settings.lyricsCardPinned }"
                type="button"
                :aria-label="settings.lyricsCardPinned ? '取消固定卡片' : '固定卡片'"
                :aria-pressed="settings.lyricsCardPinned"
                :title="settings.lyricsCardPinned ? '取消固定' : '固定卡片'"
                @click="togglePin"
                v-html="icons.pin"
              ></button>
              <button class="np-icon" type="button" aria-label="关闭" @click="close" v-html="icons.close"></button>
            </div>
          </header>

          <div class="np-track">
            <div class="np-art" aria-hidden="true">♪</div>
            <div class="np-meta">
              <strong :title="title">{{ title || '还没有音乐在播放' }}</strong>
              <span :title="artist">{{ artist || (track ? '未知歌手' : '在播放器里放一首歌') }}</span>
            </div>
            <button
              v-if="showPlayback"
              class="np-icon np-play"
              type="button"
              :disabled="playbackPending"
              :aria-label="playing ? '暂停' : '播放'"
              :title="playing ? '暂停' : '播放'"
              @click="togglePlayback"
              v-html="playing ? icons.pause : icons.play"
            ></button>
          </div>

          <div class="np-progress" aria-hidden="true">
            <i :style="{ width: progressPercent + '%' }"></i>
          </div>
          <div class="np-time">
            <span>{{ positionText }}</span>
            <span
              v-if="progressSourceLabel"
              class="np-progress-source"
              :class="'is-' + progressSource"
              :title="progressSourceTitle"
            >{{ progressSourceLabel }}</span>
            <span>{{ durationText }}</span>
          </div>

          <p v-if="suggestSmtc && track" class="np-smtc-hint" role="status">
            未检测到系统媒体控制。建议在网易云音乐设置中开启 SMTC，以便暂停和切歌。
          </p>

          <div v-if="panel === 'lyrics'" ref="lyricsEl" class="np-lyrics" @wheel.stop>
            <div v-if="!track" class="np-empty">
              <span class="np-empty-note">♪</span>
              <p>播放一首歌后，这里会显示歌词。</p>
            </div>
            <div v-else-if="status === 'loading'" class="np-empty">
              <span class="np-spinner" aria-hidden="true"></span>
              <p>正在找歌词…</p>
            </div>
            <div v-else-if="status === 'error'" class="np-empty">
              <p>{{ errorText }}</p>
              <button class="np-text-btn" type="button" @click="retry">重新匹配</button>
            </div>
            <div v-else-if="status === 'none'" class="np-empty">
              <p>{{ instrumental ? '这是一首纯音乐。' : '这首歌还没有歌词。' }}</p>
              <button v-if="!online" class="np-text-btn" type="button" @click="enableOnline">开启在线匹配</button>
              <button v-else class="np-text-btn" type="button" @click="retry">重新匹配</button>
              <button class="np-text-btn" type="button" @click="importLyrics">导入 LRC</button>
            </div>
            <div v-else class="np-lines" :class="{ 'is-plain': lyrics.status === 'plain' }">
              <p
                v-for="(line, index) in displayLines"
                :key="index"
                class="np-line"
                :class="{ 'is-current': index === currentIndex, 'is-past': index < currentIndex }"
              >
                {{ line.text || '♪' }}
              </p>
            </div>
          </div>

          <div v-else class="np-panel">
            <div class="np-panel-head">
              <strong>{{ panel === 'search' ? '搜索歌词版本' : '歌词诊断' }}</strong>
              <button class="np-text-btn" type="button" @click="panel = 'lyrics'">返回歌词</button>
            </div>

            <template v-if="panel === 'search'">
              <div class="np-search-form">
                <input
                  class="np-input"
                  type="text"
                  v-model="searchTitle"
                  placeholder="歌名"
                  aria-label="搜索歌名"
                  @keydown.enter.prevent="searchNow"
                />
                <input
                  class="np-input"
                  type="text"
                  v-model="searchArtist"
                  placeholder="歌手（可选）"
                  aria-label="搜索歌手"
                  @keydown.enter.prevent="searchNow"
                />
                <button class="np-text-btn" type="button" :disabled="searchPending" @click="searchNow">
                  {{ searchPending ? '搜索中…' : '搜索' }}
                </button>
              </div>
              <p v-if="searchError" class="np-message">{{ searchError }}</p>
              <div v-else class="np-results">
                <button
                  v-for="item in searchResults"
                  :key="item.token"
                  class="np-result"
                  type="button"
                  @click="applyResult(item)"
                >
                  <span class="np-result-main">
                    <strong>{{ item.title || '未命名' }}</strong>
                    <span>{{ item.artist || '未知歌手' }}<template v-if="item.album"> · {{ item.album }}</template></span>
                  </span>
                  <span class="np-result-side">
                    <em>{{ item.synced ? '同步' : item.plain ? '纯文本' : '纯音乐' }}</em>
                    <span>{{ formatDuration(item.durationMs) }}</span>
                  </span>
                </button>
                <p v-if="!searchPending && !searchResults.length" class="np-empty-hint">没有搜到其他版本，可以改歌名或歌手再试。</p>
              </div>
            </template>

            <template v-else-if="panel === 'diagnostic'">
              <dl class="np-diag">
                <template v-for="row in diagnosticRows" :key="row[0]">
                  <dt>{{ row[0] }}</dt>
                  <dd :title="row[1]">{{ row[1] }}</dd>
                </template>
              </dl>
              <button class="np-text-btn np-diag-copy" type="button" @click="copyDiagnostic">复制诊断信息</button>
            </template>
          </div>

          <footer class="np-foot">
            <div class="np-foot-row">
              <span class="np-source">{{ sourceLabel }}</span>
              <div class="np-actions">
                <button v-if="track && hasLyrics" class="np-text-btn" type="button" @click="offset(-500)">−0.5s</button>
                <button v-if="track && hasLyrics" class="np-text-btn" type="button" @click="offset(500)">+0.5s</button>
                <button v-if="track" class="np-text-btn" type="button" @click="importLyrics">导入 LRC</button>
                <button v-if="track && !online" class="np-text-btn" type="button" @click="enableOnline">在线匹配</button>
                <button v-if="track && online" class="np-text-btn" type="button" @click="retry">重新匹配</button>
                <button class="np-text-btn" type="button" @click="openDiagnostic">诊断</button>
              </div>
            </div>
            <p v-if="message" class="np-message">{{ message }}</p>
          </footer>
        </section>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const icons = window.HeroIcons || {};
      const state = ref(null);
      const settings = reactive({ ...DEFAULT_SETTINGS });
      const now = ref(Date.now());
      const message = ref('');
      const playbackPending = ref(false);
      const panel = ref('lyrics');
      const searchTitle = ref('');
      const searchArtist = ref('');
      const searchResults = ref([]);
      const searchPending = ref(false);
      const searchError = ref('');
      const lyricsEl = ref(null);
      let tickTimer = 0;
      let messageTimer = 0;
      let lyricsResyncAt = 0;
      let unwatchLyricsState = null;
      let unwatchLyricsPosition = null;
      let unwatchSettings = null;

      const track = computed(() => (state.value && state.value.track) || null);
      const lyrics = computed(() => (state.value && state.value.lyrics) || {});
      const transport = computed(() => (state.value && state.value.transport) || {});
      const status = computed(() => (track.value ? lyrics.value.status || 'none' : 'idle'));
      const online = computed(() => settings.lyricsOnlineMatch === true);
      const playing = computed(() => Boolean(transport.value.playing));
      const hasLyrics = computed(
        () => ['synced', 'plain'].includes(lyrics.value.status) && Array.isArray(lyrics.value.lines) && lyrics.value.lines.length > 0
      );
      const instrumental = computed(() => Boolean(lyrics.value.instrumental));
      const lines = computed(() => (Array.isArray(lyrics.value.lines) ? lyrics.value.lines : []));
      const lyricScript = computed(() => settings.lyricsScript || 'original');
      const displayLines = computed(() => {
        const script = lyricScript.value;
        return lines.value.map((line) => {
          if (!line || !window.MiHanScript) return line;
          return { ...line, text: window.MiHanScript.apply(line.text, script) };
        });
      });
      const offsetMs = computed(() => Number(lyrics.value.offsetMs) || 0);
      const positionMs = computed(() => {
        // now 是 250ms 的显示时钟；主进程每 ~800ms 给一次锚点，这里做本地插值。
        void now.value;
        const duration = Math.max(0, Number(transport.value.durationMs) || 0);
        const sampledAt = Math.max(0, Number(transport.value.sampledAt) || 0);
        const base = Math.max(0, Number(transport.value.positionMs) || 0);
        const elapsed = playing.value && sampledAt > 0 ? Math.max(0, now.value - sampledAt) : 0;
        return Math.min(base + elapsed, duration > 0 ? duration : Number.MAX_SAFE_INTEGER);
      });
      const currentIndex = computed(() => {
        if (lyrics.value.status !== 'synced' || !window.MiLyrics || !lines.value.length) return -1;
        return window.MiLyrics.findLineIndex(
          lines.value,
          (positionMs.value - offsetMs.value) / 1000
        );
      });
      const durationMs = computed(() => Math.max(0, Number(transport.value.durationMs) || 0));
      const progressPercent = computed(() => {
        if (!durationMs.value) return 0;
        return Math.max(0, Math.min(100, (positionMs.value / durationMs.value) * 100));
      });
      const positionText = computed(() => clockText(positionMs.value));
      const durationText = computed(() => (durationMs.value ? clockText(durationMs.value) : '--:--'));
      const suggestSmtc = ref(false);
      const progressSource = computed(() => {
        const source = String(transport.value.progressSource || 'none');
        return ['smtc', 'netease-log', 'estimated'].includes(source) ? source : 'none';
      });
      const progressSourceLabel = computed(() => {
        if (progressSource.value === 'smtc') return '播放器';
        if (progressSource.value === 'netease-log') return '本机日志';
        if (progressSource.value === 'estimated') return '估算';
        return '';
      });
      const progressSourceTitle = computed(() => {
        if (progressSource.value === 'smtc') return '进度来自播放器系统时间轴';
        if (progressSource.value === 'netease-log') return '进度来自网易云本机播放日志';
        if (progressSource.value === 'estimated') return '播放器没有提供进度，按播放时长估算';
        return '';
      });
      const showPlayback = computed(
        () => settings.lyricsCardPlayback === true && Boolean(track.value)
      );
      const statusLabel = computed(() => {
        if (!track.value) return '未在播放';
        if (status.value === 'loading') return '查找歌词';
        if (status.value === 'error') return '获取失败';
        if (!hasLyrics.value && status.value === 'none') return '暂无歌词';
        if (lyrics.value.status === 'plain') return '无时间轴';
        return '同步歌词';
      });
      const statusTone = computed(() => {
        if (!track.value) return 'idle';
        if (status.value === 'loading') return 'loading';
        if (status.value === 'error') return 'error';
        if (status.value === 'none') return 'none';
        return 'ok';
      });
      const sourceLabel = computed(() => {
        if (!track.value) return '本机媒体会话';
        if (lyrics.value.source === 'manual') return '本地导入';
        if (lyrics.value.source === 'lrclib') return 'LRCLIB';
        if (status.value === 'loading') return 'LRCLIB';
        return '暂无歌词来源';
      });
      const title = computed(() => (track.value && track.value.title) || '');
      const artist = computed(() => (track.value && track.value.artist) || '');
      const errorText = computed(() => {
        if (lyrics.value.error === 'network') return '暂时连不上歌词服务。';
        if (lyrics.value.error === 'timeout') return '歌词服务超时了。';
        if (lyrics.value.error === 'invalid') return '这份歌词解析不出来。';
        return '歌词暂时不可用。';
      });

      function flash(text) {
        message.value = text;
        clearTimeout(messageTimer);
        messageTimer = window.setTimeout(() => {
          message.value = '';
        }, 3200);
      }

      function applyTheme() {
        if (window.MiTheme) window.MiTheme.apply(settings.theme || 'light');
      }

      function applyState(payload) {
        if (!payload?.state) return;
        state.value = payload.state;
        if (payload.settings) Object.assign(settings, payload.settings);
        suggestSmtc.value = Boolean(payload.suggestSmtc);
      }

      function applyPosition(next) {
        if (!next || !state.value || !state.value.transport) return;
        const currentKey = track.value && track.value.key;
        if (next.key && currentKey && next.key !== currentKey) return;
        suggestSmtc.value = Boolean(next.suggestSmtc);
        state.value.transport.playing = Boolean(next.playing);
        state.value.transport.positionMs = Number(next.positionMs) || 0;
        state.value.transport.durationMs = Number(next.durationMs) || 0;
        state.value.transport.sampledAt = Number(next.sampledAt) || 0;
        state.value.transport.estimated = Boolean(next.estimated);
        state.value.transport.progressSource = String(next.progressSource || 'none');
        if (state.value.lyrics && Number.isFinite(Number(next.offsetMs))) {
          state.value.lyrics.offsetMs = Number(next.offsetMs) || 0;
        }
        // 如果完整歌词包在窗口订阅前错过，位置包里没有行，补拉一次完整快照。
        const status = state.value.lyrics && state.value.lyrics.status;
        if (
          (!state.value.lyrics ||
            !state.value.lyrics.lines ||
            !state.value.lyrics.lines.length) &&
          (status === 'loading' || status === 'idle') &&
          Date.now() - lyricsResyncAt > 2000
        ) {
          lyricsResyncAt = Date.now();
          api.getNowPlaying().then(applyState).catch((error) => {
            console.warn('刷新正在播放卡片失败', error);
          });
        }
      }

      function startTick() {
        if (tickTimer) return;
        tickTimer = window.setInterval(() => {
          now.value = Date.now();
        }, 250);
      }

      function stopTick() {
        if (!tickTimer) return;
        window.clearInterval(tickTimer);
        tickTimer = 0;
      }

      // 当前行变化后把行滚到中间；空歌词/纯文本不抢滚动。
      watch(currentIndex, () => {
        nextTick(() => {
          const container = lyricsEl.value;
          if (!container) return;
          const line = container.querySelector('.np-line.is-current');
          if (!line) return;
          const top = line.offsetTop - container.clientHeight / 2 + line.clientHeight / 2;
          container.scrollTop = Math.max(0, top);
        });
      });

      watch(playing, (value) => {
        if (value) startTick();
        else stopTick();
      });

      async function togglePlayback() {
        if (playbackPending.value) return;
        playbackPending.value = true;
        const result = await api.toggleLyricsPlayback();
        if (!result || !result.ok) {
          playbackPending.value = false;
          flash(result && result.error === 'disabled' ? '播放控制没有开启。' : '播放器没有响应。');
          return;
        }
        // 不乐观改播放状态；等媒体监听回报。1.6 秒没有回来就允许重试。
        window.setTimeout(() => {
          playbackPending.value = false;
        }, 1600);
      }

      async function importLyrics() {
        const result = await api.importLyrics();
        if (!result || !result.ok) {
          if (result && result.error === 'cancelled') return;
          flash('导入失败，请换一个 LRC 文件。');
          return;
        }
        flash(result.status === 'plain' ? '已导入（无时间轴）。' : '已导入歌词。');
      }

      async function enableOnline() {
        const result = await api.enableLyricsOnline();
        if (!result || !result.ok) {
          flash('开启在线匹配失败。');
          return;
        }
        flash('已开启在线匹配，正在查找…');
      }

      async function retry() {
        if (!online.value) {
          await enableOnline();
          return;
        }
        const result = await api.retryLyrics();
        if (!result || !result.ok) {
          flash(result && result.error === 'online-off' ? '先开启在线匹配。' : '暂时没有找到歌词。');
          return;
        }
        flash(result.status === 'none' ? '没有找到匹配歌词。' : '已重新匹配。');
      }

      async function offset(value) {
        const result = await api.setLyricsOffset(value);
        if (!result || !result.ok) {
          flash('当前没有可调整的歌词。');
          return;
        }
        flash(value < 0 ? '歌词提前了 0.5 秒。' : '歌词延后了 0.5 秒。');
      }

      function openDiagnostic() {
        panel.value = 'diagnostic';
      }

      function formatDuration(ms) {
        return ms > 0 ? clockText(ms) : '--:--';
      }

      function openSearch() {
        panel.value = 'search';
        searchTitle.value = title.value || '';
        searchArtist.value = artist.value || '';
        searchError.value = '';
        searchResults.value = [];
        if (searchTitle.value) searchNow();
      }

      async function searchNow() {
        if (searchPending.value) return;
        const queryTitle = searchTitle.value.trim();
        if (!queryTitle) {
          searchError.value = '先填一个歌名';
          return;
        }
        if (typeof api.searchLyrics !== 'function') {
          searchError.value = '当前版本不支持搜索';
          return;
        }
        searchPending.value = true;
        searchError.value = '';
        try {
          const result = await api.searchLyrics({
            title: queryTitle,
            artist: searchArtist.value.trim(),
          });
          searchResults.value = result && result.ok ? result.results || [] : [];
          if (!result || !result.ok) {
            searchError.value =
              result && result.error === 'stale'
                ? '歌曲已经切换，请重新搜索'
                : '搜索失败，请检查网络后重试';
          }
        } catch {
          searchResults.value = [];
          searchError.value = '搜索失败，请检查网络后重试';
        } finally {
          searchPending.value = false;
        }
      }

      async function applyResult(item) {
        if (!item || !item.token || typeof api.applyLyricsCandidate !== 'function') return;
        const result = await api.applyLyricsCandidate(item.token).catch(() => null);
        if (result && result.ok) {
          panel.value = 'lyrics';
          flash('已切换歌词版本');
          return;
        }
        searchError.value =
          result && result.error === 'stale' ? '歌曲已经切换，请重新搜索' : '切换失败，请重新搜索';
      }

      const diagnosticRows = computed(() => {
        const current = track.value;
        if (!current) return [['状态', '当前没有正在播放的歌曲']];
        return [
          ['歌曲', `${current.title || '未知'} · ${current.artist || '未知'}`],
          ['歌曲 key', current.key || '—'],
          ['歌词来源', lyrics.value.source || '—'],
          ['歌词状态', lyrics.value.status || '—'],
          ['歌词行数', String(lines.value.length)],
          [
            '当前行',
            currentIndex.value >= 0
              ? `${currentIndex.value + 1} / ${lines.value.length}`
              : '第一句之前 / 无时间轴',
          ],
          ['偏移', `${offsetMs.value} ms`],
          ['进度来源', progressSourceLabel.value || '—'],
          ['播放位置', `${positionText.value} / ${durationText.value}`],
          ['进度估算', transport.value.estimated ? '是' : '否'],
        ];
      });

      async function copyDiagnostic() {
        const text = diagnosticRows.value.map(([key, value]) => `${key}: ${value}`).join('\n');
        try {
          await navigator.clipboard.writeText(text);
          flash('诊断信息已复制');
        } catch {
          flash('复制失败，请手动查看诊断信息');
        }
      }

      function close() {
        api.closeNowPlaying();
      }

      function togglePin() {
        const next = !settings.lyricsCardPinned;
        settings.lyricsCardPinned = next;
        if (typeof api.pinNowPlaying === 'function') {
          api.pinNowPlaying(next).catch(() => {});
        }
      }

      function beginDrag() {
        if (settings.lyricsCardPinned) return;
        if (typeof api.beginCardDrag === 'function') api.beginCardDrag();
      }

      function onKeydown(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }

      onMounted(async () => {
        document.addEventListener('keydown', onKeydown);
        const initial = await api.getNowPlaying();
        applyState(initial);
        const app = await api.getSettings().catch(() => null);
        if (app && app.settings) {
          Object.assign(settings, app.settings);
          applyTheme();
        }
        if (playing.value) startTick();
        if (api.onLyricsState) {
          unwatchLyricsState = api.onLyricsState(applyState);
        }
        if (api.onLyricsPosition) {
          unwatchLyricsPosition = api.onLyricsPosition(applyPosition);
        }
        if (api.onNowPlayingState) {
          api.onNowPlayingState(applyState);
        }
        if (api.onSettings) {
          unwatchSettings = api.onSettings((next) => {
            if (!next) return;
            Object.assign(settings, next);
            applyTheme();
            if (settings.lyricsEnabled === false) close();
          });
        }
        // 订阅完成后补拉一次，避免初始快照之后、监听注册之前漏掉完整歌词。
        const latest = await api.getNowPlaying().catch(() => null);
        applyState(latest);
        applyTheme();
      });

      onBeforeUnmount(() => {
        stopTick();
        clearTimeout(messageTimer);
        document.removeEventListener('keydown', onKeydown);
        if (typeof unwatchLyricsState === 'function') unwatchLyricsState();
        if (typeof unwatchLyricsPosition === 'function') unwatchLyricsPosition();
        if (typeof unwatchSettings === 'function') unwatchSettings();
      });

      return {
        icons,
        state,
        settings,
        track,
        lyrics,
        transport,
        status,
        playing,
        online,
        hasLyrics,
        instrumental,
        lines,
        displayLines,
        currentIndex,
        progressPercent,
        positionText,
        durationText,
        progressSource,
        suggestSmtc,
        progressSourceLabel,
        progressSourceTitle,
        showPlayback,
        statusLabel,
        statusTone,
        sourceLabel,
        title,
        artist,
        errorText,
        message,
        playbackPending,
        panel,
        lyricsEl,
        diagnosticRows,
        copyDiagnostic,
        openDiagnostic,
        searchTitle,
        searchArtist,
        searchResults,
        searchPending,
        searchError,
        formatDuration,
        openSearch,
        searchNow,
        applyResult,
        togglePlayback,
        importLyrics,
        enableOnline,
        retry,
        offset,
        togglePin,
        beginDrag,
        close,
      };
    },
  };

  window.MiNowPlayingView = NowPlayingView;
})();
