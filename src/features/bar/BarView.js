// 贴边避让条视图：点击后恢复悬浮球。

(function () {
  const { ref, onMounted } = Vue;

  const BarView = {
    template: `
      <div class="bar-root">
        <button
          class="bar"
          :class="{ visible }"
          :style="{ background: color }"
          @click="activate"
          aria-label="恢复 miMoon"
        ></button>
      </div>
    `,
    // 初始化避让条状态并绑定点击事件。
    setup() {
      const api = window.mimoon;
      const color = ref('#ffffff');
      const visible = ref(false);

      // 点击避让条后恢复悬浮球。
      function activate() {
        api.activateBar();
      }

      // 挂载时注册主进程事件并显示避让条。
      onMounted(() => {
        api.onSettings((next) => {
          if (next.barColor) color.value = next.barColor;
        });
        api.onBarEnter((payload) => {
          if (payload && payload.color) color.value = payload.color;
          visible.value = true;
        });
        api.onBarLeave(() => {
          visible.value = false;
        });
      });

      return { color, visible, activate };
    },
  };

  window.MiBarView = BarView;
})();
