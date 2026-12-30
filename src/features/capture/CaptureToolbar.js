// 模式入口与标注工具分开，拖选时让出画面。
window.MiCaptureToolbar = {
  props: ['mode'],
  emits: ['choose'],
  setup() {
    return {
      modes: [
        ['shot', '截图', 'M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13'],
        ['scroll', '长截图', 'M5 6V3h14v3M5 18v3h14v-3M12 6v12M9 9l3-3 3 3M9 15l3 3 3-3'],
        ['video', '录屏', 'M3 6h12v12H3zM15 10l6-4v12l-6-4'],
        ['recordings', '录屏列表', 'M4 5h16v14H4zM10 9l5 3-5 3z'],
        ['steps', '步骤录制', 'M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h7'],
        ['history', '贴图列表', 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
      ],
    };
  },
  template: `
    <nav class="shot-modes" aria-label="截图模式" @pointerdown.stop>
      <button v-for="[id,label,path] in modes" :key="id" type="button"
        :aria-pressed="mode === id" @click="$emit('choose',id)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="path"/></svg>{{ label }}
      </button>
      <button type="button" aria-label="取消截图" title="取消 (Esc)" @click="$emit('choose','cancel')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18L18 6"/></svg>
      </button>
    </nav>`,
};
