window.MiStepEditorView = {
  props: ['display', 'selection'],
  emits: ['select', 'close', 'cancel', 'edit'],
  template: `
    <section v-if="state === 'setup'" class="capture-pane capture-setup">
      <header><strong>步骤录制</strong><button class="end" @click="$emit('close')">返回</button></header>
      <p>按点击顺序截图并标记位置。输入的文字可能出现在画面中，请避开敏感内容。</p>
      <footer>
        <button @click="$emit('select')" v-if="!selection">框选区域</button>
        <button @click="start" class="primary end">{{ selection ? '录制选区' : '录制当前屏幕' }}</button>
      </footer><span v-if="message">{{ message }}</span>
    </section>
    <section ref="bar" v-else-if="state !== 'editor'" class="capture-pane live-controls">
      <strong>{{ state === 'running' ? '正在记录' : state === 'paused' ? '已暂停' : '准备中' }} · {{ steps.length }} 步</strong>
      <button v-if="state !== 'waiting'" @click="toggle">{{ state === 'paused' ? '继续' : '暂停' }}</button>
      <button class="primary" :disabled="state === 'waiting'" @click="finish">完成</button>
      <button @click="exit">{{ discard ? '确认放弃' : '取消' }}</button>
      <span v-if="message">{{ message }}</span>
    </section>
    <section v-else class="capture-pane step-editor">
      <header>
        <input v-model="title" :disabled="busy" aria-label="教程标题" maxlength="120">
        <select class="end" v-model="format" :disabled="busy" aria-label="导出格式">
          <option value="html">HTML</option><option value="pdf">PDF</option><option value="md">Markdown</option>
        </select>
        <button class="primary" :disabled="!steps.length || busy" @click="save">导出教程</button>
        <button @click="exit" :disabled="busy">{{ discard ? '确认放弃' : '关闭' }}</button>
      </header>
      <div class="step-layout" :inert="busy">
        <aside>
          <button v-for="(item,i) in steps" :key="item.url" :aria-pressed="index === i" @click="choose(i)">
            <img :src="item.url" alt=""><span>{{ i+1 }}. {{ item.title }}</span>
          </button>
          <button @click="$refs.upload.click()" :disabled="steps.length >= 100">＋ 添加图片</button>
          <input hidden ref="upload" type="file" accept="image/png,image/jpeg,image/webp" @change="upload">
        </aside>
        <article v-if="step">
          <div class="step-picture"><div>
            <img :src="step.url" alt="当前步骤截图" >
            <i v-if="step.point" :style="marker">{{ index+1 }}</i>
          </div></div>
          <div class="actions">
            <button @click="edit">标注与遮挡</button>
            <button :disabled="!index" @click="move(-1)">上移</button>
            <button :disabled="index === steps.length-1" @click="move(1)">下移</button>
            <button class="danger" @click="remove">{{ deleting ? '确认删除' : '删除' }}</button>
            <span class="end" :title="step.windowTitle">{{ step.app }}</span>
          </div>
          <input v-model="step.title" aria-label="步骤标题" placeholder="步骤标题" maxlength="120">
          <textarea v-model="step.description" aria-label="步骤说明" placeholder="补充操作说明" maxlength="4000"></textarea>
          <div class="actions">
            <button :disabled="busy || !step.description" @click="polish">{{ consent ? '确认发送本步说明给 AI' : 'AI 润色' }}</button>
            <template v-if="suggestion"><span>{{ suggestion }}</span><button @click="apply">采用</button></template>
          </div>
        </article>
        <p v-else>尚未记录点击。可在左侧添加步骤图片。</p>
      </div>
      <footer role="status">{{ message || '导出前请检查图片与文字中的敏感信息' }}</footer>
    </section>`,
  setup(props, { emit, expose }) {
    const { ref, computed, onBeforeUnmount, watch } = Vue;
    const api = window.mimoon;
    const state = ref('setup'),
      bar = ref(null),
      steps = ref([]),
      index = ref(0);
    const step = computed(() => steps.value[index.value]);
    const message = ref(''),
      title = ref('操作教程'),
      format = ref('html');
    const discard = ref(false),
      deleting = ref(false),
      busy = ref(false),
      consent = ref(false);
    const suggestion = ref('');
    const controls = window.MiCaptureControls(bar);
    let stream,
      recorder,
      unsubscribe,
      exported = false;
    const marker = computed(() => {
      const p = step.value.point;
      return {
        left: (100 * p.x) / (p.width || props.selection?.width || props.display.width) + '%',
        top: (100 * p.y) / (p.height || props.selection?.height || props.display.height) + '%',
      };
    });
    watch(
      [title, steps],
      () => {
        exported = false;
        discard.value = false;
      },
      { deep: true }
    );
    watch(
      () => step.value?.description,
      () => {
        consent.value = false;
        suggestion.value = '';
      }
    );
    function toggle() {
      discard.value = false;
      message.value = '';
      state.value = state.value === 'running' ? 'paused' : 'running';
    }
    function exit() {
      if (!exported && steps.value.length && !discard.value) {
        discard.value = true;
        return;
      }
      emit('cancel');
    }
    async function start() {
      state.value = 'waiting';
      stream = window.MiCaptureStream('steps', props.display, props.selection);
      try {
        await stream.start({ region: Boolean(props.selection), ended: finish });
        await controls.show();
        recorder = window.MiStepRecorder.recorder(
          steps.value,
          props.selection,
          stream.frame,
          (text) => {
            message.value = text;
            state.value = 'paused';
          }
        );
        unsubscribe = api.onRecordingPointer((point) => {
          if (state.value === 'running') recorder.click(point);
        });
        state.value = 'running';
      } catch {
        await stream.dispose();
        message.value = '无法采集，请检查录制范围后重试';
        state.value = 'setup';
      }
    }
    async function finish() {
      if (!recorder || state.value === 'waiting' || state.value === 'editor') return;
      state.value = 'waiting';
      unsubscribe();
      await stream.dispose();
      await recorder.flush();
      message.value = '';
      state.value = 'editor';
    }
    function choose(i) {
      index.value = i;
      deleting.value = false;
      consent.value = false;
      suggestion.value = '';
    }
    function move(delta) {
      const i = index.value + delta;
      steps.value.splice(i, 0, steps.value.splice(index.value, 1)[0]);
      choose(i);
    }
    function remove() {
      if (!deleting.value) {
        deleting.value = true;
        return;
      }
      URL.revokeObjectURL(step.value.url);
      steps.value.splice(index.value, 1);
      choose(Math.max(0, Math.min(index.value, steps.value.length - 1)));
    }
    async function upload(event) {
      const blob = event.target.files[0];
      event.target.value = '';
      if (!blob) return;
      try {
        const bitmap = await createImageBitmap(blob);
        const valid = bitmap.width * bitmap.height <= 32000000;
        bitmap.close();
        if (!valid || blob.size > 20000000) throw Error('图片过大');
        steps.value.push({
          title: '补充步骤',
          description: '',
          blob,
          url: URL.createObjectURL(blob),
        });
        choose(steps.value.length - 1);
      } catch {
        message.value = '图片不可用，请选择较小的 PNG 或 JPEG 图片';
      }
    }
    async function edit() {
      emit('edit', { buffer: new Uint8Array(await step.value.blob.arrayBuffer()) });
    }
    function replace(data, rect) {
      URL.revokeObjectURL(step.value.url);
      const blob = new Blob([data.buffer], { type: 'image/png' });
      const p = step.value.point;
      if (p) {
        p.x -= rect.x;
        p.y -= rect.y;
        p.width = data.width;
        p.height = data.height;
        if (p.x < 0 || p.y < 0 || p.x >= p.width || p.y >= p.height) step.value.point = null;
      }
      step.value.blob = blob;
      step.value.url = URL.createObjectURL(blob);
    }
    expose({
      replace,
      escape() {
        if (state.value === 'setup') emit('close');
        else if (!busy.value) exit();
      },
    });
    async function save() {
      busy.value = true;
      recorder?.stop();
      message.value = '正在导出…';
      try {
        const list = [];
        let size = 0;
        for (const item of steps.value) {
          const picture = await window.MiStepRecorder.picture(item, list.length + 1);
          size += picture.length;
          if (size > 128 * 1024 * 1024) {
            message.value = '图片总量超过 128 MB，请减少步骤';
            return;
          }
          list.push({ title: item.title, description: item.description, image: picture });
        }
        const file = await api.exportSteps({
          title: title.value,
          format: format.value,
          steps: list,
        });
        if (file) exported = true;
        message.value = file ? '已导出至 ' + file : '';
      } catch {
        message.value = '导出失败，请检查文件权限或减少步骤后重试';
      } finally {
        busy.value = false;
      }
    }
    async function polish() {
      if (!consent.value) {
        consent.value = true;
        return;
      }
      const target = step.value;
      const text = target.description;
      consent.value = false;
      busy.value = true;
      try {
        const answer = await api.polishStep(text);
        if (!answer) message.value = '请检查 AI 服务授权和文本模型设置';
        else if (step.value === target && target.description === text) suggestion.value = answer;
      } catch {
        message.value = '润色失败，请稍后重试';
      } finally {
        busy.value = false;
      }
    }
    function apply() {
      step.value.description = suggestion.value;
      suggestion.value = '';
    }
    onBeforeUnmount(() => {
      unsubscribe?.();
      recorder?.stop();
      stream?.dispose();
      for (const item of steps.value) if (item.url) URL.revokeObjectURL(item.url);
    });
    return {
      state,
      steps,
      step,
      index,
      title,
      format,
      bar,
      busy,
      discard,
      deleting,
      message,
      consent,
      suggestion,
      marker,
      start,
      finish,
      toggle,
      choose,
      move,
      remove,
      exit,
      upload,
      edit,
      save,
      polish,
      apply,
    };
  },
};
