// 工作台模板编译冒烟：确保拆分配置与纯逻辑后，主视图仍能正常加载与编译。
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

function loadView() {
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
  run('src/features/workbench/WorkbenchOptions.js');
  run('src/features/workbench/WorkbenchHelpers.js');
  run('src/features/workbench/WorkbenchView.js');
  return sandbox;
}

test('WorkbenchView 在配置与 Helpers 后加载并编译模板', () => {
  const sandbox = loadView();
  assert.equal(typeof sandbox.MiWorkbenchOptions, 'object');
  assert.equal(typeof sandbox.MiWorkbenchHelpers, 'object');
  assert.equal(typeof sandbox.MiWorkbenchView.setup, 'function');
  const compile = vm.runInContext('Vue.compile', sandbox);
  assert.equal(typeof compile(sandbox.MiWorkbenchView.template), 'function');
});

test('暂停任务的看板卡片在工时位置显示暂停图标与已暂停，并保留淡黄色边框', () => {
  const template = loadView().MiWorkbenchView.template;
  const css = fs.readFileSync(path.join(ROOT, 'src/features/workbench/workbench.css'), 'utf8');
  const articleStart = template.indexOf('<article');
  const articleEnd = template.indexOf('</article>', articleStart);
  assert.ok(articleStart >= 0 && articleEnd > articleStart, '缺少任务卡片模板');
  const card = template.slice(articleStart, articleEnd);

  assert.match(card, /'is-paused': taskPaused\(task\)/);
  assert.match(card, /v-if="taskPaused\(task\)"[\s\S]*?class="wb-task-work is-paused"/);
  assert.match(card, /icon\('pause'\)[\s\S]*?已暂停/);
  assert.match(card, /v-else-if="taskWorkHoursText\(task\)"[\s\S]*?icon\('clock'\)/);

  const pausedRule = css.indexOf('.wb .wb-task.is-paused {');
  const softCardRule = css.indexOf('.wb .wb-task,\n.wb .wb-task:hover {');
  assert.ok(pausedRule > softCardRule, '暂停卡片边框规则必须晚于软表面覆盖');
  assert.match(
    css.slice(pausedRule, css.indexOf('}', pausedRule)),
    /border-color:\s*var\(--wb-paused-border\)/
  );
  const pausedHoverRule = css.indexOf('.wb .wb-task.is-paused:hover {');
  assert.ok(pausedHoverRule > pausedRule, '暂停卡片悬停时仍需保持淡黄色边框');
  assert.match(
    css.slice(pausedHoverRule, css.indexOf('}', pausedHoverRule)),
    /border-color:\s*var\(--wb-paused-border-hover\)/
  );
  for (const color of [
    '#ecd58f',
    '#e3c56f',
    'rgba(245, 216, 138, 0.4)',
    'rgba(248, 222, 148, 0.58)',
  ]) {
    assert.ok(css.includes(color), `缺少暂停卡片边框色 ${color}`);
  }
});
