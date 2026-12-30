// 渲染进程入口：按窗口类型挂载对应 Vue 根组件。
(function () {
  const kind = (window.mimoon && window.mimoon.kind) || 'ball';
  document.body.dataset.kind = kind;

  if (window.MiTheme) window.MiTheme.apply('system');

  const views = {
    ball: window.MiBallView,
    settings: window.MiSettingsView,
    'exe-picker': window.MiExePickerView,
    bar: window.MiBarView,
    island: window.MiIslandView,
    forecast: window.MiForecastView,
    'island-widget': window.MiIslandWidgetView,
    'island-menu': window.MiIslandMenuView,
    'quick-add': window.MiQuickAddView,
    'now-playing': window.MiNowPlayingView,
    translate: window.MiTranslateView,
    notice: window.MiNoticeView,
    message: window.MiMessageView,
    workbench: window.MiWorkbenchView,
    search: window.MiSearchView,
    convert: window.MiConvertView,
    network: window.MiNetworkView,
    widgets: window.MiWidgetsView,
    'widget-screen': window.MiWidgetScreenView,
    'quick-apps': window.MiQuickAppsView,
    'quick-apps-config': window.MiQuickAppsConfigView,
    calendar: window.MiCalendarView,
    'calendar-desktop': window.MiCalendarDesktopView,
    'calendar-brief': window.MiCalendarBriefView,
    note: window.MiNoteView,
    'tray-menu': window.MiTrayMenuView,
    capture: window.MiCaptureView,
    pin: window.MiPinView,
    'pin-menu': window.MiPinMenuView,
    setup: window.MiSetupView,
    uninstall: window.MiUninstallView,
    update: window.MiUpdateView,
  };
  // 现在每个窗口只加载自己的 feature，视图缺失说明 bootstrap 清单和 kind 对不上。
  const view = views[kind] || views.ball;
  if (!view) {
    const app = document.getElementById('app');
    if (app) app.textContent = `界面未加载：${kind}`;
    console.error('窗口视图未注册：' + kind);
    return;
  }

  // 注册当前需要的 Ant Design Vue 组件并挂载窗口。
  function mountApp() {
    const app = Vue.createApp(view);
    if (window.MiAntd) {
      app.component('a-date-picker', window.MiAntd.DatePicker);
      app.component('a-config-provider', window.MiAntd.ConfigProvider);
    }
    if (window.MiWeeklyReportModal) {
      app.component('weekly-report-modal', window.MiWeeklyReportModal);
    }
    app.mount('#app');
  }

  // 按需加载 Ant Design Vue，避免悬浮球等窗口承担组件库开销。
  function loadAntdVendor() {
    if (window.MiAntd) {
      mountApp();
      return;
    }
    const script = document.createElement('script');
    script.src = 'vendor/antd-vendor.js';
    script.onload = mountApp;
    script.onerror = () => {
      console.warn('Ant Design Vue 加载失败，日期组件回退为系统输入框。');
      mountApp();
    };
    document.head.appendChild(script);
  }

  if (kind === 'workbench') loadAntdVendor();
  else mountApp();
})();
