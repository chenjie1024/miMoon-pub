// 悬浮球、设置面板与避让条的布局计算。

const {
  WIN,
  HALF,
  PANEL_W,
  PANEL_H,
  DEFAULT_EDGE_MARGIN,
  BAR_LENGTH,
  BAR_THICKNESS,
  BAR_PADDING,
  BAR_START,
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
  BALL_MENU_MAX,
} = require('../constants.cjs');
const { get: getBallShape } = require('../../../src/shared/ball-shape.js');
const ballHands = require('../../../src/shared/ball-hands.js');
const calendarFormat = require('../../../src/shared/calendar-format.js');

// 小手与灵动岛贴住时再额外留出的呼吸位；小手本来就在原间距内则不加。
const HAND_ISLAND_BREATH = 4;

// 计算悬浮球半径。
function radius(settings) {
  return settings.size / 2;
}

// 窗口位置的允许范围：与吸附、投掷共用同一套边距，避免两处算法漂移。
// 开启小手后，小球整体向内让出小手宽度，保证贴边时外侧小手仍完整。
function positionRange(settings, workArea) {
  const wa = workArea;
  const r = radius(settings);
  const margin = settings.ballMargin ?? DEFAULT_EDGE_MARGIN;
  const handInset = ballHands.screenInset(settings);
  return {
    minX: wa.x + margin + handInset - (HALF - r),
    maxX: wa.x + wa.width - margin - handInset - HALF - r,
    minY: wa.y + margin - (HALF - r),
    maxY: wa.y + wa.height - margin - HALF - r,
  };
}

// 根据吸附位置计算小球窗口边界。
function boundsForPosition(settings, workArea) {
  const wa = workArea;
  const r = radius(settings);
  const margin = settings.ballMargin ?? DEFAULT_EDGE_MARGIN;
  const handInset = ballHands.screenInset(settings);
  const range = positionRange(settings, wa);
  const centerX = wa.x + (wa.width - WIN) / 2;
  const centerY = wa.y + (wa.height - WIN) / 2;

  let x = settings.x != null ? settings.x : centerX;
  let y = settings.y != null ? settings.y : centerY;

  if (settings.position === 'top') y = wa.y + margin - (HALF - r);
  if (settings.position === 'left') x = wa.x + margin + handInset - (HALF - r);
  if (settings.position === 'right') x = wa.x + wa.width - margin - handInset - HALF - r;

  return {
    x: Math.round(Math.max(range.minX, Math.min(range.maxX, x))),
    y: Math.round(Math.max(range.minY, Math.min(range.maxY, y))),
    width: WIN,
    height: WIN,
  };
}

// 投掷惯性一帧：位移、撞工作区边缘反弹、摩擦衰减。
// 速度单位是“像素/帧”，位置是窗口左上角；纯函数，便于单测。
function stepThrow(state, range, options = {}) {
  const friction = Number.isFinite(options.friction) ? options.friction : 0.93;
  const restitution = Number.isFinite(options.restitution) ? options.restitution : 0.44;
  let x = state.x + state.vx;
  let y = state.y + state.vy;
  let vx = state.vx;
  let vy = state.vy;
  let bounced = false;
  if (x < range.minX) {
    x = range.minX;
    vx = Math.abs(vx) * restitution;
    bounced = true;
  } else if (x > range.maxX) {
    x = range.maxX;
    vx = -Math.abs(vx) * restitution;
    bounced = true;
  }
  if (y < range.minY) {
    y = range.minY;
    vy = Math.abs(vy) * restitution;
    bounced = true;
  } else if (y > range.maxY) {
    y = range.maxY;
    vy = -Math.abs(vy) * restitution;
    bounced = true;
  }
  vx *= friction;
  vy *= friction;
  return { x, y, vx, vy, bounced, speed: Math.hypot(vx, vy) };
}

// 计算小球四边与中心点。
function ballEdges(ballBounds, settings) {
  const r = radius(settings);
  return {
    left: ballBounds.x + HALF - r,
    right: ballBounds.x + HALF + r,
    top: ballBounds.y + HALF - r,
    bottom: ballBounds.y + HALF + r,
    centerX: ballBounds.x + HALF,
    centerY: ballBounds.y + HALF,
  };
}

// 菜单绘制在 300 × 300 小球窗口内。把工作区和岛的位置换成窗口坐标，兼容负坐标副屏。
function ballMenuPlacement(ball, settings, workArea, island) {
  const inset = 7;
  const gap = 8;
  const minX = Math.max(0, workArea.x - ball.x) + inset;
  const maxX = Math.min(WIN, workArea.x + workArea.width - ball.x) - inset;
  const minY = Math.max(0, workArea.y - ball.y) + inset;
  const maxY = Math.min(WIN, workArea.y + workArea.height - ball.y) - inset;
  const hands = ballHands.get(settings);
  const halfWidth = Math.ceil(hands.visibleHalfWidth + (hands.enabled ? hands.extent : 0));
  const halfHeight = Math.ceil(hands.visibleHalfHeight);
  // 菜单随心设置的入口数量收缩，避免少量入口被拉成大方块；旧设置没有这个字段时按六个算。
  const configured = Array.isArray(settings.ballMenuItems) ? settings.ballMenuItems.length : 0;
  const count = Math.max(1, Math.min(BALL_MENU_MAX, configured || BALL_MENU_MAX));
  // 侧边吸附时朝屏幕内侧弹出，球心与菜单纵向居中。大球开启小手时改为单列。
  if (settings.position === 'left' || settings.position === 'right') {
    const right = settings.position === 'left';
    const start = HALF + halfWidth + gap;
    const end = HALF - halfWidth - gap;
    const width = Math.min(114, right ? maxX - start : end - minX);
    if (width >= 30) {
      const columns = width < 92 || count === 1 ? 1 : 2;
      const rows = Math.ceil(count / columns);
      const height = Math.min(
        width < 92 ? 6 + rows * 36 : Math.min(164, 10 + rows * 52),
        maxY - minY
      );
      return {
        left: right ? start : end - width,
        top: clamp(HALF - height / 2, minY, maxY - height),
        width,
        height,
        columns,
        side: right ? 'right' : 'left',
      };
    }
  }

  // 顶部和自由放置都优先正下方。把岛下方的歌词播放控件也计入占用区。
  const islandTop = island ? island.y + ISLAND_PAD - ball.y : HALF;
  // 接管模式下，控件展开时会用到胶囊下方的透明留白。
  const bottomPad = island && island.height > ISLAND_WINDOW_HEIGHT ? gap : ISLAND_PAD;
  const islandBottom = island ? island.y + island.height - bottomPad - ball.y : HALF;
  const aboveEnd = Math.min(HALF - halfHeight, islandTop) - gap;
  const belowStart = Math.max(HALF + halfHeight, islandBottom) + gap;
  const aboveSpace = aboveEnd - minY;
  const belowSpace = maxY - belowStart;
  const above = settings.position !== 'top' && belowSpace < 102 && aboveSpace > belowSpace;
  const columns = count <= 3 ? count : count === 4 ? 2 : 3;
  const rows = Math.ceil(count / columns);
  const rowsHeight = Math.min(116, 10 + rows * 53, above ? aboveSpace : belowSpace);
  const rowsWidth = Math.min(rowsHeight < 96 ? columns * 77 + 1 : columns * 62, maxX - minX);
  return {
    left: clamp(HALF - rowsWidth / 2, minX, maxX - rowsWidth),
    top: above ? aboveEnd - rowsHeight : belowStart,
    width: rowsWidth,
    height: rowsHeight,
    columns,
    side: above ? 'above' : 'below',
  };
}

// 侧边菜单打开时，岛和附属浮层仍按原有规则定位，只临时扣除菜单占用的区域。
function islandAreaWithMenu(ball, settings, workArea) {
  const menu = ballMenuPlacement(ball, settings, workArea, null);
  const edge = ball.x + menu.left;
  // 岛的外窗包含透明留白，间隔按可见胶囊的边缘计算。
  const padding = ISLAND_PAD + ISLAND_SCREEN_MARGIN - 10;
  if (menu.side === 'right') {
    const x = edge + menu.width - padding;
    return { ...workArea, x, width: workArea.x + workArea.width - x };
  }
  if (menu.side === 'left') {
    return { ...workArea, width: edge + padding - workArea.x };
  }
  return workArea;
}

// 选择设置面板的展开方向。
function chooseSide(ballBounds, settings, workArea) {
  const edges = ballEdges(ballBounds, settings);
  if (edges.right + 16 + PANEL_W <= workArea.x + workArea.width) return 'right';
  if (edges.left - 16 - PANEL_W >= workArea.x) return 'left';
  return 'right';
}

// 计算设置面板边界并限制在屏幕内。
function panelBounds(workArea) {
  const width = Math.min(PANEL_W, workArea.width - 16);
  const height = Math.min(PANEL_H, workArea.height - 16);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
  };
}

// 根据距离判断拖动后应吸附到哪条边。
// 开启小手后小球被整体内让，左右吸附阈值要跟着放大，否则从贴边状态轻拖一下会丢掉吸附。
function snapPosition(ballBounds, settings, workArea) {
  const edges = ballEdges(ballBounds, settings);
  const baseThreshold = Math.max(36, (settings.ballMargin ?? DEFAULT_EDGE_MARGIN) + 16);
  // 小手只在左右两侧，顶部吸附仍然按原阈值。
  const sideThreshold = baseThreshold + ballHands.screenInset(settings);
  const distance = {
    top: Math.abs(edges.top - workArea.y),
    left: Math.abs(edges.left - workArea.x),
    right: Math.abs(workArea.x + workArea.width - edges.right),
  };
  const nearest = Object.entries(distance).sort((a, b) => a[1] - b[1])[0];
  const threshold = nearest[0] === 'top' ? baseThreshold : sideThreshold;
  return nearest[1] <= threshold ? nearest[0] : 'free';
}

// 计算避让条在屏幕边缘的视觉边界。
function barBounds(
  ballBounds,
  workArea,
  margin = DEFAULT_EDGE_MARGIN,
  length = BAR_LENGTH,
  thickness = BAR_THICKNESS
) {
  const edgeMargin = Math.max(0, margin);
  const barLength = Math.max(48, Math.min(240, length));
  const barThickness = Math.max(8, Math.min(24, thickness));
  const centerX = ballBounds.x + HALF;
  const centerY = ballBounds.y + HALF;
  const distance = {
    top: Math.abs(centerY - workArea.y),
    bottom: Math.abs(workArea.y + workArea.height - centerY),
    left: Math.abs(centerX - workArea.x),
    right: Math.abs(workArea.x + workArea.width - centerX),
  };
  const edge = Object.entries(distance).sort((a, b) => a[1] - b[1])[0][0];
  const horizontal = edge === 'top' || edge === 'bottom';

  if (horizontal) {
    return {
      edge,
      x: Math.round(clamp(centerX - barLength / 2, workArea.x + edgeMargin, workArea.x + workArea.width - barLength - edgeMargin)),
      y: Math.round(edge === 'top' ? workArea.y + edgeMargin : workArea.y + workArea.height - edgeMargin - barThickness),
      width: barLength,
      height: barThickness,
    };
  }

  return {
    edge,
    x: Math.round(edge === 'left' ? workArea.x + edgeMargin : workArea.x + workArea.width - edgeMargin - barThickness),
    y: Math.round(clamp(centerY - barLength / 2, workArea.y + edgeMargin, workArea.y + workArea.height - barLength - edgeMargin)),
    width: barThickness,
    height: barLength,
  };
}

// 为避让条增加内边距，得到实际窗口边界。
function barWindowBounds(visualBounds) {
  return {
    x: visualBounds.x - BAR_PADDING,
    y: visualBounds.y - BAR_PADDING,
    width: visualBounds.width + BAR_PADDING * 2,
    height: visualBounds.height + BAR_PADDING * 2,
  };
}

// 计算避让条动画的起始边界。
function barStart(ballBounds, workArea) {
  const centerX = ballBounds.x + HALF;
  const centerY = ballBounds.y + HALF;
  return {
    x: Math.round(clamp(centerX - BAR_START / 2, workArea.x, workArea.x + workArea.width - BAR_START)),
    y: Math.round(clamp(centerY - BAR_START / 2, workArea.y, workArea.y + workArea.height - BAR_START)),
    width: BAR_START,
    height: BAR_START,
  };
}

// 将数值限制在指定区间内。
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// 灵动岛胶囊高度：跟随小球大小，但保证文字可读并给窗口留出阴影空间。
function islandPillHeight(settings) {
  const size = Number(settings && settings.size) || 36;
  return clamp(Math.round(size * 0.92), 30, ISLAND_PILL_HEIGHT);
}

// 灵动岛内容宽度估算：按实际显示项累加，保证窗口不会裁掉胶囊。
// speech 不为空时胶囊只显示这一句话；窗口取“普通内容 / 台词”里更宽的一档，
// 这样说话开始和结束时窗口都不会突然变窄把另一种内容裁掉（胶囊宽度自己跟内容走）。
function speechWidth(speech) {
  const text = String((speech && speech.text) || '').trim();
  if (!text) return 0;
  let width = 0;
  for (const char of text) {
    // 中文按 13px 字宽估算，ASCII 按 7px；宁可略宽，不要裁字。
    width += /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 13 : 7;
  }
  // 46 = 左右内边距 28 + 说话指示点 10 + 间距 8。
  return clamp(Math.round(width) + 46, 96, 300);
}

function islandContentWidth(settings, widgets = [], speech = null, measured = 0) {
  if (!settings) return 0;
  const items = [];
  if (settings.islandShowDate) items.push(calendarFormat.widthOf(settings.islandCalendarFormat));
  if (settings.islandShowTime) items.push(settings.islandShowSeconds ? 56 : 43);
  if (settings.islandShowWeather && settings.weatherEnabled !== false) {
    // 天气组：地区名（开关开启时）+ 图标 + 温度。
    items.push(42);
    if (settings.islandShowRegion) items.push(58);
  }
  // 小工具组：口粮计时器、专注钟、系统监控；日程芯片多一段标题。
  for (const widget of Array.isArray(widgets) ? widgets : []) {
    if (!widget || widget.onIsland === false) continue;
    if (widget.type === 'schedule') {
      items.push(128);
      continue;
    }
    // 插件清单可以声明更宽的 chip；没有声明时按内置的 80px 估。
    const chipWidth = Number(widget.chipWidth);
    items.push(Number.isFinite(chipWidth) && chipWidth > 0 ? chipWidth : 80);
  }
  // 胶囊左右内边距 14px；相邻项之间有一个分隔线和一个 8px 间距。
  const innerPadding = 28;
  const separators = (items.length - 1) * 1;
  const gaps = Math.max(0, items.length * 2 - 2) * 8;
  const total = items.reduce((sum, width) => sum + width, 0);
  const normal = items.length ? innerPadding + total + separators + gaps : 0;
  const spoken = speechWidth(speech);
  // 渲染层量到的胶囊宽度是准的，优先用它：标题再长也不会被窗口裁掉。
  // 说话时胶囊只显示台词，实测的是台词宽度；再和台词估算取大，
  // 避免说完的瞬间窗口变窄又弹回去（也可能把长台词量窄了，估算兜底）。
  if (measured > 0) {
    return Math.round(Math.max(measured, spoken ? Math.max(normal, spoken) : 0));
  }
  return Math.max(spoken, normal);
}

// 灵动岛窗口宽度：内容 + 两侧阴影留白。上限默认沿用常量，调用方可以按屏幕宽度放宽。
// 走实测宽度时不再套 380 的旧上限（真正的屏幕边界由 islandBounds 传 maxWidth 兜住）。
function islandWindowWidth(settings, widgets = [], speech = null, options = {}) {
  const measured = Number(options.measured) || 0;
  const content = islandContentWidth(settings, widgets, speech, measured);
  if (!content) return 0;
  const maxWidth =
    Number.isFinite(options.maxWidth) && options.maxWidth > 0
      ? Math.max(ISLAND_MIN_WINDOW_WIDTH, Math.round(options.maxWidth))
      : measured > 0
        ? Number.POSITIVE_INFINITY
        : ISLAND_MAX_WINDOW_WIDTH;
  return clamp(Math.round(content + ISLAND_PAD * 2 + 4), ISLAND_MIN_WINDOW_WIDTH, maxWidth);
}

// 胶囊与小球的水平间距，随球径轻微缩放；开启小手时按小手外缘补足。
function islandGap(settings) {
  const size = Number(settings && settings.size) || 36;
  const gap = clamp(Math.round(size * 0.22), 6, 18);
  const handGap = ballHands.clearance(settings, gap, islandHalfWidth(settings));
  return gap + handGap + (handGap > 0 ? HAND_ISLAND_BREATH : 0);
}

// 小球的可视半宽：胶囊形状可能比 size 更宽，不能只按 size/2 计算间距。
function islandHalfWidth(settings) {
  const size = Number(settings && settings.size) || 36;
  const shape = getBallShape(settings);
  const visual = (shape.width / 300) * size / 2;
  return Math.max(size / 2, visual);
}

// 计算灵动岛窗口边界：优先放在小球右侧，空间不足时自动翻到左侧。
// measured 是渲染层实际量到的胶囊宽度；给了就按内容展开，上限只受屏幕宽度约束。
function islandBounds(
  ballBounds,
  settings,
  workArea,
  widgets = [],
  speech = null,
  measured = 0,
  controls = false
) {
  if (!ballBounds || !workArea) return null;
  const maxWidth = Math.max(ISLAND_MIN_WINDOW_WIDTH, workArea.width - ISLAND_SCREEN_MARGIN * 2);
  const width = islandWindowWidth(settings, widgets, speech, { measured, maxWidth });
  if (!width) return null;
  const height = ISLAND_WINDOW_HEIGHT + (controls ? 24 : 0);
  const pillHeight = islandPillHeight(settings);
  const radius = islandHalfWidth(settings);
  const gap = islandGap(settings);
  const centerX = ballBounds.x + HALF;
  const centerY = ballBounds.y + HALF;

  const minX = workArea.x + ISLAND_SCREEN_MARGIN;
  const maxX = workArea.x + workArea.width - width - ISLAND_SCREEN_MARGIN;
  const rightX = Math.round(centerX + radius + gap - ISLAND_PAD);
  const leftX = Math.round(centerX - radius - gap - width + ISLAND_PAD);
  const rightFits = rightX >= minX && rightX <= maxX;
  const leftFits = leftX >= minX && leftX <= maxX;
  const spaceRight = workArea.x + workArea.width - (centerX + radius);
  const spaceLeft = centerX - radius - workArea.x;
  const side = rightFits
    ? 'right'
    : leftFits
      ? 'left'
      : spaceRight >= spaceLeft
        ? 'right'
        : 'left';
  const x = clamp(side === 'right' ? rightX : leftX, minX, Math.max(minX, maxX));

  // 胶囊垂直居中对齐球心；贴近屏幕上下边缘时只移动窗口，不让胶囊离开屏幕。
  const pillTop = clamp(
    centerY - pillHeight / 2,
    workArea.y + ISLAND_SCREEN_MARGIN,
    workArea.y + workArea.height - pillHeight - ISLAND_SCREEN_MARGIN
  );
  const y = Math.round(pillTop - (height - pillHeight) / 2);

  return {
    side,
    gap,
    pillHeight,
    bounds: {
      x: Math.round(x),
      y,
      width,
      height,
    },
  };
}

// 计算任意胶囊浮层的位置：优先在胶囊下方，空间不足时翻到上方。
// 天气面板与上岛小工具简略窗口共用这套对齐规则，只有卡片尺寸 / 留白不同。
function popoverPlacement(
  ballBounds,
  settings,
  workArea,
  widgets,
  cardWidth,
  cardHeight,
  pad,
  gap,
  speech = null,
  measured = 0,
  alignPillLeft = false
) {
  const island = islandBounds(ballBounds, settings, workArea, widgets, speech, measured);
  if (!island || !workArea) return null;
  const available = island.bounds.width - ISLAND_PAD * 2;
  // 左翻时胶囊靠右。窗口为取整和最小宽度留出的空白不属于可见胶囊。
  const pillW = alignPillLeft && measured > 0 ? Math.min(available, measured) : available;
  const inset = island.side === 'left' ? available - pillW : 0;
  const pillLeft = island.bounds.x + ISLAND_PAD + inset;
  const pillTop = island.bounds.y + (ISLAND_WINDOW_HEIGHT - island.pillHeight) / 2;
  const pillRight = pillLeft + pillW;

  const minX = workArea.x + 6;
  const maxX = workArea.x + workArea.width - cardWidth - 6;
  let x = pillLeft;
  if (!alignPillLeft) {
    if (island.side === 'left') x = pillRight - cardWidth;
    if (x > maxX) x = Math.min(pillRight - cardWidth, maxX);
    if (x < minX) x = Math.max(pillLeft, minX);
  }
  x = clamp(x, minX, Math.max(minX, maxX));

  const belowY = pillTop + island.pillHeight + gap;
  const aboveY = pillTop - gap - cardHeight;
  const bottomLimit = workArea.y + workArea.height - cardHeight - 6;
  const topLimit = workArea.y + 6;
  const fitsBelow = belowY <= bottomLimit;
  const fitsAbove = aboveY >= topLimit;
  const placement = fitsBelow ? 'below' : fitsAbove ? 'above' : 'below';
  const y = clamp(
    placement === 'below' ? belowY : aboveY,
    topLimit,
    Math.max(topLimit, bottomLimit)
  );

  const card = {
    x: Math.round(x),
    y: Math.round(y),
    width: cardWidth,
    height: cardHeight,
  };
  return {
    placement,
    side: island.side,
    pill: {
      x: Math.round(pillLeft),
      y: Math.round(pillTop),
      width: Math.round(pillW),
      height: island.pillHeight,
    },
    card,
    bounds: {
      x: card.x - pad,
      y: card.y - pad,
      width: cardWidth + pad * 2,
      height: cardHeight + pad * 2,
    },
  };
}

// 天气面板（7 天预报宽卡片）的位置。
function forecastPlacement(ballBounds, settings, workArea, widgets = [], speech = null, measured = 0) {
  return popoverPlacement(
    ballBounds,
    settings,
    workArea,
    widgets,
    FORECAST_CARD_W,
    FORECAST_CARD_H,
    FORECAST_PAD,
    FORECAST_GAP,
    speech,
    measured
  );
}

// 上岛小工具简略窗口的位置。
function widgetPlacement(ballBounds, settings, workArea, widgets = [], speech = null, measured = 0) {
  return popoverPlacement(
    ballBounds,
    settings,
    workArea,
    widgets,
    ISLAND_WIDGET_CARD_W,
    ISLAND_WIDGET_CARD_H,
    ISLAND_WIDGET_PAD,
    ISLAND_WIDGET_GAP,
    speech,
    measured,
    true
  );
}

// 日历简要面板：胶囊下方展开的日期 / 节日 / 日程卡片。
function calendarBriefPlacement(
  ballBounds,
  settings,
  workArea,
  widgets = [],
  speech = null,
  measured = 0
) {
  return popoverPlacement(
    ballBounds,
    settings,
    workArea,
    widgets,
    CALENDAR_BRIEF_CARD_W,
    CALENDAR_BRIEF_CARD_H,
    CALENDAR_BRIEF_PAD,
    CALENDAR_BRIEF_GAP,
    speech,
    measured
  );
}

// 正在播放 / 歌词卡片：和天气面板、小工具简略窗口共用胶囊对齐规则。
function nowPlayingPlacement(ballBounds, settings, workArea, widgets = [], speech = null, measured = 0) {
  return popoverPlacement(
    ballBounds,
    settings,
    workArea,
    widgets,
    340,
    320,
    16,
    18,
    speech,
    measured
  );
}

// 一句话记下：胶囊下方的输入条位置。
function quickAddPlacement(
  ballBounds,
  settings,
  workArea,
  widgets = [],
  speech = null,
  measured = 0
) {
  return popoverPlacement(
    ballBounds,
    settings,
    workArea,
    widgets,
    QUICK_ADD_CARD_W,
    QUICK_ADD_CARD_H,
    QUICK_ADD_PAD,
    QUICK_ADD_GAP,
    speech,
    measured
  );
}

// 上岛小工具右键菜单：以被右键的 chip 为锚点，优先放在胶囊下方，放不下翻到上方。
// anchor 是 chip 相对灵动岛窗口的 CSS 像素矩形（left/top/width/height）。
function islandMenuPlacement(islandBounds, workArea, anchor) {
  if (!islandBounds || !workArea) return null;
  const width = ISLAND_MENU_CARD_W + ISLAND_MENU_PAD * 2;
  const height = ISLAND_MENU_CARD_H + ISLAND_MENU_PAD * 2;
  const margin = 4;
  const left = Number(anchor && anchor.left);
  const anchorWidth = Number(anchor && anchor.width);
  const centerX = Number.isFinite(left)
    ? islandBounds.x + left + (Number.isFinite(anchorWidth) ? anchorWidth / 2 : 0)
    : islandBounds.x + islandBounds.width / 2;
  const minX = workArea.x + margin;
  const maxX = workArea.x + workArea.width - width - margin;
  const x = Math.round(Math.max(minX, Math.min(centerX - width / 2, maxX)));

  // islandBounds 是含阴影留白的整窗；菜单要贴着「胶囊可视边」而不是窗口边。
  // 窗口上下各留 ISLAND_PAD，胶囊垂直居中；从留白边再减菜单自身的透明边。
  const pillTop = islandBounds.y + ISLAND_PAD;
  const pillBottom = islandBounds.y + islandBounds.height - ISLAND_PAD;
  let placement = 'below';
  let y = Math.round(pillBottom + ISLAND_MENU_GAP - ISLAND_MENU_PAD);
  if (y + height > workArea.y + workArea.height - margin) {
    placement = 'above';
    y = Math.round(pillTop - ISLAND_MENU_GAP - height + ISLAND_MENU_PAD);
  }
  y = Math.max(workArea.y + margin, y);
  return { bounds: { x, y, width, height }, placement };
}

module.exports = {
  boundsForPosition,
  positionRange,
  stepThrow,
  ballEdges,
  ballMenuPlacement,
  islandAreaWithMenu,
  chooseSide,
  panelBounds,
  snapPosition,
  barBounds,
  barWindowBounds,
  barStart,
  islandBounds,
  islandPillHeight,
  islandContentWidth,
  islandWindowWidth,
  speechWidth,
  islandGap,
  islandHalfWidth,
  forecastPlacement,
  calendarBriefPlacement,
  widgetPlacement,
  nowPlayingPlacement,
  quickAddPlacement,
  islandMenuPlacement,
};
