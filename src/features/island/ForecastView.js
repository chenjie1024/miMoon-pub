// 天气面板按所选城市的当地时间展示实况、出行建议和分时 / 逐日预报。

(function () {
  const { computed, onBeforeUnmount, onMounted, reactive, ref, watch } = Vue;

  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const FALLBACK_SETTINGS = {
    ballColor: 'white',
    eyeColor: '#1b1b22',
    theme: 'light',
    islandMaterial: 'ball',
  };

  function parseDateKey(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }

  // 24 小时时间（接口返回 2026-11-23T06:27）。
  function clockPart(value) {
    const match = /T(\d{2}):(\d{2})/.exec(String(value || ''));
    return match ? `${match[1]}:${match[2]}` : '--:--';
  }

  const icons = {
    place: svg('<path d="M12 21s7-6 7-12a7 7 0 1 0-14 0c0 6 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>'),
    prev: svg('<path d="m14.5 6-6 6 6 6"/>'),
    next: svg('<path d="m9.5 6 6 6-6 6"/>'),
    refresh: window.HeroIcons?.arrowPath,
    close: window.HeroIcons?.close,
    cloud: window.MiWeatherIcons?.get('partly', false),
    drop: window.HeroIcons?.waterDrop,
    temp: svg('<path d="M9 13V5a3 3 0 1 1 6 0v8a5 5 0 1 1-6 0Z"/><path d="M12 9v8"/>'),
    wind: svg('<path d="M3 8h10a2.6 2.6 0 1 0-2.5-3.4M3 12h15a2.7 2.7 0 1 1-2.5 3.6M3 16h6a2.5 2.5 0 1 1-2.5 3"/>'),
    sunrise: svg('<path d="M2 18h20M5 21h14M5 18a7 7 0 0 1 14 0M12 8V2m-3 3 3-3 3 3M3 11l1 1m16 0 1-1"/>'),
    sunset: svg('<path d="M2 18h20M5 21h14M5 18a7 7 0 0 1 14 0M12 2v6M9 5l3 3 3-3M3 11l1 1m16 0 1-1"/>'),
    shirt: svg('<path d="m8 3-6 4 3 5 2-1v10h10V11l2 1 3-5-6-4c0 5-8 5-8 0Z" fill="currentColor" fill-opacity=".15"/><path d="M10 15h4"/>'),
    umbrella: svg('<path d="M2 13a10 10 0 0 1 20 0c-2-2-5-2-7 0-2-2-4-2-6 0-2-2-5-2-7 0Z" fill="currentColor" fill-opacity=".18"/><path d="M12 2v1m0 9v7a2.5 2.5 0 0 0 5 0"/>'),
    trend: svg('<path d="m3 18 6-7 4 3 8-10M14 4h7v7"/>'),
    sky: svg('<path d="M7 18a5 5 0 1 1 .2-10 6 6 0 0 1 11.3 2A4 4 0 1 1 18 18Z" fill="currentColor" fill-opacity=".14"/>'),
  };

  function svg(body) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + '</svg>';
  }

  function tempText(value) {
    return window.MiWeather.temperatureText(value) || '--°';
  }

  function probability(value) {
    return Number.isFinite(value) ? value + '%' : '—';
  }

  // 用接口返回的当地 UTC 偏移对齐分时、今天和日出日落，切换海外城市也不借用电脑时区。
  function localStamp(timestamp, offset) {
    const shift = Number.isFinite(offset) ? offset : -new Date(timestamp).getTimezoneOffset() * 60;
    return new Date(timestamp + shift * 1000).toISOString().slice(0, 16);
  }

  function outfit(current, future) {
    const samples = [current, ...future];
    const apparent = samples.every((item) => Number.isFinite(item.apparent));
    const values = samples.map((item) => apparent ? item.apparent : item.temperature).filter(Number.isFinite);
    if (!values.length) return { icon: 'shirt', title: '穿衣建议暂不可用', detail: '暂无气温数据' };
    const low = Math.round(Math.min(...values));
    const high = Math.round(Math.max(...values));
    const layers = [
      [-5, '厚羽绒服、围巾和手套'], [4, '羽绒服搭配保暖内搭'],
      [10, '毛衣搭配厚外套'], [16, '长袖搭配薄外套'],
      [21, '衬衫或薄针织衫'], [26, '短袖或轻薄长袖'], [Infinity, '透气短袖、轻薄长裤'],
    ];
    let title = layers.find(([max]) => low <= max)[1];
    if (high - low >= 6 && low >= 11 && low <= 21) title = '轻薄内搭，带件外套';
    const range = high === low ? low + '°' : low + '° 到 ' + high + '°';
    let period = '当前';
    if (future.length) period = future.length === 6 ? '未来 6 小时' : clockPart(future.at(-1).time) + ' 前';
    return { icon: 'shirt', title, detail: period + (apparent ? '体感 ' : '气温 ') + range };
  }

  function weatherInfo(item) {
    return item?.code == null ? null : window.MiWeather.describeWeather(item.code, item.isDay !== false);
  }

  function precipitationTip(event, change) {
    const info = weatherInfo(event);
    const label = isWet(info) ? info.label : '降水';
    let title = '当前有' + label;
    let detail = '出门记得带伞';
    if (info?.icon === 'snow' || label.includes('冻')) detail = '穿防滑鞋，注意保暖';
    if (info?.icon === 'thunder') detail = '留意雷雨变化';
    if (event.time) {
      title = clockPart(event.time) + ' 前后可能有' + label;
      if (event.precip != null) detail = '降水概率 ' + probability(event.precip) + '，' + detail;
    } else if (change) {
      title = clockPart(change.time) + ' 前后转' + weatherInfo(change).label;
      detail = '现在有' + label + '，' + detail;
    }
    return { icon: 'umbrella', title, detail };
  }

  function isWet(info) {
    return ['rain', 'drizzle', 'snow', 'thunder'].includes(info?.icon);
  }

  // 降水优先于明显温差和云量变化。仅有概率时不推断具体雨雪种类。
  function outlook(current, future) {
    const present = weatherInfo(current);
    const different = future.find((hour) => hour.code != null && hour.code !== current.code);
    if (isWet(present)) return precipitationTip(current, different);
    const precip = future.find((hour) => isWet(weatherInfo(hour)) || hour.precip >= 60);
    if (precip) return precipitationTip(precip);
    if (!future.length) {
      return { icon: 'sky', title: present?.label || '当前天气', detail: '暂时没有分时预报' };
    }
    const temperatures = future.filter((hour) => Number.isFinite(hour.temperature));
    const extreme = temperatures.sort((a, b) =>
      Math.abs(b.temperature - current.temperature) - Math.abs(a.temperature - current.temperature)
    )[0];
    const delta = extreme ? Math.round(extreme.temperature - current.temperature) : 0;
    if (Math.abs(delta) >= 4) {
      return {
        icon: 'trend',
        title: clockPart(extreme.time) + (delta > 0 ? ' 升至 ' : ' 降至 ') + tempText(extreme.temperature),
        detail: delta > 0 ? '比现在高 ' + delta + '°，适合分层穿搭' : '比现在低 ' + -delta + '°，出门多带一件',
      };
    }
    const title = different ? clockPart(different.time) + ' 前后转' + weatherInfo(different).label : '天气变化不大';
    const probabilities = future.map((hour) => hour.precip).filter(Number.isFinite);
    const detail = probabilities.length ? '最高降水概率 ' + probability(Math.max(...probabilities)) : '未来 ' + future.length + ' 小时预报';
    return { icon: 'sky', title, detail };
  }

  // 同一坐标系绘制分时温度或七天的高低温，缺测点断开连线。
  function temperatureChart(items, weekly) {
    const values = items.flatMap((item) => [item.high, item.low]).filter(Number.isFinite);
    if (!values.length) return [];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const center = (min + max) / 2;
    const span = Math.max(5, max - min);
    function line(name, color) {
      const dots = [];
      let path = '';
      let last = null;
      items.forEach((item, index) => {
        const value = item[name];
        if (!Number.isFinite(value)) {
          last = null;
          return;
        }
        const x = (index + 0.5) * 504 / items.length;
        const y = 11 + (center - value) / span * 15;
        const mid = last ? (x + last.x) / 2 : 0;
        path += last ? ` C${mid} ${last.y} ${mid} ${y} ${x} ${y}` : `M${x} ${y}`;
        last = { x, y, index };
        dots.push(last);
      });
      return { name, color, path, dots };
    }
    return weekly
      ? [line('high', 'var(--fc-warm)'), line('low', 'var(--fc-accent)')]
      : [line('high', 'url(#fc-heat)')];
  }

  const ForecastView = {
    template: `
      <div class="forecast-stage" :class="placement">
        <article class="forecast-card" :data-material="settings.islandMaterial" :style="cardStyle"
          :data-sky="sky" :class="{ 'is-dark': darkSurface }" aria-label="天气预报">
          <header class="fc-head">
            <span class="fc-place-icon" v-html="icons.place"></span>
            <strong class="fc-city" :title="title">{{ title }}</strong>
            <div v-if="regions.length > 1" class="fc-nav">
              <button type="button" aria-label="上一个地区" @click="stepRegion(-1)" v-html="icons.prev"></button>
              <button type="button" aria-label="下一个地区" @click="stepRegion(1)" v-html="icons.next"></button>
            </div>
            <span class="fc-clock">{{ dateText }}</span>
            <span class="fc-source" :class="{ 'is-stale': active?.stale }">{{ updatedText }} · Open-Meteo</span>
            <button class="fc-refresh" type="button" aria-label="刷新天气" title="刷新天气"
              :disabled="loading" @click="refreshWeather" v-html="icons.refresh"></button>
            <button class="fc-close" type="button" aria-label="关闭天气面板" title="关闭"
              @click="close" v-html="icons.close"></button>
          </header>

          <template v-if="active?.available">
            <section class="fc-now" aria-label="当前天气">
              <div class="fc-current">
                <svg class="fc-paints" width="0" height="0" aria-hidden="true">
                  <defs>
                    <linearGradient id="fc-cloud" x2="0.25" y2="1">
                      <stop stop-color="#77d4ff" />
                      <stop offset="1" stop-color="#4086f6" />
                    </linearGradient>
                    <linearGradient id="fc-sun" x2="0.5" y2="1">
                      <stop stop-color="#ffda4e" />
                      <stop offset="1" stop-color="#ff881c" />
                    </linearGradient>
                  </defs>
                </svg>
                <div class="fc-hero" v-html="hero"></div>
                <b class="fc-temp">{{ tempText(active.temperature) }}</b>
                <div class="fc-condition">
                  <strong>{{ currentLabel }}</strong>
                  <span>{{ tempText(today?.min) }} / {{ tempText(today?.max) }}</span>
                </div>
              </div>
              <div class="fc-metrics">
                <span v-for="item in metrics" :key="item.label" class="fc-metric">
                  <i v-html="icons[item.icon]"></i>{{ item.label }} <b>{{ item.text }}</b>
                </span>
              </div>
            </section>

            <section class="fc-tips" aria-label="穿衣和出行建议">
              <div v-for="tip in tips" :key="tip.icon" class="fc-tip" :data-icon="tip.icon">
                <i v-html="icons[tip.icon]"></i>
                <div>
                  <strong>{{ tip.title }}</strong>
                  <span>{{ tip.detail }}</span>
                </div>
              </div>
            </section>

            <section class="fc-outlook" aria-label="天气变化" @wheel="onWheel">
              <div class="fc-tools">
                <div class="fc-tabs" role="group" aria-label="预报时段">
                  <button type="button" :aria-pressed="!weekly" :disabled="!hours.length"
                    @click="changeMode('hourly')">24 小时</button>
                  <button type="button" :aria-pressed="weekly" :disabled="!days.length"
                    @click="changeMode('weekly')">7 天</button>
                </div>
                <span class="fc-detail">{{ detail }}</span>
                <div v-if="!weekly && hours.length > 7" class="fc-nav fc-pages">
                  <button type="button" aria-label="更早时段" :disabled="!start" @click="page(-1)" v-html="icons.prev"></button>
                  <button type="button" aria-label="更晚时段" :disabled="start >= lastStart" @click="page(1)" v-html="icons.next"></button>
                </div>
              </div>
              <div v-if="columns.length" class="fc-plot" :key="(weekly ? 'week' : 'hour') + start"
                :class="{ 'is-week': weekly }" @pointerleave="selected = -1">
                <div v-for="(item, index) in columns" :key="item.key" class="fc-slot"
                  :class="{ 'is-selected': index === selected, 'is-now': item.current }"
                  tabindex="0" :aria-label="weekly ? item.description : item.description + ' · 气温 ' + tempText(item.high)"
                  @pointerenter="selected = index" @focus="selected = index" @blur="selected = -1">
                  <span class="fc-label">{{ item.label }}</span>
                  <i class="fc-symbol" :data-icon="item.icon" v-html="item.svg"></i>
                  <b>{{ tempText(item.high) }}</b>
                  <span v-if="weekly" class="fc-low">{{ tempText(item.low) }}</span>
                  <span v-else-if="item.current" class="fc-actual">实况</span>
                  <span v-else class="fc-rain" :class="{ likely: item.precip >= 50 }">
                    <i v-html="icons.drop"></i>{{ probability(item.precip) }}
                  </span>
                </div>
                <svg class="fc-chart" viewBox="0 0 504 22" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id="fc-heat" x1="0" y1="3" x2="0" y2="19" gradientUnits="userSpaceOnUse">
                      <stop stop-color="var(--fc-warm)" />
                      <stop offset="1" stop-color="var(--fc-accent)" />
                    </linearGradient>
                  </defs>
                  <g v-for="line in chart" :key="line.name" :stroke="line.color">
                    <path class="fc-line" :d="line.path" />
                    <circle v-for="dot in line.dots" :key="dot.x" :cx="dot.x" :cy="dot.y"
                      :r="dot.index === selected ? 3.1 : 2.1" />
                  </g>
                </svg>
              </div>
              <p v-else class="fc-no-trend">暂无分时或逐日预报</p>
            </section>
          </template>
          <div v-else class="fc-empty" role="status">
            <i v-html="icons.cloud"></i>
            <p>{{ loading ? '正在获取天气…' : active?.errorText || '暂无天气数据' }}</p>
            <button v-if="!loading" type="button" class="fc-retry" @click="refreshWeather">重新获取</button>
          </div>
        </article>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const settings = reactive({ ...FALLBACK_SETTINGS });
      const weather = ref(null);
      const placement = ref('below');
      const theme = ref('light');
      const refreshing = ref(false);
      const now = ref(new Date());
      let unwatchSystem = null;
      let refreshTimer = 0;
      let clockTimer = 0;

      function applyTheme() {
        window.MiTheme.apply(settings.theme);
        theme.value = window.MiTheme.resolve(settings.theme);
      }

      function tickClock() {
        now.value = new Date();
        clockTimer = window.setTimeout(tickClock, 60000 - (Date.now() % 60000) + 20);
      }

      const activeId = computed(() => settings.islandWeatherActive || weather.value?.activeId);
      const regions = computed(() =>
        weather.value && Array.isArray(weather.value.regions) ? weather.value.regions : []
      );
      const activeIndex = computed(() => {
        const index = regions.value.findIndex((region) => region.id === activeId.value);
        return index < 0 ? 0 : index;
      });
      const active = computed(() => regions.value[activeIndex.value] || null);
      const palette = computed(() => {
        if (window.MiBallColors) {
          return window.MiBallColors.get(settings.ballColor, theme.value, settings.ballMaterial);
        }
        return theme.value === 'dark'
          ? {
              top: '#4b5275',
              mid: '#2b3150',
              bottom: '#151a2c',
              rim: 'rgba(255,255,255,.32)',
              base: '#2b3150',
            }
          : {
              top: '#ffffff',
              mid: '#efedf8',
              bottom: '#cfc9e4',
              rim: 'rgba(255,255,255,.65)',
              base: '#efedf8',
            };
      });

      const darkSurface = computed(() => {
        if (settings.islandMaterial !== 'ball') return settings.islandMaterial === 'ink';
        return window.MiColor ? window.MiColor.luminance(palette.value.base) < 0.18 : theme.value === 'dark';
      });
      const ink = computed(() => {
        const foreground = settings.eyeColor || '#1b1b22';
        if (!window.MiColor) return foreground;
        return window.MiColor.ensureContrast(foreground, palette.value.base, darkSurface.value ? 10 : 6);
      });

      const cardStyle = computed(() => ({
        '--forecast-top': palette.value.top,
        '--forecast-mid': palette.value.mid,
        '--forecast-bottom': palette.value.bottom,
        '--forecast-rim': palette.value.rim,
        '--forecast-ink': ink.value,
      }));

      const mode = ref('hourly');
      const offset = ref(0);
      const selected = ref(-1);
      const title = computed(() => active.value?.city || active.value?.name || '天气');
      const loading = computed(() => refreshing.value || active.value?.status === 'loading');
      const stamp = computed(() => localStamp(now.value.getTime(), active.value?.utcOffsetSeconds));
      const dateKey = computed(() => stamp.value.slice(0, 10));
      const dateText = computed(() => {
        const day = parseDateKey(dateKey.value);
        return shortDate(dateKey.value) + ' ' + WEEKDAYS[day.getDay()] + '  ' + clockPart(stamp.value);
      });
      const updatedText = computed(() => {
        const region = active.value;
        if (loading.value) return '更新中';
        if (!region?.updatedAt) return region?.error ? '更新失败' : '等待更新';
        const updated = localStamp(region.updatedAt, region.utcOffsetSeconds);
        if (!region.stale) return clockPart(updated) + ' 更新';
        const date = updated.slice(0, 10);
        return '缓存 ' + (date === dateKey.value ? '' : shortDate(date) + ' ') + clockPart(updated);
      });
      const days = computed(() => (active.value?.days || []).filter((day) => day.date >= dateKey.value));
      const today = computed(() => days.value.find((day) => day.date === dateKey.value));
      const current = computed(() => weatherInfo(active.value));
      const currentLabel = computed(() => current.value?.label || '暂无实况');
      const sky = computed(() => current.value?.night ? 'night' : current.value?.icon);
      const hero = computed(() => current.value ? window.MiWeatherIcons.get(current.value.icon, current.value.night) : '');
      const metrics = computed(() => {
        const { apparent, humidity, wind } = active.value;
        return [
          { label: '体感', text: tempText(apparent), icon: 'temp' },
          { label: '湿度', text: probability(humidity), icon: 'drop' },
          { label: '风速', text: wind == null ? '—' : wind + ' km/h', icon: 'wind' },
          { label: '日出', text: clockPart(today.value?.sunrise), icon: 'sunrise' },
          { label: '日落', text: clockPart(today.value?.sunset), icon: 'sunset' },
        ];
      });

      const future = computed(() => {
        const end = localStamp(now.value.getTime() + 86400000, active.value?.utcOffsetSeconds);
        return (active.value?.hourly || []).filter((h) => h.time > stamp.value && h.time <= end).slice(0, 24);
      });
      const tips = computed(() => {
        const region = active.value;
        if (region.stale) {
          return [
            { icon: 'shirt', title: '穿衣建议暂不可用', detail: '等待天气更新' },
            { icon: 'sky', title: '正在显示上次预报', detail: '请检查网络或点击刷新' },
          ];
        }
        const until = localStamp(now.value.getTime() + 6 * 3600000, region.utcOffsetSeconds);
        const next = future.value.filter((hour) => hour.time <= until);
        return [outfit(region, next), outlook(region, next)];
      });
      const hours = computed(() => {
        if (!future.value.length || active.value.stale) return future.value;
        // 当前列用实况，整点概率描述该整点前一小时，不挪到“现在”列。
        return [{ ...active.value, time: stamp.value, current: true }, ...future.value];
      });
      const weekly = computed(() => days.value.length > 0 && (mode.value === 'weekly' || !hours.value.length));
      const lastStart = computed(() => Math.max(0, hours.value.length - 7));
      const start = computed(() => weekly.value ? 0 : Math.min(offset.value, lastStart.value));
      const columns = computed(() => {
        const week = weekly.value;
        const list = week ? days.value : hours.value.slice(start.value, start.value + 7);
        return list.map((item) => {
          const info = weatherInfo(item);
          const label = week ? dayLabel(item.date) : item.current ? '现在' : clockPart(item.time);
          const high = week ? item.max : item.temperature;
          const date = week ? item.date : item.time.slice(0, 10);
          const parts = [shortDate(date), week ? label : clockPart(item.time), info?.label];
          if (week) parts.push(tempText(item.min) + ' – ' + tempText(item.max));
          else if (item.apparent != null) parts.push('体感 ' + tempText(item.apparent));
          if (item.precip != null) parts.push('降水 ' + probability(item.precip));
          return {
            key: item.date || item.time, label, high, low: item.min,
            icon: info?.icon, svg: info ? window.MiWeatherIcons.get(info.icon, info.night) : '',
            current: item.current, precip: item.precip, description: parts.filter(Boolean).join('  ·  '),
          };
        });
      });
      const chart = computed(() => temperatureChart(columns.value, weekly.value));
      const detail = computed(() => {
        const hover = columns.value[selected.value];
        if (hover) return hover.description;
        if (weekly.value) return hours.value.length ? '最高温 / 最低温' : '暂无分时预报 · 最高温 / 最低温';
        if (!hours.value.length) return '';
        const first = hours.value[start.value];
        const last = hours.value[start.value + columns.value.length - 1];
        const from = first.current ? '现在' : clockPart(first.time);
        const tomorrow = first.time.slice(0, 10) !== dateKey.value;
        const crossesMidnight = first.time.slice(0, 10) !== last.time.slice(0, 10);
        return (tomorrow ? '明天 ' : '') + from + ' – ' + (crossesMidnight ? '明天 ' : '') + clockPart(last.time) + '  ·  降水概率';
      });

      function dayLabel(value) {
        const day = parseDateKey(value);
        if (!day) return '';
        const diff = Math.round((day - parseDateKey(dateKey.value)) / 86400000);
        if (diff === 0) return '今天';
        if (diff === 1) return '明天';
        return WEEKDAYS[day.getDay()];
      }

      function shortDate(value) {
        const day = parseDateKey(value);
        return day ? (day.getMonth() + 1) + '月' + day.getDate() + '日' : '';
      }

      function changeMode(next) {
        mode.value = next;
        offset.value = 0;
        selected.value = -1;
      }

      watch(activeId, () => changeMode('hourly'));

      function page(direction) {
        selected.value = -1;
        const next = direction > 0 ? start.value + 6 : Math.floor((start.value - 1) / 6) * 6;
        offset.value = Math.max(0, Math.min(lastStart.value, next));
      }

      let lastWheelAt = 0;
      function onWheel(event) {
        if (weekly.value || !lastStart.value) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (Math.abs(delta) < 2 || Date.now() - lastWheelAt < 240) return;
        lastWheelAt = Date.now();
        page(Math.sign(delta));
      }

      async function selectRegion(id) {
        if (!id || id === activeId.value) return;
        const next = await api.selectWeatherRegion(id);
        if (next) weather.value = next;
      }

      function stepRegion(delta) {
        if (regions.value.length < 2) return;
        const index = activeIndex.value;
        const next = (index + delta + regions.value.length) % regions.value.length;
        selectRegion(regions.value[next].id);
      }

      async function refreshWeather() {
        if (refreshing.value) return;
        refreshing.value = true;
        try {
          const next = await api.refreshWeather();
          if (next) weather.value = next;
        } finally {
          clearTimeout(refreshTimer);
          refreshTimer = window.setTimeout(() => {
            refreshing.value = false;
          }, 450);
        }
      }

      function close() {
        api.closeForecast();
      }

      function onKey(event) {
        if (event.key === 'Escape') close();
      }

      onMounted(async () => {
        tickClock();
        const initial = await api.getForecast();
        if (initial) {
          Object.assign(settings, initial.settings || {});
          weather.value = initial.weather || null;
          if (initial.placement) placement.value = initial.placement;
        }
        applyTheme();
        unwatchSystem = window.MiTheme.onSystemChange(() => {
          if (settings.theme === 'system') applyTheme();
        });
        api.onSettings((next) => {
          if (!next) return;
          Object.assign(settings, next);
          applyTheme();
        });
        api.onWeatherState((next) => {
          if (next) weather.value = next;
        });
        api.onForecastState((next) => {
          if (!next) return;
          if (next.settings) Object.assign(settings, next.settings);
          if (next.weather) weather.value = next.weather;
          if (next.placement) placement.value = next.placement;
          applyTheme();
        });
        window.addEventListener('keydown', onKey);
      });

      onBeforeUnmount(() => {
        clearTimeout(refreshTimer);
        clearTimeout(clockTimer);
        if (unwatchSystem) unwatchSystem();
        window.removeEventListener('keydown', onKey);
      });

      return {
        settings, placement, active, regions, title, cardStyle, dateText, updatedText,
        sky, hero, darkSurface, currentLabel, metrics, today, icons, tips, loading, tempText, probability,
        hours, days, weekly, start, lastStart, columns, chart, selected, detail,
        changeMode, page, onWheel, stepRegion, refreshWeather, close,
      };
    },
  };

  window.MiForecastView = ForecastView;
})();
