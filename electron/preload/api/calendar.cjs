// 日历窗口、日历小窗与日历简要面板相关的 preload API。

function createCalendarApi({ ipcRenderer }) {
  return {
    toggleCalendarBrief: () => ipcRenderer.send('island:calendar-toggle'),
    // 日历简要面板：读取今天与未来日程、关闭、订阅数据变化。
    getCalendarBrief: () => ipcRenderer.invoke('calendar-brief:get'),
    saveCalendarBriefEntry: (entry) => ipcRenderer.invoke('calendar-brief:entry-save', entry),
    closeCalendarBrief: () => ipcRenderer.send('calendar-brief:close'),
    onCalendarBriefState: (cb) =>
      ipcRenderer.on('calendar-brief:state', (_e, value) => {
        try {
          cb(value);
        } catch (error) {
          console.error('BRIDGE calendar-brief:state ' + String((error && error.stack) || error));
        }
      }),
    // miMoon 日历窗口：日记、日程、标签与统计。
    openCalendar: (day) => ipcRenderer.send('calendar:open', day ? { day } : {}),
    getCalendar: () => ipcRenderer.invoke('calendar:get'),
    saveCalendarEntry: (entry) => ipcRenderer.invoke('calendar:entry-save', entry),
    deleteCalendarEntry: (id) => ipcRenderer.invoke('calendar:entry-delete', id),
    saveCalendarTags: (tags) => ipcRenderer.invoke('calendar:tags-save', tags),
    saveCalendarSettings: (patch) => ipcRenderer.invoke('calendar:settings-save', patch),
    getCalendarWindowState: () => ipcRenderer.invoke('calendar:window-state'),
    minimizeCalendar: () => ipcRenderer.send('calendar:minimize'),
    toggleCalendarMaximize: () => ipcRenderer.send('calendar:toggle-maximize'),
    closeCalendar: () => ipcRenderer.send('calendar:close'),
    onCalendarWindowState: (cb) => ipcRenderer.on('calendar:state', (_e, value) => cb(value)),
    onCalendarChanged: (cb) => ipcRenderer.on('calendar:changed', (_e, value) => cb(value)),
    onCalendarFocusDay: (cb) => ipcRenderer.on('calendar:focus-day', (_e, value) => cb(value)),
    calendarReady: () => ipcRenderer.send('calendar:ready'),
    onCalendarDataChanged: (cb) => ipcRenderer.on('calendar:data-changed', () => cb()),
    // 桌面日历小窗：与「上岛」并列的第三种组件形态。
    toggleCalendarDesktop: () => ipcRenderer.send('calendar-desktop:toggle'),
    getCalendarDesktop: () => ipcRenderer.invoke('calendar-desktop:get'),
    patchCalendarDesktop: (patch) => ipcRenderer.invoke('calendar-desktop:patch', patch),
    closeCalendarDesktop: () => ipcRenderer.send('calendar-desktop:close'),
  };
}

module.exports = { createCalendarApi };
