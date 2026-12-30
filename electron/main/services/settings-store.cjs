// 本地设置存储：读取、校验、原子写入与备份。

const fs = require('fs');
const path = require('path');
const {
  DEFAULTS,
  BALL_COLORS,
  MESSAGE_APPS,
  BALL_MENU_ITEMS,
  BALL_MENU_MAX,
} = require('../constants.cjs');
const { resolveDatabase } = require('../db/database.cjs');
const {
  normalizeAccelerator,
  normalizeMouseButton,
} = require('../../../src/shared/shortcuts.js');
const calendarFormat = require('../../../src/shared/calendar-format.js');
const { sanitizeSecretBlob } = require('./secret-codec.cjs');

const AVOID_APPS = ['chrome', 'edge'];

// 校验十六进制颜色，非法时回退默认值。
function hex(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : fallback;
}

// 将边距数值限制在允许范围内。
function margin(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return DEFAULTS.ballMargin;
  return Math.max(0, Math.min(32, Math.round(number)));
}

// 规范化自定义避让进程名。
function processName(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '')
    .replace(/[^a-z0-9._ -]/g, '')
    .slice(0, 40);
}

// 清洗、去重并限制避让进程列表。
function processList(value) {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map(processName).filter(Boolean))).slice(0, 20);
}

// 把数值取整并限制在区间内。
function clampInteger(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
}

// 清洗 HH:MM 格式的本地时间。
function clock(value, fallback) {
  const text = String(value || '').trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return match ? `${match[1]}:${match[2]}` : fallback;
}

// 快捷键：空字符串表示不绑定；非法组合按未绑定处理，避免主进程注册失败的组合留在设置里。
function accelerator(value, fallback) {
  if (value == null) return fallback;
  const text = String(value).trim();
  if (!text) return '';
  return normalizeAccelerator(text);
}

// 截图保存目录：只接受绝对路径，留空表示使用图片目录下的 miMoon。
function shotDirectory(value) {
  const text = String(value == null ? '' : value)
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!text || text.length > 260) return '';
  return path.isAbsolute(text) ? text : '';
}

// 本地搜索范围：只保留绝对路径，去重并移除被外层目录覆盖的子目录。
function searchRootList(value) {
  const raw = [];
  const seen = new Set();
  for (const item of Array.isArray(value) ? value : []) {
    const text = String(item == null ? '' : item)
      .trim()
      .replace(/^["']|["']$/g, '');
    if (!text || text.length > 260 || !path.isAbsolute(text)) continue;
    let resolved = '';
    try {
      resolved = path.resolve(text);
    } catch {
      continue;
    }
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    raw.push(resolved);
  }
  raw.sort((left, right) => left.length - right.length);
  const kept = [];
  for (const root of raw) {
    const lower = root.toLowerCase();
    const covered = kept.some((parent) => {
      const parentLower = parent.toLowerCase();
      if (lower === parentLower) return true;
      const prefix = parentLower.endsWith(path.sep) ? parentLower : parentLower + path.sep;
      return lower.startsWith(prefix);
    });
    if (!covered) kept.push(root);
  }
  return kept.slice(0, 20);
}

// 清洗通知悬停文案：单行、限长，空值回退默认文案。
function noticeText(value, fallback) {  const text = String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return text || fallback;
}

const MESSAGE_APP_MAX = 10;
const MESSAGE_CUSTOM_MAX = 5;

// 消息应用 id：只保留小写字母、数字、下划线和连字符。
function messageAppId(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40);
}

// 消息应用路径：只接受绝对路径；留空表示尚未检测到。
function messageAppPath(value) {
  const text = String(value == null ? '' : value)
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!text || text.length > 260) return '';
  return path.isAbsolute(text) ? text : '';
}

// 消息应用显示名：单行、最多 16 字；空值回退到程序名。
function messageAppName(value, fallback) {
  const text = String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return text || fallback || '自定义应用';
}

// 清洗消息应用列表：5 个预置应用始终存在，另有最多 5 个自定义应用。
function messageApps(value) {
  const raw = Array.isArray(value) ? value : [];
  const stored = new Map();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = messageAppId(item.id);
    if (!id || stored.has(id)) continue;
    stored.set(id, item);
  }

  const list = [];
  for (const preset of MESSAGE_APPS) {
    const item = stored.get(preset.id);
    stored.delete(preset.id);
    list.push({
      id: preset.id,
      name: preset.name,
      path: item ? messageAppPath(item.path) : '',
      enabled: item ? item.enabled !== false : true,
      custom: false,
    });
  }

  let customCount = 0;
  for (const [id, item] of stored) {
    if (list.length >= MESSAGE_APP_MAX || customCount >= MESSAGE_CUSTOM_MAX) break;
    if (item.custom === false) continue;
    const appPath = messageAppPath(item.path);
    if (!item.name && !appPath) continue;
    const fallback = appPath ? path.basename(appPath, path.extname(appPath)) : '';
    list.push({
      id,
      name: messageAppName(item.name, fallback),
      path: appPath,
      enabled: item.enabled !== false,
      custom: true,
    });
    customCount += 1;
  }
  return list;
}

// 清洗天气城市名：单行、限长；空字符串表示自动定位。
function cityName(value) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

const MAX_WEATHER_REGIONS = 6;

// 讯飞应用 ID：只接受字母数字，长度按 8–64 限制。
function translateAppId(value) {
  const text = String(value == null ? '' : value).trim();
  return /^[A-Za-z0-9]{8,64}$/.test(text) ? text : '';
}

// 地区显示名：单行、12 个字符以内。
function regionLabel(value, fallback) {
  const text = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12);
  return text || fallback;
}

// 清洗多地区天气列表：最多 6 个、城市去重、只保留一个自动定位；
// 旧版本只存 islandWeatherCity 时自动迁移成一个地区。
function weatherRegions(value, legacyCity) {
  const raw = Array.isArray(value) ? value : [];
  const list = [];
  const ids = new Set();
  const cities = new Set();
  let hasAuto = false;

  for (let index = 0; index < raw.length && list.length < MAX_WEATHER_REGIONS; index += 1) {
    const item = raw[index];
    if (!item || typeof item !== 'object') continue;
    const city = cityName(item.city);
    const auto = city === '';
    if (auto && hasAuto) continue;
    if (!auto && cities.has(city.toLowerCase())) continue;

    let id = String(item.id == null ? '' : item.id)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 40);
    if (auto) id = 'auto';
    if (!id || ids.has(id)) id = `region-${index + 1}`;
    if (ids.has(id)) id = `region-${index + 1}-${list.length}`;

    ids.add(id);
    if (auto) hasAuto = true;
    else cities.add(city.toLowerCase());
    list.push({
      id,
      name: regionLabel(item.name, auto ? '自动定位' : city),
      city,
    });
  }

  if (!list.length && legacyCity) {
    list.push({ id: 'city-legacy', name: regionLabel(legacyCity, legacyCity), city: legacyCity });
  }
  if (!list.length) {
    list.push({ id: 'auto', name: '自动定位', city: '' });
  }
  return list;
}

// 只接受白名单内的菜单入口，去重并按固定顺序排列；空列表回退默认，最多六个。
function normalizeBallMenuItems(value) {
  if (!Array.isArray(value)) return [...DEFAULTS.ballMenuItems];
  const wanted = new Set(value);
  const list = BALL_MENU_ITEMS.filter((action) => wanted.has(action)).slice(0, BALL_MENU_MAX);
  return list.length ? list : [...DEFAULTS.ballMenuItems];
}

// 清洗设置对象并补齐默认值。
function sanitize(input = {}) {
  const next = { ...DEFAULTS, ...input };
  const workStart = clock(next.noticeWorkStart, DEFAULTS.noticeWorkStart);
  const workEnd = clock(next.noticeWorkEnd, DEFAULTS.noticeWorkEnd);
  const orderedWindow = workStart < workEnd;
  // 截图 / 贴图快捷键是单一绑定：键盘组合与鼠标侧键二选一，侧键优先。
  const shotMouse = normalizeMouseButton(next.shotMouseButton);
  const pinMouse = normalizeMouseButton(next.pinMouseButton);
  const shotKey = accelerator(next.shotHotkey, DEFAULTS.shotHotkey);
  const pinKey = accelerator(next.pinHotkey, DEFAULTS.pinHotkey);
  const regions = weatherRegions(next.islandWeatherRegions, cityName(next.islandWeatherCity));
  const activeRegion = regions.some((region) => region.id === next.islandWeatherActive)
    ? next.islandWeatherActive
    : regions[0].id;
  return {
    size: Math.max(12, Math.min(140, Math.round(Number(next.size) || DEFAULTS.size))),
    ballShape: ['round', 'pill'].includes(next.ballShape) ? next.ballShape : DEFAULTS.ballShape,
    ballRadius: Number.isFinite(Number(next.ballRadius))
      ? Math.max(0, Math.min(100, Math.round(Number(next.ballRadius))))
      : DEFAULTS.ballRadius,
    pillWidth: Number.isFinite(Number(next.pillWidth))
      ? Math.max(40, Math.min(400, Math.round(Number(next.pillWidth))))
      : DEFAULTS.pillWidth,
    pillHeight: Number.isFinite(Number(next.pillHeight))
      ? Math.max(40, Math.min(280, Math.round(Number(next.pillHeight))))
      : DEFAULTS.pillHeight,
    pillRadius: Number.isFinite(Number(next.pillRadius))
      ? Math.max(0, Math.min(100, Math.round(Number(next.pillRadius))))
      : DEFAULTS.pillRadius,
    ballColor: BALL_COLORS.includes(next.ballColor) ? next.ballColor : DEFAULTS.ballColor,
    ballMaterial: ['classic', 'milk', 'ash', 'glass', 'ink'].includes(next.ballMaterial)
      ? next.ballMaterial
      : DEFAULTS.ballMaterial,
    eyeColor: hex(next.eyeColor, DEFAULTS.eyeColor),
    handsEnabled: next.handsEnabled === true,
    handsTypingEnabled: next.handsTypingEnabled === true,
    handsKeycapsEnabled: next.handsKeycapsEnabled !== false,
    handsFollowEnabled: next.handsFollowEnabled !== false,
    ballExpressionEnabled: next.ballExpressionEnabled !== false,
    ballMotionLevel: ['quiet', 'standard', 'lively'].includes(next.ballMotionLevel)
      ? next.ballMotionLevel
      : DEFAULTS.ballMotionLevel,
    ballSpeakEnabled: next.ballSpeakEnabled !== false,
    ballMusicDance: next.ballMusicDance !== false,
    lyricsEnabled: next.lyricsEnabled === true,
    lyricsMode: next.lyricsMode === 'takeover' ? 'takeover' : 'chip',
    lyricsOnlineMatch: next.lyricsOnlineMatch === true,
    lyricsCardPlayback: next.lyricsCardPlayback === true,
    lyricsCardPinned: next.lyricsCardPinned === true,
    lyricsCardPlaced: next.lyricsCardPlaced === true,
    lyricsCardX: clampInteger(next.lyricsCardX, -100000, 100000, 0),
    lyricsCardY: clampInteger(next.lyricsCardY, -100000, 100000, 0),
    lyricsTakeoverWidth: next.lyricsTakeoverWidth === 'fixed' ? 'fixed' : 'auto',
    lyricsScript: ['original', 'simplified', 'traditional'].includes(next.lyricsScript)
      ? next.lyricsScript
      : DEFAULTS.lyricsScript,
    ballThrowEnabled: next.ballThrowEnabled !== false,
    ballMenuItems: normalizeBallMenuItems(next.ballMenuItems),
    theme: ['light', 'dark', 'system'].includes(next.theme) ? next.theme : DEFAULTS.theme,
    position: ['free', 'top', 'left', 'right'].includes(next.position)
      ? next.position
      : DEFAULTS.position,
    x: Number.isFinite(next.x) ? Math.round(next.x) : null,
    y: Number.isFinite(next.y) ? Math.round(next.y) : null,
    ballMargin: margin(next.ballMargin),
    barMargin: margin(next.barMargin),
    avoidEnabled: Boolean(next.avoidEnabled),
    avoidAll: Boolean(next.avoidAll),
    avoidApps: Array.isArray(next.avoidApps)
      ? next.avoidApps.filter((id) => AVOID_APPS.includes(id))
      : [...DEFAULTS.avoidApps],
    avoidCustom: processList(next.avoidCustom),
    barColor: hex(next.barColor, DEFAULTS.barColor),
    barLength: Math.max(48, Math.min(240, Math.round(Number(next.barLength) || DEFAULTS.barLength))),
    barThickness: Math.max(8, Math.min(24, Math.round(Number(next.barThickness) || DEFAULTS.barThickness))),
    updateAutoCheck: next.updateAutoCheck !== false,
    updateAutoOpen: next.updateAutoOpen !== false,
    pureMode: next.pureMode === true,
    noticeSedentaryEnabled: next.noticeSedentaryEnabled !== false,
    noticeSedentaryInterval: clampInteger(
      next.noticeSedentaryInterval,
      20,
      120,
      DEFAULTS.noticeSedentaryInterval
    ),
    noticeSedentaryText: noticeText(
      next.noticeSedentaryText,
      DEFAULTS.noticeSedentaryText
    ),
    noticeWaterEnabled: next.noticeWaterEnabled !== false,
    noticeWaterMode: ['goal', 'interval'].includes(next.noticeWaterMode)
      ? next.noticeWaterMode
      : DEFAULTS.noticeWaterMode,
    noticeWaterInterval: clampInteger(
      next.noticeWaterInterval,
      20,
      180,
      DEFAULTS.noticeWaterInterval
    ),
    noticeWaterGoalMl: clampInteger(
      next.noticeWaterGoalMl,
      500,
      5000,
      DEFAULTS.noticeWaterGoalMl
    ),
    noticeWaterCupMl: clampInteger(
      next.noticeWaterCupMl,
      30,
      500,
      DEFAULTS.noticeWaterCupMl
    ),
    noticeWaterText: noticeText(next.noticeWaterText, DEFAULTS.noticeWaterText),
    noticeWorkEnabled: next.noticeWorkEnabled !== false,
    noticeWorkStart: orderedWindow ? workStart : DEFAULTS.noticeWorkStart,
    noticeWorkEnd: orderedWindow ? workEnd : DEFAULTS.noticeWorkEnd,
    noticeWeekdaysOnly: next.noticeWeekdaysOnly !== false,
    noticeBarMode: ['bar', 'expand', 'silent'].includes(next.noticeBarMode)
      ? next.noticeBarMode
      : DEFAULTS.noticeBarMode,
    noticeAutoDismiss: clampInteger(
      next.noticeAutoDismiss,
      0,
      30,
      DEFAULTS.noticeAutoDismiss
    ),
    noticeAutoDismissMigrated: next.noticeAutoDismissMigrated !== false,
    noticeQuietFullscreen: next.noticeQuietFullscreen !== false,
    noticeQuietFocus: next.noticeQuietFocus !== false,
    careEnabled: next.careEnabled !== false,
    // 划词翻译：默认关闭，在设置 → 翻译里显式打开；凭据只存密文。
    translateEnabled: next.translateEnabled === true,
    translateConsent: next.translateConsent === true,
    translateDirection: ['cn-en', 'en-cn', 'auto'].includes(next.translateDirection)
      ? next.translateDirection
      : DEFAULTS.translateDirection,
    translateClipboardFallback: next.translateClipboardFallback !== false,
    translateAppId: translateAppId(next.translateAppId),
    translateKeyEnc: sanitizeSecretBlob(next.translateKeyEnc),
    translateSecretEnc: sanitizeSecretBlob(next.translateSecretEnc),
    messageEnabled: next.messageEnabled !== false,
    messageApps: messageApps(next.messageApps),
    messageMaxBalls: clampInteger(
      next.messageMaxBalls,
      1,
      5,
      DEFAULTS.messageMaxBalls
    ),
    shotHotkey: shotMouse ? '' : shotKey,
    pinHotkey: pinMouse ? '' : pinKey,
    shotMouseButton: shotMouse,
    pinMouseButton: pinMouse,
    shotHistoryLimit: clampInteger(next.shotHistoryLimit, 0, 50, DEFAULTS.shotHistoryLimit),
    shotAutoSave: next.shotAutoSave === true,
    shotSaveDir: shotDirectory(next.shotSaveDir),
    shotHideSelf: next.shotHideSelf !== false,
    shotColor: hex(next.shotColor, DEFAULTS.shotColor),
    shotLineWidth: clampInteger(
      next.shotLineWidth,
      1,
      12,
      DEFAULTS.shotLineWidth
    ),
    shotMosaicSize: clampInteger(
      next.shotMosaicSize,
      4,
      40,
      DEFAULTS.shotMosaicSize
    ),
    recordingHotkey: accelerator(next.recordingHotkey, DEFAULTS.recordingHotkey),
    recordingPauseHotkey: accelerator(
      next.recordingPauseHotkey,
      DEFAULTS.recordingPauseHotkey
    ),
    recordingStopHotkey: accelerator(
      next.recordingStopHotkey,
      DEFAULTS.recordingStopHotkey
    ),
    recordingSegmentMinutes: [0, 5, 10, 30, 60].includes(
      Number(next.recordingSegmentMinutes)
    )
      ? Number(next.recordingSegmentMinutes)
      : DEFAULTS.recordingSegmentMinutes,
    recordingSaveDir: shotDirectory(next.recordingSaveDir),
    recordingShowMouse: next.recordingShowMouse === true,
    recordingMouseEffect: next.recordingMouseEffect === 'circle' ? 'circle' : 'ripple',
    recordingShowKeys: next.recordingShowKeys === true,
    recordingResolution: ['source', '4k', '2k', '1080p'].includes(next.recordingResolution)
      ? next.recordingResolution
      : DEFAULTS.recordingResolution,
    recordingFps: [30, 60, 120].includes(Number(next.recordingFps))
      ? Number(next.recordingFps)
      : DEFAULTS.recordingFps,
    recordingQuality: ['standard', 'high', 'ultra'].includes(next.recordingQuality)
      ? next.recordingQuality
      : DEFAULTS.recordingQuality,
    fileSearchHotkey: accelerator(next.fileSearchHotkey, DEFAULTS.fileSearchHotkey),
    fileSearchRoots: searchRootList(next.fileSearchRoots),
    fileSearchRootsReady: next.fileSearchRootsReady === true,
    convertOutputMode: next.convertOutputMode === 'folder' ? 'folder' : 'source',
    convertOutputDir: shotDirectory(next.convertOutputDir),
    convertQuality: clampInteger(
      next.convertQuality,
      60,
      100,
      DEFAULTS.convertQuality
    ),
    convertMaxEdge:
      Number.isFinite(Number(next.convertMaxEdge)) && Number(next.convertMaxEdge) > 0
        ? Math.max(320, Math.min(8192, Math.round(Number(next.convertMaxEdge))))
        : 0,
    convertAutoOpen: next.convertAutoOpen === true,
    explorerConvert: next.explorerConvert !== false,
    islandEnabled: next.islandEnabled !== false,
    islandMaterial: ['ball', 'milk', 'ash', 'glass', 'ink'].includes(next.islandMaterial)
      ? next.islandMaterial
      : DEFAULTS.islandMaterial,
    islandCompact: next.islandCompact === true,
    islandHideSalary: next.islandHideSalary === true,
    islandShowTime: next.islandShowTime !== false,
    islandShowSeconds: next.islandShowSeconds !== false,
    islandShowDate: next.islandShowDate === true,
    islandCalendarFormat: calendarFormat.resolve(next.islandCalendarFormat),
    islandShowWeather: next.islandShowWeather !== false,
    weatherEnabled: next.weatherEnabled !== false,
    weatherCareEnabled: next.weatherCareEnabled !== false,
    islandShowRegion: next.islandShowRegion === true,
    islandWeatherRegions: regions,
    islandWeatherActive: activeRegion,
  };
}

// 创建应用设置持久化实例：设置写入应用 SQLite 数据库。
function createSettingsStore(filePath, legacyPath) {
  let state = { ...DEFAULTS };
  const resolved = resolveDatabase(filePath);
  let db = resolved.db;
  const databaseHandle = resolved.handle;
  const ownsDatabase = resolved.owned;
  const databasePath = databaseHandle ? databaseHandle.filePath : filePath;
  const legacyFile = legacyPath || path.join(path.dirname(databasePath), 'settings.json');
  if (!db && resolved.error) console.error('open app settings sqlite failed', resolved.error);

  // 旧版本自动收回默认是 8 秒；新版本默认不自动收回，首次读取时迁移一次。
  function migrateAutoDismiss(value) {
    const parsed = value && typeof value === 'object' ? { ...value } : {};
    if (!parsed.noticeAutoDismissMigrated) {
      parsed.noticeAutoDismiss = 0;
      parsed.noticeAutoDismissMigrated = true;
    }
    return parsed;
  }

  // 读取旧版 JSON 设置，用于一次性迁移。
  function readLegacy() {
    for (const file of [legacyFile, `${legacyFile}.bak`]) {
      try {
        const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
        return sanitize(migrateAutoDismiss(JSON.parse(raw)));
      } catch {
        // Try the next candidate or fall through to defaults.
      }
    }
    return null;
  }

  // 导入成功后移除旧 JSON 设置文件。
  function removeLegacy() {
    for (const file of [
      legacyFile,
      `${legacyFile}.bak`,
      `${legacyFile}.migrated`,
      `${legacyFile}.tmp`,
    ]) {
      try {
        fs.unlinkSync(file);
      } catch {
        // Missing or locked legacy files are harmless.
      }
    }
  }

  // 将设置写入应用数据库。
  function writeState() {
    if (!db) return;
    db.prepare(`
      INSERT INTO app_settings (id, payload_json, updated_at)
      VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `).run(JSON.stringify(state), Date.now());
  }

  return {
    filePath: databasePath,
    legacyPath: legacyFile,
    get: () => state,
    set(next) {
      state = sanitize(next);
      return state;
    },
    load() {
      if (!db) {
        state = readLegacy() || { ...DEFAULTS };
        return state;
      }
      const row = db.prepare('SELECT payload_json FROM app_settings WHERE id = 1').get();
      if (!row) {
        const legacy = readLegacy();
        state = legacy || { ...DEFAULTS };
        try {
          writeState();
          removeLegacy();
        } catch (error) {
          console.error('migrate settings to sqlite failed', error);
        }
        return state;
      }
      try {
        const parsed = JSON.parse(row.payload_json);
        const migrated = migrateAutoDismiss(parsed);
        state = sanitize(migrated);
        if (!parsed.noticeAutoDismissMigrated) {
          writeState();
        }
      } catch {
        state = { ...DEFAULTS };
      }
      return state;
    },
    save() {
      try {
        writeState();
      } catch (error) {
        console.error('save app settings sqlite failed', error);
      }
    },
    close() {
      if (!db) return;
      if (ownsDatabase && databaseHandle) {
        try {
          databaseHandle.close();
        } catch (error) {
          console.error('close app settings sqlite failed', error);
        }
      }
      db = null;
    },
  };
}

module.exports = { createSettingsStore };
