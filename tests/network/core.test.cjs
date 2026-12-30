// 内核下载失败清理与提权脚本生成：校验失败不能留下临时文件，提权错误写入独立日志。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  createCoreManager,
  downloadInChunks,
} = require('../../electron/main/services/network/core.cjs');
const { CORE_ZIP_SIZE } = require('../../electron/main/services/network/constants.cjs');
const { buildElevationScripts, writeElevationScripts } = require('../../electron/main/services/network/elevation.cjs');
const { buildZipBuffer } = require('../../electron/main/services/archive/zip-write.cjs');

function parseRange(value) {
  const match = /^bytes=(\d+)-(\d+)$/.exec(String(value || ''));
  if (!match) throw new Error('测试请求缺少合法 Range');
  return { start: Number(match[1]), end: Number(match[2]) };
}

function rangeResponse(start, end, total, payload) {
  const chunk = payload ? payload.subarray(start, end + 1) : Buffer.alloc(end - start + 1, 0x41);
  let consumed = false;
  return {
    ok: true,
    status: 206,
    headers: {
      get: (name) => {
        const key = String(name).toLowerCase();
        if (key === 'content-range') return `bytes ${start}-${end}/${total}`;
        if (key === 'content-length') return String(chunk.length);
        return null;
      },
    },
    body: {
      getReader() {
        return {
          read() {
            if (consumed) return Promise.resolve({ done: true });
            consumed = true;
            return Promise.resolve({ done: false, value: chunk });
          },
          cancel() {
            return Promise.resolve();
          },
        };
      },
    },
  };
}

test('内核分片下载会请求固定范围，SHA-256 校验失败时清理临时文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-core-'));
  try {
    const requests = [];
    const manager = createCoreManager({
      userDataPath: dir,
      fetchImpl: async (url, options) => {
        const range = parseRange(options.headers.Range);
        requests.push({ url, range });
        return rangeResponse(range.start, range.end, CORE_ZIP_SIZE);
      },
    });
    assert.equal(manager.info().installed, false);
    assert.equal(path.basename(manager.paths.rootDir), 'network-proxy');
    const progress = [];
    await assert.rejects(
      () => manager.download((item) => progress.push(item)),
      /SHA-256 校验失败/
    );
    const chunkCount = Math.ceil(CORE_ZIP_SIZE / (2 * 1024 * 1024));
    assert.equal(requests.length, chunkCount);
    assert.ok(requests.every((item) => item.range.start <= item.range.end));
    assert.equal(progress[progress.length - 1].received, CORE_ZIP_SIZE);
    assert.equal(progress[progress.length - 1].total, CORE_ZIP_SIZE);
    assert.equal(fs.existsSync(`${manager.paths.zipPath}.part`), false);
    assert.equal(fs.existsSync(`${manager.paths.zipPath}.staging`), false);
    assert.equal(fs.existsSync(manager.paths.zipPath), false);
    assert.equal(fs.existsSync(manager.paths.exePath), false);
    assert.equal(manager.info().installed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('分片下载器合并数据，镜像失败时回退官方源，且每个分片都使用正确 Range', async () => {
  const payload = Buffer.alloc(20000);
  for (let i = 0; i < payload.length; i++) payload[i] = i % 251;
  const urls = [
    'https://mirror-a.test/core.zip',
    'https://mirror-b.test/core.zip',
    'https://official.test/core.zip',
  ];
  const calls = [];
  let mirrorFailures = 0;
  const fetchImpl = async (url, options) => {
    const range = parseRange(options.headers.Range);
    calls.push(url);
    if (url !== urls[urls.length - 1]) {
      mirrorFailures++;
      return { ok: false, status: 503 };
    }
    return rangeResponse(range.start, range.end, payload.length, payload);
  };
  const progress = [];
  const result = await downloadInChunks({
    fetchImpl,
    urls,
    totalBytes: payload.length,
    chunkBytes: 4096,
    concurrency: 2,
    onProgress: (item) => progress.push(item),
  });
  assert.deepEqual(result, payload);
  assert.ok(mirrorFailures > 0);
  assert.ok(calls.includes(urls[urls.length - 1]));
  assert.equal(progress[progress.length - 1].received, payload.length);
  assert.ok(calls.length >= 2 * Math.ceil(payload.length / 4096));
});

test('所有下载源均失败时聚合源级错误并清理临时文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-core-'));
  try {
    const manager = createCoreManager({
      userDataPath: dir,
      fetchImpl: async () => {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
        });
      },
    });
    await assert.rejects(
      () => manager.download(),
      (error) => {
        assert.match(error.message, /所有下载源均失败/);
        assert.match(error.message, /gh-proxy\.org/);
        assert.match(error.message, /github\.com/);
        assert.match(error.message, /UND_ERR_CONNECT_TIMEOUT/);
        return true;
      }
    );
    assert.equal(fs.existsSync(`${manager.paths.zipPath}.part`), false);
    assert.equal(fs.existsSync(`${manager.paths.zipPath}.staging`), false);
    assert.equal(manager.info().installed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detectVersion 直接运行 mihomo -v 并以实际版本覆盖旧的 meta 版本', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-core-'));
  try {
    const calls = [];
    const manager = createCoreManager({
      userDataPath: dir,
      execFileImpl(exe, args, options, callback) {
        calls.push({ exe, args, options });
        callback(
          null,
          'Mihomo Meta v1.19.36 windows amd64 with go1.26.12 Sat Dec 12 09:33:00 UTC 2026\nUse tags: with_gvisor',
          ''
        );
      },
    });
    assert.equal(await manager.detectVersion(), '');
    assert.equal(calls.length, 0);

    manager.ensureDirs();
    fs.writeFileSync(manager.paths.exePath, 'stub-mihomo');
    fs.writeFileSync(manager.paths.metaPath, JSON.stringify({ version: 'v1.19.35' }));
    assert.equal(manager.info().version, 'v1.19.35');
    assert.equal(await manager.detectVersion(), 'v1.19.36');
    assert.equal(manager.info().version, 'v1.19.36');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].args, ['-v']);
    assert.equal(calls[0].options.windowsHide, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('detectVersion 无法解析输出时报错，不沿用陈旧版本号', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-core-'));
  try {
    const manager = createCoreManager({
      userDataPath: dir,
      execFileImpl: (_exe, _args, _options, callback) => callback(null, 'unexpected output', ''),
    });
    manager.ensureDirs();
    fs.writeFileSync(manager.paths.exePath, 'stub-mihomo');
    fs.writeFileSync(manager.paths.metaPath, JSON.stringify({ version: 'v1.19.35' }));
    await assert.rejects(() => manager.detectVersion(), /无法解析 mihomo 版本信息/);
    assert.equal(manager.info().version, 'v1.19.35');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('按 Release 元数据升级内核：使用动态地址下载、替换旧 exe 并记录新版本', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-core-'));
  try {
    const version = 'v1.19.36';
    const zipName = `mihomo-windows-amd64-${version}.zip`;
    const zipUrl = `https://github.com/MetaCubeX/mihomo/releases/download/${version}/${zipName}`;
    const exeBytes = Buffer.from('new-mihomo-binary');
    const zip = buildZipBuffer([{ name: 'mihomo-windows-amd64.exe', data: exeBytes }]).buffer;
    const release = {
      version,
      zipUrl,
      zipSize: zip.length,
      zipSha256: crypto.createHash('sha256').update(zip).digest('hex').toUpperCase(),
    };
    const requests = [];
    const manager = createCoreManager({
      userDataPath: dir,
      fetchImpl: async (url, options) => {
        const range = parseRange(options.headers.Range);
        requests.push({ url, range });
        return rangeResponse(range.start, range.end, zip.length, zip);
      },
    });
    manager.ensureDirs();
    fs.writeFileSync(manager.paths.exePath, 'old-mihomo-binary');
    fs.writeFileSync(manager.paths.metaPath, JSON.stringify({ version: 'v1.19.35' }));

    const progress = [];
    const installed = await manager.download((item) => progress.push(item), release);
    assert.equal(installed.installed, true);
    assert.equal(installed.version, version);
    assert.equal(fs.readFileSync(manager.paths.exePath, 'utf8'), 'new-mihomo-binary');
    assert.equal(fs.existsSync(`${manager.paths.exePath}.prev`), false);
    assert.equal(fs.existsSync(`${manager.paths.exePath}.new`), false);
    assert.ok(requests.some((item) => item.url.startsWith('https://gh-proxy.org/') && item.url.endsWith(zipUrl)));
    const meta = JSON.parse(fs.readFileSync(manager.paths.metaPath, 'utf8'));
    assert.equal(meta.version, version);
    assert.equal(meta.exeSha256, crypto.createHash('sha256').update(exeBytes).digest('hex'));
    assert.equal(progress.at(-1).received, zip.length);
    assert.equal(fs.existsSync(`${manager.paths.zipPath}.part`), false);

    await assert.rejects(
      () => manager.download(undefined, { ...release, zipSha256: '0'.repeat(64) }),
      /SHA-256 校验失败/
    );
    assert.equal(fs.readFileSync(manager.paths.exePath, 'utf8'), 'new-mihomo-binary');
    assert.equal(manager.info().version, version);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('提权 helper 将 UAC/启动错误写入独立日志，launcher 使用 RunAs 启动 helper', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-elevation-'));
  try {
    const options = {
      exePath: path.join(dir, 'bin', 'mihomo.exe'),
      runtimeDir: path.join(dir, 'runtime'),
      configPath: path.join(dir, 'runtime', 'config.yaml'),
      logPath: path.join(dir, 'runtime', 'mihomo.stdout.log'),
      errorFile: path.join(dir, 'runtime', 'mihomo.stderr.log'),
      elevationErrorFile: path.join(dir, 'runtime', 'elevated-error.log'),
      pidFile: path.join(dir, 'runtime', 'elevated.pid'),
      stopFile: path.join(dir, 'runtime', 'elevated.stop'),
      helperPath: path.join(dir, 'runtime', 'elevated-helper.ps1'),
      launcherPath: path.join(dir, 'runtime', 'elevated-launcher.ps1'),
      parentPid: process.pid,
    };
    const scripts = buildElevationScripts(options);
    assert.match(scripts.helper, /elevationErrorFile/);
    assert.ok(scripts.helper.includes(options.elevationErrorFile));
    assert.ok(scripts.helper.includes('elevation: '));
    assert.match(scripts.helper, /Start-Process -FilePath \$exe/);
    assert.match(scripts.launcher, /-Verb RunAs/);
    assert.ok(scripts.launcher.includes(options.helperPath));
    assert.ok(scripts.launcher.includes('uac: '));
    assert.ok(scripts.launcher.includes(options.elevationErrorFile));

    const written = writeElevationScripts(options);
    assert.equal(written.helperPath, options.helperPath);
    const helperText = fs.readFileSync(options.helperPath, 'utf8');
    const launcherText = fs.readFileSync(options.launcherPath, 'utf8');
    assert.equal(helperText.charCodeAt(0), 0xfeff);
    assert.equal(launcherText.charCodeAt(0), 0xfeff);
    assert.ok(helperText.includes(options.elevationErrorFile));
    assert.ok(helperText.includes(options.errorFile));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('订阅配置预检使用随机临时文件调用 mihomo -t，并清理输出与临时文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mimoon-network-validate-'));
  const calls = [];
  let next = { error: null, stdout: '', stderr: '' };
  try {
    const manager = createCoreManager({
      userDataPath: dir,
      execFileImpl: (exe, args, options, callback) => {
        const tempPath = args.at(-1);
        calls.push({
          exe,
          args: [...args],
          options,
          text: fs.readFileSync(tempPath, 'utf8'),
        });
        callback(next.error, next.stdout, next.stderr);
      },
    });
    manager.ensureDirs();
    await assert.rejects(() => manager.validateConfig('proxies: []'), /尚未安装 mihomo 内核/);
    fs.writeFileSync(manager.paths.exePath, 'fake-mihomo');
    assert.deepEqual(await manager.validateConfig('proxies: []'), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].exe, manager.paths.exePath);
    assert.equal(calls[0].args[0], '-t');
    assert.equal(calls[0].args[1], '-d');
    assert.equal(calls[0].args[2], manager.paths.runtimeDir);
    assert.equal(calls[0].args[3], '-f');
    assert.match(path.basename(calls[0].args[4]), /^config\.validate-/);
    assert.equal(calls[0].text, 'proxies: []');
    assert.equal(calls[0].options.windowsHide, true);
    assert.equal(calls[0].options.timeout, 12000);
    assert.equal(fs.existsSync(calls[0].args[4]), false);

    next = {
      error: Object.assign(new Error('exit 1'), { code: 1 }),
      stdout: '',
      stderr: '\u001b[31mtime="2026-12-24" level=fatal msg="rule error"\u001b[0m\n',
    };
    await assert.rejects(() => manager.validateConfig('bad: yaml'), /订阅配置未通过 mihomo 校验：rule error/);
    assert.match(path.basename(calls[1].args[4]), /^config\.validate-/);
    assert.notEqual(calls[1].args[4], calls[0].args[4]);
    assert.equal(fs.existsSync(calls[1].args[4]), false);

    next = {
      error: Object.assign(new Error('killed'), { killed: true }),
      stdout: '',
      stderr: '',
    };
    await assert.rejects(() => manager.validateConfig('slow'), /配置校验超时/);
    assert.equal(fs.existsSync(calls[2].args[4]), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
