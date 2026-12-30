// 灵动岛、天气、上岛小工具与岛内菜单相关的 preload API。

function createIslandApi({ ipcRenderer }) {
  return {
    getIsland: () => ipcRenderer.invoke('island:get'),
    onIslandState: (cb) => ipcRenderer.on('island:state', (_e, value) => cb(value)),
    onIslandWidgets: (cb) => ipcRenderer.on('island:widgets', (_e, value) => cb(value)),
    getWeather: () => ipcRenderer.invoke('weather:get'),
    refreshWeather: () => ipcRenderer.invoke('weather:refresh'),
    onWeatherState: (cb) => ipcRenderer.on('weather:state', (_e, value) => cb(value)),
    setIslandInteractive: (value) => ipcRenderer.send('island:interactive', value),
    // 胶囊实测宽度：主进程按它伸缩灵动岛窗口，长标题不再被裁。
    setIslandWidth: (width) => ipcRenderer.send('island:width', width),
    toggleForecast: () => ipcRenderer.send('island:forecast-toggle'),
    getForecast: () => ipcRenderer.invoke('forecast:get'),
    selectWeatherRegion: (id) => ipcRenderer.invoke('forecast:select', id),
    closeForecast: () => ipcRenderer.send('forecast:close'),
    onForecastState: (cb) =>
      ipcRenderer.on('forecast:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE forecast:state ' + String((error && error.stack) || error));
        }
      }),
    toggleIslandWidget: (id) => ipcRenderer.send('island:widget-toggle', id),
    getIslandWidget: () => ipcRenderer.invoke('island-widget:get'),
    toggleSalaryVisibility: () => ipcRenderer.send('island-widget:toggle-salary'),
    closeIslandWidget: () => ipcRenderer.send('island-widget:close'),
    onIslandWidgetState: (cb) =>
      ipcRenderer.on('island-widget:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE island-widget:state ' + String((error && error.stack) || error));
        }
      }),
    // 灵动岛说话：主进程把一句台词塞进胶囊，点一下胶囊（或超时）收起。
    onIslandSpeech: (cb) =>
      ipcRenderer.on('island:say', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE island:say ' + String((error && error.stack) || error));
        }
      }),
    dismissIslandSpeech: () => ipcRenderer.send('island:speech-dismiss'),
    // 上岛小工具右键菜单：打开、读取与动作。
    openIslandWidgetMenu: (payload) => ipcRenderer.send('island:widget-menu', payload),
    openLyricsMenu: (payload) => ipcRenderer.send('lyrics:menu', payload),
    getIslandMenu: () => ipcRenderer.invoke('island-menu:get'),
    islandMenuAction: (action) => ipcRenderer.invoke('island-menu:action', action),
    closeIslandMenu: () => ipcRenderer.send('island-menu:close'),
    onIslandMenuState: (cb) =>
      ipcRenderer.on('island-menu:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE island-menu:state ' + String((error && error.stack) || error));
        }
      }),
    onIslandSchedule: (cb) => ipcRenderer.on('island:schedule', (_e, value) => cb(value)),
  };
}

module.exports = { createIslandApi };
