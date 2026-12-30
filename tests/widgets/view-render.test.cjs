// 小工具模板编译冒烟：确保宿主与组件仓库在共享模型后仍能正常加载。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const NAMED = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: '\u00a0' };

function decodeEntities(html) {
  return String(html).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    const named = NAMED[body.toLowerCase()];
    return named === undefined ? all : named;
  });
}

function createStubElement() {
  let html = '';
  return {
    style: {},
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    insertBefore() {},
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    set innerHTML(value) {
      html = String(value);
    },
    get innerHTML() {
      return html;
    },
    get textContent() {
      return decodeEntities(html);
    },
    get children() {
      const match = /^<div foo="([\s\S]*)">$/.exec(html);
      const attr = match ? decodeEntities(match[1]) : '';
      return [{ getAttribute: () => attr }];
    },
  };
}

test('WidgetsView 与组件仓库共享模型后都能编译模板', () => {
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: {
      createElement: createStubElement,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      documentElement: { dataset: {}, style: {} },
      body: { dataset: {} },
    },
    navigator: { userAgent: 'node' },
    HeroIcons: {},
    mimoon: {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });

  run('vendor/vue.global.prod.js');
  run('src/features/widgets/WidgetsOptions.js');
  run('src/features/widgets/WidgetsHelpers.js');
  run('src/features/widgets/WidgetRepositoryPanel.js');
  run('src/features/widgets/WidgetsView.js');

  assert.equal(typeof sandbox.MiWidgetsOptions, 'object');
  assert.equal(typeof sandbox.MiWidgetsHelpers, 'object');
  assert.equal(typeof sandbox.MiWidgetRepositoryPanel.setup, 'function');
  assert.equal(typeof sandbox.MiWidgetsView.setup, 'function');
  const compile = vm.runInContext('Vue.compile', sandbox);
  assert.equal(typeof compile(sandbox.MiWidgetRepositoryPanel.template), 'function');
  assert.equal(typeof compile(sandbox.MiWidgetsView.template), 'function');
});
