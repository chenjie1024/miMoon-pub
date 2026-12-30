# window.mimoonWidget API

宿主会在每个插件 HTML 的 `<head>` 自动注入 bridge，不需要手动引用。

## 初始化

```js
await window.mimoonWidget.ready;
```

也可以用 `window.mimoonWidget.onReady(cb)` 或 `document.addEventListener('mimoon:ready', cb)`。

初始化前 `instance` / `theme` 为 `null`，`getConfig()` 返回 `{}`；`storage` 调用会等初始化完成后才可用，建议先 `await ready`。

## 实例

```js
window.mimoonWidget.instance;
// { id: 'widget-...', pluginId: 'hello-widget', surface: 'board' | 'island' | 'compact' | 'screen' }
```

同一个看板实例的多个 surface 的 `id` 相同；各 surface 的 JS 状态独立。

## 配置

```js
const config = api.getConfig();          // 普通对象副本
await api.setConfig({ title: '新标题' }); // 只合并 patch；返回清洗后的完整配置
api.onConfigChange((config) => {});      // 返回取消函数
```

- 主进程按 `widget.json.config` 的字段声明清洗；未知键丢弃。
- 配置变化会广播到看板、上岛、简约窗口与上屏窗口。
- 复杂设置（列表、排序、自定义编辑器）可以直接在 board/screen 里做，保存时调 `setConfig()`。

## 私有数据 storage

```js
await api.storage.get('count');       // 不存在返回 null
await api.storage.set('count', 3);    // 返回 true；写入后广播到所有 surface
await api.storage.remove('count');
api.onDataChange((data) => {});       // 完整数据对象；返回取消函数
api.storage.onChange((data) => {});   // onDataChange 的别名
```

- 按插件实例隔离，存在 `mimoon.db` 的 `widget_plugin_data` 表。
- 每个实例最多 100 个键，单值 ≤16KB，总量 ≤256KB。
- 键名 `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$`。
- 值必须 JSON 可序列化；函数、循环引用会被拒绝。
- 写入后主进程广播完整数据，适合跨 surface 实时同步；surface 刚挂载时仍用 `storage.get` 读初值。
- 预览模式只写组件内存，不落库、不广播。

## 主题

```js
api.theme;                      // { mode: 'light'|'dark'|'system', resolved: 'light'|'dark' }
api.onThemeChange((theme) => {});
document.documentElement.dataset.theme; // bridge 会同步写入
```

## 胶囊 chip（仅 island）

```js
api.setChip({ text: '3', label: '今天的心情：3' });
```

- `text` 超过 16 字会截断；`label` 用于 title / 无障碍文本，≤48 字。
- 上岛期间 `island.html` 会随胶囊显示/隐藏挂载与卸载；重新挂载后要重新 `setChip()`。
- 胶囊本身由宿主绘制，插件不能直接画胶囊 DOM。

## 其他

```js
api.log('...');     // 带 [miMoon plugin] 前缀
```

## 不能做的事

- 不能访问 `window.parent` DOM、`window.top`、`parent.document`。
- 不能使用 `localStorage` / `sessionStorage` / `indexedDB`。
- 不能 `fetch` / XHR / WebSocket / EventSource / sendBeacon。
- 不能 `eval` / `new Function` / `require` / 访问 `process`。
- 不能加载远程脚本、样式、字体或图片。
