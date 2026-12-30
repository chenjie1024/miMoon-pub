// 天气服务测试：多地区解析、7 天预报、缓存、切换与失败回退。
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createWeatherService,
  parseForecast,
  parseGeocode,
  normalizeIpLocation,
} = require('../electron/main/services/weather.cjs');

function response(json) {
  return { ok: true, status: 200, json: async () => json };
}

function settings(extra = {}) {
  return {
    islandEnabled: true,
    islandShowWeather: true,
    islandWeatherRegions: [{ id: 'auto', name: '自动定位', city: '' }],
    islandWeatherActive: 'auto',
    ...extra,
  };
}

const IP_JSON = {
  success: true,
  city: 'Hong Kong',
  region: 'Hong Kong',
  country: 'Hong Kong',
  latitude: 22.2783,
  longitude: 114.1747,
};

const DAY_DATES = [
  '2026-11-23',
  '2026-11-24',
  '2026-11-25',
  '2026-11-26',
  '2026-11-27',
  '2026-11-28',
  '2026-11-29',
];

const FORECAST_JSON = {
  timezone: 'Asia/Shanghai',
  utc_offset_seconds: 28800,
  current: {
    time: '2026-11-23T14:15',
    temperature_2m: 15.4,
    weather_code: 2,
    is_day: 1,
    relative_humidity_2m: 70,
    apparent_temperature: 14.4,
    wind_speed_10m: 9.2,
  },
  daily: {
    time: DAY_DATES,
    weather_code: [2, 3, 61, 63, 71, 0, 1],
    temperature_2m_max: [20.2, 19.8, 17.1, 16.5, 10.2, 18.8, 21.4],
    temperature_2m_min: [12.1, 11.8, 10.4, 9.9, 3.1, 10.2, 12.8],
    precipitation_probability_max: [10, 20, 80, 75, 30, 0, 5],
    sunrise: DAY_DATES.map((date) => date + 'T06:27'),
    sunset: DAY_DATES.map((date) => date + 'T16:52'),
  },
  hourly: {
    time: [
      '2026-11-23T14:00',
      '2026-11-23T15:00',
      '2026-11-23T16:00',
      '2026-11-23T17:00',
    ],
    weather_code: [2, 61, 61, 3],
    temperature_2m: [15.4, 16.1, 15.2, 13.7],
    apparent_temperature: [14.4, 14.8, 13.9, 12.2],
    precipitation_probability: [0, 80, 50, 10],
    is_day: [1, 1, 1, 0],
  },
};

// 按 URL 返回预设响应的 fetch 替身。
function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const route = routes.find((item) => url.includes(item.match));
    if (!route) throw new Error('unexpected url ' + url);
    if (route.error) throw route.error;
    const value = typeof route.json === 'function' ? route.json(url) : route.json;
    if (value instanceof Error) throw value;
    return response(value);
  };
  impl.calls = calls;
  return impl;
}

test('parseForecast 解析实况、分时和 7 天预报', () => {
  const parsed = parseForecast(FORECAST_JSON);
  assert.equal(parsed.current.temperature, 15.4);
  assert.equal(parsed.current.code, 2);
  assert.equal(parsed.current.isDay, true);
  assert.equal(parsed.current.humidity, 70);
  assert.equal(parsed.current.wind, 9);
  assert.equal(parsed.days.length, 7);
  assert.deepEqual(parsed.days[0], {
    date: '2026-11-23',
    code: 2,
    max: 20.2,
    min: 12.1,
    precip: 10,
    sunrise: '2026-11-23T06:27',
    sunset: '2026-11-23T16:52',
  });
  assert.equal(parsed.days[6].max, 21.4);
  assert.equal(parsed.hourly.length, 4);
  assert.deepEqual(parsed.hourly[1], {
    time: '2026-11-23T15:00', code: 61, temperature: 16.1,
    apparent: 14.8, precip: 80, isDay: true,
  });
  assert.equal(parsed.hourly[3].isDay, false);

  const minimal = parseForecast({
    current: { temperature_2m: -3.2, weather_code: 71, is_day: 0 },
  });
  assert.equal(minimal.days.length, 0);
  assert.equal(minimal.current.isDay, false);
  assert.equal(minimal.current.apparent, null);

  assert.equal(parseForecast({}), null);
  assert.equal(parseForecast({ current: { temperature_2m: 'x', weather_code: 1 } }), null);
});

test('缺测不显示为 0，保留有效的零度、晴天和零降水概率', () => {
  assert.equal(parseForecast({ current: { temperature_2m: null, weather_code: 0 } }), null);
  assert.equal(parseForecast({ current: { temperature_2m: 0, weather_code: null } }), null);
  const parsed = parseForecast({
    current: { temperature_2m: 0, weather_code: 0, relative_humidity_2m: null, wind_speed_10m: null },
    hourly: {
      time: ['2026-11-23T15:00', '2026-11-23T16:00', 'invalid'],
      temperature_2m: [0, null, 15],
      weather_code: [0, null, 2],
      precipitation_probability: [0, null, 50],
    },
  });
  assert.equal(parsed.current.humidity, null);
  assert.equal(parsed.current.wind, null);
  assert.equal(parsed.hourly.length, 2);
  assert.equal(parsed.hourly[0].temperature, 0);
  assert.equal(parsed.hourly[0].precip, 0);
  assert.equal(parsed.hourly[0].code, 0);
  assert.equal(parsed.hourly[1].temperature, null);
  assert.equal(parsed.hourly[1].precip, null);
  assert.equal(parsed.hourly[1].code, null);
});

test('normalizeIpLocation 兼容 ipwho.is 与 ipapi.co 的字段', () => {
  const first = normalizeIpLocation(IP_JSON);
  assert.equal(first.city, 'Hong Kong');
  assert.equal(first.latitude, 22.2783);

  const second = normalizeIpLocation({
    city: '杭州',
    region: '浙江',
    country_name: '中国',
    latitude: 30.27,
    longitude: 120.15,
  });
  assert.equal(second.city, '杭州');
  assert.equal(second.country, '中国');

  assert.equal(normalizeIpLocation({ success: false }), null);
  assert.equal(normalizeIpLocation({ latitude: 999, longitude: 0 }), null);
});

test('parseGeocode 取首个可用城市，空结果抛 city 错误', () => {
  const found = parseGeocode(
    {
      results: [
        { name: '上海', admin1: '上海市', country: '中国', latitude: 31.22, longitude: 121.46 },
      ],
    },
    '上海'
  );
  assert.equal(found.city, '上海');
  assert.throws(() => parseGeocode({ results: [] }, '不存在'), (error) => error.code === 'city');
});

test('自动定位：IP + 天气请求后进入可用状态并复用缓存', async () => {
  const fetchImpl = fakeFetch([
    { match: 'ipwho.is', json: IP_JSON },
    { match: 'api.open-meteo.com/v1/forecast', json: FORECAST_JSON },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => settings(),
  });
  const state = await service.refresh();
  assert.equal(state.status, 'ok');
  assert.equal(state.available, true);
  assert.equal(state.temperature, 15.4);
  assert.equal(state.city, 'Hong Kong');
  assert.equal(state.regions.length, 1);
  assert.equal(state.regions[0].available, true);
  assert.equal(state.regions[0].days.length, 7);
  assert.equal(state.regions[0].utcOffsetSeconds, 28800);
  assert.equal(state.regions[0].hourly[1].precip, 80);
  const params = new URL(fetchImpl.calls[1]).searchParams;
  assert.equal(params.get('forecast_hours'), '26');
  assert.equal(params.get('forecast_days'), '7');
  assert.equal(params.get('hourly'), 'weather_code,temperature_2m,apparent_temperature,precipitation_probability,is_day');
  assert.equal(state.days.length, 7);
  assert.equal(fetchImpl.calls.length, 2);

  // 15 分钟缓存内，设置更新不会重复请求。
  service.update();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fetchImpl.calls.length, 2);
  service.dispose();
});

test('手动城市：先地理编码再取天气', async () => {
  const fetchImpl = fakeFetch([
    {
      match: 'geocoding-api.open-meteo.com',
      json: {
        results: [
          { name: '上海', admin1: '上海市', country: '中国', latitude: 31.22, longitude: 121.46 },
        ],
      },
    },
    { match: 'api.open-meteo.com/v1/forecast', json: FORECAST_JSON },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () =>
      settings({
        islandWeatherRegions: [{ id: 'sh', name: '上海', city: '上海' }],
        islandWeatherActive: 'sh',
      }),
  });
  const state = await service.refresh();
  assert.equal(state.status, 'ok');
  assert.equal(state.city, '上海');
  assert.equal(state.source, 'manual');
  assert.match(fetchImpl.calls[0], /geocoding-api/);
  service.dispose();
});

test('多地区：并行获取并可在不重新请求的情况下切换 active', async () => {
  const config = settings({
    islandWeatherRegions: [
      { id: 'auto', name: '自动定位', city: '' },
      { id: 'sh', name: '上海', city: '上海' },
    ],
    islandWeatherActive: 'auto',
  });
  const fetchImpl = fakeFetch([
    { match: 'ipwho.is', json: IP_JSON },
    {
      match: 'geocoding-api.open-meteo.com',
      json: {
        results: [
          { name: '上海', admin1: '上海市', country: '中国', latitude: 31.22, longitude: 121.46 },
        ],
      },
    },
    { match: 'api.open-meteo.com/v1/forecast', json: FORECAST_JSON },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => config,
  });
  const state = await service.refresh();
  assert.equal(state.regions.length, 2);
  assert.equal(state.regions.every((region) => region.available), true);
  assert.equal(state.activeId, 'auto');
  assert.equal(state.regions[0].hourly.length, 4);
  assert.equal(state.regions[1].hourly, undefined);
  const callCount = fetchImpl.calls.length;

  config.islandWeatherActive = 'sh';
  service.update();
  const next = service.snapshot();
  assert.equal(next.activeId, 'sh');
  assert.equal(next.regions[0].hourly, undefined);
  assert.equal(next.regions[1].hourly.length, 4);
  assert.equal(next.city, '上海');
  assert.equal(fetchImpl.calls.length, callCount);
  service.dispose();
});

test('单个地区失败不影响其他地区，切换后显示该地区错误', async () => {
  const config = settings({
    islandWeatherRegions: [
      { id: 'auto', name: '自动定位', city: '' },
      { id: 'sh', name: '上海', city: '上海' },
    ],
    islandWeatherActive: 'auto',
  });
  const fetchImpl = fakeFetch([
    { match: 'ipwho.is', json: IP_JSON },
    {
      match: 'geocoding-api.open-meteo.com',
      json: {
        results: [
          { name: '上海', admin1: '上海市', country: '中国', latitude: 31.22, longitude: 121.46 },
        ],
      },
    },
    {
      match: 'api.open-meteo.com/v1/forecast',
      json: (url) => {
        if (url.includes('31.2200')) return new Error('offline');
        return FORECAST_JSON;
      },
    },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => config,
  });
  const state = await service.refresh();
  assert.equal(state.available, true);
  assert.equal(state.regions[0].available, true);
  assert.equal(state.regions[1].available, false);
  assert.equal(state.regions[1].error, 'network');
  assert.equal(state.regions[1].errorText, '网络连接失败');

  config.islandWeatherActive = 'sh';
  service.update();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const next = service.snapshot();
  assert.equal(next.activeId, 'sh');
  assert.equal(next.available, false);
  assert.equal(next.error, 'network');
  service.dispose();
});

test('城市不存在时给出 city 错误且没有旧数据', async () => {
  const fetchImpl = fakeFetch([
    { match: 'geocoding-api.open-meteo.com', json: { results: [] } },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () =>
      settings({
        islandWeatherRegions: [{ id: 'x', name: '不存在', city: '不存在' }],
        islandWeatherActive: 'x',
      }),
  });
  const state = await service.refresh();
  assert.equal(state.status, 'error');
  assert.equal(state.available, false);
  assert.equal(state.error, 'city');
  assert.equal(state.errorText, '未找到该城市');
  service.dispose();
});

test('刷新失败时保留上次数据并标记过期', async () => {
  let fail = false;
  const base = fakeFetch([
    { match: 'ipwho.is', json: IP_JSON },
    { match: 'api.open-meteo.com/v1/forecast', json: FORECAST_JSON },
  ]);
  const fetchImpl = async (url, init) => {
    if (fail) throw new Error('offline');
    return base(url, init);
  };
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => settings(),
  });
  const ok = await service.refresh();
  assert.equal(ok.status, 'ok');

  fail = true;
  const failed = await service.refresh();
  assert.equal(failed.status, 'error');
  assert.equal(failed.available, true);
  assert.equal(failed.stale, true);
  assert.equal(failed.error, 'network');
  assert.equal(failed.temperature, 15.4);
  assert.deepEqual(failed.regions[0].hourly, ok.regions[0].hourly);
  service.dispose();
});

test('关闭灵动岛或天气且关闭天气关心时不再请求', async () => {
  const fetchImpl = fakeFetch([]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => settings({ islandShowWeather: false, weatherCareEnabled: false }),
  });
  service.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(service.snapshot().status, 'idle');
  service.dispose();
});

test('天气总开关关闭时不请求任何天气接口', async () => {
  const fetchImpl = fakeFetch([]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => settings({ weatherEnabled: false }),
  });
  service.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(service.snapshot().status, 'idle');
  service.dispose();
});

test('天气关心：下一小时降水且与当前不同时提示一次', async () => {
  const cares = [];
  const now = new Date(2026, 10, 23, 14, 15, 0);
  const fetchImpl = fakeFetch([
    { match: 'ipwho.is', json: IP_JSON },
    { match: 'api.open-meteo.com/v1/forecast', json: FORECAST_JSON },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => settings({ islandShowWeather: false, weatherCareEnabled: true }),
    onCare: (info) => {
      cares.push(info);
      return true;
    },
    now: () => now.getTime(),
  });
  const state = await service.refresh();
  assert.equal(state.status, 'ok');
  assert.equal(cares.length, 1);
  assert.equal(cares[0].text, '当前Hong Kong多云，预计一个小时后小雨，注意哦~');
  await service.refresh();
  assert.equal(cares.length, 1);
  service.dispose();
});

test('天气关心：当前和下一小时同类降水不提示', async () => {
  const cares = [];
  const now = new Date(2026, 10, 23, 14, 15, 0);
  const rainNow = {
    ...FORECAST_JSON,
    current: { ...FORECAST_JSON.current, weather_code: 61 },
    hourly: {
      time: FORECAST_JSON.hourly.time,
      weather_code: [61, 63, 63, 61],
    },
  };
  const fetchImpl = fakeFetch([
    { match: 'ipwho.is', json: IP_JSON },
    { match: 'api.open-meteo.com/v1/forecast', json: rainNow },
  ]);
  const service = createWeatherService({
    fetchImpl,
    getSettings: () => settings({ islandShowWeather: false, weatherCareEnabled: true }),
    onCare: (info) => {
      cares.push(info);
      return true;
    },
    now: () => now.getTime(),
  });
  await service.refresh();
  assert.equal(cares.length, 0);
  service.dispose();
});
