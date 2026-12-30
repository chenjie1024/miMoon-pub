// 专注时长刻度尺：拖动 / 惯性滑动 / 吸附到整分钟。
// 交互参考时间刻度尺（time scrubber）：内容在固定中心指针下滑动，松手后滑到最近的一分钟。

(function () {
  const { computed, onBeforeUnmount, onMounted, ref, watch } = Vue;

  // 刻度密度：每分钟 5px；窗口约 520px 时一次能看到约 100 分钟。
  const PX_PER_MIN = 5;
  const SNAP_MS = 180;
  const FRICTION = 0.94;
  const MIN_VELOCITY = 0.0012;
  const MAX_VELOCITY = 0.4;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  const FocusScrubber = {
    props: {
      modelValue: { type: Number, default: 25 },
      min: { type: Number, default: 5 },
      max: { type: Number, default: 120 },
      disabled: Boolean,
    },
    emits: ['update:modelValue'],
    template: `
      <div class="fs" :class="{ 'is-disabled': disabled }">
        <div class="fs-card" :class="{ 'is-dragging': dragging }">
          <div class="fs-value" aria-hidden="true">
            <span class="fs-number">{{ displayValue }}</span>
            <span class="fs-unit">分钟</span>
          </div>
          <div
            ref="viewportRef"
            class="fs-viewport"
            :class="{ 'is-dragging': dragging }"
            role="slider"
            tabindex="0"
            aria-label="每轮专注时长（分钟）"
            :aria-valuemin="lower"
            :aria-valuemax="upper"
            :aria-valuenow="displayValue"
            :aria-valuetext="displayValue + ' 分钟'"
            :aria-disabled="disabled"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
            @wheel.prevent="onWheel"
            @keydown="onKeydown"
          >
            <div class="fs-tape" :style="tapeStyle">
              <span
                v-for="tick in ticks"
                :key="'tick-' + tick.value"
                class="fs-tick"
                :class="tick.tone"
                :style="{ left: tick.x + 'px', height: tick.height + 'px' }"
              ></span>
              <span
                v-for="label in labels"
                :key="'label-' + label.value"
                class="fs-label"
                :style="{ left: label.x + 'px' }"
              >{{ label.value }}</span>
            </div>
            <span class="fs-glow" aria-hidden="true"></span>
            <span class="fs-needle" aria-hidden="true"></span>
          </div>
        </div>
        <p class="fs-hint">
          <span>左右拖动刻度尺，松手滑到最近的分钟</span>
          <span>滚轮 / ← → 微调</span>
        </p>
      </div>
    `,
    setup(props, { emit }) {
      const lower = computed(() => Math.min(Number(props.min) || 5, Number(props.max) || 120));
      const upper = computed(() => Math.max(Number(props.min) || 5, Number(props.max) || 120));
      const initial = clamp(Number(props.modelValue) || 25, lower.value, upper.value);
      const current = ref(initial);
      const dragging = ref(false);
      const viewportRef = ref(null);
      const viewportWidth = ref(520);
      let raf = 0;
      let animationToken = 0;
      let lastEmitted = Math.round(initial);
      let resizeObserver = null;
      let lastX = 0;
      let lastT = 0;
      let velocity = 0;
      let pointerId = null;

      const displayValue = computed(() => Math.round(current.value));

      // 刻度尺整体平移：当前分钟始终对齐中心指针。
      const tapeStyle = computed(() => ({
        transform: `translateX(${viewportWidth.value / 2 - (current.value - lower.value) * PX_PER_MIN}px)`,
      }));

      const ticks = computed(() => {
        const list = [];
        for (let value = lower.value; value <= upper.value; value += 1) {
          const major = value % 15 === 0;
          const mid = value % 5 === 0;
          list.push({
            value,
            x: (value - lower.value) * PX_PER_MIN,
            tone: major ? 'major' : mid ? 'mid' : 'minor',
            height: major ? 19 : mid ? 12 : 7,
          });
        }
        return list;
      });

      // 每 30 分钟一个标签；两端补上 5 和 120，边缘不留空。
      const labels = computed(() => {
        const list = [{ value: lower.value, x: 0 }];
        for (let value = Math.ceil(lower.value / 30) * 30; value <= upper.value; value += 30) {
          if (value !== lower.value) list.push({ value, x: (value - lower.value) * PX_PER_MIN });
        }
        if (upper.value % 30 !== 0) {
          list.push({ value: upper.value, x: (upper.value - lower.value) * PX_PER_MIN });
        }
        return list;
      });

      function emitValue(force = false) {
        const value = Math.round(current.value);
        if (!force && value === lastEmitted) return;
        lastEmitted = value;
        emit('update:modelValue', value);
      }

      function cancelAnimation() {
        // 自增 token：即使某个已经排队的帧逃过 cancelAnimationFrame，也不会再改数值。
        animationToken += 1;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      }

      function measure() {
        const el = viewportRef.value;
        if (el && el.clientWidth) viewportWidth.value = el.clientWidth;
      }

      // 吸附动画：从松手位置滑到最近整数分钟。
      function startSnap(target) {
        cancelAnimation();
        const token = animationToken;
        const from = current.value;
        const to = clamp(target, lower.value, upper.value);
        if (Math.abs(to - from) < 0.02) {
          current.value = to;
          emitValue(true);
          return;
        }
        const started = performance.now();
        const step = (now) => {
          if (token !== animationToken) return;
          const t = Math.min(1, (now - started) / SNAP_MS);
          const eased = 1 - Math.pow(1 - t, 3);
          current.value = from + (to - from) * eased;
          emitValue();
          if (t < 1) {
            raf = requestAnimationFrame(step);
          } else {
            raf = 0;
            current.value = to;
            emitValue(true);
          }
        };
        raf = requestAnimationFrame(step);
      }

      // 惯性：按松手速度继续滑，摩擦衰减后再吸附。
      function startMomentum() {
        cancelAnimation();
        const token = animationToken;
        let last = performance.now();
        const step = (now) => {
          if (token !== animationToken) return;
          const dt = Math.min(48, Math.max(1, now - last));
          last = now;
          const next = current.value + velocity * dt;
          if (next <= lower.value || next >= upper.value) {
            current.value = clamp(next, lower.value, upper.value);
            velocity = 0;
            emitValue();
            startSnap(Math.round(current.value));
            return;
          }
          current.value = next;
          velocity *= Math.pow(FRICTION, dt / 16.7);
          emitValue();
          if (Math.abs(velocity) < 0.00045) {
            startSnap(Math.round(current.value));
            return;
          }
          raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      }

      function onPointerDown(event) {
        if (props.disabled || event.button !== 0) return;
        cancelAnimation();
        dragPointer(event);
      }

      function dragPointer(event) {
        dragging.value = true;
        pointerId = event.pointerId;
        lastX = event.clientX;
        lastT = performance.now();
        velocity = 0;
        const el = viewportRef.value;
        if (el && el.setPointerCapture) {
          try {
            el.setPointerCapture(pointerId);
          } catch {
            // 某些环境不支持指针捕获，继续用 pointermove 即可。
          }
        }
        if (el && el.focus) el.focus({ preventScroll: true });
      }

      function onPointerMove(event) {
        if (!dragging.value || event.pointerId !== pointerId) return;
        const now = performance.now();
        const dx = event.clientX - lastX;
        const dt = Math.max(1, now - lastT);
        if (!dx) return;
        const next = clamp(current.value - dx / PX_PER_MIN, lower.value, upper.value);
        // 顶到边界就清掉速度，避免松手后还往外滑。
        velocity =
          next === lower.value || next === upper.value
            ? 0
            : clamp(-dx / PX_PER_MIN / dt, -MAX_VELOCITY, MAX_VELOCITY);
        current.value = next;
        emitValue();
        lastX = event.clientX;
        lastT = now;
      }

      function onPointerUp(event) {
        if (!dragging.value) return;
        dragging.value = false;
        const el = viewportRef.value;
        if (el && pointerId != null && el.releasePointerCapture) {
          try {
            el.releasePointerCapture(pointerId);
          } catch {
            // 指针已释放时忽略。
          }
        }
        pointerId = null;
        // 松手前停顿过就不该再按旧速度飞出去（真实拖拽经常先停一下再松手）。
        if (performance.now() - lastT > 90) velocity = 0;
        const reduced =
          window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduced) {
          current.value = Math.round(current.value);
          emitValue(true);
          return;
        }
        if (Math.abs(velocity) >= MIN_VELOCITY) {
          startMomentum();
        } else {
          startSnap(Math.round(current.value));
        }
        if (event && event.pointerId != null) event.preventDefault();
      }

      function onWheel(event) {
        if (props.disabled) return;
        cancelAnimation();
        const step = event.shiftKey ? 5 : 1;
        const direction = event.deltaY > 0 ? -1 : 1;
        current.value = clamp(
          Math.round(current.value) + direction * step,
          lower.value,
          upper.value
        );
        emitValue(true);
      }

      function onKeydown(event) {
        if (props.disabled) return;
        const step = event.shiftKey ? 5 : 1;
        let next = null;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current.value - step;
        else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current.value + step;
        else if (event.key === 'PageDown') next = current.value - 10;
        else if (event.key === 'PageUp') next = current.value + 10;
        else if (event.key === 'Home') next = lower.value;
        else if (event.key === 'End') next = upper.value;
        if (next == null) return;
        event.preventDefault();
        cancelAnimation();
        current.value = clamp(Math.round(next), lower.value, upper.value);
        emitValue(true);
      }

      watch(
        () => props.modelValue,
        (next) => {
          const value = clamp(Number(next) || lower.value, lower.value, upper.value);
          if (Math.round(value) === Math.round(current.value)) return;
          cancelAnimation();
          current.value = value;
          lastEmitted = Math.round(value);
        }
      );

      watch([lower, upper], () => {
        cancelAnimation();
        current.value = clamp(current.value, lower.value, upper.value);
        emitValue(true);
      });

      onMounted(() => {
        measure();
        if (typeof ResizeObserver === 'function' && viewportRef.value) {
          resizeObserver = new ResizeObserver(measure);
          resizeObserver.observe(viewportRef.value);
        }
      });

      onBeforeUnmount(() => {
        cancelAnimation();
        if (resizeObserver) resizeObserver.disconnect();
      });

      return {
        lower,
        upper,
        current,
        dragging,
        viewportRef,
        displayValue,
        tapeStyle,
        ticks,
        labels,
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onWheel,
        onKeydown,
      };
    },
  };

  window.MiFocusScrubber = FocusScrubber;
})();
