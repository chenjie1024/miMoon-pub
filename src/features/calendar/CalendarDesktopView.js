// 桌面日历小窗：只有月历，点日期打开完整日历，右上角可置顶 / 穿透 / 关闭。

(function () {
  const { ref, reactive, computed, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;
  const icons = window.HeroIcons;
  const calendar = window.MiCalendar;
  const holidays = window.MiHolidays;

  // 读取图标；缺图标时返回空串，避免模板报错。
  function icon(name) {
    return (icons && icons[name]) || '';
  }

  const CalendarDesktopView = {
    template: `
      <div class="cd" :class="{ 'is-through': desktop.clickThrough }">
        <header class="cd-head">
          <div class="cd-head-left">
            <button class="cd-nav" type="button" aria-label="上个月" title="上个月" @click="shift(-1)">
              <span class="icon" v-html="icon('arrowLeft')"></span>
            </button>
            <span class="cd-title">{{ monthLabel }}</span>
            <button class="cd-nav" type="button" aria-label="下个月" title="下个月" @click="shift(1)">
              <span class="icon" v-html="icon('arrowRight')"></span>
            </button>
          </div>
          <span class="cd-tools">
            <button
              class="cd-tool"
              type="button"
              :class="{ on: desktop.alwaysOnTop }"
              :title="desktop.alwaysOnTop ? '取消置顶' : '置顶显示'"
              :aria-label="desktop.alwaysOnTop ? '取消置顶' : '置顶显示'"
              :aria-pressed="desktop.alwaysOnTop"
              @click="togglePin"
            ><span class="icon" v-html="icon('pin')"></span></button>
            <button
              class="cd-tool"
              type="button"
              :class="{ on: desktop.clickThrough }"
              :title="desktop.clickThrough ? '取消鼠标穿透' : '开启鼠标穿透'"
              :aria-label="desktop.clickThrough ? '取消鼠标穿透' : '开启鼠标穿透'"
              :aria-pressed="desktop.clickThrough"
              @click="toggleThrough"
            ><span class="icon" v-html="icon('cursor')"></span></button>
            <button class="cd-tool close" type="button" title="关闭桌面日历" aria-label="关闭桌面日历" @click="closeWindow">
              <span class="icon" v-html="icon('close')"></span>
            </button>
          </span>
        </header>

        <div class="cd-weekdays">
          <span v-for="(label, index) in weekdayHeaders" :key="'week-' + index">{{ label }}</span>
        </div>

        <div class="cd-grid">
          <button
            v-for="cell in gridCells"
            :key="cell.key"
            type="button"
            class="cd-cell"
            :class="{
              'is-outside': !cell.inMonth,
              'is-today': cell.key === today,
              'is-holiday': cell.holidayType === 'holiday',
              'is-makeup': cell.holidayType === 'work',
            }"
            :title="cell.label"
            @click="openDay(cell.key)"
          >
            <span class="cd-daynum">{{ cell.day }}</span>
            <span class="cd-marks">
              <i v-if="cell.record" class="cd-mark record"></i>
              <i v-if="cell.task" class="cd-mark task"></i>
            </span>
          </button>
        </div>

        <footer class="cd-foot">
          <span>{{ footerHint }}</span>
          <em>{{ todayLabel }}</em>
        </footer>
      </div>
    `,
    setup() {
      const entries = ref([]);
      const tasks = ref([]);
      const weekStart = ref(1);
      const desktop = reactive({ alwaysOnTop: true, clickThrough: false });
      const today = ref(calendar ? calendar.todayKey() : '');
      const cursor = reactive({
        year: Number(today.value.slice(0, 4)) || new Date().getFullYear(),
        month: Number(today.value.slice(5, 7)) || new Date().getMonth() + 1,
      });
      let todayTimer = 0;

      const calendarApi = calendar || {
        todayKey: () => '',
        monthGrid: () => [],
        weekdayHeaders: () => [],
        formatMonth: () => '',
        formatDay: () => '',
        weekdayLabel: () => '',
        shiftMonth: (year, month) => ({ year, month }),
        groupByDay: () => new Map(),
      };

      const byDay = computed(() => calendarApi.groupByDay(entries.value));
      const tasksByDay = computed(() => {
        const map = new Map();
        for (const task of tasks.value) {
          const due = String((task && task.due) || '');
          if (!due) continue;
          map.set(due, true);
        }
        return map;
      });

      const monthLabel = computed(() => calendarApi.formatMonth(cursor.year, cursor.month));
      const weekdayHeaders = computed(() => calendarApi.weekdayHeaders(weekStart.value));
      const todayLabel = computed(
        () => `${calendarApi.formatDay(today.value)} ${calendarApi.weekdayLabel(today.value)}`
      );
      const footerHint = computed(() =>
        desktop.clickThrough ? '穿透中：右上角可恢复操作' : '点日期打开完整日历'
      );

      // 格子只保留最小信息：节假日底色、今天、有记录 / 有任务的圆点。
      const gridCells = computed(() => {
        const cells = calendarApi.monthGrid(cursor.year, cursor.month, weekStart.value);
        return cells.map((cell) => {
          const bucket = byDay.value.get(cell.key);
          const record = Boolean(bucket && (bucket.diary || bucket.events.length));
          const task = Boolean(tasksByDay.value.get(cell.key));
          const holiday = holidays ? holidays.holidayOf(cell.key) : null;
          let label = cell.key;
          if (holiday) {
            label = holiday.isHoliday
              ? `${holiday.name} · 第 ${holiday.dayIndex} 天 / 共 ${holiday.totalDays} 天`
              : '调休上班日';
          }
          return {
            ...cell,
            record,
            task,
            label,
            holidayType: holiday ? (holiday.isHoliday ? 'holiday' : 'work') : '',
          };
        });
      });

      // 把主进程数据灌回本地状态。
      function applySnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return;
        entries.value = Array.isArray(snapshot.entries) ? snapshot.entries : [];
        tasks.value = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
        const settings = snapshot.settings || {};
        weekStart.value = Number(settings.weekStart) === 0 ? 0 : 1;
        const windowSettings = settings.desktop || {};
        desktop.alwaysOnTop = windowSettings.alwaysOnTop !== false;
        desktop.clickThrough = Boolean(windowSettings.clickThrough);
      }

      async function load() {
        try {
          if (api && api.getCalendar) applySnapshot(await api.getCalendar());
        } catch (error) {
          console.error('读取桌面日历失败', error);
        }
      }

      function shift(delta) {
        const next = calendarApi.shiftMonth(cursor.year, cursor.month, delta);
        cursor.year = next.year;
        cursor.month = next.month;
      }

      // 点日期：打开完整日历并定位到这一天。
      function openDay(key) {
        if (!key) return;
        if (api && api.openCalendar) api.openCalendar(key);
      }

      // 置顶开关；主进程应用后返回最新偏好。
      async function togglePin() {
        const next = !desktop.alwaysOnTop;
        const saved = await api.patchCalendarDesktop({ alwaysOnTop: next });
        desktop.alwaysOnTop = saved && 'alwaysOnTop' in saved ? Boolean(saved.alwaysOnTop) : next;
      }

      // 穿透开关；开启后只剩右上角热区可点。
      async function toggleThrough() {
        const next = !desktop.clickThrough;
        const saved = await api.patchCalendarDesktop({ clickThrough: next });
        desktop.clickThrough = saved && 'clickThrough' in saved ? Boolean(saved.clickThrough) : next;
      }

      function closeWindow() {
        if (api && api.closeCalendarDesktop) api.closeCalendarDesktop();
      }

      onMounted(async () => {
        await load();
        if (api && api.onCalendarDataChanged) api.onCalendarDataChanged(() => load());
        // 跨天时更新「今天」高亮与底部日期。
        todayTimer = setInterval(() => {
          const next = calendarApi.todayKey();
          if (next !== today.value) today.value = next;
        }, 60000);
      });

      onBeforeUnmount(() => {
        clearInterval(todayTimer);
      });

      return {
        entries,
        desktop,
        today,
        monthLabel,
        weekdayHeaders,
        todayLabel,
        footerHint,
        gridCells,
        icon,
        shift,
        openDay,
        togglePin,
        toggleThrough,
        closeWindow,
      };
    },
  };

  window.MiCalendarDesktopView = CalendarDesktopView;
})();
