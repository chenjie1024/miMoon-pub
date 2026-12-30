// 天气与预报面板 IPC：按窗口来源校验，切换地区时同步设置与灵动岛。

function registerWeatherIpc(ipcMain, deps) {
  const {
    senderIs,
    getPanelWindow,
    getIslandWindow,
    getForecastWindow,
    forecastPayload,
    closeForecast,
    getSettings,
    saveSettings,
    getWeather,
    getLastWeatherState,
  } = deps;

  // 天气面板读取设置、天气与当前展开方向。
  ipcMain.handle('forecast:get', (event) => {
    if (!senderIs(event, getForecastWindow())) return null;
    return forecastPayload();
  });

  // 天气面板切换地区：写回设置并让胶囊同步 active 地区。
  ipcMain.handle('forecast:select', (event, regionId) => {
    if (!senderIs(event, getForecastWindow())) return null;
    const id = String(regionId || '');
    const settings = getSettings();
    const regions = Array.isArray(settings.islandWeatherRegions)
      ? settings.islandWeatherRegions
      : [];
    if (!regions.some((region) => region.id === id)) return null;
    saveSettings({ ...settings, islandWeatherActive: id });
    const weather = getWeather();
    return getLastWeatherState() || (weather ? weather.snapshot() : null);
  });

  // 天气面板关闭（关闭按钮 / Esc）。
  ipcMain.on('forecast:close', (event) => {
    if (!senderIs(event, getForecastWindow())) return;
    closeForecast();
  });

  // 设置页、灵动岛与天气面板读取天气状态。
  ipcMain.handle('weather:get', (event) => {
    if (
      !senderIs(event, getPanelWindow()) &&
      !senderIs(event, getIslandWindow()) &&
      !senderIs(event, getForecastWindow())
    ) {
      return null;
    }
    const weather = getWeather();
    return getLastWeatherState() || (weather ? weather.snapshot() : null);
  });

  // 手动刷新天气：立即返回当前（通常是 loading）快照，结果走广播。
  ipcMain.handle('weather:refresh', (event) => {
    if (!senderIs(event, getPanelWindow()) && !senderIs(event, getForecastWindow())) return null;
    const weather = getWeather();
    if (!weather) return null;
    weather.refresh().catch((error) => console.error('refresh weather failed', error));
    return weather.snapshot();
  });
}

module.exports = { registerWeatherIpc };
