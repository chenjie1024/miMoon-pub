// 截图选区窗口：每块屏幕一个全屏透明覆盖层，承载实时选区与标注编辑器。
// 内容保护让抓屏排除覆盖层自身，避免遮罩、选区框和工具栏进入成图。

const { BrowserWindow } = require('electron');
const { harden } = require('./harden.cjs');

// 创建覆盖整块屏幕的透明选区窗口；显示时机由主进程在元数据就绪后决定。
function createCaptureWindow({ preload, indexPath, icon, display }) {
  const { x, y, width, height } = display.bounds;
  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    show: false,
    frame: false,
    hasShadow: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    enableLargerThanScreen: true,
    title: 'miMoon 截图',
    icon,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.setMenu(null);
  win.setAlwaysOnTop(true, 'screen-saver');
  // Windows 10 2004+ 的 WDA_EXCLUDEFROMCAPTURE：抓屏时看不到这层窗口。
  try {
    win.setContentProtection(true);
  } catch (error) {
    console.error('set capture content protection failed', error);
  }
  // 覆盖层必须固定铺满当前屏幕，禁止拖动与缩放。
  win.on('will-move', (event) => event.preventDefault());
  win.on('will-resize', (event) => event.preventDefault());
  harden(win);
  win.loadFile(indexPath, { query: { window: 'capture', display: String(display.id) } });
  return win;
}

module.exports = { createCaptureWindow };
