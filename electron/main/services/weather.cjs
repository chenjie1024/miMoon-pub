// 天气服务：主进程请求 Open-Meteo，支持多个地区的实况、分时和 7 天预报。
// 渲染进程（CSP connect-src 'none'）不直接联网；这里只把城市/经纬度发给天气源。

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const weatherCodes = require('../../../src/shared/weather.js');

// 免费、无需 key 的 IP 定位源，按顺序回退；只取城市与经纬度。
const IP_SOURCES = [
  'https://ipwho.is/?fields=success,latitude,longitude,city,region,country',
  'https://ipapi.co/json/',
  'https://api.ip.sb/geoip',
];

const WEATHER_TTL = 15 * 60 * 1000;
const LOCATION_TTL = 6 * 60 * 60 * 1000;
const ERROR_RETRY_TTL = 90 * 1000;
const REQUEST_TIMEOUT = 9000;
const MAX_DAYS = 7;
// 当前整点 + 未来 24 个整点，再给 15 分钟缓存跨小时留一个整点。
const FORECAST_HOURS = 26;
// 天气关心只在 08:00–22:00 判断；只看下一小时是否有降水。
const CARE_START_HOUR = 8;
const CARE_END_HOUR = 22;
const CARE_TTL = 60 * 60 * 1000;

const EMPTY_ACTIVE = Object.freeze({
  available: false,
  temperature: null,
  apparent: null,
  humidity: null,
  wind: null,
  code: null,
  isDay: true,
  city: '',
  regionName: '',
  source: 'auto',
  updatedAt: 0,
  stale: false,
  error: null,
  errorText: '',
  days: [],
});

// 构造带错误码的异常，便于界面区分定位失败、城市不存在和网络失败。
function weatherError(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

// 严格校验经纬度；越界或缺失返回 null。
function coordinate(value, min, max) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return number;
}

// 清洗城市/地区名，避免接口返回超长字符串。
function placeName(value) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

// 把数值取整到一位小数；非法值返回 null。
function roundTemp(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(number * 10) / 10;
}

// 把百分比限制在 0–100；非法值返回 null。
function percent(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

// 本地日期键，用于天气关心的按天去重。
function localDateKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(
    value.getDate()
  ).padStart(2, '0')}`;
}

// 把 Date 转成 Open-Meteo hourly.time 使用的本地整点字符串。
function hourKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:00`;
}

// 降水类别：雨、雪、雷暴（含冰雹）和冻雨。没有降水时返回 null。
function precipKind(code) {
  const value = Number(code);
  if (!Number.isFinite(value)) return null;
  if (value === 56 || value === 57 || value === 66 || value === 67) return 'freezing';
  if ((value >= 51 && value <= 55) || (value >= 61 && value <= 65) || (value >= 80 && value <= 82)) {
    return 'rain';
  }
  if ((value >= 71 && value <= 77) || value === 85 || value === 86) return 'snow';
  if (value >= 95 && value <= 99) return 'thunder';
  return null;
}

// 天气总开关默认开启；关闭后天气显示与关心都停止，不再请求接口。
function masterEnabled(settings) {
  return Boolean(settings) && settings.weatherEnabled !== false;
}

// 天气显示需要总开关、灵动岛与天气内容同时开启。
function displayEnabled(settings) {
  return Boolean(
    masterEnabled(settings) && settings.islandEnabled && settings.islandShowWeather
  );
}

// 天气关心可以独立于灵动岛天气显示运行，但必须过总开关。
function careEnabled(settings) {
  return Boolean(masterEnabled(settings) && settings.weatherCareEnabled !== false);
}

// 当前配置的地区列表。
function configuredRegions(settings) {
  const list = settings && settings.islandWeatherRegions;
  return Array.isArray(list) ? list.filter((region) => region && region.id) : [];
}

// 解析实况、逐日和逐小时预报。实况不可用时保留上一次成功的快照。
function parseForecast(json) {
  const current = json && json.current;
  if (!current || typeof current !== 'object') return null;
  const temperature = roundTemp(current.temperature_2m);
  const code = weatherCodes.normalizeCode(current.weather_code);
  if (temperature == null || code == null) return null;

  const daily = json && json.daily;
  const dates = daily && Array.isArray(daily.time) ? daily.time : [];
  const codes = daily && Array.isArray(daily.weather_code) ? daily.weather_code : [];
  const highs = daily && Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
  const lows = daily && Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];
  const precip = daily && Array.isArray(daily.precipitation_probability_max)
    ? daily.precipitation_probability_max
    : [];
  const sunrises = daily && Array.isArray(daily.sunrise) ? daily.sunrise : [];
  const sunsets = daily && Array.isArray(daily.sunset) ? daily.sunset : [];
  const days = [];
  for (let index = 0; index < dates.length && days.length < MAX_DAYS; index += 1) {
    const dayCode = weatherCodes.normalizeCode(codes[index]);
    if (dayCode == null) continue;
    days.push({
      date: String(dates[index] || ''),
      code: dayCode,
      max: roundTemp(highs[index]),
      min: roundTemp(lows[index]),
      precip: percent(precip[index]),
      sunrise: String(sunrises[index] || ''),
      sunset: String(sunsets[index] || ''),
    });
  }

  const hourly = json && json.hourly;
  const hourTimes = hourly && Array.isArray(hourly.time) ? hourly.time : [];
  const hours = [];
  for (let index = 0; index < hourTimes.length; index += 1) {
    const time = String(hourTimes[index] || '');
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(time)) continue;
    hours.push({
      time: time.slice(0, 16),
      code: weatherCodes.normalizeCode(hourly.weather_code?.[index]),
      temperature: roundTemp(hourly.temperature_2m?.[index]),
      apparent: roundTemp(hourly.apparent_temperature?.[index]),
      precip: percent(hourly.precipitation_probability?.[index]),
      isDay: hourly.is_day?.[index] !== 0,
    });
  }

  const wind = current.wind_speed_10m;
  return {
    current: {
      temperature,
      apparent: roundTemp(current.apparent_temperature),
      humidity: percent(current.relative_humidity_2m),
      wind: Number.isFinite(wind) ? Math.round(wind) : null,
      code,
      utcOffsetSeconds: Number.isFinite(json.utc_offset_seconds) ? json.utc_offset_seconds : null,
      isDay: Number(current.is_day) !== 0,
      timezone: String((json && json.timezone) || ''),
      observedAt: String((current && current.time) || ''),
    },
    days,
    hourly: hours,
  };
}

// 统一 IP 定位返回（ipwho.is / ipapi.co / api.ip.sb）。
function normalizeIpLocation(json) {
  if (!json || typeof json !== 'object' || json.success === false) return null;
  const latitude = coordinate(json.latitude, -90, 90);
  const longitude = coordinate(json.longitude, -180, 180);
  if (latitude == null || longitude == null) return null;
  const city =
    placeName(json.city) ||
    placeName(json.region) ||
    placeName(json.country_name) ||
    placeName(json.country) ||
    '当前位置';
  return {
    latitude,
    longitude,
    city,
    region: placeName(json.region),
    country: placeName(json.country_name || json.country),
    timezone: String(json.timezone || ''),
  };
}

// 解析 Open-Meteo 地理编码结果，取第一个可用城市。
function parseGeocode(json, requestedCity) {
  const results = json && Array.isArray(json.results) ? json.results : [];
  for (const item of results) {
    const latitude = coordinate(item.latitude, -90, 90);
    const longitude = coordinate(item.longitude, -180, 180);
    if (latitude == null || longitude == null) continue;
    return {
      latitude,
      longitude,
      city: placeName(item.name) || requestedCity,
      region: placeName(item.admin1),
      country: placeName(item.country),
      timezone: String(item.timezone || ''),
    };
  }
  throw weatherError('city', 'city not found');
}

// 当前设置的天气请求是否应该运行：总开关开启，且天气显示或天气关心至少有一项开启。
function weatherEnabled(settings) {
  if (!masterEnabled(settings)) return false;
  if (!configuredRegions(settings).length) return false;
  return displayEnabled(settings) || careEnabled(settings);
}

// 地区定位缓存键。
function regionKey(region) {
  return region && region.city ? 'city:' + region.city : 'auto';
}

// 错误码对应的中文提示。
function errorTextFor(code) {
  if (code === 'city') return '未找到该城市';
  if (code === 'location') return '定位失败';
  if (code === 'weather') return '天气数据异常';
  return '网络连接失败';
}

// 创建天气服务：多地区实况、分时和 7 天预报，定时刷新、手动刷新与缓存。
function createWeatherService({
  fetchImpl,
  getSettings,
  onState,
  onCare,
  now = () => Date.now(),
  logger = console,
}) {
  let timer = null;
  let disposed = false;
  let inFlight = null;
  let inFlightSignature = '';
  let pendingReload = false;
  let loadToken = 0;
  let lastSignature = '';
  let lastCareHour = '';
  let careDay = '';
  const careEvents = new Set();
  let state = {
    status: 'idle',
    activeId: '',
    regions: [],
    ...EMPTY_ACTIVE,
  };
  const caches = new Map();
  const locations = new Map();

  // 读取当前设置并保证返回对象可用。
  function settings() {
    return getSettings() || {};
  }

  // 当前配置的地区列表。
  function regions() {
    return configuredRegions(settings());
  }

  // 当前胶囊展示的地区 id。
  function activeId() {
    const configured = settings().islandWeatherActive;
    const list = regions();
    if (list.some((region) => region.id === configured)) return configured;
    return list[0] ? list[0].id : '';
  }

  // 单个地区的展示摘要。
  function regionSummary(region) {
    const cache = caches.get(region.id);
    const data = cache && cache.data;
    return {
      id: region.id,
      name: region.name || region.city || '自动定位',
      query: region.city || '',
      city: (data && data.city) || region.city || '',
      source: region.city ? 'manual' : 'auto',
      status: cache ? cache.status : 'idle',
      available: Boolean(data),
      temperature: data ? data.current.temperature : null,
      apparent: data ? data.current.apparent : null,
      humidity: data ? data.current.humidity : null,
      wind: data ? data.current.wind : null,
      code: data ? data.current.code : null,
      isDay: data ? data.current.isDay : true,
      days: data ? data.days : [],
      updatedAt: cache ? cache.updatedAt : 0,
      stale: Boolean(data && cache.status === 'error'),
      error: cache ? cache.error : null,
      errorText: cache ? cache.errorText : '',
    };
  }

  // 完整状态快照：顶层字段指向 active 地区，regions 带全部地区。
  function snapshot() {
    if (!masterEnabled(settings())) {
      return { status: 'idle', activeId: '', regions: [], ...EMPTY_ACTIVE };
    }
    const list = regions().map(regionSummary);
    const selected = activeId();
    const active = list.find((region) => region.id === selected) || list[0] || null;
    // 其他城市保留服务端缓存，切换时只随快照发送新选中城市的分时数据。
    const data = active && caches.get(active.id)?.data;
    if (data) {
      active.hourly = data.hourly;
      active.utcOffsetSeconds = data.current.utcOffsetSeconds;
    }
    const loading = list.some((region) => region.status === 'loading');
    const available = list.some((region) => region.available);
    const errored = list.some((region) => region.error);
    const activeErrored = Boolean(active && active.error);
    const base = active || EMPTY_ACTIVE;
    return {
      status: loading
        ? 'loading'
        : activeErrored
          ? 'error'
          : available
            ? 'ok'
            : errored
              ? 'error'
              : 'idle',
      activeId: active ? active.id : '',
      regions: list,
      available: base.available,
      temperature: base.temperature,
      apparent: base.apparent,
      humidity: base.humidity,
      code: base.code,
      isDay: base.isDay,
      city: base.city || base.name || '',
      regionName: base.name || '',
      source: base.source || 'auto',
      updatedAt: base.updatedAt || 0,
      stale: base.stale || false,
      error: base.error || null,
      errorText: base.errorText || '',
      days: base.days || [],
    };
  }

  // 计算并广播最新状态。
  function publish() {
    state = snapshot();
    if (onState) {
      try {
        onState(state);
      } catch (error) {
        logger.error('weather state listener failed', error);
      }
    }
    return state;
  }

  // 带超时的 JSON 请求。
  async function fetchJson(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    if (timeout.unref) timeout.unref();
    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (!response || !response.ok) {
        throw new Error('http ' + (response ? response.status : 'no response'));
      }
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  // 通过 IP 获取当前位置，多个免费源依次回退。
  async function locateByIp() {
    let lastError = null;
    for (const url of IP_SOURCES) {
      try {
        const json = await fetchJson(url);
        const location = normalizeIpLocation(json);
        if (location) return location;
      } catch (error) {
        lastError = error;
        logger.warn('ip location source failed', url, error && error.message);
      }
    }
    throw weatherError(lastError ? 'network' : 'location', 'ip location failed');
  }

  // 按城市名地理编码。
  async function locateCity(city) {
    const url =
      GEOCODE_URL +
      '?name=' +
      encodeURIComponent(city) +
      '&count=1&language=zh&format=json';
    try {
      return parseGeocode(await fetchJson(url), city);
    } catch (error) {
      if (error && error.code === 'city') throw error;
      throw weatherError('network', error && error.message);
    }
  }

  // 解析地区定位：命中缓存直接复用，缓存过期或强制刷新时重新请求。
  async function resolveLocation(region, force) {
    const key = regionKey(region);
    const cached = locations.get(key);
    if (!force && cached && now() - cached.at < LOCATION_TTL) return cached.value;
    const value = region.city ? await locateCity(region.city) : await locateByIp();
    locations.set(key, { at: now(), value });
    return value;
  }

  // 同一请求获取实况、分时和 7 天预报。
  async function fetchRegion(region, force) {
    const location = await resolveLocation(region, force);
    const url =
      FORECAST_URL +
      '?latitude=' +
      location.latitude.toFixed(4) +
      '&longitude=' +
      location.longitude.toFixed(4) +
      '&current=temperature_2m,weather_code,is_day,relative_humidity_2m,apparent_temperature,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset' +
      '&hourly=weather_code,temperature_2m,apparent_temperature,precipitation_probability,is_day' +
      '&forecast_hours=' + FORECAST_HOURS +
      '&timezone=auto&forecast_days=' +
      MAX_DAYS;
    const json = await fetchJson(url);
    const parsed = parseForecast(json);
    if (!parsed) throw weatherError('weather', 'invalid weather response');
    return {
      ...parsed,
      city: location.city,
      region: location.region,
      country: location.country,
      timezone: parsed.current.timezone || location.timezone,
    };
  }

  // 找到当前观测时间之后的下一个整点预报。
  function nextHourEntry(data, nowDate) {
    const hours = Array.isArray(data && data.hourly) ? data.hourly : [];
    if (!hours.length) return null;
    const observed = data.current && data.current.observedAt;
    let base = observed ? new Date(String(observed).replace(' ', 'T')) : new Date(nowDate);
    if (Number.isNaN(base.getTime())) base = new Date(nowDate);
    const target = new Date(base.getTime());
    target.setMinutes(0, 0, 0);
    target.setHours(target.getHours() + 1);
    const key = hourKey(target);
    const exact = hours.find(
      (item) => item.time === key || String(item.time).slice(0, 16) === key
    );
    if (exact) return exact;
    const targetTime = target.getTime();
    return (
      hours.find((item) => {
        const value = new Date(String(item.time).replace(' ', 'T'));
        return !Number.isNaN(value.getTime()) && value.getTime() >= targetTime;
      }) || null
    );
  }

  // 当前与下一小时对比：只有下一小时出现不同类别的降水时才需要关心。
  function careFromData(region, data, nowDate) {
    const next = nextHourEntry(data, nowDate);
    if (!next) return null;
    const currentCode = data.current && data.current.code;
    const currentKind = precipKind(currentCode);
    const nextKind = precipKind(next.code);
    if (!nextKind || currentKind === nextKind) return null;
    const city = data.city || region.name || region.city || '当前位置';
    const currentLabel = weatherCodes.describeWeather(currentCode, data.current.isDay).label;
    const nextLabel = weatherCodes.describeWeather(next.code, true).label;
    return {
      regionId: region.id,
      city,
      currentCode,
      nextCode: next.code,
      currentKind,
      nextKind,
      nextTime: next.time,
      currentLabel,
      nextLabel,
      text: `当前${city}${currentLabel}，预计一个小时后${nextLabel}，注意哦~`,
    };
  }

  // 每小时最多判断一次；同一场降水事件只提醒一次。
  function maybeCare() {
    if (disposed) return;
    const config = settings();
    if (!careEnabled(config)) return;
    const current = new Date(now());
    const hour = current.getHours();
    if (hour < CARE_START_HOUR || hour >= CARE_END_HOUR) return;
    const day = localDateKey(current);
    if (day !== careDay) {
      careDay = day;
      careEvents.clear();
      lastCareHour = '';
    }
    const region = regions().find((item) => item.id === activeId());
    const cache = region ? caches.get(region.id) : null;
    const data = cache && cache.data;
    if (!region || !data) return;
    const hourToken = `${day}:${hour}`;
    if (lastCareHour === hourToken) return;
    const info = careFromData(region, data, current);
    if (!info) return;
    const eventKey = `${info.regionId}:${day}:${info.nextTime}:${info.nextKind}`;
    if (careEvents.has(eventKey)) return;
    let accepted = false;
    try {
      accepted = Boolean(onCare && onCare(info));
    } catch (error) {
      logger.error('weather care listener failed', error);
    }
    if (accepted) {
      careEvents.add(eventKey);
      lastCareHour = hourToken;
    }
  }

  // 刷新天气；force 为 true 时绕过天气与定位缓存。
  async function load(force = false) {
    if (disposed) return snapshot();
    if (!weatherEnabled(settings())) return snapshot();
    const list = regions();
    if (!list.length) return snapshot();
    const signature = list.map((region) => `${region.id}:${region.city || ''}`).join('|');
    if (inFlight) {
      if (signature !== inFlightSignature) pendingReload = true;
      return inFlight;
    }
    const token = ++loadToken;
    inFlightSignature = signature;
    lastSignature = signature;

    // 清理已删除或城市改名的缓存，避免复用旧城市数据。
    for (const [id, cache] of caches) {
      const region = list.find((item) => item.id === id);
      if (!region || cache.city !== (region.city || '')) caches.delete(id);
    }

    const pending = list.filter((region) => {
      const cache = caches.get(region.id);
      return (
        force ||
        !cache ||
        !cache.data ||
        cache.status === 'error' ||
        now() - cache.updatedAt >= WEATHER_TTL
      );
    });
    if (!pending.length) {
      publish();
      maybeCare();
      return snapshot();
    }

    for (const region of pending) {
      const cache = caches.get(region.id) || {
        city: region.city || '',
        data: null,
        updatedAt: 0,
        status: 'idle',
        error: null,
        errorText: '',
      };
      cache.city = region.city || '';
      cache.status = 'loading';
      cache.error = null;
      cache.errorText = '';
      caches.set(region.id, cache);
    }
    publish();

    let task;
    task = (async () => {
      await Promise.allSettled(
        pending.map(async (region) => {
          try {
            const data = await fetchRegion(region, force);
            if (token !== loadToken) return;
            caches.set(region.id, {
              city: region.city || '',
              data,
              updatedAt: now(),
              status: 'ok',
              error: null,
              errorText: '',
            });
          } catch (error) {
            if (token !== loadToken) return;
            const code = (error && error.code) || 'network';
            const current = caches.get(region.id) || {};
            caches.set(region.id, {
              ...current,
              city: region.city || '',
              status: 'error',
              error: code,
              errorText: errorTextFor(code),
            });
          }
        })
      );
      if (!disposed && token === loadToken) {
        publish();
        maybeCare();
      }
      if (inFlight === task) {
        inFlight = null;
        inFlightSignature = '';
        if (pendingReload) {
          pendingReload = false;
          load(true);
        }
      }
      return snapshot();
    })();
    inFlight = task;
    return task;
  }

  // 下一次自动刷新间隔：有错误时更快重试；只开天气关心时每小时刷新。
  function nextDelay() {
    const hasError = state.status === 'error' || state.regions.some((region) => region.error);
    if (hasError) return ERROR_RETRY_TTL;
    if (!displayEnabled(settings()) && careEnabled(settings())) return CARE_TTL;
    return WEATHER_TTL;
  }

  // 安排下一次刷新。
  function schedule(delay) {
    clearTimeout(timer);
    timer = null;
    if (disposed) return;
    timer = setTimeout(async () => {
      timer = null;
      if (disposed) return;
      if (!weatherEnabled(settings())) return;
      await load();
      schedule(nextDelay());
    }, Math.max(1000, delay));
    if (timer.unref) timer.unref();
  }

  // 立即刷新全部地区并重新安排定时器；供设置页、天气面板与系统唤醒使用。
  async function refresh() {
    const next = await load(true);
    schedule(nextDelay());
    return next;
  }

  // 设置变化后同步服务：关闭时停表，换地区/换城市时拉取，仅切换 active 时只广播。
  function update() {
    const config = settings();
    if (!weatherEnabled(config)) {
      clearTimeout(timer);
      timer = null;
      publish();
      return;
    }
    const list = regions();
    const signature = list.map((region) => `${region.id}:${region.city || ''}`).join('|');
    const active = activeId();
    const activeChanged = active !== state.activeId;
    const regionsChanged = signature !== lastSignature;
    lastSignature = signature;

    // 清理已删除或城市改名的缓存。
    for (const [id, cache] of caches) {
      const region = list.find((item) => item.id === id);
      if (!region || cache.city !== (region.city || '')) caches.delete(id);
    }

    if (!list.length) {
      publish();
      return;
    }

    const activeCache = caches.get(active);
    const needsFetch = regionsChanged || !activeCache || !activeCache.data;
    if (needsFetch) {
      load(false).finally(() => schedule(nextDelay()));
      return;
    }
    if (activeChanged) {
      publish();
    }
    maybeCare();
    schedule(nextDelay());
  }

  // 启动服务：交给 update 决定是否需要拉取。
  function start() {
    if (!weatherEnabled(settings())) return;
    update();
  }

  // 停止定时器并标记销毁。
  function dispose() {
    disposed = true;
    clearTimeout(timer);
    timer = null;
  }

  return {
    start,
    update,
    refresh,
    dispose,
    snapshot,
  };
}

module.exports = {
  createWeatherService,
  parseForecast,
  parseGeocode,
  normalizeIpLocation,
  weatherEnabled,
  displayEnabled,
  careEnabled,
  masterEnabled,
  precipKind,
  regionKey,
  FORECAST_URL,
  GEOCODE_URL,
  IP_SOURCES,
  WEATHER_TTL,
  LOCATION_TTL,
  ERROR_RETRY_TTL,
  MAX_DAYS,
  CARE_START_HOUR,
  CARE_END_HOUR,
  CARE_TTL,
};
