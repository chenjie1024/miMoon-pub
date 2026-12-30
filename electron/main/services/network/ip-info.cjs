// 概览诊断统一经过当前内核的混合端口。规则模式下不同目标可能走不同线路。
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const { isIP } = require('node:net');
const { IP_INFO_URLS, IP_INFO_TIMEOUT_MS, NETWORK_DELAY_URL, NETWORK_DELAY_TIMEOUT_MS } = require('./constants.cjs');

const regions = new Intl.DisplayNames(['zh-CN'], { type: 'region', fallback: 'none' });

function normalizeIpInfo(data) {
  if (data?.success === false || !isIP(data?.ip)) throw new Error('查询服务未返回有效 IP');
  const text = (value) => typeof value === 'string' ? value.trim().slice(0, 120) : '';
  const code = text(data.country_code).toUpperCase();
  const countryCode = /^[A-Z]{2}$/.test(code) && regions.of(code) && code !== 'ZZ' ? code : '';
  const asn = String(data.connection?.asn || data.asn || '').replace(/^AS/i, '');
  return {
    ip: data.ip,
    countryCode,
    country: countryCode ? regions.of(countryCode) : text(data.country),
    region: text(data.region),
    city: text(data.city),
    isp: text(data.connection?.isp) || text(data.isp) || text(data.organization),
    asn: /^\d{1,10}$/.test(asn) ? `AS${asn}` : '',
    checkedAt: Date.now(),
  };
}

// 单独管理 CONNECT，保证混合端口在建连阶段不返回响应时也能立即取消。
function openTunnel(hostname, proxyPort, signal) {
  const target = `${hostname}:443`;
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: target,
      headers: { Host: target }, agent: false, signal,
    });
    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`本地代理返回 HTTP ${response.statusCode}`));
        return;
      }
      resolve(socket);
    });
    request.once('error', reject);
    request.end();
  });
}

async function probe(url, { proxyPort, signal, onConnected }, timeoutMs, expectedStatus) {
  signal?.throwIfAborted();
  const { hostname } = new URL(url);
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let socket;
  try {
    socket = await openTunnel(hostname, proxyPort, requestSignal);
    const createConnection = () => {
      const connection = tls.connect({ socket, servername: hostname });
      // TLS 握手成功时内核已选定线路，204 响应结束后连接可能已从控制器中消失。
      if (onConnected) connection.once('secureConnect', () => onConnected(connection.localPort));
      return connection;
    };
    return await new Promise((resolve, reject) => {
      const request = https.get(url, { createConnection, signal: requestSignal }, (response) => {
        if (response.statusCode !== expectedStatus) {
          response.destroy();
          reject(new Error(`测试服务返回 HTTP ${response.statusCode}`));
          return;
        }
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > 64 * 1024) response.destroy(new Error('测试响应过大'));
          else chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      });
      request.on('error', reject);
    });
  } catch (error) {
    if (timeout.aborted) throw new Error('测试请求超时');
    throw error;
  } finally {
    socket?.destroy();
  }
}

async function queryExitIp(options) {
  for (const url of IP_INFO_URLS) {
    try {
      const body = await probe(url, options, IP_INFO_TIMEOUT_MS, 200);
      return normalizeIpInfo(JSON.parse(body));
    } catch {
      if (options.signal?.aborted) throw new Error('IP 查询已取消');
    }
  }
  throw new Error('无法查询出口 IP，请检查线路后重试');
}

async function measureRouteLatency(options) {
  const start = Date.now();
  await probe(NETWORK_DELAY_URL, options, NETWORK_DELAY_TIMEOUT_MS, 204);
  return Math.max(1, Date.now() - start);
}

module.exports = { normalizeIpInfo, queryExitIp, measureRouteLatency };
