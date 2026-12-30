// 天气编码映射测试：图标类别、夜间图标与温度格式化。
const test = require('node:test');
const assert = require('node:assert/strict');

const weather = require('../src/shared/weather.js');

test('常见 WMO 天气码映射到正确图标与文案', () => {
  assert.deepEqual(
    { icon: weather.describeWeather(0, 1).icon, label: weather.describeWeather(0, 1).label },
    { icon: 'clear', label: '晴' }
  );
  assert.equal(weather.describeWeather(2, 1).icon, 'partly');
  assert.equal(weather.describeWeather(3, 1).icon, 'overcast');
  assert.equal(weather.describeWeather(45, 1).icon, 'fog');
  assert.equal(weather.describeWeather(55, 1).icon, 'drizzle');
  assert.equal(weather.describeWeather(65, 1).icon, 'rain');
  assert.equal(weather.describeWeather(75, 1).icon, 'snow');
  assert.equal(weather.describeWeather(95, 1).icon, 'thunder');
});

test('晴天与多云的夜间图标切换为月亮，其他天气不变', () => {
  assert.equal(weather.describeWeather(0, 0).night, true);
  assert.equal(weather.describeWeather(2, 0).night, true);
  assert.equal(weather.describeWeather(3, 0).night, false);
  assert.equal(weather.describeWeather(0, 1).night, false);
});

test('非法天气码回退为多云', () => {
  const fallback = weather.describeWeather('abc', 1);
  assert.equal(fallback.icon, 'cloudy');
  assert.equal(fallback.label, '多云');
  assert.equal(fallback.code, null);
  assert.equal(weather.describeWeather(120, 1).code, 99);
});

test('温度格式化为整数并带度数符号', () => {
  assert.equal(weather.temperatureText(15.6), '16°');
  assert.equal(weather.temperatureText(0), '0°');
  assert.equal(weather.temperatureText(-3.4), '-3°');
  assert.equal(weather.temperatureText(null), null);
  assert.equal(weather.temperatureText('bad'), null);
});
