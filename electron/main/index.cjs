// miMoon 主进程入口：管理窗口、悬浮球避让、托盘菜单与 IPC。

const {
  app,
  ipcMain,
  screen,
  Tray,
  nativeImage,
  dialog,
  net,
  powerMonitor,
  shell,
  Notification,
  nativeTheme,
  protocol,
  clipboard,
  safeStorage,
  BrowserWindow,
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const {
  HALF,
  WIN,
  BAR_PADDING,
  DEFAULTS,
} = require('./constants.cjs');
const { createWindowReaper } = require('./services/window-reaper.cjs');
const { createSettingsStore } = require('./services/settings-store.cjs');
const { openAppDatabase } = require('./db/database.cjs');
const { registerAiIpc } = require('./ipc/ai.cjs');
const { registerAppIpc } = require('./ipc/app.cjs');
const { registerBallIpc } = require('./ipc/ball.cjs');
const { registerCalendarIpc } = require('./ipc/calendar.cjs');
const { registerConvertIpc } = require('./ipc/convert.cjs');
const { registerNetworkIpc } = require('./ipc/network.cjs');
const { registerFocusIpc } = require('./ipc/focus.cjs');
const { registerIslandIpc } = require('./ipc/island.cjs');
const { registerLyricsIpc } = require('./ipc/lyrics.cjs');
const { registerMessageIpc } = require('./ipc/message.cjs');
const { registerNoteIpc } = require('./ipc/note.cjs');
const { registerNoticeIpc } = require('./ipc/notice.cjs');
const { registerPinIpc } = require('./ipc/pin.cjs');
const { registerQuickAppsIpc } = require('./ipc/quick-apps.cjs');
const { registerSearchIpc } = require('./ipc/search.cjs');
const { registerSettingsIpc } = require('./ipc/settings.cjs');
const { registerShotIpc } = require('./ipc/shot.cjs');
const { registerTrayMenuIpc, trayNetworkState } = require('./ipc/tray-menu.cjs');
const { registerUpdateIpc } = require('./ipc/update.cjs');
const { registerWeatherIpc } = require('./ipc/weather.cjs');
const { registerWidgetPluginsIpc } = require('./ipc/widget-plugins.cjs');
const { registerWidgetRepoIpc } = require('./ipc/widget-repo.cjs');
const { registerWidgetsIpc } = require('./ipc/widgets.cjs');
const { registerWorkbenchIpc } = require('./ipc/workbench.cjs');
const {
  createWorkbenchStore,
  sanitizeWorkbenchState,
} = require('./services/workbench-store.cjs');
const { createWidgetStore } = require('./services/widget-store.cjs');
const { BUILTIN_WIDGETS, publicBuiltinDefinition } = require('./services/widget-plugins/builtin.cjs');
const { createWidgetPluginRegistry } = require('./services/widget-plugins/registry.cjs');
const {
  registerPluginScheme,
  createPluginProtocolHandler,
} = require('./services/widget-plugins/protocol.cjs');
const { createSecretCodec } = require('./services/secret-codec.cjs');
const { createWidgetRepoStore } = require('./services/widget-repository/store.cjs');
const {
  createWidgetRepositoryService,
} = require('./services/widget-repository/service.cjs');
const { createOvertimeWatch } = require('./services/overtime-watch.cjs');
const { createWorkClock } = require('./services/work-clock.cjs');
const { createNoteStore, sanitizeNoteState, defaultNoteState, MAX_PINNED } = require('./services/note-store.cjs');
const { toNoteTask, noteColumns, applyTaskStatus, applySubtaskStatus, createQuickTask, taskPatch } = require('./services/note-tasks.cjs');
const layout = require('./services/window-layout.cjs');
const focusTimer = require('../../src/shared/focus-timer.js');
const { createWaterStore } = require('./services/water-store.cjs');
const { createReminderService } = require('./services/reminders.cjs');
const { createFocusService } = require('./services/focus.cjs');
const { createFocusStore } = require('./services/focus-store.cjs');
const { createCompanion, overdueCount } = require('./services/companion.cjs');
const { createCareService } = require('./services/care.cjs');
const { createCareStore } = require('./services/care-store.cjs');
const { createAiClient } = require('./services/ai-client.cjs');
const { createAiStore, DEFAULT_AI_CONFIG } = require('./services/ai-store.cjs');
const shotAgent = require('./services/shot-agent.cjs');
const { buildWorkdayContext } = require('./services/workday-context.cjs');
const { createSystemMonitor } = require('./services/system-monitor.cjs');
const { createLruCache } = require('./services/lru-cache.cjs');
const { startWindowsHelper } = require('./services/windows-helper.cjs');
const { startMediaWatcher } = require('./services/media-watcher.cjs');
const { controlMediaPlayback, toggleMediaPlayback } = require('./services/media-control.cjs');
const { createNeteaseProgress, applyToMedia: applyNeteaseLogProgress } = require('./services/netease-progress.cjs');
const { createTranslateBridge } = require('./translate-bridge.cjs');
const { labelForKeyPulse } = require('./services/key-labels.cjs');
const { createBallWindow } = require('./windows/ball-window.cjs');
const { createSettingsWindow } = require('./windows/settings-window.cjs');
const { createBarWindow } = require('./windows/bar-window.cjs');
const { createNoticeWindow } = require('./windows/notice-window.cjs');
const { createMessageWindow } = require('./windows/message-window.cjs');
const { createExePickerController } = require('./exe-picker-controller.cjs');
const { createMessageService } = require('./services/message-service.cjs');
const messageApps = require('./services/message-apps.cjs');
const messageLayout = require('../../src/shared/message-layout.js');
const ballHands = require('../../src/shared/ball-hands.js');
const { createIslandWindow } = require('./windows/island-window.cjs');
const { createForecastWindow } = require('./windows/forecast-window.cjs');
const { createNowPlayingWindow, NOW_PLAYING_WINDOW_W, NOW_PLAYING_WINDOW_H } = require('./windows/now-playing-window.cjs');
const { createLyricsStore } = require('./services/lyrics-store.cjs');
const { createLyricsProvider } = require('./services/lyrics-provider.cjs');
const { createLyricsService } = require('./services/lyrics-service.cjs');
const { createCalendarBriefWindow } = require('./windows/calendar-brief-window.cjs');
const { createIslandWidgetWindow } = require('./windows/island-widget-window.cjs');
const { createQuickAddWindow } = require('./windows/quick-add-window.cjs');
const { createIslandMenuWindow } = require('./windows/island-menu-window.cjs');
const { createWeatherService } = require('./services/weather.cjs');
const { createWorkbenchWindow } = require('./windows/workbench-window.cjs');
const { createWidgetsWindow } = require('./windows/widgets-window.cjs');
const { createQuickAppsWindow, QUICK_APPS_HEADER } = require('./windows/quick-apps-window.cjs');
const { createQuickAppsConfigWindow } = require('./windows/quick-apps-config-window.cjs');
const quickAppConfig = require('../../src/shared/quick-apps.js');
const networkGlance = require('../../src/shared/network-glance.js');
const { createWidgetScreenWindow, SCREEN_HEADER, SCREEN_MIN_WIDTH, SCREEN_MAX_WIDTH, SCREEN_MIN_HEIGHT, SCREEN_MAX_HEIGHT, SCREEN_MARGIN } = require('./windows/widget-screen-window.cjs');
const { createSearchWindow, SEARCH_W, SEARCH_H } = require('./windows/search-window.cjs');
const { createFileSearch } = require('./services/file-search.cjs');
const { createAppSearch } = require('./services/app-search.cjs');
const { createConvertWindow, CONVERT_W, CONVERT_H } = require('./windows/convert-window.cjs');
const { createNetworkWindow } = require('./windows/network-window.cjs');
const { createConvertService } = require('./services/convert/service.cjs');
const { createNetworkService } = require('./services/network/service.cjs');
const { createNetworkIslandSync } = require('./services/network/island-sync.cjs');
const convertPdf = require('./services/convert/pdf.cjs');
const explorerMenu = require('./services/explorer-menu.cjs');
const { extractConvertPaths, parseUserDataArg } = require('./services/convert/launch.cjs');
const { createCalendarWindow } = require('./windows/calendar-window.cjs');
const { createCalendarDesktopWindow, CALENDAR_DESKTOP_WIDTH, CALENDAR_DESKTOP_HEIGHT, CALENDAR_DESKTOP_MARGIN, CALENDAR_DESKTOP_HOT_WIDTH, CALENDAR_DESKTOP_HOT_HEIGHT } = require('./windows/calendar-desktop-window.cjs');
const { createCalendarStore } = require('./services/calendar-store.cjs');
const { createNoteWindow, NOTE_PAD, NOTE_HEADER } = require('./windows/note-window.cjs');
const { createCaptureWindow } = require('./windows/capture-window.cjs');
const { createPinWindow } = require('./windows/pin-window.cjs');
const { createPinMenuWindow, PIN_MENU_WIDTH, PIN_MENU_HEIGHT, PIN_MENU_MARGIN } = require('./windows/pin-menu-window.cjs');
const { createShortcutService } = require('./services/shortcuts.cjs');
const { ensureDevTaskbarShortcut } = require('./services/taskbar-identity.cjs');
const { createPinManager } = require('./services/pins.cjs');
const screenshot = require('./services/screenshot.cjs');
const { createOcr } = require('./services/ocr.cjs');
const { createTrayMenuWindow, TRAY_MENU_WIDTH, TRAY_MENU_HEIGHT, TRAY_MENU_MARGIN } = require('./windows/tray-menu-window.cjs');
const { createTrayMenuController } = require('./services/tray-menu-controller.cjs');
const { createSystemWindows } = require('./services/system-windows.cjs');
const { resolveStartupMode } = require('./services/runtime/mode.cjs');
const { createUpdater } = require('./services/updater/index.cjs');
const updaterConfig = require('./updater-config.cjs');
const { writeHealth } = require('./services/installer/health.cjs');
const runtimePaths = require('./services/runtime/paths.cjs');

const INDEX = path.join(__dirname, '..', '..', 'index.html');
const PRELOAD = resolvePreload();
const APP_ICON = path.join(__dirname, '..', 'assets', 'app-icon.ico');

function resolvePreload() {
  const bundled = path.join(__dirname, '..', 'preload', 'bundle.cjs');
  if (app.isPackaged || fs.existsSync(bundled)) return bundled;

  // 开发快捷方式和 Explorer 可直接启动 Electron，绕过 scripts/start.cjs。
  // 在独立 Node 进程构建，保证安装预览和普通窗口都能拿到最新的单文件。
  const root = path.resolve(__dirname, '..', '..');
  const output = path.join(root, '.build', 'preload', 'bundle.cjs');
  require('node:child_process').execFileSync(
    process.execPath,
    [path.join(root, 'scripts', 'build-preload.cjs'), output],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit', windowsHide: true }
  );
  return output;
}

// 保留磁盘快照，仅在实际搜索或重建时加载内存索引。
const FILE_SEARCH_IDLE_MS = 10 * 60 * 1000;
const FILE_SEARCH_IDLE_CHECK_MS = 60 * 1000;
// 内容保护在 Windows 10 2004+ 可让 desktopCapturer 忽略覆盖层；
// 若目标系统不支持，改成 false 会短暂隐藏覆盖层再抓屏，保证成图没有遮罩。
const SHOT_USE_CONTENT_PROTECTION = true;

// 小组件插件 iframe 的自定义协议：必须在 app ready 之前登记为特权标准协议。
registerPluginScheme(protocol);

// 正式安装包禁止外部附加远程调试端口；开发态仍保留调试能力。
if (app.isPackaged) {
  app.commandLine.removeSwitch('remote-debugging-port');
  app.commandLine.removeSwitch('remote-debugging-pipe');
  app.commandLine.removeSwitch('inspect');
  app.commandLine.removeSwitch('inspect-brk');
}

// ---------------------------------------------------------------
// 隐藏窗口回收
// ---------------------------------------------------------------

const windowReaper = createWindowReaper({
  onReap: (kind) => {
    if (kind) console.log('回收隐藏窗口：' + kind);
  },
});

app.on('browser-window-created', (_event, win) => windowReaper.track(win));

// 开发态可用独立数据目录启动第二份实例，验证消息球等新功能时不碰用户数据。
// Explorer 右键菜单启动开发版时会带 --user-data，确保与当前开发实例共用同一数据目录。
const DEV_USER_DATA_ARG = app.isPackaged ? '' : parseUserDataArg(process.argv);
const DEV_USER_DATA = app.isPackaged
  ? ''
  : String(process.env.MIMOON_DEV_USER_DATA || '').trim() || DEV_USER_DATA_ARG;
if (DEV_USER_DATA) app.setPath('userData', DEV_USER_DATA);

// Explorer 右键菜单传入的文件；应用启动完成后再打开转换窗口。
const STARTUP_CONVERT_PATHS = extractConvertPaths(process.argv);

let store = null;
let appDb = null;
let workbenchStore = null;
let noteStore = null;
let waterStore = null;
let reminders = null;
let focusStore = null;
let focus = null;
let companion = null;
let careStore = null;
let care = null;
let aiStore = null;
let aiClient = null;
// 系统监控：只有看板里存在该组件时才开 5 秒采样。
let systemMonitor = null;
let lastSystemState = null;
// 灵动岛说话：同一时间只显示一句，窗口宽度按台词重算。
let islandSpeech = null;
let islandSpeechTimer = null;
let islandSpeechSeq = 0;
// 今天的下一条日程：胶囊上的一个小芯片。
let islandSchedule = null;
let lastScheduleSignature = '';
let scheduleTimer = null;
// 渲染层实测的胶囊宽度：窗口按它伸缩，标题再长也不会被裁掉（0 表示还没量到）。
let islandMeasuredWidth = 0;
// 专注开始后自动上岛的状态；结束时只撤掉自动加上的那一次。
let focusAutoIslanded = false;
// 离开又回来的检测：长时间无键鼠后恢复时给一句“你回来啦”。
let idleWatchTimer = null;
let awaySince = 0;
let overdueTimer = null;
let settings = { ...DEFAULTS };
const networkIslandSync = createNetworkIslandSync({ getWidgetStore: () => widgetStore, onChanged: () => { broadcastIslandWidgets(); broadcastWidgetsChanged(); } });
let noteState = defaultNoteState();
let trayNetwork = null;
let ballWin = null;
let panelWin = null;
let barWin = null;
let noticeWin = null;
let noticeReady = null;
let noticeReadyResolve = null;
let noticeHitRect = null;
let noticeHitTimer = null;
let noticeInteractive = false;
let noticeSafetyTimer = null;
let secondarySafetyTimer = null;
let secondaryNoticeTimer = null;
let expandNoticeTimer = null;
let activeNotice = null;
let activeNoticeSecondary = null;
let expandNoticeActive = false;
const SECOND_NOTICE_DELAY_MS = 1100;
// 消息球：应用消息窗口、监听服务与设置页状态。
let messageWin = null;
let messageReady = null;
let messageService = null;
let messageActive = [];
let messageStatus = { watcher: 'stopped', notifications: 'stopped', detail: '' };
let messageAppsCache = [];
let messageAppsCacheAt = 0;
let messageHitTimer = null;
let messageInteractive = false;
let messageNoticeOrbs = { primary: null, secondary: null };
let messagePulse = null;
let messageUpdateSeq = 0;
let messageForegroundTimer = 0;
// 后台消息应用弹小窗时，同一次红绘可能连续来很多条；按应用节流，避免重复排球。
const messageWindowSeen = new Map();
// 运行中程序 / 窗口选择窗口：消息自定义 exe 与自动避让共用。
const exePicker = createExePickerController({
  preload: PRELOAD,
  indexPath: INDEX,
  icon: APP_ICON,
  getParentWindow: () => panelWin,
  getTheme: () => settings.theme,
  listRunningPrograms: () => messageApps.listRunningPrograms(),
  normalizePath: (value) => messageApps.normalizePath(value),
});
// 灵动岛：独立透明窗口与天气服务。
let islandWin = null;
let islandReady = null;
let islandShown = false;
let islandDragHidden = false;
let sideMenuOpen = false;
let islandInteractive = false;
let forecastWin = null;
let forecastReady = null;
let forecastOpen = false;
let forecastOpenedAt = 0;
let forecastClosedAt = 0;
let forecastPlacementMode = 'below';
// 歌词：SQLite 缓存、在线匹配与正在播放卡片。
let lyricsStore = null;
let lyricsService = null;
let nowPlayingWin = null;
let nowPlayingReady = null;
let nowPlayingOpen = false;
let nowPlayingPlacementMode = 'below';
let nowPlayingOpenedAt = 0;
let nowPlayingClosedAt = 0;
let nowPlayingDialogOpen = false;
let nowPlayingManual = false;
let nowPlayingPlacing = false;
let nowPlayingMoveTimer = null;
let nowPlayingMovedAt = 0;
// 日历简要面板：点击胶囊上的日历芯片展开。
let calendarBriefWin = null;
let calendarBriefReady = null;
let calendarBriefOpen = false;
let calendarBriefOpenedAt = 0;
let calendarBriefClosedAt = 0;
let calendarBriefPlacementMode = 'below';
let islandWidgetWin = null;
let islandWidgetReady = null;
let islandWidgetOpen = false;
let islandWidgetId = '';
let islandWidgetOpenedAt = 0;
let islandWidgetClosedAt = 0;
let islandWidgetPlacementMode = 'below';
// 一句话记下：胶囊下方的输入条窗口。
let quickAddWin = null;
let quickAddReady = null;
let quickAddOpen = false;
let quickAddOpenedAt = 0;
let quickAddClosedAt = 0;
let quickAddPlacementMode = 'below';
// 上岛小工具右键菜单：自绘玻璃菜单窗口。
let islandMenuWin = null;
let islandMenuReady = null;
let islandMenuOpen = false;
let islandMenuKind = '';
let islandMenuWidgetId = '';
let islandMenuWidgetType = '';
let islandMenuOpenedAt = 0;
let islandMenuPlacementMode = 'below';
let weather = null;
let lastIslandState = { visible: false, side: 'right', cardOpen: false };
let lastWeatherState = null;
let lastForeground = null;
let fullscreenActive = false;
// 划词翻译：全局鼠标钩子 → 选区 → 小球 → 面板。
let translateBridge = null;
let workbenchWin = null;
let widgetsWin = null;
let widgetStore = null;
// 小组件插件：注册表常驻，上屏窗口按实例保存；位置写库做 400ms 去抖。
let widgetPluginRegistry = null;
// 在线组件仓库：安装记录与个人库配置独立存表，服务只在主进程使用。
let widgetRepoStore = null;
let widgetRepoService = null;
const widgetScreenWins = new Map();
const widgetScreenMoveTimers = new Map();
// 快捷应用：独立桌面窗口与设置窗口（内置单实例）。
let quickAppsWin = null;
let quickAppsWinId = '';
let quickAppsMoveTimer = 0;
let quickAppsConfigWin = null;
let quickAppsConfigId = '';
let quickAppsConfigReady = null;
let quickAppsRestoreTopmost = false;
const quickAppIconCache = new Map();

// 快捷方式本身常带小箭头覆盖层；解析 .lnk 后从目标 exe/图标文件取应用自己的图标。
function expandWindowsEnv(value) {
  return String(value || '')
    .replace(/%([^%]+)%/g, (match, name) => {
      const envName = Object.keys(process.env).find(
        (key) => key.toLowerCase() === String(name).toLowerCase()
      );
      return envName ? process.env[envName] : match;
    })
    .replace(/^"|"$/g, '')
    .replace(/,\s*\d+$/, '')
    .trim();
}

function shortcutIconSource(link) {
  try {
    const info = shell.readShortcutLink(link);
    const iconPath = expandWindowsEnv(info && info.icon);
    if (iconPath && fs.existsSync(iconPath)) return iconPath;
    const targetPath = expandWindowsEnv(info && info.target);
    if (targetPath && fs.existsSync(targetPath)) return targetPath;
  } catch {
    // 不是标准 .lnk 或链接损坏时退回快捷方式文件本身。
  }
  return link;
}

// 读取应用快捷方式图标，缓存成 data URL；失败时用空字符串走首字母占位。
async function quickAppIcon(target) {
  const key = String(target || '').trim();
  if (!key) return '';
  if (quickAppIconCache.has(key)) return quickAppIconCache.get(key);
  const source = /\.lnk$/i.test(key) ? shortcutIconSource(key) : key;
  let icon = '';
  // 快捷方式经常把图标单独放成 icon.ico；直接读图片比按“文件图标”提取更准。
  if (/\.(?:ico|png|jpe?g|webp|bmp)$/i.test(source)) {
    try {
      const image = nativeImage.createFromPath(source);
      icon = image && !image.isEmpty() ? image.toDataURL() : '';
    } catch {
      icon = '';
    }
  }
  if (!icon) {
    try {
      // large 在 Windows 上是 48px，比 32px 更适合大文件夹图标。
      const image = await app.getFileIcon(source, { size: 'large' });
      icon = image && !image.isEmpty() ? image.toDataURL() : '';
    } catch {
      icon = '';
    }
  }
  // 原生提取失败时再用 Shell 的 PrivateExtractIcons 兜底。
  if (!icon) {
    try {
      icon = await messageApps.iconDataUrl(source);
    } catch {
      icon = '';
    }
  }
  if (quickAppIconCache.size > 160) quickAppIconCache.clear();
  quickAppIconCache.set(key, icon);
  return icon;
}

async function searchQuickAppCatalog(query) {
  const service = ensureAppSearch();
  await service.ensureLoaded();
  const results = service.search(query, 12);
  return Promise.all(
    results.map(async (item) => ({
      ...item,
      icon: await quickAppIcon(item.path),
    }))
  );
}

// 兼容旧配置里保存成快捷方式覆盖图标的记录：打开设置/桌面窗口时重取目标应用图标。
async function refreshQuickAppsIcons(id) {
  const raw = quickAppsWidget(id);
  if (!raw || !widgetStore) return null;
  const config = quickAppConfig.sanitizeConfig(raw.config);
  const apps = [];
  for (const folder of config.folders) {
    for (const entry of folder.apps) apps.push(entry);
  }
  if (!apps.length) return config;
  let changed = false;
  let cursor = 0;
  const worker = async () => {
    while (cursor < apps.length) {
      const target = apps[cursor++];
      // 用户自定义图标优先；自动刷新不能覆盖它。
      if (target.iconCustom) continue;
      const icon = await quickAppIcon(target.path);
      if (icon && icon !== target.icon) {
        target.icon = icon;
        changed = true;
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (changed) {
    widgetStore.update(id, config);
    widgetStore.save();
    broadcastWidgetsChanged();
    broadcastIslandWidgets();
    broadcastWidgetScreens();
  }
  return config;
}
const widgetScreenBoundsLock = new Set();
let widgetScreenRestoreTimer = null;
// 本地搜索：独立浮层窗口 + 文件索引服务。
let searchWin = null;
let searchReady = false;
let searchShowPending = false;
let searchShownAt = 0;
// /f 命令带过来的初始关键词；窗口就绪后再补发。
let searchPrefill = '';
let fileSearch = null;
// 应用搜索目录：开始菜单/桌面快捷方式 + 运行中主程序；与文件索引分开预热。
let appSearch = null;
// 设置页可以随时读取状态，不会启动索引或延长驻留时间。
let fileSearchStarted = false;
// 最近一次使用索引的时间；闲置够久就 pause() 释放条目与目录监听。
let fileSearchLastUsedAt = 0;
let fileSearchIdleTimer = null;
// 格式转换：独立窗口 + 主进程任务服务；图片编解码通过 IPC 交给窗口渲染层。
let convertWin = null;
let convertService = null;
let convertCodecSeq = 0;
const convertCodecPending = new Map();
let networkWin = null;
let networkService = null;
// Explorer 右键菜单/命令行传入的文件先在这里排队，等应用与窗口就绪后合并成一批。
let convertReady = false;
let convertFilesPending = [];
let convertFilesPendingEnter = false;
let convertQueue = [];
let convertQueueEnter = false;
let convertQueueTimer = null;
let normalReady = false;
let calendarWin = null;
let calendarStore = null;
let calendarDesktopWin = null;
let calendarDesktopClickTimer = null;
let calendarDesktopIgnore = null;
let calendarDesktopMoveTimer = null;
let calendarDesktopBoundsLock = false;
let pendingCalendarDay = '';
let calendarRendererReady = false;
let overtimeWatch = null;
let workClock = null;
let systemLocked = false;
let systemSuspended = false;
let noteWin = null;
let updateWin = null;
let updater = null;
let updateDeferredVersion = '';
// 纯净模式期间被隐藏的自动更新窗口；退出纯净模式后只恢复这一类窗口。
let updateHiddenByPureMode = false;
// 每次进入纯净模式递增：异步创建窗口时用来判断「创建期间被纯模式收起」。
let pureModeEpoch = 1;
// 开启纯模式时保留「当前窗口」：记录最近聚焦的普通窗口，忽略托盘菜单与自动浮层。
let lastFocusedAppWindow = null;
let barReady = null;
let noteSaveTimer = null;
let noteClickTimer = null;
let noteIgnoreState = null;
let noteBoundsLock = false;
let noteFocusTaskId = null;
let pendingWorkbenchTaskId = null;
let pendingWorkbenchQuickCreate = false;
let appQuitting = false;
let panelLoaded = false;
let panelClosingForAvoid = false;
let panelAvoidTimer = null;
let dragStart = null;
let draggingBall = false;
let interactive = false;
// 锁屏 / 休眠期间球处于挂起态；窗口重建后要按这个状态补发一次。
let ballSuspended = false;

// 截图与贴图：选区会话、最近一次截图、快捷键服务、贴图与贴图菜单。
let shotSession = null;
let shotLast = null;
// 进入纯净模式时取消进行中的截图，但不要让截图收尾把刚隐藏的窗口又显示出来。
let suppressShotRestore = false;
let shotHistory;
let recording;
let shortcuts = null;
let pins = null;
let pinDrag = null;
let pinMenuWin = null;
let pinMenuReady = null;
let pinMenuShownAt = 0;
// OCR 懒加载：只有用户点「识别」时才创建服务，避免拖慢启动。
let ocr = null;
let ocrBusy = false;

let avoidActive = false;
let avoidClosing = false;
let savedBallBounds = null;
let barVisual = null;
let barEdge = null;
let barTimer = null;
let currentKey = null;
let avoidPausedFor = null;
// 合并后的 Windows 辅助进程：前台轮询 + 鼠标 / 键盘钩子 + 消息 ShellHook。
let windowsHelper = null;
// 当前宿主里编进了哪些能力：键盘 / ShellHook 是按开关编进脚本的，切换时要重启宿主。
let windowsHelperFlags = { keyboard: false, shell: false };
// 听歌状态：独立 SMTC 监听进程只输出“有没有音乐在播”，不碰标题、音频或播放器进程。
let mediaWatcher = null;
let mediaWatcherMetadata = false;
// 网易云 SMTC 不上报进度时，从它自己的播放日志补进度；只解析【playing】事件。
let neteaseProgress = null;
let neteaseFallbackSince = 0;
let mediaState = {
  playing: false,
  source: '',
  title: '',
  artist: '',
  album: '',
  durationMs: 0,
  positionMs: 0,
  sampledAt: 0,
};
let mediaStatus = { state: 'stopped', detail: '' };
// 消息提醒的监听订阅：都挂在同一个辅助进程上，不再单独起 PowerShell。
const messageWatcherEntries = new Set();
let gazeTimer = null;
let gazeSentX = null;
let gazeSentY = null;
// 连续静止的采样次数：够了就把视线采样降到低频，见 startGazeTracking。
let gazeIdleTicks = 0;

// 根据已保存的小球坐标选择设置面板所在显示器。
function displayForSettings() {
  if (settings.x == null || settings.y == null) return screen.getPrimaryDisplay();
  return screen.getDisplayNearestPoint({
    x: settings.x + HALF,
    y: settings.y + HALF,
  });
}

// 根据悬浮球窗口位置选择其所在显示器。
function displayForBall() {
  if (!ballWin) return screen.getPrimaryDisplay();
  const bounds = ballWin.getBounds();
  return screen.getDisplayNearestPoint({ x: bounds.x + HALF, y: bounds.y + HALF });
}

// 内置定义与插件定义合并；存储层和快照都从这份定义取白名单。
function allWidgetDefinitions() {
  const plugins = widgetPluginRegistry ? widgetPluginRegistry.getDefinitions() : [];
  return [...BUILTIN_WIDGETS, ...plugins];
}

function widgetDefinition(type) {
  const key = String(type || '');
  const builtin = BUILTIN_WIDGETS.find((widget) => widget.type === key);
  if (builtin) return builtin;
  return widgetPluginRegistry ? widgetPluginRegistry.getDefinition(key) : null;
}

function widgetPluginDescriptor(type) {
  return widgetPluginRegistry ? widgetPluginRegistry.getPlugin(String(type || '')) : null;
}

// 渲染层只拿普通对象；内置带名称，插件带描述符，缺失插件标记 missing。
function enrichWidget(widget) {
  if (!widget) return null;
  const builtin = BUILTIN_WIDGETS.find((entry) => entry.type === widget.type);
  if (builtin) {
    const enriched = { ...widget, source: 'builtin', name: builtin.name };
    // 弹性到岗记录只对需要上下班时间的两个内置组件有意义。
    if (widget.type === 'salary-timer' || widget.type === 'overtime-countdown') {
      enriched.flexClockAt = workClock ? workClock.clockAtFor(widget) : null;
    }
    return enriched;
  }
  const plugin = widgetPluginDescriptor(widget.type);
  if (plugin) {
    return {
      ...widget,
      source: 'plugin',
      name: plugin.name,
      plugin,
      install: widgetRepoStore ? widgetRepoStore.getInstall(widget.type) : null,
    };
  }
  return {
    ...widget,
    source: 'plugin',
    name: widget.type,
    plugin: null,
    missing: true,
  };
}

function widgetCatalog() {
  const builtins = BUILTIN_WIDGETS.map(publicBuiltinDefinition);
  const plugins = widgetPluginRegistry ? widgetPluginRegistry.getSnapshot().plugins : [];
  return [
    ...builtins,
    ...plugins.map((plugin) => ({
      ...plugin,
      install: widgetRepoStore ? widgetRepoStore.getInstall(plugin.id) : null,
    })),
  ];
}

function widgetPluginErrors() {
  return widgetPluginRegistry ? widgetPluginRegistry.getErrors() : [];
}

function widgetPluginsRevision() {
  return widgetPluginRegistry ? widgetPluginRegistry.getRevision() : 0;
}

// 当前上岛的小工具（只给小工具窗口和灵动岛传普通对象）。
function islandWidgetList() {
  if (!widgetStore) return [];
  const list = [];
  for (const widget of widgetStore.get().widgets) {
    if (!widget.onIsland) continue;
    const enriched = enrichWidget(widget);
    // 插件暂时缺失时无法执行 island 运行时，先不占用胶囊位置；恢复后自动回来。
    if (enriched.missing) continue;
    list.push({
      id: enriched.id,
      type: enriched.type,
      config: enriched.config,
      name: enriched.name,
      source: enriched.source,
      flexClockAt: enriched.flexClockAt,
      chipWidth: enriched.plugin ? enriched.plugin.island.width : undefined,
      plugin: enriched.plugin || undefined,
    });
  }
  return list;
}

function islandLyricsVisible() {
  return settings.lyricsEnabled === true && Boolean(mediaState.title) && !mediaState.clientLyricsVisible;
}

// 灵动岛是否至少配置了一项内容（时间 / 日期 / 天气 / 上岛小工具 / 今天的日程）。
function islandHasContent() {
  return Boolean(
    settings.islandShowTime ||
      settings.islandShowDate ||
      settings.islandShowWeather && settings.weatherEnabled !== false ||
      islandWidgetList().length ||
      islandSchedule ||
      islandLyricsVisible()
  );
}

// 本地日历日键，用于筛选今天的日程。
function localDayKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
    value.getDate()
  ).padStart(2, '0')}`;
}

// 今天最近的一条日程（正在进行的也算），供胶囊芯片与布局使用。
function nextIslandSchedule() {
  if (!calendarStore) return null;
  const state = calendarStore.get();
  const entries = Array.isArray(state && state.entries) ? state.entries : [];
  const now = new Date();
  const today = localDayKey(now);
  const minuteNow = now.getHours() * 60 + now.getMinutes();
  const rows = entries
    .filter(
      (entry) =>
        entry &&
        entry.kind === 'event' &&
        entry.day === today &&
        !entry.done &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(String(entry.start || ''))
    )
    .map((entry) => {
      const [startHour, startMinute] = String(entry.start).split(':').map(Number);
      const endMatch = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(entry.end || ''));
      const [endHour, endMinute] = endMatch ? String(entry.end).split(':').map(Number) : [0, 0];
      return {
        id: entry.id,
        day: entry.day,
        start: entry.start,
        end: entry.end || '',
        // 允许「只记时间」的日程，没标题时芯片显示“日程”。
        title: String(entry.title || '').trim().slice(0, 24) || '日程',
        startMinute: startHour * 60 + startMinute,
        endMinute: endMatch ? endHour * 60 + endMinute : startHour * 60 + startMinute,
      };
    })
    .filter((row) => row.endMinute >= minuteNow)
    .sort((left, right) => left.startMinute - right.startMinute);
  const next = rows[0];
  if (!next) return null;
  return { id: next.id, day: next.day, start: next.start, end: next.end, title: next.title };
}

// 首次布局时按小工具、日程和歌词估算宽度，渲染完成后改用实测值。
function islandLayoutWidgets() {
  const widgets = islandWidgetList();
  if (islandSchedule) widgets.push({ id: 'island-schedule', type: 'schedule', onIsland: true });
  // 仅显示歌词时，首次测量前也要给窗口一个有效的宽度。
  if (islandLyricsVisible()) {
    const chipWidth = settings.islandCompact ? 136 : 140;
    widgets.push({ type: 'lyrics', chipWidth: settings.lyricsMode === 'takeover' ? 280 : chipWidth });
  }
  return widgets;
}

// 日程变化（含跨分钟）后同步胶囊芯片；内容没变就不重发。
function updateIslandSchedule() {
  const next = nextIslandSchedule();
  const signature = next ? `${next.id}|${next.day}|${next.start}|${next.title}` : '';
  if (signature === lastScheduleSignature) return next;
  lastScheduleSignature = signature;
  islandSchedule = next;
  // 先按新内容重算窗口宽度，再把芯片发给渲染层，避免最后一帧裁掉标题。
  syncIsland();
  if (islandWin && !islandWin.isDestroyed() && !islandWin.webContents.isLoadingMainFrame()) {
    islandWin.webContents.send('island:schedule', islandSchedule);
  }
  return next;
}

// ---------------------------------------------------------------
// 陪伴：表情事件、胶囊台词、专注上岛、逾期扫描
// ---------------------------------------------------------------

// 给悬浮球发一个情绪事件；关闭表情开关后不再发送。
function sendBallEmotion(event, payload = {}) {
  if (!ballWin || ballWin.isDestroyed()) return false;
  if (settings.ballExpressionEnabled === false) return false;
  ballWin.webContents.send('ball:emotion', { event, ...payload, at: Date.now() });
  return true;
}

// 小球只需要“有没有音乐在播”；歌名、歌词不进入这条通道。
function sendBallMusic() {
  if (!ballWin || ballWin.isDestroyed()) return false;
  if (settings.ballExpressionEnabled === false) return false;
  ballWin.webContents.send('ball:music', { playing: Boolean(mediaState.playing) });
  return true;
}

function lyricsWindow(win) {
  return Boolean(win && !win.isDestroyed() && !win.webContents.isDestroyed());
}

function currentLyricsState() {
  if (lyricsService) return lyricsService.getSnapshot();
  return {
    track: null,
    lyrics: { status: 'idle', source: '', lines: [], offsetMs: 0, error: '', instrumental: false },
    transport: {
      playing: false,
      positionMs: 0,
      durationMs: 0,
      sampledAt: 0,
      estimated: false,
      progressSource: 'none',
    },
  };
}

function lyricsSettingsPayload() {
  return {
    islandMaterial: settings.islandMaterial,
    lyricsEnabled: settings.lyricsEnabled === true,
    lyricsMode: settings.lyricsMode === 'takeover' ? 'takeover' : 'chip',
    lyricsOnlineMatch: settings.lyricsOnlineMatch === true,
    lyricsCardPlayback: settings.lyricsCardPlayback === true,
    lyricsCardPinned: settings.lyricsCardPinned === true,
    lyricsTakeoverWidth: settings.lyricsTakeoverWidth === 'fixed' ? 'fixed' : 'auto',
    lyricsScript: ['original', 'simplified', 'traditional'].includes(settings.lyricsScript)
      ? settings.lyricsScript
      : 'original',
  };
}

// 有 SMTC 的客户端也可能用日志补进度，只有持续从窗口识别到播放时才提醒。
function suggestNeteaseSmtc() {
  return neteaseFallbackSince > 0 && Date.now() - neteaseFallbackSince >= 3000;
}

function lyricsPayload() {
  return {
    state: currentLyricsState(),
    suggestSmtc: suggestNeteaseSmtc(),
    settings: lyricsSettingsPayload(),
    stats: lyricsService ? lyricsService.getStats() : { count: 0, bytes: 0 },
  };
}

// 完整状态只在换歌、歌词变化、开关变化时发；进度走小包，避免每 800ms 重传整份歌词。
function broadcastLyrics(state, meta = {}) {
  const targets = [islandWin, nowPlayingWin];
  for (const win of targets) {
    if (!lyricsWindow(win)) continue;
    if (meta.positionOnly) {
      win.webContents.send('lyrics:position', {
        suggestSmtc: suggestNeteaseSmtc(),
        key: state && state.track ? state.track.key : '',
        playing: Boolean(state && state.transport && state.transport.playing),
        positionMs: Number(state && state.transport && state.transport.positionMs) || 0,
        durationMs: Number(state && state.transport && state.transport.durationMs) || 0,
        sampledAt: Number(state && state.transport && state.transport.sampledAt) || 0,
        estimated: Boolean(state && state.transport && state.transport.estimated),
        progressSource: String((state && state.transport && state.transport.progressSource) || 'none'),
        offsetMs: Number(state && state.lyrics && state.lyrics.offsetMs) || 0,
      });
    } else {
      win.webContents.send('lyrics:state', {
        state,
        suggestSmtc: suggestNeteaseSmtc(),
        settings: lyricsSettingsPayload(),
      });
    }
  }
}

// 媒体监听回调：同一份状态同时给小球、灵动岛和歌词卡。
// 位置更新每 800ms 一次，但只有播放状态变化才重新通知小球。
function setMediaState(next) {
  const playing = Boolean(next && next.playing);
  const previousPlaying = Boolean(mediaState.playing);
  const previousTitle = mediaState.title;
  const previousSource = mediaState.source;
  const wasVisible = islandLyricsVisible();
  mediaState = applyNeteaseProgress({
    playing,
    source: String((next && next.source) || '').slice(0, 160),
    title: String((next && next.title) || '').slice(0, 200),
    artist: String((next && next.artist) || '').slice(0, 200),
    album: String((next && next.album) || '').slice(0, 200),
    durationMs: Math.max(0, Math.round(Number(next && next.durationMs) || 0)),
    positionMs: Math.max(0, Math.round(Number(next && next.positionMs) || 0)),
    sampledAt: Math.max(0, Math.round(Number(next && next.sampledAt) || Date.now())),
    progressSource: next?.progressSource === 'netease-window' ? 'netease-window' : '',
  }, next?.cloudMusic);
  const windowPlayback = next?.progressSource === 'netease-window' && mediaState.playing && mediaState.title;
  neteaseFallbackSince = windowPlayback ? neteaseFallbackSince || Date.now() : 0;
  if (mediaState.playing !== previousPlaying) sendBallMusic();
  // 歌词开启时，歌曲开始/结束会改变“岛还有没有内容”，需要重算一次窗口显隐。
  if (
    settings.lyricsEnabled === true &&
    (islandLyricsVisible() !== wasVisible ||
      mediaState.title !== previousTitle ||
      mediaState.playing !== previousPlaying ||
      mediaState.source !== previousSource)
  ) {
    syncIsland();
  }
  if (lyricsService) lyricsService.updateMedia(mediaState);
}

function syncNeteaseProgress() {
  if (process.platform !== 'win32') return;
  const wanted = settings.lyricsEnabled === true;
  if (!wanted) {
    if (neteaseProgress) {
      neteaseProgress.stop();
      neteaseProgress = null;
    }
    return;
  }
  if (neteaseProgress) return;
  neteaseProgress = createNeteaseProgress();
  neteaseProgress.start().catch(() => {});
}

// 仅在打开歌词时读取网易云的进度和歌词窗口状态。
function applyNeteaseProgress(next, cloudMusic) {
  if (!settings.lyricsEnabled || !neteaseProgress) return next;
  return applyNeteaseLogProgress(neteaseProgress.snapshot(), next, next.sampledAt, cloudMusic);
}

// 按设置启停 SMTC 监听。歌词开启时读歌曲信息，只开小球舞动时只读播放状态。
function syncMediaWatcher() {
  const danceWanted =
    settings.ballExpressionEnabled !== false && settings.ballMusicDance !== false;
  const lyricsWanted = settings.lyricsEnabled === true;
  const wanted =
    process.platform === 'win32' &&
    !ballSuspended &&
    Boolean(ballWin) &&
    (danceWanted || lyricsWanted);
  const metadata = lyricsWanted;
  if (!wanted) {
    if (mediaWatcher) {
      mediaWatcher.stop();
      mediaWatcher = null;
      mediaWatcherMetadata = false;
    }
    mediaStatus = { state: 'stopped', detail: '' };
    setMediaState({ playing: false, source: '', sampledAt: Date.now() });
    return;
  }
  if (mediaWatcher && mediaWatcherMetadata === metadata) return;
  if (mediaWatcher) {
    mediaWatcher.stop();
    mediaWatcher = null;
  }
  mediaWatcherMetadata = metadata;
  mediaWatcher = startMediaWatcher({
    metadata,
    onState: (state) => setMediaState(state),
    onStatus: (status) => {
      mediaStatus = status || { state: 'stopped', detail: '' };
    },
  });
}

// 锁屏 / 休眠时让球真的停下来：表情睡下，渲染层停掉动画链与 CSS 呼吸，解锁后再唤醒。
// 这跟表情开关无关——即使关掉表情，这段常驻开销也该省掉。
function setBallSuspended(value) {
  ballSuspended = Boolean(value);
  if (!ballWin || ballWin.isDestroyed()) return false;
  ballWin.webContents.send('ball:power', { suspended: ballSuspended });
  sendBallEmotion(ballSuspended ? 'sleep' : 'wake');
  // 锁屏 / 休眠时把媒体监听也停掉；解锁恢复时再按开关拉起。
  syncMediaWatcher();
  return true;
}

// 胶囊台词：单行、限长；岛不可见时不排队，直接放弃（避免回来后被旧话刷屏）。
function sayIsland(text, options = {}) {
  const value = String(text == null ? '' : text)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  if (!value) return false;
  if (!settings.islandEnabled || settings.ballSpeakEnabled === false) return false;
  if (!islandWin || islandWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  islandSpeech = {
    id: ++islandSpeechSeq,
    text: value,
    tone: ['calm', 'happy', 'care', 'focus'].includes(options.tone) ? options.tone : 'calm',
    ttl: Math.max(1800, Math.min(9000, Math.round(Number(options.ttl) || 4200))),
  };
  clearTimeout(islandSpeechTimer);
  islandSpeechTimer = setTimeout(() => clearIslandSpeech('timeout'), islandSpeech.ttl);
  // 先按台词重算窗口宽度，再把这句话发过去，避免上一帧的窄窗口把字裁掉。
  syncIsland();
  if (!islandWin.webContents.isLoadingMainFrame()) {
    islandWin.webContents.send('island:say', islandSpeech);
  }
  return true;
}

// 收起当前台词并恢复胶囊原宽度。
function clearIslandSpeech(reason = 'timeout') {
  clearTimeout(islandSpeechTimer);
  islandSpeechTimer = null;
  if (!islandSpeech) return false;
  dropIslandSpeech(reason);
  // 先把窗口恢复成正常内容宽度，再让渲染层切回时间 / 天气，避免裁掉一帧。
  syncIsland();
  return true;
}

// 只清掉台词状态并通知渲染层，不重算窗口（供 syncIsland 收起时调用，避免递归）。
function dropIslandSpeech(reason = 'timeout') {
  clearTimeout(islandSpeechTimer);
  islandSpeechTimer = null;
  if (!islandSpeech) return false;
  islandSpeech = null;
  if (islandWin && !islandWin.isDestroyed() && !islandWin.webContents.isLoadingMainFrame()) {
    islandWin.webContents.send('island:say', { clear: true, reason });
  }
  return true;
}

// 看板里最多一个专注组件；它的配置就是专注钟的唯一来源。
function focusWidgetEntry() {
  if (!widgetStore) return null;
  return widgetStore.get().widgets.find((widget) => widget.type === 'focus') || null;
}

function focusWidgetConfig() {
  const entry = focusWidgetEntry();
  return focusTimer.sanitizeConfig(entry ? entry.config : null);
}

// 专注状态快照：胶囊、看板与简略卡片共用。
function focusSnapshot() {
  if (focus) return focus.snapshot();
  return {
    status: 'idle',
    sessionId: '',
    minutes: 25,
    totalMs: 0,
    remainingMs: 0,
    remainingText: '00:00',
    progress: 0,
    todayMs: 0,
    todaySessions: 0,
    endsAt: 0,
  };
}

// 专注状态广播；没有窗口时不报错。
function broadcastFocusState() {
  const state = focusSnapshot();
  for (const win of [islandWin, widgetsWin, islandWidgetWin]) {
    if (win && !win.isDestroyed()) win.webContents.send('focus:state', state);
  }
}

// 把专注组件放上 / 移下灵动岛（只在状态确实变化时写库）。
function setFocusIsland(onIsland) {
  const entry = focusWidgetEntry();
  if (!entry) return false;
  if (entry.onIsland === Boolean(onIsland)) return true;
  const result = widgetStore.setIsland(entry.id, Boolean(onIsland));
  if (!result.ok) return false;
  widgetStore.save();
  broadcastIslandWidgets();
  broadcastWidgetsChanged();
  return true;
}

// 专注开始：按配置自动上岛，并记住这次是自动加上的。
function autoFocusIsland() {
  if (!settings.islandEnabled) return false;
  if (!focusWidgetConfig().autoIsland) return false;
  const entry = focusWidgetEntry();
  if (!entry || entry.onIsland) return false;
  focusAutoIslanded = setFocusIsland(true);
  return focusAutoIslanded;
}

// 专注结束：只撤掉自动加上的那一次，用户手动上岛的不动。
function releaseFocusIsland() {
  if (!focusAutoIslanded) return;
  focusAutoIslanded = false;
  setFocusIsland(false);
}

// 专注结束统一收尾：先说话 / 庆祝，再撤掉自动上岛的胶囊。
function handleFocusEnd(summary) {
  if (companion) companion.noteFocusEnd(summary || {});
  releaseFocusIsland();
  broadcastFocusState();
}

// 工作台任务签名：自动保存非常频繁，签名没变就不重算逾期、不重发表情。
function taskSignature(tasks) {
  return (Array.isArray(tasks) ? tasks : [])
    .map(
      (task) =>
        `${task && task.id}:${task && task.status}:${task && task.due}:${
          task && task.finalizedAt ? 1 : 0
        }`
    )
    .join('|');
}

// 逾期数量变化时点亮琥珀棱边；真正要说的那句由 companion 限频。
function refreshOverdue() {
  if (!companion || !workbenchStore) return 0;
  const board = workbenchStore.get();
  const count = overdueCount(board && board.tasks, Date.now());
  companion.noteOverdue(count);
  return count;
}

// 离开又回来：20 秒采样一次系统空闲，长时间离开后恢复时给一句“你回来啦”。
function startIdleWatch() {
  stopIdleWatch();
  idleWatchTimer = setInterval(() => {
    if (!companion || systemLocked || systemSuspended) return;
    let idle = 0;
    try {
      idle = Number(powerMonitor.getSystemIdleTime()) || 0;
    } catch {
      return;
    }
    if (idle >= 300) {
      // 第一次发现“已经离开”时，用空闲秒数回推出真正的离开时刻。
      if (!awaySince) awaySince = Date.now() - idle * 1000;
      return;
    }
    if (awaySince && idle < 10) {
      const minutes = Math.round((Date.now() - awaySince) / 60000);
      awaySince = 0;
      if (minutes >= 5) companion.noteReturn(minutes);
    }
  }, 20000);
}

function stopIdleWatch() {
  clearInterval(idleWatchTimer);
  idleWatchTimer = null;
  awaySince = 0;
}

// 上岛小工具变化后同步给灵动岛并重算窗口宽度。
function broadcastIslandWidgets() {
  const widgets = islandWidgetList();
  if (islandWin && !islandWin.isDestroyed()) {
    islandWin.webContents.send('island:widgets', widgets);
  }
  if (islandWidgetOpen) {
    if (!islandWidgetEntry(islandWidgetId)) {
      closeIslandWidget();
    } else if (
      islandWidgetWin &&
      !islandWidgetWin.isDestroyed() &&
      !islandWidgetWin.webContents.isLoadingMainFrame()
    ) {
      islandWidgetWin.webContents.send('island-widget:state', islandWidgetPayload());
    }
  }
  syncIsland();
}

// 牛马倒计时自动上岛：打开灵动岛，写入 widgets.on_island。
function autoIslandCountdown(widget) {
  if (!widgetStore || !widget) return false;
  if (!settings.islandEnabled) return false;
  if (widget.onIsland) return true;
  const result = widgetStore.setIsland(widget.id, true);
  if (!result.ok) return false;
  widgetStore.save();
  broadcastIslandWidgets();
  broadcastWidgetsChanged();
  return true;
}

// 牛马倒计时自动上岛后，倒计时归零（下班时间）自动下岛。
function autoIslandOffCountdown(widget) {
  if (!widgetStore || !widget) return false;
  if (!widget.onIsland) return true;
  const result = widgetStore.setIsland(widget.id, false);
  if (!result.ok) return false;
  widgetStore.save();
  broadcastIslandWidgets();
  broadcastWidgetsChanged();
  return true;
}

// 电脑是否仍在线：锁屏、休眠 / 睡眠或系统 locked 状态都不算在线。
function systemIsOnline() {
  if (systemLocked || systemSuspended) return false;
  try {
    // locked 为锁屏；10 分钟无键鼠按离开 / 息屏处理，避免对着空桌弹关心。
    const state = powerMonitor.getSystemIdleState(600);
    return state !== 'locked' && state !== 'idle';
  } catch {
    return true;
  }
}

// 前台窗口是否像会议：只用于静音普通关心，不拦日程提醒。
function isMeetingForeground(info) {
  if (!info) return false;
  const text = `${info.processName || info.process || ''} ${info.title || ''} ${
    info.className || ''
  }`.toLowerCase();
  return /zoom|teams|webex|wemeet|tencentmeeting|腾讯会议|钉钉会议|飞书会议|google meet|meeting/.test(
    text
  );
}

// 天气关心：下一小时出现不同类别降水时，用关心通知球提示。
function showWeatherCare(info) {
  if (!info || !info.text) return false;
  return showNotice({
    id: `weather-care-${info.regionId || 'active'}-${Date.now()}`,
    type: 'care',
    message: info.text,
    noticeSide: 'left',
    autoDismissMs: 0,
  });
}

// 下班 10 分钟后的加班关心通知；已有通知时接在最左侧通知的左边。
function showOvertimeCare(widget, config) {
  if (!widget || !config) return false;
  return showNotice({
    id: `care-${widget.id}-${Date.now()}`,
    type: 'care',
    message: config.careText,
    noticeSide: 'left',
    autoDismissMs: 0,
  });
}

function islandWorkArea() {
  const workArea = displayForBall().workArea;
  return sideMenuOpen
    ? layout.islandAreaWithMenu(ballWin.getBounds(), settings, workArea)
    : workArea;
}

// 灵动岛内容当前是否应该显示：拖动、设置和避让会暂时收起它。
// 通知（喝水/久坐/加班关心/应用消息）不再隐藏灵动岛：通知球固定在小球左侧或上方，
// 灵动岛默认在小球右侧，二者各占一侧；只有右侧空间不足、灵动岛翻到左侧时才可能贴得很近。
function islandVisible() {
  // 纯净模式下灵动岛始终视为不可见，恢复时由 syncIsland 重新判断。
  if (settings.pureMode === true) return false;
  if (!settings.islandEnabled || !islandHasContent()) return false;
  if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) return false;
  if (avoidActive || avoidClosing || draggingBall || islandDragHidden) {
    return false;
  }
  if (panelClosingForAvoid) return false;
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) return false;
  return true;
}

// 灵动岛窗口的初始状态快照。
function islandStateSnapshot() {
  return {
    visible: islandVisible(),
    side: lastIslandState.side || 'right',
    cardOpen: nowPlayingOpen === true,
    clientLyricsVisible: Boolean(mediaState.clientLyricsVisible),
  };
}

// 歌词接管且卡片没打开时，岛窗口才需要为后方的播放控制胶囊多留 24px。
function islandLyricsControlsLayout() {
  return (
    islandLyricsVisible() &&
    settings.lyricsMode === 'takeover' &&
    nowPlayingOpen !== true &&
    !islandSpeech
  );
}

// 向面板、灵动岛与天气面板广播天气状态。
function broadcastWeather(state) {
  if (!state) return;
  lastWeatherState = state;
  for (const win of [islandWin, forecastWin, panelWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('weather:state', state);
    }
  }
}

// 同步灵动岛窗口位置、锚点和可见状态。
function syncIsland() {
  if (!islandWin || islandWin.isDestroyed()) return;
  // 纯净模式：收起灵动岛与依附在岛上的自动浮层；退出后按内容与媒体状态重算。
  if (settings.pureMode === true) {
    if (islandShown || islandWin.isVisible()) {
      islandWin.hide();
      islandShown = false;
    }
    islandMeasuredWidth = 0;
    setIslandInteractive(false);
    dropIslandSpeech('hidden');
    closeForecast();
    closeCalendarBrief();
    closeIslandWidget();
    closeQuickAdd();
    closeIslandWidgetMenu();
    closeNowPlaying('pure-mode');
    lastIslandState = {
      visible: false,
      side: lastIslandState.side || 'right',
      cardOpen: false,
      clientLyricsVisible: Boolean(mediaState.clientLyricsVisible),
    };
    return;
  }
  if (!settings.islandEnabled || !islandHasContent()) {
    if (islandShown) {
      islandWin.hide();
      islandShown = false;
    }
    // 收起来后清掉实测宽度：下次出现先按估算摆位，等渲染层量到真实内容再展开。
    islandMeasuredWidth = 0;
    setIslandInteractive(false);
    // 岛要消失了，台词也一起撤掉，避免重新出现时还挂着旧话。
    dropIslandSpeech('hidden');
    closeForecast('island-hidden');
    closeCalendarBrief();
    closeIslandWidget();
    closeQuickAdd();
    closeIslandWidgetMenu();
    if (settings.lyricsCardPinned !== true) closeNowPlaying('island-hidden');
    lastIslandState = {
      visible: false,
      side: lastIslandState.side || 'right',
      cardOpen: nowPlayingOpen === true,
      clientLyricsVisible: Boolean(mediaState.clientLyricsVisible),
    };
    return;
  }

  const visible = islandVisible();
  if (!visible) {
    setIslandInteractive(false);
    dropIslandSpeech('hidden');
    closeForecast('island-hidden');
    closeCalendarBrief();
    closeIslandWidget();
    closeQuickAdd();
    closeIslandWidgetMenu();
    if (settings.lyricsCardPinned !== true) closeNowPlaying('island-hidden');
  }
  let side = lastIslandState.side || 'right';
  let bounds = null;
  if (ballWin && !ballWin.isDestroyed()) {
    const placement = layout.islandBounds(
      ballWin.getBounds(),
      settings,
      islandWorkArea(),
      islandLayoutWidgets(),
      islandSpeech,
      islandMeasuredWidth,
      islandLyricsControlsLayout()
    );
    if (placement) {
      side = placement.side;
      bounds = placement.bounds;
    }
  }

  const islandAppeared = visible && !lastIslandState.visible;
  lastIslandState = {
    visible,
    side,
    cardOpen: nowPlayingOpen === true,
    clientLyricsVisible: Boolean(mediaState.clientLyricsVisible),
  };
  if (bounds) {
    const current = islandWin.getBounds();
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      islandWin.setBounds(bounds);
    }
    if (islandAppeared || (visible && current.height !== bounds.height)) emitBallAlignment();
  }
  if (!islandShown) {
    islandWin.showInactive();
    islandShown = true;
  }
  // 日历芯片被关掉后，简要面板失去锚点，直接收起。
  if (!settings.islandShowDate) closeCalendarBrief();
  if (!islandWin.webContents.isLoadingMainFrame()) {
    islandWin.webContents.send('island:state', lastIslandState);
  }
  if (forecastOpen) placeForecast();
  if (calendarBriefOpen) placeCalendarBrief();
  if (islandWidgetOpen) {
    if (!islandWidgetEntry(islandWidgetId)) {
      closeIslandWidget();
    } else {
      placeIslandWidget();
    }
  }
  if (quickAddOpen) placeQuickAdd();
  if (nowPlayingOpen) placeNowPlaying();
}

// 切换灵动岛窗口是否接收鼠标事件：仅当指针在胶囊上时由渲染层打开。
function setIslandInteractive(value) {
  islandInteractive = Boolean(value);
  if (islandWin && !islandWin.isDestroyed()) {
    islandWin.setIgnoreMouseEvents(!islandInteractive, { forward: true });
  }
}

// 天气面板的数据快照。
function forecastPayload() {
  return {
    settings,
    weather: lastWeatherState || (weather ? weather.snapshot() : null),
    placement: forecastPlacementMode,
  };
}

// 计算并应用天气面板位置；返回布局结果。
function placeForecast() {
  if (!ballWin || ballWin.isDestroyed()) return null;
  const placement = layout.forecastPlacement(
    ballWin.getBounds(),
    settings,
    islandWorkArea(),
    islandLayoutWidgets(),
    islandSpeech,
    islandMeasuredWidth
  );
  if (!placement) return null;
  forecastPlacementMode = placement.placement;
  if (forecastWin && !forecastWin.isDestroyed()) {
    const current = forecastWin.getBounds();
    const bounds = placement.bounds;
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      forecastWin.setBounds(bounds);
    }
  }
  return placement;
}

// 懒加载天气面板窗口。
function ensureForecastWindow() {
  if (forecastWin && !forecastWin.isDestroyed()) {
    return forecastReady || Promise.resolve();
  }
  forecastWin = createForecastWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  forecastReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    forecastWin.webContents.once('did-finish-load', done);
    if (!forecastWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 2000);
  });
  forecastWin.on('closed', () => {
    forecastOpen = false;
    forecastWin = null;
    forecastReady = null;
  });
  forecastWin.on('blur', () => {
    if (!forecastOpen) return;
    if (Date.now() - forecastOpenedAt < 350) return;
    closeForecast('blur');
  });
  return forecastReady;
}

// 打开天气面板：锚定在胶囊旁，展开 7 天预报并聚焦。
async function openForecast() {
  if (!settings.islandEnabled || !settings.islandShowWeather) return false;
  if (!islandVisible()) return false;
  if (!islandWin || islandWin.isDestroyed()) return false;
  closeIslandWidget();
  closeQuickAdd();
  closeCalendarBrief();
  closeNowPlaying();
  await ensureForecastWindow();
  if (!forecastWin || forecastWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const placement = placeForecast();
  if (!placement) return false;
  forecastOpen = true;
  forecastOpenedAt = Date.now();
  forecastWin.show();
  forecastWin.focus();
  if (!forecastWin.webContents.isLoadingMainFrame()) {
    forecastWin.webContents.send('forecast:state', forecastPayload());
  }
  return true;
}

// 关闭天气面板；blur 关闭时记录时间，避免胶囊点击立刻又把它打开。
function closeForecast() {
  const wasOpen = forecastOpen;
  forecastOpen = false;
  if (wasOpen) forecastClosedAt = Date.now();
  if (forecastWin && !forecastWin.isDestroyed()) {
    forecastWin.hide();
  }
  return wasOpen;
}

// 点击胶囊：打开或收起天气面板。
function toggleForecast() {
  if (!settings.islandEnabled || !settings.islandShowWeather) return false;
  if (forecastOpen) {
    closeForecast();
    return false;
  }
  if (Date.now() - forecastClosedAt < 300) return false;
  openForecast().catch((error) => console.error('open forecast failed', error));
  return true;
}

// 正在播放卡片的数据快照。卡片打开期间由 lyrics:state / lyrics:position 持续更新。
function nowPlayingPayload() {
  return {
    ...lyricsPayload(),
    placement: nowPlayingPlacementMode,
  };
}

// 卡片记住的是上一次用户摆的位置；窗口可能跨显示器，按最近显示器夹回工作区。
function savedNowPlayingBounds() {
  if (settings.lyricsCardPlaced !== true) return null;
  const x = Number(settings.lyricsCardX);
  const y = Number(settings.lyricsCardY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  const width = NOW_PLAYING_WINDOW_W;
  const height = NOW_PLAYING_WINDOW_H;
  return {
    x: Math.round(Math.max(area.x, Math.min(x, area.x + area.width - width))),
    y: Math.round(Math.max(area.y, Math.min(y, area.y + area.height - height))),
    width,
    height,
  };
}

function applyNowPlayingBounds(bounds) {
  if (!nowPlayingWin || nowPlayingWin.isDestroyed() || !bounds) return;
  nowPlayingPlacing = true;
  try {
    const current = nowPlayingWin.getBounds();
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      nowPlayingWin.setBounds(bounds);
    }
  } finally {
    nowPlayingPlacing = false;
  }
}

function saveNowPlayingPosition() {
  if (!nowPlayingWin || nowPlayingWin.isDestroyed()) return;
  if (!nowPlayingManual) return;
  const bounds = nowPlayingWin.getBounds();
  settings = store.set({
    ...settings,
    lyricsCardPlaced: true,
    lyricsCardX: bounds.x,
    lyricsCardY: bounds.y,
  });
  store.save();
}

function scheduleSaveNowPlayingPosition() {
  clearTimeout(nowPlayingMoveTimer);
  nowPlayingMoveTimer = setTimeout(() => {
    nowPlayingMoveTimer = null;
    saveNowPlayingPosition();
  }, 350);
}

function placeNowPlaying() {
  if (!ballWin || ballWin.isDestroyed()) return null;
  if (nowPlayingManual && nowPlayingWin && !nowPlayingWin.isDestroyed()) {
    return { placement: 'manual', bounds: nowPlayingWin.getBounds() };
  }
  const placement = layout.nowPlayingPlacement(
    ballWin.getBounds(),
    settings,
    islandWorkArea(),
    islandLayoutWidgets(),
    islandSpeech,
    islandMeasuredWidth
  );
  if (!placement) return null;
  nowPlayingPlacementMode = placement.placement;
  if (nowPlayingWin && !nowPlayingWin.isDestroyed()) {
    applyNowPlayingBounds(placement.bounds);
  }
  return placement;
}

function ensureNowPlayingWindow() {
  if (nowPlayingWin && !nowPlayingWin.isDestroyed()) {
    return nowPlayingReady || Promise.resolve();
  }
  nowPlayingWin = createNowPlayingWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  nowPlayingReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    nowPlayingWin.webContents.once('did-finish-load', done);
    if (!nowPlayingWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 2000);
  });
  nowPlayingWin.on('closed', () => {
    nowPlayingOpen = false;
    nowPlayingWin = null;
    nowPlayingReady = null;
  });
  nowPlayingWin.on('blur', () => {
    if (!nowPlayingOpen || nowPlayingDialogOpen) return;
    if (settings.lyricsCardPinned === true) return;
    if (nowPlayingMoveTimer || Date.now() - nowPlayingMovedAt < 450) return;
    if (Date.now() - nowPlayingOpenedAt < 350) return;
    closeNowPlaying('blur');
  });
  nowPlayingWin.on('move', () => {
    if (nowPlayingPlacing || !nowPlayingOpen) return;
    nowPlayingMovedAt = Date.now();
    if (settings.lyricsCardPinned === true) return;
    nowPlayingManual = true;
    scheduleSaveNowPlayingPosition();
  });
  return nowPlayingReady;
}

async function openNowPlaying() {
  if (settings.lyricsEnabled !== true) return false;
  if (!islandVisible()) return false;
  if (!islandWin || islandWin.isDestroyed()) return false;
  closeForecast();
  closeIslandWidget();
  closeQuickAdd();
  closeCalendarBrief();
  closeIslandWidgetMenu();
  await ensureNowPlayingWindow();
  if (!nowPlayingWin || nowPlayingWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const saved = savedNowPlayingBounds();
  nowPlayingManual = Boolean(saved);
  if (saved) {
    applyNowPlayingBounds(saved);
  } else {
    const placement = placeNowPlaying();
    if (!placement) return false;
  }
  nowPlayingOpen = true;
  nowPlayingOpenedAt = Date.now();
  // 卡片打开时控制胶囊收起，岛窗口从“歌词 + 控制”高度恢复到普通高度。
  syncIsland();
  if (!nowPlayingOpen || !nowPlayingWin || nowPlayingWin.isDestroyed()) return false;
  nowPlayingWin.show();
  nowPlayingWin.focus();
  if (!nowPlayingWin.webContents.isLoadingMainFrame()) {
    nowPlayingWin.webContents.send('now-playing:state', nowPlayingPayload());
  }
  return true;
}

function closeNowPlaying(reason = 'close') {
  const wasOpen = nowPlayingOpen;
  if (wasOpen) saveNowPlayingPosition();
  clearTimeout(nowPlayingMoveTimer);
  nowPlayingMoveTimer = null;
  nowPlayingOpen = false;
  if (wasOpen) nowPlayingClosedAt = Date.now();
  if (nowPlayingWin && !nowPlayingWin.isDestroyed()) nowPlayingWin.hide();
  if (wasOpen && reason !== 'island-hidden' && islandVisible()) syncIsland();
  return wasOpen;
}

function toggleNowPlaying() {
  if (settings.lyricsEnabled !== true) return false;
  if (nowPlayingOpen) {
    closeNowPlaying('toggle');
    return false;
  }
  if (Date.now() - nowPlayingClosedAt < 300) return false;
  openNowPlaying().catch((error) => console.error('open now playing failed', error));
  return true;
}

// 日历简要面板的数据快照：今天 + 从今天起的日程（最多 80 条，带标签）。
function calendarBriefPayload() {
  const state = calendarStore ? calendarStore.get() : { entries: [], tags: [] };
  const today = localDayKey(new Date());
  const events = (Array.isArray(state.entries) ? state.entries : [])
    .filter((entry) => entry && entry.kind === 'event' && entry.day >= today)
    .sort((left, right) => {
      if (left.day !== right.day) return left.day < right.day ? -1 : 1;
      const leftStart = left.start || '99:99';
      const rightStart = right.start || '99:99';
      if (leftStart !== rightStart) return leftStart < rightStart ? -1 : 1;
      return (Number(left.createdAt) || 0) - (Number(right.createdAt) || 0);
    })
    .slice(0, 80);
  return {
    today,
    tags: Array.isArray(state.tags) ? state.tags : [],
    events,
    placement: calendarBriefPlacementMode,
    settings,
  };
}

// 计算并应用日历简要面板位置；返回布局结果。
function placeCalendarBrief() {
  if (!ballWin || ballWin.isDestroyed()) return null;
  const placement = layout.calendarBriefPlacement(
    ballWin.getBounds(),
    settings,
    islandWorkArea(),
    islandLayoutWidgets(),
    islandSpeech,
    islandMeasuredWidth
  );
  if (!placement) return null;
  calendarBriefPlacementMode = placement.placement;
  if (calendarBriefWin && !calendarBriefWin.isDestroyed()) {
    const current = calendarBriefWin.getBounds();
    const bounds = placement.bounds;
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      calendarBriefWin.setBounds(bounds);
    }
  }
  return placement;
}

// 懒加载日历简要面板窗口。
function ensureCalendarBriefWindow() {
  if (calendarBriefWin && !calendarBriefWin.isDestroyed()) {
    return calendarBriefReady || Promise.resolve();
  }
  calendarBriefWin = createCalendarBriefWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  calendarBriefReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    calendarBriefWin.webContents.once('did-finish-load', done);
    if (!calendarBriefWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 2000);
  });
  calendarBriefWin.on('closed', () => {
    calendarBriefOpen = false;
    calendarBriefWin = null;
    calendarBriefReady = null;
  });
  calendarBriefWin.on('blur', () => {
    if (!calendarBriefOpen) return;
    if (Date.now() - calendarBriefOpenedAt < 350) return;
    closeCalendarBrief('blur');
  });
  return calendarBriefReady;
}

// 打开日历简要面板：锚定在胶囊旁，展示最近节日、今天与未来日程。
async function openCalendarBrief() {
  if (!settings.islandEnabled || !settings.islandShowDate) return false;
  if (!islandVisible()) return false;
  if (!islandWin || islandWin.isDestroyed()) return false;
  closeForecast();
  closeQuickAdd();
  closeIslandWidget();
  closeIslandWidgetMenu();
  closeNowPlaying();
  await ensureCalendarBriefWindow();
  if (!calendarBriefWin || calendarBriefWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const placement = placeCalendarBrief();
  if (!placement) return false;
  calendarBriefOpen = true;
  calendarBriefOpenedAt = Date.now();
  calendarBriefWin.show();
  calendarBriefWin.focus();
  if (!calendarBriefWin.webContents.isLoadingMainFrame()) {
    calendarBriefWin.webContents.send('calendar-brief:state', calendarBriefPayload());
  }
  return true;
}

// 关闭日历简要面板；blur 关闭时记录时间，避免胶囊点击立刻又把它打开。
function closeCalendarBrief() {
  const wasOpen = calendarBriefOpen;
  calendarBriefOpen = false;
  if (wasOpen) calendarBriefClosedAt = Date.now();
  if (calendarBriefWin && !calendarBriefWin.isDestroyed()) {
    calendarBriefWin.hide();
  }
  return wasOpen;
}

// 点击胶囊上的日历芯片：打开或收起日历简要面板。
function toggleCalendarBrief() {
  if (!settings.islandEnabled || !settings.islandShowDate) return false;
  if (calendarBriefOpen) {
    closeCalendarBrief();
    return false;
  }
  if (Date.now() - calendarBriefClosedAt < 300) return false;
  openCalendarBrief().catch((error) => console.error('open calendar brief failed', error));
  return true;
}

// 日历数据变化后刷新已打开的简要面板。
function refreshCalendarBrief() {
  if (!calendarBriefOpen) return;
  if (!calendarBriefWin || calendarBriefWin.isDestroyed()) return;
  if (calendarBriefWin.webContents.isLoadingMainFrame()) return;
  calendarBriefWin.webContents.send('calendar-brief:state', calendarBriefPayload());
}

// 校验并返回当前上岛的小工具。
function islandWidgetEntry(id) {
  const key = String(id || '');
  if (!key) return null;
  return islandWidgetList().find((widget) => widget.id === key) || null;
}

// ---------------------------------------------------------------
// 系统监控：内存 / CPU / 磁盘 / GPU / 网络 / 开机时长
// ---------------------------------------------------------------

// 看板里是否存在系统监控组件；只有存在时才开采样定时器。
function hasSystemWidget() {
  if (!widgetStore) return false;
  return widgetStore.get().widgets.some((widget) => widget.type === 'system-monitor');
}

// 拿当前系统状态；首次访问时补一次采样。
function currentSystemState() {
  if (!systemMonitor || !hasSystemWidget()) return null;
  if (!lastSystemState) lastSystemState = systemMonitor.sample();
  return lastSystemState;
}

// 采样并推给灵动岛、系统监控卡片与上岛简略卡片。
function broadcastSystemState() {
  if (!systemMonitor) return null;
  lastSystemState = systemMonitor.sample();
  for (const win of [islandWin, widgetsWin, islandWidgetWin]) {
    if (win && !win.isDestroyed() && !win.webContents.isLoadingMainFrame()) {
      win.webContents.send('system:state', lastSystemState);
    }
  }
  return lastSystemState;
}

// 网速和 GPU 使用额外的性能计数器，仅在对应视图可见时启用。
function refreshSystemState() {
  const widget = widgetStore.get().widgets.find((item) => item.type === 'system-monitor');
  const onIsland = widget?.onIsland && ['network', 'gpu'].includes(widget.config?.primary);
  const needed = (widgetsWin?.isVisible() && !widgetsWin.isMinimized()) ||
    (islandWidgetOpen && islandWidgetId === widget?.id) ||
    (onIsland && islandWin?.isVisible());
  systemMonitor.refresh(needed, broadcastSystemState);
}

// 有组件就每 5 秒采样，移除后停掉，避免无意义地读系统。
function syncSystemMonitor() {
  if (hasSystemWidget()) {
    systemMonitor.start(refreshSystemState);
  } else {
    systemMonitor.stop();
    lastSystemState = null;
  }
}

// 小工具简略窗口的数据快照。
function islandWidgetPayload() {
  return {
    settings: {
      islandMaterial: settings.islandMaterial,
      islandHideSalary: settings.islandHideSalary,
      size: settings.size,
      ballMaterial: settings.ballMaterial,
      ballColor: settings.ballColor,
      eyeColor: settings.eyeColor,
      theme: settings.theme,
    },
    widget: islandWidgetEntry(islandWidgetId),
    system: currentSystemState(),
    network: networkGlance.summarize(networkService ? networkService.snapshot() : null),
    placement: islandWidgetPlacementMode,
  };
}

function toggleSalaryVisibility() {
  if (!islandWidgetOpen || islandWidgetEntry(islandWidgetId)?.type !== 'salary-timer') return;
  settings = store.set({ ...settings, islandHideSalary: !settings.islandHideSalary });
  store.save();
  broadcast();
}

// 计算并应用小工具简略窗口位置。
function placeIslandWidget() {
  if (!ballWin || ballWin.isDestroyed()) return null;
  const placement = layout.widgetPlacement(
    ballWin.getBounds(),
    settings,
    islandWorkArea(),
    islandLayoutWidgets(),
    islandSpeech,
    islandMeasuredWidth
  );
  if (!placement) return null;
  islandWidgetPlacementMode = placement.placement;
  if (islandWidgetWin && !islandWidgetWin.isDestroyed()) {
    const current = islandWidgetWin.getBounds();
    const bounds = placement.bounds;
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      islandWidgetWin.setBounds(bounds);
    }
  }
  return placement;
}

// 懒加载小工具简略窗口。
function ensureIslandWidgetWindow() {
  if (islandWidgetWin && !islandWidgetWin.isDestroyed()) {
    return islandWidgetReady || Promise.resolve();
  }
  islandWidgetWin = createIslandWidgetWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  islandWidgetReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    islandWidgetWin.webContents.once('did-finish-load', done);
    if (!islandWidgetWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 2000);
  });
  islandWidgetWin.on('closed', () => {
    islandWidgetOpen = false;
    islandWidgetWin = null;
    islandWidgetReady = null;
  });
  islandWidgetWin.on('blur', () => {
    if (!islandWidgetOpen) return;
    if (Date.now() - islandWidgetOpenedAt < 350) return;
    closeIslandWidget();
  });
  return islandWidgetReady;
}

// 打开某个上岛小工具的简略窗口；切换时复用同一个窗口。
async function openIslandWidget(widgetId) {
  if (!settings.islandEnabled) return false;
  if (!islandVisible()) return false;
  if (!islandWin || islandWin.isDestroyed()) return false;
  const entry = islandWidgetEntry(widgetId);
  if (!entry) return false;
  closeForecast();
  closeCalendarBrief();
  closeQuickAdd();
  closeNowPlaying();
  islandWidgetId = entry.id;
  await ensureIslandWidgetWindow();
  if (!islandWidgetWin || islandWidgetWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const placement = placeIslandWidget();
  if (!placement) return false;
  islandWidgetOpen = true;
  if (entry.type === 'system-monitor') refreshSystemState();
  islandWidgetOpenedAt = Date.now();
  islandWidgetWin.show();
  islandWidgetWin.focus();
  if (!islandWidgetWin.webContents.isLoadingMainFrame()) {
    islandWidgetWin.webContents.send('island-widget:state', islandWidgetPayload());
  }
  return true;
}

// 关闭小工具简略窗口；记录时间，避免胶囊点击在失焦关闭后立刻重开。
function closeIslandWidget() {
  const wasOpen = islandWidgetOpen;
  islandWidgetOpen = false;
  if (wasOpen) islandWidgetClosedAt = Date.now();
  if (islandWidgetWin && !islandWidgetWin.isDestroyed()) {
    islandWidgetWin.hide();
  }
  return wasOpen;
}

// 点击胶囊上的小工具：打开 / 收起 / 切换到另一个小工具。
function toggleIslandWidget(widgetId) {
  if (!settings.islandEnabled) return false;
  if (!islandVisible()) return false;
  const entry = islandWidgetEntry(widgetId);
  if (!entry) return false;
  if (islandWidgetOpen && islandWidgetId === entry.id) {
    closeIslandWidget();
    return false;
  }
  if (
    !islandWidgetOpen &&
    islandWidgetId === entry.id &&
    Date.now() - islandWidgetClosedAt < 300
  ) {
    return false;
  }
  openIslandWidget(entry.id).catch((error) =>
    console.error('open island widget failed', error)
  );
  return true;
}

// ---------------------------------------------------------------
// 一句话记下：胶囊 → 输入条
// ---------------------------------------------------------------

// 输入条的数据快照：主题、球色与展开方向。
function quickAddPayload() {
  return {
    settings: {
      islandMaterial: settings.islandMaterial,
      size: settings.size,
      ballMaterial: settings.ballMaterial,
      ballColor: settings.ballColor,
      eyeColor: settings.eyeColor,
      theme: settings.theme,
    },
    placement: quickAddPlacementMode,
  };
}

// 计算并应用输入条位置。
function placeQuickAdd() {
  if (!ballWin || ballWin.isDestroyed()) return null;
  const placement = layout.quickAddPlacement(
    ballWin.getBounds(),
    settings,
    islandWorkArea(),
    islandLayoutWidgets(),
    islandSpeech,
    islandMeasuredWidth
  );
  if (!placement) return null;
  quickAddPlacementMode = placement.placement;
  if (quickAddWin && !quickAddWin.isDestroyed()) {
    const current = quickAddWin.getBounds();
    const bounds = placement.bounds;
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      quickAddWin.setBounds(bounds);
    }
  }
  return placement;
}

// 懒加载输入条窗口。
function ensureQuickAddWindow() {
  if (quickAddWin && !quickAddWin.isDestroyed()) {
    return quickAddReady || Promise.resolve();
  }
  quickAddWin = createQuickAddWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  quickAddReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    quickAddWin.webContents.once('did-finish-load', done);
    if (!quickAddWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 2000);
  });
  quickAddWin.on('closed', () => {
    quickAddOpen = false;
    quickAddWin = null;
    quickAddReady = null;
  });
  quickAddWin.on('blur', () => {
    if (!quickAddOpen) return;
    if (Date.now() - quickAddOpenedAt < 350) return;
    closeQuickAdd();
  });
  return quickAddReady;
}

// 打开输入条：胶囊可见时才能展开，和天气面板 / 小工具卡互斥。
async function openQuickAdd() {
  if (!settings.islandEnabled) return false;
  if (!islandVisible()) return false;
  if (!islandWin || islandWin.isDestroyed()) return false;
  closeForecast();
  closeIslandWidget();
  closeCalendarBrief();
  closeNowPlaying();
  await ensureQuickAddWindow();
  if (!quickAddWin || quickAddWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const placement = placeQuickAdd();
  if (!placement) return false;
  quickAddOpen = true;
  quickAddOpenedAt = Date.now();
  quickAddWin.show();
  quickAddWin.focus();
  if (!quickAddWin.webContents.isLoadingMainFrame()) {
    quickAddWin.webContents.send('quick-add:state', quickAddPayload());
  }
  return true;
}

// 收起输入条；记录时间，避免胶囊点击在失焦关闭后立刻重开。
function closeQuickAdd() {
  const wasOpen = quickAddOpen;
  quickAddOpen = false;
  if (wasOpen) quickAddClosedAt = Date.now();
  if (quickAddWin && !quickAddWin.isDestroyed()) quickAddWin.hide();
  return wasOpen;
}

// 点击胶囊时间区域：打开 / 收起输入条。
function toggleQuickAdd() {
  if (!settings.islandEnabled) return false;
  if (quickAddOpen) {
    closeQuickAdd();
    return false;
  }
  if (Date.now() - quickAddClosedAt < 300) return false;
  openQuickAdd().catch((error) => console.error('open quick add failed', error));
  return true;
}

// ---------------------------------------------------------------
// 上岛小工具：右键菜单
// ---------------------------------------------------------------

// 菜单数据快照：类型、展开方向与小球材质。
function islandMenuPayload() {
  if (islandMenuKind === 'lyrics') {
    return {
      kind: 'lyrics',
      id: '',
      type: 'lyrics',
      name: '歌词',
      icon: 'note',
      iconUrl: '',
      placement: islandMenuPlacementMode,
      settings: {
        ballColor: settings.ballColor,
        eyeColor: settings.eyeColor,
        theme: settings.theme,
      },
    };
  }
  const entry = islandWidgetEntry(islandMenuWidgetId);
  const builtin = BUILTIN_WIDGETS.find((widget) => widget.type === islandMenuWidgetType);
  const plugin = entry && entry.plugin ? entry.plugin : null;
  return {
    kind: 'widget',
    id: islandMenuWidgetId,
    type: islandMenuWidgetType,
    name: entry ? entry.name : '',
    icon: builtin ? builtin.icon : (plugin && plugin.island.icon) || 'square2Stack',
    iconUrl: plugin ? plugin.iconUrl : '',
    placement: islandMenuPlacementMode,
    settings: {
      ballColor: settings.ballColor,
      eyeColor: settings.eyeColor,
      theme: settings.theme,
    },
  };
}

// 计算并应用菜单位置；anchor 是被右键 chip 相对胶囊窗口的矩形。
function placeIslandMenu(anchor) {
  if (!islandWin || islandWin.isDestroyed()) return null;
  const placement = layout.islandMenuPlacement(
    islandWin.getBounds(),
    displayForBall().workArea,
    anchor
  );
  if (!placement) return null;
  islandMenuPlacementMode = placement.placement;
  if (islandMenuWin && !islandMenuWin.isDestroyed()) {
    const current = islandMenuWin.getBounds();
    const bounds = placement.bounds;
    if (
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    ) {
      islandMenuWin.setBounds(bounds);
    }
  }
  return placement;
}

// 懒加载右键菜单窗口。
function ensureIslandMenuWindow() {
  if (islandMenuWin && !islandMenuWin.isDestroyed()) {
    return islandMenuReady || Promise.resolve();
  }
  islandMenuWin = createIslandMenuWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  islandMenuReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    islandMenuWin.webContents.once('did-finish-load', done);
    if (!islandMenuWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 2000);
  });
  islandMenuWin.on('closed', () => {
    islandMenuOpen = false;
    islandMenuWin = null;
    islandMenuReady = null;
    islandMenuKind = '';
    islandMenuWidgetId = '';
    islandMenuWidgetType = '';
  });
  islandMenuWin.on('blur', () => {
    if (!islandMenuOpen) return;
    if (Date.now() - islandMenuOpenedAt < 250) return;
    closeIslandWidgetMenu();
  });
  return islandMenuReady;
}

// 右键胶囊上的小工具 chip：打开它对应的菜单。
async function openIslandWidgetMenu(payload) {
  if (!settings.islandEnabled) return false;
  if (!islandVisible()) return false;
  const entry = islandWidgetEntry(payload && payload.id);
  if (!entry) return false;
  const anchor = payload && payload.anchor;
  if (
    !anchor ||
    !Number.isFinite(Number(anchor.left)) ||
    !Number.isFinite(Number(anchor.width))
  ) {
    return false;
  }
  closeForecast();
  closeCalendarBrief();
  closeIslandWidget();
  closeQuickAdd();
  islandMenuKind = 'widget';
  islandMenuWidgetId = entry.id;
  islandMenuWidgetType = entry.type;
  await ensureIslandMenuWindow();
  if (!islandMenuWin || islandMenuWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const placement = placeIslandMenu(anchor);
  if (!placement) return false;
  islandMenuOpen = true;
  islandMenuOpenedAt = Date.now();
  islandMenuWin.show();
  islandMenuWin.focus();
  if (!islandMenuWin.webContents.isLoadingMainFrame()) {
    islandMenuWin.webContents.send('island-menu:state', islandMenuPayload());
  }
  // 上屏窗口也是置顶窗口；菜单必须在同层里再抬一次，否则可能被盖住。
  try {
    islandMenuWin.moveTop();
  } catch (error) {
    console.error('raise island menu failed', error);
  }
  return true;
}

// 收起菜单；清掉当前目标，避免下次复用旧 id。
// 歌词右键菜单：锚定当前歌词，动作是打开播放卡片 / 下岛关闭歌词。
async function openLyricsMenu(payload) {
  if (settings.lyricsEnabled !== true) return false;
  if (!islandVisible()) return false;
  const snapshot = lyricsService ? lyricsService.getSnapshot() : null;
  if (!snapshot || !snapshot.track) return false;
  const anchor = payload && payload.anchor;
  if (
    !anchor ||
    !Number.isFinite(Number(anchor.left)) ||
    !Number.isFinite(Number(anchor.width))
  ) {
    return false;
  }
  closeForecast();
  closeCalendarBrief();
  closeIslandWidget();
  closeQuickAdd();
  closeIslandWidgetMenu();
  islandMenuKind = 'lyrics';
  islandMenuWidgetId = '';
  islandMenuWidgetType = '';
  await ensureIslandMenuWindow();
  if (!islandMenuWin || islandMenuWin.isDestroyed()) return false;
  if (!islandVisible()) return false;
  const placement = placeIslandMenu(anchor);
  if (!placement) return false;
  islandMenuOpen = true;
  islandMenuOpenedAt = Date.now();
  islandMenuWin.show();
  islandMenuWin.focus();
  if (!islandMenuWin.webContents.isLoadingMainFrame()) {
    islandMenuWin.webContents.send('island-menu:state', islandMenuPayload());
  }
  try {
    islandMenuWin.moveTop();
  } catch (error) {
    console.error('raise lyrics menu failed', error);
  }
  return true;
}

function closeIslandWidgetMenu() {
  const wasOpen = islandMenuOpen;
  islandMenuOpen = false;
  islandMenuKind = '';
  islandMenuWidgetId = '';
  islandMenuWidgetType = '';
  if (islandMenuWin && !islandMenuWin.isDestroyed()) islandMenuWin.hide();
  return wasOpen;
}

// 「下岛」：只撤下上岛标记，组件仍留在小工具看板。
// 专注组件按用户选择「下岛并结束这一轮」，同时关掉自动上岛，避免下一轮悄悄回来。
// 歌词菜单的「下岛」：关闭歌词总开关，岛回到时间 / 天气 / 小工具。
function disableLyricsFromIsland() {
  if (settings.lyricsEnabled !== true) return true;
  const before = settings;
  settings = store.set({ ...settings, lyricsEnabled: false });
  store.save();
  broadcast();
  syncIsland();
  syncWindowsHelper();
  if (lyricsService) lyricsService.refreshSettings(before);
  syncMediaWatcher();
  syncNeteaseProgress();
  closeNowPlaying('lyrics-off');
  return true;
}

function removeIslandWidget(id) {
  const entry = islandWidgetEntry(id);
  if (!entry || !widgetStore) return false;
  const result = widgetStore.setIsland(entry.id, false);
  if (!result.ok) return false;
  widgetStore.save();
  if (entry.type === 'focus') {
    focusAutoIslanded = false;
    const config = focusTimer.sanitizeConfig(entry.config);
    if (config.autoIsland) {
      widgetStore.update(entry.id, { ...config, autoIsland: false });
      widgetStore.save();
    }
    if (focus && focus.isActive()) focus.stop('stopped');
  }
  broadcastIslandWidgets();
  broadcastWidgetsChanged();
  return true;
}

// 单条新增任务（不经过整份快照），并让已打开的工作台把这条合并进本地状态。
function addTaskRecord(input) {
  if (!workbenchStore) return { ok: false, error: 'store' };
  const result = workbenchStore.addTask(input);
  if (!result.ok) return result;
  workbenchStore.save();
  if (workbenchWin && !workbenchWin.isDestroyed()) {
    // 一句话记下可能新建标签：把最新标签一起带上，工作台合并后下次快照才不会丢。
    workbenchWin.webContents.send('workbench:task-created', {
      task: result.task,
      tags: workbenchStore.get().tags,
    });
  }
  broadcastCalendarTasks();
  return result;
}

// 通知已打开的工作台合并单条更新，包含 Agent 追加的备注与到期字段。
function broadcastWorkbenchTaskUpdate(task) {
  if (!task) return;
  if (workbenchWin && !workbenchWin.isDestroyed()) {
    workbenchWin.webContents.send('workbench:task-patch', {
      ...taskPatch(task),
      title: task.title,
      note: task.note,
      remarks: task.remarks,
      priority: task.priority,
      due: task.due,
      dueTime: task.dueTime,
      tags: Array.isArray(task.tags) ? task.tags.slice() : [],
    });
  }
  broadcastCalendarTasks();
}

// 创建灵动岛窗口；加载完成后立即同步一次位置与设置。
function createIsland() {
  islandWin = createIslandWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  islandShown = false;
  islandReady = new Promise((resolve) => {
    islandWin.webContents.once('did-finish-load', resolve);
    if (!islandWin.webContents.isLoadingMainFrame()) resolve();
  });
  islandWin.on('closed', () => {
    islandWin = null;
    islandReady = null;
    islandShown = false;
    islandMeasuredWidth = 0;
  });
  islandReady.then(() => {
    if (!islandWin || islandWin.isDestroyed()) return;
    syncIsland();
    islandWin.webContents.send('settings:changed', settings);
    if (lastWeatherState) islandWin.webContents.send('weather:state', lastWeatherState);
  });
}

// 按吸附位置和尺寸重新计算并放置悬浮球。
function placeBall() {
  if (!ballWin || ballWin.isDestroyed()) return;
  const bounds = layout.boundsForPosition(settings, displayForSettings().workArea);
  ballWin.setBounds(bounds);
  settings = store.set({ ...settings, x: bounds.x, y: bounds.y });
  syncIsland();
  updateMessageWindow();
}

// 向所有已创建的窗口广播最新设置。
function broadcast() {
  for (const win of [ballWin, panelWin, barWin, islandWin, forecastWin, islandWidgetWin, quickAddWin, nowPlayingWin, workbenchWin, widgetsWin, calendarWin, searchWin, convertWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('settings:changed', settings);
    }
  }
  for (const win of widgetScreenWins.values()) {
    if (win && !win.isDestroyed()) win.webContents.send('settings:changed', settings);
  }
}

// 切换悬浮球是否接收鼠标交互。
function setInteractive(value) {
  interactive = !!value;
  if (ballWin && !ballWin.isDestroyed()) {
    ballWin.setIgnoreMouseEvents(!interactive, { forward: true });
  }
}

// 启动定时视线追踪并向小球发送偏移。
// 用自适应采样：光标在动时 50ms（20Hz）保证跟手；连续静止 0.4 秒后降到 100ms（10Hz）。
// 球不可见 / 避让时也按低频探测，空闲时主进程的原生调用少一半，球回来时下一帧就能跟上。
const GAZE_ACTIVE_MS = 50;
const GAZE_IDLE_MS = 100;
const GAZE_IDLE_TICKS = 8;

function startGazeTracking() {
  stopGazeTracking();
  gazeIdleTicks = 0;
  scheduleGaze(GAZE_ACTIVE_MS);
}

// 用 setTimeout 链而不是固定 interval：采样间隔要能随光标是否移动动态调整。
function scheduleGaze(delay) {
  clearTimeout(gazeTimer);
  gazeTimer = setTimeout(runGaze, delay);
}

function runGaze() {
  gazeTimer = null;
  if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible() || avoidActive) {
    gazeSentX = null;
    gazeSentY = null;
    scheduleGaze(GAZE_IDLE_MS);
    return;
  }
  const point = screen.getCursorScreenPoint();
  const bounds = ballWin.getBounds();
  const dx = point.x - (bounds.x + HALF);
  const dy = point.y - (bounds.y + HALF);
  const moved =
    gazeSentX == null ||
    Math.abs(dx - gazeSentX) >= 0.75 ||
    Math.abs(dy - gazeSentY) >= 0.75;
  if (!moved) {
    gazeIdleTicks += 1;
    scheduleGaze(gazeIdleTicks >= GAZE_IDLE_TICKS ? GAZE_IDLE_MS : GAZE_ACTIVE_MS);
    return;
  }
  gazeSentX = dx;
  gazeSentY = dy;
  gazeIdleTicks = 0;
  ballWin.webContents.send('ball:gaze', { dx, dy });
  scheduleGaze(GAZE_ACTIVE_MS);
}

// 停止视线追踪并清理定时器。
function stopGazeTracking() {
  clearTimeout(gazeTimer);
  gazeTimer = null;
  gazeSentX = null;
  gazeSentY = null;
  gazeIdleTicks = 0;
}

// 合并辅助进程要处理的事情：避让 / 全屏判定 / 侧键快捷键 / 划词翻译 / 键盘动画 /
// 消息闪动 / 全屏静音通知 / 关心预算 / 截图悬停。全都不需要时可以整个停掉，
// 省下一个 60–70MB 的 PowerShell 宿主；任何一项重新出现时再拉起。
function messageAppsEnabled() {
  if (!settings.messageEnabled) return false;
  return (settings.messageApps || []).some((app) => app && app.enabled);
}

function needsWindowsHelper() {
  if (shotSession) return true;
  if (settings.avoidAll) return true;
  if ((settings.avoidApps || []).length) return true;
  if ((settings.avoidCustom || []).length) return true;
  if (settings.shotMouseButton || settings.pinMouseButton) return true;
  if (settings.translateEnabled) return true;
  if (settings.handsEnabled && settings.handsTypingEnabled) return true;
  // 消息 ShellHook 使用独立进程（可靠接收 HSHELL_FLASH），不再占用合并宿主。
  if (settings.noticeQuietFullscreen) return true;
  if (settings.careEnabled) return true;
  return false;
}

// 按键事件：钩子总是上报物理键值，这里按设置决定是否转给小球（键帽显示由渲染层再判断）。
function handleKeyboardPulse(payload) {
  // 录屏开着按键显示时，按键还要叠进录像画面（不受小球的手部显示开关影响）。
  recording?.key?.(payload);
  if (!settings.handsEnabled || !settings.handsTypingEnabled) return;
  if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) return;
  const space = Boolean(payload && payload.space);
  ballWin.webContents.send('ball:key-pulse', { space, key: labelForKeyPulse(payload) });
}

// 把合并宿主的状态转发给消息提醒的监听方（设置面板会显示）。
function forwardHelperStatus(state, detail) {
  for (const entry of messageWatcherEntries) {
    if (entry && typeof entry.onStatus === 'function') entry.onStatus({ state, detail: detail || '' });
  }
}

// 消息监听订阅：message-service 需要 startMessageWatcher({ onFlash, onStatus }) 形状的适配器。
function startMessageWatcherFromHelper({ onFlash, onStatus } = {}) {
  const entry = { onFlash, onStatus };
  messageWatcherEntries.add(entry);
  if (typeof onStatus === 'function') {
    onStatus({ state: windowsHelper ? 'running' : 'stopped', detail: '' });
  }
  return {
    stop() {
      messageWatcherEntries.delete(entry);
      if (typeof onStatus === 'function') onStatus({ state: 'stopped', detail: '' });
    },
    isRunning: () => Boolean(windowsHelper),
  };
}

// 托盘消息应用的兜底：缩到托盘后没有任务栏按钮，不会发 HSHELL_FLASH；
// 但收到消息时通常会创建一个可见的小通知窗（HSHELL_WINDOWCREATED / REDRAW）。
// 只按进程和窗口尺寸判断，不读标题或内容；延迟 250ms 再确认应用没被用户切到前台。
function handleMessageWindowEvent(event) {
  if (!event || !messageService || !settings.messageEnabled) return;
  const app = (settings.messageApps || []).find(
    (item) => item.enabled && messageApps.matchFlash(item, event)
  );
  if (!app) return;
  if (lastForeground && messageApps.matchFlash(app, lastForeground)) return;
  // 红绘可能是主窗口标题/图标更新；只接受小窗，避免看板类大窗口误触发。
  if (event.kind === 'redraw' && (event.width > 720 || event.height > 520)) return;
  const now = Date.now();
  if (now - (messageWindowSeen.get(app.id) || 0) < 900) return;
  messageWindowSeen.set(app.id, now);
  setTimeout(() => {
    if (!messageService || !settings.messageEnabled) return;
    if (lastForeground && messageApps.matchFlash(app, lastForeground)) return;
    messageService.receive(app.id, event.kind === 'created' ? 'window-created' : 'window-redraw');
  }, 250);
}

// 按需启停合并辅助进程；停掉时把依赖它的前台状态一起复位。
function syncWindowsHelper() {
  const wanted = needsWindowsHelper();
  const keyboard = Boolean(
    (settings.handsEnabled && settings.handsTypingEnabled) ||
      (shotSession && settings.recordingShowKeys)
  );
  // ShellHook 已拆回独立进程，合并宿主永远不再编入 ShellHook。
  const shell = false;
  if (!wanted) {
    if (!windowsHelper) return;
    windowsHelper.stop();
    windowsHelper = null;
    windowsHelperFlags = { keyboard: false, shell: false };
    lastForeground = null;
    currentKey = null;
    fullscreenActive = false;
    if (avoidActive) exitAvoid();
    syncIsland();
    updateMessageWindow();
    return;
  }
  if (windowsHelper) {
    // 键盘钩子与 ShellHook 是编进脚本的：开关变化必须重启宿主才能装 / 卸。
    if (windowsHelperFlags.keyboard === keyboard && windowsHelperFlags.shell === shell) return;
    windowsHelper.stop();
    windowsHelper = null;
  }
  windowsHelperFlags = { keyboard, shell };
  windowsHelper = startWindowsHelper(
    {
      onForeground,
      onMouse: (button, phase) => {
        if (shortcuts) shortcuts.handleMouse(button, phase);
      },
      onHover: (hit) => updateShotHover(hit),
      onPointer: (event) => {
        recording?.pointer(event);
        if (translateBridge) translateBridge.handlePointer(event);
      },
      onKey: (payload) => handleKeyboardPulse(payload),
      onFlash: (event) => {
        for (const entry of messageWatcherEntries) {
          if (entry && typeof entry.onFlash === 'function') entry.onFlash(event);
        }
      },
      onWindow: (event) => handleMessageWindowEvent(event),
      onShellReady: () => forwardHelperStatus('running', ''),
      onShellError: (detail) => forwardHelperStatus('error', detail),
    },
    {
      keyboard,
      shell,
      onStatus: (status) => {
        if (status && status.state && status.state !== 'starting') {
          forwardHelperStatus(status.state, status.detail);
        }
      },
    }
  );
}

// 计算设置面板应展开在小球的哪一侧。
function sideForPanel() {
  return layout.chooseSide(ballWin.getBounds(), settings, displayForBall().workArea);
}

// 通知小球播放展开或收拢动画。
function setBallExploded(value) {
  if (ballWin && !ballWin.isDestroyed()) {
    ballWin.webContents.send(value ? 'ball:explode' : 'ball:assemble');
  }
  syncIsland();
}

// 拖动结束后将小球吸附到最近的屏幕边缘。
function snapAfterDrag() {
  const bounds = ballWin.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: bounds.x + HALF,
    y: bounds.y + HALF,
  });
  const position = layout.snapPosition(bounds, settings, display.workArea);
  settings = store.set({ ...settings, position, x: bounds.x, y: bounds.y });
  placeBall();
  store.save();
  broadcast();
}

// 投掷惯性：松手够快就让球继续滑行，撞到工作区边缘反弹，停下再照常吸附落位。
// 速度由渲染层按松手前约 80ms 的位移算出来，单位是像素/秒。
const THROW_MIN_SPEED = 900;
const THROW_MAX_SPEED = 3200;
const THROW_FRAME_MS = 16;
const THROW_REST_SPEED = 0.35; // 像素/帧，低于它就算停了
const THROW_MAX_MS = 2200;
let ballThrow = null;

// 停下投掷；重复调用安全。
function stopBallThrow() {
  if (!ballThrow) return;
  clearInterval(ballThrow);
  ballThrow = null;
}

// 结束投掷：恢复灵动岛、照常吸附并把位置写回设置。
function finishBallThrow() {
  stopBallThrow();
  islandDragHidden = false;
  if (!ballWin || ballWin.isDestroyed()) {
    syncIsland();
    return;
  }
  snapAfterDrag();
  syncIsland();
  updateMessageWindow();
  if (reminders) reminders.wake();
}

// 启动一次投掷；返回是否真的开始（速度不够或关闭开关时返回 false，交给普通吸附）。
function startBallThrow(motion) {
  if (!ballWin || ballWin.isDestroyed()) return false;
  if (settings.ballThrowEnabled === false) return false;
  const vx = Number(motion && motion.vx);
  const vy = Number(motion && motion.vy);
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return false;
  const speed = Math.hypot(vx, vy);
  if (speed < THROW_MIN_SPEED) return false;
  // 超速按上限等比缩，避免一甩就飞出屏幕再弹回来。
  const scale = Math.min(1, THROW_MAX_SPEED / speed);
  const bounds = ballWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: bounds.x + HALF, y: bounds.y + HALF });
  const range = layout.positionRange(settings, display.workArea);
  let state = {
    x: bounds.x,
    y: bounds.y,
    vx: vx * scale * (THROW_FRAME_MS / 1000),
    vy: vy * scale * (THROW_FRAME_MS / 1000),
  };
  stopBallThrow();
  // 滑行期间保持灵动岛收起，落地后再恢复（和拖动时一致）。
  islandDragHidden = true;
  syncIsland();
  const startedAt = Date.now();
  ballThrow = setInterval(() => {
    if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible() || avoidActive) {
      finishBallThrow();
      return;
    }
    state = layout.stepThrow(state, range);
    ballWin.setPosition(Math.round(state.x), Math.round(state.y));
    if (state.speed <= THROW_REST_SPEED || Date.now() - startedAt > THROW_MAX_MS) {
      finishBallThrow();
    }
  }, THROW_FRAME_MS);
  return true;
}

// 创建悬浮球窗口并完成初始定位。
function createBall() {
  ballWin = createBallWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  ballWin.once('ready-to-show', () => {
    placeBall();
    setInteractive(false);
    if (settings.pureMode !== true) {
      ballWin.showInactive();
      syncIsland();
      raiseFloatingTopmost();
    }
    sendBallMusic();
    // 窗口重建时若系统还锁着/睡着，补发一次挂起，别让球醒在那里空跑。
    if (ballSuspended && ballWin && !ballWin.isDestroyed()) {
      ballWin.webContents.send('ball:power', { suspended: true });
    }
    // 安装器/更新脚本用这个标记判断新版本确实能完成启动。
    writeHealth(app.getVersion());
  });
  ballWin.on('closed', () => {
    ballWin = null;
    sideMenuOpen = false;
  });
}

// 按需创建避让条窗口并等待页面加载。
// 避让条只在进入贴边避让时才出现，启动时不创建，省下一个常驻渲染进程（约 35MB）。
function ensureBar() {
  if (barWin && !barWin.isDestroyed()) return barReady || Promise.resolve();
  barWin = createBarWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  barReady = new Promise((resolve) => {
    barWin.webContents.once('did-finish-load', resolve);
    if (!barWin.webContents.isLoadingMainFrame()) resolve();
  });
  barWin.on('closed', () => {
    barWin = null;
    barReady = null;
  });
  return barReady;
}

// 创建、恢复并聚焦工作台窗口。
function openWorkbench() {
  if (workbenchWin && !workbenchWin.isDestroyed()) {
    if (workbenchWin.isMinimized()) workbenchWin.restore();
    workbenchWin.show();
    workbenchWin.focus();
    deliverPendingWorkbenchTask();
    return;
  }
  workbenchWin = createWorkbenchWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  workbenchWin.webContents.on('did-finish-load', () => deliverPendingWorkbenchTask());
  workbenchWin.on('closed', () => {
    workbenchWin = null;
  });
}

// 从小球「快速创建」打开工作台：窗口已就绪时直接通知，否则排队等页面拉取。
function openWorkbenchQuickCreate() {
  if (workbenchWin && !workbenchWin.isDestroyed()) {
    if (workbenchWin.isMinimized()) workbenchWin.restore();
    workbenchWin.show();
    workbenchWin.focus();
    if (workbenchWin.webContents.isLoadingMainFrame()) {
      pendingWorkbenchQuickCreate = true;
    } else {
      workbenchWin.webContents.send('workbench:quick-create');
    }
    return;
  }
  pendingWorkbenchQuickCreate = true;
  openWorkbench();
}

// 默认搜索范围：用户目录覆盖桌面/文档/下载等；OneDrive 重定向的已知目录会再补进来。
function defaultFileSearchRoots() {
  const keys = ['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'];
  const list = [];
  const seen = new Set();
  for (const key of keys) {
    try {
      const dir = app.getPath(key);
      if (!dir || !path.isAbsolute(dir)) continue;
      const resolved = path.resolve(dir);
      const lower = resolved.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      list.push(resolved);
    } catch {
      // 某些系统可能没有对应已知目录，忽略即可。
    }
  }
  return list;
}

// 把搜索窗放到鼠标所在显示器的中上方；小屏幕上缩小窗口，避免面板超出工作区。
function placeSearchWindow(win) {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  const width = Math.min(SEARCH_W, Math.max(480, area.width - 24));
  const height = Math.min(SEARCH_H, Math.max(360, area.height - 24));
  const x = Math.round(area.x + (area.width - width) / 2);
  const topOffset = Math.round(area.height * 0.12);
  const y = Math.round(
    area.y + Math.max(12, Math.min(topOffset, area.height - height - 12))
  );
  win.setBounds({ x, y, width, height });
}

// 按需启动本地搜索索引：只在真的要搜（搜索窗打开、设置页读取状态）时才建立索引，
// 平时不占主进程内存，也不去遍历用户目录。
function ensureAppSearch() {
  if (!appSearch) {
    appSearch = createAppSearch({
      openPath: (target) => shell.openPath(target),
      // 运行中的应用走消息应用同一套唤起逻辑：先找窗口，找不到再启动。
      openRunning: (appPath) =>
        messageApps.openApp({
          id: 'search-running',
          name: path.basename(appPath, path.extname(appPath)),
          path: appPath,
        }),
      // 系统设置页是 ms-settings: URI。
      openExternal: (target) => shell.openExternal(target),
    });
  }
  return appSearch;
}

function ensureFileSearchStarted({ forceScan = false } = {}) {
  if (!fileSearch || (fileSearchStarted && !forceScan)) return;
  fileSearchStarted = true;
  markFileSearchUsed();
  fileSearch.start({ forceScan }).catch((error) => {
    fileSearchStarted = false;
    console.error('start file search failed', error);
  });
  // 设置页手动重建只扫描文件，不需要加载应用目录。
  if (forceScan) return;
  // 应用目录和文件索引独立；搜索窗首次查询前先预热，避免第一下只出文件。
  ensureAppSearch()
    .ensureLoaded()
    .catch((error) => console.error('load app search failed', error));
}

// 记录索引的最近使用时间，闲置计时从这里算。
function markFileSearchUsed() {
  fileSearchLastUsedAt = Date.now();
}

// 索引闲置够久时释放内存索引与目录监听（保留快照，下次 start 会加载回来）。
// 搜索窗可见或正在加载、扫描时保留索引。设置页通过状态推送得知释放结果。
async function releaseIdleFileSearch() {
  if (!fileSearch || !fileSearchStarted) return false;
  if (searchWin && !searchWin.isDestroyed() && searchWin.isVisible()) {
    markFileSearchUsed();
    return false;
  }
  const { phase } = fileSearch.status();
  if (phase === 'loading' || phase === 'scanning') {
    markFileSearchUsed();
    return false;
  }
  if (Date.now() - fileSearchLastUsedAt < FILE_SEARCH_IDLE_MS) return false;
  fileSearchStarted = false;
  fileSearchLastUsedAt = 0;
  console.log('释放闲置搜索索引');
  try {
    return await fileSearch.pause();
  } catch (error) {
    console.error('pause file search failed', error);
    return false;
  }
}

// 创建或复用搜索窗；页面就绪前先保持隐藏。
function ensureSearchWindow() {
  if (searchWin && !searchWin.isDestroyed()) return searchWin;
  searchWin = createSearchWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  searchReady = false;
  searchShowPending = false;
  searchWin.webContents.on('did-finish-load', () => {
    if (searchWin && !searchWin.isDestroyed()) {
      searchWin.webContents.send('settings:changed', settings);
    }
  });
  // 失去焦点就收起，避免浮层挡住用户接下来点击的窗口；渲染层发起的打开动作会先隐藏。
  searchWin.on('blur', () => {
    if (!searchWin || searchWin.isDestroyed() || !searchWin.isVisible()) return;
    if (Date.now() - searchShownAt < 240) return;
    if (searchWin.webContents.isDevToolsOpened()) return;
    hideSearchWindow();
  });
  searchWin.on('closed', () => {
    companion?.stopScan('local');
    searchWin = null;
    searchReady = false;
    searchShowPending = false;
  });
  return searchWin;
}

// 显示搜索窗并让渲染层重置输入与动画；prefill 用于「/f 报表」。
function showSearchWindow(prefill) {
  if (typeof prefill === 'string') searchPrefill = prefill.trim();
  if (!fileSearch) {
    searchPrefill = '';
    return;
  }
  ensureFileSearchStarted();
  const win = ensureSearchWindow();
  placeSearchWindow(win);
  if (!searchReady) {
    searchShowPending = true;
    return;
  }
  searchShowPending = false;
  if (win.isMinimized()) win.restore();
  try {
    app.focus({ steal: true });
  } catch {
    // 某些平台不支持主动抢焦点，继续 show/focus 即可。
  }
  win.show();
  win.focus();
  win.moveTop();
  win.webContents.focus();
  searchShownAt = Date.now();
  win.webContents.send('search:show');
  if (searchPrefill) {
    win.webContents.send('search:prefill', { text: searchPrefill });
    searchPrefill = '';
  }
  // Windows 有时会把新窗口的第一次 focus 吞掉；稍后再补一次，确保输入框能直接接收按键。
  setTimeout(() => {
    if (!searchWin || searchWin.isDestroyed() || !searchWin.isVisible()) return;
    searchWin.focus();
    searchWin.webContents.focus();
  }, 80);
}

// 隐藏搜索窗；渲染层下一次收到 search:show 时会重新初始化。
function hideSearchWindow() {
  companion?.stopScan('local');
  if (!searchWin || searchWin.isDestroyed()) return;
  searchShowPending = false;
  searchPrefill = '';
  if (searchReady) searchWin.webContents.send('search:hide');
  searchWin.hide();
}

// 快捷键切换搜索窗；窗口已显示时再按一次收起。
function toggleSearchWindow() {
  if (searchWin && !searchWin.isDestroyed() && searchWin.isVisible()) {
    hideSearchWindow();
    return;
  }
  showSearchWindow();
}

// 打开工作台并定位到指定任务；任务页尚未加载时沿用原有排队机制。
function openWorkbenchTaskFromSearch(taskId) {
  if (!workbenchStore) return false;
  const id = String(taskId == null ? '' : taskId).trim();
  if (!id) return false;
  const board = workbenchStore.get();
  const task = (Array.isArray(board.tasks) ? board.tasks : []).find(
    (entry) => entry && entry.id === id && !entry.deletedAt
  );
  if (!task) return false;
  pendingWorkbenchTaskId = id;
  hideSearchWindow();
  openWorkbench();
  return true;
}

// 执行搜索窗里的快捷操作。
function runSearchAction(action) {
  const id = String(action == null ? '' : action).trim();
  if (id === 'new-task') {
    hideSearchWindow();
    openWorkbenchQuickCreate();
    return true;
  }
  if (id === 'workbench') {
    hideSearchWindow();
    openWorkbench();
    return true;
  }
  if (id === 'widgets') {
    hideSearchWindow();
    openWidgets();
    return true;
  }
  if (id === 'settings') {
    hideSearchWindow();
    void openSettings();
    return true;
  }
  if (id === 'convert') {
    hideSearchWindow();
    openConvertWindow();
    return true;
  }
  if (id === 'rebuild' && fileSearch) {
    void fileSearch.rebuild();
    return true;
  }
  return false;
}

// 读取转换相关的设置子集，避免把全部应用设置送到转换窗口。
function convertSettingsSnapshot(source) {
  const current = source || settings;
  return {
    convertOutputMode: current.convertOutputMode === 'folder' ? 'folder' : 'source',
    convertOutputDir: current.convertOutputDir || '',
    convertQuality: current.convertQuality,
    convertMaxEdge: current.convertMaxEdge,
    convertAutoOpen: current.convertAutoOpen === true,
  };
}

// 转换窗口放在鼠标所在显示器中部；只在首次创建时定位，之后记住用户拖动的位置。
function placeConvertWindow(win) {
  if (!win || win.isDestroyed()) return;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  const width = Math.min(CONVERT_W, Math.max(720, area.width - 32));
  const height = Math.min(CONVERT_H, Math.max(560, area.height - 32));
  win.setBounds({
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  });
}

// 图片编解码请求：主进程把源文件字节交给转换窗口，等它回传编码结果。
function requestConvertCodec(payload, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    if (!convertWin || convertWin.isDestroyed()) {
      reject(Object.assign(new Error('转换窗口已关闭'), { code: 'window-closed' }));
      return;
    }
    const taskId = `codec-${++convertCodecSeq}`;
    const timer = setTimeout(() => {
      convertCodecPending.delete(taskId);
      reject(Object.assign(new Error('图片编解码超时'), { code: 'codec-timeout' }));
    }, timeoutMs);
    convertCodecPending.set(taskId, { resolve, reject, timer });
    try {
      convertWin.webContents.send('convert:codec-task', Object.assign({}, payload, { taskId }));
    } catch (error) {
      clearTimeout(timer);
      convertCodecPending.delete(taskId);
      reject(error);
    }
  });
}

// 拒绝所有等待中的编解码请求（窗口关闭/应用退出）。
function rejectConvertCodec(error) {
  for (const [taskId, entry] of convertCodecPending) {
    clearTimeout(entry.timer);
    entry.reject(error);
    convertCodecPending.delete(taskId);
  }
}

// 创建格式转换服务；步骤模块在首次打开窗口时加载。
function ensureConvertService() {
  if (convertService) return convertService;
  const steps = require('./services/convert/steps.cjs');
  convertService = createConvertService({
    codec: {
      convert: (task) => requestConvertCodec(Object.assign({}, task, { action: 'convert' })),
      probe: (task) => requestConvertCodec(Object.assign({}, task, { action: 'probe' })),
    },
    pdf: {
      render: (spec) => convertPdf.renderPdf(spec),
      cancelAll: () => convertPdf.cancelAll(),
    },
    steps: steps.buildSteps(),
    listSheets: (filePath) => steps.listXlsxSheets(filePath),
    decodeText: (buffer) => steps.decodeText(buffer),
  });
  return convertService;
}

// 转发任务状态给转换窗口；窗口已关闭时忽略。
function sendConvertState(state) {
  if (!convertWin || convertWin.isDestroyed()) return;
  convertWin.webContents.send('convert:state', state);
}

// Explorer 右键菜单注册信息；开发版使用独立键与 --user-data，避免覆盖安装版。
function explorerMenuOptions() {
  if (app.isPackaged) {
    return {
      exePath: process.execPath,
      appPath: '',
      isPackaged: true,
      iconPath: process.execPath,
      userDataPath: '',
    };
  }
  const currentUserData = app.getPath('userData');
  const productionUserData = path.join(app.getPath('appData'), 'mimoon');
  const samePath = (left, right) =>
    path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
  const userDataPath = samePath(currentUserData, productionUserData)
    ? path.join(app.getPath('appData'), 'mimoon-dev')
    : currentUserData;
  return {
    exePath: process.execPath,
    appPath: app.getAppPath(),
    isPackaged: false,
    iconPath: APP_ICON,
    userDataPath,
  };
}

// 按设置安装/移除右键菜单；失败只记录，不影响应用启动。
function syncExplorerMenu(enabled) {
  const result = explorerMenu.applyExplorerMenu(enabled !== false, explorerMenuOptions());
  if (!result || result.ok === false) {
    console.error('sync explorer menu failed', result);
  }
  return result;
}

function scheduleConvertDrain(delayMs) {
  clearTimeout(convertQueueTimer);
  convertQueueTimer = setTimeout(drainConvertQueue, Math.max(0, Number(delayMs) || 0));
}
// 记录来自右键菜单的文件；短暂防抖把 Explorer 的多次进程调用合并成一批。
function enqueueConvertPaths(paths, enter) {
  const list = Array.isArray(paths) ? paths : [];
  const seen = new Set(
    convertQueue.map((item) => (process.platform === 'win32' ? item.toLowerCase() : item))
  );
  for (const raw of list) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) continue;
    const resolved = path.resolve(text);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    convertQueue.push(resolved);
  }
  convertQueueEnter = convertQueueEnter || enter === true;
  if (convertQueue.length) scheduleConvertDrain(320);
}
// 把排队文件交给转换窗口：没有窗口就创建，渲染层未 ready 就先挂起。
function drainConvertQueue() {
  clearTimeout(convertQueueTimer);
  convertQueueTimer = null;
  if (!normalReady) {
    if (convertQueue.length) scheduleConvertDrain(500);
    return;
  }
  if (!convertQueue.length) return;
  const paths = convertQueue;
  convertQueue = [];
  const enter = convertQueueEnter;
  convertQueueEnter = false;

  if (!convertWin || convertWin.isDestroyed()) {
    convertFilesPending.push(...paths);
    convertFilesPendingEnter = convertFilesPendingEnter || enter;
    openConvertWindow();
    return;
  }
  if (convertWin.isMinimized()) convertWin.restore();
  convertWin.show();
  convertWin.focus();
  if (!convertReady) {
    convertFilesPending.push(...paths);
    convertFilesPendingEnter = convertFilesPendingEnter || enter;
    return;
  }
  convertWin.webContents.send('convert:files', { paths, enter });
}
// 渲染层注册好监听后调用 convert:ready，再把挂起文件发过去。
function flushPendingConvertFiles() {
  if (!convertReady || !convertWin || convertWin.isDestroyed()) return;
  if (!convertFilesPending.length) return;
  const paths = convertFilesPending;
  convertFilesPending = [];
  const enter = convertFilesPendingEnter;
  convertFilesPendingEnter = false;
  convertWin.webContents.send('convert:files', { paths, enter });
}

// 任务状态广播；自动打开结果由转换窗口按设置处理，避免两个地方重复打开。
function handleConvertState(state) {
  sendConvertState(state);
}
// 打开或聚焦格式转换窗口。
function openConvertWindow() {
  ensureConvertService();
  if (convertWin && !convertWin.isDestroyed()) {
    if (convertWin.isMinimized()) convertWin.restore();
    convertWin.show();
    convertWin.focus();
    return convertWin;
  }
  convertReady = false;
  convertWin = createConvertWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  placeConvertWindow(convertWin);
  convertWin.webContents.on('did-start-loading', () => {
    // 首次加载与刷新都先进入未就绪状态；不能放在 did-finish-load，
    // 否则会覆盖渲染层已经发来的 convert:ready。
    convertReady = false;
  });
  convertWin.webContents.on('did-finish-load', () => {
    if (convertWin && !convertWin.isDestroyed()) {
      convertWin.webContents.send('settings:changed', settings);
    }
  });
  convertWin.on('closed', () => {
    rejectConvertCodec(Object.assign(new Error('转换窗口已关闭'), { code: 'window-closed' }));
    if (convertService) convertService.cancel();
    convertPdf.cancelAll();
    convertReady = false;
    convertFilesPending = [];
    convertFilesPendingEnter = false;
    convertWin = null;
  });
  return convertWin;
}
// 创建网络代理服务；网络页面与自动恢复共用同一个实例。
function ensureNetworkService() {
  if (networkService) return networkService;
  networkService = createNetworkService({
    db: appDb, userDataPath: app.getPath('userData'),
    showNotice,
    onChange: (snapshot) => {
      trayNetwork = trayNetworkState(snapshot);
      trayMenu.update({ network: trayNetwork });
      if (networkWin && !networkWin.isDestroyed()) networkWin.webContents.send('network:state', snapshot);
      if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) panelWin.webContents.send('network:state', snapshot);
      for (const win of [islandWin, islandWidgetWin, widgetsWin]) if (win && !win.isDestroyed()) win.webContents.send('network:state', networkGlance.summarize(snapshot));
      networkIslandSync.sync(snapshot);
    },
    onTraffic: (traffic) => {
      if (networkWin && !networkWin.isDestroyed()) networkWin.webContents.send('network:traffic', traffic);
      for (const win of [islandWin, islandWidgetWin, widgetsWin]) if (win && !win.isDestroyed()) win.webContents.send('network:traffic', networkGlance.trafficPatch(traffic));
    },
  });
  return networkService;
}
// 打开网络代理窗口；窗口关闭只释放引用，后台代理继续运行。
function openNetworkWindow() {
  // 沿用设置面板的离场动画及 settings:closed 清理流程，避免留下展开的小球。
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) {
    setBallExploded(false);
    panelWin.webContents.send('settings:leave');
  }
  if (networkWin && !networkWin.isDestroyed()) {
    if (networkWin.isMinimized()) networkWin.restore();
    networkWin.show();
    networkWin.focus();
    return networkWin;
  }
  networkWin = createNetworkWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  networkWin.center();
  networkWin.on('closed', () => {
    networkWin = null;
  });
  return networkWin;
}

// 打开或聚焦小工具窗口。
function openWidgets() {
  if (widgetsWin && !widgetsWin.isDestroyed()) {
    if (widgetsWin.isMinimized()) widgetsWin.restore();
    widgetsWin.show();
    widgetsWin.focus();
    return;
  }
  widgetsWin = createWidgetsWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  widgetsWin.on('show', () => {
    if (hasSystemWidget()) refreshSystemState();
  });
  widgetsWin.webContents.on('did-finish-load', () => {
    if (widgetsWin && !widgetsWin.isDestroyed()) {
      widgetsWin.webContents.send('settings:changed', settings);
    }
  });
  widgetsWin.on('closed', () => {
    widgetsWin = null;
  });
}

// 打开或聚焦日历窗口；日历是独立窗口，不占用小工具看板。
// 传入 day 时（桌面小窗点某一天）打开后自动定位到那一天。
function openCalendar(day) {
  if (day) pendingCalendarDay = day;
  if (calendarWin && !calendarWin.isDestroyed()) {
    if (calendarWin.isMinimized()) calendarWin.restore();
    calendarWin.show();
    calendarWin.focus();
    deliverPendingCalendarDay();
    return;
  }
  calendarWin = createCalendarWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  calendarRendererReady = false;
  calendarWin.webContents.on('did-finish-load', () => {
    if (calendarWin && !calendarWin.isDestroyed()) {
      calendarWin.webContents.send('settings:changed', settings);
    }
  });
  calendarWin.on('closed', () => {
    calendarWin = null;
    calendarRendererReady = false;
  });
}

// 把桌面小窗点选的日期交给日历窗口；必须等渲染层订阅完成后再发。
function deliverPendingCalendarDay() {
  if (!pendingCalendarDay) return;
  if (!calendarWin || calendarWin.isDestroyed()) return;
  if (!calendarRendererReady) return;
  const day = pendingCalendarDay;
  pendingCalendarDay = '';
  calendarWin.webContents.send('calendar:focus-day', { day });
}

// ---------------------------------------------------------------
// 截图与贴图：全屏选区、标注导出、贴图窗口与贴图菜单
// ---------------------------------------------------------------

// 轻量系统提示：截图失败、剪贴板没有图片等场景。
function notifyUser(message) {
  const text = String(message || '').trim();
  if (!text) return;
  try {
    if (Notification.isSupported()) {
      new Notification({ title: 'miMoon', body: text, silent: true }).show();
      return;
    }
  } catch (error) {
    console.error('system notification failed', error);
  }
  console.warn('miMoon:', text);
}

function shotPicturesPath() { // 图片目录：用于默认截图目录与另存为。
  try { return app.getPath('pictures'); } catch { return path.join(app.getPath('home'), 'Pictures'); }
}

function shotSaveDir() { return screenshot.resolveSaveDir(settings, shotPicturesPath()); } // 截图目录：自定义优先，否则图片目录下的 miMoon。
const recordingSaveDir = () => screenshot.resolveSaveDir(settings, shotPicturesPath(), 'recordingSaveDir'); // 录屏目录：录屏自己的设置优先。

// OCR 服务按需创建；平台不支持或无语言包时由服务返回可解释的 reason。
function ocrService() {
  if (!ocr) ocr = createOcr();
  return ocr;
}

// 设置页与截图覆盖层读取 AI 可用状态；这里只返回是否已有 Key，不返回密文。
function aiPublicState() {
  if (!aiStore) {
    return { ...DEFAULT_AI_CONFIG, hasKey: false, ready: false };
  }
  return aiStore.publicState();
}

// 把主进程图片压到指定长边并转成 data URL，仅供本次视觉模型请求使用。
function resizeImageDataUrl(buffer, maxEdge = 1600) {
  if (!buffer || !buffer.length) return '';
  const source = nativeImage.createFromBuffer(buffer);
  if (source.isEmpty()) return '';
  const size = source.getSize();
  const longest = Math.max(size.width, size.height);
  let output = source;
  if (longest > maxEdge) {
    const ratio = maxEdge / longest;
    output = source.resize({
      width: Math.max(1, Math.round(size.width * ratio)),
      height: Math.max(1, Math.round(size.height * ratio)),
      quality: 'good',
    });
  }
  const png = output.toPNG();
  return png && png.length ? `data:image/png;base64,${png.toString('base64')}` : '';
}

// 中止当前“看一看”请求并让会话中的所有候选动作立即失效。
function resetShotAgent(session, clearActions = true) {
  if (!session) return;
  if (session.inspectAbort) {
    try {
      session.inspectAbort.abort();
    } catch {
      // 请求可能已经结束，忽略重复取消。
    }
  }
  session.inspectAbort = null;
  if (clearActions) {
    session.agentActions = new Map();
    session.agentApplied = new Set();
    session.agentContext = null;
  }
}

// 按授权构造“看一看”可见的近期日程、工作日与任务摘要，不把整库历史发给模型。
function shotAgentContext(now, config = {}) {
  const date = new Date(now);
  const pad = (value) => String(value).padStart(2, '0');
  const today = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const horizon = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 13);
  const endDay = `${horizon.getFullYear()}-${pad(horizon.getMonth() + 1)}-${pad(horizon.getDate())}`;
  const calendar = calendarStore ? calendarStore.get() : { entries: [], tags: [] };
  const board = workbenchStore ? workbenchStore.get() : { tasks: [], columns: [], tags: [] };
  const includeCalendar = config.includeCalendarContext !== false;
  const includeTasks = config.includeTaskContext !== false;
  const events = includeCalendar
    ? (Array.isArray(calendar.entries) ? calendar.entries : [])
        .filter(
          (entry) =>
            entry &&
            entry.kind === 'event' &&
            !entry.done &&
            entry.day >= today &&
            entry.day <= endDay
        )
        .sort((left, right) =>
          `${left.day} ${left.start}`.localeCompare(`${right.day} ${right.start}`)
        )
        .slice(0, 60)
    : [];
  const workday = buildWorkdayContext({
    now,
    events,
    workStart: settings.noticeWorkStart,
    workEnd: settings.noticeWorkEnd,
  });
  workday.calendarIncluded = includeCalendar;
  const clockTargets =
    workClock && typeof workClock.manualTargets === 'function'
      ? workClock.manualTargets(new Date(now))
      : [];
  return {
    calendar: {
      included: includeCalendar,
      tags: includeCalendar && Array.isArray(calendar.tags) ? calendar.tags : [],
      events,
    },
    tasksIncluded: includeTasks,
    columns: includeTasks && Array.isArray(board.columns) ? board.columns : [],
    tags: includeTasks && Array.isArray(board.tags) ? board.tags : [],
    tasks: includeTasks && Array.isArray(board.tasks) ? board.tasks : [],
    workday,
    workClock: {
      available: clockTargets.length > 0,
      targets: clockTargets,
    },
  };
}

// 执行用户已确认的截图 Agent 动作；日历与任务写入都在主进程完成。
function applyShotAgentAction(session, action) {
  if (!action) return { ok: false, reason: 'missing', message: '这条建议已失效' };
  const payload = action.payload || {};
  if (action.type === 'copy_text') {
    const copied = screenshot.copyText(String(payload.text || ''));
    return copied
      ? { ok: true, type: action.type, message: '已复制原文' }
      : { ok: false, reason: 'clipboard', message: '复制失败，请重试' };
  }
  if (action.type === 'translate_text') {
    const copied = screenshot.copyText(String(payload.translatedText || ''));
    return copied
      ? { ok: true, type: action.type, message: '已复制译文' }
      : { ok: false, reason: 'clipboard', message: '复制失败，请重试' };
  }
  if (session.agentApplied.has(action.id)) {
    return { ok: false, reason: 'applied', message: '这个动作已经执行过了' };
  }
  if (action.type === 'set_work_clock') {
    if (!workClock) {
      return { ok: false, reason: 'store', message: '工作时钟服务还没就绪' };
    }
    const at = shotAgent.workClockTimestamp(payload.day, payload.time);
    if (at == null) {
      return { ok: false, reason: 'at', message: '到岗时间格式不正确' };
    }
    const result = workClock.setManualClock(at);
    if (!result || !result.ok) {
      const messages = {
        day: '只能微调今天的到岗时间',
        flex: '今天没有开启弹性到岗的口粮计时器或牛马倒计时',
        at: '到岗时间格式不正确',
      };
      return {
        ok: false,
        reason: result && result.error ? result.error : 'write',
        message: messages[result && result.error] || '更新到岗时间失败，请重试',
      };
    }
    session.agentApplied.add(action.id);
    return {
      ok: true,
      type: action.type,
      message: `已将今日到岗时间更新为 ${payload.time}`,
      workClock: { day: result.day, written: result.written },
    };
  }
  if (action.type === 'update_workbench_task') {
    if (!workbenchStore) {
      return { ok: false, reason: 'task', message: '任务工作台还没就绪' };
    }
    const result = workbenchStore.updateTask(payload);
    if (!result || !result.ok) {
      const messages = {
        missing: '找不到要更新的任务',
        status: '目标任务状态不可用',
        unchanged: '任务内容没有变化',
      };
      return {
        ok: false,
        reason: result && result.error ? result.error : 'task',
        message: messages[result && result.error] || '更新任务失败，请重试',
      };
    }
    workbenchStore.save();
    session.agentApplied.add(action.id);
    broadcastWorkbenchTaskUpdate(result.task);
    return {
      ok: true,
      type: action.type,
      message: '已更新任务',
      task: result.task,
    };
  }
  if (action.type === 'create_workbench_task') {
    const result = addTaskRecord(payload);
    if (!result || !result.ok) {
      return { ok: false, reason: 'task', message: '创建任务失败，请重试' };
    }
    session.agentApplied.add(action.id);
    return {
      ok: true,
      type: action.type,
      message: '已创建任务',
      task: result.task,
    };
  }
  if (action.type === 'create_calendar_event') {
    if (!calendarStore) {
      return { ok: false, reason: 'calendar', message: '日历服务还没就绪' };
    }
    const snapshot = calendarStore.get();
    const knownTags = Array.isArray(snapshot.tags) ? snapshot.tags : [];
    const tags = [];
    for (const name of Array.isArray(payload.tags) ? payload.tags : []) {
      const found = knownTags.find(
        (tag) => String(tag.name || '').toLowerCase() === String(name || '').toLowerCase()
      );
      if (found && !tags.includes(found.id)) tags.push(found.id);
    }
    const result = calendarStore.saveEntry({
      id: '',
      day: payload.day,
      kind: 'event',
      title: payload.title,
      body: payload.body,
      tags,
      start: payload.start,
      end: payload.end,
      done: false,
      remindBeforeMinutes: payload.remindBeforeMinutes,
    });
    if (!result || !result.ok) {
      return { ok: false, reason: 'calendar', message: '创建日程失败，请重试' };
    }
    session.agentApplied.add(action.id);
    broadcastCalendarDesktopData();
    refreshCalendarBrief();
    updateIslandSchedule();
    if (care) care.check();
    return {
      ok: true,
      type: action.type,
      message: '已加入日历',
      entry: result.entry,
    };
  }
  return { ok: false, reason: 'unsupported', message: '暂不支持这个动作' };
}

// 合并前端修改并重新校验动作；预览与真正执行共用，避免两套校验逻辑分叉。
function resolveShotAgentAction(session, payload) {
  const id = String((payload && payload.actionId) || '');
  const action =
    session && session.agentActions instanceof Map
      ? session.agentActions.get(id)
      : null;
  if (!action) {
    return { ok: false, reason: 'missing', message: '这条建议已失效，请重新看一看' };
  }
  const patched = shotAgent.applyActionPatch(action, payload && payload.patch);
  if (!patched) {
    return { ok: false, reason: 'invalid', message: '修改后的参数不合法，请检查后重试' };
  }
  const validated = shotAgent.validateActionsForContext(
    { actions: [patched] },
    session.agentContext || {}
  );
  let next = validated.actions[0];
  if (!next) {
    return { ok: false, reason: 'invalid', message: '修改后的动作已无有效变化' };
  }
  if (next.type === 'set_work_clock') {
    next = shotAgent.validateWorkClockActions(
      { actions: [next] },
      {
        now: Date.now(),
        targets:
          session.agentContext && Array.isArray(session.agentContext.workClockTargets)
            ? session.agentContext.workClockTargets
            : [],
      }
    ).actions[0];
    if (!next) {
      return {
        ok: false,
        reason: 'invalid',
        message: '只能微调今天且不晚于当前时间的到岗记录',
      };
    }
  }
  return { ok: true, id, action: next };
}

// 截图期间隐藏 miMoon 自己的浮层，避免把球、灵动岛或设置面板截进画面。
function hideSelfForShot() {
  const hidden = [];
  // 搜索窗是临时浮层，截图前无条件收起，避免截进画面。
  hideSearchWindow();
  // 天气面板 / 小工具简略窗口都是独立焦点窗口，截图期间优先收起。
  closeForecast();
  closeIslandWidget();
  const pickerForShot = exePicker.getWindow();
  if (pickerForShot && !pickerForShot.isDestroyed()) exePicker.close(null);
  // 窗口即将被直接 hide，先复位可交互状态，恢复后从点击穿透重新开始。
  setIslandInteractive(false);
  if (!settings.shotHideSelf) return hidden;
  const targets = [panelWin, noticeWin, messageWin, noteWin, islandWin, barWin, ballWin];
  for (const win of targets) {
    if (!win || win.isDestroyed() || !win.isVisible()) continue;
    hidden.push(win);
    win.hide();
  }
  if (hidden.includes(messageWin)) stopMessagePoll();
  const trayWindow = trayMenu.window();
  if (trayWindow && !trayWindow.isDestroyed() && trayWindow.isVisible()) {
    hidden.push(trayWindow);
    trayWindow.hide();
  }
  if (pinMenuWin && !pinMenuWin.isDestroyed() && pinMenuWin.isVisible()) {
    hidden.push(pinMenuWin);
    pinMenuWin.hide();
  }
  return hidden;
}

// 截图结束后恢复之前隐藏的窗口；设置面板放在最后恢复并重新聚焦。
function restoreAfterShot(hidden) {
  // 进入纯净模式或纯模式内完成截图：覆盖层已收起，之前被截图藏起来的窗口不能冒出来；
  // 也要挡住 finishShot 在异步复制剪贴板期间才开启纯模式的竞态（此时 shotSession 已清空）。
  if (suppressShotRestore || settings.pureMode === true) {
    if (islandWin && !islandWin.isDestroyed()) islandShown = false;
    syncIsland();
    updateMessageWindow();
    return;
  }
  if (!Array.isArray(hidden) || !hidden.length) {
    syncIsland();
    return;
  }
  const panelWasVisible = hidden.includes(panelWin);
  for (const win of hidden) {
    if (!win || win.isDestroyed()) continue;
    if (win === ballWin || win === barWin || win === islandWin) continue;
    if (win === panelWin || win === messageWin) continue;
    win.showInactive();
  }
  if (ballWin && !ballWin.isDestroyed() && hidden.includes(ballWin)) {
    ballWin.showInactive();
    setInteractive(false);
  }
  if (barWin && !barWin.isDestroyed() && hidden.includes(barWin)) {
    barWin.showInactive();
  }
  // 灵动岛被 #hideSelfForShot 直接 hide，islandShown 仍是 true；
  // 先复位标记再 syncIsland，否则 sync 会误以为窗口还在显示而不再 showInactive。
  if (islandWin && !islandWin.isDestroyed() && hidden.includes(islandWin)) {
    islandShown = false;
  }
  if (panelWasVisible && panelWin && !panelWin.isDestroyed()) {
    panelWin.show();
    panelWin.focus();
  }
  syncIsland();
  updateMessageWindow();
}

// 关闭一次截图会话里的所有覆盖层。
function closeShotOverlays(session) {
  if (!session) return;
  recording?.dispose();
  for (const entry of session.overlays.values()) {
    entry.closed = true;
    if (entry.win && !entry.win.isDestroyed()) entry.win.destroy();
  }
  session.overlays.clear();
}

// 成功导出的画面按动作复制 / 保存 / 贴图。
async function finishShot(action, buffer, anchor, layers) {
  const session = shotSession;
  if (!session) return { ok: false, reason: 'inactive' };
  session.finishing = true;
  resetShotAgent(session);
  if (ocr) ocr.abortAll();
  closeShotOverlays(session);
  shotSession = null;
  syncWindowsHelper();
  let result = { ok: true };
  try {
    if (action === 'save') {
      result.path = screenshot.savePng(buffer, shotSaveDir());
    } else if (action === 'copy') {
      const copied = await screenshot.copyPng(buffer);
      if (!copied) result = { ok: false, reason: 'clipboard' };
      if (settings.shotAutoSave) result.path = screenshot.savePng(buffer, shotSaveDir());
    } else if (action === 'pin') {
      const size = screenshot.pngSize(buffer) || { width: 0, height: 0 };
      const pin = pins
        ? pins.create({
            buffer, layers, replaceId: session.initial?.pinId,
            width: size.width,
            height: size.height,
            anchor: anchor || null,
          })
        : null;
      if (!pin) result = { ok: false, reason: 'pin' };
    }
  } catch (error) {
    console.error('finish shot failed', error);
    result = { ok: false, reason: 'write' };
  }
  if (result.ok) {
    shotLast = settings.shotHistoryLimit ? { buffer, layers } : null;
    shotHistory.add(buffer, layers);
  } else notifyUser('截图导出失败，请检查剪贴板或保存目录');
  restoreAfterShot(session.hidden);
  return result;
}

// 取消整次截图并恢复浮层。
function cancelShot() {
  const session = shotSession;
  if (!session) return;
  session.finishing = true;
  resetShotAgent(session);
  if (ocr) ocr.abortAll();
  closeShotOverlays(session);
  shotSession = null;
  syncWindowsHelper();
  restoreAfterShot(session.hidden);
}

// 截图失败时取消并提示。
function abortShot(message) {
  cancelShot();
  if (message) notifyUser(message);
}

// 把光标下窗口的物理矩形换算成覆盖层本地的物理像素，推送窗口预览。
function updateShotHover(hit) {
  const session = shotSession;
  if (!session || session.finishing) return;
  const overlays = session.overlays;
  const clear = () => {
    for (const entry of overlays.values()) {
      if (entry.win && !entry.win.isDestroyed()) {
        entry.win.webContents.send('shot:hover', null);
      }
    }
  };
  if (!hit || !(Number(hit.width) > 0) || !(Number(hit.height) > 0)) {
    clear();
    return;
  }
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  if (!display) {
    clear();
    return;
  }
  const scale = Number(display.scaleFactor) || 1;
  let left = Number(hit.x);
  let top = Number(hit.y);
  const width = Number(hit.width);
  const height = Number(hit.height);
  if (![left, top, width, height].every(Number.isFinite)) {
    clear();
    return;
  }
  const cursorX = Number(hit.cursorX);
  const cursorY = Number(hit.cursorY);
  const displayWidth = Math.round(display.size.width * scale);
  const displayHeight = Math.round(display.size.height * scale);
  let x;
  let y;
  let w;
  let h;
  if (Number.isFinite(cursorX) && Number.isFinite(cursorY)) {
    // 用光标到窗口左上角的偏移推算窗口在覆盖层里的物理位置，窗口部分出屏也准确。
    // 帮助进程开启 DPI 感知后返回物理像素；否则返回系统虚拟化的 DIP。
    const unit = hit.physical ? 1 : scale;
    const localCursorX = (cursor.x - display.bounds.x) * scale;
    const localCursorY = (cursor.y - display.bounds.y) * scale;
    x = Math.round(localCursorX - (cursorX - left) * unit);
    y = Math.round(localCursorY - (cursorY - top) * unit);
    w = Math.round(width * unit);
    h = Math.round(height * unit);
  } else {
    // 兼容没有光标坐标的旧帮助进程。
    if (hit.physical) {
      if (typeof screen.screenToDipPoint === 'function') {
        const point = screen.screenToDipPoint({ x: left, y: top });
        left = point.x;
        top = point.y;
      } else {
        left /= scale;
        top /= scale;
      }
    }
    x = Math.round((left - display.bounds.x) * scale);
    y = Math.round((top - display.bounds.y) * scale);
    w = Math.round(width * scale);
    h = Math.round(height * scale);
  }
  if (x < 0) {
    w += x;
    x = 0;
  }
  if (y < 0) {
    h += y;
    y = 0;
  }
  if (x + w > displayWidth) w = displayWidth - x;
  if (y + h > displayHeight) h = displayHeight - y;
  if (w < 8 || h < 8) {
    clear();
    return;
  }
  const title = String(hit.title || hit.processName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const payload = { rect: { x, y, width: w, height: h }, title };
  for (const entry of overlays.values()) {
    if (!entry.win || entry.win.isDestroyed()) continue;
    entry.win.webContents.send(
      'shot:hover',
      entry.display.id === display.id ? payload : null
    );
  }
}

// 显示一块屏幕的覆盖层；光标所在屏幕优先获得焦点。
function showShotOverlay(entry) {
  const session = shotSession;
  if (!session || session.finishing || !entry || entry.closed) return;
  if (!entry.win || entry.win.isDestroyed()) return;
  entry.ready = true;
  const isFocus = entry.display.id === session.focusDisplayId;
  // 创建时窗口高度会被限制在工作区；显示前再铺满整块屏幕，连任务栏区域一起覆盖。
  entry.win.setBounds({
    x: entry.display.bounds.x,
    y: entry.display.bounds.y,
    width: entry.display.bounds.width,
    height: entry.display.bounds.height,
  });
  if (!session.shown) {
    session.shown = true;
    // show() 在这个环境下只抢焦点不出画面，统一先用 showInactive 显示再聚焦。
    entry.win.showInactive();
    if (isFocus) {
      session.focused = true;
      entry.win.focus();
    }
    return;
  }
  if (isFocus && !session.focused) {
    session.focused = true;
    entry.win.showInactive();
    entry.win.focus();
    return;
  }
  entry.win.showInactive();
}

// 启动截图：隐藏浮层、创建实时选区覆盖层；抓屏推迟到选区确认之后。
async function startShot(initial) {
  if (appQuitting) return { ok: false, reason: '应用正在退出' };
  if (shotSession) return { ok: false, reason: '正在截图' };
  const displays = screen.getAllDisplays();
  if (!displays.length) return { ok: false, reason: '没有可用屏幕' };
  cancelActiveNotice('cancelled');

  const session = {
    id: crypto.randomUUID(),
    initial,
    overlays: new Map(),
    hidden: [],
    focusDisplayId: null,
    shown: false,
    focused: false,
    finishing: false,
    capturing: false,
    foreground: lastForeground
      ? { app: lastForeground.name || '', title: lastForeground.title || '' }
      : null,
    frame: null,
    inspectSeq: 0,
    inspectAbort: null,
    inspectingOcr: false,
    agentActions: new Map(),
    agentApplied: new Set(),
    agentContext: null,
  };
  shotSession = session;
  // 截图悬停高亮要靠辅助进程的 HOVER 输出：如果它因闲置被停掉，这里重新拉起。
  syncWindowsHelper();
  session.hidden = hideSelfForShot();
  // 等待一帧合成，确保隐藏后的浮层不会出现在实时选区背景里。
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (shotSession !== session) return { ok: false, reason: '已取消' };

  const point = screen.getCursorScreenPoint();
  session.focusDisplayId = screen.getDisplayNearestPoint(point).id;

  for (const display of displays) {
    if (initial && display.id !== session.focusDisplayId) continue;
    const win = createCaptureWindow({
      preload: PRELOAD,
      indexPath: INDEX,
      icon: APP_ICON,
      display,
    });
    const entry = { win, display, ready: false, closed: false };
    session.overlays.set(display.id, entry);
    win.on('closed', () => {
      if (entry.closed) return;
      entry.closed = true;
      if (shotSession !== session || session.finishing) return;
      // 覆盖层被系统关闭（例如 Alt+F4）时结束整次截图。
      cancelShot();
    });
  }

  if (!session.overlays.size) {
    abortShot('截图失败：无法创建选区层');
    return { ok: false, reason: '截图失败' };
  }

  // 页面加载异常时也先把覆盖层显示出来，保证用户可以 Esc 取消。
  setTimeout(() => {
    if (shotSession !== session || session.finishing) return;
    for (const entry of session.overlays.values()) {
      if (!entry.ready) showShotOverlay(entry);
    }
  }, 1200);
  return { ok: true };
}

// 抓取当前显示器并返回全屏帧与映射后的选区；内容保护让覆盖层不进成图。
async function captureShotRegion(entry, session, rect) {
  const physical = screenshot.physicalSize(entry.display);
  const selected = screenshot.sanitizeShotRect(rect, physical.width, physical.height, 6);
  if (!selected) return { ok: false, reason: 'rect' };
  if (session.capturing) return { ok: false, reason: 'busy' };
  session.capturing = true;
  const win = entry.win;
  const hideOverlay = !SHOT_USE_CONTENT_PROTECTION;
  try {
    // 内容保护失效时的回退：短暂隐藏覆层，避免遮罩和选区框进入成图。
    if (hideOverlay && win && !win.isDestroyed()) {
      win.setOpacity(0);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const shots = await screenshot.captureDisplays([entry.display]);
    if (shotSession !== session || session.finishing) {
      return { ok: false, reason: 'cancelled' };
    }
    const shot = shots.get(entry.display.id);
    if (!shot) return { ok: false, reason: 'capture' };
    const size =
      screenshot.pngSize(shot.buffer) || { width: shot.width, height: shot.height };
    const mapped = screenshot.mapRectToImage(
      selected,
      physical.width,
      physical.height,
      size.width,
      size.height
    );
    // 同一帧留在会话内存里，供“看一看”附带的脱敏全屏上下文使用；结束即释放。
    session.frame = {
      buffer: Buffer.from(shot.buffer),
      width: size.width,
      height: size.height,
      displayId: entry.display.id,
    };
    // 选区确定后只保留当前屏幕的覆盖层。
    for (const [id, other] of session.overlays) {
      if (id === entry.display.id) continue;
      other.closed = true;
      if (other.win && !other.win.isDestroyed()) other.win.destroy();
      session.overlays.delete(id);
    }
    if (win && !win.isDestroyed()) win.focus();
    return {
      ok: true,
      width: size.width,
      height: size.height,
      rect: mapped,
      buffer: new Uint8Array(shot.buffer),
    };
  } catch (error) {
    console.error('capture shot region failed', error);
    return { ok: false, reason: 'capture' };
  } finally {
    if (hideOverlay && win && !win.isDestroyed()) win.setOpacity(1);
    session.capturing = false;
  }
}

// 快捷键触发的截图；传入 initial 时可直接打开录屏面板。
function triggerShot(initial) {
  startShot(initial).catch((error) => {
    console.error('start shot failed', error);
  });
}

// 读取剪贴板图片；没有图片时回退到最近一次截图。
async function pinFromClipboard() {
  if (shotSession) return { ok: false, reason: 'busy' };
  if (!pins) return { ok: false, reason: 'pin' };
  let buffer = await screenshot.readClipboardPng();
  if (!buffer && shotLast && shotLast.buffer) {
    buffer = shotLast.buffer;
  }
  if (!buffer) return { ok: false, reason: 'empty' };
  const size = screenshot.pngSize(buffer);
  if (!size) return { ok: false, reason: 'empty' };
  const pin = pins.create({
    buffer,
    width: size.width,
    height: size.height,
    anchor: null,
    layers: shotLast?.buffer.equals(buffer) ? shotLast.layers : undefined,
  });
  return pin ? { ok: true, id: pin.id } : { ok: false, reason: 'pin' };
}

// 快捷键触发的贴图。
function triggerPin() {
  // 截图编辑中按贴图快捷键：交给覆盖层完成当前选区并直接贴图。
  if (shotSession) {
    for (const entry of shotSession.overlays.values()) {
      if (entry.win && !entry.win.isDestroyed()) {
        entry.win.webContents.send('shot:action', 'pin');
      }
    }
    return;
  }
  pinFromClipboard()
    .then((result) => {
      if (result.ok) return;
      notifyUser(
        result.reason === 'empty'
          ? '剪贴板里没有图片，也还没有可重复贴的截图'
          : '贴图失败'
      );
    })
    .catch((error) => console.error('pin from clipboard failed', error));
}

// 校验 IPC 发送方是否属于某块屏幕的截图覆盖层。
function captureEntryForSender(sender) {
  if (!shotSession) return null;
  for (const entry of shotSession.overlays.values()) {
    if (entry.win && !entry.win.isDestroyed() && sender === entry.win.webContents) {
      return entry;
    }
  }
  return null;
}

// 校验 IPC 发送方是否属于某张贴图窗口。
function pinForSender(sender) {
  if (!pins) return null;
  return (
    pins
      .list()
      .find(
        (pin) =>
          pin.win && !pin.win.isDestroyed() && sender === pin.win.webContents
      ) || null
  );
}

// 校验 IPC 发送方是否属于贴图右键菜单。
function pinMenuForSender(sender) {
  if (!pinMenuWin || pinMenuWin.isDestroyed()) return null;
  return sender === pinMenuWin.webContents ? pinMenuWin : null;
}

// 贴图菜单窗口位置：贴着光标，空间不足时翻到另一侧。
function pinMenuBounds() {
  const point = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(point);
  const area = display.workArea;
  const width = PIN_MENU_WIDTH;
  const height = PIN_MENU_HEIGHT;
  const margin = PIN_MENU_MARGIN;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  let x = point.x + 10 - margin;
  let y = point.y + 10 - margin;
  if (x + width > area.x + area.width - 4) x = point.x - width + margin;
  if (y + height > area.y + area.height - 4) y = point.y - height + margin;
  return {
    x: Math.round(clamp(x, area.x + 4, area.x + area.width - width - 4)),
    y: Math.round(clamp(y, area.y + 4, area.y + area.height - height - 4)),
    width,
    height,
  };
}

// 懒加载贴图菜单窗口。
function ensurePinMenu() {
  if (pinMenuWin && !pinMenuWin.isDestroyed()) return pinMenuReady || Promise.resolve();
  pinMenuWin = createPinMenuWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  pinMenuReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    pinMenuWin.webContents.once('did-finish-load', done);
    if (!pinMenuWin.webContents.isLoadingMainFrame()) done();
    setTimeout(done, 600);
  });
  pinMenuWin.on('blur', () => {
    if (Date.now() - pinMenuShownAt < 140) return;
    hidePinMenu();
  });
  pinMenuWin.on('closed', () => {
    pinMenuWin = null;
    pinMenuReady = null;
  });
  return pinMenuReady;
}

// 隐藏贴图菜单。
function hidePinMenu() {
  if (pinMenuWin && !pinMenuWin.isDestroyed()) pinMenuWin.hide();
}

// 在光标位置打开某张贴图的右键菜单。
async function openPinMenu(pinId) {
  if (!pins) return;
  const target = pinId || pins.menuId();
  const state = target ? pins.setMenuTarget(target) : null;
  if (!state) return;
  try {
    await ensurePinMenu();
  } catch (error) {
    console.error('open pin menu failed', error);
    return;
  }
  if (!pinMenuWin || pinMenuWin.isDestroyed()) return;
  pinMenuWin.setBounds(pinMenuBounds());
  pinMenuShownAt = Date.now();
  pinMenuWin.webContents.send('pin-menu:state', pins.menuState());
  pinMenuWin.show();
  pinMenuWin.focus();
}

// 执行贴图菜单动作。
function runPinMenuAction(action) {
  hidePinMenu();
  const pinId = pins ? pins.menuId() : null;
  if (!pinId) return false;
  switch (String(action || '')) {
    case 'edit': {
      const pin = pins.list().find(item => item.id === pinId);
      return pin && startShot({ pinId, buffer: pin.buffer, layers: pin.layers });
    }
    case 'copy':
      return pins.copy(pinId);
    case 'save':
      pins.saveAs(pinId).catch((error) => console.error('save pin failed', error));
      return true;
    case 'toggle-top':
      pins.toggleAlwaysOnTop(pinId);
      return true;
    case 'close':
      return pins.close(pinId);
    default:
      return false;
  }
}

// 校验截图选区在屏幕坐标下的矩形，用于让贴图出现在原选区位置。
function sanitizeShotAnchor(value) {
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x);
  const y = Number(value.y);
  const width = Number(value.width);
  const height = Number(value.height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  };
}

// 拖动贴图时至少保留 48px 在屏幕内，避免拖丢。
function clampPinDrag(bounds) {  const display = screen.getDisplayNearestPoint({
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  });
  const area = display.workArea;
  const minX = area.x - bounds.width + 48;
  const maxX = area.x + area.width - 48;
  const minY = area.y - bounds.height + 48;
  const maxY = area.y + area.height - 48;
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, bounds.x))),
    y: Math.round(Math.max(minY, Math.min(maxY, bounds.y))),
  };
}

// 校验 IPC 发送方是否属于工作台窗口。
function workbenchForSender(sender) {
  if (!workbenchWin || workbenchWin.isDestroyed()) return null;
  return sender === workbenchWin.webContents ? workbenchWin : null;
}

// 任务内容里的链接只放行 http(s)/mailto/tel；其它协议（file、javascript 等）一律拒绝。
function externalLinkUrl(raw) {
  const value = String(raw == null ? '' : raw).trim();
  if (!value) return '';
  let url = null;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  return ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : '';
}

// 工作台保存后的统一广播：便签固定列表、小工具外观、日历任务，以及表情/逾期扫描。
function afterWorkbenchSaved(before, saved) {
  pruneNotePins();
  broadcastNote();
  broadcastWidgetAppearance();
  broadcastCalendarTasks();
  // 自动保存很频繁：只有任务状态 / 截止日期真的变了才驱动表情与逾期扫描。
  if (
    companion &&
    taskSignature(before && before.tasks) !== taskSignature(saved && saved.tasks)
  ) {
    companion.taskDiff(before && before.tasks, saved && saved.tasks);
    refreshOverdue();
  }
}

// 校验 IPC 发送方是否属于小工具窗口。
function widgetsForSender(sender) {
  if (!widgetsWin || widgetsWin.isDestroyed()) return null;
  return sender === widgetsWin.webContents ? widgetsWin : null;
}

// 可信插件宿主：看板、灵动岛、简约窗口与上屏窗口。插件 iframe 自身没有 preload，
// 它只能把 RPC 交给这些宿主窗口，再由宿主调用这里。
function widgetPluginHostForSender(event) {
  if (!event) return false;
  if (widgetsForSender(event.sender)) return true;
  if (senderIs(event, islandWin)) return true;
  if (senderIs(event, islandWidgetWin)) return true;
  return Boolean(widgetScreenForSender(event.sender));
}

// 校验 IPC 发送方是否属于日历窗口。
function calendarForSender(sender) {
  if (!calendarWin || calendarWin.isDestroyed()) return null;
  return sender === calendarWin.webContents ? calendarWin : null;
}

// 工作台里带截止日期的任务，只读叠加到日历上（回收站与隐藏任务不显示）。
function calendarTasks() {
  if (!workbenchStore) return [];
  const state = workbenchStore.get();
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];
  return tasks
    .filter(
      (task) =>
        task &&
        !task.deletedAt &&
        !task.hiddenAt &&
        !task.finalizedAt &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(task.due || ''))
    )
    .map((task) => ({
      id: task.id,
      title: task.title,
      due: task.due,
      status: task.status || task.columnId || '',
      done: task.status === 'done' || Boolean(task.completedAt),
    }));
}

// 日历快照：条目、标签与周起始偏好一次给全，渲染层自己做统计。
function calendarSnapshot() {
  if (!calendarStore) {
    return { entries: [], tags: [], settings: { weekStart: 1 }, tasks: [] };
  }
  return { ...calendarStore.get(), tasks: calendarTasks() };
}

// 工作台任务变动后同步给已打开的日历窗口与桌面小窗。
function broadcastCalendarTasks() {
  if (calendarWin && !calendarWin.isDestroyed()) {
    calendarWin.webContents.send('calendar:changed', { tasks: calendarTasks() });
  }
  broadcastCalendarDesktopData();
}

// 校验 IPC 发送方是否属于桌面日历小窗。
function calendarDesktopForSender(sender) {
  if (!calendarDesktopWin || calendarDesktopWin.isDestroyed()) return null;
  return sender === calendarDesktopWin.webContents ? calendarDesktopWin : null;
}

// 日历数据变化时让桌面小窗重新拉一次（只发一个信号，不重复传全量数据）。
function broadcastCalendarDesktopData() {
  if (!calendarDesktopWin || calendarDesktopWin.isDestroyed()) return;
  calendarDesktopWin.webContents.send('calendar:data-changed');
}

// ---------------------------------------------------------------
// 桌面日历小窗：位置、置顶、鼠标穿透
// ---------------------------------------------------------------

// 桌面小窗偏好；store 未就绪时给一份默认值。
function calendarDesktopSettings() {
  const state = calendarStore ? calendarStore.get().settings : null;
  return (
    (state && state.desktop) || {
      visible: false,
      x: null,
      y: null,
      alwaysOnTop: true,
      clickThrough: false,
    }
  );
}

// 保存桌面小窗偏好：desktop 是子对象，必须整体写回。
function saveCalendarDesktop(patch) {
  if (!calendarStore) return null;
  const current = calendarDesktopSettings();
  const result = calendarStore.saveSettings({ desktop: { ...current, ...(patch || {}) } });
  return result.ok ? result.settings.desktop : null;
}

// 小窗是否真的在屏幕上。
function calendarDesktopVisible() {
  return Boolean(
    calendarDesktopSettings().visible &&
      calendarDesktopWin &&
      !calendarDesktopWin.isDestroyed() &&
      calendarDesktopWin.isVisible()
  );
}

// 位置：优先上次位置；越界或没保存过就贴右下角。
function calendarDesktopBounds() {
  const saved = calendarDesktopSettings();
  const width = CALENDAR_DESKTOP_WIDTH;
  const height = CALENDAR_DESKTOP_HEIGHT;
  const inside = screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return (
      Number.isFinite(saved.x) &&
      Number.isFinite(saved.y) &&
      saved.x + width > area.x &&
      saved.x < area.x + area.width &&
      saved.y + height > area.y &&
      saved.y < area.y + area.height
    );
  });
  if (inside) return { x: saved.x, y: saved.y, width, height };
  const area = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + area.width - width - CALENDAR_DESKTOP_MARGIN),
    y: Math.round(area.y + area.height - height - CALENDAR_DESKTOP_MARGIN),
    width,
    height,
  };
}

// 穿透：开启后只保留右上角按钮热区，鼠标进入热区时临时恢复交互。
function applyCalendarDesktopClickThrough(enabled) {
  if (calendarDesktopClickTimer) {
    clearInterval(calendarDesktopClickTimer);
    calendarDesktopClickTimer = null;
  }
  calendarDesktopIgnore = null;
  if (!calendarDesktopWin || calendarDesktopWin.isDestroyed()) return;
  if (!enabled) {
    calendarDesktopWin.setIgnoreMouseEvents(false);
    return;
  }
  calendarDesktopWin.setIgnoreMouseEvents(true, { forward: true });
  calendarDesktopIgnore = true;
  calendarDesktopClickTimer = setInterval(() => {
    if (!calendarDesktopWin || calendarDesktopWin.isDestroyed()) {
      clearInterval(calendarDesktopClickTimer);
      calendarDesktopClickTimer = null;
      return;
    }
    const point = screen.getCursorScreenPoint();
    const bounds = calendarDesktopWin.getBounds();
    const hot =
      point.x >= bounds.x + bounds.width - CALENDAR_DESKTOP_HOT_WIDTH &&
      point.x <= bounds.x + bounds.width &&
      point.y >= bounds.y &&
      point.y <= bounds.y + CALENDAR_DESKTOP_HOT_HEIGHT;
    const shouldIgnore = !hot;
    if (calendarDesktopIgnore !== shouldIgnore) {
      calendarDesktopWin.setIgnoreMouseEvents(shouldIgnore, { forward: true });
      calendarDesktopIgnore = shouldIgnore;
    }
  }, 110);
}

// 应用位置、置顶与穿透；程序化 setBounds 时不当作拖动写库。
function applyCalendarDesktopWindow(win) {
  const target = win || calendarDesktopWin;
  if (!target || target.isDestroyed()) return;
  const settings = calendarDesktopSettings();
  calendarDesktopBoundsLock = true;
  target.setBounds(calendarDesktopBounds());
  setTimeout(() => {
    calendarDesktopBoundsLock = false;
  }, 0);
  target.setAlwaysOnTop(Boolean(settings.alwaysOnTop), 'floating');
  applyCalendarDesktopClickThrough(Boolean(settings.clickThrough));
}

// 拖动结束后保存位置，避免每移动一像素就写一次库。
function scheduleCalendarDesktopPersist() {
  if (calendarDesktopBoundsLock) return;
  clearTimeout(calendarDesktopMoveTimer);
  calendarDesktopMoveTimer = setTimeout(() => {
    calendarDesktopMoveTimer = null;
    if (!calendarDesktopWin || calendarDesktopWin.isDestroyed()) return;
    const bounds = calendarDesktopWin.getBounds();
    saveCalendarDesktop({ x: bounds.x, y: bounds.y });
  }, 400);
}

// 显示桌面日历小窗；首次显示时创建窗口，之后复用。
function showCalendarDesktop() {
  if (calendarDesktopWin && !calendarDesktopWin.isDestroyed()) {
    applyCalendarDesktopWindow();
    calendarDesktopWin.showInactive();
    saveCalendarDesktop({ visible: true });
    broadcastWidgetsChanged();
    return;
  }
  const openEpoch = pureModeEpoch;
  const desktopSettings = calendarDesktopSettings();
  calendarDesktopWin = createCalendarDesktopWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
    bounds: calendarDesktopBounds(),
    alwaysOnTop: desktopSettings.alwaysOnTop,
    canShow: () => !(settings.pureMode === true && openEpoch !== pureModeEpoch),
  });
  let closedByUser = false;
  calendarDesktopWin.on('close', () => {
    closedByUser = true;
  });
  calendarDesktopWin.webContents.on('did-finish-load', () => {
    applyCalendarDesktopWindow();
  });
  calendarDesktopWin.on('moved', () => scheduleCalendarDesktopPersist());
  calendarDesktopWin.on('closed', () => {
    calendarDesktopWin = null;
    applyCalendarDesktopClickThrough(false);
    // 退出应用时保留 visible；纯净模式里窗口被回收不算关窗，用户主动关闭才撤回显示状态。
    if (!appQuitting && (settings.pureMode !== true || closedByUser)) {
      saveCalendarDesktop({ visible: false });
      broadcastWidgetsChanged();
    }
  });
  saveCalendarDesktop({ visible: true });
  broadcastWidgetsChanged();
}

// 隐藏小窗但保留窗口与位置，下次显示更快。
function hideCalendarDesktop() {
  clearTimeout(calendarDesktopMoveTimer);
  calendarDesktopMoveTimer = null;
  applyCalendarDesktopClickThrough(false);
  if (calendarDesktopWin && !calendarDesktopWin.isDestroyed()) {
    // 先把当前坐标落库，避免刚拖完就点关闭丢掉位置。
    const bounds = calendarDesktopWin.getBounds();
    calendarDesktopWin.hide();
    saveCalendarDesktop({ visible: false, x: bounds.x, y: bounds.y });
  } else {
    saveCalendarDesktop({ visible: false });
  }
  broadcastWidgetsChanged();
}

// 「桌面」按钮与关闭按钮共用的开关。
function toggleCalendarDesktop() {
  if (calendarDesktopVisible()) hideCalendarDesktop();
  else showCalendarDesktop();
}

// 小工具窗口读取的数据：组件实例、内置/插件仓库与工作台外观。
function widgetSnapshot() {
  const workbench = workbenchStore ? workbenchStore.get() : null;
  return {
    widgets: widgetStore ? widgetStore.get().widgets.map(enrichWidget) : [],
    catalog: widgetCatalog(),
    pluginErrors: widgetPluginErrors(),
    pluginRoot: widgetPluginRegistry ? widgetPluginRegistry.root : '',
    pluginInstalls: widgetRepoStore ? widgetRepoStore.getInstalls() : [],
    pluginsRev: widgetPluginsRevision(),
    appearance: workbench && workbench.appearance ? workbench.appearance : null,
    islandEnabled: Boolean(settings.islandEnabled),
    network: networkGlance.summarize(networkService ? networkService.snapshot() : null),
    // 日历卡片的「桌面」按钮状态，和小工具的「上岛」按钮对称。
    calendarDesktop: { visible: calendarDesktopVisible() },
  };
}

// 小工具数据变化后同步给已打开的小工具窗口（自动上岛等主进程动作）。
function broadcastWidgetsChanged() {
  if (!widgetsWin || widgetsWin.isDestroyed()) return;
  widgetsWin.webContents.send('widgets:changed', widgetSnapshot());
}

// 在线组件仓库的进度只发给小工具窗口；窗口不在时静默丢弃。
function sendWidgetRepoProgress(payload) {
  if (!widgetsWin || widgetsWin.isDestroyed() || widgetsWin.webContents.isLoadingMainFrame()) return;
  widgetsWin.webContents.send('widget-repo:progress', payload);
}

// 配置/索引/安装记录变化后刷新组件仓库面板。
function broadcastWidgetRepoState(snapshot) {
  if (!widgetsWin || widgetsWin.isDestroyed() || widgetsWin.webContents.isLoadingMainFrame()) return;
  widgetsWin.webContents.send('widget-repo:state', snapshot);
}

// 工作台外观变化后同步给小工具窗口。
function broadcastWidgetAppearance() {
  if (!widgetsWin || widgetsWin.isDestroyed()) return;
  const workbench = workbenchStore ? workbenchStore.get() : null;
  widgetsWin.webContents.send('widgets:appearance', {
    appearance: workbench && workbench.appearance ? workbench.appearance : null,
  });
}

// ---------------------------------------------------------------
// 小组件插件：注册表重载、打开目录、示例与上屏窗口
// ---------------------------------------------------------------

// 找到上屏窗口对应的实例 id；IPC 发送方校验也用它。
function widgetScreenForSender(sender) {
  for (const [id, win] of widgetScreenWins) {
    if (!win.isDestroyed() && win.webContents === sender) return { id, win };
  }
  return null;
}

// 快捷应用窗口 / 设置窗口的发送方校验。
function quickAppsForSender(sender) {
  if (!quickAppsWin || quickAppsWin.isDestroyed()) return null;
  return quickAppsWin.webContents === sender ? quickAppsWin : null;
}

function quickAppsConfigForSender(sender) {
  if (!quickAppsConfigWin || quickAppsConfigWin.isDestroyed()) return null;
  return quickAppsConfigWin.webContents === sender ? quickAppsConfigWin : null;
}

function quickAppsWidget(id) {
  if (!widgetStore) return null;
  return (
    widgetStore
      .get()
      .widgets.find(
        (widget) => widget.id === String(id || '') && widget.type === 'quick-apps'
      ) || null
  );
}

function quickAppsSnapshot(id) {
  const raw = quickAppsWidget(id);
  if (!raw) return null;
  const config = quickAppConfig.sanitizeConfig(raw.config);
  return {
    widget: enrichWidget({ ...raw, config }),
    settings: {
      theme: settings.theme,
      ballColor: settings.ballColor,
      eyeColor: settings.eyeColor,
    },
    topmost: config.window.topmost,
  };
}

function sendQuickAppsState() {
  if (!quickAppsWin || quickAppsWin.isDestroyed() || !quickAppsWinId) return;
  const payload = quickAppsSnapshot(quickAppsWinId);
  if (payload && !quickAppsWin.webContents.isLoadingMainFrame()) {
    quickAppsWin.webContents.send('quick-apps:state', payload);
  }
}

// 窗口尺寸来自组件配置；位置沿用 widgets 表的 screen_x/screen_y。
function quickAppsWindowBounds(widget) {
  const config = quickAppConfig.sanitizeConfig(widget && widget.config);
  const width = config.window.width;
  const height = config.window.height + QUICK_APPS_HEADER;
  const saved = (widget && widget.screen) || {};
  const area = displayForBall().workArea;
  const inside = screen.getAllDisplays().some((display) => {
    const work = display.workArea;
    return (
      saved.x != null &&
      saved.y != null &&
      Number.isFinite(Number(saved.x)) &&
      Number.isFinite(Number(saved.y)) &&
      saved.x + width > work.x &&
      saved.x < work.x + work.width &&
      saved.y + height > work.y &&
      saved.y < work.y + work.height
    );
  });
  if (inside) {
    return {
      x: Math.round(Number(saved.x)),
      y: Math.round(Number(saved.y)),
      width,
      height,
    };
  }
  return {
    x: Math.round(Math.max(area.x + 4, area.x + area.width - width - 18)),
    y: Math.round(Math.max(area.y + 4, area.y + 18)),
    width,
    height,
  };
}

function persistQuickAppsWindowBounds() {
  if (!quickAppsWin || quickAppsWin.isDestroyed() || !widgetStore || !quickAppsWinId) return;
  const widget = quickAppsWidget(quickAppsWinId);
  if (!widget) return;
  const bounds = quickAppsWin.getBounds();
  const config = quickAppConfig.sanitizeConfig(widget.config);
  const next = {
    ...config,
    window: {
      ...config.window,
      width: Math.max(360, Math.min(720, bounds.width)),
      height: Math.max(260, Math.min(720, bounds.height - QUICK_APPS_HEADER)),
    },
  };
  widgetStore.update(quickAppsWinId, next);
  widgetStore.setScreen(quickAppsWinId, { x: bounds.x, y: bounds.y });
  widgetStore.save();
  broadcastWidgetsChanged();
  broadcastIslandWidgets();
}

function scheduleQuickAppsPersist() {
  if (quickAppsMoveTimer) clearTimeout(quickAppsMoveTimer);
  quickAppsMoveTimer = setTimeout(() => {
    quickAppsMoveTimer = 0;
    persistQuickAppsWindowBounds();
  }, 350);
}

function closeQuickAppsWindow() {
  // 关闭前把最后的尺寸/位置落库，避免用户拖完立即关闭时丢掉调整。
  if (quickAppsWin && !quickAppsWin.isDestroyed()) persistQuickAppsWindowBounds();
  if (quickAppsWin && !quickAppsWin.isDestroyed()) quickAppsWin.close();
  quickAppsWin = null;
  quickAppsWinId = '';
  if (quickAppsMoveTimer) {
    clearTimeout(quickAppsMoveTimer);
    quickAppsMoveTimer = 0;
  }
}

function openQuickAppsWindow(id) {
  const raw = quickAppsWidget(id);
  if (!raw) return { ok: false, error: 'missing' };
  const config = quickAppConfig.sanitizeConfig(raw.config);
  if (quickAppsWin && !quickAppsWin.isDestroyed()) {
    if (quickAppsWinId === raw.id) {
      quickAppsWin.showInactive();
      widgetStore.setScreen(raw.id, { visible: true });
      widgetStore.save();
      sendQuickAppsState();
      broadcastWidgetsChanged();
      refreshQuickAppsIcons(raw.id).catch((error) =>
        console.error('refresh quick app icons failed', error)
      );
      return { ok: true };
    }
    closeQuickAppsWindow();
  }
  const bounds = quickAppsWindowBounds(raw);
  let closedByUser = false;
  try {
    quickAppsWin = createQuickAppsWindow({
      preload: PRELOAD,
      indexPath: INDEX,
      icon: APP_ICON,
      bounds,
      topmost: config.window.topmost,
    });
  } catch (error) {
    console.error('create quick apps window failed', error);
    quickAppsWin = null;
    return { ok: false, error: 'window' };
  }
  quickAppsWinId = raw.id;
  widgetStore.setScreen(raw.id, { visible: true });
  widgetStore.save();
  quickAppsWin.webContents.on('did-finish-load', () => sendQuickAppsState());
  quickAppsWin.on('moved', scheduleQuickAppsPersist);
  quickAppsWin.on('resized', scheduleQuickAppsPersist);
  quickAppsWin.on('close', () => {
    closedByUser = true;
  });
  quickAppsWin.on('closed', () => {
    const closedId = quickAppsWinId;
    quickAppsWin = null;
    quickAppsWinId = '';
    if (quickAppsMoveTimer) {
      clearTimeout(quickAppsMoveTimer);
      quickAppsMoveTimer = 0;
    }
    if (
      !appQuitting &&
      widgetStore &&
      closedId &&
      (settings.pureMode !== true || closedByUser)
    ) {
      const current = quickAppsWidget(closedId);
      if (current && current.onScreen) {
        widgetStore.setScreen(closedId, { visible: false });
        widgetStore.save();
        broadcastWidgetsChanged();
      }
    }
  });
  quickAppsWin.showInactive();
  broadcastWidgetsChanged();
  refreshQuickAppsIcons(raw.id).catch((error) =>
    console.error('refresh quick app icons failed', error)
  );
  return { ok: true };
}

function openQuickAppsConfig(id) {
  const openEpoch = pureModeEpoch;
  const raw = quickAppsWidget(id);
  if (!raw) return { ok: false, error: 'missing' };
  quickAppsConfigId = raw.id;
  // 启动器默认置顶；打开设置时暂时让出层级，否则设置窗口会被它盖住。
  if (quickAppsWin && !quickAppsWin.isDestroyed() && quickAppsWin.isAlwaysOnTop()) {
    quickAppsWin.setAlwaysOnTop(false);
    quickAppsRestoreTopmost = true;
  }
  if (quickAppsConfigWin && !quickAppsConfigWin.isDestroyed()) {
    quickAppsConfigWin.webContents.send('quick-apps:config-changed', quickAppsSnapshot(raw.id));
    quickAppsConfigWin.show();
    quickAppsConfigWin.focus();
    return { ok: true };
  }
  quickAppsConfigWin = createQuickAppsConfigWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  quickAppsConfigReady = new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    quickAppsConfigWin.webContents.once('did-finish-load', finish);
    setTimeout(finish, 2500);
  });
  quickAppsConfigWin.on('closed', () => {
    quickAppsConfigWin = null;
    quickAppsConfigId = '';
    quickAppsConfigReady = null;
    // 设置关闭后恢复启动器原来的置顶状态。
    if (quickAppsRestoreTopmost) {
      if (quickAppsWin && !quickAppsWin.isDestroyed()) {
        quickAppsWin.setAlwaysOnTop(true, 'floating');
      }
      quickAppsRestoreTopmost = false;
    }
  });
  quickAppsConfigReady.then(() => {
    if (!quickAppsConfigWin || quickAppsConfigWin.isDestroyed()) return;
    if (settings.pureMode === true && openEpoch !== pureModeEpoch) return;
    quickAppsConfigWin.show();
    quickAppsConfigWin.focus();
  });
  return { ok: true };
}

// 上屏窗口的数据快照：插件描述符、配置与宿主主题。
function widgetScreenPayload(id) {
  const widget = widgetStore
    ? widgetStore.get().widgets.find((entry) => entry.id === String(id || ''))
    : null;
  return {
    widget: enrichWidget(widget),
    settings: {
      theme: settings.theme,
      ballColor: settings.ballColor,
      eyeColor: settings.eyeColor,
    },
  };
}

// 上屏窗口尺寸由插件清单决定；标题栏高度由宿主补上，窗口本身不可缩放。
function widgetScreenSize(plugin) {
  if (!plugin || !plugin.surfaces || !plugin.surfaces.screen) return null;
  const screenConfig =
    plugin.screen && typeof plugin.screen === 'object' ? plugin.screen : {};
  const width = Number(screenConfig.width);
  const height = Number(screenConfig.height);
  return {
    width: Math.round(
      clampNumber(
        Number.isFinite(width) ? width : 320,
        SCREEN_MIN_WIDTH,
        SCREEN_MAX_WIDTH
      )
    ),
    height:
      Math.round(
        clampNumber(
          Number.isFinite(height) ? height : 260,
          SCREEN_MIN_HEIGHT,
          SCREEN_MAX_HEIGHT
        )
      ) + SCREEN_HEADER,
  };
}

// 位置：优先上次位置；越界或首次显示就贴当前显示器右上角并按窗口数级联。
function widgetScreenBounds(widget) {
  const size = widgetScreenSize(widget.plugin);
  if (!size) return null;
  const saved = widget.screen || {};
  const inside = screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return (
      saved.x != null &&
      saved.y != null &&
      Number.isFinite(Number(saved.x)) &&
      Number.isFinite(Number(saved.y)) &&
      saved.x + size.width > area.x &&
      saved.x < area.x + area.width &&
      saved.y + size.height > area.y &&
      saved.y < area.y + area.height
    );
  });
  if (inside) return { x: Math.round(saved.x), y: Math.round(saved.y), ...size };
  const area = displayForBall().workArea;
  const offset = (widgetScreenWins.size % 6) * 24;
  const x = clampNumber(
    area.x + area.width - size.width - SCREEN_MARGIN - offset,
    area.x + 4,
    Math.max(area.x + 4, area.x + area.width - size.width - 4)
  );
  const y = clampNumber(
    area.y + SCREEN_MARGIN + offset,
    area.y + 4,
    Math.max(area.y + 4, area.y + area.height - size.height - 4)
  );
  return { x: Math.round(x), y: Math.round(y), ...size };
}

// 拖动结束后写库，避免每移动一像素就写 SQLite。
function scheduleWidgetScreenPersist(id, win) {
  if (widgetScreenBoundsLock.has(win)) return;
  const existing = widgetScreenMoveTimers.get(id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    widgetScreenMoveTimers.delete(id);
    if (!widgetStore || !win || win.isDestroyed()) return;
    const bounds = win.getBounds();
    widgetStore.setScreen(id, { x: bounds.x, y: bounds.y });
    widgetStore.save();
  }, 400);
  widgetScreenMoveTimers.set(id, timer);
}

// 显示上屏窗口；已有窗口直接复用，不重置用户拖出来的位置。
function showWidgetScreen(id) {
  if (!widgetStore) return { ok: false, error: 'store' };
  const raw = widgetStore.get().widgets.find((entry) => entry.id === String(id || ''));
  if (!raw) return { ok: false, error: 'missing' };
  // 快捷应用使用可缩放桌面窗口，不复用插件的固定上屏窗口。
  if (raw.type === 'quick-apps') {
    const result = openQuickAppsWindow(raw.id);
    broadcastWidgetScreens();
    return result;
  }
  const widget = enrichWidget(raw);
  const size = widgetScreenSize(widget.plugin);
  if (!size) return { ok: false, error: 'surface' };
  const existing = widgetScreenWins.get(raw.id);
  if (existing && !existing.isDestroyed()) {
    existing.showInactive();
    widgetStore.setScreen(raw.id, { visible: true });
    widgetStore.save();
    if (!existing.webContents.isLoadingMainFrame()) {
      existing.webContents.send('widget-screen:state', widgetScreenPayload(raw.id));
    }
    broadcastWidgetsChanged();
    return { ok: true };
  }
  const bounds = widgetScreenBounds(widget);
  const openEpoch = pureModeEpoch;
  let win = null;
  let closedByUser = false;
  try {
    win = createWidgetScreenWindow({
      preload: PRELOAD,
      indexPath: INDEX,
      icon: APP_ICON,
      bounds,
      alwaysOnTop: true,
      canShow: () => !(settings.pureMode === true && openEpoch !== pureModeEpoch),
    });
  } catch (error) {
    console.error('create widget screen failed', error);
    return { ok: false, error: 'window' };
  }
  widgetScreenWins.set(raw.id, win);
  widgetScreenBoundsLock.add(win);
  setTimeout(() => widgetScreenBoundsLock.delete(win), 0);
  widgetStore.setScreen(raw.id, { visible: true });
  widgetStore.save();
  win.webContents.on('did-finish-load', () => {
    if (win.isDestroyed()) return;
    win.webContents.send('widget-screen:state', widgetScreenPayload(raw.id));
  });
  win.on('moved', () => scheduleWidgetScreenPersist(raw.id, win));
  win.on('close', () => {
    closedByUser = true;
  });
  win.on('closed', () => {
    widgetScreenWins.delete(raw.id);
    widgetScreenBoundsLock.delete(win);
    const timer = widgetScreenMoveTimers.get(raw.id);
    if (timer) clearTimeout(timer);
    widgetScreenMoveTimers.delete(raw.id);
    // 用户按 Alt+F4 时同步看板；退出应用或纯模式回收窗口时保留 on_screen，下次恢复。
    if (!appQuitting && widgetStore && (settings.pureMode !== true || closedByUser)) {
      const current = widgetStore.get().widgets.find((entry) => entry.id === raw.id);
      if (current && current.onScreen) {
        widgetStore.setScreen(raw.id, { visible: false });
        widgetStore.save();
        broadcastWidgetsChanged();
      }
    }
  });
  broadcastWidgetsChanged();
  return { ok: true };
}

// 隐藏上屏窗口并保留最后位置；看板按钮回到「上屏」。
function hideWidgetScreen(id) {
  if (!widgetStore) return { ok: false, error: 'store' };
  const raw = widgetStore.get().widgets.find((entry) => entry.id === String(id || ''));
  if (!raw) return { ok: false, error: 'missing' };
  if (raw.type === 'quick-apps') {
    if (quickAppsWinId === raw.id) closeQuickAppsWindow();
    widgetStore.setScreen(raw.id, { visible: false });
    widgetStore.save();
    broadcastWidgetsChanged();
    broadcastWidgetScreens();
    return { ok: true };
  }
  const win = widgetScreenWins.get(raw.id);
  const pendingMove = widgetScreenMoveTimers.get(raw.id);
  if (pendingMove) clearTimeout(pendingMove);
  widgetScreenMoveTimers.delete(raw.id);
  const patch = { visible: false };
  if (win && !win.isDestroyed()) {
    const bounds = win.getBounds();
    patch.x = bounds.x;
    patch.y = bounds.y;
    win.hide();
  }
  widgetStore.setScreen(raw.id, patch);
  widgetStore.save();
  broadcastWidgetsChanged();
  return { ok: true };
}

// 插件私有数据变化后广播给所有宿主窗口：看板/上岛/简约/上屏的 iframe 都能
// 通过 bridge 的 onDataChange 同步，不必各自轮询或重新打开 surface。
function broadcastWidgetPluginData(id) {
  if (!widgetStore) return;
  const widgetId = String(id || '');
  if (!widgetId) return;
  const payload = { id: widgetId, data: widgetStore.getPluginData(widgetId) };
  const wins = [
    widgetsWin,
    islandWin,
    islandWidgetWin,
    ...widgetScreenWins.values(),
  ];
  for (const win of wins) {
    if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) continue;
    win.webContents.send('widgets:plugin-data-changed', payload);
  }
}

// 插件配置/清单变化后刷新所有已打开的上屏窗口；缺失插件由渲染层显示错误层。
function broadcastWidgetScreens() {
  for (const [id, win] of widgetScreenWins) {
    if (win.isDestroyed() || win.webContents.isLoadingMainFrame()) continue;
    win.webContents.send('widget-screen:state', widgetScreenPayload(id));
  }
  sendQuickAppsState();
}

// 启动时恢复上次上屏的实例；插件缺失时先跳过，等注册表重载后再补。
function restoreWidgetScreens() {
  if (!widgetStore) return;
  // 纯净模式不自动恢复上屏窗口；退出纯模式时再统一恢复。
  if (settings.pureMode === true) return;
  for (const raw of widgetStore.get().widgets) {
    if (raw.type === 'quick-apps') {
      // 启动时静默刷新一次旧图标（例如 .lnk 的 icon.ico / 快捷方式覆盖图）。
      refreshQuickAppsIcons(raw.id).catch((error) =>
        console.error('refresh quick app icons failed', error)
      );
    }
    if (!raw.onScreen) continue;
    if (raw.type === 'quick-apps') {
      if (!quickAppsWin || quickAppsWin.isDestroyed()) openQuickAppsWindow(raw.id);
      else if (quickAppsWinId === raw.id) openQuickAppsWindow(raw.id);
      continue;
    }
    if (widgetScreenWins.has(raw.id)) {
      const existing = widgetScreenWins.get(raw.id);
      // 纯模式期间被隐藏但未回收的窗口，恢复时直接重新显示，不重新创建。
      if (existing && !existing.isDestroyed() && !existing.isVisible()) showWidgetScreen(raw.id);
      continue;
    }
    const widget = enrichWidget(raw);
    if (!widget.plugin || !widget.plugin.surfaces.screen) continue;
    showWidgetScreen(raw.id);
  }
}

// 退出时销毁窗口但不把 on_screen 写成 false，下次启动继续恢复。
function disposeWidgetScreens() {
  if (quickAppsConfigWin && !quickAppsConfigWin.isDestroyed()) quickAppsConfigWin.destroy();
  quickAppsConfigWin = null;
  quickAppsConfigId = '';
  if (quickAppsWin && !quickAppsWin.isDestroyed()) quickAppsWin.destroy();
  quickAppsWin = null;
  quickAppsWinId = '';
  for (const [id, win] of widgetScreenWins) {
    const timer = widgetScreenMoveTimers.get(id);
    if (timer) clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
  widgetScreenWins.clear();
  widgetScreenMoveTimers.clear();
  widgetScreenBoundsLock.clear();
  clearTimeout(widgetScreenRestoreTimer);
  widgetScreenRestoreTimer = null;
}

// 插件更新后按新清单调整已打开的上屏窗口；去掉 screen surface 时先隐藏并关闭上屏标记。
function syncWidgetScreenWindows() {
  if (!widgetStore) return;
  let changed = false;
  for (const [id, win] of widgetScreenWins) {
    if (!win || win.isDestroyed()) continue;
    const widget = widgetStore.get().widgets.find((entry) => entry.id === id);
    const enriched = widget ? enrichWidget(widget) : null;
    const size =
      enriched && enriched.plugin && enriched.plugin.surfaces.screen
        ? widgetScreenSize(enriched.plugin)
        : null;
    if (!size) {
      const current = win.getBounds();
      win.hide();
      widgetStore.setScreen(id, { visible: false, x: current.x, y: current.y });
      changed = true;
      continue;
    }
    const current = win.getBounds();
    if (current.width !== size.width || current.height !== size.height) {
      win.setBounds({
        x: current.x,
        y: current.y,
        width: size.width,
        height: size.height,
      });
    }
  }
  if (changed) widgetStore.save();
}

// 插件注册表变化后：更新存储定义、重读数据库、广播到所有 surface。
function applyWidgetPluginRegistry() {
  if (!widgetStore) return false;
  widgetStore.setDefinitions(allWidgetDefinitions());
  widgetStore.load();
  syncWidgetScreenWindows();
  broadcastWidgetsChanged();
  broadcastIslandWidgets();
  broadcastWidgetScreens();
  restoreWidgetScreens();
  return true;
}

// 手动重新扫描插件目录。
function reloadWidgetPlugins() {
  if (!widgetPluginRegistry) return false;
  widgetPluginRegistry.load();
  return applyWidgetPluginRegistry();
}

// 确保插件目录存在并打开；返回是否成功交给渲染层提示。
function openWidgetPluginFolder() {
  if (!widgetPluginRegistry) return false;
  try {
    fs.mkdirSync(widgetPluginRegistry.root, { recursive: true });
    shell.openPath(widgetPluginRegistry.root).catch(() => {});
    return true;
  } catch (error) {
    console.error('open widget plugin folder failed', error);
    return false;
  }
}

// 复制目录；从 asar 里读模板也能用，所以不用 fs.cpSync。
function copyWidgetTemplate(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      copyWidgetTemplate(from, to);
      continue;
    }
    if (!entry.isFile()) continue;
    fs.writeFileSync(to, fs.readFileSync(from));
  }
}

// 创建内置示例插件；不覆盖用户已经改过的同名目录。
function createSampleWidgetPlugin() {
  if (!widgetPluginRegistry) return { ok: false, error: 'registry' };
  const target = path.join(widgetPluginRegistry.root, 'hello-widget');
  if (fs.existsSync(target)) return { ok: false, error: 'exists' };
  const source = path.join(__dirname, '..', 'assets', 'widget-plugin-template');
  try {
    copyWidgetTemplate(source, target);
    reloadWidgetPlugins();
    return { ok: true, path: target };
  } catch (error) {
    console.error('create sample widget plugin failed', error);
    return { ok: false, error: 'copy' };
  }
}

// 导出目录重名时追加 -2、-3，避免覆盖用户已有开发包。
function uniqueExportDir(parentDir) {
  const base = path.join(parentDir, 'miMoon-widget-dev');
  if (!fs.existsSync(base)) return base;
  for (let index = 2; index < 100; index += 1) {
    const next = path.join(parentDir, `miMoon-widget-dev-${index}`);
    if (!fs.existsSync(next)) return next;
  }
  return path.join(parentDir, `miMoon-widget-dev-${Date.now()}`);
}

// 把 skill + 示例模板复制到用户选择的目录，供没有本仓库的开发环境使用。
function exportWidgetDevKit(parentDir) {
  try {
    const target = uniqueExportDir(parentDir);
    const skillSource = path.join(__dirname, '..', 'assets', 'widget-plugin-skill');
    const templateSource = path.join(__dirname, '..', 'assets', 'widget-plugin-template');
    if (!fs.existsSync(skillSource) || !fs.existsSync(templateSource)) {
      return { ok: false, error: 'missing-assets' };
    }
    fs.mkdirSync(target, { recursive: true });
    copyWidgetTemplate(skillSource, path.join(target, 'mimoon-widget-plugin'));
    copyWidgetTemplate(templateSource, path.join(target, 'hello-widget'));
    fs.writeFileSync(
      path.join(target, 'README.md'),
      [
        '# miMoon 小组件插件开发包',
        '',
        '- `mimoon-widget-plugin/SKILL.md`：完整规范与 AI 开发指引。',
        '- `hello-widget/`：可直接修改的示例插件，文件夹名必须与 `widget.json.id` 一致。',
        '',
        '## 下一步',
        '1. 阅读 `mimoon-widget-plugin/SKILL.md`，或把整个目录交给 AI 并说明要做什么插件。',
        '2. 修改 `hello-widget/` 里的 `widget.json`、HTML、CSS、JS；插件不能联网、不能访问 Node。',
        '3. 把插件文件夹放到 `%APPDATA%\\mimoon\\widget-plugins\\` 下可在本机热加载。',
        '4. 打开 miMoon → 小工具 → 组件仓库 → 我的组件库 → 发布插件，选择整个插件文件夹上传。',
        '',
      ].join('\n'),
      'utf8'
    );
    return { ok: true, path: target };
  } catch (error) {
    console.error('export widget dev kit failed', error);
    return { ok: false, error: 'copy' };
  }
}

// 复制给 AI 的简短提示词；详细规范在导出的 SKILL.md 里。
function widgetDevPrompt() {
  return [
    '你是 miMoon 小组件插件开发助手。请先阅读同目录的 mimoon-widget-plugin/SKILL.md 与 references/。',
    '在用户指定目录创建「一个文件夹」的插件：文件夹名必须等于 widget.json.id；必须包含 widget.json、README.md 和 board.html。',
    '需要上岛时同时提供 island.html 与 compact.html；需要上屏时提供 screen.html。插件运行在 sandbox iframe 中，不能联网、不能访问 Node/父页面 DOM。',
    '完成后运行 node scripts/validate-widget-plugin.cjs <插件文件夹>（如果当前仓库有该脚本），修到没有阻断错误。',
    '本地调试：把插件文件夹放到 %APPDATA%\\mimoon\\widget-plugins\\ 下；发布：miMoon → 小工具 → 组件仓库 → 我的组件库 → 发布插件。',
  ].join('\n');
}

// 校验 IPC 发送方是否属于便签窗口。
function noteForSender(sender) {
  if (!noteWin || noteWin.isDestroyed()) return null;
  return sender === noteWin.webContents ? noteWin : null;
}

// 校验 IPC 发送方是否属于指定窗口。
function senderIs(event, win) {
  return Boolean(event && win && !win.isDestroyed() && event.sender === win.webContents);
}

// 专注钟的合法来源：小工具看板、上岛简略窗口与灵动岛。
function focusForSender(event) {
  if (!event) return false;
  if (widgetsForSender(event.sender)) return true;
  if (senderIs(event, islandWidgetWin)) return true;
  if (senderIs(event, islandWin)) return true;
  return false;
}

// 输入条窗口的发送方校验。
function quickAddForSender(event) {
  return senderIs(event, quickAddWin);
}

// 系统监控数据的发送方：小工具窗口、灵动岛与上岛简略卡片。
function systemForSender(event) {
  if (!event) return false;
  if (widgetsForSender(event.sender)) return true;
  return senderIs(event, islandWin) || senderIs(event, islandWidgetWin);
}

// 把便签里点开的任务交给工作台；页面尚未加载时先排队。
function deliverPendingWorkbenchTask() {
  if (!pendingWorkbenchTaskId) return;
  if (!workbenchWin || workbenchWin.isDestroyed()) return;
  if (workbenchWin.webContents.isLoadingMainFrame()) return;
  const taskId = pendingWorkbenchTaskId;
  pendingWorkbenchTaskId = null;
  workbenchWin.webContents.send('workbench:open-task', { taskId });
}

// 判断便签窗口当前是否可见。
function noteVisible() {
  return Boolean(noteWin && !noteWin.isDestroyed() && noteWin.isVisible());
}

// 计算便签窗口尺寸：收起时只保留标题栏。
function noteWindowSize() {
  const settingsObject = noteState.settings;
  return {
    width: settingsObject.width,
    height: settingsObject.collapsed
      ? NOTE_HEADER + NOTE_PAD * 2
      : settingsObject.height,
  };
}

// 计算便签窗口位置，默认贴当前显示器右侧并保持在坐标与尺寸上可用。
function noteWindowBounds() {
  const { width, height } = noteWindowSize();
  let display = screen.getPrimaryDisplay();
  if (Number.isFinite(noteState.x) && Number.isFinite(noteState.y)) {
    display = screen.getDisplayNearestPoint({ x: noteState.x, y: noteState.y });
  }
  const workArea = display.workArea;
  const fallbackX = workArea.x + workArea.width - width - 36;
  const fallbackY = workArea.y + Math.round(workArea.height * 0.14);
  const x = Number.isFinite(noteState.x) ? noteState.x : fallbackX;
  const y = Number.isFinite(noteState.y) ? noteState.y : fallbackY;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  return {
    x: Math.round(
      clamp(x, workArea.x + 4, workArea.x + workArea.width - width - 4)
    ),
    y: Math.round(
      clamp(y, workArea.y + 4, workArea.y + workArea.height - height - 4)
    ),
    width,
    height,
  };
}

// 立即保存便签状态。
function persistNote() {
  if (!noteStore) return;
  noteState = noteStore.set(noteState);
  noteStore.save();
}

// 合并拖动产生的坐标变化后延迟保存，避免频繁写库。
function scheduleNoteSave() {
  if (noteSaveTimer) clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => {
    noteSaveTimer = null;
    persistNote();
  }, 320);
}

// 生成便签快照：固定任务、状态列、设置与打开状态。
function noteSnapshot() {
  const state = workbenchStore ? workbenchStore.get() : { columns: [], tasks: [] };
  const byId = new Map(
    (Array.isArray(state.tasks) ? state.tasks : []).map((task) => [task.id, task])
  );
  const pinned = [];
  for (const id of noteState.pinnedTaskIds) {
    const task = byId.get(id);
    const snapshot = task ? toNoteTask(task) : null;
    if (snapshot) pinned.push(snapshot);
  }
  return {
    pinnedIds: [...noteState.pinnedTaskIds],
    pinned,
    columns: noteColumns(state.columns),
    settings: { ...noteState.settings },
    appearance: state.appearance ? state.appearance.mode : 'system',
    open: noteVisible(),
  };
}

// 把便签快照广播给便签窗口和工作台。
function broadcastNote() {
  const snapshot = noteSnapshot();
  if (noteWin && !noteWin.isDestroyed()) {
    noteWin.webContents.send('note:changed', snapshot);
  }
  if (workbenchWin && !workbenchWin.isDestroyed()) {
    workbenchWin.webContents.send('note:changed', snapshot);
  }
  return snapshot;
}

// 清理已被删除或归档任务的固定记录。
function pruneNotePins() {
  if (!workbenchStore) return;
  const state = workbenchStore.get();
  const alive = new Set(
    (Array.isArray(state.tasks) ? state.tasks : [])
      .filter((task) => !task.deletedAt && !task.hiddenAt && !task.finalizedAt)
      .map((task) => task.id)
  );
  const next = noteState.pinnedTaskIds.filter((id) => alive.has(id));
  if (next.length === noteState.pinnedTaskIds.length) return;
  noteState.pinnedTaskIds = next;
  persistNote();
}

// 开启或关闭便签鼠标穿透；开启时保留右上角按钮热区用于恢复。
function applyNoteClickThrough(enabled) {
  if (noteClickTimer) {
    clearInterval(noteClickTimer);
    noteClickTimer = null;
  }
  noteIgnoreState = null;
  if (!noteWin || noteWin.isDestroyed()) return;
  if (!enabled) {
    noteWin.setIgnoreMouseEvents(false);
    return;
  }
  noteWin.setIgnoreMouseEvents(true, { forward: true });
  noteIgnoreState = true;
  noteClickTimer = setInterval(() => {
    if (!noteWin || noteWin.isDestroyed()) {
      clearInterval(noteClickTimer);
      noteClickTimer = null;
      return;
    }
    const point = screen.getCursorScreenPoint();
    const bounds = noteWin.getBounds();
    // 热区覆盖右上角五个按钮，保证穿透后仍能点回关闭 / 置顶 / 穿透 / 新建。
    const hotWidth = 160;
    const hotHeight = NOTE_HEADER + NOTE_PAD * 2;
    const hot =
      point.x >= bounds.x + bounds.width - hotWidth &&
      point.x <= bounds.x + bounds.width &&
      point.y >= bounds.y &&
      point.y <= bounds.y + hotHeight;
    const shouldIgnore = !hot;
    if (noteIgnoreState !== shouldIgnore) {
      noteWin.setIgnoreMouseEvents(shouldIgnore, { forward: true });
      noteIgnoreState = shouldIgnore;
    }
  }, 110);
}

// 把便签设置应用到窗口尺寸、置顶与鼠标穿透。
function applyNoteWindow() {
  if (!noteWin || noteWin.isDestroyed()) return;
  noteBoundsLock = true;
  noteWin.setBounds(noteWindowBounds());
  setTimeout(() => {
    noteBoundsLock = false;
  }, 0);
  noteWin.setAlwaysOnTop(Boolean(noteState.settings.alwaysOnTop), 'floating');
  applyNoteClickThrough(Boolean(noteState.settings.clickThrough));
}

// 滚动到并高亮刚固定的任务；窗口仍在加载时排队到 did-finish-load。
function focusNoteTask(taskId) {
  const id = String(taskId || '');
  if (!id) return;
  if (!noteWin || noteWin.isDestroyed() || noteWin.webContents.isLoadingMainFrame()) {
    noteFocusTaskId = id;
    return;
  }
  noteWin.webContents.send('note:focus', { taskId: id });
  noteFocusTaskId = null;
}

// 显示便签窗口，首次使用时创建。
function showNoteWindow(focus = true) {
  const openEpoch = pureModeEpoch;
  if (noteWin && !noteWin.isDestroyed()) {
    if (!noteState.visible) {
      noteState.visible = true;
      persistNote();
    }
    if (noteWin.isMinimized()) noteWin.restore();
    applyNoteWindow();
    if (focus) {
      noteWin.show();
      noteWin.focus();
    } else {
      noteWin.showInactive();
    }
    broadcastNote();
    trayMenu.update();
    return;
  }

  noteState.visible = true;
  persistNote();
  noteWin = createNoteWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
    bounds: noteWindowBounds(),
    alwaysOnTop: noteState.settings.alwaysOnTop,
  });
  const win = noteWin;

  win.webContents.on('did-finish-load', () => {
    if (win.isDestroyed()) return;
    applyNoteWindow();
    win.webContents.send('note:changed', noteSnapshot());
    if (noteFocusTaskId) {
      const taskId = noteFocusTaskId;
      noteFocusTaskId = null;
      win.webContents.send('note:focus', { taskId });
    }
  });

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    applyNoteWindow();
    // 加载期间刚好进入纯净模式：先保持隐藏，退出纯模式后再随自动窗口恢复。
    if (!(settings.pureMode === true && openEpoch !== pureModeEpoch)) {
      if (focus) {
        win.show();
        win.focus();
      } else {
        win.showInactive();
      }
    }
    broadcastNote();
    trayMenu.update();
  });

  win.on('moved', () => {
    if (win.isDestroyed() || noteBoundsLock) return;
    const bounds = win.getBounds();
    noteState.x = bounds.x;
    noteState.y = bounds.y;
    scheduleNoteSave();
  });

  win.on('closed', () => {
    if (noteClickTimer) {
      clearInterval(noteClickTimer);
      noteClickTimer = null;
    }
    noteIgnoreState = null;
    noteFocusTaskId = null;
    noteWin = null;
    if (!appQuitting) {
      noteState.visible = false;
      persistNote();
    }
    trayMenu.update();
    broadcastNote();
  });

  trayMenu.update();
}

// 关闭便签窗口并保留固定任务。
function closeNoteWindow() {
  if (!noteWin || noteWin.isDestroyed()) return;
  noteWin.close();
}

// 从便签打开的托盘或工作台动作统一走这里。
function openNoteWindow(focus = true) {
  showNoteWindow(focus);
}

// 切换便签的置顶、穿透或收起状态。
function setNoteSettings(patch) {
  noteState.settings = { ...noteState.settings, ...(patch || {}) };
  persistNote();
  applyNoteWindow();
  broadcastNote();
  trayMenu.update();
}

// 托盘里的鼠标穿透开关，便于穿透后恢复操作。
function toggleNoteClickThrough(value) {
  setNoteSettings({ clickThrough: Boolean(value) });
}

// 懒加载并复用设置面板窗口。
function ensurePanel() {
  if (panelWin && !panelWin.isDestroyed()) return;
  panelWin = createSettingsWindow({ preload: PRELOAD, indexPath: INDEX, icon: APP_ICON });
  panelLoaded = false;
  panelWin.webContents.once('did-finish-load', () => { panelLoaded = true; });
  if (!panelWin.webContents.isLoadingMainFrame()) panelLoaded = true;
  panelWin.on('closed', () => {
    panelWin = null;
    panelLoaded = false;
    panelClosingForAvoid = false;
    panelAvoidTimer = null;
    if (companion) companion.notePanel(false);
    if (shortcuts) shortcuts.setRecording(null);
    setBallExploded(false);
    if (reminders) reminders.wake();
    broadcastNoticeState();
  });
}

// 打开设置面板并同步小球展开状态。
async function openSettings() {
  const openEpoch = pureModeEpoch;
  cancelActiveNotice('cancelled');
  if (companion) companion.notePanel(true);
  ensurePanel();
  if (panelAvoidTimer) {
    clearTimeout(panelAvoidTimer);
    panelAvoidTimer = null;
    panelClosingForAvoid = false;
  }
  if (!panelLoaded) {
    await Promise.race([
      new Promise((resolve) => {
        if (panelLoaded) return resolve();
        if (!panelWin.webContents.isLoadingMainFrame()) return resolve();
        panelWin.webContents.once('did-finish-load', resolve);
      }),
      new Promise((resolve) => setTimeout(resolve, 250)),
    ]);
    panelLoaded = true;
  }

  // 设置窗口加载期间刚好进入纯净模式：不再显示，避免盖过纯模式状态。
  if (settings.pureMode === true && openEpoch !== pureModeEpoch) {
    if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) {
      panelWin.webContents.send('settings:leave');
      panelWin.hide();
    }
    setBallExploded(false);
    return;
  }

  const side = sideForPanel();
  if (panelWin.isVisible()) {
    panelWin.focus();
    panelWin.webContents.send('settings:enter', { side });
    setBallExploded(true);
    updateMessageWindow();
    return;
  }

  panelWin.setBounds(layout.panelBounds(displayForBall().workArea));
  panelWin.show();
  panelWin.focus();
  setBallExploded(true);
  updateMessageWindow();
  setTimeout(() => {
    if (panelWin && !panelWin.isDestroyed()) {
      panelWin.webContents.send('settings:enter', { side });
    }
  }, 60);
}

// 打开更新窗口；缺少更新模块时提示而不阻断应用。
function openUpdateWindow(auto = false) {
  // 纯净模式下自动更新只静默记录状态，不弹窗；退出纯模式后在恢复阶段重新调用这里弹出。
  // 如果更新窗口已经在纯模式里由用户手动打开并保持可见，就不再重复记录待恢复。
  if (settings.pureMode === true && auto) {
    const alreadyOpen = Boolean(updateWin && !updateWin.isDestroyed() && updateWin.isVisible());
    if (!alreadyOpen) updateHiddenByPureMode = true;
    return;
  }
  let createUpdateWindow;
  try {
    ({ createUpdateWindow } = require('./windows/update-window.cjs'));
  } catch (error) {
    dialog
      .showMessageBox({
        type: 'warning',
        title: '更新组件缺失',
        message: '当前版本缺少更新窗口模块。',
        detail: String((error && error.message) || error || ''),
        buttons: ['好'],
        noLink: true,
      })
      .catch(console.error);
    return;
  }
  if (updateWin && !updateWin.isDestroyed()) {
    updateHiddenByPureMode = false;
    if (!auto) {
      updateWin.show();
      updateWin.focus();
    } else if (!updateWin.isVisible()) {
      updateWin.showInactive();
    }
    if (updater) updateWin.webContents.send('update:state', updater.getState());
    return;
  }
  const openEpoch = pureModeEpoch;
  updateWin = createUpdateWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  updateWin.once('ready-to-show', () => {
    if (!updateWin || updateWin.isDestroyed()) return;
    // 加载期间进入纯模式：自动/手动窗口都先收起，等退出纯模式再恢复；纯模式内手动重开不受影响。
    if (settings.pureMode === true && openEpoch !== pureModeEpoch) {
      updateHiddenByPureMode = true;
      return;
    }
    updateHiddenByPureMode = false;
    if (auto) updateWin.showInactive();
    else {
      updateWin.show();
      updateWin.focus();
    }
    if (updater) updateWin.webContents.send('update:state', updater.getState());
  });
  updateWin.on('close', (event) => {
    if (appQuitting) return;
    event.preventDefault();
    updateWin.hide();
    const snapshot = updater ? updater.getState() : null;
    if (snapshot && snapshot.latest && snapshot.phase === 'available') {
      updateDeferredVersion = snapshot.latest.version;
    }
  });
  updateWin.on('closed', () => {
    updateWin = null;
  });
}

// 把更新状态广播给更新窗口与设置面板。
function broadcastUpdateState(state) {
  for (const win of [updateWin, panelWin]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('update:state', state);
    }
  }
  trayMenu.update();
}

// ---------------------------------------------------------------
// 纯净模式：隐藏全部自动窗口，仅保留托盘右键菜单作为入口
// ---------------------------------------------------------------

// 判断窗口能否作为开启纯模式时的「当前窗口」保留；菜单、自动浮层与选择器不算。
function pureModeKeepableWindow(win) {
  if (!win || win.isDestroyed() || win === trayMenu.window() || win === pinMenuWin || win === exePicker.getWindow()) return false;
  const transient = [ballWin, barWin, islandWin, forecastWin, nowPlayingWin, calendarBriefWin, islandWidgetWin, quickAddWin, islandMenuWin, noticeWin, messageWin];
  return !transient.includes(win);
}

// 隐藏除托盘菜单与保留的当前窗口外的全部可见窗口。
function hideAllWindowsForPureMode(keepWindow) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win || win.isDestroyed() || !win.isVisible() || win === trayMenu.window() || win === keepWindow) continue;
    if (win === updateWin) updateHiddenByPureMode = true;
    win.hide();
  }
}

// 立即收起避让条与避让状态；不能用 exitAvoid，否则会把悬浮球重新显示出来。
function resetAvoidForPureMode() {
  if (barTimer) clearInterval(barTimer);
  barTimer = null;
  resetBarShape();
  if (barWin && !barWin.isDestroyed()) barWin.hide();
  avoidActive = false; avoidClosing = false; savedBallBounds = null;
  barVisual = null; barEdge = null; currentKey = null; avoidPausedFor = null;
  expandNoticeActive = false;
  if (expandNoticeTimer) clearTimeout(expandNoticeTimer);
  expandNoticeTimer = null;
}

// 纯模式启用时立即结束活动通知；提醒服务等后台任务继续保留重试/延期状态。
function cancelNoticesForPureMode() {
  const primaryId = activeNotice && activeNotice.id;
  const secondaryId = activeNoticeSecondary && activeNoticeSecondary.id;
  stopNoticePoll();
  if (noticeWin && !noticeWin.isDestroyed()) noticeWin.hide();
  expandNoticeActive = false;
  if (expandNoticeTimer) clearTimeout(expandNoticeTimer);
  expandNoticeTimer = null;
  if (primaryId) finishActiveNotice(primaryId, 'pure-mode');
  if (secondaryId && activeNoticeSecondary && activeNoticeSecondary.id === secondaryId) finishActiveNotice(secondaryId, 'pure-mode');
}

// 退出纯模式：只恢复纯模式开启前本来会自动显示的窗口，手动窗口保持关闭。
function resumeAfterPureMode() {
  if (settings.pureMode === true) return;
  islandDragHidden = false; sideMenuOpen = false;
  if (ballWin && !ballWin.isDestroyed()) { ballWin.showInactive(); setInteractive(false); } else createBall();
  if (calendarStore && calendarDesktopSettings().visible) showCalendarDesktop();
  // 恢复上屏组件、快捷应用与按应用消息球。
  restoreWidgetScreens();
  if (noteState.visible) showNoteWindow(false);
  for (const pin of pins ? pins.list() : []) {
    if (pin.win && !pin.win.isDestroyed() && !pin.win.isVisible()) pin.win.showInactive();
  }
  if (updateHiddenByPureMode) { updateHiddenByPureMode = false; openUpdateWindow(true); }
  syncIsland(); updateMessageWindow();
  if (reminders) reminders.wake();
  raiseFloatingTopmost();
}

// 设置变化后统一处理纯模式的进入与退出；托盘与设置页共用。
function handlePureModeChange(previous, next, meta = {}) {
  const wasPure = previous && previous.pureMode === true;
  const isPure = next && next.pureMode === true;
  if (wasPure === isPure) return;
  if (isPure) {
    // 递增 epoch：加载期间被纯模式覆盖的自动窗口先不显示，退出纯模式后再恢复。
    pureModeEpoch += 1; updateHiddenByPureMode = false;
    // 进行中的截图属于临时覆盖层：取消它，并阻止截图收尾重新显示已隐藏的窗口。
    if (shotSession) { suppressShotRestore = true; cancelShot(); suppressShotRestore = false; }
    cancelNoticesForPureMode(); resetAvoidForPureMode(); hidePinMenu();
    const panelOpen = panelWin && !panelWin.isDestroyed() && panelWin.isVisible();
    const focused = BrowserWindow.getFocusedWindow();
    const keepWindow = meta.fromPanel && panelOpen ? panelWin
      : [focused, lastFocusedAppWindow].find((win) => pureModeKeepableWindow(win) && win.isVisible()) || null;
    if (keepWindow !== panelWin && panelOpen) {
      // 保留当前窗口；若它恰是设置面板，则由当前窗口规则决定，否则一起收起。
      panelWin.webContents.send('settings:leave'); setBallExploded(false);
      if (companion) companion.notePanel(false);
    }
    for (const pin of pins ? pins.list() : []) {
      if (pin.win !== keepWindow && pin.win && !pin.win.isDestroyed() && pin.win.isVisible()) pin.win.hide();
    }
    trayMenu.hide(); hideAllWindowsForPureMode(keepWindow);
    islandDragHidden = false; sideMenuOpen = false;
    syncIsland(); updateMessageWindow(); trayMenu.update();
    return;
  }
  suppressShotRestore = false;
  resumeAfterPureMode(); trayMenu.update();
}

// 从托盘切换纯模式并持久化，行为与设置页切换保持一致。
function togglePureMode() {
  const previous = settings;
  settings = store.set({ ...settings, pureMode: settings.pureMode !== true });
  store.save();
  if (translateBridge) translateBridge.onSettingsChanged(settings);
  handlePureModeChange(previous, settings, { fromPanel: false });
  broadcast(); trayMenu.update();
  return settings;
}

// 关于与卸载窗口的控制器；卸载窗口状态封装在模块里。
const systemWindows = createSystemWindows({
  app, dialog, nativeImage, ipcMain, preload: PRELOAD, indexPath: INDEX, icon: APP_ICON, iconPath: APP_ICON });

// 托盘菜单控制器：菜单窗口、托盘图标与动作分发都在模块内，这里只注入回调。
const trayMenu = createTrayMenuController({
  app,
  screen,
  Tray,
  nativeImage,
  createTrayMenuWindow,
  preload: PRELOAD, indexPath: INDEX, iconPath: APP_ICON,
  rootDir: path.resolve(__dirname, '..', '..'),
  windowWidth: TRAY_MENU_WIDTH, windowHeight: TRAY_MENU_HEIGHT, windowMargin: TRAY_MENU_MARGIN,
  getSettings: () => settings,
  isNoteOpen: noteVisible,
  getNoteClickThrough: () => Boolean(noteState.settings.clickThrough),
  getUpdaterState: () => (updater ? updater.getState() : null),
  getNetworkState: () => trayNetwork,
  actions: {
    workbench: openWorkbench,
    calendar: openCalendar,
    convert: openConvertWindow,
    'note-open': () => openNoteWindow(true),
    'note-through': () => toggleNoteClickThrough(!noteState.settings.clickThrough),
    'note-close': closeNoteWindow,
    settings: () => openSettings().catch(console.error),
    'pure-mode': togglePureMode,
    update: () => {
      openUpdateWindow(false);
      const snapshot = updater && updater.getState();
      if (snapshot && ['idle', 'up-to-date', 'error'].includes(snapshot.phase)) {
        updater.check({ manual: true }).catch(() => {});
      }
    },
    about: systemWindows.showAbout,
    quit: () => app.quit(),
  },
});

// 记录最近聚焦的普通窗口：开启纯净模式时用它保留「当前窗口」。
app.on('browser-window-focus', (_event, win) => {
  if (pureModeKeepableWindow(win)) lastFocusedAppWindow = win;
});

// 避让触发时收起设置面板。
function closePanelForAvoid() {
  if (!panelWin || panelWin.isDestroyed() || panelClosingForAvoid) return;
  panelClosingForAvoid = true;
  setBallExploded(false);
  panelWin.webContents.send('settings:leave');
  panelAvoidTimer = setTimeout(() => {
    panelAvoidTimer = null;
    panelClosingForAvoid = false;
    if (panelWin && !panelWin.isDestroyed()) panelWin.hide();
    syncIsland();
  }, 180);
}

// 规范化进程名，供避让范围匹配。
function normalizeProcess(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '');
}

// 将前台进程信息映射到内置避让应用 ID。
function appIdFor(info) {
  const name = normalizeProcess(info.name);
  const file = String(info.path || '').toLowerCase();
  if (name === 'chrome' || /(^|[\\/])chrome\.exe$/.test(file)) return 'chrome';
  if (name === 'msedge' || /(^|[\\/])msedge\.exe$/.test(file)) return 'edge';
  return null;
}

// 判断前台进程是否就是 miMoon 自身。
function isOwnProcess(info) {
  const name = normalizeProcess(info.name);
  const file = String(info.path || '').toLowerCase();
  return name === 'electron' || name === 'mimoon' || /(^|[\\/])mimoon\.exe$/.test(file);
}

// 判断前台应用是否命中当前避让范围。
function matchesAvoidScope(info) {
  if (isOwnProcess(info)) return false;
  if (settings.avoidAll) return true;
  const id = appIdFor(info);
  if (id && settings.avoidApps.includes(id)) return true;
  return settings.avoidCustom.includes(normalizeProcess(info.name));
}

// 用缓动动画移动窗口到目标边界。
function animateWindow(win, from, target, duration, onDone) {
  clearInterval(barTimer);
  const startedAt = Date.now();
  barTimer = setInterval(() => {
    if (!win || win.isDestroyed()) {
      clearInterval(barTimer);
      barTimer = null;
      return;
    }
    const t = Math.min(1, (Date.now() - startedAt) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const lerp = (a, b) => Math.round(a + (b - a) * eased);
    win.setBounds({
      x: lerp(from.x, target.x),
      y: lerp(from.y, target.y),
      width: lerp(from.width, target.width),
      height: lerp(from.height, target.height),
    });
    if (t >= 1) {
      clearInterval(barTimer);
      barTimer = null;
      if (onDone) onDone();
    }
  }, 16);
}

// 把避让条窗口的命中区域限制在可见胶囊内，透明留白不拦截鼠标。
function applyBarShape(visual) {
  if (!barWin || barWin.isDestroyed() || typeof barWin.setShape !== 'function') return;
  const width = Math.max(0, Math.round(visual.width));
  const height = Math.max(0, Math.round(visual.height));
  if (!width || !height) return;
  barWin.setShape([{ x: BAR_PADDING, y: BAR_PADDING, width, height }]);
}

// 清除避让条窗口的形状限制，避免折叠动画被裁切。
function resetBarShape() {
  if (!barWin || barWin.isDestroyed() || typeof barWin.setShape !== 'function') return;
  barWin.setShape([]);
}

// 进入贴边避让状态并显示避让条。
async function enterAvoid() {
  if (avoidActive || !ballWin || (panelWin && panelWin.isVisible())) return;
  cancelActiveNotice('cancelled');
  const display = displayForBall();
  savedBallBounds = ballWin.getBounds();
  const visual = layout.barBounds(
    savedBallBounds,
    display.workArea,
    settings.barMargin,
    settings.barLength,
    settings.barThickness
  );
  const target = layout.barWindowBounds(visual);
  const start = layout.barStart(savedBallBounds, display.workArea);
  barVisual = visual;
  barEdge = visual.edge;

  avoidActive = true;
  syncIsland();
  updateMessageWindow();
  try {
    await Promise.race([
      ensureBar(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('bar window timeout')), 3000)),
    ]);
  } catch (error) {
    console.error('bar window unavailable', error);
    avoidActive = false;
    savedBallBounds = null;
    syncIsland();
    return;
  }
  if (!avoidActive || !barWin) return;

  resetBarShape();
  barWin.setBounds(start);
  barWin.webContents.send('bar:enter', { color: settings.barColor });
  barWin.setIgnoreMouseEvents(false);
  barWin.showInactive();
  if (settings.noticeBarMode === 'bar') {
    ensureNoticeWindow().catch((error) => console.error('warm notice window failed', error));
  }
  ballWin.webContents.send('ball:avoid-enter');
  setTimeout(() => {
    if (avoidActive && ballWin && !ballWin.isDestroyed()) ballWin.hide();
  }, 190);
  animateWindow(barWin, start, target, 320, () => {
    if (avoidActive && barWin && !barWin.isDestroyed()) applyBarShape(visual);
  });
}

// 计算点距离最近的屏幕边缘。
function nearestEdge(point, workArea) {
  const distance = {
    top: Math.abs(point.y - workArea.y),
    bottom: Math.abs(workArea.y + workArea.height - point.y),
    left: Math.abs(point.x - workArea.x),
    right: Math.abs(workArea.x + workArea.width - point.x),
  };
  return Object.entries(distance).sort((a, b) => a[1] - b[1])[0][0];
}

// 通知避让条退出并延迟隐藏。
function hideBarAfterExit() {
  if (!barWin || barWin.isDestroyed()) return;
  barWin.webContents.send('bar:leave');
  setTimeout(() => {
    if (!avoidActive && barWin && !barWin.isDestroyed()) {
      resetBarShape();
      barWin.hide();
      barVisual = null;
    }
  }, 120);
}

// 从避让条位置恢复悬浮球。
function finishExit(fromBar, center) {
  clearInterval(barTimer);
  barTimer = null;
  if (fromBar && ballWin && !ballWin.isDestroyed()) {
    const display = screen.getDisplayNearestPoint(center);
    const workArea = display.workArea;
    const radius = settings.size / 2;
    const margin = settings.ballMargin;
    const edge = barEdge || nearestEdge(center, workArea);
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    let cx = center.x;
    let cy = center.y;

    if (edge === 'top') cy = workArea.y + margin + radius;
    if (edge === 'bottom') cy = workArea.y + workArea.height - margin - radius;
    if (edge === 'left') cx = workArea.x + margin + radius;
    if (edge === 'right') cx = workArea.x + workArea.width - margin - radius;
    cx = clamp(cx, workArea.x + margin + radius, workArea.x + workArea.width - margin - radius);
    cy = clamp(cy, workArea.y + margin + radius, workArea.y + workArea.height - margin - radius);

    const bounds = {
      x: Math.round(cx - HALF),
      y: Math.round(cy - HALF),
      width: WIN,
      height: WIN,
    };
    const startVisual = Math.min(24, settings.size);
    ballWin.setBounds(bounds);
    ballWin.showInactive();
    setInteractive(false);
    ballWin.webContents.send('ball:emerge', {
      offsetX: center.x - cx,
      offsetY: center.y - cy,
      scale: Math.min(1, startVisual / settings.size),
    });

    const matching = { top: 'top', left: 'left', right: 'right' }[edge];
    settings = store.set({
      ...settings,
      x: bounds.x,
      y: bounds.y,
      position: matching && settings.position === matching ? matching : 'free',
    });
    store.save();
    broadcast();
    hideBarAfterExit();
  } else {
    if (ballWin && !ballWin.isDestroyed()) {
      if (savedBallBounds) ballWin.setBounds(savedBallBounds);
      ballWin.showInactive();
      setInteractive(false);
      ballWin.webContents.send('ball:avoid-exit');
    }
    hideBarAfterExit();
  }

  avoidActive = false;
  avoidClosing = false;
  savedBallBounds = null;
  barEdge = null;
  syncIsland();
  updateMessageWindow();
  raiseFloatingTopmost();
  if (reminders) reminders.wake();
}

// 退出避让状态并恢复悬浮球。
function exitAvoid() {
  if (!avoidActive || avoidClosing) return;
  if (activeNotice && activeNotice.target === 'bar') {
    const id = activeNotice.id;
    if (noticeWin && !noticeWin.isDestroyed()) noticeWin.hide();
    stopNoticePoll();
    finishActiveNotice(id, 'cancelled');
  }
  const barVisible = barWin && !barWin.isDestroyed() && barWin.isVisible();

  if (!barVisible) {
    finishExit(false, null);
    return;
  }

  avoidClosing = true;
  const from = barWin.getBounds();
  const center = {
    x: from.x + from.width / 2,
    y: from.y + from.height / 2,
  };
  const startVisual = Math.min(24, settings.size);
  const foldSize = startVisual + BAR_PADDING * 2;
  const fold = {
    x: Math.round(center.x - foldSize / 2),
    y: Math.round(center.y - foldSize / 2),
    width: foldSize,
    height: foldSize,
  };
  barEdge = barEdge || nearestEdge(center, screen.getDisplayNearestPoint(center).workArea);
  resetBarShape();
  animateWindow(barWin, from, fold, 180, () => finishExit(true, center));
}

// 判断一个矩形是否覆盖目标区域。
function covers(rect, area) {
  if (!rect || !area) return false;
  const tolerance = 4;
  return Boolean(
    rect.x != null &&
    rect.y != null &&
    rect.width &&
    rect.height &&
    area.width &&
    area.height &&
    rect.x <= area.x + tolerance &&
    rect.y <= area.y + tolerance &&
    rect.x + rect.width >= area.x + area.width - tolerance &&
    rect.y + rect.height >= area.y + area.height - tolerance
  );
}

// 根据显示器信息选择对应屏幕。
function displayForMonitor(monitor) {
  if (!monitor || !monitor.width || !monitor.height) return null;
  const displays = screen.getAllDisplays();
  const close = (a, b, tolerance) =>
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance;

  const direct = displays.find((display) => close(display.bounds, monitor, 4));
  if (direct) return direct;

  const scaled = displays.find((display) => {
    const factor = display.scaleFactor || 1;
    if (factor === 1) return false;
    return close(
      {
        x: Math.round(display.bounds.x * factor),
        y: Math.round(display.bounds.y * factor),
        width: Math.round(display.bounds.width * factor),
        height: Math.round(display.bounds.height * factor),
      },
      monitor,
      8
    );
  });
  return scaled || screen.getDisplayMatching(monitor);
}

// 用户切到消息应用前台，视为已经查看过消息；短暂停留后清除该应用的消息球。
function scheduleMessageClearForForeground(info) {
  if (!messageService || !info || !settings.messageEnabled) return;
  const app = (settings.messageApps || []).find(
    (item) => item.enabled && messageApps.matchFlash(item, info)
  );
  if (!app) return;
  if (!messageService.getActive().some((item) => item.id === app.id)) return;
  clearTimeout(messageForegroundTimer);
  messageForegroundTimer = setTimeout(() => {
    messageForegroundTimer = 0;
    if (!messageService) return;
    if (!messageService.getActive().some((item) => item.id === app.id)) return;
    // 900ms 内已经切走的话，不把这次前台切换当作“已读”。
    if (!lastForeground || !messageApps.matchFlash(app, lastForeground)) return;
    messageService.remove(app.id);
    updateMessageWindow();
    sendMessageState();
  }, 900);
}

// 处理前台窗口变化并决定是否避让。
function onForeground(info) {
  if (!info) {
    // 读不到前台窗口（提权进程、无前台、切换瞬间）时按“没有前台”处理：
    // 避让只看最前聚焦的应用，不能让它停留在已经失去焦点的最大化/全屏窗口上。
    if (fullscreenActive) {
      fullscreenActive = false;
      if (reminders) reminders.wake();
      updateMessageWindow();
    }
    lastForeground = null;
    currentKey = null;
    avoidPausedFor = null;
    if (avoidActive) {
      if (settings.pureMode === true) resetAvoidForPureMode();
      else exitAvoid();
    }
    return;
  }
  const previous = lastForeground;
  lastForeground = info;
  if (!previous || previous.name !== info.name || previous.path !== info.path) {
    scheduleMessageClearForForeground(info);
  }
  // 截图覆盖层是 miMoon 自己的全屏窗口，期间不参与避让与全屏判定。
  if (shotSession) return;
  const fullscreen = Boolean(
    info &&
      !isOwnProcess(info) &&
      info.monitor &&
      info.bounds &&
      covers(info.bounds, info.monitor)
  );
  if (fullscreen !== fullscreenActive) {
    fullscreenActive = fullscreen;
    if (!fullscreen && reminders) reminders.wake();
    updateMessageWindow();
  }
  const name = normalizeProcess(info.name);
  const key = name || null;
  currentKey = key;
  const selected = matchesAvoidScope(info);
  const targetDisplay = displayForMonitor(info.monitor);
  const sameScreen = Boolean(
    targetDisplay &&
    ballWin &&
    targetDisplay.id === displayForBall().id
  );

  // 避让条只在该应用最大化或真正全屏（覆盖所在工作区/显示器）且位于小球所在屏幕时出现。
  // 普通大窗口、贴边分屏、画中画都不再触发，避免球在普通浏览时被过早收成小白条。
  const maximized = Boolean(
    info.bounds && info.workArea && covers(info.bounds, info.workArea)
  );
  const visual = Boolean(selected && sameScreen && (maximized || fullscreen));

  if (avoidPausedFor && avoidPausedFor !== key) avoidPausedFor = null;
  if (avoidPausedFor && avoidPausedFor === key && !visual) avoidPausedFor = null;

  const panelOpen = panelWin && !panelWin.isDestroyed() && panelWin.isVisible();
  const shouldAvoid = Boolean(
    settings.avoidEnabled &&
    visual &&
    !draggingBall &&
    avoidPausedFor !== key &&
    settings.pureMode !== true
  );

  // 纯净模式不参与避让、不收起面板、也不重新抬升浮窗。
  if (settings.pureMode === true) return;

  if (shouldAvoid && panelOpen) {
    closePanelForAvoid();
    return;
  }

  if (shouldAvoid) {
    if (!avoidActive) enterAvoid();
    return;
  }

  if (avoidActive) exitAvoid();
  // 前台是未避让的全屏应用时，Windows 会把它抬到置顶层并盖住球；这里把浮层重新抬回置顶层。
  if (fullscreen) raiseFloatingTopmost();
}

// 把球和灵动岛重新抬回置顶层。
// 窗口只在创建时设过一次 alwaysOnTop，之后前台全屏应用（多为置顶的无边框窗口）会盖住它们；
// 这里用 moveTop 在同层里再抬一次（球 focusable:false，不会抢焦点），全屏心跳约每 2s 重复执行。
function raiseFloatingTopmost() {
  if (avoidActive || avoidClosing) return;
  for (const win of [ballWin, islandWin]) {
    if (!win || win.isDestroyed() || !win.isVisible()) continue;
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
      win.moveTop();
    } catch (error) {
      console.error('[floating] 重申置顶失败', error);
    }
  }
}

// 向小球发送当前对齐状态。
function emitBallAlignment() {
  if (!ballWin || ballWin.isDestroyed()) return;
  const bounds = ballWin.getBounds();
  const centerX = bounds.x + HALF;
  const centerY = bounds.y + HALF;
  const display = screen.getDisplayNearestPoint({ x: centerX, y: centerY });
  const screenBounds = display.bounds;
  const radius = settings.size / 2;
  const xCentered = Math.abs(centerX - (screenBounds.x + screenBounds.width / 2)) <= 6;
  const yCentered = Math.abs(centerY - (screenBounds.y + screenBounds.height / 2)) <= 6;
  const nearSide =
    centerX <= screenBounds.x + radius + 24 ||
    centerX >= screenBounds.x + screenBounds.width - radius - 24;
  const island = lastIslandState.visible && islandWin && !islandWin.isDestroyed()
    ? islandWin.getBounds()
    : null;
  const menu = draggingBall ? null : layout.ballMenuPlacement(bounds, settings, display.workArea, island);
  ballWin.webContents.send('ball:align', { xCentered, yCentered, nearSide, menu });
}

// ---------------------------------------------------------------
// 通知：平面灵动岛窗口、方向、生命周期与小白条三档策略
// ---------------------------------------------------------------

// 把数值限制在区间内。
function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// 小球位置对应的分离方向优先级。
function preferredDirections(position) {
  if (position === 'left') return ['up', 'down', 'right', 'left'];
  if (position === 'right') return ['up', 'down', 'left', 'right'];
  if (position === 'top') return ['left', 'right', 'down', 'up'];
  return ['left', 'up', 'down', 'right'];
}

// 小球窗口内的通知布局参数。
function ballNoticeView() {
  const bounds = ballWin.getBounds();
  const workArea = displayForBall().workArea;
  return {
    mode: 'ball',
    stage: { width: WIN, height: WIN },
    visible: {
      left: workArea.x - bounds.x,
      top: workArea.y - bounds.y,
      right: workArea.x + workArea.width - bounds.x,
      bottom: workArea.y + workArea.height - bounds.y,
    },
    preferred: preferredDirections(settings.position),
  };
}

// 小白条副本的本地布局：窗口始终 300×300，白条在窗口内的位置由边决定。
function barNoticePlacement() {
  if (!barVisual) return null;
  const display = screen.getDisplayMatching(barVisual);
  const workArea = display.workArea;
  const edge = barEdge || 'top';
  const maxX = workArea.x + Math.max(0, workArea.width - WIN);
  const maxY = workArea.y + Math.max(0, workArea.height - WIN);
  let x;
  let y;
  if (edge === 'top' || edge === 'bottom') {
    x = clampNumber(barVisual.x + barVisual.width / 2 - WIN / 2, workArea.x, maxX);
  } else {
    x = edge === 'left' ? barVisual.x : barVisual.x + barVisual.width - WIN;
    x = clampNumber(x, workArea.x, maxX);
  }
  if (edge === 'top') {
    y = clampNumber(barVisual.y, workArea.y, maxY);
  } else if (edge === 'bottom') {
    y = clampNumber(barVisual.y + barVisual.height - WIN, workArea.y, maxY);
  } else {
    y = clampNumber(barVisual.y + barVisual.height / 2 - WIN / 2, workArea.y, maxY);
  }
  const bounds = {
    x: Math.round(x),
    y: Math.round(y),
    width: WIN,
    height: WIN,
  };
  return {
    bounds,
    view: {
      mode: 'bar',
      stage: { width: WIN, height: WIN },
      visible: {
        left: workArea.x - bounds.x,
        top: workArea.y - bounds.y,
        right: workArea.x + workArea.width - bounds.x,
        bottom: workArea.y + workArea.height - bounds.y,
      },
      bar: {
        edge,
        rect: {
          x: barVisual.x - bounds.x,
          y: barVisual.y - bounds.y,
          width: barVisual.width,
          height: barVisual.height,
        },
      },
    },
  };
}

// 懒加载通知窗口并等待渲染层挂载完成。
function ensureNoticeWindow() {
  if (noticeWin && !noticeWin.isDestroyed()) return noticeReady || Promise.resolve();
  noticeWin = createNoticeWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  noticeReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      noticeReadyResolve = null;
      resolve();
    };
    noticeReadyResolve = done;
    setTimeout(done, 3000);
  });
  noticeWin.on('closed', () => {
    if (activeNotice && activeNotice.target === 'bar') {
      const id = activeNotice.id;
      finishActiveNotice(id, 'cancelled');
    }
    noticeWin = null;
    noticeReady = null;
    noticeReadyResolve = null;
    stopNoticePoll();
  });
  return noticeReady;
}

// 通知窗口默认穿透；只有指针落在通知球上时才允许点击。
function startNoticePoll() {
  stopNoticePoll();
  noticeHitTimer = setInterval(() => {
    if (!noticeWin || noticeWin.isDestroyed()) return;
    if (!activeNotice || activeNotice.target !== 'bar') return;
    if (!noticeHitRect) return;
    const point = screen.getCursorScreenPoint();
    const rect = noticeHitRect;
    const inside =
      point.x >= rect.x &&
      point.x <= rect.x + rect.width &&
      point.y >= rect.y &&
      point.y <= rect.y + rect.height;
    if (inside === noticeInteractive) return;
    noticeInteractive = inside;
    noticeWin.setIgnoreMouseEvents(!inside, { forward: true });
  }, 80);
}

// 停止通知窗口的点击热区轮询并恢复整窗穿透。
function stopNoticePoll() {
  if (noticeHitTimer) {
    clearInterval(noticeHitTimer);
    noticeHitTimer = null;
  }
  noticeInteractive = false;
  if (noticeWin && !noticeWin.isDestroyed()) {
    try {
      noticeWin.setIgnoreMouseEvents(true, { forward: true });
    } catch (error) {
      console.error('reset notice mouse ignore failed', error);
    }
  }
}

// 标记一条通知正在显示，并设置兜底关闭定时器。
function beginActiveNotice(payload, target, flags = {}) {
  activeNotice = {
    id: payload.id,
    type: payload.type,
    target,
    expand: Boolean(flags.expand),
  };
  if (flags.expand) expandNoticeActive = true;
  clearTimeout(noticeSafetyTimer);
  const auto = Number(payload.autoDismissMs) || 0;
  // 默认不自动收回；保留 30 分钟兜底，避免渲染层异常导致通知永远占住队列。
  const limit = auto > 0 ? auto + 6000 : 30 * 60 * 1000;
  noticeSafetyTimer = setTimeout(() => {
    if (!activeNotice || activeNotice.id !== payload.id) return;
    hideNoticeById(payload.id, 'cancelled');
  }, limit);
  syncIsland();
}

// 第二条通知（从通知球1左侧再生成）先登记，稍后再发渲染层消息，
// 确保球1已经成形，脖子可以从它的边缘长出来。
function beginSecondaryNotice(payload) {
  activeNoticeSecondary = {
    id: payload.id,
    type: payload.type,
    target: 'ball',
    expand: false,
    shown: false,
    side: payload.noticeSide === 'right' ? 'right' : 'left',
  };
  clearTimeout(secondarySafetyTimer);
  const auto = Number(payload.autoDismissMs) || 0;
  const limit = auto > 0 ? auto + 6000 : 30 * 60 * 1000;
  secondarySafetyTimer = setTimeout(() => {
    if (!activeNoticeSecondary || activeNoticeSecondary.id !== payload.id) return;
    hideNoticeById(payload.id, 'cancelled');
  }, limit);
  syncIsland();
}

// 结束一条通知：隐藏小白条通知窗、回写提醒结果，必要时恢复避让。
function finishActiveNotice(id, reason) {
  const isPrimary = Boolean(activeNotice && activeNotice.id === id);
  const isSecondary = Boolean(activeNoticeSecondary && activeNoticeSecondary.id === id);
  if (!isPrimary && !isSecondary) return;
  const entry = isPrimary ? activeNotice : activeNoticeSecondary;
  const { target } = entry;
  if (isPrimary) {
    clearTimeout(noticeSafetyTimer);
    noticeSafetyTimer = null;
    clearTimeout(expandNoticeTimer);
    expandNoticeTimer = null;
    if (target === 'bar') {
      stopNoticePoll();
      if (noticeWin && !noticeWin.isDestroyed()) noticeWin.hide();
    }
    noticeHitRect = null;
    activeNotice = null;
    // 第一条在第二条还没出现前就结束：撤掉待显示的第二条，避免从空气里长球。
    if (activeNoticeSecondary && !activeNoticeSecondary.shown) {
      const pendingId = activeNoticeSecondary.id;
      clearTimeout(secondaryNoticeTimer);
      secondaryNoticeTimer = null;
      clearTimeout(secondarySafetyTimer);
      secondarySafetyTimer = null;
      activeNoticeSecondary = null;
      if (reminders) reminders.resolveNotice(pendingId, 'cancelled');
    }
  } else {
    clearTimeout(secondaryNoticeTimer);
    secondaryNoticeTimer = null;
    clearTimeout(secondarySafetyTimer);
    secondarySafetyTimer = null;
    activeNoticeSecondary = null;
  }
  if (reminders) reminders.resolveNotice(id, reason);
  broadcastNoticeState();
  if (!activeNotice && !activeNoticeSecondary && expandNoticeActive) {
    expandNoticeActive = false;
    resumeAvoidAfterExpand();
  }
  syncIsland();
}

// 只收起指定 id 的通知（兜底/单条超时用）。
function hideNoticeById(id, reason = 'cancelled') {
  const entry =
    (activeNotice && activeNotice.id === id && activeNotice) ||
    (activeNoticeSecondary && activeNoticeSecondary.id === id && activeNoticeSecondary) ||
    null;
  if (!entry) return;
  const win = entry.target === 'bar' ? noticeWin : ballWin;
  if (win && !win.isDestroyed()) {
    win.webContents.send('notice:hide', { id });
  }
  setTimeout(() => finishActiveNotice(id, reason), 900);
}

// 请求收起当前所有通知；渲染层会先播收回动画，再回传 closed。
function hideActiveNotice(reason = 'cancelled') {
  const entries = [activeNotice, activeNoticeSecondary].filter(Boolean);
  if (!entries.length) return;
  for (const entry of entries) {
    const win = entry.target === 'bar' ? noticeWin : ballWin;
    if (win && !win.isDestroyed()) {
      win.webContents.send('notice:hide', { id: entry.id });
    }
  }
  setTimeout(() => {
    for (const entry of entries) finishActiveNotice(entry.id, reason);
  }, 900);
}

// 打开设置、拖动小球、进入避让等操作时收起当前通知。
function cancelActiveNotice(reason = 'cancelled') {
  hideActiveNotice(reason);
}

// 把提醒进度广播给设置面板。
function broadcastNoticeState(state) {
  if (!panelWin || panelWin.isDestroyed() || !panelWin.isVisible()) return;
  const snapshot = state || (reminders ? reminders.snapshot() : null);
  if (!snapshot) return;
  panelWin.webContents.send('notice:state', snapshot);
}

// 强制展开模式结束后，重新判断是否回到小白条。
function resumeAvoidAfterExpand() {
  if (draggingBall) {
    avoidPausedFor = currentKey;
    return;
  }
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) {
    avoidPausedFor = currentKey;
    return;
  }
  avoidPausedFor = null;
  if (lastForeground) onForeground(lastForeground);
}

// 在小球窗口内显示通知。
function showBallNotice(payload) {
  if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) return false;
  beginActiveNotice(payload, 'ball');
  ballWin.webContents.send('notice:show', {
    ...payload,
    settings: { ...settings },
    view: ballNoticeView(),
  });
  return true;
}

// 在小白条内侧显示通知。
async function showBarNotice(payload) {
  if (settings.pureMode === true) return;
  const id = activeNotice && activeNotice.id;
  if (!id) return;
  await ensureNoticeWindow();
  if (!activeNotice || activeNotice.id !== id) return;
  if (!avoidActive || !barVisual || !barWin || barWin.isDestroyed() || !barWin.isVisible()) {
    hideActiveNotice('cancelled');
    return;
  }
  if (!noticeWin || noticeWin.isDestroyed()) {
    hideActiveNotice('cancelled');
    return;
  }
  const placement = barNoticePlacement();
  if (!placement) {
    hideActiveNotice('cancelled');
    return;
  }
  noticeHitRect = null;
  noticeInteractive = false;
  noticeWin.setBounds(placement.bounds);
  noticeWin.setIgnoreMouseEvents(true, { forward: true });
  noticeWin.showInactive();
  if (typeof noticeWin.moveTop === 'function') noticeWin.moveTop();
  noticeWin.webContents.send('notice:show', {
    ...payload,
    settings: { ...settings },
    view: placement.view,
  });
  startNoticePoll();
}

// 强行展开小球：先退出避让，等小球恢复后再从球边分离。
function showExpandNotice(payload) {
  if (!avoidActive || avoidClosing) return false;
  beginActiveNotice(payload, 'ball', { expand: true });
  avoidPausedFor = currentKey;
  exitAvoid();
  clearTimeout(expandNoticeTimer);
  expandNoticeTimer = setTimeout(() => {
    expandNoticeTimer = null;
    if (!activeNotice || activeNotice.id !== payload.id) return;
    if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) {
      hideActiveNotice('cancelled');
      return;
    }
    if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) {
      hideActiveNotice('cancelled');
      return;
    }
    ballWin.webContents.send('notice:show', {
      ...payload,
      settings: { ...settings },
      view: ballNoticeView(),
    });
  }, 640);
  return true;
}

// 第二条通知：通知球1已经在球窗口里，延迟到球1基本成形后，
// 再让通知球2从球1的左侧边缘以水滴动画长出来。
function showSecondaryNotice(payload) {
  if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) return false;
  if (!activeNotice || activeNotice.target !== 'ball' || activeNoticeSecondary) return false;
  beginSecondaryNotice(payload);
  clearTimeout(secondaryNoticeTimer);
  secondaryNoticeTimer = setTimeout(() => {
    secondaryNoticeTimer = null;
    if (!activeNoticeSecondary || activeNoticeSecondary.id !== payload.id) return;
    if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) {
      finishActiveNotice(payload.id, 'cancelled');
      return;
    }
    activeNoticeSecondary.shown = true;
    ballWin.webContents.send('notice:show-secondary', {
      ...payload,
      noticeSide: activeNoticeSecondary.side,
      settings: { ...settings },
      view: ballNoticeView(),
    });
  }, SECOND_NOTICE_DELAY_MS);
  return true;
}

// 提醒服务回调：根据当前状态决定在球上、小白条上还是延后显示。
function showNotice(payload) {
  // 纯净模式下提醒服务仍按计划触发，但主进程不显示任何通知。
  if (settings.pureMode === true) return false;
  if (!ballWin || ballWin.isDestroyed()) return false;
  if (!activeNotice && activeNoticeSecondary) return false;
  if (shotSession) return false;
  // 日程提醒（urgent）即使是全屏 / 专注也照常出现，避免错过会议。
  const urgent = Boolean(payload && payload.urgent);
  if (!urgent && settings.noticeQuietFullscreen && fullscreenActive) return false;
  // 专注期间不弹生理 / 天气 / 加班 / 关心；提醒服务会把这次延后，结束后再补。
  if (!urgent && settings.noticeQuietFocus !== false && focus && focus.isActive()) return false;
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) return false;
  if (draggingBall) return false;
  if (activeNotice) {
    if (activeNotice.target !== 'ball' || activeNoticeSecondary) return false;
    if (activeNotice.type === payload.type) return false;
    return showSecondaryNotice(payload);
  }

  if (avoidActive) {
    if (settings.noticeBarMode === 'silent') return false;
    if (settings.noticeBarMode === 'expand') return showExpandNotice(payload);
    if (!barVisual || !barWin || barWin.isDestroyed() || !barWin.isVisible()) return false;
    beginActiveNotice(payload, 'bar');
    showBarNotice(payload).catch((error) => {
      console.error('show bar notice failed', error);
      hideActiveNotice('cancelled');
    });
    return true;
  }

  return showBallNotice(payload);
}

// ---------------------------------------------------------------
// 消息：应用消息球窗口、监听状态与点击打开程序
// ---------------------------------------------------------------

// 扫描消息应用路径/图标；设置页和消息窗口共用同一份缓存。
async function scanMessageApps(force) {
  const now = Date.now();
  if (!force && messageAppsCacheAt && now - messageAppsCacheAt < 30000) {
    return messageAppsCache;
  }
  try {
    messageAppsCache = await messageApps.scan(settings);
    messageAppsCacheAt = Date.now();
  } catch (error) {
    console.error('scan message apps failed', error);
  }
  return messageAppsCache;
}

// 取一个应用的展示信息；缓存没有时退回设置里的配置。
function messageAppInfo(appId) {
  const cached = messageAppsCache.find((app) => app.id === appId);
  if (cached) return cached;
  const config = (settings.messageApps || []).find((app) => app.id === appId);
  if (!config) return null;
  return { ...config, running: false, icon: '' };
}

// 活动消息球的展示数据。
function messageAppPayload() {
  return messageActive.map((item) => {
    const app = messageAppInfo(item.id);
    return {
      id: item.id,
      name: (app && app.name) || '应用',
      icon: (app && app.icon) || '',
    };
  });
}

// 设置页需要的消息状态：监听状态 + 当前活动球。
function messageStateSnapshot() {
  return {
    status: messageService
      ? messageService.getStatus()
      : { ...messageStatus, enabledApps: 0, activeCount: 0 },
    active: messageAppPayload(),
  };
}

// 把消息状态推给设置面板。
function sendMessageState() {
  if (!panelWin || panelWin.isDestroyed() || !panelWin.isVisible()) return;
  panelWin.webContents.send('message:state', messageStateSnapshot());
}

// 消息球方向：贴左右侧边时向上，其他位置向左。
function messageDirection() {
  if (!ballWin || ballWin.isDestroyed()) return 'left';
  if (settings.position === 'left' || settings.position === 'right') return 'up';
  if (settings.position === 'free') {
    const bounds = ballWin.getBounds();
    const area = displayForBall().workArea;
    const radius = settings.size / 2;
    const centerX = bounds.x + HALF;
    if (
      centerX <= area.x + radius + 24 ||
      centerX >= area.x + area.width - radius - 24
    ) {
      return 'up';
    }
  }
  return 'left';
}

// 计算消息球窗口位置：有通知球时排在左/上一条通知球的外侧。
function messagePlacement() {
  const bounds = ballWin.getBounds();
  const ball = { x: bounds.x + HALF, y: bounds.y + HALF, r: settings.size / 2 };
  const direction = messageDirection();
  const orbs = [messageNoticeOrbs.primary, messageNoticeOrbs.secondary].filter(
    (orb) => orb && Number(orb.r) > 0
  );
  // 只把确实位于小球左侧/上方的通知球当作锚点；通知球因空间不足跑到下方/右侧时，
  // 消息球仍然贴着小球的左侧/上方，而不是反过来包住小球。
  const usable = orbs.filter((orb) =>
    direction === 'up'
      ? Number(orb.y) + Number(orb.r) <= ball.y - ball.r + 2
      : Number(orb.x) + Number(orb.r) <= ball.x - ball.r + 2
  );
  const anchor = messageLayout.pickAnchor(usable, ball, direction);
  const anchorGap = 8;
  // 有通知球时消息球挂在外侧通知球之外；向上排时小手在球两侧，也不会压住。
  // 只有直接贴小球左右排时才补上小手外缘。
  const handClearance =
    usable.length || direction === 'up'
      ? 0
      : ballHands.clearance(settings, anchorGap, ball.r);
  // 小手开启且消息球直接贴球时，再向外让 4px，避免最靠近小球的这条通知压住小手。
  // 有通知球做锚点或向上排时消息球在更外侧，不需要这 4px。
  const handBreath =
    !usable.length && direction !== 'up' && settings.handsEnabled ? 4 : 0;
  return messageLayout.placeRow({
    direction,
    ball,
    anchor,
    count: messageActive.length,
    size: settings.size,
    gap: 8,
    anchorGap: anchorGap + handClearance + handBreath,
    workArea: displayForBall().workArea,
  });
}

// 当前是否应该隐藏消息球。
function messageWindowBlocked() {
  if (!settings.messageEnabled) return true;
  if (settings.pureMode === true) return true;
  if (!ballWin || ballWin.isDestroyed() || !ballWin.isVisible()) return true;
  // 小白条/自动避让期间不显示消息球；退出避让后再恢复。
  if (avoidActive || draggingBall || shotSession) return true;
  if (systemLocked || systemSuspended) return true;
  if (settings.noticeQuietFullscreen && fullscreenActive) return true;
  if (panelWin && !panelWin.isDestroyed() && panelWin.isVisible()) return true;
  return false;
}

// 懒加载消息球窗口并等待渲染层挂载。
function ensureMessageWindow() {
  if (messageWin && !messageWin.isDestroyed()) return messageReady || Promise.resolve();
  messageWin = createMessageWindow({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
  });
  messageReady = new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    messageWin.webContents.once('did-finish-load', done);
    setTimeout(done, 3000);
  });
  messageWin.on('closed', () => {
    messageWin = null;
    messageReady = null;
    stopMessagePoll();
  });
  return messageReady;
}

// 停止消息球热区轮询并恢复整窗穿透。
function stopMessagePoll() {
  if (messageHitTimer) {
    clearInterval(messageHitTimer);
    messageHitTimer = null;
  }
  messageInteractive = false;
  if (messageWin && !messageWin.isDestroyed()) {
    try {
      messageWin.setIgnoreMouseEvents(true, { forward: true });
    } catch (error) {
      console.error('reset message mouse ignore failed', error);
    }
  }
}

// 指针落在消息球上时临时打开窗口交互，其他区域保持穿透。
function startMessagePoll() {
  stopMessagePoll();
  messageHitTimer = setInterval(() => {
    if (!messageWin || messageWin.isDestroyed() || !messageWin.isVisible()) return;
    if (!messageActive.length) return;
    const placement = messagePlacement();
    const point = screen.getCursorScreenPoint();
    // hitTest 按屏幕坐标计算球心；不要把 point 再减 placement，否则永远命中不到。
    const index = messageLayout.hitTest(point, placement, 3);
    const inside = index >= 0;
    if (inside === messageInteractive) return;
    messageInteractive = inside;
    messageWin.setIgnoreMouseEvents(!inside, { forward: true });
  }, 80);
}

// 收起消息球窗口并取消进行中的更新。
function hideMessageWindow() {
  messageUpdateSeq += 1;
  stopMessagePoll();
  if (messageWin && !messageWin.isDestroyed() && messageWin.isVisible()) {
    messageWin.hide();
  }
}

// 同步消息球窗口：数量、图标、方向、位置与主题。
async function updateMessageWindow() {
  const seq = ++messageUpdateSeq;
  messageActive = messageService ? messageService.getActive() : [];
  // 应用本来就在前台时收不到“前台切换”事件，这里在活动球变化时补一次“已读”判断。
  if (messageActive.length && lastForeground) {
    const foregroundApp = (settings.messageApps || []).find(
      (item) => item.enabled && messageApps.matchFlash(item, lastForeground)
    );
    if (foregroundApp && messageActive.some((item) => item.id === foregroundApp.id)) {
      scheduleMessageClearForForeground(lastForeground);
    }
  }
  if (!messageActive.length || messageWindowBlocked()) {
    hideMessageWindow();
    return;
  }
  await ensureMessageWindow();
  if (seq !== messageUpdateSeq) return;
  if (!messageWin || messageWin.isDestroyed()) return;

  await scanMessageApps(false);
  if (seq !== messageUpdateSeq) return;
  if (!messageActive.length || messageWindowBlocked()) {
    hideMessageWindow();
    return;
  }

  const placement = messagePlacement();
  const theme =
    settings.theme === 'dark' ||
    (settings.theme === 'system' && nativeTheme.shouldUseDarkColors)
      ? 'dark'
      : 'light';
  const pulse =
    messagePulse && Date.now() - messagePulse.at < 1600 ? { ...messagePulse } : null;
  if (!messageWin || messageWin.isDestroyed()) return;

  // 窗口比内容四周各多 PAD，给 hover 放大和阴影留空间；内容原点仍是 placement.x/y。
  const pad = messageLayout.MESSAGE_PAD;
  messageWin.setBounds({
    x: placement.x - pad,
    y: placement.y - pad,
    width: placement.width + pad * 2,
    height: placement.height + pad * 2,
  });
  messageWin.webContents.send('message:show', {
    apps: messageAppPayload(),
    direction: placement.direction,
    size: placement.size,
    gap: placement.gap,
    pad,
    settings: { ballColor: settings.ballColor, theme: settings.theme },
    theme,
    pulse,
  });
  messageWin.setIgnoreMouseEvents(true, { forward: true });
  if (!messageWin.isVisible()) messageWin.showInactive();
  if (typeof messageWin.moveTop === 'function') messageWin.moveTop();
  startMessagePoll();
}

// 点击消息球：打开/唤起程序，并清除该应用。
async function openMessageApp(appId) {
  const app = messageAppInfo(appId);
  if (messageService) messageService.remove(appId);
  updateMessageWindow();
  if (!app || !app.path) {
    notifyUser(`没有找到 ${app ? app.name : '该应用'} 的程序，请在设置里选择程序`);
    return;
  }
  const result = await messageApps.openApp(app);
  if (!result.ok) notifyUser(`无法打开 ${app.name}`);
}

// 忽略一条消息球，不打开程序。
function dismissMessageApp(appId) {
  if (messageService) messageService.remove(appId);
  updateMessageWindow();
}

// 注册主进程 IPC，并校验每个通道的发送方。
function registerIpc() {
  recording = require('./ipc/recording.cjs').registerRecording(ipcMain, {
    screenshot, captureEntryForSender, current: () => shotSession, foreground: () => lastForeground, shotSaveDir, recordingSaveDir, startShot, panel: () => panelWin,
  });
  require('./ipc/step-recorder.cjs').registerStepRecorder(ipcMain, {
    screenshot, renderPdf: convertPdf.renderPdf,
    captureEntryForSender, shotSaveDir, runtime: () => aiStore?.runtime(), client: () => aiClient,
  });
  shotHistory = require('./ipc/shot-history.cjs').registerShotHistory(ipcMain, {
    root: path.join(app.getPath('userData'), 'shot-history'),
    forgetLast: () => { shotLast = null; },
    limit: () => settings.shotHistoryLimit, panel: () => panelWin, pins: () => pins,
    screenshot, startShot, captureEntryForSender, cancelShot, shotSaveDir, notifyUser,
  });
  registerSettingsIpc(ipcMain, {
    senderIs,
    captureEntryForSender,
    getBallWindow: () => ballWin,
    getPanelWindow: () => panelWin,
    getNowPlayingWindow: () => nowPlayingWin,
    getSettings: () => settings,
    updateSettings: (patch) => {
      const previous = settings.shotHistoryLimit;
      settings = store.set({ ...settings, ...(patch || {}) });
      if (settings.shotHistoryLimit !== previous) shotHistory.trim();
      return settings;
    },
    handlePureModeChange,
    saveSettings: () => store.save(),
    sideForPanel,
    getTranslateBridge: () => translateBridge,
    placeBall,
    isAvoidActive: () => avoidActive,
    clearAvoidPaused: () => {
      avoidPausedFor = null;
    },
    exitAvoid,
    getBarWindow: () => barWin,
    broadcast,
    emitBallAlignment,
    syncIsland,
    syncWindowsHelper,
    getLyricsService: () => lyricsService,
    broadcastLyrics,
    syncMediaWatcher,
    syncNeteaseProgress,
    closeNowPlaying,
    isNowPlayingOpen: () => nowPlayingOpen,
    lyricsWindow,
    nowPlayingPayload,
    syncExplorerMenu,
    getShortcuts: () => shortcuts,
    getFileSearch: () => fileSearch,
    isFileSearchStarted: () => fileSearchStarted,
    getWeather: () => weather,
    getReminders: () => reminders,
    getActiveNotice: () => activeNotice,
    getActiveNoticeSecondary: () => activeNoticeSecondary,
    cancelActiveNotice,
    getMessageService: () => messageService,
    updateMessageWindow,
    scanMessageApps,
    sendMessageState,
    broadcastNoticeState,
    openSettings,
    setBallExploded,
    getCompanion: () => companion,
    getPickerWindow: () => exePicker.getWindow(),
    closeExePicker: exePicker.close,
    getAvoidPausedFor: () => avoidPausedFor,
    getLastForeground: () => lastForeground,
    onForeground,
  });

  registerAiIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => panelWin,
    getAiStore: () => aiStore,
    getAiClient: () => aiClient,
    aiPublicState,
  });

  registerAppIpc(ipcMain, {
    app, shell,
    senderIs,
    getPanelWindow: () => panelWin,
    workbenchForSender,
    getNetworkWindow: () => networkWin,
    externalLinkUrl,
  });

  registerWorkbenchIpc(ipcMain, {
    senderIs,
    getBallWindow: () => ballWin,
    getNoteWindow: () => noteWin,
    calendarForSender,
    workbenchForSender,
    quickAddForSender,
    getWorkbenchStore: () => workbenchStore,
    sanitizeWorkbenchState,
    afterWorkbenchSaved,
    openWorkbench,
    openWorkbenchQuickCreate,
    takePendingTaskId: () => {
      const taskId = pendingWorkbenchTaskId;
      pendingWorkbenchTaskId = null;
      return taskId;
    },
    takePendingQuickCreate: () => {
      const pending = pendingWorkbenchQuickCreate;
      pendingWorkbenchQuickCreate = false;
      return pending;
    },
    addTaskRecord,
    app,
    dialog,
  });

  registerSearchIpc(ipcMain, {
    senderIs,
    getCompanion: () => companion,
    getBallWindow: () => ballWin,
    getWorkbenchWindow: () => workbenchWin,
    getPanelWindow: () => panelWin,
    getSearchWindow: () => searchWin,
    toggleSearchWindow,
    hideSearchWindow,
    onSearchReady: () => {
      searchReady = true;
      if (searchShowPending) showSearchWindow();
    },
    ensureFileSearchStarted,
    markFileSearchUsed,
    getFileSearch: () => fileSearch,
    ensureAppSearch,
    quickAppIcon,
    getSettings: () => settings,
    defaultFileSearchRoots,
    openWorkbenchTaskFromSearch,
    runSearchAction,
    dialog,
  });

  registerConvertIpc(ipcMain, {
    senderIs,
    getBallWindow: () => ballWin,
    getPanelWindow: () => panelWin,
    getConvertWindow: () => convertWin,
    openConvertWindow,
    ensureConvertService,
    convertSettingsSnapshot,
    handleConvertState,
    getSettings: () => settings,
    saveSettings: (nextSettings) => {
      settings = store.set(nextSettings);
      store.save();
      broadcast();
    },
    dialog,
    shell,
    codecPending: convertCodecPending,
    onConvertReady: () => {
      convertReady = true;
      flushPendingConvertFiles();
    },
  });

  registerNetworkIpc(ipcMain, {
    senderIs, getNetworkWindow: () => networkWin, getPanelWindow: () => panelWin,
    getBallWindow: () => ballWin, getIslandWidgetWindow: () => islandWidgetWin,
    openNetworkWindow, getNetworkService: ensureNetworkService,
  });

  registerWidgetsIpc(ipcMain, {
    senderIs,
    widgetsForSender,
    widgetScreenForSender,
    widgetPluginHostForSender,
    systemForSender,
    getBallWindow: () => ballWin,
    getIslandWidgetWindow: () => islandWidgetWin,
    getWidgetStore: () => widgetStore,
    getSettings: () => settings,
    widgetSnapshot,
    currentSystemState,
    openWidgets,
    widgetDefinition,
    focusWidgetEntry,
    setFocusAutoIslanded: (value) => {
      focusAutoIslanded = value;
    },
    getFocus: () => focus,
    getNetworkGlance: () => networkGlance.summarize(networkService ? networkService.snapshot() : null),
    getOvertimeWatch: () => overtimeWatch,
    getWorkClock: () => workClock,
    broadcastIslandWidgets,
    broadcastWidgetsChanged,
    broadcastWidgetScreens,
    syncSystemMonitor,
    showWidgetScreen,
    hideWidgetScreen,
    widgetScreenWins,
    quickAppsWidget,
    getQuickAppsWindowId: () => quickAppsWinId,
    closeQuickAppsWindow,
    getIslandWidgetId: () => islandWidgetId,
    closeIslandWidget,
    getQuickAppsConfigId: () => quickAppsConfigId,
    getQuickAppsConfigWindow: () => quickAppsConfigWin,
  });

  // ---------------------------------------------------------------
  // 快捷应用：启动器窗口、设置窗口、应用搜索与应用打开
  // ---------------------------------------------------------------
  registerQuickAppsIpc(ipcMain, {
    senderIs,
    widgetsForSender,
    quickAppsForSender,
    quickAppsConfigForSender,
    getIslandWindow: () => islandWin,
    getIslandWidgetWindow: () => islandWidgetWin,
    getQuickAppsWindow: () => quickAppsWin,
    getQuickAppsConfigWindow: () => quickAppsConfigWin,
    getQuickAppsWindowId: () => quickAppsWinId,
    getQuickAppsConfigId: () => quickAppsConfigId,
    getWidgetStore: () => widgetStore,
    quickAppsWidget,
    quickAppsSnapshot,
    quickAppIcon,
    refreshQuickAppsIcons,
    searchQuickAppCatalog,
    openQuickAppsConfig,
    closeQuickAppsWindow,
    scheduleQuickAppsPersist,
    sendQuickAppsState,
    broadcastWidgetsChanged,
    broadcastIslandWidgets,
    broadcastWidgetScreens,
    quickAppsHeader: QUICK_APPS_HEADER,
    shell,
    messageApps,
    dialog,
  });

  registerWidgetPluginsIpc(ipcMain, {
    widgetsForSender,
    widgetScreenForSender,
    widgetPluginHostForSender,
    widgetScreenPayload,
    hideWidgetScreen,
    openWidgetPluginFolder,
    getWidgetPluginRegistry: () => widgetPluginRegistry,
    reloadWidgetPlugins,
    widgetSnapshot,
    createSampleWidgetPlugin,
    getWidgetStore: () => widgetStore,
    broadcastWidgetPluginData,
  });

  registerWidgetRepoIpc(ipcMain, {
    widgetsForSender,
    getWidgetRepoService: () => widgetRepoService,
    getWidgetsWindow: () => widgetsWin,
    getWidgetStore: () => widgetStore,
    broadcastWidgetsChanged,
    dialog,
    clipboard,
    exportWidgetDevKit,
    widgetDevPrompt,
  });

  registerCalendarIpc(ipcMain, {
    senderIs,
    widgetsForSender,
    getBallWindow: () => ballWin,
    getIslandWindow: () => islandWin,
    getCalendarBriefWindow: () => calendarBriefWin,
    getCalendarDesktopWindow: () => calendarDesktopWin,
    calendarForSender,
    calendarDesktopForSender,
    openCalendar,
    calendarSnapshot,
    calendarBriefPayload,
    closeCalendarBrief,
    getCalendarStore: () => calendarStore,
    broadcastCalendarDesktopData,
    refreshCalendarBrief,
    updateIslandSchedule,
    onCalendarReady: () => {
      calendarRendererReady = true;
      deliverPendingCalendarDay();
    },
    toggleCalendarDesktop,
    calendarDesktopSettings,
    calendarDesktopVisible,
    saveCalendarDesktop,
    applyCalendarDesktopClickThrough,
    hideCalendarDesktop,
  });

  registerNoteIpc(ipcMain, {
    senderIs,
    noteForSender,
    workbenchForSender,
    getWorkbenchWindow: () => workbenchWin,
    getNoteWindow: () => noteWin,
    getWorkbenchStore: () => workbenchStore,
    getNoteState: () => noteState,
    setNoteState: (next) => {
      noteState = next;
    },
    pruneNotePins,
    noteSnapshot,
    broadcastNote,
    persistNote,
    applyNoteWindow,
    showNoteWindow,
    focusNoteTask,
    toNoteTask,
    applyTaskStatus,
    applySubtaskStatus,
    createQuickTask,
    taskPatch,
    maxPinned: MAX_PINNED,
    openNoteWindow,
    closeNoteWindow,
    openWorkbench,
    deliverPendingWorkbenchTask,
    setPendingTaskId: (taskId) => {
      pendingWorkbenchTaskId = taskId;
    },
  });

  registerTrayMenuIpc(ipcMain, {
    trayMenuForSender: trayMenu.forSender,
    trayMenuState: trayMenu.state,
    runTrayMenuAction: trayMenu.runAction,
    hideTrayMenu: trayMenu.hide,
    getNetworkService: ensureNetworkService,
    openNetworkWindow,
  });

  registerBallIpc(ipcMain, {
    senderIs,
    getBallWindow: () => ballWin,
    getPanelWindow: () => panelWin,
    getBarWindow: () => barWin,
    getSettings: () => settings,
    setInteractive,
    getMediaState: () => mediaState,
    getMediaStatus: () => mediaStatus,
    getDraggingBall: () => draggingBall,
    setSideMenuOpen: (value) => {
      if (value === sideMenuOpen) return;
      sideMenuOpen = value;
      syncIsland();
    },
    getDragStart: () => dragStart,
    setDragStart: (value) => {
      dragStart = value;
    },
    setDraggingBall: (value) => {
      draggingBall = value;
    },
    setIslandDragHidden: (value) => {
      islandDragHidden = value;
    },
    stopBallThrow,
    startBallThrow,
    snapAfterDrag,
    cancelActiveNotice,
    hideMessageWindow,
    syncIsland,
    emitBallAlignment,
    updateMessageWindow,
    wakeReminders: () => {
      if (reminders) reminders.wake();
    },
    clearAvoidPaused: () => {
      avoidPausedFor = null;
    },
    pauseAvoidForCurrent: () => {
      avoidPausedFor = currentKey;
    },
    exitAvoid,
    openTrayMenu: trayMenu.open,
  });

  registerLyricsIpc(ipcMain, {
    senderIs,
    getIslandWindow: () => islandWin,
    getPanelWindow: () => panelWin,
    getNowPlayingWindow: () => nowPlayingWin,
    getLyricsService: () => lyricsService,
    lyricsPayload,
    nowPlayingPayload,
    closeNowPlaying,
    toggleNowPlaying,
    openLyricsMenu,
    getSettings: () => settings,
    setSettings: (nextSettings) => {
      settings = store.set(nextSettings);
      return settings;
    },
    commitSettings: () => {
      store.save();
      broadcast();
    },
    markNowPlayingMoved: () => {
      nowPlayingMovedAt = Date.now();
    },
    setNowPlayingManual: (value) => {
      nowPlayingManual = value;
    },
    setNowPlayingDialogOpen: (open) => {
      nowPlayingDialogOpen = open;
    },
    saveNowPlayingPosition,
    dialog,
    getMediaSource: () => mediaState.source,
    toggleMediaPlayback: (source) => toggleMediaPlayback(source, mediaState.playing),
    controlMediaPlayback: (source, action) => controlMediaPlayback(source, action, mediaState.playing),
  });

  registerIslandIpc(ipcMain, {
    senderIs,
    quickAddForSender,
    getIslandWindow: () => islandWin,
    getIslandMenuWindow: () => islandMenuWin,
    getIslandWidgetWindow: () => islandWidgetWin,
    getSettings: () => settings,
    getWeather: () => weather,
    getLastWeatherState: () => lastWeatherState,
    toggleSalaryVisibility,
    getIslandMeasuredWidth: () => islandMeasuredWidth,
    setIslandMeasuredWidth: (value) => {
      islandMeasuredWidth = value;
    },
    getIslandSpeech: () => islandSpeech,
    getIslandSchedule: () => islandSchedule,
    getIslandMenuKind: () => islandMenuKind,
    getIslandMenuWidgetId: () => islandMenuWidgetId,
    getFocus: () => focus,
    islandStateSnapshot,
    islandWidgetList,
    focusSnapshot,
    currentSystemState,
    lyricsPayload,
    quickAddPayload,
    islandMenuPayload,
    islandWidgetPayload,
    setIslandInteractive,
    toggleForecast,
    toggleCalendarBrief,
    toggleIslandWidget,
    clearIslandSpeech,
    toggleQuickAdd,
    closeQuickAdd,
    showSearchWindow,
    focusWidgetEntry,
    autoFocusIsland,
    broadcastFocusState,
    getCompanion: () => companion,
    addTaskRecord,
    sayIsland,
    openIslandWidgetMenu,
    closeIslandWidgetMenu,
    openNowPlaying,
    disableLyricsFromIsland,
    openIslandWidget,
    removeIslandWidget,
    closeIslandWidget,
    syncIsland,
  });

  registerFocusIpc(ipcMain, {
    focusForSender,
    getFocus: () => focus,
    focusSnapshot,
    focusWidgetEntry,
    autoFocusIsland,
    broadcastFocusState,
    getCompanion: () => companion,
  });

  registerWeatherIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => panelWin,
    getIslandWindow: () => islandWin,
    getForecastWindow: () => forecastWin,
    forecastPayload,
    closeForecast,
    getSettings: () => settings,
    saveSettings: (nextSettings) => {
      settings = store.set(nextSettings);
      store.save();
      broadcast();
      syncIsland();
      if (weather) weather.update();
    },
    getWeather: () => weather,
    getLastWeatherState: () => lastWeatherState,
  });

  registerNoticeIpc(ipcMain, {
    senderIs,
    getNoticeWindow: () => noticeWin,
    getBallWindow: () => ballWin,
    getPanelWindow: () => panelWin,
    onNoticeReady: () => {
      if (noticeReadyResolve) noticeReadyResolve();
    },
    getActiveNotice: () => activeNotice,
    setNoticeHitRect: (rect) => {
      noticeHitRect = rect;
    },
    clampNumber,
    finishActiveNotice,
    getReminders: () => reminders,
  });

  registerMessageIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => panelWin,
    getMessageWindow: () => messageWin,
    getBallWindow: () => ballWin,
    getPickerWindow: () => exePicker.getWindow(),
    getMessageService: () => messageService,
    getMessageAppsCache: () => messageAppsCache,
    messageStateSnapshot,
    updateMessageWindow,
    sendMessageState,
    scanMessageApps,
    getSettings: () => settings,
    updateSettings: (nextSettings) => {
      settings = store.set(nextSettings);
      store.save();
      broadcast();
      return settings;
    },
    messageApps,
    openExePicker: exePicker.open,
    closeExePicker: exePicker.close,
    sendPickerState: exePicker.sendState,
    reloadPicker: exePicker.reload,
    openMessageApp,
    dismissMessageApp,
    dialog,
    clampNumber,
    setMessageNoticeOrbs: (next) => {
      messageNoticeOrbs = next;
    },
  });

  registerShotIpc(ipcMain, {
    senderIs,
    getCompanion: () => (ballWin && !ballWin.isDestroyed() && ballWin.isVisible() ? companion : null),
    getPanelWindow: () => panelWin,
    getShortcuts: () => shortcuts,
    shotSaveDir,
    recordingSaveDir,
    startShot,
    pinFromClipboard,
    dialog,
    shell,
    screenshot,
    aiPublicState,
    getShotSession: () => shotSession,
    getSettings: () => settings,
    getOcrBusy: () => ocrBusy,
    setOcrBusy: (value) => {
      ocrBusy = value;
    },
    ocrService,
    abortOcr: () => {
      if (ocr) ocr.abortAll();
    },
    getAiStore: () => aiStore,
    getAiClient: () => aiClient,
    shotAgent,
    shotAgentContext,
    resizeImageDataUrl,
    captureEntryForSender,
    captureShotRegion,
    showShotOverlay,
    finishShot,
    sanitizeShotAnchor,
    resolveShotAgentAction,
    applyShotAgentAction,
    cancelShot,
  });

  registerPinIpc(ipcMain, {
    pinForSender,
    getPins: () => pins,
    getPinDrag: () => pinDrag,
    setPinDrag: (value) => {
      pinDrag = value;
    },
    clampPinDrag,
    openPinMenu,
    pinMenuForSender,
    runPinMenuAction,
    hidePinMenu,
  });

  registerUpdateIpc(ipcMain, {
    senderIs,
    getPanelWindow: () => panelWin,
    getUpdateWindow: () => updateWin,
    getUpdater: () => updater,
    setDeferredVersion: (version) => {
      updateDeferredVersion = version;
    },
    openUpdateWindow,
    shell,
    updaterConfig,
    runtimePaths,
  });
}

// 启动模式必须在获取单实例锁之前判定：安装模式要绕过锁，
// 否则安装完成后启动的新实例会被安装器占用的锁挡住。
const startup = resolveStartupMode({
  argv: process.argv,
  isPackaged: app.isPackaged,
  exePath: process.execPath,
});

if (startup.mode === 'setup' || startup.mode === 'setup-preview') {
  require('./modes/setup.cjs').start({
    preload: PRELOAD,
    indexPath: INDEX,
    icon: APP_ICON,
    startup,
  });
} else {

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', (event, argv) => {
    const args = Array.isArray(argv) ? argv : [];
    if (args.includes('--quit')) {
      app.quit();
      return;
    }
    if (args.includes('--uninstall')) {
      systemWindows.openUninstallWindow();
      return;
    }
    // Explorer「用 miMoon 转换」多选时每个文件会启动一次进程，这里合并后交给现有窗口。
    const convertPaths = extractConvertPaths(args);
    if (convertPaths.length) {
      enqueueConvertPaths(convertPaths, true);
      return;
    }
    // 纯净模式下再次启动应用不应弹出或唤醒悬浮球；--convert 等显式参数仍然生效。
    if (settings.pureMode === true) return;
    if (avoidActive) {
      avoidPausedFor = currentKey;
      exitAvoid();
      return;
    }
    if (ballWin) {
      ballWin.showInactive();
      setInteractive(false);
    }
  });

  app.whenReady().then(() => {
    app.setName('miMoon');
    // 任务栏图标/分组由开始菜单里同 AUMID 的快捷方式决定；
    // 开发态也使用同一 AUMID，避免 Windows 退回 electron.exe 的默认原子图标。
    app.setAppUserModelId('com.xingxi.mimoon');
    // 开发态：补建带应用图标的开始菜单快捷方式，清掉抢占 AUMID 却没有图标的旧快捷方式
    // （例如 `Electron.lnk`），否则任务栏按钮会画成 Electron 的原子图标。
    if (process.platform === 'win32' && !app.isPackaged) {
      const taskbar = ensureDevTaskbarShortcut({
        app,
        shell,
        rootDir: path.resolve(__dirname, '..', '..'),
        iconPath: APP_ICON,
      });
      if (taskbar.removed.length || taskbar.error) {
        console.log('taskbar identity repaired', taskbar);
      }
    }
    app.setPath('userData', DEV_USER_DATA || path.join(app.getPath('appData'), 'mimoon'));
    // 兜底清理格式转换可能残留的临时 HTML（异常退出时产生）。
    convertPdf.cleanupStaleWorkFiles();

    if (startup.mode === 'uninstall') {
      require('./modes/uninstall.cjs').start({
        preload: PRELOAD,
        indexPath: INDEX,
        icon: APP_ICON,
        startup,
      });
      return;
    }

    const appDatabase = path.join(app.getPath('userData'), 'mimoon.db');
    appDb = openAppDatabase(appDatabase);
    if (!appDb.ok) {
      console.error('open app database failed', appDb.error);
    } else {
      const integrity = appDb.checkIntegrity('quick');
      if (!integrity.ok) {
        console.error('app database integrity check failed', integrity.messages);
      }
    }
    store = createSettingsStore(
      appDb,
      path.join(app.getPath('userData'), 'settings.json')
    );
    settings = store.load();
    // 首次启动写入默认搜索范围；用户主动清空后不再自动恢复。
    if (!settings.fileSearchRootsReady) {
      settings = store.set({
        ...settings,
        fileSearchRoots: defaultFileSearchRoots(),
        fileSearchRootsReady: true,
      });
      store.save();
    }
    syncExplorerMenu(settings.explorerConvert !== false);
    workbenchStore = createWorkbenchStore(
      appDb,
      path.join(app.getPath('userData'), 'workbench.json'),
      path.join(app.getPath('userData'), 'workbench.db')
    );
    workbenchStore.load();
    // 小组件插件：先扫描用户目录，再让存储层带着插件定义读旧数据。
    widgetPluginRegistry = createWidgetPluginRegistry({
      root: path.join(app.getPath('userData'), 'widget-plugins'),
      builtinTypes: BUILTIN_WIDGETS.map((widget) => widget.type),
    });
    widgetPluginRegistry.load();
    widgetStore = createWidgetStore(appDb, {
      definitions: allWidgetDefinitions(),
    });
    widgetStore.load();
    // 在线组件仓库：安装记录与个人库配置单独存表，启动时不联网。
    widgetRepoStore = createWidgetRepoStore(appDb);
    widgetRepoService = createWidgetRepositoryService({
      registry: widgetPluginRegistry,
      store: widgetRepoStore,
      codec: createSecretCodec(safeStorage),
      root: widgetPluginRegistry.root,
      stagingRoot: path.join(app.getPath('userData'), 'widget-plugin-staging'),
      previewRoot: path.join(app.getPath('userData'), 'widget-plugin-preview'),
      cacheFile: path.join(app.getPath('userData'), 'widget-repo-cache.json'),
      builtinTypes: BUILTIN_WIDGETS.map((widget) => widget.type),
      reloadPlugins: () => reloadWidgetPlugins(),
      fetchImpl: (url, init) => fetch(url, init),
      onProgress: (payload) => sendWidgetRepoProgress(payload),
      onState: (snapshot) => broadcastWidgetRepoState(snapshot),
    });
    widgetRepoService.cleanup();
    // 自定义协议只在此后注册；插件 iframe 都在窗口加载之后才出现。
    protocol.handle(
      'mimoon-plugin',
      createPluginProtocolHandler({
        registry: widgetPluginRegistry,
        previewRegistry: widgetRepoService,
        bridgeFile: path.join(__dirname, '..', 'assets', 'widget-plugin-runtime', 'bridge.js'),
      })
    );
    // 保存插件文件后自动重扫；监听失败也不影响手动「重新扫描」。
    widgetPluginRegistry.watch(() => {
      applyWidgetPluginRegistry();
    });
    calendarStore = createCalendarStore(appDb);
    calendarStore.load();
    aiStore = createAiStore(appDb, {
      codec: createSecretCodec(safeStorage),
    });
    aiStore.load();
    aiClient = createAiClient({
      fetchImpl: (url, init) => net.fetch(url, init),
    });
    noteStore = createNoteStore(appDb);
    noteState = sanitizeNoteState(noteStore.load());
    waterStore = createWaterStore(appDb);
    // 专注钟与陪伴：数据仍在同一个 mimoon.db，服务只通过回调碰窗口。
    focusStore = createFocusStore(appDb);
    focus = createFocusService({
      store: focusStore,
      onState: () => broadcastFocusState(),
      onEnd: (summary) => handleFocusEnd(summary),
    });
    focus.restore();
    companion = createCompanion({
      getSettings: () => settings,
      emit: (event, payload) => sendBallEmotion(event, payload),
      speak: (text, options) => sayIsland(text, options),
    });
    // 关心预算：情绪 / 时间层关心 + 日程提前 15 分钟提醒。
    careStore = createCareStore(appDb);
    care = createCareService({
      store: careStore,
      getSettings: () => settings,
      getBoard: () => (workbenchStore ? workbenchStore.get() : null),
      getCalendar: () => (calendarStore ? calendarStore.get() : null),
      getIdleSeconds: () => powerMonitor.getSystemIdleTime(),
      isFocus: () => Boolean(focus && focus.isActive()),
      isFullscreen: () => Boolean(fullscreenActive),
      isLocked: () => systemLocked || systemSuspended,
      isMeeting: () => isMeetingForeground(lastForeground),
      showNotice: (payload) => showNotice(payload),
    });
    // 系统监控：只在看板存在该组件时按秒采样。
    systemMonitor = createSystemMonitor();
    // 歌词缓存与在线匹配：只在用户开启歌词后请求 LRCLIB；本地缓存始终可用。
    lyricsStore = createLyricsStore(appDb);
    lyricsService = createLyricsService({
      store: lyricsStore,
      provider: createLyricsProvider({
        fetchImpl: (url, init) => net.fetch(url, init),
      }),
      getSettings: () => settings,
      onState: (state, meta) => broadcastLyrics(state, meta),
    });
    pruneNotePins();
    registerIpc();
    createBall();
    // 听歌状态监听：小球舞动或歌词开启时启动；歌词关闭时只读播放状态。
    syncMediaWatcher();
    // 网易云进度兜底：只在歌词开启时读本机播放日志。
    syncNeteaseProgress();
    createIsland();
    // 避让条不在启动时创建：第一次进入贴边避让时由 ensureBar() 拉起。
    trayMenu.create();

    // 开屏：等小球挂载完再打招呼，并先算一遍逾期（沉默地立起琥珀棱边）。
    setTimeout(() => {
      if (companion) companion.greet();
      refreshOverdue();
    }, 1800);
    // 逾期每分钟不需要重算；任务变化时另有即时扫描，这里只兜底跨天。
    overdueTimer = setInterval(() => refreshOverdue(), 10 * 60 * 1000);
    startIdleWatch();
    // 关心预算每分钟检查一次；启动 10 秒后先跑一次，让“今天到期”等关心不用等满一分钟。
    if (care) {
      care.start();
      setTimeout(() => {
        if (care) care.check();
      }, 10000);
    }
    // 系统监控组件在启动时已存在的话，启动 5 秒周期采样。
    syncSystemMonitor();
    // 日程芯片：启动时算一次，之后每分钟滚动到下一条。
    updateIslandSchedule();
    scheduleTimer = setInterval(() => updateIslandSchedule(), 60 * 1000);

    // 本地文件搜索：这里只装配服务，索引等真正要用时由 ensureFileSearchStarted() 建，
    // 避免每次开机都扫描目录、常驻索引与目录 watch。
    fileSearch = createFileSearch({
      cachePath: path.join(app.getPath('userData'), 'file-search-index.v8.gz'),
      getRoots: () => settings.fileSearchRoots,
      getBoard: () => (workbenchStore ? workbenchStore.get() : null),
      openPath: (target) => shell.openPath(target),
      revealPath: (target) => shell.showItemInFolder(target),
      onStatus: (status) => {
        if (searchWin && !searchWin.isDestroyed()) {
          searchWin.webContents.send('search:status', status);
        }
        if (panelWin && !panelWin.isDestroyed()) {
          panelWin.webContents.send('search:status', status);
        }
      },
    });

    // 定期检查空闲索引，释放时保留磁盘快照。
    fileSearchIdleTimer = setInterval(() => {
      releaseIdleFileSearch().catch((error) =>
        console.error('release file search failed', error)
      );
    }, FILE_SEARCH_IDLE_CHECK_MS);

    // 上次退出时桌面小窗是开着的，就继续显示；纯净模式下保留记录，退出纯模式时再恢复。
    if (
      settings.pureMode !== true &&
      calendarStore &&
      calendarStore.get().settings.desktop.visible
    ) {
      showCalendarDesktop();
    }

    // 截图与贴图：快捷键、鼠标侧键、贴图窗口管理。
    try {
      shortcuts = createShortcutService({
        getSettings: () => settings,
        onAction: (action) => {
          if (action === 'shot') triggerShot();
          else if (action === 'pin') triggerPin();
          else if (action === 'search') toggleSearchWindow();
          else if (action === 'recording') triggerShot({ mode: 'video' });
          else recording?.command(action === 'recordingPause' ? 'toggle' : 'stop');
        },
        onMouseCaptured: (button, action) => {
          if (panelWin && !panelWin.isDestroyed()) {
            panelWin.webContents.send('shot:mouse-capture', { button, action });
          }
        },
        onStatus: (status) => {
          if (panelWin && !panelWin.isDestroyed()) {
            panelWin.webContents.send('shot:status', status);
          }
        },
        isBusy: (action) => Boolean(shotSession) && !['pin', 'recordingPause', 'recordingStop'].includes(action),
      });
      shortcuts.apply();

      pins = createPinManager({
        createPinWindow,
        preload: PRELOAD,
        indexPath: INDEX,
        icon: APP_ICON,
        picturesPath: shotPicturesPath,
        onNotify: notifyUser,
      });
    } catch (error) {
      // 快捷键注册失败不应影响主体功能，截图入口会显示为未生效。
      console.error('init screenshot shortcuts failed', error);
    }

    startGazeTracking();

    // 天气：主进程请求与缓存，只把城市/坐标发给 Open-Meteo 和 IP 定位源。
    weather = createWeatherService({
      fetchImpl: (url, init) => net.fetch(url, init),
      getSettings: () => settings,
      onState: (state) => broadcastWeather(state),
      onCare: (info) => showWeatherCare(info),
    });
    weather.start();

    reminders = createReminderService({
      getSettings: () => settings,
      waterStore,
      onNotice: (payload) => showNotice(payload),
      onState: (state) => broadcastNoticeState(state),
      getIdleSeconds: () => powerMonitor.getSystemIdleTime(),
    });
    reminders.start();

    // 消息：任务栏闪动 + 系统通知 → 应用消息球。启动后预扫描图标，避免首条消息等待。
    messageService = createMessageService({
      getSettings: () => settings,
      // 消息监听使用独立的 ShellHook 进程，避免合并宿主的后台线程漏掉 HSHELL_FLASH。
      onActive: (active) => {
        messageActive = active;
        updateMessageWindow();
        sendMessageState();
      },
      onStatus: (status) => {
        messageStatus = status;
        sendMessageState();
      },
      onEvent: (event) => {
        if (event && event.kind === 'repeat') {
          messagePulse = { appId: event.appId, at: Date.now() };
        }
        updateMessageWindow();
      },
    });
    messageService.start();
    scanMessageApps(true)
      .then(() => updateMessageWindow())
      .catch(() => {});

    screen.on('display-metrics-changed', () => updateMessageWindow());
    screen.on('display-removed', () => updateMessageWindow());
    nativeTheme.on('updated', () => updateMessageWindow());

    // 弹性到岗：用系统空闲时间推断当天首次使用电脑的时刻，顺延口粮与倒计时。
    // 必须先启动它，再让 overtimeWatch 做第一次巡检：否则启动时那一刻会用标准
    // 下班时间判断加班关心，可能在下班后启动应用时提前弹出关心通知。
    workClock = createWorkClock({
      getWidgets: () => (widgetStore ? widgetStore.get().widgets : []),
      getFlexClock: (id, day) => (widgetStore ? widgetStore.getFlexClock(id, day) : null),
      setFlexClock: (id, day, at) =>
        widgetStore ? widgetStore.setFlexClock(id, day, at) : { ok: false, error: 'store' },
      getIdleSeconds: () => powerMonitor.getSystemIdleTime(),
      onRecorded: () => {
        broadcastWidgetsChanged();
        broadcastIslandWidgets();
        if (overtimeWatch) overtimeWatch.checkNow();
      },
    });
    workClock.start();

    // 牛马倒计时：自动上岛 + 下班 10 分钟后的加班关心。
    overtimeWatch = createOvertimeWatch({
      getWidgets: () => (widgetStore ? widgetStore.get().widgets : []),
      getOnlineState: systemIsOnline,
      getClock: (widget, current) => (workClock ? workClock.clockAtFor(widget, current) : null),
      onAutoIsland: (widget) => autoIslandCountdown(widget),
      onAutoIslandOff: (widget) => autoIslandOffCountdown(widget),
      onCare: (widget, config) => showOvertimeCare(widget, config),
      intervalMs: 15000,
    });
    overtimeWatch.start();

    powerMonitor.on('lock-screen', () => {
      systemLocked = true;
      if (reminders) reminders.pause();
      updateMessageWindow();
      setBallSuspended(true);
    });
    powerMonitor.on('unlock-screen', () => {
      systemLocked = false;
      if (reminders) reminders.resume();
      updateMessageWindow();
      setBallSuspended(false);
      if (workClock) workClock.checkNow('unlock');
    });
    powerMonitor.on('suspend', () => {
      systemSuspended = true;
      if (reminders) reminders.pause();
      updateMessageWindow();
      setBallSuspended(true);
    });
    powerMonitor.on('resume', () => {
      systemSuspended = false;
      if (reminders) reminders.resume();
      if (weather) weather.refresh();
      // 休眠期间 CPU 时间没有采样，恢复后重新建立基准。
      if (systemMonitor) systemMonitor.reset();
      updateMessageWindow();
      setBallSuspended(false);
      if (workClock) workClock.checkNow('resume');
    });

    // 更新器：启动 90s 后首查，之后每 6h；发现新版本时按设置自动打开窗口。
    updater = createUpdater({
      app,
      config: updaterConfig,
      fetchImpl: (url, init) => net.fetch(url, init),
      getSettings: () => settings,
      onState: (state) => broadcastUpdateState(state),
      // 只有更新窗口开着时才自动安装，隐藏状态下不能把应用悄悄关掉。
      isWindowVisible: () => Boolean(updateWin && !updateWin.isDestroyed() && updateWin.isVisible()),
      onAvailable: (state) => {
        if (settings.updateAutoOpen === false) return;
        if (state.latest && state.latest.version === updateDeferredVersion) return;
        openUpdateWindow(true);
      },
    });
    updater.cleanup();
    updater.start();
    powerMonitor.on('resume', () => {
      if (updater) updater.checkAfterResume();
    });
    setTimeout(() => {
      const snapshot = updater ? updater.getState() : null;
      if (snapshot && snapshot.error && snapshot.error.code === 'install-failed') {
        openUpdateWindow(true);
      }
    }, 1500);

    translateBridge = createTranslateBridge({
      preload: PRELOAD,
      indexPath: INDEX,
      icon: APP_ICON,
      getSettings: () => settings,
      // 翻译相关设置不经过设置窗口，直接落库即可；界面状态由 bridge 自己推送。
      patchSettings: (patch) => {
        settings = store.set({ ...settings, ...(patch || {}) });
        store.save();
      },
      sayIsland,
      getForegroundName: () => (lastForeground && lastForeground.name) || '',
    });

    // 默认设置下由避让 / 关心预算 / 全屏静音需要前台信息，这里会拉起合并辅助进程；
    // 这些开关全关掉后 syncWindowsHelper() 会把整个 PowerShell 宿主停掉。
    syncWindowsHelper();

    setInterval(() => {
      if (!ballWin || !interactive || draggingBall || avoidActive) return;
      const point = screen.getCursorScreenPoint();
      const bounds = ballWin.getBounds();
      if (
        point.x < bounds.x ||
        point.x > bounds.x + bounds.width ||
        point.y < bounds.y ||
        point.y > bounds.y + bounds.height
      ) {
        setInteractive(false);
      }
    }, 250);

    normalReady = true;
    // 上次退出时在屏幕上的插件实例，等主界面就绪后恢复；插件失效的实例先跳过。
    widgetScreenRestoreTimer = setTimeout(() => {
      widgetScreenRestoreTimer = null;
      restoreWidgetScreens();
    }, 500);
    if (STARTUP_CONVERT_PATHS.length) {
      enqueueConvertPaths(STARTUP_CONVERT_PATHS, true);
    } else if (convertQueue.length) {
      scheduleConvertDrain(600);
    }

    if (process.argv.includes('--settings')) {
      setTimeout(() => openSettings().catch(console.error), 900);
    }

    // 开发态直接打开格式转换窗口，便于手测；打包版不生效。
    if (!app.isPackaged && process.argv.includes('--preview-convert')) {
      setTimeout(() => openConvertWindow(), 1100);
    }
    if (!app.isPackaged && process.argv.includes('--preview-network')) {
      setTimeout(() => openNetworkWindow(), 1100);
    }
    // 主界面就绪后只修复异常退出遗留的系统代理，不自动启动内核，也不主动弹 UAC。
    setTimeout(() => {
      if (appQuitting) return;
      ensureNetworkService().bootstrap().catch((error) => console.error('network bootstrap failed', error));
    }, 1500);

    // 上次退出时便签是打开状态，则随启动一起恢复固定列表；纯模式下退出后再恢复。
    // 启动后 700ms 内可能刚开启纯模式，所以回调执行时还要再判断一次，避免延迟恢复绕过拦截。
    if (
      settings.pureMode !== true &&
      noteState.visible &&
      noteState.pinnedTaskIds.length
    ) {
      setTimeout(() => {
        if (settings.pureMode !== true) showNoteWindow(false);
      }, 700);
    }
  });
}
}

app.on('window-all-closed', () => {});
app.on('before-quit', () => {
  appQuitting = true;
  // 拖动后很快退出时，补存一次卡片位置。
  if (nowPlayingManual) saveNowPlayingPosition();
  // 退出过程中不要再触发隐藏窗口回收。
  windowReaper.dispose();
  if (shortcuts) {
    shortcuts.dispose();
    shortcuts = null;
  }
  if (translateBridge) {
    translateBridge.dispose();
    translateBridge = null;
  }
  if (fileSearchIdleTimer) {
    clearInterval(fileSearchIdleTimer);
    fileSearchIdleTimer = null;
  }
  if (fileSearch) {
    fileSearch.stop();
    fileSearch = null;
    fileSearchStarted = false;
    fileSearchLastUsedAt = 0;
  }
  if (convertService) {
    convertService.cancel();
    convertService = null;
  }
  if (networkService) {
    networkService.disposeSync();
    networkService = null;
  }
  rejectConvertCodec(Object.assign(new Error('应用正在退出'), { code: 'app-quitting' }));
  convertPdf.cancelAll();
  if (shotSession) {
    closeShotOverlays(shotSession);
    shotSession = null;
  }
  // 退出时终止在跑的 OCR PowerShell，避免留下孤儿进程。
  if (ocr) {
    ocr.abortAll();
    ocr = null;
  }
  ocrBusy = false;
  shotLast = null;
  pinDrag = null;
  if (pins) {
    pins.closeAll();
    pins = null;
  }
  if (pinMenuWin && !pinMenuWin.isDestroyed()) {
    pinMenuWin.destroy();
    pinMenuWin = null;
    pinMenuReady = null;
  }
  if (weather) {
    weather.dispose();
    weather = null;
  }
  if (updater) {
    updater.dispose();
    updater = null;
  }
  if (reminders) {
    reminders.stop();
    reminders = null;
  }
  if (overtimeWatch) {
    overtimeWatch.stop();
    overtimeWatch = null;
  }
  if (workClock) {
    workClock.stop();
    workClock = null;
  }
  if (messageService) {
    messageService.stop();
    messageService = null;
  }
  if (mediaWatcher) {
    mediaWatcher.stop();
    mediaWatcher = null;
  }
  if (neteaseProgress) {
    neteaseProgress.stop();
    neteaseProgress = null;
  }
  if (lyricsService) {
    lyricsService.dispose();
    lyricsService = null;
  }
  if (lyricsStore) {
    lyricsStore.close();
    lyricsStore = null;
  }
  stopMessagePoll();
  if (messageWin && !messageWin.isDestroyed()) {
    messageWin.destroy();
  }
  messageWin = null;
  messageReady = null;
  messageActive = [];
  messagePulse = null;
  clearTimeout(messageForegroundTimer);
  messageForegroundTimer = 0;
  exePicker.destroy();
  activeNotice = null;
  activeNoticeSecondary = null;
  expandNoticeActive = false;
  clearTimeout(noticeSafetyTimer);
  noticeSafetyTimer = null;
  clearTimeout(secondarySafetyTimer);
  secondarySafetyTimer = null;
  clearTimeout(secondaryNoticeTimer);
  secondaryNoticeTimer = null;
  clearTimeout(expandNoticeTimer);
  expandNoticeTimer = null;
  if (noticeHitTimer) {
    clearInterval(noticeHitTimer);
    noticeHitTimer = null;
  }
  if (windowsHelper) {
    windowsHelper.stop();
    windowsHelper = null;
  }
  messageWatcherEntries.clear();
  stopGazeTracking();
  clearInterval(barTimer);
  if (noteSaveTimer) {
    clearTimeout(noteSaveTimer);
    noteSaveTimer = null;
  }
  if (noteClickTimer) {
    clearInterval(noteClickTimer);
    noteClickTimer = null;
  }
  if (calendarDesktopClickTimer) {
    clearInterval(calendarDesktopClickTimer);
    calendarDesktopClickTimer = null;
  }
  if (calendarDesktopMoveTimer) {
    clearTimeout(calendarDesktopMoveTimer);
    calendarDesktopMoveTimer = null;
  }
  trayMenu.dispose();
  if (store) {
    store.save();
    store.close();
  }
  if (workbenchStore) {
    workbenchStore.save();
    workbenchStore.close();
  }
  // 上屏窗口先销毁；appQuitting 已置位，closed 处理不会把 on_screen 写回 false。
  disposeWidgetScreens();
  if (widgetRepoService) {
    widgetRepoService.close();
    widgetRepoService = null;
    widgetRepoStore = null;
  }
  if (widgetRepoStore) {
    widgetRepoStore.close();
    widgetRepoStore = null;
  }
  if (widgetPluginRegistry) {
    widgetPluginRegistry.close();
    widgetPluginRegistry = null;
  }
  if (widgetStore) {
    widgetStore.save();
    widgetStore.close();
    widgetStore = null;
  }
  if (calendarStore) {
    calendarStore.close();
    calendarStore = null;
  }
  if (noteStore) {
    if (noteWin && !noteWin.isDestroyed()) {
      const bounds = noteWin.getBounds();
      noteState.x = bounds.x;
      noteState.y = bounds.y;
    }
    noteState = sanitizeNoteState(noteState);
    noteStore.set(noteState);
    noteStore.save();
    noteStore.close();
  }
  if (waterStore) {
    waterStore.close();
    waterStore = null;
  }
  // 专注计时走墙钟，退出时保留 running 行，下次启动由 restore() 续上或补记完成。
  if (focus) {
    focus.dispose();
    focus = null;
  }
  if (focusStore) {
    focusStore.close();
    focusStore = null;
  }
  if (care) {
    care.stop();
    care = null;
  }
  if (careStore) {
    careStore.close();
    careStore = null;
  }
  if (aiStore) {
    aiStore.close();
    aiStore = null;
  }
  aiClient = null;
  if (appDb) {
    appDb.close();
    appDb = null;
  }
  clearTimeout(islandSpeechTimer);
  islandSpeechTimer = null;
  islandSpeech = null;
  stopIdleWatch();
  clearInterval(overdueTimer);
  overdueTimer = null;
  clearInterval(scheduleTimer);
  scheduleTimer = null;
  systemMonitor?.stop();
  systemMonitor = null;
  lastSystemState = null;
  companion = null;
});
