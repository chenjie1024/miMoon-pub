// 小组件插件注册表：扫描用户插件目录、校验清单与资产、生成渲染层描述符。
// 这里只读文件，不创建窗口、不注册协议；重载由主进程编排。

const fs = require('fs');
const path = require('path');
const {
  MAX_PLUGINS,
  HOST_API_VERSION,
  sanitizePluginManifest,
  sanitizePluginConfig,
  validatePluginAssets,
} = require('./manifest.cjs');

const MANIFEST_FILE = 'widget.json';
const MAX_MANIFEST_BYTES = 64 * 1024;

// 读取 widget.json 文本；拒绝超大文件与 BOM 干扰。
function readManifestText(filePath) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
    throw new Error('widget.json 不存在或超过 64KB');
  }
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
}

// 生成插件入口 URL；rev 让渲染层在文件变化后重新加载 iframe。
// host 默认是插件 id；在线预览使用 preview--<id> 的独立 host，避免与已安装插件抢协议路径。
function pluginAssetUrl(host, relative, revision) {
  return `mimoon-plugin://${host}/${relative}?rev=${revision}`;
}

// 把合法清单转成渲染层公开描述符（不带函数，避免 structured clone 失败）。
function publicPluginDescriptor(manifest, revision, options = {}) {
  const host = String(options.host || manifest.id);
  return {
    type: manifest.id,
    source: 'plugin',
    id: manifest.id,
    folder: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    tags: Array.from(manifest.tags),
    iconUrl: manifest.icon
      ? pluginAssetUrl(host, manifest.icon, revision)
      : '',
    surfaces: { ...manifest.surfaces },
    entries: Object.fromEntries(
      Object.entries(manifest.entries).map(([key, value]) => [
        key,
        pluginAssetUrl(host, value, revision),
      ])
    ),
    boardHeight: manifest.boardHeight,
    island: { ...manifest.island },
    screen: { ...manifest.screen },
    configFields: manifest.configFields.map((field) => ({ ...field })),
    multiInstance: manifest.multiInstance !== false,
    rev: revision,
  };
}

// 存储层定义：只保留清洗函数与新增校验需要的信息。
function pluginStoreDefinition(manifest) {
  return {
    type: manifest.id,
    source: 'plugin',
    name: manifest.name,
    multiInstance: manifest.multiInstance !== false,
    surfaces: { ...manifest.surfaces },
    sanitizeConfig: (value) => sanitizePluginConfig(manifest.configFields, value),
  };
}

// 创建插件注册表；root 为 %APPDATA%/mimoon/widget-plugins。
function createWidgetPluginRegistry(options = {}) {
  const root = path.resolve(String(options.root || ''));
  const builtinTypes = Array.isArray(options.builtinTypes) ? options.builtinTypes : [];
  const hostApiVersion = Number(options.hostApiVersion) || HOST_API_VERSION;
  let plugins = new Map();
  let errors = [];
  let revision = 0;
  let watcher = null;
  let watchTimer = null;
  let watchListener = null;
  let closed = false;

  // 确保插件根目录存在；用户第一次打开「打开插件目录」也能看到位置。
  function ensureRoot() {
    fs.mkdirSync(root, { recursive: true });
  }

  // 扫描一次插件根目录，返回新快照。单个插件失败只记录错误，不影响其他插件。
  function scan() {
    const nextPlugins = new Map();
    const nextErrors = [];
    try {
      ensureRoot();
    } catch (error) {
      return {
        plugins: [],
        errors: [{ folder: '', message: `无法创建插件目录：${error.message}` }],
      };
    }
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch (error) {
      return {
        plugins: [],
        errors: [{ folder: '', message: `无法读取插件目录：${error.message}` }],
      };
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) {
        nextErrors.push({ folder: entry.name, message: '插件目录不允许符号链接' });
        continue;
      }
      if (!entry.isDirectory()) continue;
      if (fs.existsSync(path.join(root, entry.name, MANIFEST_FILE)) === false) continue;
      try {
        if (entry.isSymbolicLink()) throw new Error('插件目录不允许符号链接');
        const manifestPath = path.join(root, entry.name, MANIFEST_FILE);
        const raw = JSON.parse(readManifestText(manifestPath));
        const manifest = sanitizePluginManifest(raw, entry.name, {
          hostApiVersion,
          builtinTypes,
        });
        validatePluginAssets(path.join(root, entry.name), manifest);
        if (nextPlugins.size >= MAX_PLUGINS) {
          throw new Error(`插件数量超过 ${MAX_PLUGINS} 个`);
        }
        if (nextPlugins.has(manifest.id)) throw new Error('插件 id 重复');
        nextPlugins.set(manifest.id, {
          manifest,
          descriptor: publicPluginDescriptor(manifest, revision),
          definition: pluginStoreDefinition(manifest),
        });
      } catch (error) {
        nextErrors.push({
          folder: entry.name,
          message: String((error && error.message) || error || '插件不可用'),
        });
      }
    }
    return { plugins: [...nextPlugins.values()], errors: nextErrors };
  }

  // 重新扫描并递增版本；返回公开快照。
  function load() {
    revision += 1;
    const result = scan();
    plugins = new Map(result.plugins.map((item) => [item.manifest.id, item]));
    errors = result.errors;
    return getSnapshot();
  }

  // 渲染层可见快照。
  function getSnapshot() {
    return {
      revision,
      root,
      plugins: [...plugins.values()].map((item) => item.descriptor),
      errors: errors.map((error) => ({ ...error })),
    };
  }

  // 存储层需要的定义数组。
  function getDefinitions() {
    return [...plugins.values()].map((item) => item.definition);
  }

  function getDefinition(type) {
    const item = plugins.get(String(type || ''));
    return item ? item.definition : null;
  }

  function getPlugin(type) {
    const item = plugins.get(String(type || ''));
    return item ? item.descriptor : null;
  }

  function getErrors() {
    return errors.map((error) => ({ ...error }));
  }

  function getRevision() {
    return revision;
  }

  // 文件变化后 350ms 去抖重载；监听失败不阻塞手动重新扫描。
  function scheduleReload() {
    if (closed) return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      watchTimer = null;
      if (closed) return;
      const snapshot = load();
      if (typeof watchListener === 'function') {
        try {
          watchListener(snapshot);
        } catch (error) {
          console.error('widget plugin watcher listener failed', error);
        }
      }
    }, 350);
  }

  function watch(listener) {
    watchListener = typeof listener === 'function' ? listener : null;
    if (watcher || closed) return;
    try {
      ensureRoot();
      watcher = fs.watch(root, { recursive: true }, scheduleReload);
      watcher.on('error', (error) => {
        console.error('watch widget plugins failed', error);
      });
    } catch (error) {
      console.error('watch widget plugins failed', error);
      watcher = null;
    }
  }

  function close() {
    closed = true;
    clearTimeout(watchTimer);
    watchTimer = null;
    watchListener = null;
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // 监听器可能已经被系统关闭。
      }
      watcher = null;
    }
  }

  return {
    root,
    load,
    getSnapshot,
    getDefinitions,
    getDefinition,
    getPlugin,
    getErrors,
    getRevision,
    watch,
    close,
  };
}

module.exports = {
  createWidgetPluginRegistry,
  publicPluginDescriptor,
  pluginStoreDefinition,
};
