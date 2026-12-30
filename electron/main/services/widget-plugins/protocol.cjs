// miMoon 小组件插件协议：把用户插件目录里的静态文件安全地喂给沙箱 iframe。
// 路径校验、MIME、体积、CSP 都在这里收口；协议只读，不写磁盘。

const fs = require('fs');
const path = require('path');
const {
  resolvePluginAsset,
  injectPluginBridge,
  contentTypeFor,
  MAX_PLUGIN_FILE_BYTES,
} = require('./manifest.cjs');

const SCHEME = 'mimoon-plugin';
const BRIDGE_PATH = '/__mimoon/bridge.js';

// 插件页面 CSP：只允许自己的静态资源与内联样式/脚本，不允许网络、嵌套、表单与对象。
const PLUGIN_CSP = [
  "default-src 'none'",
  "script-src 'self' mimoon-plugin: 'unsafe-inline'",
  "style-src 'self' mimoon-plugin: 'unsafe-inline'",
  "img-src 'self' mimoon-plugin: data: blob:",
  "font-src 'self' mimoon-plugin:",
  "media-src 'self' mimoon-plugin:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
].join('; ');

// 必须在 app ready 之前调用；自定义协议按标准、安全协议处理，iframe/CSP 才能稳定识别。
function registerPluginScheme(protocol) {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: false,
        corsEnabled: true,
      },
    },
  ]);
}

function baseHeaders(extra = {}) {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    ...extra,
  };
}

// 创建 protocol.handle 的回调；bridgeFile 是打包/开发态下的 bridge.js 绝对路径。
// previewRegistry 可选：提供 getPreview(id) -> { root, plugin }，用于在线预览的独立目录。
function createPluginProtocolHandler(options = {}) {
  const registry = options.registry;
  const previewRegistry = options.previewRegistry || null;
  const bridgeFile = options.bridgeFile;
  const ResponseCtor = options.Response || Response;
  let bridgeSource = '';

  function readBridge() {
    if (bridgeSource) return bridgeSource;
    bridgeSource = fs.readFileSync(bridgeFile, 'utf8');
    return bridgeSource;
  }

  function textResponse(text, status = 404) {
    return new ResponseCtor(text, {
      status,
      headers: baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }),
    });
  }

  // HEAD 不返回 body；iframe 实际只发 GET，这里顺手兼容。
  function bodyFor(request, body) {
    return request.method === 'HEAD' ? null : body;
  }

  return async function handlePluginRequest(request) {
    try {
      if (!request || (request.method !== 'GET' && request.method !== 'HEAD')) {
        return textResponse('Method Not Allowed', 405);
      }
      const url = new URL(request.url);
      if (url.protocol !== `${SCHEME}:`) return textResponse('Not Found', 404);
      const host = String(url.hostname || '');
      if (!host) return textResponse('Not Found', 404);

      // 预览 host 形如 preview--<id>；找不到预览时回退成普通插件，避免与真实 id 冲突。
      let pluginRoot = '';
      if (previewRegistry && host.startsWith('preview--')) {
        const preview = previewRegistry.getPreview(host.slice('preview--'.length));
        if (preview && preview.root && preview.plugin) pluginRoot = preview.root;
      }
      if (!pluginRoot) {
        if (!registry.getPlugin(host)) return textResponse('Not Found', 404);
        pluginRoot = path.join(registry.root, host);
      }

      if (url.pathname === BRIDGE_PATH) {
        const source = readBridge();
        return new ResponseCtor(bodyFor(request, source), {
          status: 200,
          headers: baseHeaders({ 'Content-Type': 'text/javascript; charset=utf-8' }),
        });
      }

      const resolved = resolvePluginAsset(pluginRoot, url.pathname);
      if (!resolved.ok) return textResponse('Not Found', 404);
      const contentType = contentTypeFor(resolved.filePath);
      if (!contentType) return textResponse('Not Found', 404);
      const stat = fs.statSync(resolved.filePath);
      if (stat.size > MAX_PLUGIN_FILE_BYTES) return textResponse('Payload Too Large', 413);

      if (contentType.startsWith('text/html')) {
        const html = fs.readFileSync(resolved.filePath, 'utf8');
        return new ResponseCtor(bodyFor(request, injectPluginBridge(html)), {
          status: 200,
          headers: baseHeaders({
            'Content-Type': contentType,
            'Content-Security-Policy': PLUGIN_CSP,
          }),
        });
      }

      const buffer = fs.readFileSync(resolved.filePath);
      return new ResponseCtor(bodyFor(request, buffer), {
        status: 200,
        headers: baseHeaders({ 'Content-Type': contentType }),
      });
    } catch (error) {
      console.error('serve widget plugin failed', error);
      return textResponse('Internal Error', 500);
    }
  };
}

module.exports = {
  SCHEME,
  BRIDGE_PATH,
  PLUGIN_CSP,
  registerPluginScheme,
  createPluginProtocolHandler,
};
