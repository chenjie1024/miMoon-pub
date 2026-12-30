// 贴图管理：每张贴图一个透明置顶窗口，负责定位、缩放、透明度、置顶与保存。
// 窗口只负责渲染与交互；尺寸与位置由主进程维护，重启后不保留。

const fs = require('fs');
const path = require('path');
const { dialog, nativeImage, screen } = require('electron');
const { shotFileName, copyPng } = require('./screenshot.cjs');

const MAX_PINS = 20;
const MIN_SIDE = 28;
const MAX_ZOOM = 4;
const MIN_ZOOM = 0.1;
const MARGIN = 24;
// 贴图窗口四周留给边框与阴影的透明边距（DIP）。
const PIN_FRAME = 12;

// 把数值限制在区间内。
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// 创建贴图管理器；窗口工厂与保存目录由主进程注入。
function createPinManager({
  createPinWindow,
  preload,
  indexPath,
  icon,
  picturesPath,
  onNotify,
}) {
  const pins = [];
  let serial = 0;
  let menuTargetId = null;

  // 生成不会重复的贴图 id。
  function nextId() {
    serial += 1;
    return `pin-${serial}`;
  }

  // 按 id 查找贴图。
  function find(id) {
    return pins.find((pin) => pin.id === id) || null;
  }

  // 当前打开的贴图列表。
  function list() {
    return pins.slice();
  }

  // 贴图窗口读取的初始数据：图片只传一次；frame 是四周阴影边距。
  function initPayload(pin) {
    return { buffer: new Uint8Array(pin.buffer), frame: PIN_FRAME };
  }

  // 缩放与透明度快照。
  function snapshot(pin) {
    return { zoom: pin.zoom, opacity: pin.opacity };
  }

  // 关闭最旧的一张，控制同时存在的贴图数量。
  function closeOldest() {
    const oldest = pins[0];
    if (oldest) close(oldest.id);
  }

  // 计算贴图初始窗口尺寸：按图片物理像素换算成 DIP，并限制在工作区内。
  function initialGeometry(buffer, width, height, anchor) {
    const point = anchor
      ? { x: Math.round(anchor.x), y: Math.round(anchor.y) }
      : screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const scale = Number(display.scaleFactor) || 1;
    const naturalWidth = Math.max(MIN_SIDE, width / scale);
    const naturalHeight = Math.max(MIN_SIDE, height / scale);
    const area = display.workArea;
    // 内容区（图片）不能占满工作区，要给四周的阴影边距留位置。
    const maxWidth = Math.max(MIN_SIDE, area.width * 0.92 - PIN_FRAME * 2);
    const maxHeight = Math.max(MIN_SIDE, area.height * 0.92 - PIN_FRAME * 2);
    const zoom = Math.min(1, maxWidth / naturalWidth, maxHeight / naturalHeight);
    const cssWidth = Math.max(MIN_SIDE, Math.round(naturalWidth * zoom));
    const cssHeight = Math.max(MIN_SIDE, Math.round(naturalHeight * zoom));
    const windowWidth = cssWidth + PIN_FRAME * 2;
    const windowHeight = cssHeight + PIN_FRAME * 2;
    // 图片左上角落在截图选区 / 光标位置上，窗口再向外让出阴影边距。
    const originX = anchor ? anchor.x : point.x + 12;
    const originY = anchor ? anchor.y : point.y + 12;
    const x = clamp(
      Math.round(originX - PIN_FRAME),
      area.x + MARGIN,
      area.x + area.width - windowWidth - MARGIN
    );
    const y = clamp(
      Math.round(originY - PIN_FRAME),
      area.y + MARGIN,
      area.y + area.height - windowHeight - MARGIN
    );
    return {
      natural: { width: naturalWidth, height: naturalHeight },
      zoom: cssWidth / naturalWidth,
      bounds: { x, y, width: windowWidth, height: windowHeight },
    };
  }

  // 新建一张贴图；anchor 为截图选区在屏幕坐标下的矩形。
  function create({ buffer, layers, width, height, anchor, replaceId }) {
    const image = nativeImage.createFromBuffer(buffer);
    if (!image || image.isEmpty()) {
      if (typeof onNotify === 'function') onNotify('贴图失败：图片数据为空');
      return null;
    }
    // 编辑在原窗口内生效，保留位置、缩放、透明度与置顶状态，避免触发 20 张淘汰。
    const existing = replaceId && find(replaceId);
    if (existing && !existing.win.isDestroyed()) {
      const bounds = existing.win.getBounds();
      const previous = existing.natural;
      existing.buffer = buffer;
      existing.layers = layers;
      existing.natural = initialGeometry(buffer, width, height, bounds).natural;
      if (previous.width !== existing.natural.width || previous.height !== existing.natural.height) {
        setZoom(replaceId, existing.zoom);
      }
      existing.win.webContents.reload();
      return existing;
    }
    if (pins.length >= MAX_PINS) closeOldest();
    const geometry = initialGeometry(buffer, width, height, anchor);
    const win = createPinWindow({
      preload,
      indexPath,
      icon,
      bounds: geometry.bounds,
    });
    const pin = {
      id: nextId(),
      win,
      buffer,
      layers,
      width: geometry.bounds.width,
      height: geometry.bounds.height,
      natural: geometry.natural,
      zoom: geometry.zoom,
      opacity: 1,
      alwaysOnTop: true,
    };
    pins.push(pin);

    win.setAlwaysOnTop(true, 'floating');
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      win.show();
      win.focus();
    });
    win.on('closed', () => {
      const index = pins.indexOf(pin);
      if (index >= 0) pins.splice(index, 1);
      if (menuTargetId === pin.id) menuTargetId = null;
    });
    return pin;
  }

  // 按缩放比例调整窗口尺寸，保持中心点不变并留在工作区内。
  function setZoom(id, zoom) {
    const pin = find(id);
    if (!pin || pin.win.isDestroyed()) return null;
    const requested = Number(zoom);
    if (!Number.isFinite(requested)) return snapshot(pin);
    const bounded = clamp(requested, MIN_ZOOM, MAX_ZOOM);
    const cssWidth = Math.max(
      MIN_SIDE,
      Math.round(pin.natural.width * bounded)
    );
    const cssHeight = Math.max(
      MIN_SIDE,
      Math.round(pin.natural.height * bounded)
    );
    const windowWidth = cssWidth + PIN_FRAME * 2;
    const windowHeight = cssHeight + PIN_FRAME * 2;
    const bounds = pin.win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const area = display.workArea;
    const x = clamp(
      Math.round(bounds.x + (bounds.width - windowWidth) / 2),
      area.x + MARGIN,
      area.x + area.width - windowWidth - MARGIN
    );
    const y = clamp(
      Math.round(bounds.y + (bounds.height - windowHeight) / 2),
      area.y + MARGIN,
      area.y + area.height - windowHeight - MARGIN
    );
    pin.zoom = cssWidth / pin.natural.width;
    pin.width = windowWidth;
    pin.height = windowHeight;
    pin.win.setBounds({ x, y, width: windowWidth, height: windowHeight });
    return snapshot(pin);
  }

  // 透明度增减，范围 20%–100%。
  function adjustOpacity(id, delta) {
    const pin = find(id);
    if (!pin || pin.win.isDestroyed()) return null;
    const next = clamp(Math.round((pin.opacity + delta) * 20) / 20, 0.2, 1);
    pin.opacity = next;
    pin.win.setOpacity(next);
    return snapshot(pin);
  }

  // 切换置顶。
  function toggleAlwaysOnTop(id) {
    const pin = find(id);
    if (!pin || pin.win.isDestroyed()) return null;
    pin.alwaysOnTop = !pin.alwaysOnTop;
    pin.win.setAlwaysOnTop(pin.alwaysOnTop, 'floating');
    return snapshot(pin);
  }

  // 复制贴图到剪贴板。
  async function copy(id) {
    const pin = find(id);
    if (!pin) return false;
    return copyPng(pin.buffer);
  }

  // 另存为 PNG。
  async function saveAs(id) {
    const pin = find(id);
    if (!pin || pin.win.isDestroyed()) return { ok: false };
    const defaultDir = (typeof picturesPath === 'function' && picturesPath()) || '';
    const defaultName = shotFileName(new Date()).replace(/^miMoon_/, 'miMoon_pin_');
    const result = await dialog.showSaveDialog(pin.win, {
      title: '保存贴图',
      defaultPath: defaultDir ? path.join(defaultDir, defaultName) : defaultName,
      filters: [{ name: 'PNG 图片', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(result.filePath, pin.buffer);
      return { ok: true, path: result.filePath };
    } catch (error) {
      if (typeof onNotify === 'function') onNotify('保存贴图失败');
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  // 关闭一张贴图。
  function close(id) {
    const pin = find(id);
    if (!pin) return false;
    if (!pin.win.isDestroyed()) pin.win.close();
    const index = pins.indexOf(pin);
    if (index >= 0) pins.splice(index, 1);
    if (menuTargetId === id) menuTargetId = null;
    return true;
  }

  // 关闭全部贴图（退出应用时使用）。
  function closeAll() {
    for (const pin of pins.slice()) {
      if (!pin.win.isDestroyed()) pin.win.close();
    }
    pins.length = 0;
    menuTargetId = null;
  }

  // 记录右键菜单当前作用的贴图。
  function setMenuTarget(id) {
    const pin = find(id);
    menuTargetId = pin ? pin.id : null;
    return pin ? menuState() : null;
  }

  // 右键菜单展示所需状态。
  function menuState() {
    const pin = menuTargetId ? find(menuTargetId) : null;
    if (!pin) return null;
    return {
      id: pin.id,
      alwaysOnTop: pin.alwaysOnTop,
      zoom: Math.round(pin.zoom * 100),
      opacity: Math.round(pin.opacity * 100),
    };
  }

  // 当前菜单目标 id。
  function menuId() {
    return menuTargetId;
  }

  return {
    list,
    initPayload,
    snapshot,
    create,
    setZoom,
    adjustOpacity,
    toggleAlwaysOnTop,
    copy,
    saveAs,
    close,
    closeAll,
    setMenuTarget,
    menuState,
    menuId,
  };
}

module.exports = { createPinManager };
