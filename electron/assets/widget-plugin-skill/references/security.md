# 安全边界与发布校验

## 运行时边界

- 插件 iframe：`sandbox="allow-scripts"`，**没有** `allow-same-origin`。
- 插件页面 CSP：`default-src 'none'`、`connect-src 'none'`、`frame-src 'none'`、`object-src 'none'`、`form-action 'none'`。
- 插件拿不到 Node / Electron / 父页面 DOM / localStorage / cookie / 网络。
- 自定义协议 `mimoon-plugin://` 只服务注册表或预览缓存里的合法目录，拒绝 `..`、绝对路径、反斜杠、符号链接与超大文件。

## 发布 / 下载静态校验（阻断）

- 远程 `<script src="http...">`、`<link href="http...">`、`@import url(http...)`、`url(http...)`。
- `<iframe>`、`<object>`、`<embed>`、`<base>`、表单 `action`、`meta http-equiv=refresh`、`javascript:` URL。
- `eval(`、`new Function(`、`require(`、`process.`、`window.top`、`parent.document`、`localStorage/sessionStorage/indexedDB`。
- SVG 内 `<script>`、`on*=`、`<foreignObject>`、外部 `href` / `xlink:href`。
- 扩展名与文件头不符（例如 HTML 伪装成 png）。
- 符号链接、隐藏文件/目录、`node_modules`、`.git`、Windows 保留名、非 ASCII 文件名、以点或空格结尾的名字。

## 警告（不阻断）

- `fetch(`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`navigator.sendBeacon`。
- 普通外部链接、README 外链、注释中的危险词。

运行时 CSP 已经禁止联网，这些警告是提示不要在插件里做联网设计。

## 体积与数量

- 单文件 ≤1MB。
- 整个插件 ≤5MB、≤200 个文件。
- 图标 ≤64KB；预览图 ≤1MB；README ≤20KB。
- 组件库索引 ≤1MB、≤200 个插件；单包 ≤5MB。

## 发布包结构

- ZIP 必须只有一个顶层文件夹，名字等于插件 `id`。
- 所有文件位于该顶层文件夹内；不允许额外根文件。
- 不允许加密 ZIP、ZIP64、符号链接、路径穿越。
- 下载安装前会再次校验清单、资产、路径、体积与静态规则；任何一项不通过都不会覆盖已有插件。

## 发布凭据

- AccessKey 只保存在本机，Secret 用 Electron `safeStorage` 加密；渲染层只能看到掩码与「已配置」。
- 日志不打印 AccessKey/Secret/密文。
- 发布到官方库需要官方 OSS 的 RAM 子账号写权限；普通用户建议配置自己的 OSS 个人库。
