// miMoon 日历：月历视图、按需写日记、日程与标签统计。

(function () {
  const { ref, reactive, computed, watch, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;
  const icons = window.HeroIcons;
  const calendar = window.MiCalendar;
  const holidays = window.MiHolidays;

  const TAG_COLORS = ['violet', 'blue', 'green', 'amber', 'rose', 'teal'];
  const TAG_COLOR_LABEL = {
    violet: '紫',
    blue: '蓝',
    green: '绿',
    amber: '琥珀',
    rose: '玫红',
    teal: '青',
  };
  const SAVE_DELAY = 700;

  // 读取图标；缺图标时返回空字符串，避免模板报错。
  function icon(name) {
    return (icons && icons[name]) || '';
  }

  // 检测 IPC 是否可用；读取失败时界面走空态而不是白屏。
  function readCalendar() {
    return api && api.getCalendar ? api.getCalendar() : Promise.resolve(null);
  }

  const CalendarView = {
    template: `
      <div class="cal">
        <header class="cal-titlebar">
          <div class="cal-brand">
            <img class="cal-mark" src="electron/assets/icon.png" alt="" />
            <span class="cal-brand-name">miMoon</span>
            <span class="cal-brand-divider"></span>
            <span class="cal-brand-page">日历</span>
          </div>

          <nav class="cal-tabs" :data-tab="tab" aria-label="日历页面">
            <button
              type="button"
              :class="{ active: tab === 'calendar' }"
              :aria-current="tab === 'calendar' ? 'page' : null"
              @click="switchTab('calendar')"
            >
              <span class="icon" v-html="icon('calendar')"></span>
              <span>日历</span>
            </button>
            <button
              type="button"
              :class="{ active: tab === 'stats' }"
              :aria-current="tab === 'stats' ? 'page' : null"
              @click="switchTab('stats')"
            >
              <span class="icon" v-html="icon('barsArrowDown')"></span>
              <span>统计</span>
            </button>
            <button
              type="button"
              :class="{ active: tab === 'settings' }"
              :aria-current="tab === 'settings' ? 'page' : null"
              @click="switchTab('settings')"
            >
              <span class="icon" v-html="icon('settings')"></span>
              <span>设置</span>
            </button>
            <span class="cal-tabs-glider" aria-hidden="true"></span>
          </nav>

          <div class="cal-window-actions">
            <button class="cal-win-btn" type="button" aria-label="最小化" title="最小化" @click="minimizeWindow">
              <span class="icon" v-html="icon('windowMin')"></span>
            </button>
            <button
              class="cal-win-btn"
              type="button"
              :aria-label="maximized ? '还原' : '最大化'"
              :title="maximized ? '还原' : '最大化'"
              @click="toggleMaximize"
            >
              <span class="cal-max-glyph" aria-hidden="true">
                <svg v-if="!maximized" viewBox="0 0 448 512" xmlns="http://www.w3.org/2000/svg">
                  <path d="M32 32C14.3 32 0 46.3 0 64v96c0 17.7 14.3 32 32 32s32-14.3 32-32V96h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H32zM64 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H64V352zM320 32c-17.7 0-32 14.3-32 32s14.3 32 32 32h64v64c0 17.7 14.3 32 32 32s32-14.3 32-32V64c0-17.7-14.3-32-32-32H320zM448 352c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H320c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V352z"></path>
                </svg>
                <svg v-else viewBox="0 0 448 512" xmlns="http://www.w3.org/2000/svg">
                  <path d="M160 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v64H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h96c17.7 0 32-14.3 32-32V64zM32 320c-17.7 0-32 14.3-32 32s14.3 32 32 32H96v64c0 17.7 14.3 32 32 32s32-14.3 32-32V352c0-17.7-14.3-32-32-32H32zM352 64c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32h96c17.7 0 32-14.3 32-32s-14.3-32-32-32H352V64zM320 320c0-17.7-14.3-32-32-32s-32 14.3-32 32v96c0 17.7 14.3 32 32 32s32-14.3 32-32V384h64c17.7 0 32-14.3 32-32s-14.3-32-32-32H320z"></path>
                </svg>
              </span>
            </button>
            <button class="cal-win-btn close" type="button" aria-label="关闭" title="关闭" @click="closeWindow">
              <span class="icon" v-html="icon('close')"></span>
            </button>
          </div>
        </header>

        <main class="cal-main">
          <div v-if="loading" class="cal-loading">
            <span class="cal-spinner" aria-hidden="true"></span>
            正在读取本地日历…
          </div>

          <template v-else>
            <section v-if="tab === 'calendar'" class="cal-page">
              <div class="cal-toolbar">
                <div class="cal-month-nav">
                  <b>{{ monthLabel }}</b>
                  <button type="button" aria-label="上个月" title="上个月" @click="shiftMonthView(-1)">
                    <span class="icon" v-html="icon('arrowLeft')"></span>
                  </button>
                  <button type="button" aria-label="下个月" title="下个月" @click="shiftMonthView(1)">
                    <span class="icon" v-html="icon('arrowRight')"></span>
                  </button>
                  <button type="button" class="cal-btn ghost" @click="goToday">回到今天</button>
                </div>

                <div v-if="countdownItems.length || missingHolidayYear" class="cal-countdown">
                  <span
                    v-for="item in countdownItems"
                    :key="'count-' + item.id"
                    class="cal-count"
                    :class="'tone-' + item.tone"
                  >
                    <i class="cal-count-dot" :data-tone="item.tone"></i>
                    <span class="cal-count-label">{{ item.label }}</span>
                    <b v-if="item.value">{{ item.value }}</b>
                    <em v-if="item.detail" class="cal-count-date">{{ item.detail }}</em>
                  </span>
                  <span v-if="missingHolidayYear" class="cal-count tone-muted">
                    节假日数据未覆盖 {{ missingHolidayYear }} 年
                  </span>
                </div>
              </div>

              <div class="cal-body">
                <div class="cal-grid-wrap">
                  <div class="cal-filter" v-if="tags.length">
                    <span class="cal-filter-label">标签筛选</span>
                    <button
                      v-for="tag in tags"
                      :key="'filter-' + tag.id"
                      type="button"
                      class="cal-chip"
                      :class="{ on: filterTags.includes(tag.id) }"
                      :aria-pressed="filterTags.includes(tag.id)"
                      @click="toggleFilter(tag.id)"
                    >
                      <i class="cal-dot" :data-color="tag.color"></i>
                      {{ tag.name }}
                    </button>
                    <button
                      v-if="filterTags.length"
                      type="button"
                      class="cal-filter-clear"
                      @click="clearFilter"
                    >清空</button>
                  </div>
                  <div class="cal-weekdays">
                    <span v-for="(label, index) in weekdayHeaders" :key="'week-' + index">{{ label }}</span>
                  </div>
                  <div class="cal-grid">
                    <button
                      v-for="cell in gridCells"
                      :key="cell.key"
                      type="button"
                      class="cal-cell"
                      :class="{
                        'is-outside': !cell.inMonth,
                        'is-today': cell.key === today,
                        'is-selected': cell.key === selectedDay,
                        'is-dimmed': filterTags.length && !cell.matched,
                        'is-hit': filterTags.length && cell.matched,
                        'is-weekend': cell.weekday === 0 || cell.weekday === 6,
                        'is-holiday': cell.holidayType === 'holiday',
                        'is-makeup': cell.holidayType === 'work',
                      }"
                      :aria-pressed="cell.key === selectedDay"
                      :aria-current="cell.key === today ? 'date' : null"
                      :title="cell.holidayName || ''"
                      @click="selectDay(cell.key)"
                    >
                      <span class="cal-cell-head">
                        <span class="cal-daynum">{{ cell.day }}</span>
                        <span class="cal-cell-flags">
                          <span
                            v-if="cell.holidayType"
                            class="cal-holiday-badge"
                            :class="cell.holidayType"
                          >{{ cell.holidayType === 'holiday' ? '休' : '班' }}</span>
                          <span
                            v-if="cell.payday"
                            class="cal-payday-badge"
                            title="发薪日"
                            aria-label="发薪日"
                          ><span class="icon" v-html="icon('badgeDollarSign')"></span></span>
                          <span v-if="cell.diary" class="cal-diary-flag" title="这天有日记"></span>
                        </span>
                      </span>
                      <span class="cal-cell-foot">
                        <span class="cal-cell-dots">
                          <i
                            v-for="tag in cell.tags"
                            :key="cell.key + '-' + tag.id"
                            class="cal-dot"
                            :data-color="tag.color"
                          ></i>
                        </span>
                        <span class="cal-cell-meta">
                          <em v-if="cell.eventCount" class="cal-event-count">{{ cell.eventCount }} 项</em>
                          <i
                            v-if="cell.taskCount"
                            class="cal-task-flag"
                            :title="cell.taskCount + ' 个工作台任务到期'"
                          ></i>
                        </span>
                      </span>
                    </button>
                  </div>
                </div>

                <aside class="cal-day" :key="selectedDay">
                  <header class="cal-day-head">
                    <div>
                      <span class="cal-day-week">{{ selectedDay === today ? '今天 · ' : '' }}{{ selectedWeekday }}</span>
                      <h2>{{ selectedLabel }}</h2>
                      <span
                        v-if="selectedDayHoliday"
                        class="cal-day-holiday"
                        :class="'tone-' + selectedDayHoliday.tone"
                      >{{ selectedDayHoliday.text }}</span>
                    </div>
                    <svg class="cal-horizon" viewBox="0 0 200 90" fill="none" aria-hidden="true">
                      <circle cx="147" cy="33" r="21" fill="#ffcc85"/>
                      <path d="M0 90 Q68 77 105 49 T200 35 V90Z" fill="#b8abff"/>
                      <path d="M31 90 Q83 51 130 59 T200 48 V90Z" fill="#9486ef"/>
                      <path d="M72 90 Q118 84 147 72 T200 65 V90Z" fill="#6960cc"/>
                      <path d="M92 17v10m-5-5h10m81-12v6m-3-3h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
                    </svg>
                  </header>

                  <section class="cal-events">
                    <header class="cal-section-head">
                      <b>日程</b>
                      <span class="cal-events-meta">{{ dayEvents.length ? dayEvents.length + ' 项' : '无' }}</span>
                      <button
                        v-if="!eventForm"
                        type="button"
                        class="cal-btn primary"
                        @click="openEventForm()"
                      >
                        <span class="icon" v-html="icon('plus')"></span>记日程
                      </button>
                    </header>

                    <form v-if="eventForm" :inert="eventForm.saving" class="cal-event-form" @submit.prevent="saveEvent" @keydown.esc.prevent="closeEventForm">
                      <input
                        ref="eventTitleInput"
                        v-model="eventForm.title"
                        class="cal-input"
                        type="text"
                        maxlength="120"
                        placeholder="要做什么？"
                      />
                      <div class="cal-time-row">
                        <input v-model="eventForm.start" class="cal-input cal-time" type="time" />
                        <span>至</span>
                        <input v-model="eventForm.end" class="cal-input cal-time" type="time" />
                        <span class="cal-time-hint">可留空</span>
                      </div>
                      <div class="cal-tag-row">
                        <button
                          v-for="tag in tags"
                          :key="'event-' + tag.id"
                          type="button"
                          class="cal-chip"
                          :class="{ on: eventForm.tags.includes(tag.id) }"
                          :aria-pressed="eventForm.tags.includes(tag.id)"
                          @click="toggleEventTag(tag.id)"
                        >
                          <i class="cal-dot" :data-color="tag.color"></i>
                          {{ tag.name }}
                        </button>
                      </div>
                      <p v-if="eventForm.error" class="cal-form-error">{{ eventForm.error }}</p>
                      <footer class="cal-form-foot">
                        <button type="button" class="cal-btn ghost" @click="closeEventForm">取消</button>
                        <button type="submit" class="cal-btn primary" :disabled="eventForm.saving">
                          {{ eventForm.id ? '保存修改' : '添加日程' }}
                        </button>
                      </footer>
                    </form>

                    <ul v-if="dayEvents.length" class="cal-event-list">
                      <li v-for="item in dayEvents" :key="item.id" class="cal-event" :class="{ done: item.done }">
                        <button
                          type="button"
                          class="cal-check"
                          :class="{ on: item.done }"
                          :aria-pressed="item.done"
                          :aria-label="item.done ? '标记为未完成' : '标记为已完成'"
                          @click="toggleEventDone(item)"
                        >
                          <span class="icon" v-html="icon('check')"></span>
                        </button>
                        <div class="cal-event-main">
                          <button type="button" class="cal-event-title" @click="openEventForm(item)" :disabled="eventForm?.saving">{{ item.title || '（无标题）' }}</button>
                          <span class="cal-event-time">
                            {{ item.start || '全天' }}<template v-if="item.end"> – {{ item.end }}</template>
                          </span>
                          <span class="cal-cell-dots">
                            <i
                              v-for="tag in tagsOf(item)"
                              :key="item.id + '-' + tag.id"
                              class="cal-dot"
                              :data-color="tag.color"
                              :title="tag.name"
                            ></i>
                          </span>
                        </div>
                        <button
                          type="button"
                          class="cal-icon-btn"
                          :class="{ danger: confirming === item.id }"
                          :title="confirming === item.id ? '再点一次删除' : '删除日程'"
                          :aria-label="confirming === item.id ? '再点一次删除' : '删除日程'"
                          @click="requestDeleteEvent(item)"
                        >
                          <span class="icon" v-html="icon('trash')"></span>
                        </button>
                      </li>
                    </ul>
                    <p v-else-if="!eventForm" class="cal-empty-hint">这一天还没有安排。</p>
                  </section>

                  <div v-if="!dayDiary" class="cal-day-empty">
                    <button type="button" class="cal-btn ghost" @click="createDiary">
                      <span class="icon" v-html="icon('note')"></span>写日记
                    </button>
                  </div>

                  <section v-else class="cal-diary">
                    <header class="cal-section-head">
                      <b>日记</b>
                      <span class="cal-diary-state">{{ diaryStateText }}</span>
                      <button
                        type="button"
                        class="cal-icon-btn"
                        :class="{ danger: confirming === dayDiary.id }"
                        :title="confirming === dayDiary.id ? '再点一次删除' : '删除日记'"
                        :aria-label="confirming === dayDiary.id ? '再点一次删除' : '删除日记'"
                        @click="requestDeleteDiary"
                      >
                        <span class="icon" v-html="icon('trash')"></span>
                      </button>
                    </header>
                    <textarea
                      ref="diaryInput"
                      v-model="diaryDraft.body"
                      class="cal-diary-input"
                      maxlength="20000"
                      placeholder="今天做了什么？工作、心情、流水账都可以…"
                      @input="scheduleDiarySave"
                      @blur="flushDiary(true)"
                    ></textarea>
                    <div class="cal-tag-row">
                      <button
                        v-for="tag in tags"
                        :key="'diary-' + tag.id"
                        type="button"
                        class="cal-chip"
                        :class="{ on: diaryDraft.tags.includes(tag.id) }"
                        :aria-pressed="diaryDraft.tags.includes(tag.id)"
                        @click="toggleDiaryTag(tag.id)"
                      >
                        <i class="cal-dot" :data-color="tag.color"></i>
                        {{ tag.name }}
                      </button>
                      <button type="button" class="cal-link" @click="switchTab('stats')">管理标签</button>
                    </div>
                  </section>

                  <section v-if="settings.showTaskDue && dayTasks.length" class="cal-tasks">
                    <header class="cal-section-head">
                      <b>工作台任务</b>
                      <span class="cal-events-meta">{{ dayTasks.length }} 项到期</span>
                      <button type="button" class="cal-link" @click="openWorkbench">打开工作台</button>
                    </header>
                    <ul class="cal-task-list">
                      <li v-for="task in dayTasks" :key="'task-' + task.id" :class="{ done: task.done }">
                        <i class="cal-task-mark" aria-hidden="true"></i>
                        <span class="cal-task-title">{{ task.title }}</span>
                        <em>{{ task.done ? '已完成' : '待办' }}</em>
                      </li>
                    </ul>
                  </section>
                </aside>
              </div>
            </section>

            <section v-else-if="tab === 'stats'" class="cal-stats">
              <header class="cal-stats-head">
                <div class="cal-seg" role="group" aria-label="统计范围">
                  <button type="button" :class="{ on: statsScope === 'month' }" @click="setStatsScope('month')">按月</button>
                  <button type="button" :class="{ on: statsScope === 'year' }" @click="setStatsScope('year')">按年</button>
                </div>
                <div class="cal-stats-nav">
                  <button type="button" aria-label="上一段时间" @click="shiftStats(-1)">
                    <span class="icon" v-html="icon('arrowLeft')"></span>
                  </button>
                  <b>{{ stats.label }}</b>
                  <button type="button" aria-label="下一段时间" @click="shiftStats(1)">
                    <span class="icon" v-html="icon('arrowRight')"></span>
                  </button>
                </div>
                <button type="button" class="cal-btn ghost" @click="statsGoNow">回到当前</button>
              </header>

              <div class="cal-stat-cards">
                <div>
                  <em><span class="icon" v-html="icon('calendar')"></span>记录天数</em>
                  <b>{{ stats.totalDays }}<small>天</small></b>
                </div>
                <div>
                  <em><span class="icon" v-html="icon('note')"></span>日记</em>
                  <b>{{ stats.diaryCount }}<small>篇</small></b>
                </div>
                <div>
                  <em><span class="icon" v-html="icon('queueList')"></span>日程</em>
                  <b>{{ stats.eventCount }}<small>项</small></b>
                </div>
                <div>
                  <em><span class="icon" v-html="icon('check')"></span>已完成日程</em>
                  <b>{{ stats.doneEventCount }}<small>项</small></b>
                  <span v-if="stats.eventCount" class="cal-completion" :style="{ '--progress': completion + '%' }">{{ completion }}%</span>
                </div>
              </div>

              <div class="cal-stats-body">
                <section class="cal-panel">
                  <header class="cal-panel-head">
                    <div>
                      <b>标签分布</b>
                      <span>{{ stats.label }} · 每个标签覆盖的天数与条目数</span>
                    </div>
                  </header>
                  <ul class="cal-tag-stats">
                    <li v-for="row in stats.tags" :key="'stat-' + row.id">
                      <span class="cal-tag-name">
                        <i class="cal-dot" :data-color="row.color"></i>
                        {{ row.name }}
                      </span>
                      <span class="cal-bar" aria-hidden="true">
                        <i :style="{ width: barWidth(row.entries) }" :data-color="row.color"></i>
                      </span>
                      <span class="cal-tag-count">{{ row.days }} 天 · {{ row.entries }} 条</span>
                    </li>
                    <li v-if="stats.untagged.entries">
                      <span class="cal-tag-name">
                        <i class="cal-dot" data-color="none"></i>
                        未打标签
                      </span>
                      <span class="cal-bar" aria-hidden="true">
                        <i :style="{ width: barWidth(stats.untagged.entries) }" data-color="none"></i>
                      </span>
                      <span class="cal-tag-count">{{ stats.untagged.days }} 天 · {{ stats.untagged.entries }} 条</span>
                    </li>
                  </ul>
                  <p v-if="!hasStats" class="cal-empty-hint">这段时间还没有记录。</p>
                </section>

                <section class="cal-panel">
                  <header class="cal-panel-head">
                    <div>
                      <b>标签管理</b>
                      <span>改名或删除标签不会删掉日记与日程，只是摘掉标记</span>
                    </div>
                  </header>
                  <ul class="cal-tag-manage">
                    <li v-for="tag in tags" :key="'manage-' + tag.id">
                      <input
                        class="cal-input cal-tag-input"
                        type="text"
                        maxlength="12"
                        :value="tag.name"
                        @change="renameTag(tag, $event)"
                      />
                      <span class="cal-swatches">
                        <button
                          v-for="color in tagColors"
                          :key="'swatch-' + tag.id + '-' + color"
                          type="button"
                          class="cal-swatch"
                          :class="{ on: tag.color === color }"
                          :data-color="color"
                          :title="'改为' + colorLabel(color)"
                          :aria-label="'改为' + colorLabel(color)"
                          @click="paintTag(tag, color)"
                        ></button>
                      </span>
                      <button
                        type="button"
                        class="cal-icon-btn"
                        :class="{ danger: confirming === tag.id }"
                        :title="confirming === tag.id ? '再点一次删除' : '删除标签'"
                        :aria-label="confirming === tag.id ? '再点一次删除' : '删除标签'"
                        @click="requestDeleteTag(tag)"
                      >
                        <span class="icon" v-html="icon('trash')"></span>
                      </button>
                    </li>
                  </ul>

                  <form class="cal-tag-add" @submit.prevent="addTag">
                    <input
                      v-model="newTag.name"
                      class="cal-input"
                      type="text"
                      maxlength="12"
                      placeholder="新标签名称"
                    />
                    <span class="cal-swatches">
                      <button
                        v-for="color in tagColors"
                        :key="'new-' + color"
                        type="button"
                        class="cal-swatch"
                        :class="{ on: newTag.color === color }"
                        :data-color="color"
                        :title="colorLabel(color)"
                        :aria-label="colorLabel(color)"
                        @click="newTag.color = color"
                      ></button>
                    </span>
                    <button type="submit" class="cal-btn primary" :disabled="tags.length >= 30">添加</button>
                  </form>
                  <p v-if="tagError" class="cal-form-error">{{ tagError }}</p>
                </section>
              </div>
            </section>

            <section v-else class="cal-settings">
              <div class="cal-settings-grid">
                <article class="cal-panel">
                  <header class="cal-panel-head">
                    <span class="icon" v-html="icon('clock')"></span>
                    <div>
                      <b>倒计时与提醒</b>
                      <span>日历上方显示的倒计时，可以逐项关闭</span>
                    </div>
                  </header>

                  <label class="cal-setting-row">
                    <span>
                      <b>距最近节假日</b>
                      <em>显示距离下次放假的天数，假期内显示进度</em>
                    </span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      :checked="settings.showHoliday"
                      @change="saveSettings({ showHoliday: $event.target.checked })"
                    />
                  </label>

                  <label class="cal-setting-row">
                    <span>
                      <b>距发薪日</b>
                      <em>按下面设置的每月发薪日计算</em>
                    </span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      :checked="settings.showPayday"
                      @change="saveSettings({ showPayday: $event.target.checked })"
                    />
                  </label>

                  <label class="cal-setting-row">
                    <span>
                      <b>发薪日</b>
                      <em>每月这一天；没有这天的月份按当月最后一天</em>
                    </span>
                    <select
                      class="cal-input cal-select"
                      :value="settings.paydayDay"
                      @change="saveSettings({ paydayDay: Number($event.target.value) })"
                    >
                      <option v-for="day in 31" :key="'payday-' + day" :value="day">{{ day }} 号</option>
                    </select>
                  </label>

                  <div class="cal-holiday-preview">
                    <b>接下来的假期</b>
                    <ul v-if="upcomingHolidays.length">
                      <li v-for="item in upcomingHolidays" :key="'up-' + item.start">
                        <span>{{ item.name }}</span>
                        <em>{{ item.rangeText }}</em>
                        <i>{{ item.totalDays }} 天</i>
                      </li>
                    </ul>
                    <p v-else class="cal-empty-hint">内置数据里没有更晚的假期了，等新版本更新。</p>
                  </div>
                </article>

                <article class="cal-panel">
                  <header class="cal-panel-head">
                    <span class="icon" v-html="icon('calendar')"></span>
                    <div>
                      <b>月历显示</b>
                      <span>影响月历格子的标注方式</span>
                    </div>
                  </header>

                  <label class="cal-setting-row">
                    <span>
                      <b>每周起始</b>
                      <em>表头从周一还是周日开始</em>
                    </span>
                    <select
                      class="cal-input cal-select"
                      :value="settings.weekStart"
                      @change="saveSettings({ weekStart: Number($event.target.value) })"
                    >
                      <option :value="1">周一</option>
                      <option :value="0">周日</option>
                    </select>
                  </label>

                  <label class="cal-setting-row">
                    <span>
                      <b>工作台任务</b>
                      <em>把带截止日期的任务只读叠加到月历与当日面板</em>
                    </span>
                    <input
                      class="mi-toggle"
                      type="checkbox"
                      :checked="settings.showTaskDue"
                      @change="saveSettings({ showTaskDue: $event.target.checked })"
                    />
                  </label>

                  <div class="cal-setting-note">
                    <b>节假日数据</b>
                    <p>
                      内置 {{ holidayYears }} 年国务院办公厅公布的放假安排（含调休上班日）。
                      数据保存在本地，随应用版本更新。
                    </p>
                  </div>
                </article>
              </div>
            </section>
          </template>
        </main>
      </div>
    `,
    setup() {
      const loading = ref(true);
      const tab = ref('calendar');
      const entries = ref([]);
      const tags = ref([]);
      const tasks = ref([]);
      const settings = reactive({
        weekStart: 1,
        showHoliday: true,
        showPayday: true,
        paydayDay: 15,
        showTaskDue: true,
      });
      const maximized = ref(false);
      const today = ref(calendar ? calendar.todayKey() : '');
      const selectedDay = ref(today.value);
      const filterTags = ref([]);
      const cursor = reactive(
        calendar
          ? { year: Number(today.value.slice(0, 4)), month: Number(today.value.slice(5, 7)) }
          : { year: new Date().getFullYear(), month: new Date().getMonth() + 1 }
      );
      const draft = reactive({ id: '', body: '', tags: [], dirty: false, savedAt: '', saving: false });
      const diaryInput = ref(null);
      const eventTitleInput = ref(null);
      // 草稿只保存在当前窗口。切换日期时，表单和尚未返回的保存请求各自归属原日期。
      const eventDrafts = reactive(new Map());
      const eventForm = computed(() => eventDrafts.get(selectedDay.value));
      const statsScope = ref('month');
      const statsCursor = reactive({
        year: cursor.year,
        month: cursor.month,
      });
      const confirming = ref('');
      const newTag = reactive({ name: '', color: TAG_COLORS[0] });
      const tagError = ref('');
      let saveTimer = 0;
      let confirmTimer = 0;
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
        summarize: () => ({ tags: [], untagged: { entries: 0, days: 0 }, label: '' }),
        matchesTags: () => true,
        shiftPeriod: (period) => period,
        rangeLabel: () => '',
        paydayOf: () => null,
        isValidKey: () => false,
      };

      const byDay = computed(() => calendarApi.groupByDay(entries.value));

      const holidayApi = holidays || null;

      // 工作台任务按截止日期分组，供月历格子与当日面板只读展示。
      const tasksByDay = computed(() => {
        const map = new Map();
        for (const task of tasks.value) {
          const due = String((task && task.due) || '');
          if (!due) continue;
          const list = map.get(due) || [];
          list.push(task);
          map.set(due, list);
        }
        return map;
      });

      // 月份标题与格子：格子带上当日摘要，模板里只做展示。
      const monthLabel = computed(() => calendarApi.formatMonth(cursor.year, cursor.month));
      const weekdayHeaders = computed(() => calendarApi.weekdayHeaders(settings.weekStart));
      const gridCells = computed(() => {
        const cells = calendarApi.monthGrid(cursor.year, cursor.month, settings.weekStart);
        // 发薪日按「每月 N 号，N 超出当月天数时落到最后一天」标记。
        const paydayDay = Math.max(
          1,
          Math.min(31, Math.round(Number(settings.paydayDay) || 15))
        );
        return cells.map((cell) => {
          const bucket = byDay.value.get(cell.key);
          const diary = bucket && bucket.diary ? bucket.diary : null;
          const events = bucket ? bucket.events : [];
          const tagMap = new Map();
          if (diary) for (const id of diary.tags) tagMap.set(id, true);
          for (const item of events) for (const id of item.tags) tagMap.set(id, true);
          const cellTags = tags.value.filter((tag) => tagMap.has(tag.id)).slice(0, 3);
          const matched =
            !filterTags.value.length ||
            calendarApi.matchesTags(diary || {}, filterTags.value) ||
            events.some((item) => calendarApi.matchesTags(item, filterTags.value));
          const holiday = holidayApi ? holidayApi.holidayOf(cell.key) : null;
          return {
            ...cell,
            diary,
            eventCount: events.length,
            taskCount: settings.showTaskDue
              ? (tasksByDay.value.get(cell.key) || []).length
              : 0,
            // 发薪日特殊标注：当月 N 号（小月取最后一天），只标本月格子。
            payday:
              Boolean(settings.showPayday) &&
              cell.inMonth &&
              cell.day === Math.min(paydayDay, calendarApi.daysInMonth(cell.year, cell.month)),
            tags: cellTags,
            matched,
            holidayType: holiday ? (holiday.isHoliday ? 'holiday' : 'work') : '',
            holidayName: holiday
              ? holiday.isHoliday
                ? `${holiday.name} · 假期第 ${holiday.dayIndex} 天 / 共 ${holiday.totalDays} 天`
                : '调休上班日'
              : '',
          };
        });
      });

      const dayBucket = computed(
        () => byDay.value.get(selectedDay.value) || { diary: null, events: [] }
      );
      const dayDiary = computed(() => dayBucket.value.diary);
      const dayEvents = computed(() => dayBucket.value.events);
      const dayTasks = computed(() =>
        settings.showTaskDue ? tasksByDay.value.get(selectedDay.value) || [] : []
      );
      const selectedLabel = computed(() => calendarApi.formatDay(selectedDay.value));
      const selectedWeekday = computed(() => calendarApi.weekdayLabel(selectedDay.value));
      // 选中日期的节假日说明：放假中显示假期进度，调休上班日单独提示。
      const selectedDayHoliday = computed(() => {
        if (!holidayApi) return null;
        const info = holidayApi.holidayOf(selectedDay.value);
        if (!info) return null;
        if (info.isHoliday) {
          return {
            tone: 'holiday',
            text:
              info.totalDays > 1
                ? `${info.name} · 第 ${info.dayIndex} 天 / 共 ${info.totalDays} 天`
                : `${info.name}（放假）`,
          };
        }
        return { tone: 'work', text: '调休上班日' };
      });

      const holidayYears = computed(() =>
        holidayApi ? holidayApi.supportedYears().join(' / ') : ''
      );

      // 设置页的假期预览：列出内置数据里接下来的四个假期。
      const upcomingHolidays = computed(() => {
        if (!holidayApi) return [];
        return holidayApi
          .ranges()
          .filter((range) => range.start > today.value)
          .slice(0, 4)
          .map((range) => ({
            name: range.name,
            start: range.start,
            totalDays: range.totalDays,
            rangeText:
              range.totalDays > 1
                ? `${calendarApi.formatDay(range.start)} – ${calendarApi.formatDay(range.end)}`
                : calendarApi.formatDay(range.start),
          }));
      });

      // 最近节假日；数据未覆盖时返回 unknown，界面据此提示更新而不是乱算。
      const holidayNext = computed(() =>
        holidayApi ? holidayApi.nextHoliday(today.value) : null
      );

      const missingHolidayYear = computed(() => {
        if (!settings.showHoliday || !holidayNext.value) return null;
        return holidayNext.value.state === 'unknown' ? holidayNext.value.missingYear : null;
      });

      // 顶部信息条：最近节假日 + 发薪日，逐项受设置开关控制。
      const countdownItems = computed(() => {
        const items = [];
        const next = holidayNext.value;
        if (settings.showHoliday && next) {
          if (next.state === 'during') {
            items.push({
              id: 'holiday',
              tone: 'holiday',
              label: `${next.name}假期第 ${next.dayIndex} 天`,
              value: `共 ${next.totalDays} 天`,
              detail: '',
            });
          } else if (next.state === 'upcoming') {
            items.push({
              id: 'holiday',
              tone: 'holiday',
              label: `距${next.name}还有`,
              value: `${next.daysUntil} 天`,
              detail: calendarApi.formatDay(next.start),
            });
          }
        }
        if (settings.showPayday) {
          const payday = calendarApi.paydayOf(today.value, settings.paydayDay);
          if (payday) {
            items.push({
              id: 'payday',
              tone: 'payday',
              label: payday.state === 'today' ? '今天发薪' : '距发薪日还有',
              value: payday.state === 'today' ? '' : `${payday.daysUntil} 天`,
              detail: calendarApi.formatDay(payday.key),
            });
          }
        }
        return items;
      });

      const diaryStateText = computed(() => {
        if (draft.saving) return '保存中…';
        if (draft.dirty) return '未保存';
        if (draft.savedAt) return '已保存 ' + draft.savedAt;
        return '';
      });

      const statsPeriod = computed(() => ({
        scope: statsScope.value,
        year: statsCursor.year,
        month: statsCursor.month,
      }));
      const stats = computed(() =>
        calendarApi.summarize(entries.value, tags.value, statsPeriod.value)
      );
      const completion = computed(() => {
        const { doneEventCount, eventCount } = stats.value;
        return eventCount ? Math.round(doneEventCount * 100 / eventCount) : 0;
      });
      const statsMax = computed(() => {
        const counts = stats.value.tags.map((row) => row.entries);
        counts.push(stats.value.untagged.entries);
        return Math.max(1, ...counts);
      });
      const hasStats = computed(
        () => stats.value.totalDays > 0 || stats.value.untagged.entries > 0
      );

      // 同步日记草稿；只在“换了一天 / 新写了日记”时重置，避免自动保存把输入冲掉。
      watch(
        () => (dayDiary.value ? dayDiary.value.id : ''),
        (id) => {
          const entry = dayDiary.value;
          draft.id = id;
          draft.body = entry ? entry.body : '';
          draft.tags = entry ? entry.tags.slice() : [];
          draft.dirty = false;
          draft.savedAt = '';
        },
        { immediate: true }
      );

      watch(
        tab,
        (value) => {
          // 进入统计页时把统计区间对齐到当前浏览月份。
          if (value === 'stats') {
            statsCursor.year = cursor.year;
            statsCursor.month = cursor.month;
          }
        }
      );

      // 把主进程返回的快照灌回本地状态。
      function applySnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return;
        entries.value = Array.isArray(snapshot.entries) ? snapshot.entries : [];
        tags.value = Array.isArray(snapshot.tags) ? snapshot.tags : [];
        if (Array.isArray(snapshot.tasks)) tasks.value = snapshot.tasks;
        Object.assign(settings, snapshot.settings || {});
        if (filterTags.value.length) {
          const known = new Set(tags.value.map((tag) => tag.id));
          filterTags.value = filterTags.value.filter((id) => known.has(id));
        }
      }

      // 首次加载。
      async function load() {
        try {
          applySnapshot(await readCalendar());
        } catch (error) {
          console.error('读取日历失败', error);
        } finally {
          loading.value = false;
        }
      }

      // 切换页面。
      function switchTab(value) {
        const next = value === 'stats' || value === 'settings' ? value : 'calendar';
        if (next === 'stats' || next === 'settings') flushDiary(true);
        tab.value = next;
      }

      // 保存偏好；主进程返回完整快照后统一回灌。
      async function saveSettings(patch) {
        const result = await api.saveCalendarSettings(patch);
        if (result && !result.error) applySnapshot(result);
      }

      // 打开工作台，方便在日历里看到到期任务后直接去处理。
      function openWorkbench() {
        if (api && api.openWorkbench) api.openWorkbench();
      }

      // 月份翻页。
      function shiftMonthView(delta) {
        const next = calendarApi.shiftMonth(cursor.year, cursor.month, delta);
        cursor.year = next.year;
        cursor.month = next.month;
      }

      // 回到今天所在的月份并选中今天。
      function goToday() {
        today.value = calendarApi.todayKey();
        cursor.year = Number(today.value.slice(0, 4));
        cursor.month = Number(today.value.slice(5, 7));
        selectDay(today.value);
      }

      // 选中某一天；跨月时同步翻动月历。
      function selectDay(key) {
        if (!key) return;
        flushDiary(true);
        selectedDay.value = key;
        cursor.year = Number(key.slice(0, 4));
        cursor.month = Number(key.slice(5, 7));
      }

      function toggleFilter(tagId) {
        const index = filterTags.value.indexOf(tagId);
        if (index >= 0) filterTags.value.splice(index, 1);
        else filterTags.value.push(tagId);
      }

      function clearFilter() {
        filterTags.value = [];
      }

      // 标签 ID 转对象，供日程列表与格子显示颜色。
      function tagsOf(entry) {
        const list = Array.isArray(entry && entry.tags) ? entry.tags : [];
        return tags.value.filter((tag) => list.includes(tag.id));
      }

      // 新建当天的日记；一天只保留一篇。
      async function createDiary() {
        if (dayDiary.value) {
          requestAnimationFrame(() => {
            if (diaryInput.value) diaryInput.value.focus();
          });
          return;
        }
        const result = await api.saveCalendarEntry({
          day: selectedDay.value,
          kind: 'diary',
          body: '',
          tags: [],
        });
        if (!result || result.error) return;
        applySnapshot(result);
        requestAnimationFrame(() => {
          if (diaryInput.value) diaryInput.value.focus();
        });
      }

      // 日记正文改动后延迟保存，避免每个按键都写库。
      function scheduleDiarySave() {
        draft.dirty = true;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => flushDiary(false), SAVE_DELAY);
      }

      // 落盘日记；force 为真时即使无改动也写一次（切换日期前兜底）。
      async function flushDiary(force) {
        clearTimeout(saveTimer);
        saveTimer = 0;
        const entry = dayDiary.value;
        if (!entry) return;
        if (!draft.dirty && !force) return;
        draft.saving = true;
        const result = await api.saveCalendarEntry({
          ...entry,
          body: draft.body,
          tags: draft.tags.slice(),
        });
        draft.saving = false;
        if (!result || result.error) return;
        draft.dirty = false;
        draft.savedAt = new Date().toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
        });
        applySnapshot(result);
      }

      // 日记标签：点一下立即保存。
      function toggleDiaryTag(tagId) {
        const index = draft.tags.indexOf(tagId);
        if (index >= 0) draft.tags.splice(index, 1);
        else draft.tags.push(tagId);
        draft.dirty = true;
        flushDiary(true);
      }

      // 删除日记（两段式确认，不用原生弹窗）。
      async function requestDeleteDiary() {
        const entry = dayDiary.value;
        if (!entry) return;
        if (confirming.value !== entry.id) {
          markConfirming(entry.id);
          return;
        }
        clearConfirming();
        const result = await api.deleteCalendarEntry(entry.id);
        if (!result || result.error) return;
        applySnapshot(result);
      }

      function openEventForm(item) {
        const day = selectedDay.value;
        eventDrafts.set(day, {
          day,
          id: item?.id || '',
          title: item?.title || '',
          start: item?.start || '',
          end: item?.end || '',
          tags: item ? item.tags.slice() : [],
          error: '',
          saving: false,
        });
        requestAnimationFrame(() => {
          if (selectedDay.value === day) eventTitleInput.value?.focus();
        });
      }

      function closeEventForm() {
        eventDrafts.delete(selectedDay.value);
      }

      function toggleEventTag(tagId) {
        const ids = eventForm.value.tags;
        const index = ids.indexOf(tagId);
        if (index >= 0) ids.splice(index, 1);
        else ids.push(tagId);
      }

      // 保存日程；标题与内容都不再必填，只要求至少写一句或选个开始时间。
      async function saveEvent() {
        const form = eventForm.value;
        if (!form || form.saving) return;
        const title = form.title.trim();
        const start = String(form.start || '').trim();
        if (!title && !start) {
          form.error = '写一句要做的事，或者选个开始时间';
          return;
        }
        form.saving = true;
        const existing = form.id
          ? entries.value.find((item) => item.id === form.id)
          : null;
        let result;
        try {
          result = await api.saveCalendarEntry({
            id: form.id || '',
            day: form.day,
            kind: 'event',
            title,
            body: existing ? existing.body : '',
            tags: form.tags.slice(),
            start: form.start,
            end: form.end,
            done: existing ? existing.done : false,
            remindBeforeMinutes: existing ? existing.remindBeforeMinutes : undefined,
          });
        } catch {
          form.error = '保存失败，请重试';
          return;
        } finally {
          form.saving = false;
        }
        if (!result || result.error) {
          form.error = '保存失败，请重试';
          return;
        }
        applySnapshot(result);
        if (eventDrafts.get(form.day) === form) eventDrafts.delete(form.day);
      }

      async function toggleEventDone(item) {
        const result = await api.saveCalendarEntry({
          id: item.id,
          day: item.day,
          kind: item.kind,
          title: item.title,
          body: item.body,
          tags: item.tags.slice(),
          start: item.start,
          end: item.end,
          done: !item.done,
          remindBeforeMinutes: item.remindBeforeMinutes,
        });
        if (result && !result.error) applySnapshot(result);
      }

      // 删除日程（两段式确认）。
      async function requestDeleteEvent(item) {
        if (confirming.value !== item.id) {
          markConfirming(item.id);
          return;
        }
        clearConfirming();
        const result = await api.deleteCalendarEntry(item.id);
        if (result && !result.error) {
          if (eventDrafts.get(item.day)?.id === item.id) eventDrafts.delete(item.day);
          applySnapshot(result);
        }
      }

      // 统一的「再点一次删除」计时器。
      function markConfirming(id) {
        clearConfirming();
        confirming.value = id;
        confirmTimer = setTimeout(() => {
          confirming.value = '';
        }, 3200);
      }

      function clearConfirming() {
        clearTimeout(confirmTimer);
        confirmTimer = 0;
        confirming.value = '';
      }

      // 统计页：月 / 年切换与翻页。
      function setStatsScope(scope) {
        statsScope.value = scope;
        statsCursor.year = cursor.year;
        statsCursor.month = cursor.month;
      }

      function shiftStats(delta) {
        const next = calendarApi.shiftPeriod(statsPeriod.value, delta);
        statsCursor.year = next.year;
        statsCursor.month = next.month || 1;
      }

      function statsGoNow() {
        today.value = calendarApi.todayKey();
        statsCursor.year = Number(today.value.slice(0, 4));
        statsCursor.month = Number(today.value.slice(5, 7));
      }

      function barWidth(count) {
        const value = Number(count) || 0;
        if (!value) return '0%';
        return Math.max(6, Math.round((value / statsMax.value) * 100)) + '%';
      }

      // 标签改名：同名会互相覆盖，这里先拦下来并把输入框还原。
      async function renameTag(tag, event) {
        tagError.value = '';
        const value = event && event.target ? event.target.value : '';
        const name = String(value || '').trim();
        if (!name || name === tag.name) return;
        if (tags.value.some((item) => item.id !== tag.id && item.name === name)) {
          tagError.value = '已经有同名标签了';
          if (event && event.target) event.target.value = tag.name;
          return;
        }
        const next = tags.value.map((item) =>
          item.id === tag.id ? { ...item, name } : item
        );
        await persistTags(next);
      }

      // 改标签颜色。
      async function paintTag(tag, color) {
        if (tag.color === color) return;
        const next = tags.value.map((item) =>
          item.id === tag.id ? { ...item, color } : item
        );
        await persistTags(next);
      }

      // 新增标签。
      async function addTag() {
        tagError.value = '';
        const name = newTag.name.trim();
        if (!name) return;
        if (tags.value.some((item) => item.name === name)) {
          tagError.value = '已经有同名标签了';
          return;
        }
        const next = tags.value.concat({ name, color: newTag.color }).map((item, index) => ({
          ...item,
          order: index,
        }));
        const result = await persistTags(next);
        if (result) {
          newTag.name = '';
          newTag.color = TAG_COLORS[(tags.value.length + 1) % TAG_COLORS.length];
        }
      }

      // 删除标签（同样两段式确认）。
      async function requestDeleteTag(tag) {
        if (confirming.value !== tag.id) {
          markConfirming(tag.id);
          return;
        }
        clearConfirming();
        const rest = tags.value
          .filter((item) => item.id !== tag.id)
          .map((item) => ({
            id: item.id,
            name: item.name,
            color: item.color,
            order: item.order,
          }));
        await persistTags(rest);
      }

      // 标签整体保存；主进程会校验数量与重名。
      async function persistTags(list) {
        const result = await api.saveCalendarTags(list);
        if (!result || result.error) {
          tagError.value = '保存标签失败';
          return null;
        }
        applySnapshot(result);
        return result;
      }

      function colorLabel(color) {
        return TAG_COLOR_LABEL[color] || '颜色';
      }

      async function minimizeWindow() {
        if (api && api.minimizeCalendar) api.minimizeCalendar();
      }

      async function toggleMaximize() {
        if (api && api.toggleCalendarMaximize) api.toggleCalendarMaximize();
      }

      // 关窗前先落盘，避免最后一段日记丢失。
      async function closeWindow() {
        await flushDiary(true);
        if (api && api.closeCalendar) api.closeCalendar();
      }

      // 窗口被系统关闭（Alt+F4）时兜底保存一次，不等输入防抖。
      function flushOnUnload() {
        flushDiary(true);
      }

      onMounted(async () => {
        await load();
        if (api && api.getCalendarWindowState) {
          api.getCalendarWindowState().then((state) => {
            maximized.value = Boolean(state && state.maximized);
          });
        }
        if (api && api.onCalendarWindowState) {
          api.onCalendarWindowState((state) => {
            maximized.value = Boolean(state && state.maximized);
          });
        }
        // 工作台保存任务后同步截止日期叠加，无需重开窗口。
        if (api && api.onCalendarChanged) {
          api.onCalendarChanged((payload) => {
            if (payload && Array.isArray(payload.tasks)) tasks.value = payload.tasks;
          });
        }
        // 桌面小窗点了某一天：打开日历时自动定位过去。
        if (api && api.onCalendarFocusDay) {
          api.onCalendarFocusDay((payload) => {
            const day = payload && payload.day;
            if (day && calendarApi.isValidKey(day)) selectDay(day);
          });
        }
        // 通知主进程可以投递待定位日期（订阅已就绪）。
        if (api && api.calendarReady) api.calendarReady();
        window.addEventListener('beforeunload', flushOnUnload);
        // 跨天时刷新「今天」高亮，不需要整页重载。
        todayTimer = setInterval(() => {
          const next = calendarApi.todayKey();
          if (next !== today.value) today.value = next;
        }, 60000);
      });

      onBeforeUnmount(() => {
        clearTimeout(saveTimer);
        clearConfirming();
        clearInterval(todayTimer);
        window.removeEventListener('beforeunload', flushOnUnload);
      });

      return {
        loading,
        tab,
        tags,
        settings,
        maximized,
        today,
        selectedDay,
        filterTags,
        monthLabel,
        weekdayHeaders,
        gridCells,
        selectedLabel,
        selectedWeekday,
        dayDiary,
        dayEvents,
        dayTasks,
        selectedDayHoliday,
        countdownItems,
        missingHolidayYear,
        holidayYears,
        upcomingHolidays,
        diaryDraft: draft,
        diaryStateText,
        diaryInput,
        eventForm,
        eventTitleInput,
        statsScope,
        completion,
        stats,
        hasStats,
        confirming,
        newTag,
        tagError,
        tagColors: TAG_COLORS,
        icon,
        switchTab,
        shiftMonthView,
        goToday,
        selectDay,
        toggleFilter,
        clearFilter,
        tagsOf,
        createDiary,
        scheduleDiarySave,
        flushDiary,
        toggleDiaryTag,
        requestDeleteDiary,
        openEventForm,
        closeEventForm,
        toggleEventTag,
        saveEvent,
        toggleEventDone,
        requestDeleteEvent,
        setStatsScope,
        shiftStats,
        statsGoNow,
        barWidth,
        saveSettings,
        openWorkbench,
        renameTag,
        paintTag,
        addTag,
        requestDeleteTag,
        colorLabel,
        minimizeWindow,
        toggleMaximize,
        closeWindow,
      };
    },
  };

  window.MiCalendarView = CalendarView;
})();
