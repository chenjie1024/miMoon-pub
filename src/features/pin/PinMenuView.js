// 贴图右键菜单：自绘紧凑列表，展示置顶状态，并提供复制、另存为与关闭。

(function () {
  const { reactive, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;

  const DEFAULT_STATE = {
    alwaysOnTop: true,
    zoom: 100,
    opacity: 100,
  };

  const PinMenuView = {
    template: `
      <div class="pin-menu" @pointerdown.self="close" @contextmenu.prevent>
        <section class="pin-menu-panel" role="menu" aria-label="贴图操作">
          <button class="pin-menu-item" type="button" role="menuitem" @click="run('edit')">
            <span class="pin-menu-label">编辑贴图</span>
          </button>
          <button class="pin-menu-item" type="button" role="menuitem" @click="run('copy')">
            <span class="pin-menu-label">复制图片</span>
          </button>
          <button class="pin-menu-item" type="button" role="menuitem" @click="run('save')">
            <span class="pin-menu-label">另存为…</span>
          </button>

          <div class="pin-menu-sep"></div>

          <button class="pin-menu-item" type="button" role="menuitem" @click="run('toggle-top')">
            <span class="pin-menu-label">置顶</span>
            <em class="pin-menu-meta">{{ state.alwaysOnTop ? '开' : '关' }}</em>
          </button>
          <div class="pin-menu-info">
            <span>缩放 {{ state.zoom }}% · 透明度 {{ state.opacity }}%</span>
            <span>滚轮缩放 · Ctrl+滚轮透明度</span>
          </div>

          <div class="pin-menu-sep"></div>

          <button
            class="pin-menu-item pin-menu-item--danger"
            type="button"
            role="menuitem"
            @click="run('close')"
          >
            <span class="pin-menu-label">关闭贴图</span>
          </button>
        </section>
      </div>
    `,
    setup() {
      const state = reactive({ ...DEFAULT_STATE });

      // 合并主进程推送的贴图状态。
      function apply(next) {
        if (!next) return;
        state.alwaysOnTop = Boolean(next.alwaysOnTop);
        state.zoom = Number(next.zoom) || 100;
        state.opacity = Number(next.opacity) || 100;
      }

      // 执行菜单动作并关闭菜单。
      async function run(action) {
        await api.pinMenuAction(action);
        api.closePinMenu();
      }

      // 关闭菜单本身（不关闭贴图）。
      function close() {
        api.closePinMenu();
      }

      // 失焦与 Esc 都关闭菜单。
      function onBlur() {
        close();
      }

      function onKeyDown(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
      }

      onMounted(async () => {
        const current = await api.getPinMenuState();
        apply(current);
        api.onPinMenuState(apply);
        window.addEventListener('blur', onBlur);
        window.addEventListener('keydown', onKeyDown);
      });

      onBeforeUnmount(() => {
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('keydown', onKeyDown);
      });

      return { state, run, close };
    },
  };

  window.MiPinMenuView = PinMenuView;
})();
