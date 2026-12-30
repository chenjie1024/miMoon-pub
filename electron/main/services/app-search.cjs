// 应用搜索：把开始菜单/桌面快捷方式与正在运行的程序合并成一个本地目录，
// 供本地搜索窗按名称搜索。点击结果由主进程校验目录成员后再打开，渲染层不能传任意路径。
//
// 不读聊天内容，不执行脚本或命令行；只打开目录里登记的 .lnk / .exe。

const fs = require('fs');
const path = require('path');
const { listRunningPrograms } = require('./message-apps.cjs');

const MAX_RESULTS = 8;
const MAX_APPS = 800;
const CACHE_MS = 5 * 60 * 1000;
const MAX_DEPTH = 5;
const IGNORED_SHORTCUT = /卸载|uninstall|帮助|readme|帮助文档|website|官网/i;
const IGNORED_PROCESS = /^(wechatappex|feishuhelper|crashpad|werfault|conhost)$/i;

// Windows 自带应用/设置页：开始菜单不一定有快捷方式，显式登记并支持 URI。
const SYSTEM_APP_DEFINITIONS = Object.freeze([
  {
    key: 'settings',
    name: '设置',
    aliases: ['设置', '系统设置', 'settings', 'windows设置', 'Windows 设置'],
    path: 'ms-settings:',
    description: 'Windows 系统设置',
  },
  {
    key: 'cmd',
    name: '命令提示符',
    aliases: ['cmd', '命令提示符', '命令', '终端', 'command prompt'],
    file: 'cmd.exe',
    description: 'Windows 命令提示符',
  },
  {
    key: 'calculator',
    name: '计算器',
    aliases: ['计算器', 'calc', 'calculator'],
    file: 'calc.exe',
    description: 'Windows 计算器',
  },
  {
    key: 'notepad',
    name: '记事本',
    aliases: ['记事本', 'notepad', 'txt'],
    file: 'notepad.exe',
    description: 'Windows 记事本',
  },
  {
    key: 'explorer',
    name: '文件资源管理器',
    aliases: ['文件资源管理器', '资源管理器', 'explorer', '此电脑'],
    file: 'explorer.exe',
    // explorer.exe 在 Windows 根目录，不在 System32。
    inWindowsRoot: true,
    description: 'Windows 文件资源管理器',
  },
  {
    key: 'task-manager',
    name: '任务管理器',
    aliases: ['任务管理器', 'taskmgr', '任务'],
    file: 'taskmgr.exe',
    description: 'Windows 任务管理器',
  },
  {
    key: 'control-panel',
    name: '控制面板',
    aliases: ['控制面板', 'control', '控制'],
    file: 'control.exe',
    description: 'Windows 控制面板',
  },
  {
    key: 'paint',
    name: '画图',
    aliases: ['画图', 'mspaint', 'paint'],
    file: 'mspaint.exe',
    description: 'Windows 画图',
  },
  {
    key: 'settings-update',
    name: 'Windows 更新',
    aliases: ['更新', 'windows更新', '系统更新', 'windows update'],
    path: 'ms-settings:windowsupdate',
    description: 'Windows 更新设置',
  },
  {
    key: 'settings-apps',
    name: '应用和功能',
    aliases: ['应用', '卸载', '应用和功能', 'apps'],
    path: 'ms-settings:appsfeatures',
    description: 'Windows 应用设置',
  },
  {
    key: 'settings-display',
    name: '显示设置',
    aliases: ['显示', '分辨率', '屏幕', 'display'],
    path: 'ms-settings:display',
    description: 'Windows 显示设置',
  },
  {
    key: 'settings-sound',
    name: '声音设置',
    aliases: ['声音', '音量', '音频', 'sound'],
    path: 'ms-settings:sound',
    description: 'Windows 声音设置',
  },
  {
    key: 'settings-network',
    name: '网络和 Internet',
    aliases: ['网络', 'wifi', 'wlan', '以太网', 'network'],
    path: 'ms-settings:network',
    description: 'Windows 网络设置',
  },
  {
    key: 'settings-bluetooth',
    name: '蓝牙和设备',
    aliases: ['蓝牙', '设备', 'bluetooth'],
    path: 'ms-settings:bluetooth',
    description: 'Windows 蓝牙和设备设置',
  },
]);

function systemDirectory() {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  return path.join(root, 'System32');
}

// 商店化系统应用（Win11 的画图）在 System32 里没有 exe，只在用户目录登记了
// App Execution Alias。它是指向应用包的符号链接：exists/stat/realpath 会 EACCES，
// 只有 lstat 能用，所以存在性判断必须走 pathExists。
function aliasDirectory() {
  const base = process.env.LOCALAPPDATA;
  return base ? path.join(base, 'Microsoft', 'WindowsApps') : '';
}

function pathExists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

// 先找 System32（explorer.exe 这类在 Windows 根目录的从根目录找），
// 再退回用户目录的别名；两处都没有才算未安装。
function resolveSystemAppPath(item, systemDir, aliasDir) {
  if (!item.file) return { path: item.path, alias: false };
  const directDirs = item.inWindowsRoot
    ? [path.dirname(systemDir), systemDir]
    : [systemDir];
  for (const dir of directDirs) {
    const direct = path.join(dir, item.file);
    if (pathExists(direct)) return { path: direct, alias: false };
  }
  if (aliasDir) {
    const alias = path.join(aliasDir, item.file);
    if (pathExists(alias)) return { path: alias, alias: true };
  }
  return null;
}

// 快捷方式所在分类目录常能说明它属于哪个应用（例如 搜狗输入法\设置.lnk）。
function shortcutDescription(linkPath) {
  const parent = path.basename(path.dirname(linkPath));
  if (!parent || /^(Programs|Start Menu|桌面|Desktop)$/i.test(parent)) {
    return '开始菜单快捷方式';
  }
  return `快捷方式 · ${parent}`;
}

// 组装系统自带应用；不存在的 exe 跳过，URI 设置页始终保留。
// systemDir / aliasDir 可注入，便于测试别名回退。
function collectSystemApps({ systemDir = systemDirectory(), aliasDir = aliasDirectory() } = {}) {
  const apps = [];
  for (const item of SYSTEM_APP_DEFINITIONS) {
    const target = resolveSystemAppPath(item, systemDir, aliasDir);
    if (!target) continue;
    apps.push({
      id: `system:${item.key}`,
      name: item.name,
      path: target.path,
      source: 'system',
      alias: target.alias,
      aliases: item.aliases.slice(),
      description: item.description,
    });
  }
  return apps;
}

function normalize(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function tokenize(text) {
  return normalize(text).split(/\s+/).filter(Boolean).slice(0, 6);
}

// 从窗口标题里去掉“ - 应用名”这类后缀，保留更适合搜索的应用名。
function cleanTitle(title) {
  return String(title || '')
    .replace(/\s+[-–—]\s+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 默认应用目录：当前用户/所有用户的开始菜单，以及桌面快捷方式。
function defaultRoots() {
  const roots = [];
  if (process.env.APPDATA) {
    roots.push(path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  }
  if (process.env.ProgramData) {
    roots.push(path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  }
  if (process.env.USERPROFILE) roots.push(path.join(process.env.USERPROFILE, 'Desktop'));
  if (process.env.PUBLIC) roots.push(path.join(process.env.PUBLIC, 'Desktop'));
  return Array.from(new Set(roots));
}

// 递归收集 .lnk 快捷方式；同一名称只保留先出现的一个（当前用户优先于公共目录）。
function collectShortcutApps(roots, limit = MAX_APPS) {
  const apps = [];
  const seen = new Set();
  const walk = (dir, depth) => {
    if (depth > MAX_DEPTH || apps.length >= limit) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (apps.length >= limit) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
        continue;
      }
      if (!entry.isFile() || !/\.lnk$/i.test(entry.name)) continue;
      const name = path.basename(entry.name, path.extname(entry.name)).trim();
      if (!name || name.length > 80 || IGNORED_SHORTCUT.test(name)) continue;
      const key = normalize(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      apps.push({
        id: 'lnk:' + normalize(full),
        name,
        path: full,
        source: 'shortcut',
        description: shortcutDescription(full),
      });
    }
  };
  for (const root of Array.isArray(roots) ? roots : []) walk(root, 0);
  return apps;
}

// 把运行中的程序作为快捷方式目录的补充；优先使用有窗口标题的主程序。
async function collectRunningApps(existing, limit = MAX_APPS, provided) {
  const apps = [];
  const seen = new Set((existing || []).map((app) => normalize(app.name)));
  let list = Array.isArray(provided) ? provided : [];
  if (!Array.isArray(provided)) {
    try {
      list = await listRunningPrograms();
    } catch {
      return apps;
    }
  }
  for (const item of Array.isArray(list) ? list : []) {
    if (apps.length + (existing || []).length >= limit) break;
    const exe = String(item && item.path ? item.path : '').trim();
    if (!exe || !/\.exe$/i.test(exe) || item.system) continue;
    if (IGNORED_PROCESS.test(String(item.process || ''))) continue;
    const title = cleanTitle(item.title);
    if (!title) continue;
    const key = normalize(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    apps.push({
      id: 'exe:' + normalize(exe),
      name: title,
      path: exe,
      source: 'running',
      description: `运行中 · ${String(item.process || title)}`,
    });
  }
  return apps;
}

// 搜索词常带“打开/启动”前缀或“应用/程序”后缀（打开资源管理器、画图程序）：
// 一次没结果时去掉这些虚词再匹配，避免多打两个字就空手而归。
function stripQueryAffixes(text) {
  return String(text || '')
    .replace(/^(?:打开|启动|运行)\s*/, '')
    .replace(/^(?:open|launch|run|start)\s+/i, '')
    .replace(/\s*(?:应用|程序)$/, '')
    .replace(/\s+(?:app|application)$/i, '')
    .trim();
}

// 按名称/别名/路径给应用打分；系统应用的精确命中优先于同名快捷方式。
function scoreApps(apps, query, tokens, limit) {
  const results = [];
  for (const app of Array.isArray(apps) ? apps : []) {
    if (!app || !app.name || !app.path) continue;
    const name = normalize(app.name);
    const aliases = Array.isArray(app.aliases) ? app.aliases.map(normalize) : [];
    const aliasText = aliases.join(' ');
    const haystack = `${name} ${aliasText} ${normalize(app.description)} ${normalize(app.path)}`;
    // 中文查询常把用途连写（「画图应用」「打开画图」）：名字整段出现在查询里也算命中，
    // 但分数低于“查询出现在名字里”，避免压过精确匹配。
    const queryHasName =
      tokens.length === 1 && name.length >= 2 && query.includes(name);
    if (!queryHasName && !tokens.every((token) => haystack.includes(token))) continue;
    const system = app.source === 'system';
    let score = 100;
    if (name === query) score = system ? 1150 : 1000;
    else if (aliases.includes(query)) score = system ? 1080 : 900;
    else if (name.startsWith(query)) score = 820;
    else if (name.includes(query)) score = 680;
    else if (aliases.some((alias) => alias.includes(query))) score = 620;
    else if (queryHasName) score = 560;
    else if (tokens.every((token) => name.includes(token))) score = 520;
    else score = 300;
    results.push({ app, score });
  }
  return results
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.app.name.length - right.app.name.length ||
        left.app.name.localeCompare(right.app.name, 'zh-Hans-CN')
    )
    .slice(0, Math.max(1, limit))
    .map(({ app }) => ({ ...app }));
}

function searchApps(apps, text, limit = MAX_RESULTS) {
  const tokens = tokenize(text);
  if (!tokens.length) return [];
  const query = tokens.join(' ');
  const results = scoreApps(apps, query, tokens, limit);
  if (results.length) return results;
  // 第一次没有结果时才退回去虚词的查询，已经能搜到的不改变排序。
  const core = stripQueryAffixes(query);
  if (core.length < 2 || core === query) return results;
  return scoreApps(apps, core, tokenize(core), limit);
}

// 创建应用搜索服务；roots / listRunning / openPath 可注入，便于测试。
function createAppSearch({
  roots,
  listRunning,
  openPath,
  openRunning,
  openExternal,
  maxApps = MAX_APPS,
  cacheMs = CACHE_MS,
} = {}) {
  let apps = [];
  let loadedAt = 0;
  let loading = null;
  let lastError = '';

  function shortcutRoots() {
    return Array.isArray(roots) ? roots : defaultRoots();
  }

  // 扫描快捷方式与运行中程序；并发调用复用同一次加载。
  function load() {
    if (loading) return loading;
    loading = (async () => {
      const system = collectSystemApps();
      const shortcuts = collectShortcutApps(shortcutRoots(), Math.max(1, maxApps - system.length));
      let running = [];
      try {
        const list = typeof listRunning === 'function' ? await listRunning() : await listRunningPrograms();
        running = await collectRunningApps(
          system.concat(shortcuts),
          Math.max(1, maxApps - system.length - shortcuts.length),
          list
        );
      } catch (error) {
        lastError = String((error && error.message) || error);
      }
      apps = system.concat(shortcuts, running).slice(0, maxApps);
      loadedAt = Date.now();
      loading = null;
      return apps;
    })().catch((error) => {
      lastError = String((error && error.message) || error);
      loading = null;
      apps = [];
      loadedAt = Date.now();
      return apps;
    });
    return loading;
  }

  // 首次查询或缓存过期时重新扫描。
  async function ensureLoaded() {
    if (apps.length && Date.now() - loadedAt < cacheMs) return apps;
    return load();
  }

  function search(text, limit) {
    return searchApps(apps, text, limit);
  }

  function find(id) {
    const key = String(id || '');
    return apps.find((app) => app.id === key) || null;
  }

  // 只允许打开目录里登记过的应用；不接受渲染层传入的任意路径。
  async function open(id) {
    await ensureLoaded();
    const app = find(id);
    if (!app) return { ok: false, error: '应用不在搜索目录中' };
    try {
      // 设置页是 ms-settings: URI，不能走 shell.openPath；C:\... 的盘符不是 URI。
      const isUri =
        /^[a-z][a-z0-9+.-]*:/i.test(app.path) &&
        !/^[a-z]:[\\/]/i.test(app.path);
      const opener = isUri
        ? openExternal
        : app.source === 'running' && typeof openRunning === 'function'
          ? openRunning
          : openPath;
      if (typeof opener !== 'function') {
        return { ok: false, error: '应用启动器不可用' };
      }
      const outcome = await opener(app.path);
      if (typeof outcome === 'string') {
        if (outcome) return { ok: false, error: outcome };
      } else if (outcome && outcome.ok === false) {
        return outcome;
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String((error && error.message) || error) };
    }
  }

  async function refresh() {
    loadedAt = 0;
    return ensureLoaded();
  }

  return {
    load,
    ensureLoaded,
    search,
    find,
    open,
    refresh,
    get error() {
      return lastError;
    },
    get size() {
      return apps.length;
    },
  };
}

module.exports = {
  MAX_RESULTS,
  MAX_APPS,
  defaultRoots,
  normalize,
  tokenize,
  cleanTitle,
  collectShortcutApps,
  collectRunningApps,
  collectSystemApps,
  searchApps,
  createAppSearch,
};
