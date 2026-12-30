const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  normalizeRoots,
  scanRoots,
  searchEntries,
  createSearchEngine,
  isIgnoredRelative,
} = require('../../electron/main/services/file-search-engine.cjs');
const {
  createFileSearch,
  normalizeQuery,
  searchActions,
  searchTasks,
  plainText,
} = require('../../electron/main/services/file-search.cjs');
const { createSettingsStore } = require('../../electron/main/services/settings-store.cjs');

// 创建测试用临时目录。
function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// 轮询等待条件成立，用于监听与异步缓存写入。
async function waitFor(check, timeout = 6000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return false;
}

test('文件索引：扫描会跳过依赖与系统目录', async () => {
  const root = tempDir('mimoon-scan-');
  try {
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'app.js'), 'x');
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'index.js'), 'x');
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'config'), 'x');
    fs.mkdirSync(path.join(root, 'AppData', 'Roaming'), { recursive: true });
    fs.writeFileSync(path.join(root, 'AppData', 'Roaming', 'state.json'), 'x');
    const result = await scanRoots([root]);
    const names = result.entries.map((entry) => path.basename(entry.path)).sort();
    assert.deepEqual(names, ['app.js', 'src']);
    assert.equal(result.files, 1);
    assert.equal(result.dirs, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件索引：普通目录里的系统同名文件夹不会被跳过', async () => {
  const root = tempDir('mimoon-windows-folder-');
  try {
    fs.mkdirSync(path.join(root, 'Windows'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Windows', 'notes.txt'), 'x');
    const { entries } = await scanRoots([root]);
    assert.ok(entries.some((entry) => entry.path === path.join(root, 'Windows')));
    assert.ok(entries.some((entry) => entry.path.endsWith('notes.txt')));
    // 盘符根目录下的系统目录仍应跳过。
    assert.equal(isIgnoredRelative('Windows', true), true);
    assert.equal(isIgnoredRelative('Windows', false), false);
    assert.equal(isIgnoredRelative('project\\node_modules\\pkg', false), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件索引：名字命中排在路径命中前面', async () => {
  const root = tempDir('mimoon-rank-');
  try {
    fs.writeFileSync(path.join(root, 'report.pdf'), 'x');
    fs.mkdirSync(path.join(root, 'archive', 'old-report'), { recursive: true });
    fs.writeFileSync(path.join(root, 'archive', 'old-report', 'notes.txt'), 'x');
    const { entries } = await scanRoots([root]);
    const results = searchEntries(entries, 'report', 10);
    assert.equal(results[0].entry.path, path.join(root, 'report.pdf'));
    assert.ok(results.some((candidate) => candidate.entry.path.endsWith('notes.txt')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件索引：多关键词可以跨目录与文件名匹配', async () => {
  const root = tempDir('mimoon-path-');
  try {
    fs.mkdirSync(path.join(root, '2026'), { recursive: true });
    fs.writeFileSync(path.join(root, '2026', ' Quarterly Report.pdf'), 'x');
    const { entries } = await scanRoots([root]);
    const results = searchEntries(entries, '2026 quarterly', 10);
    assert.equal(results.length, 1);
    assert.equal(results[0].entry.path, path.join(root, '2026', ' Quarterly Report.pdf'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件索引：大小写不敏感且范围规范化会去掉重复目录', () => {
  assert.equal(normalizeQuery('  Hello \n World '), 'Hello World');
  const root = tempDir('mimoon-normalize-');
  try {
    const inner = path.join(root, 'docs');
    fs.mkdirSync(inner);
    assert.deepEqual(normalizeRoots([root, inner, root, '']), [root]);
    const entries = [
      {
        path: path.join(root, 'README.md'),
        lowerName: 'readme.md',
        lowerPath: path.join(root, 'README.md').toLowerCase(),
        isDir: false,
      },
    ];
    assert.equal(searchEntries(entries, 'readme', 5).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件搜索服务：任务、操作与检索范围校验', async () => {
  const root = tempDir('mimoon-service-');
  const cacheRoot = tempDir('mimoon-cache-');
  const cachePath = path.join(cacheRoot, 'index.bin');
  const opened = [];
  const service = createFileSearch({
    cachePath,
    getRoots: () => [root],
    getBoard: () => ({
      columns: [{ id: 'todo', title: '待办' }],
      tasks: [
        { id: 't1', title: '整理周报', note: '<p>季度总结</p>', columnId: 'todo', updatedAt: 1 },
        { id: 't2', title: '已删除', columnId: 'todo', deletedAt: 1 },
      ],
    }),
    openPath: async (target) => {
      opened.push(target);
      return '';
    },
    revealPath: () => {},
    onStatus: () => {},
  });
  try {
    fs.writeFileSync(path.join(root, 'weekly.md'), 'x');
    const outside = path.join(cacheRoot, 'outside.txt');
    fs.writeFileSync(outside, 'x');
    await service.start();
    const result = service.query({ text: 'weekly' });
    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].name, 'weekly.md');
    assert.equal(result.tasks.length, 0);
    assert.ok(searchTasks({
      columns: [{ id: 'todo', title: '待办' }],
      tasks: [{ id: 't1', title: '整理周报', columnId: 'todo', updatedAt: 1 }],
    }, '周报').length === 1);
    assert.equal(plainText('<p>季度&nbsp;总结</p>'), '季度 总结');
    assert.ok(searchActions('重建').some((action) => action.id === 'rebuild'));
    assert.ok(searchActions('小工具').some((action) => action.id === 'widgets'));
    const emptyActions = service.query({ text: '' }).actions;
    assert.equal(emptyActions.length, 4);
    assert.ok(emptyActions.some((action) => action.id === 'widgets'));

    const openedInside = await service.openFile({ path: path.join(root, 'weekly.md') });
    assert.deepEqual(openedInside, { ok: true });
    assert.equal(opened.length, 1);

    const openedOutside = await service.openFile({ path: outside });
    assert.equal(openedOutside.ok, false);
    assert.equal(opened.length, 1);

    const missing = await service.openFile({ path: path.join(root, 'missing.md') });
    assert.equal(missing.ok, false);
  } finally {
    service.stop();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cacheRoot, { recursive: true, force: true });
  }
});

test('文件索引：快照可复用，新引擎启动后直接可用', async () => {
  const root = tempDir('mimoon-cache-src-');
  const cacheRoot = tempDir('mimoon-cache-dir-');
  const cachePath = path.join(cacheRoot, 'file-search.bin');
  const first = createSearchEngine({ cachePath });
  try {
    fs.writeFileSync(path.join(root, 'cached-file.txt'), 'x');
    await first.start([root]);
    const cached = await waitFor(() => fs.existsSync(cachePath));
    assert.equal(cached, true, '索引快照应写入磁盘');
    first.stop();

    const second = createSearchEngine({ cachePath });
    try {
      await second.start([root]);
      assert.equal(second.status().cached, true);
      const result = second.query('cached', 5);
      assert.equal(result.items.length, 1);
      assert.equal(result.items[0].name, 'cached-file.txt');
      await second.rebuild();
      assert.equal(second.status().cached, false);
      assert.equal(second.status().phase, 'ready');
      // 等快照写入完成再删临时目录，避免测试清理与缓存写入竞争。
      await new Promise((resolve) => setTimeout(resolve, 300));
    } finally {
      second.stop();
    }

    // 冷启动时直接重建，不能先读回缺少新增文件的旧快照。
    fs.writeFileSync(path.join(root, 'fresh-file.txt'), 'new');
    const service = createFileSearch({ cachePath, getRoots: () => [root] });
    try {
      assert.equal(service.status().phase, 'idle');
      await service.start({ forceScan: true });
      assert.equal(service.status().cached, false);
      assert.equal(service.query({ text: 'fresh-file' }).files.length, 1);
      await service.pause();
    } finally {
      service.stop();
    }
  } finally {
    first.stop();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cacheRoot, { recursive: true, force: true });
  }
});

test('文件搜索设置：默认 Ctrl+K，范围去重并拒绝相对路径', () => {
  const dir = tempDir('mimoon-search-settings-');
  try {
    const store = createSettingsStore(
      path.join(dir, 'mimoon.db'),
      path.join(dir, 'settings.json')
    );
    const defaults = store.load();
    assert.equal(defaults.fileSearchHotkey, 'Ctrl+K');
    assert.deepEqual(defaults.fileSearchRoots, []);
    assert.equal(defaults.fileSearchRootsReady, false);

    const home = path.resolve(os.homedir());
    const nested = path.join(home, 'Documents');
    const next = store.set({
      ...defaults,
      fileSearchHotkey: 'ctrl+shift+f',
      fileSearchRoots: [home, nested, home, 'relative-folder'],
      fileSearchRootsReady: true,
    });
    assert.equal(next.fileSearchHotkey, 'Ctrl+Shift+F');
    assert.deepEqual(next.fileSearchRoots, [home]);
    assert.equal(next.fileSearchRootsReady, true);

    const invalid = store.set({ ...next, fileSearchHotkey: 'not-a-shortcut' });
    assert.equal(invalid.fileSearchHotkey, '');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('文件索引：监听新增文件后增量更新', { skip: process.platform !== 'win32' }, async () => {
  const root = tempDir('mimoon-watch-');
  const engine = createSearchEngine({});
  try {
    await engine.start([root]);
    assert.ok(engine.status().watching > 0);
    fs.writeFileSync(path.join(root, '刚刚出现.txt'), 'x');
    const found = await waitFor(() => engine.query('刚刚出现', 5).items.length === 1);
    assert.equal(found, true, '文件监听应把新文件加入索引');
  } finally {
    engine.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('文件索引：闲置 pause 释放条目与监听，重新 start 可恢复', async () => {
  const root = tempDir('mimoon-pause-');
  const cacheRoot = tempDir('mimoon-pause-cache-');
  const cachePath = path.join(cacheRoot, 'index.bin');
  const engine = createSearchEngine({ cachePath });
  try {
    fs.writeFileSync(path.join(root, 'paused-report.md'), 'x');
    await engine.start([root]);
    assert.ok(engine.status().entries > 0);
    assert.equal(engine.query('paused-report', 5).items.length, 1);

    assert.equal(await engine.pause(), true);
    assert.equal(engine.status().phase, 'idle');
    assert.equal(engine.status().entries, 0);
    assert.equal(engine.status().watching, 0);
    assert.equal(engine.query('paused-report', 5).items.length, 0, 'pause 后不再有检索结果');

    // 重新启动：pause 会把增量落盘，这里应能直接读快照恢复。
    assert.ok(fs.existsSync(cachePath), 'pause 时应把快照写盘');
    await engine.start([root]);
    assert.ok(engine.status().entries > 0);
    assert.equal(engine.query('paused-report', 5).items.length, 1);
  } finally {
    engine.stop();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
    fs.rmSync(cacheRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 60 });
  }
});

test('文件索引：stop 之后 pause 不再生效', async () => {
  const engine = createSearchEngine({});
  engine.stop();
  assert.equal(await engine.pause(), false);
});

test('文件搜索服务：暴露 pause 供主进程闲置释放', () => {
  const service = createFileSearch({
    cachePath: '',
    getRoots: () => [],
    getBoard: () => null,
    openPath: async () => '',
    revealPath: () => {},
    onStatus: () => {},
  });
  assert.equal(typeof service.pause, 'function');
  service.stop();
});
