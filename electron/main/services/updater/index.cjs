// 更新状态机：检查、下载、跳过、安装；状态广播给更新窗口与设置页。
// 运行态缓存在 %LOCALAPPDATA%\miMoon\state\update.json，不属于用户设置。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fetchManifest } = require('./sources.cjs');
const { downloadPackage } = require('./download.cjs');
const { isNewer } = require('./semver.cjs');
const { applyUpdate, cleanupAfterUpdate, readApplyResult } = require('./apply.cjs');
const paths = require('../runtime/paths.cjs');
const { readMarker } = require('../installer/marker.cjs');

// 生成/读取安装 ID：只用于本地灰度分桶，绝不上传。
function ensureInstallId(state) {
  if (!state.installId || typeof state.installId !== 'string') {
    state.installId = crypto.randomUUID();
  }
  return state.installId;
}

// 读取运行态缓存。
function loadRuntimeState() {
  try {
    const raw = JSON.parse(fs.readFileSync(paths.updateStatePath(), 'utf8').replace(/^\uFEFF/, ''));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

// 原子写入运行态缓存。
function saveRuntimeState(state) {
  try {
    const file = paths.updateStatePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    fs.renameSync(temporary, file);
  } catch {
    // 状态缓存失败不影响应用。
  }
}

// 灰度分桶：同一安装 + 同一版本结果稳定。
function inRollout(installId, version, rollout) {
  if (rollout >= 100) return true;
  if (rollout <= 0) return false;
  const digest = crypto.createHash('sha256').update(`${installId}:${version}`).digest();
  return digest.readUInt32BE(0) % 100 < rollout;
}

// 下载完成后自动安装的等待时间：留几秒让窗口把“下载完成”和倒计时显示出来。
const AUTO_INSTALL_DELAY_MS = 3000;

// 去掉末尾分隔符，只用于路径比较。
function trimSeparators(value) {
  return String(value || '').replace(/[\\/]+$/, '');
}

// 判断当前运行方式能否自动替换程序文件（纯函数，便于单测）。
// 只有“安装标记指向的目录就是当前 exe 所在目录”的打包版才能自己换文件；
// 其余情况退化成手动下载，并把原因交给界面解释，避免出现“承诺自动重启却只能手动下载”。
function resolveInstallContext(options = {}) {
  const marker = options.marker || null;
  const packaged = options.packaged !== false;
  const platform = options.platform || process.platform;
  const execDir = trimSeparators(options.execDir);
  const markerDir =
    marker && marker.mode === 'installed' ? trimSeparators(marker.installDir) : '';
  if (!packaged) return { supported: false, reason: 'dev', marker, targetDir: '' };
  if (!markerDir) {
    return { supported: false, reason: 'not-installed', marker, targetDir: '' };
  }
  if (platform !== 'win32') {
    return { supported: false, reason: 'platform', marker, targetDir: markerDir };
  }
  if (!execDir || markerDir.toLowerCase() !== execDir.toLowerCase()) {
    return { supported: false, reason: 'dir-mismatch', marker, targetDir: markerDir };
  }
  return { supported: true, reason: '', marker, targetDir: markerDir };
}

// 读取安装标记并结合当前进程位置判断能否自动更新。
function installContext(app) {
  return resolveInstallContext({
    marker: readMarker(paths.installMarkerPath()),
    packaged: app ? app.isPackaged !== false : true,
    platform: process.platform,
    execDir: path.dirname(process.execPath),
  });
}

// 创建更新器。
// options: { app, config, fetchImpl, getSettings, onState, onAvailable, isWindowVisible }
function createUpdater(options = {}) {
  const app = options.app;
  const config = options.config;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const getSettings = options.getSettings || (() => ({}));
  const onState = options.onState || (() => {});
  const onAvailable = options.onAvailable || (() => {});
  const isWindowVisible = options.isWindowVisible || (() => true);

  const runtime = loadRuntimeState();
  ensureInstallId(runtime);
  const initialContext = installContext(app);
  const state = {
    phase: 'idle',
    currentVersion: app.getVersion(),
    latest: null,
    download: null,
    error: null,
    lastCheckedAt: Number(runtime.lastCheckedAt) || 0,
    nextCheckAt: Number(runtime.nextCheckAt) || 0,
    skippedVersion: typeof runtime.skippedVersion === 'string' ? runtime.skippedVersion : '',
    downloaded: runtime.downloaded && typeof runtime.downloaded === 'object' ? runtime.downloaded : null,
    installSupported: initialContext.supported,
    installDir: initialContext.targetDir,
    // 自动安装的触发时刻；0 表示当前没有排队中的自动安装。
    autoInstallAt: 0,
    applyResult: readApplyResult(),
  };

  let checking = null;
  let downloading = null;
  let downloadController = null;
  let autoInstallTimer = null;
  let timers = [];
  let lastManualAt = 0;
  let disposed = false;

  // 清理已不存在或已过期的下载记录。
  if (state.downloaded && (!state.downloaded.path || !fs.existsSync(state.downloaded.path))) {
    state.downloaded = null;
  }
  if (state.applyResult && state.applyResult.ok === false) {
    const at = Date.parse(state.applyResult.at || '');
    if (!Number.isFinite(at) || Date.now() - at < 24 * 60 * 60 * 1000) {
      state.phase = 'error';
      state.error = {
        code: 'install-failed',
        message: state.applyResult.message || '上次更新未完成，已恢复旧版本',
      };
    }
  }

  function persist() {
    runtime.lastCheckedAt = state.lastCheckedAt;
    runtime.nextCheckAt = state.nextCheckAt;
    runtime.skippedVersion = state.skippedVersion;
    runtime.downloaded = state.downloaded;
    saveRuntimeState(runtime);
  }

  // 对外投影：不包含本机绝对路径与安装 ID。
  function project() {
    const context = installContext(app);
    const latest = state.latest
      ? {
          version: state.latest.version,
          notes: state.latest.notes,
          publishedAt: state.latest.publishedAt,
          releasePage: state.latest.releasePage,
          size: state.latest.package.size,
          installedSize: state.latest.package.installedSize,
          mandatory: Boolean(
            state.latest.minimumVersion && isNewer(state.latest.minimumVersion, app.getVersion())
          ),
          skipped: state.skippedVersion === state.latest.version,
        }
      : null;
    return {
      phase: state.phase,
      currentVersion: app.getVersion(),
      latest,
      download: state.download,
      error: state.error,
      lastCheckedAt: state.lastCheckedAt,
      nextCheckAt: state.nextCheckAt,
      skippedVersion: state.skippedVersion,
      installSupported: context.supported,
      canApply: context.supported,
      // 不能自更新时的原因：dev / not-installed / dir-mismatch / platform。
      manualReason: context.reason,
      autoInstallAt: state.autoInstallAt,
      downloaded: state.downloaded
        ? { version: state.downloaded.version, size: state.downloaded.size }
        : null,
      applyResult: state.applyResult
        ? { ok: Boolean(state.applyResult.ok), at: state.applyResult.at || '' }
        : null,
    };
  }

  function broadcast() {
    onState(project());
  }

  function setPhase(phase, patch = {}) {
    state.phase = phase;
    Object.assign(state, patch);
    broadcast();
  }

  // 已下载的更新包是否就是这个版本、且文件还在。
  function readyDownload(version) {
    if (!state.downloaded) return null;
    if (state.downloaded.version !== version) return null;
    try {
      if (!fs.existsSync(state.downloaded.path)) return null;
    } catch {
      return null;
    }
    return state.downloaded;
  }

  // 清掉排队中的自动安装；autoInstallAt 归零后界面不再显示倒计时。
  function clearAutoInstall() {
    if (autoInstallTimer) {
      clearTimeout(autoInstallTimer);
      autoInstallTimer = null;
    }
    state.autoInstallAt = 0;
  }

  // 下载完成后排队自动安装：给用户几秒钟看“下载完成”，期间可以点“稍后安装”取消。
  // 只在能自更新的安装版、且更新窗口正开着（倒计时可见）时排队；
  // 窗口被隐藏时保持“待安装”，避免用户在忙别的事情时被悄悄重启。
  function beginAutoInstall(version) {
    clearAutoInstall();
    if (!installContext(app).supported) return;
    if (!isWindowVisible()) return;
    state.autoInstallAt = Date.now() + AUTO_INSTALL_DELAY_MS;
    autoInstallTimer = setTimeout(() => {
      autoInstallTimer = null;
      state.autoInstallAt = 0;
      if (state.phase !== 'ready') return;
      if (!readyDownload(version)) return;
      install().catch(() => {});
    }, AUTO_INSTALL_DELAY_MS);
  }

  // 用户选择“稍后安装”：取消倒计时，保留已下载的包，随时可以手动点安装。
  function postponeAutoInstall() {
    if (!autoInstallTimer) return project();
    clearAutoInstall();
    broadcast();
    return project();
  }

  // 下载结束后统一收尾：能自更新就排队安装，否则停在 ready 等用户手动处理。
  function finishDownload(version) {
    beginAutoInstall(version);
    setPhase('ready');
    return project();
  }

  // 检查更新；manual 为 true 时忽略定时节流，但保留 30 秒手动间隔。
  async function check(opts = {}) {
    const manual = Boolean(opts.manual);
    if (checking) return project();
    if (state.phase === 'downloading' || state.phase === 'applying') return project();
    const now = Date.now();
    if (!manual && now < state.nextCheckAt) return project();
    if (manual && now - lastManualAt < config.intervals.manualMinGapMs) return project();
    if (manual) lastManualAt = now;

    if (!config.publicKeys || Object.keys(config.publicKeys).length === 0) {
      setPhase('disabled', {
        error: { code: 'no-key', message: '未配置更新公钥，自动更新已关闭' },
      });
      return project();
    }

    // 记下检查前的阶段：已经停在“可安装”时，重复检查不该再弹一次窗口。
    const phaseBefore = state.phase;
    setPhase('checking', { error: null });
    checking = (async () => {
      try {
        const result = await fetchManifest({
          sources: config.sources,
          publicKeys: config.publicKeys,
          channel: config.channel,
          fetchImpl,
          timeoutMs: config.timeouts.manifestMs,
        });
        const manifest = result.manifest;
        state.lastCheckedAt = Date.now();
        state.nextCheckAt = state.lastCheckedAt + config.intervals.autoCheckMs;

        if (!isNewer(manifest.version, app.getVersion())) {
          state.latest = null;
          state.skippedVersion = '';
          persist();
          setPhase('up-to-date');
          return project();
        }

        if (!inRollout(runtime.installId, manifest.version, manifest.rollout)) {
          state.latest = null;
          persist();
          setPhase('up-to-date');
          return project();
        }

        const wasSkipped = state.skippedVersion === manifest.version;
        state.latest = manifest;
        if (!wasSkipped) state.skippedVersion = '';
        persist();
        // 上次已经下载好同一个版本（点过“稍后”或中途重启）时直接进入可安装状态，
        // 不要再让用户点一次“下载更新”。
        if (readyDownload(manifest.version)) {
          setPhase('ready');
          if (!wasSkipped && phaseBefore !== 'ready') onAvailable(project());
          return project();
        }
        setPhase('available');
        if (!wasSkipped) {
          onAvailable(project());
        }
        return project();
      } catch (error) {
        state.lastCheckedAt = Date.now();
        state.nextCheckAt = state.lastCheckedAt + config.intervals.failureRetryMs;
        persist();
        setPhase('error', {
          error: {
            code: (error && error.code) || 'check-failed',
            message:
              (error && error.message) === '没有可用的更新源'
                ? '暂时无法连接更新服务，可稍后重试或手动下载'
                : (error && error.message) || '检查更新失败',
            attempts: error && error.attempts ? error.attempts : [],
          },
        });
        return project();
      } finally {
        checking = null;
      }
    })();
    return checking;
  }

  // 下载当前可用的更新包。
  async function download() {
    if (downloading) return project();
    if (!state.latest) return project();
    if (readyDownload(state.latest.version)) return finishDownload(state.latest.version);
    if (state.downloaded && state.downloaded.version === state.latest.version) {
      state.downloaded = null;
    }

    const manifest = state.latest;
    const target = path.join(paths.downloadsDir(), manifest.version, manifest.package.file);
    downloadController = new AbortController();
    downloading = (async () => {
      setPhase('downloading', {
        download: { received: 0, total: manifest.package.size, percent: 0 },
        error: null,
      });
      let lastBroadcast = 0;
      try {
        const result = await downloadPackage({
          urls: manifest.package.urls,
          destination: target,
          size: manifest.package.size,
          sha256: manifest.package.sha256,
          fetchImpl,
          signal: downloadController.signal,
          stallMs: config.timeouts.downloadStallMs,
          onProgress: ({ received, total }) => {
            const now = Date.now();
            state.download = {
              received,
              total,
              percent: total ? Math.round((received / total) * 100) : 0,
            };
            if (now - lastBroadcast > 200) {
              lastBroadcast = now;
              broadcast();
            }
          },
        });
        state.downloaded = {
          version: manifest.version,
          path: result.path,
          size: manifest.package.size,
          sha256: manifest.package.sha256,
          at: new Date().toISOString(),
        };
        state.download = null;
        persist();
        // 能自更新的安装版在这里直接排队安装，省掉再点一次的“安装并重启”。
        finishDownload(manifest.version);
      } catch (error) {
        state.download = null;
        if ((error && error.code) === 'cancelled') {
          setPhase('available');
        } else {
          setPhase('error', {
            error: {
              code: (error && error.code) || 'download-failed',
              message: (error && error.message) || '下载更新失败',
              attempts: error && error.attempts ? error.attempts : [],
            },
          });
        }
      } finally {
        downloading = null;
        downloadController = null;
      }
      return project();
    })();
    return downloading;
  }

  // 取消下载。
  function cancelDownload() {
    if (downloadController) downloadController.abort();
    return project();
  }

  // 跳过当前版本。
  function skip() {
    if (!state.latest) return project();
    state.skippedVersion = state.latest.version;
    persist();
    broadcast();
    return project();
  }

  // 安装已下载更新：解压到同盘暂存、写入隐藏脚本、退出应用。
  async function install() {
    if (state.phase === 'applying') return project();
    clearAutoInstall();
    if (!state.downloaded || !fs.existsSync(state.downloaded.path)) {
      setPhase('error', {
        error: { code: 'not-downloaded', message: '请先下载更新包' },
      });
      return project();
    }
    const context = installContext(app);
    if (!context.supported) {
      setPhase('manual-required', {
        error: { code: 'manual-required', message: '当前运行方式无法自动更新，请手动下载安装包' },
      });
      return project();
    }
    const manifest = state.latest;
    if (!manifest) {
      setPhase('error', { error: { code: 'missing-manifest', message: '缺少更新清单' } });
      return project();
    }
    if (state.downloaded.version !== manifest.version) {
      setPhase('error', { error: { code: 'version-mismatch', message: '已下载的更新包与当前版本不匹配' } });
      return project();
    }

    setPhase('applying', { error: null });
    try {
      await applyUpdate({
        app,
        zipPath: state.downloaded.path,
        targetDir: context.targetDir,
        version: manifest.version,
        currentVersion: app.getVersion(),
        packageInfo: manifest.package,
        onProgress: (progress) => {
          state.download = progress;
          broadcast();
        },
      });
      // 脚本已启动，应用退出；脚本会等待本进程结束。
      setTimeout(() => app.quit(), 250);
      return project();
    } catch (error) {
      setPhase('error', {
        error: {
          code: (error && error.code) || 'apply-failed',
          message: (error && error.message) || '准备更新失败',
        },
      });
      return project();
    }
  }

  function start() {
    if (disposed) return;
    const settings = getSettings() || {};
    if (settings.updateAutoCheck === false) return;
    const first = setTimeout(() => {
      check({ manual: false }).catch(() => {});
    }, config.intervals.startupDelayMs);
    const interval = setInterval(() => {
      if (disposed) return;
      if ((getSettings() || {}).updateAutoCheck === false) return;
      check({ manual: false }).catch(() => {});
    }, config.intervals.autoCheckMs);
    if (first.unref) first.unref();
    if (interval.unref) interval.unref();
    timers.push(first, interval);
  }

  // 休眠恢复后补查一次。
  function checkAfterResume() {
    if ((getSettings() || {}).updateAutoCheck === false) return;
    setTimeout(() => check({ manual: false }).catch(() => {}), 60000);
  }

  function dispose() {
    disposed = true;
    clearAutoInstall();
    timers.forEach((timer) => {
      clearTimeout(timer);
      clearInterval(timer);
    });
    timers = [];
    if (downloadController) downloadController.abort();
  }

  // 新版本启动成功后清理上一版目录。
  function cleanup() {
    const context = installContext(app);
    if (context.supported) cleanupAfterUpdate(context.targetDir);
  }

  return {
    start,
    dispose,
    getState: project,
    check,
    download,
    cancelDownload,
    skip,
    install,
    postponeAutoInstall,
    checkAfterResume,
    cleanup,
  };
}

module.exports = {
  createUpdater,
  inRollout,
  resolveInstallContext,
  loadRuntimeState,
  saveRuntimeState,
};
