// mihomo RESTful 控制器的本地 HTTP 客户端：只连接回环地址，所有请求携带随机 secret。
// 这里不依赖第三方 HTTP 库，并集中把上游错误翻译成可展示的中文提示。

const http = require('node:http');

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function controllerError(message) {
  const error = new Error(message);
  error.code = 'NETWORK_CONTROLLER';
  return error;
}

function requestController(options, method, pathname, body, timeoutMs = 3000, signal) {
  const host = options.host || '127.0.0.1';
  const port = Number(options.port);
  const secret = String(options.secret || '');
  if (!Number.isInteger(port) || port <= 0) return Promise.reject(controllerError('控制器端口无效'));
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    const request = http.request(
      {
        host,
        port,
        path: pathname,
        method,
        signal,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${secret}`,
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) } : {}),
        },
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            request.destroy(controllerError('控制器响应过大'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((response.statusCode || 0) < 200 || (response.statusCode || 0) >= 300) {
            let detail = '';
            try {
              const parsed = JSON.parse(text);
              detail = parsed && parsed.message ? String(parsed.message) : '';
            } catch {
              detail = text.slice(0, 200);
            }
            finish(reject, controllerError(`控制器返回 ${response.statusCode}${detail ? `：${detail}` : ''}`));
            return;
          }
          if (!text) {
            finish(resolve, null);
            return;
          }
          try {
            finish(resolve, JSON.parse(text));
          } catch {
            finish(reject, controllerError('控制器返回了无法解析的数据'));
          }
        });
      }
    );
    request.setTimeout(timeoutMs, () => {
      request.destroy(controllerError('控制器请求超时'));
    });
    request.on('error', (error) => {
      finish(reject, error && error.code === 'NETWORK_CONTROLLER' ? error : controllerError('无法连接 mihomo 控制器'));
    });
    if (payload) request.write(payload);
    request.end();
  });
}

function normalizeProxies(payload, providerPayload) {
  const source = payload && payload.proxies && typeof payload.proxies === 'object' ? payload.proxies : {};
  const groups = [];
  const nodes = new Map();
  function addNode(item, provider = '') {
    if (!item || !item.name || nodes.has(item.name)) return;
    const latest = Array.isArray(item.history) ? item.history.at(-1) : null;
    const delay = latest && Number(latest.delay);
    nodes.set(item.name, {
      provider,
      delay: Number.isFinite(delay) && delay > 0 ? Math.round(delay) : null,
      testedAt: (latest && Date.parse(latest.time)) || 0,
    });
  }
  for (const item of Object.values(source)) {
    if (!item || typeof item !== 'object') continue;
    addNode(item);
    if (!Array.isArray(item.all)) continue;
    const canFix = item.type === 'URLTest' || item.type === 'Fallback';
    groups.push({
      name: String(item.name || ''),
      type: String(item.type || ''),
      now: String(item.now || ''),
      all: item.all.map((name) => String(name)),
      selectable: item.type === 'Selector' || canFix,
      canFix,
      fixed: canFix ? String(item.fixed || '') : '',
    });
  }
  // 动态 provider 的成员可能只出现在 /providers/proxies，控制器的测速路径也不同。
  for (const [provider, value] of Object.entries(providerPayload?.providers || {})) {
    if (Array.isArray(value?.proxies)) {
      for (const item of value.proxies) addNode(item, provider);
    }
  }
  return { groups, nodes: Object.fromEntries(nodes) };
}

const LOCAL_POLICIES = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'COMPATIBLE', 'PASS', 'PASS-RULE']);

// 首次使用全局模式时，沿组的当前选择检查最终去向。显式保存的选择（含直连、拒绝）优先。
function chooseGlobalTarget({ groups, nodes }, saved, defaultPolicy) {
  const byName = new Map(groups.map((group) => [group.name, group]));
  const global = byName.get('GLOBAL');
  if (!global?.selectable) throw new Error('内核未提供可选择的 GLOBAL 代理组');
  const candidates = new Set(global.all);
  if (candidates.has(saved)) return saved;

  function leadsToProxy(name) {
    const visited = new Set(['GLOBAL']);
    const pending = [name];
    while (pending.length) {
      const current = pending.pop();
      if (!current || visited.has(current) || LOCAL_POLICIES.has(current)) continue;
      visited.add(current);
      const group = byName.get(current);
      if (!group) {
        if (Object.hasOwn(nodes, current)) return true;
        continue;
      }
      if (group.type === 'LoadBalance' && !group.now) pending.push(...group.all);
      else pending.push(group.now);
    }
    return false;
  }

  for (const name of [global.now, defaultPolicy]) {
    if (candidates.has(name) && leadsToProxy(name)) return name;
  }
  const group = global.all.find((name) => byName.has(name) && leadsToProxy(name));
  const target = group || global.all.find(leadsToProxy);
  if (!target) throw new Error('GLOBAL 没有指向代理节点的选项，请先在节点页手动选择全局线路');
  return target;
}

function normalizeConnections(payload) {
  const list = payload && Array.isArray(payload.connections) ? payload.connections : [];
  return {
    connections: list.map((item) => {
      const metadata = item && item.metadata ? item.metadata : {};
      const chains = Array.isArray(item && item.chains) ? item.chains : [];
      return {
        id: String((item && item.id) || ''),
        host: String(metadata.host || metadata.destinationIP || ''),
        network: String(metadata.network || ''),
        type: String(metadata.type || ''),
        rule: String(item.rule || ''),
        rulePayload: String(item.rulePayload || ''),
        chains: chains.map((name) => String(name)),
        upload: Number(item.upload) || 0,
        download: Number(item.download) || 0,
        start: String(item.start || ''),
        process: String(metadata.process || ''),
      };
    }),
  };
}

function createControllerClient(options) {
  const request = (method, pathname, body, timeoutMs, signal) =>
    requestController(options, method, pathname, body, timeoutMs, signal);
  return {
    version: () => request('GET', '/version'),
    getConfigs: () => request('GET', '/configs'),
    // mihomo 从独立文件读入新配置并原地热重载；force=true 允许同路径覆盖。
    reloadConfig: (configPath) =>
      request('PUT', '/configs?force=true', { path: String(configPath || '') }, 10000),
    proxies: async (includeProviders = false) => {
      const payload = await request('GET', '/proxies');
      const source = payload?.proxies || {};
      const needsProviders = includeProviders || Object.values(source).some(
        (item) => Array.isArray(item?.all) && item.all.some((name) => !Object.hasOwn(source, name))
      );
      const providers = needsProviders ? await request('GET', '/providers/proxies') : null;
      return normalizeProxies(payload, providers);
    },
    connections: () => request('GET', '/connections').then(normalizeConnections),
    connectionNode: async (sourcePort, signal) => {
      const data = await request('GET', '/connections', undefined, 1000, signal);
      // 只匹配这次本地探测的 TCP 连接，规则和负载均衡模式都可能同时使用多个节点。
      const match = data?.connections?.find(({ metadata }) =>
        metadata?.network === 'tcp' && metadata.sourceIP === '127.0.0.1' && Number(metadata.sourcePort) === sourcePort
      );
      return match?.chains?.[0] || '';
    },
    selectProxy: (group, name) =>
      request('PUT', `/proxies/${encodeURIComponent(String(group))}`, { name: String(name) }, 5000),
    unfixProxy: (group) => request('DELETE', `/proxies/${encodeURIComponent(group)}`),
    delay: async (name, url, timeoutMs = 5000, provider = '', signal) => {
      const latencyUrl = String(url || '').trim();
      if (!latencyUrl) throw controllerError('延迟测试地址为空');
      const timeout = Math.max(1000, Math.min(30000, Math.round(Number(timeoutMs) || 5000)));
      const query = `timeout=${timeout}&url=${encodeURIComponent(latencyUrl)}`;
      const path = provider
        ? `/providers/proxies/${encodeURIComponent(provider)}/${encodeURIComponent(name)}/healthcheck`
        : `/proxies/${encodeURIComponent(name)}/delay`;
      const payload = await request('GET', `${path}?${query}`, undefined, timeout + 2000, signal);
      const delay = Number(payload && payload.delay);
      if (!Number.isFinite(delay) || delay <= 0) throw controllerError('延迟测试返回了无效数据');
      return { delay: Math.round(delay) };
    },
    patchConfigs: (patch) => request('PATCH', '/configs', patch, 5000),
    closeConnection: (id) => request('DELETE', `/connections/${encodeURIComponent(String(id))}`),
    closeAllConnections: () => request('DELETE', '/connections'),
  };
}

module.exports = {
  createControllerClient,
  requestController,
  normalizeProxies,
  chooseGlobalTarget,
  normalizeConnections,
};
