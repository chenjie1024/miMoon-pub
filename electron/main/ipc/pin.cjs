// 贴图窗口与贴图右键菜单 IPC。

function registerPinIpc(ipcMain, deps) {
  const {
    pinForSender,
    getPins,
    getPinDrag,
    setPinDrag,
    clampPinDrag,
    openPinMenu,
    pinMenuForSender,
    runPinMenuAction,
    hidePinMenu,
  } = deps;

  // 贴图窗口初始化：图片只传一次。
  ipcMain.handle('pin:init', (event) => {
    const pin = pinForSender(event.sender);
    const pins = getPins();
    return pin && pins ? pins.initPayload(pin) : null;
  });

  ipcMain.handle('pin:drag-start', (event) => {
    const pin = pinForSender(event.sender);
    if (!pin || pin.win.isDestroyed()) return null;
    const drag = { pin, bounds: pin.win.getBounds() };
    setPinDrag(drag);
    return drag.bounds;
  });

  ipcMain.on('pin:drag-move', (event, payload) => {
    const pin = pinForSender(event.sender);
    const pinDrag = getPinDrag();
    if (!pin || !pinDrag || pinDrag.pin !== pin || pin.win.isDestroyed()) return;
    const dx = Number(payload && payload.dx);
    const dy = Number(payload && payload.dy);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const next = clampPinDrag({
      x: pinDrag.bounds.x + Math.round(dx),
      y: pinDrag.bounds.y + Math.round(dy),
      width: pinDrag.bounds.width,
      height: pinDrag.bounds.height,
    });
    pin.win.setPosition(next.x, next.y);
  });

  ipcMain.on('pin:drag-end', (event) => {
    if (pinForSender(event.sender)) setPinDrag(null);
  });

  // 滚轮缩放与 Ctrl+滚轮透明度。
  ipcMain.handle('pin:adjust', (event, patch) => {
    const pin = pinForSender(event.sender);
    const pins = getPins();
    if (!pin || !pins) return null;
    let snapshot = pins.snapshot(pin);
    const zoomFactor = Number(patch && patch.zoomFactor);
    if (Number.isFinite(zoomFactor) && zoomFactor > 0) {
      snapshot = pins.setZoom(pin.id, pin.zoom * zoomFactor) || snapshot;
    }
    const opacityDelta = Number(patch && patch.opacityDelta);
    if (Number.isFinite(opacityDelta) && opacityDelta !== 0) {
      snapshot = pins.adjustOpacity(pin.id, opacityDelta) || snapshot;
    }
    return snapshot;
  });

  // 贴图右键菜单。
  ipcMain.on('pin:menu', (event) => {
    const pin = pinForSender(event.sender);
    if (!pin) return;
    openPinMenu(pin.id).catch((error) => console.error('open pin menu failed', error));
  });

  ipcMain.on('pin:close', (event) => {
    const pin = pinForSender(event.sender);
    const pins = getPins();
    if (pin && pins) pins.close(pin.id);
  });

  ipcMain.handle('pin:copy', async (event) => {
    const pin = pinForSender(event.sender);
    const pins = getPins();
    return Boolean(pin && pins && (await pins.copy(pin.id)));
  });

  ipcMain.handle('pin:save-as', (event) => {
    const pin = pinForSender(event.sender);
    const pins = getPins();
    return pin && pins ? pins.saveAs(pin.id) : { ok: false };
  });

  // 贴图菜单读取状态与执行动作。
  ipcMain.handle('pin-menu:get', (event) => {
    const pins = getPins();
    if (!pinMenuForSender(event.sender) || !pins) return null;
    return pins.menuState();
  });

  ipcMain.handle('pin-menu:action', (event, action) => {
    if (!pinMenuForSender(event.sender)) return false;
    return runPinMenuAction(String(action || ''));
  });

  ipcMain.on('pin-menu:close', (event) => {
    if (pinMenuForSender(event.sender)) hidePinMenu();
  });
}

module.exports = { registerPinIpc };
