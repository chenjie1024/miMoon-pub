// 本地文件索引引擎：后台扫描目录、内存检索、文件变化监听与快照缓存。
// 不依赖 Electron，测试可以直接用 Node 运行；主进程只负责选择搜索范围与打开文件。

const fs = require('fs');
const path = require('path');
const v8 = require('v8');
const zlib = require('zlib');
const { promisify } = require('util');

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);
const readdirAsync = fs.promises.readdir;
const lstatAsync = fs.promises.lstat;

const CACHE_VERSION = 1;
const SCAN_CONCURRENCY = 8;
const STATUS_THROTTLE_MS = 180;
const WATCH_DEBOUNCE_MS = 260;
const CACHE_SAVE_DELAY_MS = 6000;
const CACHE_REFRESH_MS = 30 * 60 * 1000;
// 索引条目上限：正常用户目录约 5–10 万条（本机实测 7.7 万条 / 21MB），
// 整盘扫描才可能撞到上限。400k 留出 5 倍余量，同时把异常目录造成的内存爆炸挡在 ~100MB 内。
const MAX_ENTRIES = 400000;
const MAX_QUERY_CHARS = 120;
const MAX_TOKENS = 4;
const MIN_CANDIDATE_CAP = 240;
// 索引超过这个规模时，单关键词不再做全量路径补齐，保证输入即时出结果。
const PATH_FILL_MAX_ENTRIES = 300000;

// 系统目录与依赖缓存通常在用户搜索里没有价值，跳过它们能显著缩短首次建索引时间。
// Windows / Program Files 这类目录只在整盘根目录下跳过，避免误伤用户自己的同名文件夹。
const IGNORED_DIR_NAMES = new Set([
  'appdata',
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '$recycle.bin',
  'system volume information',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
]);

const DRIVE_ROOT_IGNORED_NAMES = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'recovery',
  'perflogs',
]);

// 判断目录是否是盘符根目录（C:\ / D:\）。
function isDriveRootPath(dir) {
  return /^[a-zA-Z]:[\\/]?$/.test(String(dir == null ? '' : dir));
}

// 判断 child 是否位于 parent 内部（含 parent 自身）。
function isPathInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// 规范化搜索范围：去空、去重、去掉被外层目录覆盖的子目录。
function normalizeRoots(value) {
  const list = [];
  const seen = new Set();
  for (const item of Array.isArray(value) ? value : []) {
    const text = String(item == null ? '' : item).trim();
    if (!text) continue;
    let resolved = '';
    try {
      resolved = path.resolve(text);
    } catch {
      continue;
    }
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(resolved);
  }
  list.sort((left, right) => left.length - right.length);
  const kept = [];
  for (const root of list) {
    if (kept.some((parent) => isPathInside(root, parent))) continue;
    kept.push(root);
  }
  return kept;
}

// 判断相对路径中是否包含被忽略的目录名；driveRoot 为 true 时额外检查根级系统目录。
function isIgnoredRelative(relativePath, driveRoot = false) {
  const parts = String(relativePath == null ? '' : relativePath).split(/[\\/]+/);
  return parts.some((part, index) => {
    if (!part) return false;
    const lower = part.toLowerCase();
    if (IGNORED_DIR_NAMES.has(lower)) return true;
    return driveRoot && index === 0 && DRIVE_ROOT_IGNORED_NAMES.has(lower);
  });
}

// 判断绝对路径是否位于某个根目录下的忽略子树中。
function isIgnoredFullPath(fullPath, rootList) {
  for (const root of rootList) {
    if (!isPathInside(fullPath, root)) continue;
    const relative = path.relative(root, fullPath);
    if (relative && isIgnoredRelative(relative, isDriveRootPath(root))) return true;
  }
  return false;
}

// 判断两个搜索范围是否相同（Windows 路径大小写不敏感）。
function sameRoots(left, right) {
  const a = normalizeRoots(left);
  const b = normalizeRoots(right);
  if (a.length !== b.length) return false;
  return a.every((root, index) => root.toLowerCase() === b[index].toLowerCase());
}

// 目录索引条目只保留检索需要的字段，展示用的文件名与目录在返回结果时现算。
function makeEntry(fullPath, isDir) {
  return {
    path: fullPath,
    lowerName: path.basename(fullPath).toLowerCase(),
    lowerPath: fullPath.toLowerCase(),
    isDir: Boolean(isDir),
  };
}

// 把查询词拆成最多 4 个关键词；空格表示同时满足。
function tokenize(text) {
  return String(text == null ? '' : text)
    .trim()
    .toLowerCase()
    .slice(0, MAX_QUERY_CHARS)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_TOKENS);
}

// 名字命中优先：完全等于 > 前缀 > 包含，名字越短排序越靠前。
function nameScore(entry, tokens, fullQuery) {
  let firstIndex = -1;
  for (const token of tokens) {
    const index = entry.lowerName.indexOf(token);
    if (index < 0) return null;
    if (firstIndex < 0 || index < firstIndex) firstIndex = index;
  }
  let score;
  if (entry.lowerName === fullQuery) score = 1000;
  else if (firstIndex === 0) score = 920;
  else score = 780 - Math.min(120, firstIndex * 5);
  score -= Math.min(40, entry.lowerName.length * 0.12);
  if (entry.isDir) score -= 6;
  return score;
}

// 路径命中作为名字命中的补充，分数上限低于名字命中。
function pathScore(entry, tokens) {
  let firstIndex = -1;
  for (const token of tokens) {
    const index = entry.lowerPath.indexOf(token);
    if (index < 0) return null;
    if (firstIndex < 0 || index < firstIndex) firstIndex = index;
  }
  let score = 520 - Math.min(120, firstIndex * 2);
  score -= Math.min(50, entry.lowerPath.length * 0.02);
  if (entry.isDir) score -= 10;
  return score;
}

// 候选排序：分数高优先，其次名字短、路径短。
function compareCandidates(left, right) {
  return (
    right.score - left.score ||
    left.entry.lowerName.length - right.entry.lowerName.length ||
    left.entry.lowerPath.length - right.entry.lowerPath.length
  );
}

// 保留分数最高的一批候选，避免常见关键词产生几十万条临时对象。
function pushCandidate(list, candidate, cap) {
  list.push(candidate);
  if (list.length < cap * 2) return;
  list.sort(compareCandidates);
  list.length = cap;
}

// 在内存索引中检索；名字命中优先，名额不足时再用路径命中补齐。
function searchEntries(entries, text, limit = 50) {
  const tokens = tokenize(text);
  if (!tokens.length || !Array.isArray(entries) || !entries.length) return [];
  const max = Math.max(1, Math.min(100, Math.floor(Number(limit) || 50)));
  const cap = Math.max(MIN_CANDIDATE_CAP, max * 6);
  const fullQuery = tokens.join(' ');
  const nameMatches = [];

  for (const entry of entries) {
    const score = nameScore(entry, tokens, fullQuery);
    if (score == null) continue;
    pushCandidate(nameMatches, { entry, score }, cap);
  }
  nameMatches.sort(compareCandidates);
  if (nameMatches.length > cap) nameMatches.length = cap;

  const results = nameMatches.slice();
  // 单关键词已有名字命中时不再扫全量路径：用户通常是在找同名文件，
  // 这样能把大范围索引下的常用查询压到一次内存遍历。
  const needsPathFill =
    results.length < max &&
    (entries.length < PATH_FILL_MAX_ENTRIES || tokens.length > 1);
  if (needsPathFill) {
    const selected = new Set(results.map((candidate) => candidate.entry.lowerPath));
    const pathMatches = [];
    for (const entry of entries) {
      if (selected.has(entry.lowerPath)) continue;
      const score = pathScore(entry, tokens);
      if (score == null) continue;
      pushCandidate(pathMatches, { entry, score }, cap);
    }
    pathMatches.sort(compareCandidates);
    const remaining = max - results.length;
    results.push(...pathMatches.slice(0, remaining));
  }
  return results.slice(0, max);
}

// 把索引条目转成渲染层需要的普通对象。
function toResult(entry) {
  return {
    path: entry.path,
    name: path.basename(entry.path),
    dir: path.dirname(entry.path),
    isDir: entry.isDir,
  };
}

// 扫描一组根目录。目录名命中忽略列表时整棵子树都不进入索引。
async function scanRoots(rootList, options = {}) {
  const roots = normalizeRoots(rootList);
  const entryMap = new Map();
  const entries = [];
  const queue = roots.slice();
  const shouldStop = typeof options.shouldStop === 'function' ? options.shouldStop : () => false;
  const maxEntries = Number.isFinite(options.maxEntries)
    ? Math.max(1, Math.floor(options.maxEntries))
    : MAX_ENTRIES;
  let cursor = 0;
  let files = 0;
  let dirs = 0;
  let scannedDirs = 0;
  let stopped = false;
  let truncated = false;
  let lastProgressAt = 0;

  // 每个工作线程不断领取目录，避免串行扫描大目录时浪费时间。
  async function worker() {
    while (!stopped) {
      if (shouldStop()) {
        stopped = true;
        return;
      }
      if (cursor >= queue.length) return;
      const dir = queue[cursor];
      cursor += 1;
      scannedDirs += 1;
      let dirents = [];
      try {
        dirents = await readdirAsync(dir, { withFileTypes: true });
      } catch {
        // 权限不足、目录刚被删除等都属于正常情况，跳过即可。
        continue;
      }
      for (const dirent of dirents) {
        if (shouldStop()) {
          stopped = true;
          return;
        }
        if (dirent.isSymbolicLink()) continue;
        const isDir = dirent.isDirectory();
        const isFile = dirent.isFile();
        if (!isDir && !isFile) continue;
        const name = dirent.name;
        const lowerName = name.toLowerCase();
        if (
          isDir &&
          (IGNORED_DIR_NAMES.has(lowerName) ||
            (isDriveRootPath(dir) && DRIVE_ROOT_IGNORED_NAMES.has(lowerName)))
        ) {
          continue;
        }
        const fullPath = path.join(dir, name);
        const key = fullPath.toLowerCase();
        if (entryMap.has(key)) continue;
        const entry = { path: fullPath, lowerName, lowerPath: key, isDir };
        entryMap.set(key, entry);
        entries.push(entry);
        if (isDir) {
          dirs += 1;
          queue.push(fullPath);
        } else {
          files += 1;
        }
        if (entries.length >= maxEntries) {
          stopped = true;
          truncated = true;
          return;
        }
      }
      if (typeof options.onProgress === 'function') {
        const now = Date.now();
        if (now - lastProgressAt >= STATUS_THROTTLE_MS) {
          lastProgressAt = now;
          options.onProgress({
            files,
            dirs,
            entries: entries.length,
            scannedDirs,
            current: dir,
          });
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: SCAN_CONCURRENCY }, () => worker())
  );
  return { entries, map: entryMap, files, dirs, scannedDirs, truncated };
}

// 把快照写入 gzip 压缩的 v8 序列化文件；快照是可重建缓存，不参与业务数据。
async function writeCache(cachePath, payload) {
  const raw = v8.serialize(payload);
  const compressed = await gzipAsync(raw, { level: 1 });
  await fs.promises.mkdir(path.dirname(cachePath), { recursive: true });
  const tempPath = cachePath + '.tmp';
  await fs.promises.writeFile(tempPath, compressed);
  await fs.promises.rename(tempPath, cachePath);
}

// 读取并校验快照；文件损坏或版本不符时当作没有缓存。
async function readCache(cachePath) {
  try {
    const compressed = await fs.promises.readFile(cachePath);
    const raw = await gunzipAsync(compressed);
    const payload = v8.deserialize(raw);
    if (
      !payload ||
      payload.version !== CACHE_VERSION ||
      !Array.isArray(payload.entries) ||
      !Array.isArray(payload.roots)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

// 创建索引引擎实例。
function createSearchEngine({ cachePath = '', onStatus } = {}) {
  let roots = [];
  let entries = [];
  let entryMap = new Map();
  let counts = { files: 0, dirs: 0 };
  let generation = 0;
  let scanning = false;
  let disposed = false;
  let watchers = [];
  let watchTimer = 0;
  let pendingWatch = new Map();
  let flushBusy = false;
  let rescanTimer = 0;
  let cacheSaveTimer = 0;
  let cacheSaving = false;
  let cacheDirty = false;
  let lastStatusAt = 0;
  let progress = null;
  let status = {
    phase: 'idle',
    startedAt: 0,
    finishedAt: 0,
    scanMs: 0,
    cached: false,
    truncated: false,
    error: '',
  };

  // 当前状态快照：扫描中优先展示进度计数。
  function currentStatus() {
    const source = status.phase === 'scanning' && progress ? progress : counts;
    return {
      phase: status.phase,
      roots: roots.slice(),
      files: source.files || 0,
      dirs: source.dirs || 0,
      entries: (source.files || 0) + (source.dirs || 0),
      startedAt: status.startedAt,
      finishedAt: status.finishedAt,
      scanMs: status.scanMs,
      cached: status.cached,
      truncated: status.truncated,
      watching: watchers.length,
      error: status.error,
    };
  }

  // 把状态推送给主进程；扫描进度按固定间隔节流。
  function emitStatus(force) {
    if (typeof onStatus !== 'function') return;
    const now = Date.now();
    if (!force && now - lastStatusAt < STATUS_THROTTLE_MS) return;
    lastStatusAt = now;
    try {
      onStatus(currentStatus());
    } catch (error) {
      console.error('file search status failed', error);
    }
  }

  // 根据当前索引重新统计文件与目录数量。
  function recount() {
    let files = 0;
    let dirs = 0;
    for (const entry of entries) {
      if (entry.isDir) dirs += 1;
      else files += 1;
    }
    counts = { files, dirs };
  }

  // 关闭所有目录监听。
  function stopWatchers() {
    for (const watcher of watchers) {
      try {
        watcher.close();
      } catch {
        // 监听句柄可能已经随目录删除而失效。
      }
    }
    watchers = [];
    pendingWatch.clear();
    clearTimeout(watchTimer);
    watchTimer = 0;
  }

  // 监听每个根目录的 rename 事件；新增、删除和重命名都通过它增量同步。
  function startWatchers() {
    stopWatchers();
    for (const root of roots) {
      try {
        const watcher = fs.watch(root, { recursive: true }, (eventType, filename) => {
          if (eventType !== 'rename') return;
          if (!filename) {
            scheduleScan(1500);
            return;
          }
          const relative = String(filename);
          if (isIgnoredRelative(relative, isDriveRootPath(root))) return;
          const fullPath = path.join(root, relative);
          pendingWatch.set(fullPath.toLowerCase(), fullPath);
          if (pendingWatch.size > 1200) {
            pendingWatch.clear();
            scheduleScan(800);
            return;
          }
          clearTimeout(watchTimer);
          watchTimer = setTimeout(() => {
            watchTimer = 0;
            void flushWatch();
          }, WATCH_DEBOUNCE_MS);
        });
        watcher.on('error', () => {});
        watchers.push(watcher);
      } catch {
        // 根目录不可监听（权限、离线磁盘）时只依赖启动时的扫描结果。
      }
    }
    emitStatus(true);
  }

  // 删除某个目录键下面的全部条目（目录被删除或改名时使用）。
  function removeDescendants(prefixKey) {
    const separator = path.sep.toLowerCase();
    const childPrefix = prefixKey.endsWith(separator) ? prefixKey : prefixKey + separator;
    let removed = 0;
    for (const [key, entry] of entryMap) {
      if (!key.startsWith(childPrefix)) continue;
      entryMap.delete(key);
      if (entry.isDir) counts.dirs = Math.max(0, counts.dirs - 1);
      else counts.files = Math.max(0, counts.files - 1);
      removed += 1;
    }
    return removed > 0;
  }

  // 把一批文件系统事件同步到索引。
  async function flushWatch() {
    if (flushBusy) return;
    flushBusy = true;
    const batch = Array.from(pendingWatch.values());
    pendingWatch.clear();
    const token = generation;
    let changed = false;
    try {
      if (batch.length > 600) {
        scheduleScan(600);
        return;
      }
      for (const fullPath of batch) {
        if (token !== generation) break;
        if (isIgnoredFullPath(fullPath, roots)) continue;
        const key = fullPath.toLowerCase();
        let info = null;
        try {
          info = await lstatAsync(fullPath);
        } catch {
          info = null;
        }
        if (info && !info.isSymbolicLink()) {
          const isDir = info.isDirectory();
          if (isDir) {
            const existed = entryMap.has(key);
            if (!existed) {
              const entry = makeEntry(fullPath, true);
              entryMap.set(key, entry);
              counts.dirs += 1;
              changed = true;
            }
            if (!existed) {
              const result = await scanRoots([fullPath], {
                shouldStop: () => token !== generation,
              });
              for (const entry of result.entries) {
                if (entryMap.has(entry.lowerPath)) continue;
                entryMap.set(entry.lowerPath, entry);
                if (entry.isDir) counts.dirs += 1;
                else counts.files += 1;
              }
              changed = true;
            }
          } else if (info.isFile() && !entryMap.has(key)) {
            entryMap.set(key, makeEntry(fullPath, false));
            counts.files += 1;
            changed = true;
          }
        } else {
          if (entryMap.has(key)) {
            const entry = entryMap.get(key);
            entryMap.delete(key);
            if (entry.isDir) counts.dirs = Math.max(0, counts.dirs - 1);
            else counts.files = Math.max(0, counts.files - 1);
            changed = true;
          }
          if (removeDescendants(key)) changed = true;
        }
      }
    } finally {
      flushBusy = false;
    }
    if (changed && token === generation) {
      entries = Array.from(entryMap.values());
      emitStatus(true);
      queueCacheSave();
    }
    if (pendingWatch.size) {
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = 0;
        void flushWatch();
      }, WATCH_DEBOUNCE_MS);
    }
  }

  // 延迟保存快照，避免连续文件变化时反复写大文件。
  function queueCacheSave(delay = CACHE_SAVE_DELAY_MS) {
    if (!cachePath) return;
    cacheDirty = true;
    if (cacheSaveTimer || cacheSaving) return;
    cacheSaveTimer = setTimeout(() => {
      cacheSaveTimer = 0;
      void saveCache();
    }, delay);
  }

  // 保存当前索引快照；失败不影响检索。
  async function saveCache() {
    if (disposed || !cachePath || !cacheDirty || scanning || cacheSaving) return;
    cacheDirty = false;
    cacheSaving = true;
    const snapshot = {
      version: CACHE_VERSION,
      roots: roots.slice(),
      entries,
      savedAt: Date.now(),
    };
    try {
      await writeCache(cachePath, snapshot);
    } catch (error) {
      // 退出或测试清理时缓存目录可能已经不存在；缓存本来就可以重建，不打扰日志。
      if (!error || error.code !== 'ENOENT') {
        console.error('save file search cache failed', error);
      }
    } finally {
      cacheSaving = false;
      if (cacheDirty && !disposed) queueCacheSave();
    }
  }

  // 完整重建索引：先关闭监听，再扫描，完成后换上新条目。
  async function runScan(token) {
    if (token !== generation) return;
    scanning = true;
    stopWatchers();
    status.phase = 'scanning';
    status.startedAt = Date.now();
    status.finishedAt = 0;
    status.scanMs = 0;
    status.cached = false;
    status.truncated = false;
    status.error = '';
    progress = { files: 0, dirs: 0, entries: 0, scannedDirs: 0, current: '' };
    emitStatus(true);
    const startedAt = Date.now();
    try {
      const result = await scanRoots(roots, {
        shouldStop: () => token !== generation,
        onProgress: (next) => {
          progress = next;
          emitStatus(false);
        },
      });
      if (token !== generation) return;
      entries = result.entries;
      entryMap = result.map;
      counts = { files: result.files, dirs: result.dirs };
      progress = null;
      status.phase = 'ready';
      status.finishedAt = Date.now();
      status.scanMs = status.finishedAt - startedAt;
      status.truncated = result.truncated;
      emitStatus(true);
      startWatchers();
      queueCacheSave(0);
    } catch (error) {
      if (token !== generation) return;
      progress = null;
      status.phase = 'error';
      status.finishedAt = Date.now();
      status.scanMs = status.finishedAt - startedAt;
      status.error = String((error && error.message) || error || '索引失败');
      emitStatus(true);
    } finally {
      // 新一代扫描可能已经启动，旧扫描收尾时不能把新扫描的标记清掉。
      if (token === generation) scanning = false;
    }
  }

  // 安排一次重建；已有的重建尚未结束时不重复启动。
  function scheduleScan(delay = 0) {
    if (rescanTimer) return;
    rescanTimer = setTimeout(() => {
      rescanTimer = 0;
      if (scanning) return;
      const token = generation + 1;
      generation = token;
      void runScan(token);
    }, Math.max(0, delay));
  }

  // 启动或切换搜索范围：优先读取快照，没有可用快照时完整扫描。
  async function start(rootList, options = {}) {
    const forceScan = Boolean(options && options.forceScan);
    disposed = false;
    const token = generation + 1;
    generation = token;
    scanning = false;
    stopWatchers();
    clearTimeout(rescanTimer);
    rescanTimer = 0;
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = 0;
    roots = normalizeRoots(rootList);
    entries = [];
    entryMap = new Map();
    counts = { files: 0, dirs: 0 };
    progress = null;
    status = {
      phase: 'loading',
      startedAt: 0,
      finishedAt: 0,
      scanMs: 0,
      cached: false,
      truncated: false,
      error: '',
    };
    emitStatus(true);
    if (!roots.length) {
      status.phase = 'ready';
      status.finishedAt = Date.now();
      emitStatus(true);
      return;
    }
    let cache = null;
    if (cachePath && !forceScan) cache = await readCache(cachePath);
    if (token !== generation) return;
    if (cache && sameRoots(cache.roots, roots)) {
      entries = cache.entries;
      entryMap = new Map(entries.map((entry) => [entry.lowerPath, entry]));
      recount();
      status.phase = 'ready';
      status.finishedAt = cache.savedAt || Date.now();
      status.scanMs = 0;
      status.cached = true;
      emitStatus(true);
      startWatchers();
      // 用户目录规模不大，每次启动都在后台补扫一遍，兜住应用关闭期间的改名与删除；
      // 手动添加整盘后条目很多，只在快照较旧时补扫，避免每次启动都长时间占用磁盘。
      const cacheAge = Date.now() - (cache.savedAt || 0);
      if (cacheAge > CACHE_REFRESH_MS || entries.length < 200000) scheduleScan(3500);
      return;
    }
    await runScan(token);
  }

  // 强制重建当前搜索范围；跳过快照，确保用户点击「重建索引」真的重新扫描。
  function rebuild() {
    return start(roots, { forceScan: true });
  }

  // 检索本地文件；只返回渲染需要的字段。
  function query(text, limit = 50) {
    const started = performance.now();
    const found = searchEntries(entries, text, limit);
    const tookMs = Math.max(1, Math.round((performance.now() - started) * 10) / 10);
    return {
      items: found.map((candidate) => toResult(candidate.entry)),
      total: entries.length,
      tookMs,
    };
  }

  // 停止扫描与监听，退出应用时调用；条目也一起丢掉，避免退出前还占着内存。
  function stop() {
    disposed = true;
    generation += 1;
    scanning = false;
    stopWatchers();
    clearTimeout(rescanTimer);
    rescanTimer = 0;
    clearTimeout(watchTimer);
    watchTimer = 0;
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = 0;
    entries = [];
    entryMap = new Map();
    counts = { files: 0, dirs: 0 };
    progress = null;
  }

  // 闲置时释放内存索引与目录监听，但保留可重启能力：下次 start() 会读快照恢复。
  // 先停掉扫描 / 监听 / 定时器，有增量变化时再落盘一次，避免下次启动白扫一遍。
  async function pause() {
    if (disposed) return false;
    const token = generation + 1;
    generation = token;
    scanning = false;
    stopWatchers();
    clearTimeout(rescanTimer);
    rescanTimer = 0;
    clearTimeout(watchTimer);
    watchTimer = 0;
    clearTimeout(cacheSaveTimer);
    cacheSaveTimer = 0;
    if (cachePath && cacheDirty && !cacheSaving) {
      try {
        await saveCache();
      } catch {
        // 缓存写失败不影响释放；下次启动会重新扫描。
      }
    }
    // 等待写盘期间可能已经被 start() 重新拉起，这时不要清空新索引。
    if (token !== generation) return false;
    entries = [];
    entryMap = new Map();
    counts = { files: 0, dirs: 0 };
    progress = null;
    status = {
      phase: 'idle',
      startedAt: 0,
      finishedAt: 0,
      scanMs: 0,
      cached: false,
      truncated: false,
      error: '',
    };
    emitStatus(true);
    return true;
  }

  return {
    start,
    rebuild,
    query,
    pause,
    stop,
    status: currentStatus,
    getRoots: () => roots.slice(),
  };
}

module.exports = {
  CACHE_VERSION,
  MAX_ENTRIES,
  IGNORED_DIR_NAMES,
  isPathInside,
  isIgnoredRelative,
  isIgnoredFullPath,
  normalizeRoots,
  sameRoots,
  scanRoots,
  searchEntries,
  tokenize,
  toResult,
  createSearchEngine,
};
