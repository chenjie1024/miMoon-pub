// 托盘菜单控制器：系统托盘图标、自绘菜单窗口、状态快照与动作分发。
// 从主进程入口拆出，入口只注入窗口与业务动作回调，菜单生命周期留在本模块。

const { createAutoStart } = require('./auto-start.cjs');

function createTrayMenuController({
  app,
  screen,
  Tray,
  nativeImage,
  createTrayMenuWindow,
  preload,
  indexPath,
  iconPath,
  rootDir,
  windowWidth,
  windowHeight,
  windowMargin,
  getSettings,
  isNoteOpen,
  getNoteClickThrough,
  getUpdaterState,
  getNetworkState,
  actions,
}) {
  let tray = null;
  let win = null;
  let ready = null;
  let shownAt = 0;
  let hiddenAt = 0;
  let placement = 'bottom';
  const autoStart = createAutoStart({ app, rootDir });

  // 托盘里的更新入口文案。
  function updateMenuLabel() {
    const state = getUpdaterState();
    if (!state) return '检查更新';
    if (state.latest && ['available', 'downloading', 'ready'].includes(state.phase)) {
      if (state.phase === 'downloading' && state.download) {
        return `下载更新 ${state.download.percent || 0}%`;
      }
      if (state.phase === 'ready') return `更新待安装 ${state.latest.version}…`;
      return `发现新版本 ${state.latest.version}…`;
    }
    if (state.phase === 'applying') return '正在应用更新…';
    return '检查更新';
  }

  // 托盘菜单当前状态（自绘菜单通过 IPC 读取）。
  function state() {
    return {
      autoStart: autoStart.read(),
      pureMode: getSettings().pureMode === true,
      noteOpen: isNoteOpen(),
      clickThrough: Boolean(getNoteClickThrough()),
      updateLabel: updateMenuLabel(),
      placement,
      network: getNetworkState(),
    };
  }

  // 校验 IPC 发送方是否属于托盘菜单窗口。
  function forSender(sender) {
    if (!win || win.isDestroyed()) return null;
    return sender === win.webContents ? win : null;
  }

  // 状态变化时刷新已打开的菜单。
  function update(patch) {
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    win.webContents.send('tray-menu:state', patch || state());
  }

  // 当前菜单窗口（截图等其它编排逻辑需要临时隐藏它）。
  function window() {
    return win;
  }

  // 计算菜单窗口位置：默认贴在托盘上方，兼容顶部任务栏。
  function bounds() {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const workArea = display.workArea;
    const width = windowWidth;
    const height = windowHeight;
    const margin = windowMargin;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const bottomTaskbar = point.y >= workArea.y + workArea.height - 2;
    const topTaskbar = point.y <= workArea.y + 2;
    let nextPlacement = 'bottom';
    let y;
    if (bottomTaskbar) {
      y = workArea.y + workArea.height - height;
    } else if (topTaskbar) {
      nextPlacement = 'top';
      y = workArea.y;
    } else {
      y = point.y - height * 0.6;
    }
    const x = point.x + 12 - (width - margin);
    return {
      x: Math.round(clamp(x, workArea.x + 4, workArea.x + workArea.width - width - 4)),
      y: Math.round(clamp(y, workArea.y + 4, workArea.y + workArea.height - height - 4)),
      width,
      height,
      placement: nextPlacement,
    };
  }

  // 懒加载托盘菜单窗口。
  function ensure() {
    if (win && !win.isDestroyed()) return ready || Promise.resolve();
    win = createTrayMenuWindow({ preload, indexPath, icon: iconPath });
    ready = new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      win.webContents.once('did-finish-load', done);
      if (!win.webContents.isLoadingMainFrame()) done();
      setTimeout(done, 600);
    });
    win.on('blur', () => {
      if (Date.now() - shownAt < 160) return;
      hide(true);
    });
    win.on('closed', () => {
      win = null;
      ready = null;
    });
    return ready;
  }

  // 隐藏托盘菜单；只有失焦关闭才记录时间，避免同一次托盘右键刚失焦又立刻重开。
  function hide(markGuard = false) {
    if (markGuard) hiddenAt = Date.now();
    if (win && !win.isDestroyed()) win.hide();
  }

  // 打开或切换托盘菜单；source 为 tray 时避免同一次右键失焦后又立刻重开。
  async function open(source = 'api') {
    if (win && !win.isDestroyed() && win.isVisible()) {
      hide(true);
      return;
    }
    if (source === 'tray' && Date.now() - hiddenAt < 260) return;
    try {
      await ensure();
    } catch (error) {
      console.error('open tray menu failed', error);
      return;
    }
    if (!win || win.isDestroyed()) return;
    const { placement: nextPlacement, ...nextBounds } = bounds();
    placement = nextPlacement;
    win.setBounds(nextBounds);
    shownAt = Date.now();
    win.webContents.send('tray-menu:state', state());
    win.show();
    win.focus();
  }

  // 执行托盘菜单动作；未知动作返回 false，由 IPC 层回给渲染层。
  function runAction(action) {
    hide();
    if (action === 'autostart') {
      autoStart.set(!autoStart.read());
      return true;
    }
    const handler = actions && actions[action];
    if (typeof handler !== 'function') return false;
    handler();
    return true;
  }

  // 创建系统托盘；右键菜单由自绘窗口接管。用户明确要求纯净模式下左键仍可打开工作台。
  function create() {
    if (tray) return;
    const icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
      console.error('tray icon unavailable', iconPath);
      return;
    }
    tray = new Tray(icon);
    tray.setToolTip('miMoon');
    tray.on('click', () => {
      actions.workbench();
    });
    tray.on('right-click', () => open('tray').catch(console.error));
  }

  // 退出流程只销毁系统托盘图标，菜单窗口由 Electron 统一销毁。
  function dispose() {
    if (tray) {
      tray.destroy();
      tray = null;
    }
  }

  return { state, forSender, update, window, hide, open, runAction, create, dispose };
}

module.exports = { createTrayMenuController };
