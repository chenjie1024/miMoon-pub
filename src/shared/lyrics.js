// 歌词解析：LRC 时间轴、纯文本兜底与当前行查找。
// 主进程、渲染层和 Node 测试共用这一份；不碰 DOM，也不依赖第三方库。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiLyrics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_TEXT = 1024 * 1024;
  const MAX_LINES = 5000;
  const MAX_LINE_TEXT = 8192;

  // 解析 [mm:ss]、[mm:ss.xx]、[mm:ss:xx]；非法时间返回 null。
  function parseTime(tag) {
    const text = String(tag || '').trim();
    const match = /^(\d{1,3}):(\d{1,2}(?:[.,]\d{1,3})?|(?:\d{1,2}):\d{1,3})$/.exec(text);
    if (!match) return null;
    const minutes = Number(match[1]);
    let secondsPart = match[2];
    if (/^\d{1,2}:\d{1,3}$/.test(secondsPart)) {
      const [seconds, fraction] = secondsPart.split(':');
      secondsPart = `${seconds}.${fraction}`;
    } else {
      secondsPart = secondsPart.replace(',', '.');
    }
    const seconds = Number(secondsPart);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
    if (seconds < 0 || seconds >= 60) return null;
    return minutes * 60 + seconds;
  }

  // 只读取独立的 [offset:123] 元数据行；正数表示歌词提前出现。
  function fileOffsetMs(raw) {
    let offset = 0;
    for (const line of String(raw || '').split(/\r?\n/)) {
      const match = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i.exec(line);
      if (!match) continue;
      const value = Number(match[1]);
      if (Number.isFinite(value) && Math.abs(value) <= 60000) offset = value;
      break;
    }
    return offset;
  }

  function reject() {
    return { synced: false, lines: [], rejected: true, offsetMs: 0 };
  }

  // 解析 LRC。返回的行按时间排序，空行也保留（间奏）；没有时间轴时 synced=false。
  function parseLrc(raw) {
    const text = String(raw == null ? '' : raw);
    if (text.length > MAX_TEXT) return reject();
    const body = text.replace(/^\uFEFF/, '');
    const offsetMs = fileOffsetMs(body);
    const lines = [];
    let copied = 0;
    for (const sourceLine of body.split(/\r?\n/)) {
      let rest = sourceLine;
      const times = [];
      // 一行可有多个时间戳：[00:01.00][00:05.00]同一句
      while (rest.startsWith('[')) {
        const end = rest.indexOf(']');
        if (end < 0) break;
        const tag = rest.slice(1, end);
        const time = parseTime(tag);
        if (time === null) break;
        times.push(time);
        rest = rest.slice(end + 1);
      }
      const lineText = rest.trim();
      copied += lineText.length * Math.max(1, times.length);
      if (lineText.length > MAX_LINE_TEXT || copied > MAX_TEXT * 2 || lines.length + times.length > MAX_LINES) {
        return reject();
      }
      if (!times.length) continue;
      for (const time of times) {
        lines.push({
          t: Math.max(0, time - offsetMs / 1000),
          text: lineText,
        });
      }
    }
    if (!lines.length) return { synced: false, lines: [], rejected: false, offsetMs };
    lines.sort((a, b) => a.t - b.t || a.text.localeCompare(b.text));
    return { synced: true, lines, rejected: false, offsetMs };
  }

  // 纯文本歌词不伪造时间轴；空行丢弃，保留正文。
  function parsePlain(raw) {
    const text = String(raw == null ? '' : raw);
    if (text.length > MAX_TEXT) return reject();
    const lines = [];
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const value = line.trim();
      if (!value) continue;
      // 手动导入的纯文本常带 [ti:] / [ar:] 等元数据；它们不是歌词正文。
      if (/^\[[a-z]+:[^\]]*\]$/i.test(value)) continue;
      if (value.length > MAX_LINE_TEXT || lines.length >= MAX_LINES) return reject();
      lines.push({ t: 0, text: value });
    }
    return { synced: false, lines, rejected: false, offsetMs: 0 };
  }

  // 手动导入时先按 LRC 读，没有时间戳再退回纯文本。
  function parseAny(raw) {
    const synced = parseLrc(raw);
    if (synced.synced) return synced;
    return parsePlain(raw);
  }

  // 返回当前时间应显示的行号；行的时间戳是“开始显示”的时刻。
  function findLineIndex(lines, seconds) {
    if (!Array.isArray(lines) || !lines.length) return -1;
    const now = Number(seconds);
    if (!Number.isFinite(now)) return -1;
    let low = 0;
    let high = lines.length - 1;
    let found = -1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const time = Number(lines[mid] && lines[mid].t);
      if (Number.isFinite(time) && time <= now) {
        found = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return found;
  }

  // 岛上单行展示：还没到第一句时返回空（由调用方显示歌名）；
  // 间奏空行保留上一句，避免歌词突然消失。
  function activeLineText(lines, seconds) {
    if (!Array.isArray(lines) || !lines.length) return '';
    const index = findLineIndex(lines, seconds);
    if (index < 0) return '';
    const active = String((lines[index] && lines[index].text) || '').trim();
    if (active) return active;
    for (let i = index - 1; i >= 0; i -= 1) {
      const text = String((lines[i] && lines[i].text) || '').trim();
      if (text) return text;
    }
    return '';
  }

  // 统一把用户在卡片里点的偏移夹在 ±3 秒；负数提前，正数延后。
  function clampOffset(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return Math.max(-3000, Math.min(3000, Math.round(number)));
  }

  return {
    MAX_TEXT,
    MAX_LINES,
    MAX_LINE_TEXT,
    parseTime,
    parseLrc,
    parsePlain,
    parseAny,
    findLineIndex,
    activeLineText,
    clampOffset,
  };
});
