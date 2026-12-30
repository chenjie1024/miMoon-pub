// 工作台数据看板：全部任务的流量、状态分布、完成进度与逐条状态明细。
// 视觉参照 bencho「Stacked bars」卡片：20 根柱、6px 间隙、104 + 22 基线、
// 2.5px 柱角、1.5px 悬浮环、132px 提示条与 380 / 34 的弹簧跟随。

(function () {
  const DAY_MS = 86400000;
  const BUCKET_COUNT = 20;
  const MINI_COUNT = 30;
  const MINI_HEIGHT = 64;
  const CH = 104; // 基线上方的绘图高度
  const BH = 22; // 基线下方留给逾期柱的高度
  const LIFT = 2; // 柱与基线之间的留白
  const SEG_GAP = 2; // 堆叠段之间的间隙
  const TIP_W = 132; // 提示条宽度
  const SPRING = { stiffness: 380, damping: 34 };

  // 参考卡片自带 6 个彩色系列 + 中性灰，这里按工作台状态语义分配。
  const STATUS_COLORS = {
    backlog: 'var(--bi-c-neutral)',
    todo: 'var(--bi-c1)',
    doing: 'var(--bi-c3)',
    testing: 'var(--bi-c-teal)',
    release: 'var(--bi-c2)',
    review: 'var(--bi-c6)',
    unknown: 'var(--bi-c-neutral-2)',
    done: 'var(--bi-c5)',
  };
  const CUSTOM_COLORS = [
    'var(--bi-c1)',
    'var(--bi-c2)',
    'var(--bi-c3)',
    'var(--bi-c-teal)',
    'var(--bi-c6)',
    'var(--bi-c-neutral-2)',
  ];
  const PRIORITY_LABELS = { low: '低', normal: '中', high: '高' };

  const pad2 = (value) => String(value).padStart(2, '0');

  // 取本地时区的当天零点，看板按自然日切桶。
  function startOfDay(timestamp) {
    const date = new Date(timestamp);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }

  // 本周一零点，用于「本周 / 上周」对比。
  function startOfWeek(timestamp) {
    const date = new Date(startOfDay(timestamp));
    const offset = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - offset);
    return date.getTime();
  }

  // 按自然日累加，避免夏令时把毫秒差算歪。
  function addDays(timestamp, days) {
    const date = new Date(timestamp);
    date.setDate(date.getDate() + days);
    return date.getTime();
  }

  function formatMonthDay(timestamp) {
    const date = new Date(timestamp);
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }

  function formatMonthDayCn(timestamp) {
    const date = new Date(timestamp);
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function formatClock(timestamp) {
    const date = new Date(timestamp);
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function formatNumber(value) {
    return Math.round(Number(value) || 0).toLocaleString('en-US');
  }

  // 弹簧积分：与参考实现同一条 motion spring 参数。
  function springStep(value, velocity, target, dt) {
    const acceleration =
      -SPRING.stiffness * (value - target) - SPRING.damping * velocity;
    const nextVelocity = velocity + acceleration * dt;
    return [value + nextVelocity * dt, nextVelocity];
  }

  const MiBiBoard = {
    name: 'MiBiBoard',
    props: {
      tasks: { type: Array, default: () => [] },
      columns: { type: Array, default: () => [] },
    },
    emits: ['open-task', 'open-board'],
    data() {
      return {
        mode: 'Week',
        hover: null,
        hoverDist: null,
        miniHover: null,
        statusFilter: 'all',
        plotW: 0,
        seen: false,
        gen: 0,
        now: Date.now(),
      };
    },
    computed: {
      // 统计范围：不含回收站与抽屉隐藏，保留「大功告成」的历史任务。
      scopedTasks() {
        return this.tasks.filter((task) => task && !task.deletedAt && !task.hiddenAt);
      },
      clock() {
        return formatClock(this.now);
      },
      todayKey() {
        const date = new Date(this.now);
        return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
      },
      // 堆叠顺序即看板状态列顺序；停用列里残留的任务补「未分类」。
      series() {
        const list = [];
        const known = new Set();
        for (const column of this.columns) {
          if (!column || column.enabled === false || known.has(column.id)) continue;
          known.add(column.id);
          list.push({
            id: column.id,
            title: column.title || '未命名状态',
            color: STATUS_COLORS[column.id] || CUSTOM_COLORS[list.length % CUSTOM_COLORS.length],
          });
        }
        const extras = new Set();
        for (const task of this.scopedTasks) {
          const key = this.columnOf(task);
          if (!known.has(key)) extras.add(key);
        }
        for (const id of extras) {
          list.push({ id, title: '未分类', color: 'var(--bi-c-neutral-2)' });
        }
        return list;
      },
      total() {
        return this.scopedTasks.length;
      },
      doneCount() {
        return this.scopedTasks.filter((task) => this.isDone(task)).length;
      },
      archivedCount() {
        return this.scopedTasks.filter((task) => Boolean(task.finalizedAt)).length;
      },
      overdueCount() {
        return this.scopedTasks.filter((task) => this.isOverdue(task)).length;
      },
      doingCount() {
        return this.scopedTasks.filter(
          (task) =>
            !this.isDone(task) &&
            (Boolean(task.startedAt) || (task.columnId !== 'todo' && task.columnId !== 'backlog'))
        ).length;
      },
      pausedCount() {
        return this.scopedTasks.filter((task) => !this.isDone(task) && Boolean(task.pausedAt))
          .length;
      },
      completionRate() {
        if (!this.total) return 0;
        return Math.round((this.doneCount / this.total) * 100);
      },
      avgCycle() {
        const spans = this.scopedTasks
          .filter((task) => this.isDone(task) && task.completedAt && task.createdAt)
          .map((task) => Number(task.completedAt) - Number(task.createdAt))
          .filter((span) => span > 0);
        if (!spans.length) return '—';
        const average = spans.reduce((sum, span) => sum + span, 0) / spans.length;
        if (average >= DAY_MS) return `${(average / DAY_MS).toFixed(1)} 天`;
        return `${Math.max(1, Math.round(average / 60000))} 分钟`;
      },
      kpis() {
        return [
          {
            id: 'total',
            label: '全部任务',
            color: 'var(--bi-ink)',
            value: this.total,
            foot: this.archivedCount
              ? `含 ${this.archivedCount} 个大功告成`
              : '含全部状态与历史',
          },
          {
            id: 'doing',
            label: '进行中',
            color: 'var(--bi-c3)',
            value: this.doingCount,
            foot: this.pausedCount ? `${this.pausedCount} 个已暂停` : '按状态自动汇总',
          },
          {
            id: 'done',
            label: '已完成',
            color: 'var(--bi-c5)',
            value: this.doneCount,
            foot: `完成率 ${this.completionRate}%`,
          },
          {
            id: 'overdue',
            label: '逾期',
            color: 'var(--bi-alert)',
            value: this.overdueCount,
            foot: this.overdueCount ? '需要尽快处理' : '暂无逾期',
            alert: this.overdueCount > 0,
          },
        ];
      },
      distribution() {
        const counts = new Map();
        for (const task of this.scopedTasks) {
          const key = this.columnOf(task);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        return this.series.map((item) => {
          const count = counts.get(item.id) || 0;
          return {
            ...item,
            count,
            pct: this.total ? Math.round((count / this.total) * 100) : 0,
          };
        });
      },
      // 近 20 天（Day）或近 20 周（Week）的每天 / 每周新增任务。
      buckets() {
        const count = BUCKET_COUNT;
        const today = startOfDay(this.now);
        const dayMode = this.mode === 'Day';
        const origin = dayMode
          ? addDays(today, -(count - 1))
          : addDays(startOfWeek(today), -(count - 1) * 7);
        const span = dayMode ? 1 : 7;
        const list = [];
        for (let index = 0; index < count; index += 1) {
          const start = addDays(origin, index * span);
          const end = addDays(start, span - 1);
          list.push({
            start,
            end,
            counts: {},
            total: 0,
            esc: 0,
            label: dayMode
              ? formatMonthDayCn(start)
              : `${formatMonthDay(start)}–${formatMonthDay(end)}`,
            short: formatMonthDay(start),
          });
        }
        for (const task of this.scopedTasks) {
          const createdAt = Number(task.createdAt) || 0;
          if (!createdAt) continue;
          const offset = Math.round((startOfDay(createdAt) - origin) / DAY_MS);
          const index = Math.floor(offset / span);
          if (index < 0 || index >= count) continue;
          const bucket = list[index];
          const key = this.columnOf(task);
          bucket.counts[key] = (bucket.counts[key] || 0) + 1;
          bucket.total += 1;
          if (this.isOverdue(task)) bucket.esc += 1;
        }
        return list;
      },
      chartTotal() {
        return this.buckets.reduce((sum, bucket) => sum + bucket.total, 0);
      },
      digits() {
        return formatNumber(this.chartTotal).split('');
      },
      chartTotalLabel() {
        return `${this.mode === 'Day' ? '近 20 天' : '近 20 周'}新增 ${formatNumber(
          this.chartTotal
        )} 个任务`;
      },
      axisStart() {
        return this.buckets.length ? this.buckets[0].short : '';
      },
      axisEnd() {
        return this.buckets.length ? this.buckets[this.buckets.length - 1].short : '';
      },
      // 几何完全沿用参考实现：间隙先让步，柱不会细于 3px。
      chartLayout() {
        const width = this.plotW;
        const count = BUCKET_COUNT;
        const seriesCount = Math.max(1, this.series.length);
        if (!width) {
          return { cols: [], bw: 0, g: 0, r: 2.5, usable: 0 };
        }
        const gap = Math.max(1, Math.min(6, (width - 3 * count) / (count - 1)));
        const barWidth = (width - gap * (count - 1)) / count;
        const radius = Math.min(2.5, barWidth / 2);
        const maxTotal = Math.max(1, ...this.buckets.map((bucket) => bucket.total));
        const usable = Math.max(24, CH - LIFT - 2 - SEG_GAP * (seriesCount - 1));
        const scale = usable / maxTotal;
        const maxEsc = Math.max(1, ...this.buckets.map((bucket) => bucket.esc));
        const cols = this.buckets.map((bucket, index) => {
          let y = 0;
          const segs = [];
          for (const item of this.series) {
            const value = bucket.counts[item.id] || 0;
            if (!value) continue;
            const height = Math.max(2, value * scale);
            segs.push({ id: item.id, color: item.color, bottom: y, height });
            y += height + SEG_GAP;
          }
          return {
            index,
            left: index * (barWidth + gap),
            segs,
            top: segs.length ? y - SEG_GAP : 0,
            esc: bucket.esc ? Math.max(3, (bucket.esc / maxEsc) * (BH - LIFT - 2)) : 0,
          };
        });
        return { cols, bw: barWidth, g: gap, r: radius, usable };
      },
      ringWidth() {
        return this.chartLayout.bw + 6;
      },
      ringRadius() {
        return this.chartLayout.r + 3;
      },
      hoverBucket() {
        if (this.hover == null) return null;
        return this.buckets[this.hover] || null;
      },
      hoverTop() {
        const bucket = this.hoverBucket;
        if (!bucket) return [];
        return this.series
          .map((item) => ({ ...item, value: bucket.counts[item.id] || 0 }))
          .filter((item) => item.value > 0)
          .sort((left, right) => right.value - left.value)
          .slice(0, 2);
      },
      ringOffset() {
        const circumference = 2 * Math.PI * 72;
        return String(circumference * (1 - this.completionRate / 100));
      },
      // 完成率为 0 时不画圆头端点，否则圆环起点会多出一颗绿点。
      ringDash() {
        return this.completionRate > 0 ? '452.39' : '0 452.39';
      },
      emptyHint() {
        return this.mode === 'Day' ? '近 20 天还没有新增任务' : '近 20 周还没有新增任务';
      },
      weekDone() {
        const start = startOfWeek(this.now);
        return this.scopedTasks.filter((task) => {
          const at = Number(task.completedAt || task.finalizedAt) || 0;
          return at >= start;
        }).length;
      },
      lastWeekDone() {
        const start = addDays(startOfWeek(this.now), -7);
        const end = startOfWeek(this.now);
        return this.scopedTasks.filter((task) => {
          const at = Number(task.completedAt || task.finalizedAt) || 0;
          return at >= start && at < end;
        }).length;
      },
      weekDelta() {
        return this.weekDone - this.lastWeekDone;
      },
      recentDays() {
        const today = startOfDay(this.now);
        const origin = addDays(today, -(MINI_COUNT - 1));
        const days = [];
        for (let index = 0; index < MINI_COUNT; index += 1) {
          const start = addDays(origin, index);
          days.push({ start, count: 0, label: formatMonthDay(start), full: formatMonthDayCn(start) });
        }
        for (const task of this.scopedTasks) {
          const at = Number(task.completedAt || task.finalizedAt) || 0;
          if (!at) continue;
          const index = Math.round((startOfDay(at) - origin) / DAY_MS);
          if (index >= 0 && index < MINI_COUNT) days[index].count += 1;
        }
        const max = Math.max(1, ...days.map((day) => day.count));
        for (const day of days) day.ratio = day.count / max;
        return days;
      },
      recentTotal() {
        return this.recentDays.reduce((sum, day) => sum + day.count, 0);
      },
      dailyAvg() {
        return (this.recentTotal / MINI_COUNT).toFixed(1);
      },
      hoverDay() {
        if (this.miniHover == null) return null;
        return this.recentDays[this.miniHover] || null;
      },
      // 逾期置顶（按截止日临近），其余按最近更新排序，已完成任务自然沉到下面。
      taskRows() {
        return [...this.scopedTasks].sort((left, right) => {
          const leftLate = this.isOverdue(left) ? 0 : 1;
          const rightLate = this.isOverdue(right) ? 0 : 1;
          if (leftLate !== rightLate) return leftLate - rightLate;
          if (leftLate === 0) {
            return String(left.due || '').localeCompare(String(right.due || ''));
          }
          return (Number(right.updatedAt) || 0) - (Number(left.updatedAt) || 0);
        });
      },
      filteredRows() {
        if (this.statusFilter === 'all') return this.taskRows;
        if (this.statusFilter === 'overdue') {
          return this.taskRows.filter((task) => this.isOverdue(task));
        }
        return this.taskRows.filter((task) => this.columnOf(task) === this.statusFilter);
      },
      chips() {
        const list = [{ id: 'all', title: '全部', count: this.taskRows.length }];
        for (const item of this.series) {
          const count = this.taskRows.filter((task) => this.columnOf(task) === item.id).length;
          if (!count) continue;
          list.push({ id: item.id, title: item.title, count });
        }
        if (this.overdueCount) list.push({ id: 'overdue', title: '逾期', count: this.overdueCount });
        return list;
      },
    },
    watch: {
      chartTotal(value) {
        if (value === this._lastTotal) return;
        this._lastTotal = value;
        if (value > 0) this.gen += 1;
      },
    },
    created() {
      this._spring = null;
      this._raf = 0;
      this._lastFrame = 0;
      this._hoverSeen = false;
      this._grown = false;
      this._growFallback = 0;
      this._lastTotal = 0;
    },
    mounted() {
      this._spring = { x: 0, y: 0, h: 0, tx: 0, vx: 0, vy: 0, vh: 0, vtx: 0, target: null };
      this._lastTotal = this.chartTotal;
      if (typeof ResizeObserver !== 'undefined' && this.$refs.plot) {
        this._observer = new ResizeObserver(() => this.measure());
        this._observer.observe(this.$refs.plot);
      }
      this.measure();
      this._ticker = window.setInterval(() => {
        this.now = Date.now();
      }, 60000);
    },
    beforeUnmount() {
      if (this._observer) this._observer.disconnect();
      if (this._ticker) window.clearInterval(this._ticker);
      if (this._growFallback) window.clearTimeout(this._growFallback);
      this.stopSpring();
      this._observer = null;
      this._ticker = 0;
      this._growFallback = 0;
    },
    methods: {
      measure() {
        const plot = this.$refs.plot;
        if (!plot) return;
        const width = plot.clientWidth;
        if (width !== this.plotW) this.plotW = width;
        if (width > 0 && !this._grown) {
          // 首帧先画 0 高度，再放开，柱子从基线长出来；
          // 窗口被遮挡时 rAF 不触发，用定时器兜底直接落位。
          this._grown = true;
          window.requestAnimationFrame(() => {
            this.seen = true;
            if (this.hover != null) this.placeHover();
          });
          this._growFallback = window.setTimeout(() => {
            if (!this.seen) this.seen = true;
          }, 160);
        }
        if (this.hover != null) this.placeHover();
      },
      colorForColumn(id) {
        const item = this.series.find((entry) => entry.id === id);
        return item ? item.color : 'var(--bi-c-neutral-2)';
      },
      columnOf(task) {
        return task && task.finalizedAt ? 'done' : (task && task.columnId) || 'unknown';
      },
      isDone(task) {
        return Boolean(task && (task.columnId === 'done' || task.finalizedAt));
      },
      isOverdue(task) {
        return Boolean(
          task &&
            task.due &&
            task.due < this.todayKey &&
            task.columnId !== 'done' &&
            !task.finalizedAt
        );
      },
      statusTitle(task) {
        if (task.finalizedAt) return '大功告成';
        const item = this.series.find((entry) => entry.id === this.columnOf(task));
        return item ? item.title : '未分类';
      },
      statusColor(task) {
        return task.finalizedAt ? 'var(--bi-c4)' : this.colorForColumn(this.columnOf(task));
      },
      priorityLabel(priority) {
        return PRIORITY_LABELS[priority] || PRIORITY_LABELS.normal;
      },
      dueLabel(task) {
        if (!task.due) return '—';
        const parts = task.due.split('-').map(Number);
        if (!parts[0] || !parts[1] || !parts[2]) return task.due;
        const text = task.due === this.todayKey ? '今天' : `${parts[1]}/${parts[2]}`;
        return task.dueTime ? `${text} ${task.dueTime}` : text;
      },
      timeLabel(task) {
        const at = Number(task.finalizedAt || task.completedAt || task.updatedAt) || 0;
        if (!at) return '—';
        const date = new Date(at);
        return `${date.getMonth() + 1}/${date.getDate()} ${formatClock(at)}`;
      },
      taskSub(task) {
        const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
        if (!subtasks.length) return '';
        const done = subtasks.filter(
          (item) => item.done || item.status === 'done'
        ).length;
        return `子任务 ${done}/${subtasks.length}`;
      },
      barStyle(seg) {
        return {
          '--c': seg.color,
          bottom: `${BH + 1 + LIFT + (this.seen ? seg.bottom : 0)}px`,
          height: `${this.seen ? seg.height : 0}px`,
        };
      },
      escStyle(col) {
        return {
          top: `${CH + 1 + LIFT}px`,
          height: `${this.seen ? col.esc : 0}px`,
        };
      },
      miniHeight(day) {
        if (!day.count) return 0;
        return Math.max(3, Math.round(day.ratio * MINI_HEIGHT));
      },
      setMode(mode) {
        if (this.mode === mode) return;
        this.mode = mode;
        this.hover = null;
        this._hoverSeen = false;
        this.stopSpring();
      },
      onPlotDown(event) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch (error) {
          // 脚本环境或已释放的指针，忽略即可。
        }
        this.onPlotMove(event);
      },
      onPlotMove(event) {
        const plot = this.$refs.plot;
        if (!plot) return;
        const rect = plot.getBoundingClientRect();
        if (!rect.width) return;
        const index = Math.floor(((event.clientX - rect.left) / rect.width) * BUCKET_COUNT);
        const next = Math.max(0, Math.min(BUCKET_COUNT - 1, index));
        if (next === this.hover) return;
        const first = this.hover == null;
        this.hover = next;
        this.$nextTick(() => {
          if (first) this._hoverSeen = false;
          this.placeHover();
        });
      },
      onPlotUp(event) {
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch (error) {
          // 指针捕获可能已被浏览器收回。
        }
        if (event.pointerType !== 'mouse') this.onPlotLeave();
      },
      onPlotLeave() {
        this.hover = null;
        this._hoverSeen = false;
        this.stopSpring();
      },
      // 环和提示条：首次出现直接落位，之后用弹簧追过去。
      placeHover() {
        const spring = this._spring;
        const layout = this.chartLayout;
        const index = this.hover;
        if (!spring || index == null) return;
        const col = layout.cols[index];
        if (!col) return;
        const up = this.seen ? col.top : 0;
        const down = this.seen ? col.esc : 0;
        const x = col.left - 3;
        const y = CH - LIFT - up - 3;
        const height = up + LIFT + 1 + LIFT + down + 6;
        const right = col.left + layout.bw + 8;
        const fitsRight = right + TIP_W <= this.plotW;
        const fitsLeft = col.left - 8 - TIP_W >= 0;
        const tipX = fitsRight || !fitsLeft
          ? Math.min(this.plotW - TIP_W, right)
          : col.left - 8 - TIP_W;
        const target = { x, y, h: height, tx: Math.max(0, tipX) };
        if (!this._hoverSeen) {
          spring.x = target.x;
          spring.y = target.y;
          spring.h = target.h;
          spring.tx = target.tx;
          spring.vx = 0;
          spring.vy = 0;
          spring.vh = 0;
          spring.vtx = 0;
          this._hoverSeen = true;
          this.applyHover();
          return;
        }
        spring.target = target;
        this.startSpring();
      },
      startSpring() {
        if (this._raf) return;
        this._lastFrame = 0;
        this._raf = window.requestAnimationFrame(this.springFrame);
      },
      springFrame(timestamp) {
        const spring = this._spring;
        if (!spring || !spring.target) {
          this._raf = 0;
          return;
        }
        const dt = this._lastFrame
          ? Math.min(0.032, (timestamp - this._lastFrame) / 1000)
          : 1 / 60;
        this._lastFrame = timestamp;
        const target = spring.target;
        [spring.x, spring.vx] = springStep(spring.x, spring.vx, target.x, dt);
        [spring.y, spring.vy] = springStep(spring.y, spring.vy, target.y, dt);
        [spring.h, spring.vh] = springStep(spring.h, spring.vh, target.h, dt);
        [spring.tx, spring.vtx] = springStep(spring.tx, spring.vtx, target.tx, dt);
        const settled =
          Math.abs(spring.x - target.x) < 0.4 &&
          Math.abs(spring.vx) < 4 &&
          Math.abs(spring.y - target.y) < 0.4 &&
          Math.abs(spring.vy) < 4 &&
          Math.abs(spring.h - target.h) < 0.4 &&
          Math.abs(spring.vh) < 4 &&
          Math.abs(spring.tx - target.tx) < 0.4 &&
          Math.abs(spring.vtx) < 4;
        if (settled) {
          spring.x = target.x;
          spring.y = target.y;
          spring.h = target.h;
          spring.tx = target.tx;
          spring.vx = 0;
          spring.vy = 0;
          spring.vh = 0;
          spring.vtx = 0;
        }
        this.applyHover();
        if (settled) {
          this._raf = 0;
          spring.target = null;
          return;
        }
        this._raf = window.requestAnimationFrame(this.springFrame);
      },
      applyHover() {
        const spring = this._spring;
        if (!spring) return;
        const ring = this.$refs.ring;
        const tip = this.$refs.tip;
        if (ring) {
          ring.style.transform = `translate(${spring.x}px, ${spring.y}px)`;
          ring.style.height = `${spring.h}px`;
        }
        if (tip) tip.style.transform = `translateX(${spring.tx}px)`;
      },
      stopSpring() {
        if (this._raf) window.cancelAnimationFrame(this._raf);
        this._raf = 0;
        this._lastFrame = 0;
        if (this._spring) this._spring.target = null;
      },
      openTask(task) {
        this.$emit('open-task', task);
      },
    },
    template: `
      <main class="wb-main wb-bi-view" aria-label="数据看板">
        <header class="wb-pagebar bi-head">
          <div class="wb-page-title">
            <span class="wb-eyebrow">TASK ANALYTICS</span>
            <div class="wb-title-line">
              <h1>数据看板</h1>
              <span class="wb-page-hint">共 {{ total }} 个任务 · 更新于 {{ clock }}</span>
            </div>
          </div>
          <div class="bi-head-meta">
            <span>统计范围：全部任务</span>
            <i aria-hidden="true"></i>
            <span>不含回收站与抽屉隐藏</span>
          </div>
        </header>

        <div class="bi-scroll">
          <div class="bi-board">
            <article v-for="kpi in kpis" :key="kpi.id" class="bi-card bi-kpi">
              <div class="bi-kpi-label">
                <i aria-hidden="true" :style="{ '--c': kpi.color }"></i>{{ kpi.label }}
              </div>
              <div class="bi-kpi-value">
                <b class="bi-kpi-num">{{ kpi.value }}</b>
                <span class="bi-kpi-unit">个</span>
              </div>
              <div class="bi-kpi-foot" :class="{ 'is-alert': kpi.alert }">{{ kpi.foot }}</div>
            </article>

            <section class="bi-card bi-chart" aria-label="任务流量">
              <div class="bi-head">
                <div class="bi-titles"><div class="bi-title">任务流量</div></div>
                <div class="bi-seg" :data-mode="mode" role="tablist" aria-label="统计粒度">
                  <span class="bi-seg-thumb" aria-hidden="true"></span>
                  <button
                    type="button"
                    role="tab"
                    class="bi-seg-tab"
                    :aria-selected="mode === 'Day'"
                    :data-on="mode === 'Day' ? true : null"
                    @click="setMode('Day')"
                  >Day</button>
                  <button
                    type="button"
                    role="tab"
                    class="bi-seg-tab"
                    :aria-selected="mode === 'Week'"
                    :data-on="mode === 'Week' ? true : null"
                    @click="setMode('Week')"
                  >Week</button>
                </div>
              </div>

              <div class="bi-figure">
                <span class="bi-num" :aria-label="chartTotalLabel">
                  <span
                    v-for="(char, index) in digits"
                    :key="gen + '-' + index"
                    class="bi-digit"
                    :data-pop="gen > 0 ? true : null"
                    :style="{ '--i': index }"
                    aria-hidden="true"
                  >{{ char }}</span>
                </span>
                <span class="bi-unit">个新增</span>
              </div>

              <div
                ref="plot"
                class="bi-plot"
                :data-scrub="hover !== null ? true : null"
                @pointerdown="onPlotDown"
                @pointermove="onPlotMove"
                @pointerup="onPlotUp"
                @pointercancel="onPlotLeave"
                @pointerleave="onPlotLeave"
              >
                <span class="bi-base" :style="{ top: '104px' }" aria-hidden="true"></span>
                <span v-if="!chartTotal" class="bi-chart-empty">{{ emptyHint }}</span>
                <div
                  v-for="col in chartLayout.cols"
                  :key="col.index"
                  class="bi-col"
                  :data-on="hover === col.index ? true : null"
                  :style="{ left: col.left + 'px', width: chartLayout.bw + 'px', '--i': col.index }"
                >
                  <span
                    v-for="seg in col.segs"
                    :key="seg.id"
                    class="bi-bar"
                    :style="barStyle(seg)"
                  ></span>
                  <span class="bi-esc" :style="escStyle(col)"></span>
                </div>
                <span
                  ref="ring"
                  class="bi-ring"
                  aria-hidden="true"
                  :style="{ width: ringWidth + 'px', borderRadius: ringRadius + 'px' }"
                ></span>
                <div ref="tip" class="bi-tip" aria-hidden="true">
                  <template v-if="hoverBucket">
                    <div class="bi-tip-head">
                      <span>{{ hoverBucket.label }}</span>
                      <b>{{ hoverBucket.total }}</b>
                    </div>
                    <div v-for="row in hoverTop" :key="row.id" class="bi-tip-row">
                      <i :style="{ '--c': row.color }"></i>
                      <span>{{ row.title }}</span>
                      <b>{{ row.value }}</b>
                    </div>
                    <div class="bi-tip-row" data-esc>
                      <i></i>
                      <span>逾期</span>
                      <b>{{ hoverBucket.esc }}</b>
                    </div>
                  </template>
                </div>
              </div>

              <div class="bi-axis">
                <span>{{ axisStart }}</span>
                <span>{{ axisEnd }}</span>
              </div>
            </section>

            <section class="bi-card bi-progress" aria-label="完成进度">
              <div class="bi-head">
                <div class="bi-titles"><div class="bi-title">完成进度</div></div>
                <span class="bi-meta">全部任务</span>
              </div>
              <div class="bi-progress-body">
                <div class="bi-ring-wrap">
                  <svg viewBox="0 0 168 168" aria-hidden="true">
                    <circle class="bi-ring-track" cx="84" cy="84" r="72"></circle>
                    <circle
                      class="bi-ring-fill"
                      cx="84"
                      cy="84"
                      r="72"
                      :style="{ strokeDasharray: ringDash, strokeDashoffset: ringOffset }"
                    ></circle>
                  </svg>
                  <div class="bi-ring-center">
                    <b>{{ completionRate }}<small>%</small></b>
                    <span>完成率</span>
                  </div>
                </div>
                <dl class="bi-progress-stats">
                  <div><dt>已完成</dt><dd>{{ doneCount }}</dd></div>
                  <div><dt>未完成</dt><dd>{{ total - doneCount }}</dd></div>
                  <div>
                    <dt>逾期</dt>
                    <dd :class="{ 'is-alert': overdueCount > 0 }">{{ overdueCount }}</dd>
                  </div>
                  <div><dt>平均完成用时</dt><dd>{{ avgCycle }}</dd></div>
                </dl>
              </div>
              <p class="bi-progress-foot">
                本周完成 <b>{{ weekDone }}</b> 个
                <em v-if="weekDelta !== 0" :class="weekDelta > 0 ? 'up' : 'down'">
                  较上周 {{ weekDelta > 0 ? '+' : '' }}{{ weekDelta }}
                </em>
              </p>
            </section>

            <section class="bi-card bi-tasks" aria-label="任务状态明细">
              <div class="bi-tasks-head">
                <div class="bi-titles"><div class="bi-title">任务状态</div></div>
                <span class="bi-count">{{ filteredRows.length }} / {{ taskRows.length }}</span>
              </div>
              <div class="bi-chips" role="tablist" aria-label="按任务状态筛选">
                <button
                  v-for="chip in chips"
                  :key="chip.id"
                  type="button"
                  role="tab"
                  class="bi-chip"
                  :class="{ active: statusFilter === chip.id }"
                  :aria-selected="statusFilter === chip.id"
                  @click="statusFilter = chip.id"
                >{{ chip.title }}<b>{{ chip.count }}</b></button>
              </div>

              <div class="bi-table">
                <div class="bi-thead" aria-hidden="true">
                  <span>任务</span>
                  <span>状态</span>
                  <span>优先级</span>
                  <span>截止</span>
                  <span>更新</span>
                </div>
                <div v-if="filteredRows.length" class="bi-list">
                  <button
                    v-for="task in filteredRows"
                    :key="task.id"
                    type="button"
                    class="bi-row"
                    @click="openTask(task)"
                  >
                    <span class="bi-cell-main">
                      <span class="bi-row-title">{{ task.title }}</span>
                      <span v-if="taskSub(task)" class="bi-row-sub">{{ taskSub(task) }}</span>
                    </span>
                    <span class="bi-status" :class="{ 'is-achieved': task.finalizedAt }">
                      <i aria-hidden="true" :style="{ '--c': statusColor(task) }"></i>
                      {{ statusTitle(task) }}
                    </span>
                    <span class="bi-prio" :data-p="task.priority">{{ priorityLabel(task.priority) }}</span>
                    <span class="bi-due" :class="{ 'is-overdue': isOverdue(task) }">{{ dueLabel(task) }}</span>
                    <span class="bi-time">{{ timeLabel(task) }}</span>
                  </button>
                </div>
                <div v-else class="bi-empty">
                  <p>{{ taskRows.length ? '没有符合该状态的任务。' : '还没有任务，去创建第一个吧。' }}</p>
                  <button v-if="!taskRows.length" type="button" class="bi-cta" @click="$emit('open-board')">
                    回到看板
                  </button>
                </div>
              </div>
            </section>

            <div class="bi-rail">
              <section class="bi-card bi-dist" aria-label="状态分布">
                <div class="bi-head">
                  <div class="bi-titles"><div class="bi-title">状态分布</div></div>
                  <span class="bi-meta">共 {{ total }} 个任务</span>
                </div>
                <div v-if="total" class="bi-dist-bar">
                  <span
                    v-for="row in distribution"
                    v-show="row.count"
                    :key="row.id"
                    class="bi-dist-seg"
                    :class="{ 'is-dim': hoverDist !== null && hoverDist !== row.id }"
                    :style="{ flexGrow: row.count, '--c': row.color }"
                  ></span>
                </div>
                <div v-else class="bi-dist-empty">暂无任务数据</div>
                <div class="bi-dist-list">
                  <div
                    v-for="row in distribution"
                    :key="row.id"
                    class="bi-dist-row"
                    @mouseenter="hoverDist = row.id"
                    @mouseleave="hoverDist = null"
                  >
                    <i aria-hidden="true" :style="{ '--c': row.color }"></i>
                    <span>{{ row.title }}</span>
                    <b>{{ row.count }}</b>
                    <em>{{ row.pct }}%</em>
                  </div>
                </div>
              </section>

              <section class="bi-card bi-recent" aria-label="近期完成">
                <div class="bi-head">
                  <div class="bi-titles"><div class="bi-title">近期完成</div></div>
                  <span class="bi-meta">
                    {{ hoverDay ? hoverDay.full + ' · ' + hoverDay.count + ' 个' : '近 30 天' }}
                  </span>
                </div>
                <div class="bi-mini" :data-scrub="miniHover !== null ? true : null">
                  <div
                    v-for="(day, index) in recentDays"
                    :key="day.start"
                    class="bi-mini-col"
                    :data-on="miniHover === index ? true : null"
                    @mouseenter="miniHover = index"
                    @mouseleave="miniHover = null"
                  >
                    <span
                      class="bi-mini-bar"
                      :style="{ height: miniHeight(day) + 'px', '--i': index }"
                    ></span>
                  </div>
                </div>
                <div class="bi-mini-foot">
                  <span>近 30 天完成 <b>{{ recentTotal }}</b> 个</span>
                  <span>日均 <b>{{ dailyAvg }}</b></span>
                  <span>本周 <b>{{ weekDone }}</b></span>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>
    `,
  };

  window.MiBiBoard = MiBiBoard;
})();
