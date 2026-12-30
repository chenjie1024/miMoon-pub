// 窗口资源清单自检：新增窗口或 feature 文件后，必须同步 src/bootstrap/manifest.js。
// 这里校验四件事：登记的文件都在、新文件没有漏登记、依赖排在用它的文件之前、窗口 kind 全覆盖。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

// 只被主进程 require、从不进入渲染层的共享模块。
const MAIN_ONLY_SHARED = ['src/shared/message-layout.js'];
// 由 bootstrap 之外的入口注入的全局（当前没有，保留扩展位）。
const EXTERNAL_GLOBALS = ['MiAntd'];

function readText(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8');
}

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function toPosix(value) {
  return value.replace(/\\/g, '/');
}

function loadManifest() {
  const file = path.join(ROOT, 'src/bootstrap/manifest.js');
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return sandbox.window.MiLoadManifest;
}

const manifest = loadManifest();

// 清单是在 vm 沙箱里取回来的，数组属于另一个 realm；统一转成本 realm 的数组，
// 否则 deepStrictEqual 会因为原型不同而判不等。
function hostArray(list) {
  return Array.from(list || []);
}

// 按 groupOrder 展开某个 kind 实际加载的脚本顺序，与 loader 的算法保持一致。
function scriptsFor(kind) {
  const groups = manifest.kinds[kind] || manifest.groupOrder;
  const order = manifest.groupOrder.filter(
    (group) => group === 'shared' || groups.includes(group)
  );
  return hostArray(order).flatMap((group) => hostArray(manifest.scriptGroups[group]));
}

function stylesFor(kind) {
  const groups = manifest.kinds[kind] || manifest.groupOrder;
  const order = manifest.groupOrder.filter(
    (group) => group === 'shared' || groups.includes(group)
  );
  return hostArray(order).flatMap((group) => hostArray(manifest.styleGroups[group]));
}

function allScripts() {
  return Object.values(manifest.scriptGroups).flatMap((list) => hostArray(list));
}

function allStyles() {
  return Object.values(manifest.styleGroups).flatMap((list) => hostArray(list));
}

// 统计每个文件定义的全局，用于检查「依赖先于使用者」。
const globalOwners = new Map();
for (const file of allScripts()) {
  const text = readText(file);
  const pattern = /(?:window|root|globalThis|self)\.([A-Z][A-Za-z0-9_]*)\s*=/g;
  let match;
  while ((match = pattern.exec(text))) {
    if (!globalOwners.has(match[1])) globalOwners.set(match[1], new Set());
    globalOwners.get(match[1]).add(file);
  }
}

// 主进程里创建窗口时声明的 kind，是清单必须覆盖的事实来源。
function windowKinds() {
  const kinds = new Set();
  for (const file of listFiles('electron/main')) {
    if (!file.endsWith('.cjs')) continue;
    const text = readText(file);
    const pattern = /window:\s*'([a-z0-9-]+)'/g;
    let match;
    while ((match = pattern.exec(text))) kinds.add(match[1]);
  }
  return [...kinds].sort();
}

test('清单里登记的文件都存在', () => {
  for (const file of [...allScripts(), ...allStyles()]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `清单里的文件不存在：${file}`);
  }
});

test('分组、kind 与 groupOrder 互相闭合', () => {
  const declared = new Set(manifest.groupOrder);
  for (const group of Object.keys(manifest.scriptGroups)) {
    assert.ok(declared.has(group), `scriptGroups 里的分组不在 groupOrder：${group}`);
  }
  for (const group of Object.keys(manifest.styleGroups)) {
    assert.ok(declared.has(group), `styleGroups 里的分组不在 groupOrder：${group}`);
  }
  for (const [kind, groups] of Object.entries(manifest.kinds)) {
    for (const group of groups) {
      assert.ok(declared.has(group), `kind ${kind} 引用了未声明的分组：${group}`);
    }
  }
  assert.equal(manifest.groupOrder[0], 'shared', 'shared 必须排在 groupOrder 第一位');
});

test('新增的 feature 与 shared 文件必须登记进清单', () => {
  const registered = new Set([...allScripts(), ...allStyles()].map(toPosix));

  for (const file of listFiles('src/features')) {
    if (!/\.(js|css)$/.test(file)) continue;
    assert.ok(registered.has(file), `feature 文件没有登记进 manifest：${file}`);
  }

  for (const file of listFiles('src/shared')) {
    if (!file.endsWith('.js')) continue;
    if (MAIN_ONLY_SHARED.includes(file)) continue;
    assert.ok(registered.has(file), `shared 脚本没有登记进 manifest：${file}`);
  }
});

test('每个窗口 kind 的脚本依赖都先于使用者加载', () => {
  for (const kind of Object.keys(manifest.kinds)) {
    const loaded = new Set();
    for (const file of scriptsFor(kind)) {
      const text = readText(file);
      const pattern = /window\.([A-Z][A-Za-z0-9_]*)/g;
      let match;
      while ((match = pattern.exec(text))) {
        const name = match[1];
        const owners = globalOwners.get(name);
        if (!owners || owners.has(file)) continue;
        if (EXTERNAL_GLOBALS.includes(name)) continue;
        assert.ok(
          loaded.has(name),
          `窗口 ${kind} 在 ${file} 里用到了 ${name}，但定义它的文件没有排在前面`
        );
      }
      for (const [name, owners] of globalOwners) {
        if (owners.has(file)) loaded.add(name);
      }
    }
  }
});

test('主进程创建的所有窗口 kind 都在清单里', () => {
  const kinds = windowKinds();
  assert.ok(kinds.length > 20, '没有从主进程解析出窗口 kind，检查解析规则');
  for (const kind of kinds) {
    assert.ok(manifest.kinds[kind], `窗口 kind 没有登记进 manifest：${kind}`);
  }
});

test('index.html 只保留基础样式、Vue 与引导加载器', () => {
  const html = readText('index.html');
  assert.match(html, /src\/styles\/tokens\.css/, 'index.html 应常驻 tokens.css');
  assert.match(html, /vendor\/vue\.global\.prod\.js/, 'index.html 应常驻 Vue');
  assert.match(html, /src\/bootstrap\/manifest\.js/, 'index.html 应加载清单');
  assert.match(html, /src\/bootstrap\/loader\.js/, 'index.html 应加载引导器');
  assert.doesNotMatch(html, /src\/features\//, 'feature 脚本必须由 loader 注入，不要写回 index.html');
  assert.doesNotMatch(html, /src\/main\.js/, 'main.js 必须由 loader 最后注入');
});

test('引导器在解析期同步注入，保证 did-finish-load 晚于 Vue 挂载', () => {
  const loader = readText('src/bootstrap/loader.js');
  // 主进程很多首帧数据是在 did-finish-load 之后立刻 send 的，异步注入会丢消息。
  assert.match(loader, /document\.readyState === 'loading'/);
  assert.match(loader, /document\.write\(/);
});

test('引导器输出的标签顺序：样式 → 分组脚本 → main.js', () => {
  const loader = readText('src/bootstrap/loader.js');

  function run(kind) {
    const written = [];
    const documentShim = {
      body: { dataset: {} },
      readyState: 'loading',
      write: (html) => written.push(html),
      head: { appendChild() {} },
      createElement: () => ({ addEventListener() {} }),
      querySelector: () => null,
    };
    const sandbox = {
      window: { MiLoadManifest: manifest, mimoon: { kind } },
      document: documentShim,
      console: { warn() {}, error() {} },
      Promise,
      Set,
    };
    vm.runInNewContext(loader, sandbox, { filename: 'loader.js' });
    return { written, document: documentShim };
  }

  const { written, document } = run('workbench');
  assert.equal(written.length, 1, '解析期应一次性写出全部标签');
  const html = written[0];
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);

  assert.deepEqual(links, stylesFor('workbench'));
  assert.deepEqual(scripts, scriptsFor('workbench').concat(['src/main.js']));
  assert.equal(scripts[scripts.length - 1], 'src/main.js', 'main.js 必须最后注入');
  assert.equal(document.body.dataset.kind, 'workbench', '应提前写好 body[data-kind]');

  // 未登记的 kind 回退为全部分组，避免白屏。
  const fallback = run('unknown-kind');
  const fallbackScripts = [...fallback.written[0].matchAll(/<script src="([^"]+)"><\/script>/g)].map(
    (m) => m[1]
  );
  assert.equal(fallbackScripts.length, allScripts().length + 1);
});

test('每个 kind 至少加载一个视图脚本', () => {
  for (const kind of Object.keys(manifest.kinds)) {
    const scripts = scriptsFor(kind);
    assert.ok(scripts.length >= 5, `窗口 ${kind} 加载的脚本过少，检查分组配置`);
    assert.ok(
      scripts.some((file) => /View\.js$/.test(file)),
      `窗口 ${kind} 没有任何 *View.js，界面会空白`
    );
  }
});
