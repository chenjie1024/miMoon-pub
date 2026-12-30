// 设置页数字滚轮：借用 Bencho rolling-counter 的逐位进位与弹簧手感。
(function () {
  const { reactive, ref, computed, watch, onMounted, onBeforeUnmount } = Vue;
  const CELL_HEIGHT = 26;

  const RollingCounter = {
    props: {
      modelValue: { type: Number, default: 0 },
      min: { type: Number, default: 0 },
      max: { type: Number, default: 100 },
      digits: { type: Number, default: 0 },
      bounce: { type: Number, default: 45 },
      stagger: { type: Number, default: 45 },
      blur: { type: Number, default: 50 },
    },
    emits: ['update:modelValue', 'change'],
    template: `
      <div
        class="mi-rct"
        role="spinbutton"
        tabindex="0"
        :aria-valuenow="value"
        :aria-valuemin="min"
        :aria-valuemax="max"
        :aria-label="'数值，' + value"
        @keydown.up.prevent="nudge(1)"
        @keydown.down.prevent="nudge(-1)"
      >
        <button
          class="mi-rct-btn"
          type="button"
          aria-label="减少"
          @pointerdown.prevent="startHold(-1)"
          @pointerup="stopHold"
          @pointerleave="stopHold"
          @pointercancel="stopHold"
          @lostpointercapture="stopHold"
          @keydown.enter.prevent="nudge(-1)"
          @keydown.space.prevent="nudge(-1)"
        >−</button>

        <div
          class="mi-rct-num"
          @pointerdown.prevent="startDrag"
          @pointermove="onDragMove"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @lostpointercapture="endDrag"
        >
          <span
            v-for="column in displayColumns"
            :key="'column-' + column.place"
            class="mi-rct-pair"
          >
            <span class="mi-rct-col" :data-on="isActive(column.place) || undefined">
              <span
                class="mi-rct-strip"
                :style="{
                  transform: 'translateY(' + (-mod10(column.pos) * cellHeight) + 'px)',
                  filter: column.blur > 0.15 ? 'blur(' + column.blur.toFixed(2) + 'px)' : '',
                }"
              >
                <span v-for="(digit, index) in stripDigits" :key="index">{{ digit }}</span>
              </span>
            </span>
          </span>
        </div>

        <button
          class="mi-rct-btn"
          type="button"
          aria-label="增加"
          @pointerdown.prevent="startHold(1)"
          @pointerup="stopHold"
          @pointerleave="stopHold"
          @pointercancel="stopHold"
          @lostpointercapture="stopHold"
          @keydown.enter.prevent="nudge(1)"
          @keydown.space.prevent="nudge(1)"
        >+</button>
      </div>
    `,
    setup(props, { emit }) {
      const clampValue = (value) =>
        Math.max(props.min, Math.min(props.max, Math.round(Number(value) || 0)));
      const startValue = clampValue(props.modelValue);
      const value = ref(startValue);
      const columns = reactive([]);
      const stripDigits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0];
      const reducedMotion =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let raf = 0;
      let holdTimer = 0;
      let holdStartedAt = 0;
      let drag = null;

      // 计算当前控件需要展示的位数。
      function digitCount() {
        return Math.max(1, props.digits || String(props.max).length);
      }

      // 构建每位数字的当前位置。
      function buildColumns() {
        const count = digitCount();
        const current = value.value;
        columns.splice(
          0,
          columns.length,
          ...Array.from({ length: count }, (_, place) => {
            const digit = Math.floor(current / 10 ** place);
            return {
              place,
              pos: digit,
              target: digit,
              next: digit,
              velocity: 0,
              due: 0,
              blur: 0,
            };
          })
        );
      }

      // 计算某个数字位是否显示。
      function isActive(place) {
        return String(value.value).length > place;
      }

      // 取个位用于滚动带位置。
      function mod10(number) {
        return ((number % 10) + 10) % 10;
      }

      // 用与参考组件一致的弹簧参数推进数字。
      function runSpring(now = performance.now()) {
        raf = 0;
        const previous = runSpring.lastAt || now;
        const delta = Math.min(2.5, Math.max(0.1, (now - previous) / 16.67));
        runSpring.lastAt = now;
        let moving = false;
        const stiffness = 0.08 + (props.bounce / 100) * 0.16;
        const damping = 0.62 + (props.bounce / 100) * 0.2;
        for (const column of columns) {
          if (column.due) {
            if (now >= column.due) {
              column.target = column.next;
              column.due = 0;
            } else {
              moving = true;
            }
          }
          const difference = column.target - column.pos;
          if (Math.abs(difference) > 24) {
            column.pos += Math.round((difference - Math.sign(difference) * 24) / 10) * 10;
          }
          column.velocity += (column.target - column.pos) * stiffness * delta;
          column.velocity *= damping ** delta;
          column.pos += column.velocity * delta;
          column.blur = Math.min(3, Math.abs(column.velocity) * 2.4 * (props.blur / 50));
          if (Math.abs(column.target - column.pos) < 0.004 && Math.abs(column.velocity) < 0.004) {
            column.pos = column.target;
            column.velocity = 0;
            column.blur = 0;
          } else {
            moving = true;
          }
        }
        if (moving) raf = requestAnimationFrame(runSpring);
        else runSpring.lastAt = 0;
      }

      // 启动逐位滚动。
      function startSpring() {
        if (reducedMotion) {
          for (const column of columns) {
            column.pos = column.next;
            column.target = column.next;
            column.velocity = 0;
            column.due = 0;
            column.blur = 0;
          }
          return;
        }
        if (!raf) {
          runSpring.lastAt = 0;
          raf = requestAnimationFrame(runSpring);
        }
      }

      // 设置数值并触发滚动。
      function setValue(next, animate = true, notify = true) {
        const normalized = clampValue(next);
        if (normalized === value.value) return;
        value.value = normalized;
        const now = performance.now();
        for (const column of columns) {
          column.next = Math.floor(normalized / 10 ** column.place);
          column.due = animate ? now + column.place * props.stagger : 0;
        }
        if (notify) {
          emit('update:modelValue', normalized);
          emit('change', normalized);
        }
        if (animate) startSpring();
        else {
          for (const column of columns) {
            column.pos = column.next;
            column.target = column.next;
            column.velocity = 0;
            column.due = 0;
            column.blur = 0;
          }
        }
      }

      // 点击或长按加减一。
      function nudge(direction) {
        stopHold();
        setValue(value.value + direction);
      }

      // 开始长按加速。
      function startHold(direction) {
        stopHold();
        holdStartedAt = performance.now();
        setValue(value.value + direction);
        const repeat = () => {
          const elapsed = performance.now() - holdStartedAt;
          setValue(value.value + direction * (elapsed > 1500 ? 10 : 1));
          holdTimer = window.setTimeout(repeat, elapsed > 900 ? 55 : 90);
        };
        holdTimer = window.setTimeout(repeat, 380);
      }

      // 结束长按。
      function stopHold() {
        if (holdTimer) {
          window.clearTimeout(holdTimer);
          holdTimer = 0;
        }
      }

      // 开始拖拽数字。
      function startDrag(event) {
        drag = {
          startY: event.clientY,
          startValue: value.value,
          steps: 0,
        };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {}
      }

      // 根据纵向拖动步进数字。
      function onDragMove(event) {
        if (!drag) return;
        const delta = drag.startY - event.clientY;
        const steps = Math.trunc(delta / 12);
        if (steps !== drag.steps) {
          drag.steps = steps;
          setValue(drag.startValue + steps);
        }
      }

      // 结束拖拽。
      function endDrag(event) {
        if (!drag) return;
        drag = null;
        try {
          event.currentTarget.releasePointerCapture(event.pointerId);
        } catch {}
      }

      const displayColumns = computed(() => [...columns].reverse());

      watch(
        () => props.modelValue,
        (next) => setValue(next, true, false)
      );

      watch(
        () => [props.min, props.max, props.digits],
        () => {
          if (columns.length !== digitCount()) buildColumns();
          setValue(value.value, true, false);
        }
      );

      onMounted(() => {
        buildColumns();
      });

      onBeforeUnmount(() => {
        stopHold();
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      });

      return {
        value,
        columns,
        displayColumns,
        stripDigits,
        cellHeight: CELL_HEIGHT,
        isActive,
        mod10,
        nudge,
        startHold,
        stopHold,
        startDrag,
        onDragMove,
        endDrag,
      };
    },
  };

  window.MiRollingCounter = RollingCounter;
})();
