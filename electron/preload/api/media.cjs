// 听歌状态、歌词与正在播放卡片相关的 preload API。

function createMediaApi({ ipcRenderer }) {
  return {
    // 听歌状态：只告诉球“有没有音乐在播”，不传歌名或歌词。
    getMusicState: () => ipcRenderer.invoke('ball:music-state'),
    onBallMusic: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('ball:music', listener);
      return () => ipcRenderer.removeListener('ball:music', listener);
    },
    // 歌词：灵动岛和正在播放卡片共用完整状态；进度走单独的小包。
    getLyrics: () => ipcRenderer.invoke('lyrics:get'),
    onLyricsState: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('lyrics:state', listener);
      return () => ipcRenderer.removeListener('lyrics:state', listener);
    },
    onLyricsPosition: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('lyrics:position', listener);
      return () => ipcRenderer.removeListener('lyrics:position', listener);
    },
    toggleLyricsCard: () => ipcRenderer.send('lyrics:toggle-card'),
    getNowPlaying: () => ipcRenderer.invoke('now-playing:get'),
    onNowPlayingState: (cb) => {
      const listener = (_event, value) => cb(value);
      ipcRenderer.on('now-playing:state', listener);
      return () => ipcRenderer.removeListener('now-playing:state', listener);
    },
    closeNowPlaying: () => ipcRenderer.send('now-playing:close'),
    pinNowPlaying: (value) => ipcRenderer.invoke('now-playing:pin', Boolean(value)),
    beginCardDrag: () => ipcRenderer.send('now-playing:begin-drag'),
    importLyrics: () => ipcRenderer.invoke('lyrics:import-pick'),
    retryLyrics: () => ipcRenderer.invoke('lyrics:retry'),
    searchLyrics: (query) => ipcRenderer.invoke('lyrics:search', query),
    applyLyricsCandidate: (token) => ipcRenderer.invoke('lyrics:apply-candidate', token),
    setLyricsOffset: (value) => ipcRenderer.invoke('lyrics:offset', value),
    enableLyricsOnline: () => ipcRenderer.invoke('lyrics:enable-online'),
    toggleLyricsPlayback: () => ipcRenderer.invoke('lyrics:toggle-playback'),
    controlLyricsPlayback: (action) => ipcRenderer.invoke('lyrics:media-control', action),
    clearLyricsCache: () => ipcRenderer.invoke('lyrics:clear-cache'),
  };
}

module.exports = { createMediaApi };
