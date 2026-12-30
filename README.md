# miMoon

<p align="center">
  <img src="electron/assets/icon.png" width="112" alt="miMoon 图标" />
</p>

<p align="center">
  <strong>常驻 Windows 桌面的悬浮 TODO 工作台</strong><br />
  悬浮球 · 灵动岛 · 看板 · 便签 · 日历 · 小组件 · 截图 · 格式转换 · 网络代理
</p>

<p align="center">
  <a href="https://github.com/chenjie1024/miMoon-pub/actions/workflows/ci.yml"><img src="https://github.com/chenjie1024/miMoon-pub/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D4.svg" alt="Windows 10/11 x64" />
</p>

miMoon 是一款常驻 Windows 桌面的悬浮任务工作台：默认是一颗可拖拽的圆形悬浮球，也可以切换为胶囊形态；配合可展开的灵动岛、任务看板、独立便签和托盘菜单，把待办、日程、专注、提醒、截图、文件搜索与格式转换收在一处。

所有任务与设置默认只保存在本机 SQLite 数据库，不包含账号、遥测或广告。天气、歌词、翻译、AI 与组件仓库等联网能力都在主进程发起，具体发送字段与开关见 [隐私与数据流](docs/隐私与数据流.md)。

> 当前源码版本：**0.2.19**（Windows x64，Electron 45）  
> 官方发布页：<https://mimoon.oss-cn-shanghai.aliyuncs.com/download/>

## 界面预览

| 任务看板 | 任务便签 |
| --- | --- |
| ![任务看板](docs/assets/workbench-pin-menu.png) | ![任务便签](docs/assets/note-window.png) |
| 日历 | 小组件 |
| ![日历](docs/assets/calendar-month.png) | ![小组件](docs/assets/widgets-board.png) |

## 主要功能

- **悬浮球 / 小白条**：透明、无边框、置顶、点击穿透；支持白昼 / 黑夜 / 跟随系统外观、表情与台词、眨眼注视、粒子与拖拽吸附；当前台是 Chrome / Edge 或自定义应用的最大化 / 全屏窗口时可以自动收缩为屏幕边缘的小白条。
- **灵动岛**：小球旁的常驻胶囊，显示时间、日期、天气、日程、专注与上岛小组件；点击天气展开多地区 7 天预报，点击时间 / 日期打开“一句话记下”输入条，天气、歌词、媒体与网络状态都从这里一眼可见。
- **任务工作台**：看板、全部任务、回收站、周报、任务标签与优先级、子任务、截止日期、折合工时、自动保存、富文本描述、任务导出 / 导入、命令面板与 BI 面板；任务拖进右上角「大功告成」奖杯才算真正结束。
- **任务便签**：独立透明便签窗口，固定任务与子任务、快速创建、收起 / 展开、置顶、鼠标穿透与多种皮肤。
- **小组件**：内置口粮计时器、牛马倒计时、专注钟与系统监控，支持上岛；可安装本地或在线组件，插件运行在沙箱 iframe 中。
- **日历**：月历、节假日与调休、倒计时、发薪日、日记、标签统计和桌面小窗。
- **提醒与消息**：久坐 / 喝水提醒、下班关心、关心预算；监听飞书、微信、QQ、钉钉、企业微信的任务栏闪动与系统通知，只判断是否有新消息，不读取聊天内容。
- **截图与录制**：选区截图、滚动长截图、窗口预览、OCR（Windows 本地识别）、标注工具、贴图、屏幕录制与步骤录制。
- **搜索与转换**：本地文件 / 任务 / 快捷操作统一搜索；图片、Word / Excel / PowerPoint、Markdown / HTML / TXT、CSV / TSV / JSON 与 EPUB 的本地格式转换，可导出 PDF。
- **网络代理**：Clash / Mihomo YAML 与订阅管理、规则 / 全局 / 直连模式、系统代理与 TUN、节点延迟与测速、流量统计、出口 IP 与用量提醒。
- **其他**：媒体与桌面歌词、讯飞翻译、AI 接口配置、日历与天气提醒、快捷应用、托盘菜单、纯净模式、开机自启、自安装 / 自动更新 / 自绘卸载界面。

## 从源码运行

环境要求：Windows 10 / 11 x64、Node.js 24 LTS 或更新（项目使用 Electron 45 与 `node:sqlite`）。PowerShell 禁止运行 `npm.ps1` 时使用 `npm.cmd`。

```powershell
git clone https://github.com/chenjie1024/miMoon-pub.git
cd miMoon-pub
npm.cmd ci
npm.cmd start
```

首次运行 `npm.cmd start` 时如果本地缺少 Electron 运行时，会自动下载 Electron 45.3.3。GitHub 下载较慢时可以先设置镜像：

```powershell
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
npm.cmd ci
```

开发运行默认读写 `%APPDATA%\mimoon\mimoon.db`。退出入口在设置页「关于」或托盘菜单。`npm.cmd run start:settings` 可以直接打开设置面板。

如果不希望下载操作影响现有数据，可指定隔离的数据目录：

```powershell
$env:MIMOON_DEV_USER_DATA = "D:\miMoon-dev-data"
npm.cmd start
```

> 若终端继承了 `ELECTRON_RUN_AS_NODE=1`，先执行 `Remove-Item Env:ELECTRON_RUN_AS_NODE` 再启动；`scripts/start.cjs` 也会主动清理该变量。

## 检查与构建

```powershell
npm.cmd run verify        # 语法 / 架构门禁 / ESLint / Prettier / TypeScript / 单元测试
npm.cmd run check         # 只做语法检查，最快
npm.cmd run widget:validate -- <插件文件夹>
```

- `npm.cmd run pack:win`：生成 `release\win-unpacked\`。
- `npm.cmd run dist:win`：生成更新 zip 与 7-Zip SFX 单文件安装程序。需要本机安装 7-Zip（默认 `C:\Program Files\7-Zip\7z.exe`，可用 `SEVEN_ZIP` 指定）。
- 完整的拉取、依赖、检查、打包与发布步骤见 [拉取与打包](docs/拉取与打包.md) 和 [安装与更新](docs/安装与更新.md)。

打包会先把 `electron/` 与 `src/` 复制到 `.build/app/` 并去除注释，再进行 asar 打包；文档、测试与脚本不进入应用运行包。当前发行包未做代码签名，Windows SmartScreen 或 Windows 11 智能应用控制可能给出提示。

## 目录结构

```text
electron/            主进程、IPC、服务、窗口、预加载脚本与数据库层
src/                 渲染层：Vue 视图、共享模块、样式与资源清单
vendor/              随应用分发的 Vue / Ant Design Vue 子集 / js-yaml / 国旗数据
scripts/             启动、检查、测试、打包、安装器与发布脚本
build/               应用图标与 7-Zip SFX 安装器模块
tests/               node:test 单元测试与集成测试
docs/                功能设计、工程规范、隐私与数据流、发布记录
index.html           所有窗口共用的入口页
```

架构与开发约定：[技术选型与架构方案](docs/技术选型与架构方案.md)、[工程规范](docs/工程规范.md)、[窗口与弹窗动画方案](docs/窗口与弹窗动画方案.md)。

## 数据与隐私

- 任务、设置、日历、便签、Widget 与网络配置统一保存在 `%APPDATA%\mimoon\mimoon.db`（Electron 内置 `node:sqlite`，WAL，迁移前自动备份）。
- 更新缓存、日志与安装状态在 `%LOCALAPPDATA%\miMoon`；安装程序默认安装到 `%LOCALAPPDATA%\Programs\miMoon`。
- 不收集遥测、不用账号、不投放广告；联网功能（天气、歌词、翻译、AI、组件仓库、更新检查）的字段、触发时机与开关逐项记录在 [隐私与数据流](docs/隐私与数据流.md)。
- 渲染层启用 `contextIsolation`、`sandbox` 与严格 CSP，不能直接访问 Node、文件系统或网络；所有 IPC 在主进程校验发送方与参数。

更多安全边界与密钥管理见 [SECURITY.md](SECURITY.md)。

## 更新与发布签名

自动更新由客户端读取公开的 `update.json` 清单，使用 Ed25519 验签，并在下载后校验 zip 的 SHA-256 与 `app.asar` 哈希。**本仓库不包含更新清单签名私钥**；私钥必须由发布者离线保管，不能提交到仓库。

- 生成新密钥：`npm run update:keygen`（默认写入 `%USERPROFILE%\.mimoon\update-keys\`）。
- 公钥配置在 `electron/main/updater-config.cjs` 的 `publicKeys`；自建发布源时请同时修改 OSS 地址。
- 生产发布、发布源与签名流程见 [安装与更新](docs/安装与更新.md)。

## 文档

- [一句话记下](docs/一句话记下.md) · [专注钟](docs/专注钟.md) · [任务导出导入](docs/任务导出导入.md)
- [便签功能](docs/便签功能.md) · [日历](docs/日历.md) · [灵动岛](docs/灵动岛.md)
- [提醒与通知](docs/提醒与通知.md) · [消息通知](docs/消息通知.md) · [关心预算](docs/关心预算.md)
- [悬浮球交互与表情系统](docs/悬浮球交互与表情系统.md) · [天气场景与眼睛系统](docs/天气场景与眼睛系统.md)
- [截图与贴图](docs/截图与贴图.md) · [截图 Agent](docs/截图Agent.md) · [本地搜索](docs/本地搜索.md) · [格式转换](docs/格式转换.md)
- [小组件插件](docs/小组件插件.md) · [在线组件仓库](docs/在线组件仓库.md)
- [歌词显示](docs/歌词显示.md) · [划词翻译](docs/划词翻译.md) · [系统监控](docs/系统监控.md) · [快捷应用](docs/快捷应用.md)
- [网络代理接入计划](docs/网络代理接入计划.md) · [窗口与弹窗动画方案](docs/窗口与弹窗动画方案.md)
- [工程规范](docs/工程规范.md) · [拉取与打包](docs/拉取与打包.md) · [安装与更新](docs/安装与更新.md) · [隐私与数据流](docs/隐私与数据流.md)
- [历史版本记录](docs/releases/)

## 许可证

miMoon 自身代码、界面与自有图标以 [MIT License](LICENSE) 发布，版权归星晞所有。随应用分发的第三方组件、词典数据与 7-Zip SFX 模块的许可证与版权说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
