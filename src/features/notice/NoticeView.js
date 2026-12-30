// 独立通知窗口：小白条模式下承载平面灵动岛通知，不抢焦点、默认鼠标穿透。

(function () {
  const { ref, reactive, onMounted, nextTick } = Vue;

  const NoticeView = {
    components: { LiquidNotice: window.MiLiquidNotice },
    template: `
      <div class="notice-window">
        <liquid-notice
          v-if="active"
          ref="noticeRef"
          :active="active"
          :payload="payload"
          :context="payload && payload.view"
          :settings="settings"
          :theme="theme"
          @closed="onClosed"
          @layout="onLayout"
        />
      </div>
    `,
    // 初始化通知窗口状态并注册主进程事件。
    setup() {
      const api = window.mimoon;
      const active = ref(false);
      const payload = ref(null);
      const settings = reactive({});
      const theme = ref('light');
      const noticeRef = ref(null);

      // 主进程要求显示一条通知。
      function onNotice(next) {
        if (!next) return;
        Object.assign(settings, next.settings || {});
        payload.value = next;
        const mode = (next.settings && next.settings.theme) || 'system';
        theme.value = window.MiTheme
          ? window.MiTheme.resolve(mode)
          : 'light';
        if (window.MiTheme) window.MiTheme.apply(mode);
        active.value = false;
        nextTick(() => {
          active.value = true;
        });
      }

      // 通知球完成收回：把 id 与原因交回主进程。
      function onClosed(event) {
        active.value = false;
        api.noticeClosed({
          id: (event && event.id) || (payload.value && payload.value.id),
          reason: (event && event.reason) || 'cancelled',
        });
      }

      // 把通知球的最终屏幕区域交给主进程做点击穿透切换。
      function onLayout(info) {
        if (!info || !info.orb) return;
        const radius = info.orb.r + 9;
        api.setNoticeHitRect({
          x: window.screenX + info.orb.x - radius,
          y: window.screenY + info.orb.y - radius,
          width: radius * 2,
          height: radius * 2,
        });
      }

      // 主进程要求立即收起（例如白条退出、打开设置）。
      function hide() {
        if (noticeRef.value) noticeRef.value.retract('cancelled');
      }

      onMounted(() => {
        api.onNotice(onNotice);
        api.onNoticeHide(hide);
        api.noticeReady();
      });

      return { active, payload, settings, theme, noticeRef, onClosed, onLayout };
    },
  };

  window.MiNoticeView = NoticeView;
})();
