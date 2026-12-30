// 截图 Agent 与设置页模板编译冒烟：防 Vue 运行时模板写坏。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const NAMED = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: '\u00a0' };

function decodeEntities(html) {
  return String(html).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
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
  let attr = '';
  return {
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    style: {},
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    insertBefore() {},
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => null,
    set innerHTML(value) {
      html = String(value);
      const match = /^<div foo="([\s\S]*)">$/.exec(html);
      attr = match ? decodeEntities(match[1]) : '';
    },
    get innerHTML() {
      return html;
    },
    get textContent() {
      return decodeEntities(html);
    },
    get children() {
      return [{ getAttribute: () => attr }];
    },
  };
}

function createSandbox() {
  const document = {
    createElement: createStubElement,
    createElementNS: createStubElement,
    createTextNode: () => ({}),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    documentElement: { dataset: {}, style: {} },
    body: { dataset: {} },
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document,
    navigator: { userAgent: 'node' },
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    MiShotGeometry: {},
    HeroIcons: {},
    MiCalendarFormat: { FORMATS: [] },
    mimoon: {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.setTimeout = (...args) => setTimeout(...args);
  sandbox.clearTimeout = (id) => clearTimeout(id);
  sandbox.requestAnimationFrame = () => 0;
  sandbox.cancelAnimationFrame = () => {};
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  return { sandbox, run };
}

test('CaptureView 与 SettingsView 模板都能编译', () => {
  const { sandbox, run } = createSandbox();
  run('src/features/capture/capture-agent-actions.js');
  const components = ['CaptureToolbar', 'ShotHistoryView', 'RecordingView', 'ScrollCaptureView', 'StepEditorView'];
  for (const component of components) run('src/features/capture/' + component + '.js');
  run('src/features/capture/CaptureView.js');
  run('src/features/settings/SettingsView.js');
  const compile = vm.runInContext('Vue.compile', sandbox);
  for (const component of components) {
    assert.equal(typeof compile(sandbox['Mi' + component].template), 'function');
  }
  assert.equal(typeof compile(sandbox.MiCaptureView.template), 'function');
  assert.equal(typeof compile(sandbox.MiSettingsView.template), 'function');
});
