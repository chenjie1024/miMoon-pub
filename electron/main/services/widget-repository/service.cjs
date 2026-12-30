// 在线组件仓库编排：官方库 + 个人库双源、索引缓存、预览、安装/更新/删除与发布。
// 不创建窗口；窗口广播与看板实例清理由主进程注入/编排。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const configModule = require('./config.cjs');
const catalog = require('./catalog.cjs');
const oss = require('./oss.cjs');
const publish = require('./publish.cjs');
const installer = require('./install.cjs');
const { publicPluginDescriptor } = require('../widget-plugins/registry.cjs');
const { HOST_API_VERSION, MAX_PLUGINS, MIME_TYPES } = require('../widget-plugins/manifest.cjs');
const semver = require('../updater/semver.cjs');

const MAX_PREVIEW_README = 20 * 1024;
const DEFAULT_REFRESH_MS = 5 * 60 * 1000;

function serviceError(code, message, extra) {
  return Object.assign(new Error(message), { code }, extra);
}

function contentTypeFor(file) {
  const ext = path.extname(String(file || '')).toLowerCase();
  if (ext === '.md') return 'text/markdown; charset=utf-8';
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function publicRepoId(id) {
  return String(id || '') === configModule.REPO_IDS.personal ? 'personal' : 'official';
}

// 读取响应体并限制大小，用于 README。
async function readTextCapped(response, maxBytes) {
  if (!response || response.status !== 200) throw serviceError('readme', '说明文件不可用');
  const text = await response.text();
  return String(text || '').slice(0, maxBytes);
}

function createWidgetRepositoryService(options = {}) {
  const registry = options.registry;
  const store = options.store;
  const codec = options.codec;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const allowInsecure = options.allowInsecure === true;
  const root = path.resolve(String(options.root || (registry && registry.root) || ''));
  const projectRoot = path.resolve(String(options.appRoot || path.resolve(__dirname, '../../../..')));
  const stagingRoot = path.resolve(String(options.stagingRoot || path.join(projectRoot, 'widget-plugin-staging')));
  const previewRoot = path.resolve(String(options.previewRoot || path.join(projectRoot, 'widget-plugin-preview')));
  const cacheFile = path.resolve(String(options.cacheFile || path.join(projectRoot, 'widget-repo-cache.json')));
  const reloadPlugins = typeof options.reloadPlugins === 'function' ? options.reloadPlugins : () => {};
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
  const onState = typeof options.onState === 'function' ? options.onState : () => {};

  let config = configModule.defaultPersonalRepoConfig();
  let repos = [];
  let busy = '';
  let preview = null;
  let previewRevision = 0;
  let cache = { schema: 1, official: null, personal: null };
  const pendingPublishes = new Map();

  const client = oss.createOssClient({ fetchImpl });

  // ---------- 缓存 ----------

  function loadCache() {
    try {
      const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        cache = {
          schema: 1,
          official: parsed.official && typeof parsed.official === 'object' ? parsed.official : null,
          personal: parsed.personal && typeof parsed.personal === 'object' ? parsed.personal : null,
        };
      }
    } catch {
      cache = { schema: 1, official: null, personal: null };
    }
  }

  function saveCache() {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      const part = `${cacheFile}.part`;
      fs.writeFileSync(part, JSON.stringify(cache));
      fs.renameSync(part, cacheFile);
    } catch (error) {
      console.error('save widget repository cache failed', error);
    }
  }

  function cacheFor(repo) {
    if (!repo) return null;
    return repo.id === 'official' ? cache.official : cache.personal;
  }

  function applyCache(repo) {
    const entry = cacheFor(repo);
    if (!entry || entry.indexUrl !== repo.indexUrl || !entry.index) return;
    try {
      repo.index = catalog.normalizeIndex(entry.index, { indexUrl: repo.indexUrl, allowInsecure });
      repo.initialized = entry.initialized !== false;
      repo.fetchedAt = Number(entry.fetchedAt) || 0;
      repo.etag = String(entry.etag || '');
      repo.fromCache = true;
      repo.status = repo.initialized ? 'ready' : 'empty';
    } catch {
      repo.index = null;
    }
  }

  function persistRepo(repo) {
    if (!repo) return;
    const record = {
      indexUrl: repo.indexUrl,
      index: repo.index,
      initialized: repo.initialized,
      fetchedAt: repo.fetchedAt,
      etag: repo.etag,
    };
    if (repo.id === 'official') cache.official = record;
    else cache.personal = record;
  }

  // ---------- 仓库状态 ----------

  function makeOfficialRepo() {
    return {
      id: 'official',
      name: 'miMoon 官方组件库',
      kind: 'official',
      indexUrl: configModule.OFFICIAL_INDEX_URL,
      readOnly: true,
      writable: false,
      writeTarget: 'official',
      index: null,
      initialized: false,
      fetchedAt: 0,
      etag: '',
      fromCache: false,
      status: 'idle',
      error: null,
    };
  }

  function makePersonalRepo(cfg) {
    if (!cfg || !cfg.indexUrl) return null;
    return {
      id: 'personal',
      name: '我的组件库',
      kind: 'personal',
      indexUrl: cfg.indexUrl,
      readOnly: false,
      writable: configModule.hasCredentials(cfg),
      writeTarget: 'personal',
      index: null,
      initialized: false,
      fetchedAt: 0,
      etag: '',
      fromCache: false,
      status: 'idle',
      error: null,
    };
  }

  // 个人库索引指向官方库时合并成官方库的可写别名，避免同一批插件出现两次。
  function rebuildRepos() {
    const official = makeOfficialRepo();
    const personal = makePersonalRepo(config);
    if (personal && configModule.isOfficialAlias(personal.indexUrl)) {
      official.writable = configModule.hasCredentials(config);
      official.readOnly = !official.writable;
      official.writeTarget = 'official';
      official.alias = 'personal';
      // 别名优先复用 official 缓存；首次从个人库迁移时只搬一次，避免每次启动回滚到旧缓存。
      if (
        !(cache.official && cache.official.indexUrl === official.indexUrl) &&
        cache.personal &&
        cache.personal.indexUrl === official.indexUrl
      ) {
        cache.official = { ...cache.personal };
        cache.personal = null;
        saveCache();
      }
      applyCache(official);
      repos = [official];
      return;
    }
    applyCache(official);
    repos = personal ? [official, personal] : [official];
    if (personal) applyCache(personal);
  }

  function repoById(repoId) {
    const id = publicRepoId(repoId);
    return repos.find((repo) => repo.id === id) || null;
  }

  function repoState(repo) {
    if (!repo) return null;
    return {
      id: repo.id,
      name: repo.name,
      kind: repo.kind,
      indexUrl: repo.indexUrl,
      readOnly: repo.readOnly,
      writable: repo.writable,
      writeTarget: repo.writeTarget,
      status: repo.status,
      initialized: repo.initialized,
      fetchedAt: repo.fetchedAt,
      fromCache: repo.fromCache,
      error: repo.error ? { ...repo.error } : null,
    };
  }

  // ---------- 状态计算 ----------

  function installedVersionOf(entry) {
    const record = store.getInstall(entry.id);
    if (!record) return { record: null, version: '' };
    const local = registry.getPlugin(entry.id);
    return { record, version: (local && local.version) || record.version || '' };
  }

  function enrichEntry(entry, repo) {
    const { record, version } = installedVersionOf(entry);
    const installedRepoId = record ? record.repoId : '';
    const sameSource = Boolean(record && installedRepoId === repo.id);
    const localPlugin = registry.getPlugin(entry.id);
    return {
      ...entry,
      repoId: repo.id,
      repoName: repo.name,
      installed: Boolean(record),
      installedVersion: version,
      installedRepoId,
      present: Boolean(localPlugin),
      updateAvailable: Boolean(sameSource && version && semver.isNewer(entry.version, version)),
      sourceConflict: Boolean(record && !sameSource),
      localConflict: Boolean(!record && localPlugin),
      incompatible: entry.apiVersion > HOST_API_VERSION,
      mine: Boolean(config.publisherId && entry.publisherId && config.publisherId === entry.publisherId),
    };
  }

  function publicSnapshot() {
    return {
      config: configModule.publicConfig(config, {
        encryptionAvailable: codec.available(),
      }),
      personalConfigured: Boolean(config.indexUrl),
      officialAlias: Boolean(config.indexUrl && configModule.isOfficialAlias(config.indexUrl)),
      officialWritable: Boolean(repos[0] && repos[0].id === 'official' && repos[0].writable),
      repositories: repos.map((repo) => ({
        ...repoState(repo),
        plugins: repo.index ? repo.index.plugins.map((entry) => enrichEntry(entry, repo)) : [],
      })),
      busy,
    };
  }

  // ---------- 索引刷新 ----------

  async function refreshOne(repo) {
    if (!repo) return;
    repo.status = 'loading';
    repo.error = null;
    try {
      const result = await catalog.fetchIndex({
        indexUrl: repo.indexUrl,
        fetchImpl,
        etag: repo.etag,
        allowInsecure,
      });
      if (result.notModified) {
        repo.initialized = true;
        repo.fetchedAt = now();
        repo.fromCache = false;
        repo.status = repo.index ? 'ready' : 'empty';
        persistRepo(repo);
        saveCache();
        return;
      }
      repo.index = result.index;
      repo.initialized = result.initialized !== false;
      repo.etag = result.etag || '';
      repo.fetchedAt = now();
      repo.fromCache = false;
      repo.status = repo.initialized ? 'ready' : 'empty';
      persistRepo(repo);
      saveCache();
    } catch (error) {
      repo.error = {
        code: (error && error.code) || 'fetch-failed',
        message: String((error && error.message) || error || '组件库请求失败'),
      };
      repo.status = repo.index ? 'offline' : 'error';
      repo.fromCache = Boolean(repo.index);
    }
  }

  async function refresh(repoId = 'all') {
    if (busy) return { ok: false, error: 'busy', snapshot: publicSnapshot() };
    busy = 'refresh';
    try {
      const target = String(repoId || 'all');
      const list = target === 'all' ? repos.slice() : [repoById(target)].filter(Boolean);
      await Promise.all(list.map((repo) => refreshOne(repo)));
      return { ok: true, snapshot: publicSnapshot() };
    } finally {
      busy = '';
    }
  }

  // ---------- 配置 ----------

  async function saveConfig(payload = {}) {
    const input = payload && typeof payload === 'object' ? payload : {};
    const nextInput = { ...input };
    if (String(input.accessKeySecret || '').trim()) {
      nextInput.accessKeySecretEnc = codec.encrypt(String(input.accessKeySecret).trim());
    }
    if (input.clearCredentials === true) {
      nextInput.accessKeyId = '';
      nextInput.accessKeyEnc = '';
      nextInput.accessKeySecretEnc = '';
    }
    const beforeIndex = config.indexUrl;
    const result = configModule.sanitizePersonalRepoConfig(nextInput, config, { allowInsecure });
    if (!result.ok) {
      return {
        ok: false,
        errors: result.errors,
        warnings: result.warnings,
        snapshot: publicSnapshot(),
      };
    }
    const nextConfig = result.config;
    if (!store.saveConfig(nextConfig)) {
      return { ok: false, error: 'store', message: '保存配置失败', snapshot: publicSnapshot() };
    }
    config = nextConfig;
    if (config.indexUrl !== beforeIndex) {
      cache.personal = null;
      saveCache();
    }
    rebuildRepos();
    onState(publicSnapshot());
    return {
      ok: true,
      warnings: result.warnings,
      snapshot: publicSnapshot(),
    };
  }

  async function testCredentials() {
    if (!config.indexUrl) return { ok: false, error: 'no-repo', message: '先配置个人组件库' };
    if (!configModule.hasCredentials(config)) {
      return { ok: false, error: 'credentials', message: '还没有配置 OSS 凭据' };
    }
    try {
      const result = await client.testCredentials({
        endpoint: config.oss.endpoint,
        bucket: config.oss.bucket,
        prefix: config.oss.prefix,
        accessKeyId: config.accessKeyId,
        accessKeySecret: codec.decrypt(config.accessKeySecretEnc),
        allowInsecure,
      });
      return { ok: true, cleanup: result.cleanup };
    } catch (error) {
      return {
        ok: false,
        error: (error && error.code) || 'oss',
        message: String((error && error.message) || error || 'OSS 连接失败'),
      };
    }
  }

  // ---------- 视觉预览 ----------

  function closePreview() {
    if (!preview) return;
    const target = preview.root;
    preview = null;
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      // 下一次启动 cleanup 会清空预览目录。
    }
  }

  async function readReadme(url) {
    if (!url) return '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'user-agent': 'miMoon-widget-repo/1' },
      });
      return await readTextCapped(response, MAX_PREVIEW_README);
    } catch {
      return '';
    } finally {
      clearTimeout(timer);
    }
  }

  async function previewPlugin({ repoId, id } = {}) {
    if (busy) return { ok: false, error: 'busy', message: '正在处理其他任务' };
    const repo = repoById(repoId);
    if (!repo || !repo.index) return { ok: false, error: 'repo', message: '组件库还没有加载' };
    const entry = repo.index.plugins.find((item) => item.id === String(id || ''));
    if (!entry) return { ok: false, error: 'missing', message: '组件库里没有这个插件' };
    if (entry.apiVersion > HOST_API_VERSION) {
      return { ok: false, error: 'api-version', message: '这个插件需要更新 miMoon' };
    }
    busy = 'preview';
    closePreview();
    try {
      const prepared = await installer.previewFromEntry({
        entry,
        repoId: repo.id,
        previewRoot,
        stagingRoot,
        fetchImpl,
        hostApiVersion: HOST_API_VERSION,
        builtinTypes: options.builtinTypes || [],
        onProgress: (progress) => onProgress({ ...progress, task: 'preview', repoId: repo.id, id: entry.id }),
      });
      previewRevision += 1;
      const descriptor = publicPluginDescriptor(prepared.manifest, previewRevision, {
        host: `preview--${prepared.manifest.id}`,
      });
      preview = {
        id: entry.id,
        repoId: repo.id,
        root: prepared.root,
        plugin: descriptor,
      };
      const readme = await readReadme(entry.readmeUrl);
      return {
        ok: true,
        plugin: descriptor,
        readme,
        repoId: repo.id,
        repoName: repo.name,
        version: entry.version,
        size: entry.package.size,
        sha256: entry.package.sha256,
      };
    } catch (error) {
      return {
        ok: false,
        error: (error && error.code) || 'preview',
        message: String((error && error.message) || error || '预览失败'),
        findings: error && Array.isArray(error.findings) ? error.findings : [],
      };
    } finally {
      busy = '';
    }
  }

  function getPreview(id) {
    if (!preview || preview.id !== String(id || '')) return null;
    return { root: preview.root, plugin: preview.plugin };
  }

  // ---------- 安装/更新/删除 ----------

  async function installPlugin({ repoId, id, overwriteLocal, switchSource } = {}) {
    if (busy) return { ok: false, error: 'busy', message: '正在处理其他任务' };
    const repo = repoById(repoId);
    if (!repo || !repo.index) return { ok: false, error: 'repo', message: '组件库还没有加载' };
    const entry = repo.index.plugins.find((item) => item.id === String(id || ''));
    if (!entry) return { ok: false, error: 'missing', message: '组件库里没有这个插件' };
    if (entry.apiVersion > HOST_API_VERSION) {
      return { ok: false, error: 'api-version', message: '这个插件需要更新 miMoon' };
    }
    const existingInstall = store.getInstall(entry.id);
    if (!existingInstall) {
      const count = registry.getSnapshot().plugins.length;
      if (count >= MAX_PLUGINS) {
        return { ok: false, error: 'limit', message: `最多安装 ${MAX_PLUGINS} 个插件` };
      }
    }
    busy = 'install';
    try {
      const result = await installer.installFromEntry({
        root,
        entry,
        repoId: repo.id,
        existingInstall,
        overwriteLocal: overwriteLocal === true,
        switchSource: switchSource === true,
        stagingRoot,
        fetchImpl,
        hostApiVersion: HOST_API_VERSION,
        builtinTypes: options.builtinTypes || [],
        onProgress: (progress) => onProgress({ ...progress, task: 'install', repoId: repo.id, id: entry.id }),
      });
      store.upsertInstall({
        id: entry.id,
        version: result.manifest.version,
        repoId: repo.id,
        repoUrl: repo.indexUrl,
        sha256: entry.package.sha256,
        publisherId: entry.publisherId || '',
        installedAt: now(),
      });
      reloadPlugins();
      onState(publicSnapshot());
      return { ok: true, id: entry.id, version: result.manifest.version, snapshot: publicSnapshot() };
    } catch (error) {
      return {
        ok: false,
        error: (error && error.code) || 'install',
        message: String((error && error.message) || error || '安装失败'),
        findings: error && Array.isArray(error.findings) ? error.findings : [],
        snapshot: publicSnapshot(),
      };
    } finally {
      busy = '';
    }
  }

  async function deletePlugin({ id } = {}) {
    if (busy) return { ok: false, error: 'busy', message: '正在处理其他任务' };
    const pluginId = String(id || '').trim();
    if (!pluginId) return { ok: false, error: 'invalid-id', message: '插件 id 不合法' };
    busy = 'delete';
    try {
      const result = installer.deletePlugin({ root, id: pluginId });
      if (!result.ok && result.error !== 'missing') {
        return { ...result, message: result.message || '删除失败', snapshot: publicSnapshot() };
      }
      store.removeInstall(pluginId);
      reloadPlugins();
      onState(publicSnapshot());
      return { ok: true, id: pluginId, snapshot: publicSnapshot() };
    } finally {
      busy = '';
    }
  }

  // ---------- 发布 ----------

  function publishTarget() {
    if (repos[0] && repos[0].id === 'official' && repos[0].alias === 'personal') {
      return { repo: repos[0] };
    }
    const personal = repoById('personal');
    if (personal) return { repo: personal };
    return { repo: null };
  }

  function summarizeReport(report, target, existing) {
    const manifest = report.manifest;
    return {
      id: manifest ? manifest.id : '',
      name: manifest ? manifest.name : '',
      version: manifest ? manifest.version : '',
      description: manifest ? manifest.description : '',
      author: manifest ? manifest.author : '',
      tags: manifest ? Array.from(manifest.tags) : [],
      surfaces: manifest ? { ...manifest.surfaces } : {},
      files: report.files ? report.files.length : 0,
      totalBytes: report.totalBytes || 0,
      readme: Boolean(report.readmePath),
      preview: Boolean(report.previewPath),
      icon: Boolean(manifest && manifest.icon),
      existing: existing
        ? { version: existing.version, publisherId: existing.publisherId, mine: Boolean(existing.publisherId && existing.publisherId === config.publisherId) }
        : null,
    };
  }

  async function beginPublish(folderPath) {
    if (busy) return { ok: false, error: 'busy', message: '正在处理其他任务' };
    const target = publishTarget();
    if (!target.repo) {
      return { ok: false, error: 'no-target', message: '先配置「我的组件库」或发布到官方库' };
    }
    const repo = target.repo;
    const report = publish.validatePublishFolder(folderPath, {
      hostApiVersion: HOST_API_VERSION,
      builtinTypes: options.builtinTypes || [],
      publisherName: config.publisherName,
    });
    if (!report.ok || !report.manifest) {
      return {
        ok: false,
        errors: report.errors,
        warnings: report.warnings,
        summary: summarizeReport(report, repo, null),
        target: { repoId: repo.id, name: repo.name, writable: repo.writable },
      };
    }
    busy = 'publish-begin';
    try {
      if (!repo.index) await refreshOne(repo);
      if (repo.error) throw serviceError('repo', repo.error.message || '无法读取目标组件库索引');
      if (!repo.index) throw serviceError('repo', '无法读取目标组件库索引');
      const existing = repo.index.plugins.find((item) => item.id === report.manifest.id) || null;
      const versionCheck = publish.checkPublishVersion(report.manifest.version, existing);
      const token = versionCheck.ok ? crypto.randomUUID() : '';
      if (token) {
        pendingPublishes.set(token, {
          folder: report.folder,
          targetRepoId: repo.id,
          manifest: report.manifest,
          createdAt: now(),
        });
      }
      return {
        ok: versionCheck.ok,
        token,
        errors: versionCheck.ok ? report.errors : [...report.errors, { code: 'version', file: 'widget.json', message: versionCheck.error }],
        warnings: report.warnings,
        summary: summarizeReport(report, repo, existing),
        target: { repoId: repo.id, name: repo.name, writable: repo.writable },
      };
    } catch (error) {
      return {
        ok: false,
        error: (error && error.code) || 'repo',
        message: String((error && error.message) || error || '读取组件库失败'),
        errors: report.errors,
        warnings: report.warnings,
        summary: summarizeReport(report, repo, null),
        target: { repoId: repo.id, name: repo.name, writable: repo.writable },
      };
    } finally {
      busy = '';
    }
  }

  function cancelPublish(token) {
    pendingPublishes.delete(String(token || ''));
    return { ok: true };
  }

  async function putObject(repo, key, body, contentType, cacheControl, forbidOverwrite) {
    return client.putObject({
      endpoint: config.oss.endpoint,
      bucket: config.oss.bucket,
      key: oss.joinPrefix(config.oss.prefix, key),
      body,
      contentType,
      cacheControl,
      acl: 'public-read',
      forbidOverwrite,
      accessKeyId: config.accessKeyId,
      accessKeySecret: codec.decrypt(config.accessKeySecretEnc),
      allowInsecure,
    });
  }

  async function uploadMedia(repo, manifest, report, version) {
    const media = { iconKey: '', previewKey: '', readmeKey: '' };
    const mediaBase = `media/${manifest.id}/${version}`;
    // 同版本重复发布时媒体对象可能已存在；忽略 409，索引仍由本次写入。
    async function putMedia(key, file, contentType) {
      try {
        await putObject(repo, key, fs.readFileSync(file), contentType, 'public, max-age=31536000, immutable', true);
      } catch (error) {
        if (!(error && error.code === 'exists')) throw error;
      }
    }
    if (manifest.icon) {
      const iconPath = path.join(report.folder, manifest.icon);
      const ext = path.extname(manifest.icon).toLowerCase();
      media.iconKey = `${mediaBase}/icon${ext}`;
      await putMedia(media.iconKey, iconPath, contentTypeFor(iconPath));
    }
    if (report.previewPath) {
      const ext = path.extname(report.previewPath).toLowerCase();
      media.previewKey = `${mediaBase}/preview${ext}`;
      await putMedia(media.previewKey, report.previewPath, contentTypeFor(report.previewPath));
    }
    if (report.readmePath) {
      media.readmeKey = `${mediaBase}/README.md`;
      await putMedia(media.readmeKey, report.readmePath, 'text/markdown; charset=utf-8');
    }
    return media;
  }

  async function commitPublish(token, publishOptions = {}) {
    if (busy) return { ok: false, error: 'busy', message: '正在处理其他任务' };
    const pending = pendingPublishes.get(String(token || ''));
    pendingPublishes.delete(String(token || ''));
    if (!pending) return { ok: false, error: 'token', message: '发布任务已过期，请重新选择文件夹' };
    const target = publishTarget();
    if (!target.repo) return { ok: false, error: 'no-target', message: '先配置「我的组件库」或发布到官方库' };
    const repo = target.repo;
    if (!repo.writable || !configModule.hasCredentials(config)) {
      return { ok: false, error: 'credentials', message: '还没有配置可用的 OSS 发布凭据' };
    }
    const report = publish.validatePublishFolder(pending.folder, {
      hostApiVersion: HOST_API_VERSION,
      builtinTypes: options.builtinTypes || [],
      publisherName: config.publisherName,
    });
    if (!report.ok || !report.manifest) {
      return { ok: false, errors: report.errors, warnings: report.warnings, message: '插件校验未通过' };
    }
    const manifest = report.manifest;
    busy = 'publish';
    const workDir = path.join(stagingRoot, `publish-${crypto.randomUUID()}`);
    try {
      await refreshOne(repo);
      if (repo.error) throw serviceError('repo', repo.error.message || '无法读取目标组件库索引');
      if (!repo.index) throw serviceError('repo', '无法读取目标组件库索引');
      const existing = repo.index.plugins.find((item) => item.id === manifest.id) || null;
      const versionCheck = publish.checkPublishVersion(manifest.version, existing);
      if (!versionCheck.ok) throw serviceError('version', versionCheck.error);
      if (existing && existing.publisherId && existing.publisherId !== config.publisherId && publishOptions.allowForeign !== true) {
        throw serviceError('foreign', '这个插件由其他发布者上传，需要确认覆盖');
      }
      const packageInfo = publish.buildPackage({
        folderPath: report.folder,
        manifest,
        files: report.files,
        stagingDir: workDir,
      });
      if (existing && existing.version === manifest.version && existing.package.sha256 === packageInfo.sha256) {
        return { ok: true, noop: true, message: '线上已经是这个版本，无需重复发布', snapshot: publicSnapshot() };
      }
      // 先传包与媒体，最后写索引；读者不会看到指向缺失包的索引。
      if (typeof onProgress === 'function') onProgress({ task: 'publish', stage: 'package', repoId: repo.id, id: manifest.id });
      const packageKey = `packages/${manifest.id}/${manifest.version}/${manifest.id}-${manifest.version}.zip`;
      try {
        await putObject(repo, packageKey, fs.readFileSync(packageInfo.zipPath), 'application/zip', 'public, max-age=31536000, immutable', true);
      } catch (error) {
        // 版本化路径已存在：可能是上次索引写入失败留下的孤儿包。
        // 继续写索引时用的是本地 SHA-256，下载端会按哈希校验，内容不符会拒绝安装。
        if (!(error && error.code === 'exists')) throw error;
      }
      if (typeof onProgress === 'function') onProgress({ task: 'publish', stage: 'media', repoId: repo.id, id: manifest.id });
      const media = await uploadMedia(repo, manifest, report, manifest.version);
      const entry = publish.buildIndexEntry({
        manifest,
        packageInfo,
        media,
        indexUrl: repo.indexUrl,
        publisherId: config.publisherId,
        publisherName: config.publisherName || manifest.author,
        now: new Date(now()),
      });
      const nextIndex = publish.mergeIndexEntry(repo.index, entry, new Date(now()));
      if (typeof onProgress === 'function') onProgress({ task: 'publish', stage: 'index', repoId: repo.id, id: manifest.id });
      await putObject(
        repo,
        'index.json',
        Buffer.from(JSON.stringify(nextIndex, null, 2), 'utf8'),
        'application/json; charset=utf-8',
        'no-cache',
        false
      );
      repo.index = nextIndex;
      repo.initialized = true;
      repo.fetchedAt = now();
      repo.status = 'ready';
      repo.fromCache = false;
      repo.error = null;
      persistRepo(repo);
      saveCache();
      // 再公开读一次，确认索引/对象真的可匿名访问；失败只提示，不回滚。
      let warning = '';
      try {
        const verified = await catalog.fetchIndex({
          indexUrl: repo.indexUrl,
          fetchImpl,
          allowInsecure,
          cacheBust: true,
        });
        const found = verified.index && verified.index.plugins.find((item) => item.id === manifest.id);
        if (!found || found.version !== manifest.version) warning = '发布成功，但公开读取还没有看到新版本，稍后再试';
      } catch {
        warning = '发布成功，但公开读取验证失败，请检查 Bucket 公共读与缓存';
      }
      onState(publicSnapshot());
      return {
        ok: true,
        entry,
        warnings: warning ? [warning] : [],
        snapshot: publicSnapshot(),
      };
    } catch (error) {
      return {
        ok: false,
        error: (error && error.code) || 'publish',
        message: String((error && error.message) || error || '发布失败'),
        snapshot: publicSnapshot(),
      };
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        // 清理失败不影响发布结果。
      }
      busy = '';
    }
  }

  // ---------- 初始化 ----------

  function getInstalled() {
    return store.getInstalls().map((record) => {
      const plugin = registry.getPlugin(record.id);
      return {
        ...record,
        name: plugin ? plugin.name : record.id,
        present: Boolean(plugin),
      };
    });
  }

  function loadConfig() {
    const saved = store.getConfig();
    if (saved && typeof saved === 'object') {
      const result = configModule.sanitizePersonalRepoConfig(saved, configModule.defaultPersonalRepoConfig(), {
        allowInsecure,
      });
      config = result.ok ? result.config : { ...configModule.defaultPersonalRepoConfig(), ...saved };
      // 首次加载时补齐 publisherId，避免每次启动都换一个“我的发布”标记。
      if (result.ok && config.publisherId !== saved.publisherId) store.saveConfig(config);
    } else {
      config = configModule.defaultPersonalRepoConfig();
    }
  }

  function pruneInstalls() {
    store.pruneInstalls((id) => Boolean(registry.getPlugin(id)));
  }

  function cleanup() {
    installer.cleanup({ stagingRoot, previewRoot, root });
    closePreview();
  }

  function close() {
    closePreview();
    pendingPublishes.clear();
    store.close();
  }

  loadCache();
  loadConfig();
  rebuildRepos();
  pruneInstalls();

  return {
    getSnapshot: publicSnapshot,
    getConfig: () => configModule.publicConfig(config, { encryptionAvailable: codec.available() }),
    getInstalled,
    getPreview,
    refresh,
    saveConfig,
    testCredentials,
    preview: previewPlugin,
    closePreview,
    install: installPlugin,
    delete: deletePlugin,
    beginPublish,
    commitPublish,
    cancelPublish,
    cleanup,
    close,
    getBusy: () => busy,
    // 供测试检查内部状态，不进入 IPC 快照。
    _repos: () => repos.map((repo) => ({ ...repoState(repo), plugins: repo.index ? repo.index.plugins : [] })),
  };
}

module.exports = {
  createWidgetRepositoryService,
  contentTypeFor,
};
