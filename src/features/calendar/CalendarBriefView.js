// 日历简要面板：胶囊上的日期芯片展开的小卡片。
// 顶部是今天与最近的节日，下面按「今天 / 接下来」列出日程；可在卡片内快速新建日程。

(function () {
  const { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } = Vue;

  const calendar = window.MiCalendar;
  const FUTURE_LIMIT = 6;
  const REMIND_DEFAULT_MINUTES = 5;
  const REMIND_MAX_MINUTES = 1440;

  const CalendarBriefView = {
    template: `
      <div class="cb-stage" :class="placement">
        <div class="cb-card" :data-material="settings.islandMaterial" :style="cardStyle">
          <template v-if="!composeOpen">
            <header class="cb-head">
              <div class="cb-today">
                <b>{{ todayLabel }}</b>
                <span>{{ weekdayLabel }}</span>
              </div>
              <span v-if="holiday" class="cb-holiday" :class="holiday.tone" :title="holiday.sub">
                {{ holiday.text }}
              </span>
              <button
                class="cb-close"
                type="button"
                aria-label="关闭日历简要面板"
                title="关闭"
                @click="close"
              >×</button>
            </header>

            <nav class="cb-week" aria-label="未来七天">
              <button v-for="day in week" :key="day.key" type="button"
                :aria-current="day.key === today ? 'date' : null" :aria-label="day.label"
                :title="day.label" @click="openDay(day.key)">
                <span>{{ day.weekday }}</span>
                <b>{{ day.number }}</b>
                <i :class="{ marked: day.hasEvents }"></i>
              </button>
            </nav>

            <div class="cb-body">
              <section v-for="group in sections" :key="group.title" class="cb-section">
                <h3>{{ group.title }}<span>{{ group.items.length }}</span></h3>
                <ul>
                  <li v-for="item in group.items" :key="item.id" :class="{ done: item.done }">
                    <button type="button" class="cb-row" @click="openDay(item.day)" :title="titleOf(item)">
                      <span class="cb-when">
                        {{ item.day === today ? item.start || '全天' : dateOf(item.day) }}
                        <em v-if="item.day !== today">{{ item.start || '全天' }}</em>
                      </span>
                      <span class="cb-dot" :data-color="item.color" aria-hidden="true"></span>
                      <span class="cb-title">{{ titleOf(item) }}</span>
                      <span class="cb-tags" v-if="item.labels.length" :title="item.tagNames">
                        <span :data-color="item.color">{{ item.labels[0].name }}</span>
                        <small v-if="item.labels.length > 1">+{{ item.labels.length - 1 }}</small>
                      </span>
                    </button>
                  </li>
                </ul>
              </section>
              <div v-if="!sections.length" class="cb-empty">
                <span class="icon" aria-hidden="true" v-html="calendarIcon"></span>
                <b>{{ loading ? '正在读取日程' : '暂无日程' }}</b>
                <span v-if="!loading">点下方「新建日程」快速添加</span>
              </div>
            </div>

            <footer class="cb-foot">
              <button ref="addButton" type="button" class="cb-add" @click="openCompose">
                <span class="icon" aria-hidden="true" v-html="plusIcon"></span>新建日程
              </button>
              <button type="button" class="cb-open" @click="openToday">
                打开日历<span class="icon" aria-hidden="true" v-html="arrowIcon"></span>
              </button>
            </footer>
          </template>

          <section v-else class="cb-compose" aria-label="新建日程">
            <header class="cb-head">
              <div class="cb-today">
                <b>新建日程</b>
                <span>快速记录</span>
              </div>
              <button
                class="cb-close"
                type="button"
                aria-label="关闭日历简要面板"
                title="关闭"
                @click="close"
              >×</button>
            </header>

            <form class="cb-form" novalidate autocomplete="off" @submit.prevent="save">
              <label class="cb-field">
                <span class="cb-label">内容</span>
                <input
                  ref="titleInput"
                  v-model="form.title"
                  class="cb-input cb-title-input"
                  type="text"
                  maxlength="120"
                  placeholder="要做什么？"
                  autocomplete="off"
                  @input="clearFormError"
                />
              </label>

              <div class="cb-field">
                <span class="cb-label">时间</span>
                <div class="cb-when-row">
                  <div class="cb-date-step" role="group" aria-label="选择日期">
                    <button
                      type="button"
                      class="cb-step"
                      aria-label="前一天"
                      title="前一天"
                      :disabled="!canStepPrev"
                      @click="stepDay(-1)"
                    >‹</button>
                    <span class="cb-date-value" aria-live="polite">
                      <b>{{ dayTitle }}</b><span>{{ dayDateText }}</span>
                    </span>
                    <button
                      type="button"
                      class="cb-step"
                      aria-label="后一天"
                      title="后一天"
                      @click="stepDay(1)"
                    >›</button>
                  </div>
                  <input
                    ref="timeInput"
                    v-model="form.start"
                    class="cb-input cb-time"
                    type="time"
                    aria-label="开始时间"
                    @input="clearFormError"
                  />
                </div>
              </div>

              <div class="cb-remind-row">
                <button
                  type="button"
                  class="cb-switch-btn"
                  role="switch"
                  :aria-checked="form.remind ? 'true' : 'false'"
                  @click="toggleRemind"
                >
                  <span class="cb-switch" :class="{ on: form.remind }" aria-hidden="true"></span>
                  <span>提醒</span>
                </button>
                <div v-if="form.remind" class="cb-lead-row">
                  <span>提前</span>
                  <input
                    ref="leadInput"
                    v-model="form.remindBefore"
                    class="cb-input cb-lead-input"
                    type="number"
                    min="0"
                    max="1440"
                    step="1"
                    inputmode="numeric"
                    aria-label="提前提醒分钟数，默认 5 分钟"
                    title="提前多少分钟提醒，默认 5 分钟"
                    @input="clearFormError"
                  />
                  <span>分钟</span>
                </div>
                <span v-else class="cb-remind-off">不提醒</span>
              </div>

              <p class="cb-form-hint" :class="{ error: formError }" role="status" aria-live="polite">
                {{ formError || '保存后会出现在日程列表中' }}
              </p>

              <div class="cb-form-actions">
                <button type="button" class="cb-btn cb-btn-ghost" :disabled="saving" @click="closeCompose">取消</button>
                <button type="submit" class="cb-btn cb-btn-primary" :disabled="saving">
                  {{ saving ? '保存中…' : '添加日程' }}
                </button>
              </div>
            </form>
          </section>

          <p class="cb-toast" :class="{ show: savedNotice }" role="status" aria-live="polite">{{ savedNotice }}</p>
        </div>
      </div>
    `,
    setup() {
      const api = window.mimoon;
      const today = ref('');
      const tags = ref([]);
      const events = ref([]);
      const placement = ref('below');
      const settings = ref({});
      const loading = ref(true);
      const composeOpen = ref(false);
      const saving = ref(false);
      const formError = ref('');
      const savedNotice = ref('');
      const titleInput = ref(null);
      const timeInput = ref(null);
      const leadInput = ref(null);
      const addButton = ref(null);
      const form = reactive({
        title: '',
        day: '',
        start: '',
        remind: true,
        remindBefore: String(REMIND_DEFAULT_MINUTES),
      });
      let noticeTimer = null;

      function apply(payload) {
        if (!payload) return;
        today.value = String(payload.today || '');
        tags.value = Array.isArray(payload.tags) ? payload.tags : [];
        events.value = Array.isArray(payload.events) ? payload.events : [];
        placement.value = payload.placement === 'above' ? 'above' : 'below';
        if (payload.settings) settings.value = payload.settings;
        loading.value = false;
      }

      const resolvedTheme = computed(() => {
        const theme = settings.value.theme || 'light';
        return window.MiTheme ? window.MiTheme.resolve(theme) : 'light';
      });

      const palette = computed(() => {
        const theme = resolvedTheme.value;
        if (window.MiBallColors) {
          return window.MiBallColors.get(settings.value.ballColor || 'white', theme, settings.value.ballMaterial);
        }
        return theme === 'dark'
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

      const ink = computed(() => {
        const foreground = settings.value.eyeColor || '#1b1b22';
        if (!window.MiColor) return foreground;
        return window.MiColor.ensureContrast(foreground, palette.value.base, 4.5);
      });

      // 乳白、雾灰与玻璃材质始终是浅色卡面，墨夜固定深色；跟随小球时才按主题明暗切换原生控件配色。
      const surfaceScheme = computed(() => {
        const material = settings.value.islandMaterial;
        if (material === 'ink') return 'dark';
        if (material === 'milk' || material === 'ash' || material === 'glass') return 'light';
        return resolvedTheme.value === 'dark' ? 'dark' : 'light';
      });

      const cardStyle = computed(() => ({
        '--cb-top': palette.value.top,
        '--cb-mid': palette.value.mid,
        '--cb-bottom': palette.value.bottom,
        '--cb-rim': palette.value.rim,
        '--cb-ink': ink.value,
        colorScheme: surfaceScheme.value,
      }));

      const calendarIcon = window.HeroIcons?.calendar || '';
      const arrowIcon = window.HeroIcons?.arrowRight || '';
      const plusIcon = window.HeroIcons?.plus || '';
      const todayLabel = computed(() => dayText(today.value) || '今天');
      const weekdayLabel = computed(() => today.value ? calendar.weekdayLabel(today.value) : '');

      // 主进程只下发今天起的日程，七日栏从今天开始，标记不受列表显示条数限制。
      const week = computed(() => {
        if (!today.value) return [];
        const days = new Set(events.value.map((item) => item.day));
        return Array.from({ length: 7 }, (_, index) => {
          const key = calendar.addDays(today.value, index);
          const date = calendar.parseKey(key);
          const hasEvents = days.has(key);
          return {
            key,
            weekday: calendar.WEEKDAY_SHORT[date.getDay()],
            number: index > 0 && date.getDate() === 1 ? (date.getMonth() + 1) + '/1' : date.getDate(),
            hasEvents,
            label: dayText(key) + ' ' + calendar.weekdayLabel(key) + (hasEvents ? '，有日程' : ''),
          };
        });
      });

      // 最近的节日：假期进行中显示第几天，否则显示倒计时。
      const holiday = computed(() => {
        if (!window.MiHolidays || !today.value) return null;
        const info = window.MiHolidays.nextHoliday(today.value);
        if (!info) return null;
        if (info.state === 'during') {
          return {
            tone: 'during',
            text: `${info.name} · 假期第 ${info.dayIndex} 天`,
            sub: `共 ${info.totalDays} 天`,
          };
        }
        if (info.state === 'upcoming') {
          return {
            tone: 'upcoming',
            text: `距${info.name}还有 ${info.daysUntil} 天`,
            sub: dayText(info.start),
          };
        }
        return { tone: 'unknown', text: '节日数据未覆盖今年', sub: '' };
      });

      const sections = computed(() => {
        const groups = [
          { title: '今天', items: events.value.filter((item) => item.day === today.value) },
          { title: '接下来', items: events.value.filter((item) => item.day > today.value).slice(0, FUTURE_LIMIT) },
        ];
        // 日程已按日期和起始时间排序，时间轴与标签使用相同的颜色。
        return groups.filter((group) => group.items.length).map((group) => ({
          title: group.title,
          items: group.items.map((item) => {
            const labels = tagsOf(item);
            return { ...item, labels, color: labels[0]?.color, tagNames: labels.map((tag) => tag.name).join('、') };
          }),
        }));
      });

      const canStepPrev = computed(() => !today.value || !form.day || form.day > today.value);
      const dayTitle = computed(() => {
        if (!form.day) return '';
        if (today.value && calendar.daysBetween(today.value, form.day) === 0) return '今天';
        if (today.value && calendar.daysBetween(today.value, form.day) === 1) return '明天';
        if (today.value && calendar.daysBetween(today.value, form.day) === 2) return '后天';
        return calendar.weekdayLabel(form.day) || dayText(form.day);
      });
      const dayDateText = computed(() => {
        const date = form.day ? calendar.parseKey(form.day) : null;
        return date ? `${date.getMonth() + 1}/${date.getDate()}` : '';
      });

      function pad2(value) {
        return String(value).padStart(2, '0');
      }

      function localDayKey(date) {
        return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
      }

      // 默认排到下一个半小时（严格晚于当前时间），避免打开表单时默认时间已经过去。
      function defaultSlot() {
        const base = today.value || localDayKey(new Date());
        const now = new Date();
        const next = Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30;
        if (next >= 24 * 60) {
          const tomorrow = calendar && typeof calendar.addDays === 'function' ? calendar.addDays(base, 1) : base;
          return { day: tomorrow, start: '00:00' };
        }
        return { day: base, start: `${pad2(Math.floor(next / 60))}:${pad2(next % 60)}` };
      }

      function focusEl(target) {
        if (!target) return;
        nextTick(() => {
          // 表单刚切换时 ref 尚未指向新渲染的元素，等视图更新后再读取并聚焦。
          const element = target.value;
          if (element && typeof element.focus === 'function') element.focus();
        });
      }

      function clearFormError() {
        if (formError.value) formError.value = '';
      }

      function fail(message, target) {
        formError.value = message;
        focusEl(target);
        return false;
      }

      function clearNotice() {
        if (noticeTimer) {
          clearTimeout(noticeTimer);
          noticeTimer = null;
        }
        savedNotice.value = '';
      }

      function showSavedNotice() {
        if (noticeTimer) clearTimeout(noticeTimer);
        savedNotice.value = '已添加到日程';
        noticeTimer = setTimeout(() => {
          noticeTimer = null;
          savedNotice.value = '';
        }, 2000);
      }

      function dayText(dayKey) {
        const date = calendar.parseKey(dayKey);
        return date ? `${date.getMonth() + 1}月${date.getDate()}日` : '';
      }

      function dateOf(dayKey) {
        if (calendar.daysBetween(today.value, dayKey) === 1) return '明天';
        const date = calendar.parseKey(dayKey);
        return date ? `${date.getMonth() + 1}/${date.getDate()} ${calendar.weekdayLabel(dayKey)}` : '';
      }

      function titleOf(item) {
        const title = String((item && item.title) || '').trim();
        return title || '（无标题）';
      }

      function tagsOf(item) {
        const ids = Array.isArray(item && item.tags) ? item.tags : [];
        if (!ids.length) return [];
        return tags.value.filter((tag) => ids.includes(tag.id));
      }

      function openDay(day) {
        if (window.mimoon && window.mimoon.openCalendar) window.mimoon.openCalendar(day || today.value);
        close();
      }

      function openToday() {
        openDay(today.value);
      }

      function resetCompose() {
        composeOpen.value = false;
        formError.value = '';
      }

      function openCompose() {
        if (saving.value) return;
        const slot = defaultSlot();
        form.title = '';
        form.day = slot.day;
        form.start = slot.start;
        form.remind = true;
        form.remindBefore = String(REMIND_DEFAULT_MINUTES);
        formError.value = '';
        clearNotice();
        composeOpen.value = true;
        focusEl(titleInput);
      }

      function closeCompose() {
        if (saving.value) return;
        resetCompose();
        focusEl(addButton);
      }

      function toggleRemind() {
        form.remind = !form.remind;
        if (form.remind && !String(form.remindBefore ?? '').trim()) {
          form.remindBefore = String(REMIND_DEFAULT_MINUTES);
        }
        clearFormError();
      }

      function stepDay(delta) {
        if (saving.value) return;
        const base = form.day || defaultSlot().day;
        let next = calendar.addDays(base, delta);
        if (today.value && next < today.value) next = today.value;
        form.day = next;
        clearFormError();
      }

      function saveErrorText(code) {
        if (code === 'invalid') return '请检查日程内容、时间或提醒设置';
        if (code === 'store') return '保存失败，请稍后重试';
        return '保存失败，请重试';
      }

      async function save() {
        if (saving.value) return;
        const title = String(form.title || '').trim();
        if (!title) return fail('请填写日程内容', titleInput);
        const day = String(form.day || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (calendar.isValidKey && !calendar.isValidKey(day))) {
          return fail('请选择有效的日期');
        }
        if (today.value && day < today.value) return fail('请选择今天或之后的日期');
        const start = String(form.start || '').trim();
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) return fail('请选择开始时间', timeInput);
        let remindBeforeMinutes = null;
        if (form.remind) {
          const raw = String(form.remindBefore ?? '').trim();
          const minutes = Number(raw);
          if (!raw || !Number.isInteger(minutes) || minutes < 0 || minutes > REMIND_MAX_MINUTES) {
            return fail(`提醒时间需为 0–${REMIND_MAX_MINUTES} 的整数分钟`, leadInput);
          }
          remindBeforeMinutes = minutes;
        }
        if (!api || typeof api.saveCalendarBriefEntry !== 'function') {
          formError.value = '当前版本暂不支持快速新建日程';
          return;
        }
        saving.value = true;
        formError.value = '';
        try {
          const result = await api.saveCalendarBriefEntry({
            day,
            title,
            start,
            remindBeforeMinutes,
          });
          if (result && result.ok) {
            composeOpen.value = false;
            formError.value = '';
            showSavedNotice();
            focusEl(addButton);
            return;
          }
          formError.value = saveErrorText(result && result.error);
        } catch (error) {
          formError.value = '保存失败，请重试';
        } finally {
          saving.value = false;
        }
      }

      function close() {
        if (api.closeCalendarBrief) api.closeCalendarBrief();
        resetCompose();
        clearNotice();
      }

      function onKeydown(event) {
        if (event.key !== 'Escape') return;
        if (composeOpen.value) {
          if (saving.value) return;
          event.preventDefault();
          closeCompose();
          return;
        }
        close();
      }

      function onWindowBlur() {
        if (saving.value) return;
        resetCompose();
        clearNotice();
      }

      onMounted(async () => {
        window.addEventListener('keydown', onKeydown);
        window.addEventListener('blur', onWindowBlur);
        if (api.onCalendarBriefState) api.onCalendarBriefState((next) => apply(next));
        try {
          apply(await api.getCalendarBrief());
        } catch (error) {
          loading.value = false;
        }
      });

      onBeforeUnmount(() => {
        window.removeEventListener('keydown', onKeydown);
        window.removeEventListener('blur', onWindowBlur);
        clearNotice();
      });

      return {
        today,
        placement,
        settings,
        cardStyle,
        calendarIcon,
        arrowIcon,
        plusIcon,
        todayLabel,
        weekdayLabel,
        holiday,
        week,
        sections,
        loading,
        composeOpen,
        saving,
        formError,
        savedNotice,
        form,
        titleInput,
        timeInput,
        leadInput,
        addButton,
        canStepPrev,
        dayTitle,
        dayDateText,
        dateOf,
        titleOf,
        openDay,
        openToday,
        openCompose,
        closeCompose,
        toggleRemind,
        stepDay,
        clearFormError,
        save,
        close,
      };
    },
  };

  window.MiCalendarBriefView = CalendarBriefView;
})();
