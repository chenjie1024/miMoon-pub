// 日光和云层分色，其他窗口继续使用单色。
// 图标只按 MiWeather.describeWeather 返回的类别取用，不直接接触 API 数据。

(function () {
  const svg = (body) =>
    `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">${body}</svg>`;

  const CLOUD =
    '<path d="M6.6 17.4a3.8 3.8 0 0 1-.56-7.56 5.2 5.2 0 0 1 9.94-1.08 4.4 4.4 0 0 1 .84 8.63l-.12.01H6.6Z" fill="currentColor"/>';

  const SUN_CORE = '<circle cx="12" cy="12" r="4" fill="var(--weather-sun, currentColor)"/>';
  const SUN_RAYS =
    '<path d="M12 2.3v2.2M12 19.5v2.2M2.3 12h2.2M19.5 12h2.2M5.2 5.2l1.55 1.55M17.25 17.25l1.55 1.55M18.8 5.2l-1.55 1.55M6.75 17.25 5.2 18.8" stroke="var(--weather-sun, currentColor)" stroke-width="1.8" stroke-linecap="round"/>';

  const MOON =
    '<path d="M20.1 14.5A8.45 8.45 0 0 1 9.5 3.9 8.55 8.55 0 1 0 20.1 14.5Z" fill="var(--weather-sun, currentColor)"/>';

  const PARTLY_SUN =
    '<circle cx="8.5" cy="7.1" r="2.9" fill="var(--weather-sun, currentColor)"/>' +
    '<path d="M8.5 1.5V3.1M2.7 7.1h1.6M4.4 3l1.15 1.15M12.6 3 11.45 4.15" stroke="var(--weather-sun, currentColor)" stroke-width="1.6" stroke-linecap="round"/>';

  const PARTLY_CLOUD =
    '<g transform="translate(1.2 1.4) scale(0.92)">' +
    '<path d="M10.8 19.2a3.35 3.35 0 0 1-.5-6.66 4.6 4.6 0 0 1 8.8-.96 3.9 3.9 0 0 1 .74 7.62l-.1.01h-8.94Z" fill="currentColor"/>' +
    '</g>';

  const DRIZZLE =
    '<path d="M8 18.7l-.85 2.05M12 18.7l-.85 2.05M16 18.7l-.85 2.05" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>';

  const RAIN =
    '<path d="M7.8 18.5 6.5 21.1M12 18.5 10.7 21.1M16.2 18.5 14.9 21.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>';

  const SNOW =
    '<path d="M8 18.6v2.5M6.75 19.85h2.5M16 18.6v2.5M14.75 19.85h2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>';

  const BOLT =
    '<path d="M12.9 15.2 9.2 20.1h2.45l-.62 3.1 3.82-5.15h-2.5l.55-2.85Z" fill="currentColor"/>';

  const FOG_LINES =
    '<path d="M4.4 18.4h15.2M6.6 21h10.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>';

  window.MiWeatherIcons = {
    icons: {
      clear: svg(SUN_CORE + SUN_RAYS),
      'clear-night': svg(MOON),
      partly: svg(PARTLY_SUN + PARTLY_CLOUD),
      'partly-night': svg(
        '<path d="M13.2 9.6A5.6 5.6 0 0 1 6.2 2.7 5.7 5.7 0 1 0 13.2 9.6Z" fill="currentColor"/>' +
          PARTLY_CLOUD
      ),
      cloudy: svg(CLOUD),
      overcast: svg(
        '<g transform="translate(-2.2 -2.4) scale(0.9)" opacity=".5">' +
          CLOUD +
          '</g><g transform="translate(2 1.4) scale(0.92)">' +
          CLOUD +
          '</g>'
      ),
      fog: svg(CLOUD + FOG_LINES),
      drizzle: svg(CLOUD + DRIZZLE),
      rain: svg(CLOUD + RAIN),
      snow: svg(CLOUD + SNOW),
      thunder: svg('<g transform="translate(0 -2.6)">' + CLOUD + '</g>' + BOLT),
    },
    get(icon, night) {
      const name = night && (icon === 'clear' || icon === 'partly') ? icon + '-night' : icon;
      return this.icons[name] || this.icons.cloudy;
    },
  };
})();
