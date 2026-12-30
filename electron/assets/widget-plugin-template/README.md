# 示例小组件：今日心情

把整个 `hello-widget` 文件夹复制到「组件仓库 → 我的插件 → 打开插件目录」，
即可在 miMoon 的组件仓库里看到它。

- `widget.json`：清单与配置字段。
- `board.html`：看板视图。
- `island.html`：上岛隐藏运行时，只负责 `mimoonWidget.setChip()`。
- `compact.html`：岛上简约窗口（320×240 区域）。
- `screen.html`：上屏窗口内容。
- `app.js` / `style.css`：四个 surface 共用的逻辑与样式；计数通过 `storage.set` 保存，
  并用 `mimoonWidget.onDataChange` 同步到看板、胶囊与上屏窗口。

宿主会自动在 HTML 里注入 `mimoonWidget` API，不需要手动引用 bridge。
完整字段与 API 说明见仓库的 `docs/小组件插件.md`；在线发布见 `docs/在线组件仓库.md`。

## 发布到在线组件库

1. 把整个 `hello-widget` 文件夹复制到 `%APPDATA%\mimoon\widget-plugins\` 可以先本地热加载。
2. 打开 miMoon → 小工具 → 组件仓库 → 在线组件库 → 发布设置，填自己的 OSS 或「填入官方库」。
3. 点「发布插件」选择整个文件夹；发布校验会检查 README、版本、文件大小和危险代码。
4. 更新时先提升 `widget.json.version`（只能升不能降），再发布同一个文件夹。
5. 也可以先在命令行运行 `npm run widget:validate -- <插件文件夹>` 自检。
