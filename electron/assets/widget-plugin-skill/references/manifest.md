# widget.json 字段参考

清单文件固定叫 `widget.json`，放在插件文件夹根部，UTF-8 JSON，≤64KB。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `apiVersion` | 否 | 固定 `1`；大于宿主版本会拒绝加载 |
| `id` | 是 | `^[a-z][a-z0-9-]{1,63}$`，必须与文件夹名一致，不能与内置组件同名，不能以 `preview--` 开头（发布时） |
| `name` | 是 | 1–40 字，显示在看板 / 仓库 / 胶囊菜单 |
| `version` | 否 | 形如 `1.0.0`；发布时必须是严格 `x.y.z` |
| `description` | 否 | ≤200 字；发布时必填 |
| `author` | 否 | ≤40 字；发布时可被发布者名称兜底 |
| `tags` | 否 | ≤6 个，每个 ≤16 字 |
| `icon` | 否 | 相对路径，`.svg/.png/.webp/.jpg/.jpeg`，≤64KB |
| `surfaces` | 是 | 数组；必须含 `board`；`island` 必须同时声明 `compact` |
| `entries` | 是 | 每个声明 surface 对应一个安全 `.html` 相对路径 |
| `boardHeight` | 否 | 看板 iframe 高度 120–420，默认 220 |
| `island.width` | 否 | 胶囊 chip 首帧估算宽度 40–200，默认 96 |
| `island.icon` | 否 | chip 无自定义图标时的 HeroIcons 名，默认 `square2Stack` |
| `screen.width/height` | 否 | 上屏窗口内容区 240–720 × 160–720，默认 320×260 |
| `multiInstance` | 否 | 默认 `true`；一个插件可添加多个实例 |
| `config` | 否 | 宿主设置表单字段，≤32 个 |

## config 字段

| 类型 | 额外字段 | 默认 |
| --- | --- | --- |
| `text` | `maxLength` 1–500（默认 120）、`placeholder` | `''` |
| `textarea` | `maxLength` 1–2000（默认 500）、`placeholder` | `''` |
| `number` | `min`、`max`、`step`、`placeholder` | `0` |
| `boolean` | — | `false` |
| `select` | `options: [{ value, label }]`，1–50 项 | 第一项 |
| `time` | 合法 `HH:mm` | `09:00` |

- `key`：字母开头，≤32 字符，不重复。
- `label`：≤30 字，缺省用 key。
- `required`：只影响宿主表单提示。
- 未知键读写时丢弃；字符串截断、数字夹取；配置总量 ≤8KB。

## 路径规则

- 入口必须是 `/^[A-Za-z0-9_-][A-Za-z0-9._\/-]*\.html$/` 的安全相对路径。
- 不能以 `/` 开头、不能包含 `\`、`..`、空段或盘符。
- 运行时协议只允许 ASCII 文件名；非 ASCII 资源发布时会被拒绝。

## 发布额外要求

- 根目录必须有 `README.md`（1 字节–20KB）。
- 可选 `preview.png|jpg|jpeg|webp|svg`（根目录，≤1MB）会作为组件库预览图上传。
- `version` 严格 `x.y.z`；更新线上插件必须提升版本。
- 整包会打成 `<id>/...` 的单顶层目录 ZIP，下载后安装到 `widget-plugins/<id>/`。
