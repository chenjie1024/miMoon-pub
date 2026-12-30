// 托盘菜单视图：多代理组快切、二级节点菜单与延迟刷新交互。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '../..');
const plain = (value) => JSON.parse(JSON.stringify(value));

function makeElement() {
  const decode = (raw) =>
    raw
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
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
      if (attr) this.children = [{ getAttribute: () => decode(attr[1]) }];
      text = decode(inner.replace(/<[^>]*>/g, ''));
    },
    get textContent() {
      return text;
    },
  };
}

function loadTray(api = {}) {
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: {
      activeElement: {},
      body: {},
      createElement: () => makeElement(),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
    mimoon: api,
    clearTimeout() {},
    setTimeout: () => 0,
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  sandbox.Vue.onMounted = (fn) => {
    sandbox.mount = fn;
  };
  sandbox.Vue.onBeforeUnmount = (fn) => {
    sandbox.unmount = fn;
  };
  run('src/features/tray-menu/TrayMenuView.js');
  return sandbox;
}

function makeNetwork() {
  return {
    status: 'running',
    busy: false,
    mode: 'rule',
    installed: true,
    activeProfileId: 'p1',
    tun: { enabled: false, pending: false, admin: false },
    profiles: [
      { id: 'p1', name: '订阅一' },
      { id: 'p2', name: '订阅二' },
    ],
    error: '',
    nodeQuick: {
      group: 'PROXY',
      current: '香港 01',
      total: 2,
      hidden: 0,
      nodes: [
        { name: '香港 01', current: true, delay: 36, favorite: false, recent: false },
        { name: '日本 02', current: false, delay: 52, favorite: false, recent: false },
      ],
      groups: [
        {
          group: 'PROXY',
          current: '香港 01',
          total: 2,
          hidden: 0,
          nodes: [
            { name: '香港 01', current: true, delay: 36, favorite: false, recent: false },
            { name: '日本 02', current: false, delay: 52, favorite: false, recent: false },
          ],
        },
        {
          group: 'GAME',
          current: '香港 01',
          total: 2,
          hidden: 0,
          nodes: [
            { name: '香港 01', current: true, delay: 36, favorite: false, recent: false },
            { name: '日本 02', current: false, delay: 52, favorite: false, recent: false },
          ],
        },
      ],
    },
  };
}

test('TrayMenuView 模板可编译并包含二级节点与订阅菜单', () => {
  const sandbox = loadTray();
  assert.equal(typeof sandbox.MiTrayMenuView, 'object');
  assert.equal(typeof sandbox.MiTrayMenuView.setup, 'function');
  const compile = vm.runInContext('Vue.compile', sandbox);
  assert.equal(typeof compile(sandbox.MiTrayMenuView.template), 'function');
  const template = sandbox.MiTrayMenuView.template;
  assert.match(template, /tray-subflyout/);
  assert.match(template, /tray-group-flyout/);
  assert.match(template, /toggleNodeGroup/);
  assert.match(template, /openNodeDashboard/);
  assert.match(template, /refresh-delays|refreshNodeDelays/);
  assert.match(template, /切换订阅/);
  assert.match(template, /role="menuitemcheckbox"/);
  assert.match(template, /run\('pure-mode'\)/);
  assert.match(template, /纯净模式/);
  const settingsIndex = template.indexOf("run('settings')");
  const pureIndex = template.indexOf("run('pure-mode')");
  const autoStartIndex = template.indexOf("run('autostart')");
  assert.ok(
    settingsIndex >= 0 && pureIndex > settingsIndex && autoStartIndex > pureIndex,
    '纯净模式开关应位于设置与开机自启之间'
  );
});

test('托盘菜单的纯净模式开关发送 pure-mode，并跟随主进程状态', async () => {
  const calls = [];
  let pushState = null;
  const sandbox = loadTray({
    onTrayMenuState(callback) {
      pushState = callback;
      return () => {};
    },
    getTrayMenuState: async () => ({ placement: 'bottom', pureMode: false }),
    trayMenuAction: async (action) => {
      calls.push(action);
      return true;
    },
    closeTrayMenu() {},
  });
  const view = sandbox.MiTrayMenuView.setup();
  await sandbox.mount();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(view.state.pureMode, false);
  view.run('pure-mode');
  assert.deepEqual(calls, ['pure-mode']);

  pushState({ pureMode: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.state.pureMode, true);

  pushState({ pureMode: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.state.pureMode, false);
  sandbox.unmount();
});

test('托盘快切列出代理组，点击组进入节点子菜单并按该组选择节点', async () => {
  const calls = [];
  let pushState = null;
  const network = makeNetwork();
  const api = {
    onTrayMenuState(callback) {
      pushState = callback;
      return () => {};
    },
    getTrayMenuState: async () => ({ placement: 'bottom', network }),
    trayMenuAction: async (action) => {
      calls.push(action);
      return true;
    },
    closeTrayMenu() {},
  };
  const sandbox = loadTray(api);
  const view = sandbox.MiTrayMenuView.setup();
  await sandbox.mount();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    plain(view.quickGroups.value.map((group) => group.group)),
    ['PROXY', 'GAME']
  );
  assert.equal(view.primaryGroup.value.group, 'PROXY');
  assert.equal(view.groupCurrentText(view.primaryGroup.value), '香港 01 · 36 ms');
  assert.equal(view.nodeGroupName.value, '');

  view.toggleNodeGroup(view.quickGroups.value[1], { detail: 1 });
  assert.equal(view.nodeGroupName.value, 'GAME');
  assert.equal(view.activeGroup.value.group, 'GAME');
  await new Promise((resolve) => setImmediate(resolve));

  await view.chooseNode(view.activeGroup.value, view.activeGroup.value.nodes[1]);
  assert.deepEqual(plain(calls.at(-1)), { network: 'node', value: '日本 02', group: 'GAME' });
  assert.equal(view.busy.value, false);
  const before = calls.length;
  await view.chooseNode(view.activeGroup.value, view.activeGroup.value.nodes[0]);
  assert.equal(calls.length, before);

  await view.refreshNodeDelays('GAME');
  assert.deepEqual(plain(calls.at(-1)), { network: 'refresh-delays', value: 'GAME' });
  assert.equal(view.refreshingGroup.value, '');
  view.openNodeDashboard();
  assert.deepEqual(plain(calls.at(-1)), { network: 'dashboard', target: 'proxies' });
  sandbox.unmount();
});

test('切换订阅在二级菜单内完成，并兼容没有 groups 的旧节点快照', async () => {
  const calls = [];
  const network = makeNetwork();
  const initial = { placement: 'bottom', network };
  let pushState = null;
  const sandbox = loadTray({
    onTrayMenuState(callback) {
      pushState = callback;
      return () => {};
    },
    getTrayMenuState: async () => initial,
    trayMenuAction: async (action) => {
      calls.push(action);
      return true;
    },
    closeTrayMenu() {},
  });
  const view = sandbox.MiTrayMenuView.setup();
  await sandbox.mount();
  await new Promise((resolve) => setImmediate(resolve));

  view.openNodeGroup(view.quickGroups.value[0], true);
  assert.equal(view.nodeGroupName.value, 'PROXY');
  view.toggleProfiles({ detail: 1 });
  assert.equal(view.profilesOpen.value, true);
  assert.equal(view.nodeGroupName.value, '');
  await view.selectProfile('p2');
  assert.deepEqual(plain(calls.at(-1)), { network: 'profile', value: 'p2' });
  assert.equal(view.profilesOpen.value, false);

  view.openProfiles(true);
  assert.equal(view.profilesOpen.value, true);
  view.closeSub();
  assert.equal(view.profilesOpen.value, false);
  assert.equal(view.subOpen.value, '');

  const legacy = makeNetwork();
  delete legacy.nodeQuick.groups;
  pushState({ placement: 'bottom', network: legacy });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(plain(view.quickGroups.value.map((group) => group.group)), ['PROXY']);
  assert.equal(view.primaryGroup.value.current, '香港 01');
  assert.match(view.groupCurrentText(view.primaryGroup.value), /36 ms/);
  sandbox.unmount();
});
