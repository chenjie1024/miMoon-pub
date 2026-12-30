// miMoon 主进程共用常量与默认设置。

const WIN = 300;
const HALF = WIN / 2;
const PANEL_W = 960;
const PANEL_H = 640;

// 隐藏窗口的闲时回收：用户关掉的次要窗口只是 hide()，为了下次秒开保留整个渲染进程。
// 频繁出现的通知 / 消息球多留一会，降低下一次弹出时的延迟。
const WINDOW_REAP_IDLE_MS = 2 * 60 * 1000;
const WINDOW_REAP_WARM_IDLE_MS = 5 * 60 * 1000;

// 灵动岛：窗口只为阴影留白，胶囊本体在窗口内自适应宽度。
const ISLAND_PAD = 24;
const ISLAND_PILL_HEIGHT = 40;
const ISLAND_WINDOW_HEIGHT = ISLAND_PILL_HEIGHT + ISLAND_PAD * 2;
const ISLAND_MIN_WINDOW_WIDTH = 120;
// 只在渲染层还没量到胶囊宽度时兜底；有实测宽度后按屏幕工作区宽度放开。
const ISLAND_MAX_WINDOW_WIDTH = 380;
const ISLAND_GAP = 8;
const ISLAND_SCREEN_MARGIN = 4;

// 天气面板：胶囊下方展开的宽卡片，参考“当地天气”布局。
const FORECAST_CARD_W = 540;
const FORECAST_CARD_H = 320;
const FORECAST_PAD = 20;
const FORECAST_GAP = 20;

// 日历简要面板：从胶囊下方展开的小卡片（最近节日 + 今天日程 + 未来日程）。
const CALENDAR_BRIEF_CARD_W = 316;
const CALENDAR_BRIEF_CARD_H = 404;
const CALENDAR_BRIEF_PAD = 18;
const CALENDAR_BRIEF_GAP = 14;

// 上岛小工具的简略窗口：紧凑卡片，点击胶囊上的小工具后展开。
const ISLAND_WIDGET_CARD_W = 320;
const ISLAND_WIDGET_CARD_H = 240;
const ISLAND_WIDGET_PAD = 20;
const ISLAND_WIDGET_GAP = 20;

// 一句话记下：胶囊下方展开的输入条。
const QUICK_ADD_CARD_W = 360;
const QUICK_ADD_CARD_H = 104;
const QUICK_ADD_PAD = 18;
const QUICK_ADD_GAP = 14;

// 上岛小工具右键菜单：自绘玻璃菜单窗口，锚定被右键的 chip。
const ISLAND_MENU_CARD_W = 172;
const ISLAND_MENU_CARD_H = 96;
const ISLAND_MENU_PAD = 8;
const ISLAND_MENU_GAP = 8;

// 划词翻译：一个小球贴在选区右下角，点开后原地换成结果面板。
// 窗口比球体大一点给阴影留位置，定位时按 inset 扣掉这段留白，视觉上才真正贴着文字。
const TRANSLATE_BALL_SIZE = 40;
const TRANSLATE_BALL_INSET = 3;
const TRANSLATE_PANEL_W = 360;
const TRANSLATE_PANEL_H = 268;
const TRANSLATE_SETUP_H = 344;

const DEFAULT_EDGE_MARGIN = 3;
const BAR_LENGTH = 96;
const BAR_THICKNESS = 8;
const BAR_PADDING = 16;
const BAR_START = 56;

const BALL_COLORS = [
  'pearl',
  'sky',
  'mint',
  'lilac',
  'peach',
  'rose',
  'graphite',
  'white',
  'black',
];

// 消息一级菜单的预置应用；路径、图标与运行状态由 message-apps 服务补充。
const MESSAGE_APPS = Object.freeze([
  Object.freeze({ id: 'feishu', name: '飞书' }),
  Object.freeze({ id: 'wechat', name: '微信' }),
  Object.freeze({ id: 'qq', name: 'QQ' }),
  Object.freeze({ id: 'dingtalk', name: '钉钉' }),
  Object.freeze({ id: 'wecom', name: '企业微信' }),
]);

// 左键小球快捷菜单的入口白名单；顺序即设置页与菜单的展示顺序。
const BALL_MENU_ITEMS = Object.freeze([
  'openQuickCreate',
  'openSearch',
  'openWorkbench',
  'openWidgets',
  'openConvert',
  'openNetwork',
  'openSettings',
]);
// 最多同时显示六个入口，设置页据此禁用已满时的未选项。
const BALL_MENU_MAX = 6;
// 默认展示原菜单的 6 个入口，并把新增的「网络」放进来（「转换」可在设置里换回）。
const DEFAULT_BALL_MENU_ITEMS = Object.freeze([
  'openQuickCreate',
  'openSearch',
  'openWorkbench',
  'openWidgets',
  'openNetwork',
  'openSettings',
]);

const DEFAULTS = Object.freeze({
  size: 36,
  ballShape: 'round',
  ballRadius: 78,
  pillWidth: 280,
  pillHeight: 180,
  pillRadius: 100,
  ballColor: 'white',
  ballMaterial: 'classic',
  eyeColor: '#1b1b22',
  handsEnabled: false,
  handsTypingEnabled: false,
  handsKeycapsEnabled: true,
  handsFollowEnabled: true,
  // 情绪与台词：表情状态机与胶囊里的一句话，默认开启；关闭后只保留眨眼 / 注视 / 按压。
  ballExpressionEnabled: true,
  ballMotionLevel: 'standard',
  ballSpeakEnabled: true,
  // 听歌舞动：系统里有音乐播放时偶尔做一次两遍的轻轻晃动。
  // 只在开关打开时拉起媒体监听进程，不读取音频内容。
  ballMusicDance: true,
  // 歌词显示：默认关闭；开启后才读歌曲信息、显示岛上歌词并允许在线匹配。
  lyricsEnabled: false,
  lyricsMode: 'chip',
  lyricsOnlineMatch: false,
  lyricsCardPlayback: false,
  lyricsCardPinned: false,
  lyricsCardPlaced: false,
  lyricsCardX: 0,
  lyricsCardY: 0,
  lyricsTakeoverWidth: 'auto',
  lyricsScript: 'original',
  // 投掷惯性：松手够快时球会滑行并撞边反弹；不想让它乱跑可以关掉。
  ballThrowEnabled: true,
  // 左键快捷菜单展示的入口（按固定顺序）；最多 6 个，设置页里自定义。
  ballMenuItems: [...DEFAULT_BALL_MENU_ITEMS],
  theme: 'light',
  position: 'top',
  x: null,
  y: null,
  ballMargin: 3,
  barMargin: 3,
  avoidEnabled: false,
  avoidAll: false,
  avoidApps: ['chrome', 'edge'],
  avoidCustom: [],
  barColor: '#ffffff',
  barLength: BAR_LENGTH,
  barThickness: BAR_THICKNESS,
  updateAutoCheck: true,
  updateAutoOpen: true,
  // 纯净模式：不自动显示悬浮球、灵动岛与通知等窗口，只保留托盘右键菜单作为入口。
  pureMode: false,
  // 久坐与喝水提醒。时间均为本地时间，间隔单位为分钟。
  noticeSedentaryEnabled: true,
  noticeSedentaryInterval: 45,
  noticeSedentaryText: '该起身活动啦~',
  noticeWaterEnabled: true,
  noticeWaterMode: 'goal',
  noticeWaterInterval: 60,
  noticeWaterGoalMl: 2000,
  noticeWaterCupMl: 250,
  noticeWaterText: '该喝水啦~',
  noticeWorkEnabled: true,
  noticeWorkStart: '09:00',
  noticeWorkEnd: '18:00',
  noticeWeekdaysOnly: true,
  noticeBarMode: 'bar',
  noticeAutoDismiss: 0,
  noticeAutoDismissMigrated: true,
  noticeQuietFullscreen: true,
  // 专注期间不弹喝水 / 久坐 / 天气 / 加班关心；应用消息球不受影响。
  noticeQuietFocus: true,
  // 消息通知：一个应用一个球，最多 5 个；只判断“有新消息”，不读取聊天内容。
  messageEnabled: true,
  messageApps: MESSAGE_APPS.map((app) => ({
    id: app.id,
    name: app.name,
    path: '',
    enabled: true,
    custom: false,
  })),
  messageMaxBalls: 5,
  // 截图与贴图：键盘快捷键 + 鼠标侧键（Windows 全局钩子）。保存目录留空表示图片目录下的 miMoon。
  shotHotkey: 'Alt+Shift+A',
  pinHotkey: 'Alt+Shift+V',
  recordingHotkey: 'Ctrl+Alt+R',
  recordingPauseHotkey: 'Ctrl+Alt+P',
  recordingStopHotkey: 'Ctrl+Alt+S',
  // 录屏自动分段：0 关闭；录制中仍可手动点「分段」。
  recordingSegmentMinutes: 0,
  // 录屏：保存目录留空表示图片目录下的 miMoon；输入特效只作用于录屏画面。
  recordingSaveDir: '',
  recordingShowMouse: false,
  recordingMouseEffect: 'ripple',
  recordingShowKeys: false,
  // 录屏画质：分辨率/帧率/码率档位；游戏录制可一键套用 4K 高画质 60 帧。
  recordingResolution: 'source',
  recordingFps: 30,
  recordingQuality: 'standard',
  shotMouseButton: '',
  pinMouseButton: '',
  shotHistoryLimit: 10,
  shotAutoSave: false,
  shotSaveDir: '',
  shotHideSelf: true,
  shotColor: '#f2483a',
  shotLineWidth: 3,
  shotMosaicSize: 12,
  // 本地文件搜索：Ctrl+K 呼出搜索窗；范围默认在首次启动时写入用户目录。
  fileSearchHotkey: 'Ctrl+K',
  fileSearchRoots: [],
  fileSearchRootsReady: false,
  // 格式转换：默认写在源文件旁；质量只对 JPG/WebP 生效，最长边 0 表示原尺寸。
  convertOutputMode: 'source',
  convertOutputDir: '',
  convertQuality: 90,
  convertMaxEdge: 0,
  convertAutoOpen: false,
  // 资源管理器右键菜单：按用户写入 HKCU，可在设置 → 转换关闭。
  explorerConvert: true,
  // 灵动岛：显示在小球旁的时间 / 日期 / 天气胶囊。
  islandEnabled: true,
  islandMaterial: 'milk',
  islandCompact: false,
  islandHideSalary: false,
  islandShowTime: true,
  islandShowSeconds: true,
  islandShowDate: false,
  // 上岛日历的日期写法，取值见 src/shared/calendar-format.js。
  islandCalendarFormat: 'md',
  islandShowWeather: true,
  // 天气总开关：关闭后天气显示与天气关心都停止，不再请求天气接口。
  weatherEnabled: true,
  // 天气关心：每小时检查下一小时降水变化，08:00–22:00 弹关心球。
  weatherCareEnabled: true,
  // 地区名默认不显示，用户可在设置里打开。
  islandShowRegion: false,
  // 多地区天气：自动定位 + 手动城市，active 指向当前胶囊展示的地区。
  islandWeatherRegions: [{ id: 'auto', name: '自动定位', city: '' }],
  islandWeatherActive: 'auto',
  // 关心预算：情绪 / 时间层的关心球，每小时最多 1 条、每天最多 6 条。
  careEnabled: true,
  // 划词翻译：选中文字后在小球旁翻译。文本会发往讯飞，因此默认关闭，在设置里显式打开。
  translateEnabled: false,
  translateConsent: false,
  // 默认翻译方向：cn-en 中→英、en-cn 英→中、auto 按选中文字判断。
  translateDirection: 'cn-en',
  translateClipboardFallback: true,
  translateAppId: '',
  translateKeyEnc: '',
  translateSecretEnc: '',
});

module.exports = {
  WIN,
  HALF,
  PANEL_W,
  PANEL_H,
  WINDOW_REAP_IDLE_MS,
  WINDOW_REAP_WARM_IDLE_MS,
  ISLAND_PAD,
  ISLAND_PILL_HEIGHT,
  ISLAND_WINDOW_HEIGHT,
  ISLAND_MIN_WINDOW_WIDTH,
  ISLAND_MAX_WINDOW_WIDTH,
  ISLAND_GAP,
  ISLAND_SCREEN_MARGIN,
  FORECAST_CARD_W,
  FORECAST_CARD_H,
  FORECAST_PAD,
  FORECAST_GAP,
  CALENDAR_BRIEF_CARD_W,
  CALENDAR_BRIEF_CARD_H,
  CALENDAR_BRIEF_PAD,
  CALENDAR_BRIEF_GAP,
  ISLAND_WIDGET_CARD_W,
  ISLAND_WIDGET_CARD_H,
  ISLAND_WIDGET_PAD,
  ISLAND_WIDGET_GAP,
  QUICK_ADD_CARD_W,
  QUICK_ADD_CARD_H,
  QUICK_ADD_PAD,
  QUICK_ADD_GAP,
  ISLAND_MENU_CARD_W,
  ISLAND_MENU_CARD_H,
  ISLAND_MENU_PAD,
  ISLAND_MENU_GAP,
  TRANSLATE_BALL_SIZE,
  TRANSLATE_BALL_INSET,
  TRANSLATE_PANEL_W,
  TRANSLATE_PANEL_H,
  TRANSLATE_SETUP_H,
  DEFAULT_EDGE_MARGIN,
  BAR_LENGTH,
  BAR_THICKNESS,
  BAR_PADDING,
  BAR_START,
  BALL_COLORS,
  MESSAGE_APPS,
  BALL_MENU_ITEMS,
  BALL_MENU_MAX,
  DEFAULT_BALL_MENU_ITEMS,
  DEFAULTS,
};
