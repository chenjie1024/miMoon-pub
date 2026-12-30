---
name: mimoon-widget-plugin
description: Build, review, package and publish miMoon desktop widget plugins that follow the current local plugin spec (single folder, widget.json, sandbox iframe, window.mimoonWidget API). Use when the user asks for a miMoon widget plugin, a 小组件插件, a custom board/island/desktop widget, or wants to validate, preview or publish a plugin folder to the official or personal miMoon component library.
---

# miMoon 小组件插件开发

## 何时使用

用户说「做一个小工具 / 小组件插件」「把它放到 miMoon 看板 / 灵动岛 / 桌面」「上传到组件仓库」「检查这个插件能不能发布」时，使用本技能。

目标产出：**一个文件夹**。文件夹名必须等于 `widget.json.id`，里面有清单、说明和所有 HTML/CSS/JS/图片。

## 硬性约束（先看）

- 插件运行在 sandbox iframe（`sandbox="allow-scripts"`）里，**没有 Node、Electron、父页面 DOM、localStorage、网络**。
- 只能使用 `window.mimoonWidget`；不能 `fetch`、`XMLHttpRequest`、`WebSocket`、`eval`、`new Function`、`require`。
- 不能引用远程脚本 / 样式 / 字体 / 图片；所有资源必须在插件文件夹内。
- 单文件 ≤1MB，整个文件夹 ≤5MB、≤200 个文件；图标 ≤64KB。
- 发布时必须有 `README.md`、严格 `x.y.z` 版本号、非空 `description` 与 `author`（或发布者名称）。
- 插件不能直接画胶囊：胶囊文字通过 `mimoonWidget.setChip({ text, label })` 更新。

## 目录结构

```text
<plugin-folder>/              # 文件夹名 = widget.json.id
├─ widget.json                # 必填，清单
├─ README.md                  # 发布必填，插件介绍
├─ icon.svg                   # 可选，清单 icon 指向它
├─ preview.png                # 可选，组件库预览图（png/jpg/jpeg/webp/svg，≤1MB）
├─ board.html                 # 必填，看板入口
├─ island.html                # 可选，上岛隐藏运行时
├─ compact.html               # 可选，上岛简约窗口
├─ screen.html                # 可选，独立上屏窗口
├─ app.js
└─ style.css
```

- 声明 `island` 时必须同时声明 `compact`。
- `board` 永远存在；其余 surface 按需声明。
- 入口路径必须是安全的相对 `.html`，只允许 ASCII 字母数字与 `. _ - /`。

## widget.json 最小示例

```json
{
  "apiVersion": 1,
  "id": "hello-widget",
  "name": "示例：今日心情",
  "version": "1.0.0",
  "description": "记录今天的心情次数，并显示在灵动岛上。",
  "author": "星晞",
  "icon": "icon.svg",
  "surfaces": ["board", "island", "compact", "screen"],
  "entries": {
    "board": "board.html",
    "island": "island.html",
    "compact": "compact.html",
    "screen": "screen.html"
  },
  "boardHeight": 220,
  "island": { "width": 96, "icon": "square2Stack" },
  "screen": { "width": 320, "height": 260 },
  "multiInstance": true,
  "tags": ["示例", "上岛"],
  "config": [
    { "key": "title", "label": "标题", "type": "text", "default": "今天的心情", "maxLength": 20 },
    { "key": "tone", "label": "语气", "type": "select", "default": "calm", "options": [
      { "value": "calm", "label": "平静" }, { "value": "happy", "label": "开心" }
    ] },
    { "key": "remind", "label": "显示提醒", "type": "boolean", "default": true }
  ]
}
```

完整字段见 `references/manifest.md`。

## 四种 surface

| surface | 入口 | 用途 |
| --- | --- | --- |
| `board` | 看板卡片正文 | 主界面：按钮、输入、图表、数据展示 |
| `island` | 隐藏 1×1 运行时 | 不显示 UI，只调用 `setChip()` 更新胶囊 |
| `compact` | 320×240 简约窗口 | 点击胶囊后打开；失焦/Esc 收起 |
| `screen` | 独立上屏窗口 | 透明置顶、固定尺寸、可拖动 |

同一个实例的多个 surface 可能同时运行，JS 状态各自独立。跨 surface 共享数据用 `storage`（写入后宿主会广播）或 `setConfig`。

## window.mimoonWidget API（宿主自动注入，不要手动引入）

```js
await window.mimoonWidget.ready;
const api = window.mimoonWidget;
api.instance;                    // { id, pluginId, surface }
api.getConfig();                 // 当前配置副本
await api.setConfig({ title: '新标题' }); // 合并 patch，持久化并广播
api.onConfigChange((config) => {});
api.theme;                       // { mode, resolved: 'light' | 'dark' }
api.onThemeChange((theme) => {});
await api.storage.get('count');  // 不存在返回 null
await api.storage.set('count', 1); // JSON 可序列化，单值 ≤16KB
await api.storage.remove('count');
api.onDataChange((data) => {});  // 完整的本实例 storage 对象
api.storage.onChange((data) => {});
api.setChip({ text: '3', label: '今天的心情：3' }); // 仅 island 有意义，text ≤16 字
api.log('hello');
api.onReady(() => {});
```

也可以监听 `document.addEventListener('mimoon:ready', ...)`。

完整说明见 `references/api.md`。

### 上岛示例

`island.html` 只做一件事：

```html
<!doctype html><html><body>
<script>
(async () => {
  const api = window.mimoonWidget;
  await api.ready;
  const config = api.getConfig();
  const count = Number(await api.storage.get('count')) || 0;
  api.setChip({ text: String(count), label: (config.title || '今日心情') + '：' + count });
  api.onDataChange((data) => {
    const next = Number(data && data.count) || 0;
    api.setChip({ text: String(next), label: (config.title || '今日心情') + '：' + next });
  });
})();
</script>
</body></html>
```

上岛期间 `island.html` 会随胶囊显示/隐藏挂载与卸载，重新挂载后要重新 `setChip()`。

## config 字段

| 类型 | 额外字段 | 默认 |
| --- | --- | --- |
| `text` | `maxLength` 1–500（默认 120）、`placeholder` | `''` |
| `textarea` | `maxLength` 1–2000（默认 500）、`placeholder` | `''` |
| `number` | `min`、`max`、`step`、`placeholder` | `0` |
| `boolean` | — | `false` |
| `select` | `options: [{ value, label }]` 1–50 项 | 第一项 |
| `time` | 合法 `HH:mm` | `09:00` |

通用字段：`key`（字母开头，≤32 字符，不重复）、`label`（≤30 字）、`required`（只影响表单提示）。未知键会被丢弃，字符串截断、数字夹取，配置总量 ≤8KB。

## 安全禁区（会被发布校验阻断）

- 远程 `<script src="http...">`、`<link href="http...">`、`@import url(http...)`、`url(http...)`。
- `<iframe>`、`<object>`、`<embed>`、`<base>`、表单 `action`、`meta refresh`、`javascript:` URL。
- `eval(`、`new Function(`、`require(`、`process.`、`window.top`、`parent.document`、`localStorage/sessionStorage/indexedDB`。
- 扩展名与文件头不符、SVG 内脚本/事件属性/foreignObject/外部 href。
- 符号链接、隐藏文件、`node_modules`、`.git`、Windows 保留名、非 ASCII 文件名。

`fetch` / `XMLHttpRequest` / `WebSocket` 会给出警告（运行时也被 CSP 禁止）。

## 开发流程

1. 确认插件 id（小写字母开头，`^[a-z][a-z0-9-]{1,63}$`），创建同名文件夹。
2. 写 `widget.json`、`README.md`、`board.html`；需要上岛/上屏时再补入口。
3. 把文件夹放到 `%APPDATA%\mimoon\widget-plugins\<id>\`，保存后约 350ms 自动热加载；在 miMoon → 小工具 → 组件仓库 → 本地插件里能看到。
4. 运行校验：

   ```bash
   node scripts/validate-widget-plugin.cjs <插件文件夹>
   ```

   先修完所有阻断错误，再处理警告。
5. 在组件仓库点「预览」检查实际渲染；确认 board/island/compact/screen 都正常。
6. 发布：miMoon → 小工具 → 组件仓库 → 发布插件 → 选择整个插件文件夹 → 确认校验报告 → 发布。
7. 更新：先提升 `widget.json.version`（只能升不能降），再发布同一个文件夹。

## 发布要求

- 文件夹名 = `widget.json.id`。
- `README.md` 在根目录，1 字节–20KB。
- `version` 严格 `x.y.z`（不能带 `-beta`）。
- `description` 非空；`author` 或发布者名称非空。
- 至少 `board` surface；`island` 必须同时有 `compact`。
- 图标/预览图/入口文件存在；总大小与数量在上限内。
- 不发布 `_mimoon` 数据、构建产物、`node_modules`、`.git`。

发布到官方库需要在「发布设置」里填官方 OSS 的 RAM 子账号 AccessKey，或由有权限的人发布。普通用户可以把个人库指向自己的 OSS。

## 常见错误

| 现象 | 原因 |
| --- | --- |
| 看板显示「插件未安装或加载失败」 | 目录被删/改名、`widget.json` 非法、入口缺失 |
| 组件仓库错误卡：id 与文件夹名不一致 | 文件夹名必须等于 `id` |
| 声明 island 报错 | 必须同时声明 `compact` |
| 插件 4 秒无响应 | 入口 JS 报错、文件路径错、`apiVersion` 过高 |
| 看不到胶囊文字 | 只有 `island` surface 能 `setChip`；重新挂载后要重新设置 |
| 配置保存后丢失 | 字段没写进 `config`，或类型不匹配 |
| 图片/字体不显示 | 远程资源被 CSP 禁止；改成本地文件 |
| 上传报「版本必须更高」 | 线上已有同版本；先升 `version` |

## 参考

- `references/manifest.md`：`widget.json` 全字段与限制。
- `references/api.md`：`window.mimoonWidget` 完整 API 与同步语义。
- `references/security.md`：宿主安全边界、校验规则、发布包结构。
- 本仓库的 `docs/小组件插件.md` 与 `docs/在线组件仓库.md` 有更长的背景说明。
- 示例模板：`electron/assets/widget-plugin-template/`（复制后改目录名为 `hello-widget`）。
