// 天气面板窗口：胶囊下方展开的 7 天预报，可切换地区。
// 窗口为透明置顶卡片，内部由 forecast 视图渲染；位置由主进程按胶囊实时计算。

const { BrowserWindow } = require('electron');
const {
  FORECAST_CARD_W,
  FORECAST_CARD_H,
  FORECAST_PAD,
} = require('../constants.cjs');
const { harden } = require('./harden.cjs');

// 创建可交互的天气面板窗口。
function createForecastWindow({ preload, indexPath, icon }) {
  const win = new BrowserWindow({
    width: FORECAST_CARD_W + FORECAST_PAD * 2,
    height: FORECAST_CARD_H + FORECAST_PAD * 2,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    icon,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.setAlwaysOnTop(true, 'floating');
  harden(win);
  win.loadFile(indexPath, { query: { window: 'forecast' } });
  return win;
}

module.exports = { createForecastWindow };
