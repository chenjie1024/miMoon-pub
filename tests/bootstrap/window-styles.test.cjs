// 窗口样式自检：模板里用到的 class，必须有某个「该窗口实际加载的样式文件」定义它。
// 背景：按窗口拆包后每个窗口只加载自己的 CSS，跨 feature 借用样式（例如搜索窗复用命令面板
// 的 .cp-*、工作台复用便签的 .note-skin）会静默掉样式。这里把这种借用变成测试失败。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

// index.html 常驻、所有窗口都有的样式。
const STATIC_STYLES = [
  'src/styles/tokens.css',
  'src/styles/base.css',
  'src/styles/system.css',
  'src/styles/controls.css',
];

function readText(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8');
}

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(rel));
    else out.push(rel);
  }
  return out;
}

function hostArray(list) {
  return Array.from(list || []);
}

function loadManifest() {
  const file = path.join(ROOT, 'src/bootstrap/manifest.js');
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return sandbox.window.MiLoadManifest;
}

const manifest = loadManifest();

// 每个 CSS 文件定义过的类名。
function cssClasses(file) {
  const classes = new Set();
  for (const match of readText(file).matchAll(/\.(-?[a-zA-Z_][a-zA-Z0-9_-]*)/g)) {
    classes.add(match[1]);
  }
  return classes;
}

const styleFiles = listFiles('src').filter((file) => file.endsWith('.css'));
const classOwners = new Map();
for (const file of styleFiles) {
  for (const name of cssClasses(file)) {
    if (!classOwners.has(name)) classOwners.set(name, []);
    classOwners.get(name).push(file);
  }
}

// 某个 kind 实际加载的样式与脚本（与 loader 的取子集算法一致）。
function groupsFor(kind) {
  return manifest.kinds[kind] || manifest.groupOrder;
}

function loadedStyles(kind) {
  const groups = groupsFor(kind);
  const order = manifest.groupOrder.filter(
    (group) => group === 'shared' || groups.includes(group)
  );
  return new Set([
    ...STATIC_STYLES,
    ...hostArray(order).flatMap((group) => hostArray(manifest.styleGroups[group])),
  ]);
}

function loadedScripts(kind) {
  const groups = groupsFor(kind);
  const order = manifest.groupOrder.filter(
    (group) => group === 'shared' || groups.includes(group)
  );
  return hostArray(order).flatMap((group) => hostArray(manifest.scriptGroups[group]));
}

// 只取静态 class 属性；:class 表达式里大量是变量名，会把结果弄脏。
function classesUsed(kind) {
  const used = new Set();
  for (const file of loadedScripts(kind)) {
    for (const match of readText(file).matchAll(/(?<!:)\bclass="([^"]*)"/g)) {
      for (const token of match[1].split(/\s+/)) {
        if (/^[a-z][a-z0-9-]*$/.test(token)) used.add(token);
      }
    }
  }
  return used;
}

test('每个窗口用到的 class 都由它加载的样式定义', () => {
  const problems = [];
  for (const kind of Object.keys(manifest.kinds)) {
    const loaded = loadedStyles(kind);
    for (const name of classesUsed(kind)) {
      const owners = classOwners.get(name);
      if (!owners || !owners.length) continue; // 未定义：可能是通用词或运行时拼出来
      if (owners.some((file) => loaded.has(file))) continue;
      problems.push(`窗口 ${kind} 用了 .${name}，但只在 ${owners.join(', ')} 里定义`);
    }
  }
  assert.deepEqual(problems, [], '有窗口夸 feature 借样式，拆分后会掉样式');
});

test('styles/ 下的常驻样式存在且被 index.html 加载', () => {
  const html = readText('index.html');
  for (const file of STATIC_STYLES) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `常驻样式不存在：${file}`);
    const href = file.replace('src/', '');
    assert.ok(html.includes(`href="${file}"`), `index.html 没有加载 ${href}`);
  }
});
