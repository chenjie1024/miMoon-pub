// 贴图窗口：显示一张图片，支持拖动、滚轮缩放、Ctrl+滚轮透明度与右键菜单。

(function () {
  const { ref, onMounted, onBeforeUnmount } = Vue;

  const api = window.mimoon;

  const PinView = {
    template: `
      <div
        class="pin-root"
        :style="{ '--pin-frame': frame + 'px' }"
        tabindex="0"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @dblclick="close"
        @contextmenu.prevent="openMenu"
        @wheel="onWheel"
        @keydown="onKeyDown"
      >
        <img class="pin-image" :src="imageUrl" alt="贴图" draggable="false" v-if="imageUrl" />
        <div class="pin-badge" v-if="badge">{{ badge }}</div>
        <div class="pin-hint" v-if="hint">{{ hint }}</div>
      </div>
    `,
    setup() {
      const imageUrl = ref('');
      const badge = ref('');
      const hint = ref('');
      const frame = ref(12);

      let drag = null;
      let badgeTimer = 0;
      let hintTimer = 0;
      let alive = true;

      // 显示短暂状态提示，例如缩放比例与透明度。
      function showBadge(text) {
        badge.value = text;
        clearTimeout(badgeTimer);
        badgeTimer = setTimeout(() => {
          badge.value = '';
        }, 900);
      }

      // 开始拖动贴图。
      function onPointerDown(event) {
        if (event.button !== 0) return;
        drag = { x: event.screenX, y: event.screenY };
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // 指针捕获失败时仍然可以依赖窗口内事件。
        }
        api.pinDragStart();
      }

      // 按屏幕坐标差移动窗口。
      function onPointerMove(event) {
        if (!drag) return;
        const dx = event.screenX - drag.x;
        const dy = event.screenY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) < 1) return;
        api.pinDragMove(dx, dy);
      }

      // 结束拖动。
      function onPointerUp(event) {
        if (!drag) return;
        drag = null;
        api.pinDragEnd();
        try {
          if (event && event.currentTarget) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        } catch {
          // 指针捕获可能已经被系统释放。
        }
      }

      // 滚轮缩放；按住 Ctrl 调整透明度。
      function onWheel(event) {
        event.preventDefault();
        if (event.ctrlKey) {
          const delta = event.deltaY > 0 ? -0.05 : 0.05;
          api.pinAdjust({ opacityDelta: delta }).then((next) => {
            if (!alive || !next) return;
            showBadge('透明度 ' + Math.round(next.opacity * 100) + '%');
          });
          return;
        }
        const factor = event.deltaY > 0 ? 0.94 : 1.064;
        api.pinAdjust({ zoomFactor: factor }).then((next) => {
          if (!alive || !next) return;
          showBadge('缩放 ' + Math.round(next.zoom * 100) + '%');
        });
      }

      // 键盘：Esc 关闭，Ctrl+C 复制，Ctrl+S 另存为。
      function onKeyDown(event) {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
          return;
        }
        const withCtrl = event.ctrlKey || event.metaKey;
        const key = event.key.toLowerCase();
        if (withCtrl && key === 'c') {
          event.preventDefault();
          api.pinCopy().then((ok) => {
            if (ok) showBadge('已复制');
          });
          return;
        }
        if (withCtrl && key === 's') {
          event.preventDefault();
          api.pinSaveAs().then((result) => {
            if (result && result.ok) showBadge('已保存');
          });
        }
      }

      // 右键打开贴图菜单。
      function openMenu() {
        api.pinMenu();
      }

      // 关闭当前贴图。
      function close() {
        api.pinClose();
      }

      onMounted(async () => {
        const data = await api.getPin();
        if (!data || !data.buffer) {
          api.pinClose();
          return;
        }
        const bytes =
          data.buffer instanceof Uint8Array ? data.buffer : new Uint8Array(data.buffer);
        const size = Math.max(0, Number(data.frame) || 0);
        if (size) frame.value = size;
        imageUrl.value = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
        window.focus();
        hint.value = '滚轮缩放 · Ctrl+滚轮透明度 · 右键更多';
        hintTimer = setTimeout(() => {
          hint.value = '';
        }, 2600);
      });

      onBeforeUnmount(() => {
        alive = false;
        clearTimeout(badgeTimer);
        clearTimeout(hintTimer);
        if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
      });

      return {
        imageUrl,
        badge,
        hint,
        frame,
        onPointerDown,
        onPointerMove,
        onPointerUp,
        onWheel,
        onKeyDown,
        openMenu,
        close,
      };
    },
  };

  window.MiPinView = PinView;
})();
