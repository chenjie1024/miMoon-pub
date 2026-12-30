// 快捷应用配置：一级目录 + 应用快捷方式。
// 目录只有一层；2×2 超过 4 个应用时用「3 大 + 迷你 2×2」收纳，
// 4×2 超过 8 个时用「7 大 + 迷你 2×2」收纳。图标以 data URL 存在配置里，避免运行时读路径。

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MiQuickApps = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_FOLDERS = 12;
  const MAX_APPS = 60;
  const MAX_ICON_CHARS = 96 * 1024;
  const DEFAULT_WINDOW = Object.freeze({
    width: 480,
    height: 520,
    topmost: true,
  });
  const ICON_RE = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[a-z0-9+/=\s]+$/i;
  const WINDOWS_APP_PATH = /^[a-z]:[\\/][^<>|"?*\r\n]+\.(?:exe|lnk)$/i;
  const SETTINGS_URI = /^ms-settings:(?:[a-z0-9._-]+)?$/i;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function text(value, limit) {
    return String(value == null ? '' : value)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit);
  }

  function validId(value, fallback) {
    const id = String(value == null ? '' : value).trim();
    if (/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) return id;
    return fallback;
  }

  function newId(prefix) {
    const random = Math.random().toString(36).slice(2, 10);
    return `${prefix || 'item'}-${Date.now().toString(36)}-${random}`;
  }

  // 启动目标只允许本地 .exe/.lnk 与受控 Windows 设置 URI，阻止任意协议进入 ShellExecute。
  function launchTarget(value) {
    const target = text(value, 1024);
    return WINDOWS_APP_PATH.test(target) || SETTINGS_URI.test(target) ? target : '';
  }

  function sanitizeIcon(value) {
    const icon = String(value == null ? '' : value).trim();
    if (!icon || icon.length > MAX_ICON_CHARS || !ICON_RE.test(icon)) return '';
    return icon;
  }

  // 自定义背景只接受纯色或固定 135° 双色渐变，避免把任意 CSS 写进配置。
  function sanitizeBackground(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
    const gradient = raw.match(
      /^linear-gradient\(\s*135deg\s*,\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$/i
    );
    if (gradient) {
      return `linear-gradient(135deg, ${gradient[1].toLowerCase()}, ${gradient[2].toLowerCase()})`;
    }
    return '';
  }

  function sanitizeApp(value, folderIndex, appIndex) {
    if (!value || typeof value !== 'object') return null;
    const path = launchTarget(value.path);
    const name = text(value.name, 80);
    if (!path || !name) return null;
    const icon = sanitizeIcon(value.icon);
    return {
      id: validId(value.id, `app-${folderIndex}-${appIndex}`),
      name,
      title: text(value.title, 40),
      path,
      icon,
      iconCustom: Boolean(value.iconCustom) && Boolean(icon),
      background: sanitizeBackground(value.background),
      source:
        value.source === 'running'
          ? 'running'
          : value.source === 'system'
            ? 'system'
            : 'shortcut',
    };
  }

  // 快捷方式显示名：用户自定义标题优先，其次应用原始名称。
  function appLabel(app) {
    if (!app) return '应用';
    return text(app.title, 40) || text(app.name, 80) || '应用';
  }

  function sanitizeFolder(value, index) {
    if (!value || typeof value !== 'object') return null;
    const apps = [];
    const seen = new Set();
    const sourceApps = Array.isArray(value.apps) ? value.apps : [];
    for (let i = 0; i < sourceApps.length; i += 1) {
      const app = sanitizeApp(sourceApps[i], index, i);
      if (!app) continue;
      if (seen.has(app.id)) app.id = newId('app');
      seen.add(app.id);
      apps.push(app);
    }
    const name = text(value.name, 40) || `目录 ${index + 1}`;
    return {
      id: validId(value.id, `folder-${index}`),
      name,
      size: value.size === '4x2' ? '4x2' : '2x2',
      apps,
    };
  }

  // 配置清洗：限制目录/应用数量、图标大小与窗口尺寸。
  function sanitizeConfig(value) {
    const source = value && typeof value === 'object' ? value : {};
    const folders = [];
    const sourceFolders = Array.isArray(source.folders) ? source.folders : [];
    for (let i = 0; i < sourceFolders.length && folders.length < MAX_FOLDERS; i += 1) {
      const folder = sanitizeFolder(sourceFolders[i], folders.length);
      if (folder) folders.push(folder);
    }
    let total = 0;
    const trimmed = [];
    for (const folder of folders) {
      const remaining = Math.max(0, MAX_APPS - total);
      const apps = folder.apps.slice(0, remaining);
      total += apps.length;
      trimmed.push({ ...folder, apps });
    }
    const win = source.window && typeof source.window === 'object' ? source.window : {};
    return {
      version: 1,
      folders: trimmed,
      window: {
        width: Math.round(clamp(Number(win.width) || DEFAULT_WINDOW.width, 360, 720)),
        height: Math.round(clamp(Number(win.height) || DEFAULT_WINDOW.height, 260, 720)),
        topmost: win.topmost !== false,
      },
    };
  }

  function defaultConfig() {
    return {
      version: 1,
      folders: [],
      window: { ...DEFAULT_WINDOW },
    };
  }

  // 目录内展示布局：返回大图标、迷你宫格和剩余数量。
  function slotLayout(folder) {
    const apps = folder && Array.isArray(folder.apps) ? folder.apps : [];
    const size = folder && folder.size === '4x2' ? '4x2' : '2x2';
    const limit = size === '4x2' ? 8 : 4;
    if (apps.length <= limit) {
      return {
        size,
        limit,
        big: apps.slice(),
        overflow: [],
        hidden: 0,
        total: apps.length,
      };
    }
    const big = apps.slice(0, limit - 1);
    const overflow = apps.slice(limit - 1, limit - 1 + 4);
    return {
      size,
      limit,
      big,
      overflow,
      hidden: Math.max(0, apps.length - big.length - overflow.length),
      total: apps.length,
    };
  }

  function folderAppCount(folder) {
    return folder && Array.isArray(folder.apps) ? folder.apps.length : 0;
  }

  function totalApps(config) {
    return (config && Array.isArray(config.folders) ? config.folders : []).reduce(
      (sum, folder) => sum + folderAppCount(folder),
      0
    );
  }

  return {
    MAX_FOLDERS,
    MAX_APPS,
    MAX_ICON_CHARS,
    DEFAULT_WINDOW,
    newId,
    launchTarget,
    sanitizeIcon,
    sanitizeBackground,
    appLabel,
    sanitizeConfig,
    defaultConfig,
    slotLayout,
    folderAppCount,
    totalApps,
    clamp,
  };
});
