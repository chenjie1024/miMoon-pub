// 悬浮球渲染冒烟：用仓库自带的 Vue 全局构建编译球模板、跑一遍 setup。
// 不引第三方 DOM 库，只补模板编译 / rAF / 计时器需要的最小接口。
// 守的是三类回归：模板写坏、setup 引用到不存在的变量、动画链停不下来或醒不过来。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// 只覆盖编译器会用到的实体；够 decodeEntities 走通即可。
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

// Vue 的模板编译器会写一次 <div foo="..."> 再读回属性的方式解码实体。
function createStubElement() {
  let html = '';
  let attr = '';
  return {
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    style: {},
    setAttribute() {},
    getAttribute() {
      return null;
    },
    appendChild() {},
    insertBefore() {},
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => null,
    getAnimations: () => [],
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

// 搭一个只有渲染层所需能力的最小沙箱，并手动驱动 requestAnimationFrame。
function createBallSandbox() {
  const frameQueue = [];
  const doc = {
    createElement: createStubElement,
    createElementNS: createStubElement,
    createTextNode: () => ({}),
    createComment: () => ({}),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    documentElement: { dataset: {}, style: {} },
    body: { dataset: {} },
  };

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: doc,
    navigator: { userAgent: 'node' },
    screenX: 100,
    screenY: 100,
    screen: { availWidth: 1920, availHeight: 1040 },
    devicePixelRatio: 1,
    performance: { now: () => 0 },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  sandbox.setTimeout = (...args) => setTimeout(...args);
  sandbox.clearTimeout = (id) => clearTimeout(id);
  sandbox.setInterval = (...args) => setInterval(...args);
  sandbox.clearInterval = (id) => clearInterval(id);
  sandbox.requestAnimationFrame = (callback) => frameQueue.push(callback);
  sandbox.cancelAnimationFrame = () => {};
  sandbox.MiTheme = { resolve: () => 'light', apply: () => {}, onSystemChange: () => () => {} };
  sandbox.HeroIcons = {};
  // 球窗口用到的 preload 接口；测试只关心渲染层，全部做成空实现。
  sandbox.mimoon = {
    getSettings: async () => ({ settings: {} }),
    onSettings: () => () => {},
    setInteractive() {},
    requestAlign() {},
    notifyBallLeave() {},
    onBallGaze: () => () => {},
    onBallEmotion: () => () => {},
    getMusicState: async () => ({ playing: false, source: '' }),
    onBallMusic: () => () => {},
    openSettings() {},
  };
  vm.createContext(sandbox);

  const run = (file) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  assert.equal(typeof sandbox.Vue.compile, 'function', 'vendored Vue 需要带运行时编译器');
  // 共享模块里 color.js 直接挂 window，跟着渲染层在沙箱里跑。
  ['src/shared/ball-expression.js', 'src/shared/ball-shape.js', 'src/shared/ball-hands.js', 'src/shared/ball-colors.js', 'src/shared/color.js'].forEach(run);
  run('src/features/notice/liquid-math.js');
  run('src/features/ball/ExplodedOrb.js');
  run('src/features/ball/ball-motion.js');
  run('src/features/ball/BallView.js');

  return { sandbox, frameQueue };
}

test('悬浮球渲染与动画链', async (t) => {
  const { sandbox, frameQueue } = createBallSandbox();
  const view = sandbox.window.MiBallView;
  assert.ok(view, 'BallView.js 应挂上 window.MiBallView');

  await t.test('模板能编译成 render 函数', () => {
    const compile = vm.runInContext('Vue.compile', sandbox);
    assert.equal(typeof compile(view.template), 'function');
  });

  await t.test('贴边小球沿斜轴展开五层，负坐标屏幕和窗口边界内都能放下', async () => {
    const orb = sandbox.MiExplodedOrb;
    assert.equal(typeof sandbox.Vue.compile(orb.template), 'function');
    const { reactive, nextTick } = sandbox.Vue;
    const props = reactive({ active: false, settings: { size: 36 } });
    const screen = sandbox.screen;
    screen.availLeft = -1920;
    screen.availTop = -100;
    sandbox.innerWidth = sandbox.innerHeight = 300;
    const { layout, layers } = orb.setup(props);
    assert.equal(layers.length, 5);
    for (const [x, y, size] of [[-141, -141, 12], [1749, 869, 36], [810, -77, 140]]) {
      sandbox.screenX = screen.availLeft + x;
      sandbox.screenY = screen.availTop + y;
      props.settings.size = size;
      props.active = true;
      await nextTick();
      const px = (name) => Number.parseFloat(layout.value[name]);
      const width = px('--part-size');
      for (const { style } of layers) {
        const left = 150 + px('--center-x') + (style['--dx'] - 0.5) * width;
        const top = 150 + px('--center-y') + (style['--dy'] - 0.5) * width;
        assert.ok(left >= 0 && top >= 0 && left + width <= 300 && top + width <= 300);
        assert.ok(x + left >= 0 && x + left + width <= screen.availWidth);
        assert.ok(y + top >= 0 && y + top + width <= screen.availHeight);
      }
      props.active = false;
      await nextTick();
    }
  });

  await t.test('水滴先拉长再离开，回弹后稳定在点击位置，四个方向的液桥不交叉', () => {
    const { dropFrame, buildLayout, neckPath } = sandbox.MiLiquidMath;
    assert.ok(dropFrame(310).attached && dropFrame(310).progress < dropFrame(500).progress);
    assert.ok(dropFrame(640).progress > 1 && dropFrame(790).progress < 1);
    const end = dropFrame(1080);
    assert.ok(end.settled && !end.attached);
    assert.equal(end.progress, 1);
    assert.equal(end.neckOpacity, 0);
    for (const fixedDir of ['up', 'down', 'left', 'right']) {
      const layout = buildLayout({ fixedDir, settings: { size: 36 } });
      const { rim, topEnd, baseCenter } = neckPath(layout, 0.5);
      const [, x, y] = rim.split(' ');
      // 液桥同一侧的两个端点应位于分离轴的同一边。
      const side = (px, py) =>
        (py - baseCenter.y) * layout.axis.x - (px - baseCenter.x) * layout.axis.y;
      assert.ok(side(Number(x), Number(y)) * side(topEnd.x, topEnd.y) > 0, fixedDir);
    }
  });

  const setup = view.setup();

  await t.test('快捷菜单按设置显示入口，最多六个，点击后关闭并且只调用对应操作', () => {
    const actions = [];
    const commands = ['openQuickCreate', 'openSearch', 'openWorkbench', 'openWidgets', 'openConvert', 'openNetwork', 'openSettings'];
    for (const name of commands) sandbox.mimoon[name] = () => actions.push(name);
    const defaultMenu = ['openQuickCreate', 'openSearch', 'openWorkbench', 'openWidgets', 'openNetwork', 'openSettings'];
    const actionsInMenu = () => Array.from(setup.menuItems.value, (item) => item.action);
    assert.deepEqual(actionsInMenu(), defaultMenu);
    for (const item of setup.menuItems.value) {
      setup.menuOpen.value = true;
      setup.runMenuItem(item);
      assert.equal(setup.menuOpen.value, false);
    }
    assert.deepEqual(actions, defaultMenu);

    // 自定义时不按保存顺序、只按固定顺序展示，并且不认识的入口会被忽略。
    actions.length = 0;
    setup.settings.ballMenuItems = ['openSettings', 'openConvert', 'openSearch', 'unknown'];
    assert.deepEqual(actionsInMenu(), ['openSearch', 'openConvert', 'openSettings']);
    for (const item of setup.menuItems.value) {
      setup.menuOpen.value = true;
      setup.runMenuItem(item);
    }
    assert.deepEqual(actions, ['openSearch', 'openConvert', 'openSettings']);

    // 空列表回退默认六项。
    setup.settings.ballMenuItems = [];
    assert.deepEqual(actionsInMenu(), defaultMenu);
    // 菜单网格列数跟随后端布局给出的 columns，六项时仍是原来的两列。
    setup.menuPlacement.value = { left: 10, top: 10, width: 114, height: 164, columns: 2, side: 'right' };
    assert.equal(setup.menuStyle.value.gridTemplateColumns, 'repeat(2, minmax(0, 1fr))');
    setup.menuPlacement.value = { left: 10, top: 10, width: 78, height: 63, columns: 1, side: 'below' };
    assert.equal(setup.menuStyle.value.gridTemplateColumns, 'repeat(1, minmax(0, 1fr))');
    setup.settings.ballMenuItems = defaultMenu;
  });

  await t.test('按压时眼睛横撑纵压，松手还原', () => {
    const idle = setup.eyeRects.value[0].rect;
    const widthIdle = Number(idle.width);
    const heightIdle = Number(idle.height);
    setup.pressed.value = true;
    const pressed = setup.eyeRects.value[0].rect;
    assert.ok(Number(pressed.width) > widthIdle, '按压时眼睛应变宽');
    assert.ok(Number(pressed.height) < heightIdle, '按压时眼睛应变矮');
    setup.pressed.value = false;
    assert.equal(Number(setup.eyeRects.value[0].rect.width), widthIdle);
  });

  // 手动驱动 rAF：先跑一帧再决定要不要下一帧，才能验证“停”和“醒”。
  let clock = 0;
  const runFrames = (limit) => {
    let count = 0;
    while (frameQueue.length > 0 && count < limit) {
      const callback = frameQueue.shift();
      clock += 16.7;
      callback(clock);
      count += 1;
    }
    return count;
  };
  const move = (clientX, clientY) =>
    setup.onMove({ clientX, clientY, screenX: clientX, screenY: clientY, button: 0, pointerId: 1 });

  await t.test('视线弹簧收敛后不再排帧', () => {
    move(20, 20); // 球体之外，只跑视线弹簧
    assert.ok(frameQueue.length > 0, '瞄准后应排上帧');
    const frames = runFrames(600);
    assert.equal(frameQueue.length, 0, '弹簧收敛后动画链必须停在原地');
    assert.ok(frames > 1 && frames < 600, '应在有限帧内收敛，实际 ' + frames);
  });

  await t.test('连续瞄准只占一帧', () => {
    for (let i = 0; i < 5; i += 1) move(20 + i, 20);
    assert.equal(frameQueue.length, 1);
    runFrames(600);
  });

  await t.test('锁屏挂起后不再排帧，恢复后能立即醒', () => {
    runFrames(600); // 先把队列排空，避免挂起前的帧干扰判断
    setup.suspended.value = true;
    move(30, 30);
    assert.equal(frameQueue.length, 0, '挂起期间不该再排帧');
    setup.suspended.value = false;
    move(30, 30);
    assert.equal(frameQueue.length, 1, '恢复后应能立即排帧');
    runFrames(600);
  });

  await t.test('趋近倾斜与眼睛位移是直接写 DOM，不动响应式', () => {
    // 沙箱里没有真实 DOM：给 ref 塞一个记属性的假元素，就能验证命令式写入。
    const fakeElement = () => {
      const attrs = {};
      return {
        style: {},
        getAttribute: (name) => (name in attrs ? attrs[name] : null),
        setAttribute: (name, value) => {
          attrs[name] = value;
        },
      };
    };
    const leanElement = fakeElement();
    const eyeElements = [fakeElement(), fakeElement()];
    setup.leanEl.value = leanElement;
    setup.eyeEls.value = eyeElements;

    // 光标在球体右侧 20px：应朝右偏，接近上限 3px
    move(170, 150);
    runFrames(600);
    const towards = leanElement.style.transform;
    assert.match(towards, /^translate\(/, '应写出 translate：' + towards);
    const offsetX = Number(/translate\((-?[\d.]+)px/.exec(towards)[1]);
    assert.ok(offsetX > 1.5 && offsetX <= 3, '偏移量应在 1.5–3px，实际 ' + offsetX);
    assert.ok(eyeElements[0].getAttribute('transform'), '眼睛 transform 应被写入');

    // 光标退到抬升范围之外：应回正
    move(10, 150);
    runFrames(600);
    assert.equal(leanElement.style.transform, 'translate(0.00px, 0.00px)');
  });

  await t.test('悬停时粒子链保持推进', () => {
    move(150, 150); // 球心 → hovering
    assert.equal(setup.hovering.value, true);
    runFrames(120);
    assert.ok(frameQueue.length > 0, '悬停期间不能停帧，否则粒子会冻住');
  });
});

test('通知按实际高度换边，超长文字限制在可见区域内', () => {
  const { sandbox } = createBallSandbox();
  const options = {
    stage: { width: 300, height: 300 },
    visible: { left: 40, right: 280, top: 0, bottom: 210 },
    orb: { x: 100, y: 140, r: 12 },
    dir: 'down',
  };
  const { placeInfo } = sandbox.MiLiquidMath;
  assert.equal(placeInfo(options).side, 'down');
  const long = placeInfo({ ...options, height: 70 });
  assert.equal(long.side, 'up');
  assert.equal(long.referenceTop + long.height, 122);
  assert.equal(long.maxWidth, 228);
  const overflow = placeInfo({ ...options, height: 400 });
  assert.equal(overflow.referenceTop, 4);
  assert.equal(overflow.height, overflow.maxHeight);
});
