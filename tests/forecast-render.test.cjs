// 在所选城市跨午夜时，用项目实际的 Vue 计算属性校验时段、建议与折线。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const NOW = Date.parse('2026-11-24T04:20Z');
const start = Date.parse('2026-11-23T23:00Z');
const hourly = Array.from({ length: 26 }, (_, i) => ({
  time: new Date(start + i * 3600000).toISOString().slice(0, 16),
  temperature: 12 - i, apparent: 11 - i, code: 0, isDay: false, precip: 0,
}));
const days = Array.from({ length: 7 }, (_, i) => ({
  date: '2026-11-' + (23 + i), code: 0, min: -2, max: 14, precip: 10,
}));

async function forecast(patch = {}) {
  const region = {
    id: 'ny', available: true, temperature: 12, apparent: 11,
    code: 0, isDay: false, utcOffsetSeconds: -18000, hourly, days, ...patch,
  };
  let mount;
  const sandbox = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [NOW])); }
      static now() { return NOW; }
    },
    addEventListener() {}, setTimeout() {},
    MiTheme: { apply() {}, resolve: () => 'light', onSystemChange() {} },
    mimoon: {
      getForecast: async () => ({ weather: { activeId: region.id, regions: [region] } }),
      onWeatherState() {}, onSettings() {}, onForecastState() {},
    },
  });
  const run = (file) => vm.runInContext(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), sandbox, { filename: file });
  run('vendor/vue.global.prod.js');
  sandbox.window = sandbox;
  sandbox.Vue = { ...sandbox.Vue, onMounted: (fn) => { mount = fn; }, onBeforeUnmount() {} };
  run('src/shared/weather.js');
  run('src/features/island/weather-icons.js');
  run('src/features/island/ForecastView.js');
  const view = sandbox.MiForecastView.setup();
  await mount();
  return view;
}

test('当地时间跨日显示 24 个后续整点，翻页到末尾，七天切回首屏', async () => {
  const view = await forecast();
  assert.match(view.dateText.value, /11月23日.*23:20/);
  assert.equal(view.hours.value.length, 25);
  assert.equal(view.columns.value[0].label, '现在');
  assert.equal(view.columns.value[1].label, '00:00');
  assert.match(view.detail.value, /明天 05:00/);
  assert.equal(view.tips.value[1].title, '05:00 降至 6°');
  for (let i = 0; i < 4; i++) view.page(1);
  assert.equal(view.start.value, 18);
  assert.equal(view.columns.value.at(-1).key, '2026-11-24T23:00');
  assert.match(view.detail.value, /^明天 17:00/);
  view.changeMode('weekly');
  assert.equal(view.columns.value.length, 7);
  assert.equal(view.columns.value[1].label, '明天');
  assert.equal(view.chart.value.length, 2);
  view.changeMode('hourly');
  assert.equal(view.start.value, 0);
});

test('穿衣取未来六小时体感，优先提示近期雨雪，缺测时曲线断开', async () => {
  const hours = hourly.map((hour) => ({ ...hour }));
  hours[2].temperature = null;
  Object.assign(hours[3], { code: 71, precip: 85 });
  hours[7].apparent = -20;
  const view = await forecast({ hourly: hours });
  assert.match(view.tips.value[0].detail, /体感 5° 到 11°/);
  assert.match(view.tips.value[1].title, /02:00.*小雪/);
  assert.match(view.tips.value[1].detail, /85%.*防滑/);
  assert.equal(view.tempText(view.columns.value[2].high), '--°');
  assert.equal(view.chart.value[0].dots.length, 6);
  assert.equal(view.chart.value[0].path.match(/M/g).length, 2);
});

test('缺少分时数据回退逐日预报，过期缓存不生成穿衣建议', async () => {
  const view = await forecast({ hourly: [], apparent: null });
  assert.equal(view.weekly.value, true);
  assert.match(view.tips.value[0].detail, /当前气温 12°/);
  assert.match(view.detail.value, /暂无分时/);
  view.active.value.stale = true;
  assert.match(view.tips.value[0].title, /暂不可用/);
  assert.match(view.tips.value[1].title, /上次预报/);
});
