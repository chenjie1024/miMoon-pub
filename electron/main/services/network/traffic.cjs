// 实时流量采样器：通过 mihomo 的 /traffic WebSocket 收集上传、下载速率。
// 只连接本机回环控制器，断线自动重连；历史样本最多 60 个，供界面绘制趋势图。

const EMPTY_TRAFFIC = Object.freeze({
  up: 0,
  down: 0,
  upTotal: 0,
  downTotal: 0,
  live: false,
  samples: [],
});

function emptyTrafficSnapshot() {
  return { ...EMPTY_TRAFFIC, samples: [] };
}

function nonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function normalizeTrafficSample(raw, at = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const up = Number(raw.up);
  const down = Number(raw.down);
  const upTotal = Number(raw.upTotal);
  const downTotal = Number(raw.downTotal);
  if (![up, down, upTotal, downTotal].every(Number.isFinite)) return null;
  return {
    at: Number.isFinite(Number(at)) ? Number(at) : Date.now(),
    up: nonNegative(up),
    down: nonNegative(down),
    upTotal: nonNegative(upTotal),
    downTotal: nonNegative(downTotal),
  };
}

function createTrafficSampler(options = {}) {
  const host = options.host || '127.0.0.1';
  const port = Number(options.port);
  const secret = String(options.secret || '');
  if (!Number.isInteger(port) || port <= 0) throw new Error('流量采样器端口无效');
  const WebSocketImpl = options.WebSocketImpl || globalThis.WebSocket;
  if (typeof WebSocketImpl !== 'function') throw new Error('当前运行环境不支持 WebSocket 流量采样');
  const onSnapshot = typeof options.onSnapshot === 'function' ? options.onSnapshot : () => {};
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const maxSamples = Math.max(2, Number(options.maxSamples) || 60);
  const retryMs = Math.max(100, Number(options.retryMs) || 2000);
  const url = `ws://${host}:${port}/traffic?token=${encodeURIComponent(secret)}`;

  let socket = null;
  let retryTimer = null;
  let stopped = true;
  let live = false;
  let samples = [];
  let latest = { up: 0, down: 0, upTotal: 0, downTotal: 0 };

  function snapshot() {
    return {
      up: latest.up,
      down: latest.down,
      upTotal: latest.upTotal,
      downTotal: latest.downTotal,
      live,
      samples: samples.map((item) => ({ ...item })),
    };
  }

  function publish() {
    try {
      onSnapshot(snapshot());
    } catch (error) {
      console.error('network traffic callback failed', error);
    }
  }

  function scheduleRetry() {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, retryMs);
    // 重连计时器不应拖住应用退出。
    if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref();
  }

  function connect() {
    if (stopped) return;
    let ws;
    try {
      ws = new WebSocketImpl(url);
    } catch {
      live = false;
      scheduleRetry();
      return;
    }
    socket = ws;
    ws.onopen = () => {
      if (socket !== ws) return;
      live = true;
      publish();
    };
    ws.onmessage = (event) => {
      if (socket !== ws) return;
      let raw;
      try {
        raw = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      } catch {
        return;
      }
      const sample = normalizeTrafficSample(raw, now());
      if (!sample) return;
      latest = {
        up: sample.up,
        down: sample.down,
        upTotal: sample.upTotal,
        downTotal: sample.downTotal,
      };
      samples.push({ at: sample.at, up: sample.up, down: sample.down });
      if (samples.length > maxSamples) samples = samples.slice(-maxSamples);
      publish();
    };
    ws.onerror = () => {
      // 连接失败后通常会继续触发 close，由那里统一退避重连，避免重复计时器。
    };
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = null;
      live = false;
      publish();
      scheduleRetry();
    };
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    samples = [];
    latest = { up: 0, down: 0, upTotal: 0, downTotal: 0 };
    live = false;
    connect();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const ws = socket;
    socket = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }
    if (live) {
      live = false;
      publish();
    }
  }

  return { snapshot, start, stop };
}

module.exports = {
  createTrafficSampler,
  emptyTrafficSnapshot,
  normalizeTrafficSample,
};
