// 日历窗口模板与页签外观冒烟：确保标题栏页签能编译并沿用工作台玻璃分段。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');

function loadView() {
  function decodeHtml(raw) {
    return raw
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
  }
  function makeElement() {
    let inner = '';
    let text = '';
    return {
      style: {},
      setAttribute() {},
      getContext: () => null,
      get innerHTML() {
        return inner;
      },
      set innerHTML(value) {
        inner = String(value);
        const attr = /^<div foo="([\s\S]*)">$/.exec(inner);
        if (attr) {
          this.children = [{ getAttribute: () => decodeHtml(attr[1]) }];
        }
        text = decodeHtml(inner.replace(/<[^>]*>/g, ''));
      },
      get textContent() {
        return text;
      },
    };
  }
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: {
      createElement: () => makeElement(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      documentElement: { dataset: {}, style: {} },
      body: { dataset: {} },
    },
    navigator: { userAgent: 'node' },
    clearTimeout() {},
    clearInterval() {},
    setTimeout() {},
    setInterval() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  run('src/shared/icons/heroicons.js');
  run('src/shared/calendar-date.js');
  run('src/shared/holidays.js');
  run('src/features/calendar/CalendarView.js');
  return sandbox;
}

test('CalendarView 注册到 window.MiCalendarView 且页签模板可编译', () => {
  const sandbox = loadView();
  assert.equal(typeof sandbox.MiCalendarView, 'object');
  assert.equal(typeof sandbox.MiCalendarView.setup, 'function');
  const compile = vm.runInContext('Vue.compile', sandbox);
  assert.equal(typeof compile(sandbox.MiCalendarView.template), 'function');
});

test('日历页签采用工作台优先级的玻璃分段与回弹滑块动画', () => {
  const template = loadView().MiCalendarView.template;
  const css = fs.readFileSync(path.join(ROOT, 'src/features/calendar/calendar.css'), 'utf8');
  const workbenchCss = fs.readFileSync(path.join(ROOT, 'src/features/workbench/workbench.css'), 'utf8');
  const navStart = template.indexOf('<nav class="cal-tabs"');
  const navEnd = template.indexOf('</nav>', navStart);
  assert.ok(navStart >= 0 && navEnd > navStart, '缺少日历页签导航');
  const nav = template.slice(navStart, navEnd);

  assert.match(nav, /:data-tab="tab"/);
  assert.match(nav, /aria-label="日历页面"/);
  assert.match(nav, /:class="\{ active: tab === 'calendar' \}"/);
  assert.match(nav, /:class="\{ active: tab === 'stats' \}"/);
  assert.match(nav, /:class="\{ active: tab === 'settings' \}"/);
  assert.equal((nav.match(/:aria-current="tab === '[a-z]+' \? 'page' : null"/g) || []).length, 3);
  assert.match(nav, /@click="switchTab\('calendar'\)"/);
  assert.match(nav, /@click="switchTab\('stats'\)"/);
  assert.match(nav, /@click="switchTab\('settings'\)"/);
  assert.match(nav, /<span class="cal-tabs-glider" aria-hidden="true"><\/span>/);
  assert.ok(nav.lastIndexOf('@click="switchTab(\'settings\')"') < nav.indexOf('class="cal-tabs-glider"'));
  assert.equal((template.match(/class="cal-tabs-glider"/g) || []).length, 1);
  assert.doesNotMatch(template, /cal-tab-indicator|translateX\(' \+ tabIndex/);

  function readRule(source, selector) {
    const start = source.indexOf(selector);
    assert.ok(start >= 0, '缺少样式规则：' + selector);
    const brace = source.indexOf('{', start);
    assert.ok(brace >= 0, '样式规则缺少声明块：' + selector);
    return source.slice(brace + 1, source.indexOf('}', brace));
  }

  const tabsSection = css.slice(css.indexOf('/* 页签：'));
  assert.ok(tabsSection.length > 0, '缺少页签样式区');
  const tabsRule = readRule(tabsSection, '.cal-tabs');
  assert.match(tabsRule, /position:\s*relative;/);
  assert.match(tabsRule, /display:\s*flex;/);
  assert.match(tabsRule, /width:\s*330px;/);
  assert.match(tabsRule, /height:\s*42px;/);
  assert.match(tabsRule, /overflow:\s*hidden;/);
  assert.match(tabsRule, /border:\s*0;/);
  assert.match(tabsRule, /border-radius:\s*13px;/);
  assert.match(tabsRule, /background:\s*var\(--cal-tabs-bg\);/);
  assert.match(tabsRule, /box-shadow:\s*var\(--cal-tabs-shadow\);/);
  assert.match(tabsRule, /backdrop-filter:\s*blur\(12px\) saturate\(125%\);/);

  const buttonRule = readRule(css, '.cal-tabs button');
  assert.match(buttonRule, /z-index:\s*2;/);
  assert.match(buttonRule, /flex:\s*1 1 0;/);
  assert.match(buttonRule, /transition:\s*color 300ms ease;/);
  const activeButtonRule = readRule(css, '.cal-tabs button.active');
  assert.match(activeButtonRule, /color:\s*var\(--cal-tabs-active-ink\);/);
  assert.match(activeButtonRule, /background:\s*transparent;/);
  assert.match(css, /--cal-tabs-bg:\s*rgba\(255, 255, 255, 0\.28\);/);
  assert.match(css, /--cal-tabs-bg:\s*rgba\(255, 255, 255, 0\.055\);/);
  assert.match(css, /--cal-tabs-active-ink:\s*#252b38;/);
  assert.match(css, /--cal-tabs-active-ink:\s*#202631;/);

  const gliderRule = readRule(css, '.cal-tabs-glider');
  const bounce = 'cubic-bezier(0.37, 1.95, 0.66, 0.56)';
  assert.match(gliderRule, /width:\s*calc\(\(100% - 6px\) \/ 3\);/);
  assert.match(gliderRule, /transition:/);
  assert.ok(gliderRule.includes('transform 500ms ' + bounce));
  assert.match(gliderRule, /background 400ms ease-in-out/);
  assert.match(gliderRule, /box-shadow 400ms ease-in-out/);
  // 与工作台优先级选择器保持同一条回弹曲线，后续改其中一侧时测试会提醒同步。
  assert.ok(readRule(workbenchCss, '.mi-priority-glider').includes(bounce));

  for (const [id, shift] of [
    ['calendar', null],
    ['stats', 'translateX(100%)'],
    ['settings', 'translateX(200%)'],
  ]) {
    const rule = readRule(css, `.cal-tabs[data-tab="${id}"] .cal-tabs-glider`);
    assert.match(rule, /background:\s*linear-gradient\(/);
    assert.match(rule, /box-shadow:/);
    if (shift) assert.ok(rule.includes('transform: ' + shift + ';'));
    else assert.doesNotMatch(rule, /transform:\s*translateX/);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.cal-tabs-glider,\s*\.cal-tabs button \{ transition: none; \}/);
  assert.doesNotMatch(css, /\.cal-tab-indicator/);
});
