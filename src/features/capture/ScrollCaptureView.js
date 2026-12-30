window.MiScrollCaptureView = {
  props: ['display', 'selection'],
  emits: ['edit', 'close'],
  template: `
    <aside class="capture-pane scroll-preview" ref="bar" :style="{ maxHeight: display.bounds.height - 24 + 'px' }">
      <header><strong>长截图</strong><button class="end" @click="close">取消</button></header>
      <canvas ref="preview"></canvas>
      <span role="status" :class="{ warning }">{{ warning || hint }}</span>
      <footer><button v-if="paused" :disabled="!ready" @click="resume">继续</button>
        <button v-else :disabled="!ready || !canUndo" @click="undo">撤回</button>
        <button class="primary end" @click="finish" :disabled="!ready">完成</button></footer>
    </aside>`,
  setup(props, { emit }) {
    const { ref, onMounted, onBeforeUnmount } = Vue;
    const bar = ref(null);
    const preview = ref(null);
    const hint = ref('正在准备');
    const warning = ref('');
    const ready = ref(false);
    const canUndo = ref(false);
    const paused = ref(false);
    const stream = window.MiCaptureStream('scroll', props.display, props.selection);
    // 选区使用屏幕物理像素，面板使用显示器内的 DIP。窗口缩小后不能再用视口宽度定位。
    const left =
      props.selection.x > props.display.width - props.selection.x - props.selection.width;
    const controls = window.MiCaptureControls(bar, ({ width, height }) => ({
      x: left ? 12 : props.display.bounds.width - width - 12,
      y: 12,
      width,
      height: Math.ceil(height),
    }));
    const offAction = window.mimoon.onShotAction((action) => {
      if (action === 'cancel-scroll') close();
    });
    const { displacement, extend } = window.MiScrollStitch;
    let previous, axis, composite, lastUndo;
    let range = { position: 0, min: 0, max: 0 };
    let drift = 0;
    let crop = 0;
    function updateHint() {
      hint.value = axis
        ? (axis === 'x' ? '横向 ' : '纵向 ') + composite.width + ' × ' + composite.height
        : '滚动页面或沿横向、纵向拖动';
    }
    function render() {
      const canvas = preview.value;
      const ratio = Math.min(300 / composite.width, 620 / composite.height);
      canvas.width = Math.max(1, Math.round(composite.width * ratio));
      canvas.height = Math.max(1, Math.round(composite.height * ratio));
      canvas.getContext('2d').drawImage(composite, 0, 0, canvas.width, canvas.height);
      updateHint();
    }
    function alignmentHint(move) {
      if (move?.reason === 'drift') {
        return move.axis === 'x' ? '上下偏移过大，请移回原高度' : '左右偏移过大，请移回原位置';
      }
      if (move?.reason === 'ambiguous') return '画面重复，请稍微退回';
      if (move?.reason === 'speed') return '移动过快，请慢慢退回';
      return '移动过快或未对齐，请慢慢移回';
    }
    function append(canvas, next, move, growth) {
      const horizontal = move.axis === 'x';
      // 用全程共有的横截面拼接。裁掉侧移后缺失的窄边，不拉伸画面或填充空白。
      const length = horizontal ? canvas.width : canvas.height;
      const span = horizontal ? canvas.height : canvas.width;
      const oldSpan = horizontal ? composite.height : composite.width;
      const start = Math.max(crop, move.drift);
      const shared = Math.min(crop + oldSpan, move.drift + span) - start;
      const result = document.createElement('canvas');
      const width = horizontal ? composite.width + growth : shared;
      const height = horizontal ? shared : composite.height + growth;
      if (width * height > 32000000 || Math.max(width, height) > 30000) {
        warning.value = '已达尺寸上限，请完成';
        return false;
      }
      result.width = width;
      result.height = height;
      const ctx = result.getContext('2d');
      const oldStart = range.min - next.min;
      const newStart = next.position - next.min;
      const oldCross = crop - start;
      const newCross = start - move.drift;
      ctx.drawImage(composite, horizontal ? oldStart : oldCross, horizontal ? oldCross : oldStart);
      // 在滚动正文的重叠区中部接缝，避开固定页头和页脚。
      const seam = Math.floor(move.center + (oldStart ? growth : -growth) / 2);
      const from = oldStart ? 0 : seam;
      const copyLength = oldStart ? seam : length - seam;
      const sx = horizontal ? from : newCross;
      const sy = horizontal ? newCross : from;
      const sw = horizontal ? copyLength : width;
      const sh = horizontal ? height : copyLength;
      const dx = horizontal ? newStart + from : 0;
      const dy = horizontal ? 0 : newStart + from;
      ctx.drawImage(canvas, sx, sy, sw, sh, dx, dy, sw, sh);
      lastUndo = { composite, range, previous, axis, drift, crop };
      canUndo.value = true;
      composite = result;
      crop = start;
      return true;
    }
    function snapshot() {
      const canvas = stream.frame();
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      if (!previous) {
        composite = document.createElement('canvas');
        composite.width = canvas.width;
        composite.height = canvas.height;
        composite.getContext('2d').putImageData(pixels, 0, 0);
        previous = pixels;
        render();
        return;
      }
      const move = displacement(previous, pixels, axis, drift);
      if (!move || move.reason) {
        warning.value = alignmentHint(move);
        return;
      }
      warning.value = '';
      if (!move.delta) return;
      const next = extend(range, move.delta);
      const growth = next.max - next.min - (range.max - range.min);
      if (growth && !append(canvas, next, move, growth)) return;
      axis = move.axis;
      drift = move.drift;
      range = next;
      previous = pixels;
      if (growth) render();
    }
    function undo() {
      ({ composite, range, previous, axis, drift, crop } = lastUndo);
      lastUndo = null;
      canUndo.value = false;
      render();
      // 等用户滚回后再继续，防止下一帧立即把刚撤掉的内容加回来。
      stream.pauseFrames();
      warning.value = '';
      hint.value = '已撤回，滚回后点击继续';
      paused.value = true;
    }
    function sample() {
      try {
        snapshot();
      } catch (error) {
        console.error('scroll capture failed', error);
        stream.pauseFrames();
        warning.value = '';
        hint.value = '采集已停止，可保留当前结果';
      }
    }
    function resume() {
      paused.value = false;
      updateHint();
      stream.watchFrames(sample);
      sample();
    }
    async function finish() {
      // 用户可能在限频等待期间点击完成。已撤回或停采时保留当前预览。
      if (stream.pauseFrames()) sample();
      ready.value = false;
      const blob = await new Promise((resolve) => composite.toBlob(resolve));
      if (!blob) {
        warning.value = '';
        hint.value = '图片过大，请撤回';
        ready.value = true;
        return;
      }
      await stream.dispose();
      emit('edit', { buffer: new Uint8Array(await blob.arrayBuffer()) });
    }
    function close() {
      emit('close');
    }
    onMounted(async () => {
      try {
        await stream.start({
          region: true,
          ended: () => {
            stream.pauseFrames();
            warning.value = '';
            hint.value = '采集源已关闭';
          },
        });
        await controls.show();
        if (!bar.value) return;
        snapshot();
        ready.value = true;
        stream.watchFrames(sample);
      } catch (error) {
        console.error('scroll capture start failed', error);
        hint.value = '无法采集，请取消后重新框选';
      }
    });
    onBeforeUnmount(() => {
      offAction();
      stream.dispose();
    });
    return { bar, preview, hint, warning, ready, canUndo, paused, resume, undo, finish, close };
  },
};
