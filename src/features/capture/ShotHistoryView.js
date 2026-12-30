window.MiShotHistoryView = {
  emits: ['close', 'edit'],
  template: `
    <aside class="shot-history capture-pane" @pointerdown.stop>
      <header><strong>贴图列表</strong><span>{{ entries.length }} / {{ limit }}</span>
        <button class="end" @click="$emit('close')" aria-label="收起贴图列表">关闭</button>
      </header>
      <div class="history-grid">
        <article v-for="item in entries" :key="item.id" :class="{ chosen: item.id === selected }"
          @contextmenu.prevent="preview(item.id)">
          <button class="thumb" @click="preview(item.id)" @dblclick="act('pin',item.id)">
            <img :src="item.thumb" alt="预览截图"><time>{{ format(item.time) }}</time>
          </button>
          <div class="history-tools">
            <button @click="act('edit',item.id)">编辑</button>
            <button @click="act('pin',item.id)">贴图</button>
            <button @click="preview(item.id)" aria-label="更多操作">···</button>
          </div>
        </article>
      </div>
      <p v-if="!entries.length">{{ limit ? '完成截图后会显示在这里' : '历史已关闭，可在截图与保存中开启' }}</p>
      <footer><span role="status">{{ message }}</span>
        <button v-if="entries.length" class="end danger" @click="act('clear')">{{ confirm === 'clear' ? '确认清空' : '清空历史' }}</button>
      </footer>
      <section class="history-preview capture-pane" v-if="selected">
        <img v-if="url" :src="url" alt="截图预览">
        <footer><button v-for="[key,label] in actions" :key="key" @click="act(key,selected)"
          :class="{ danger: key === 'remove' }">{{ confirm === key ? '确认删除' : label }}</button>
          <button class="end" @click="reset">收起</button></footer>
      </section>
    </aside>`,
  setup(_, { emit }) {
    const { ref, onMounted, onBeforeUnmount } = Vue;
    const api = window.mimoon.shotHistory;
    const entries = ref([]);
    const limit = ref(10);
    const selected = ref('');
    const url = ref('');
    const confirm = ref('');
    const message = ref('');
    function reset() {
      selected.value = confirm.value = message.value = '';
      if (url.value) URL.revokeObjectURL(url.value);
      url.value = '';
    }
    async function preview(id) {
      reset();
      selected.value = id;
      try {
        const bytes = await api('preview', id);
        if (selected.value === id)
          url.value = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      } catch {
        message.value = '预览失败，请刷新列表';
      }
    }
    async function act(action, id) {
      if (['clear', 'remove'].includes(action) && confirm.value !== action) {
        confirm.value = action;
        return;
      }
      confirm.value = '';
      try {
        const result = await api(action, id);
        if (action === 'list') {
          entries.value = result.entries;
          limit.value = result.limit;
        } else if (action === 'edit') emit('edit', result);
        else if (action === 'clear' || action === 'remove') {
          reset();
          await act('list');
        } else if (!result) message.value = '操作失败，请重试';
        else message.value = action === 'copy' ? '已复制' : '已保存';
      } catch {
        message.value = '操作失败，请重新打开列表';
      }
    }
    onMounted(() => act('list'));
    onBeforeUnmount(reset);
    return {
      entries,
      limit,
      message,
      confirm,
      selected,
      url,
      reset,
      preview,
      act,
      format: (time) =>
        new Date(time).toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
      actions: [
        ['edit', '编辑'],
        ['pin', '贴图'],
        ['copy', '复制'],
        ['save', '保存'],
        ['remove', '删除'],
      ],
    };
  },
};
