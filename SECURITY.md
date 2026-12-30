# 安全策略

## 报告安全问题

请不要在公开 Issue 中披露尚未修复的漏洞、可利用细节、用户数据或任何凭据。请通过本仓库的 GitHub 私密漏洞报告（**Security → Report a vulnerability**）提交，并尽量附上复现步骤、影响范围与建议修复方式。

## 更新签名密钥

- 本仓库**不包含**自动更新清单的签名私钥。私钥由发布者离线保管，不得提交到 Git、聊天记录或构建产物中。
- 生成新的 Ed25519 密钥对：

  ```powershell
  npm.cmd run update:keygen
  ```

  默认写入 `%USERPROFILE%\.mimoon\update-keys\`。私钥只保存在本机或密码管理器中。
- 公钥位于 `electron/main/updater-config.cjs` 的 `publicKeys`。更新清单由私钥签名，客户端用内置公钥验证；下载的更新包还会校验 SHA-256 与 `app.asar` 哈希。
- 自建发布源或 fork 时，必须同时替换公钥、OSS 地址、下载地址与发布脚本参数。不要把生产私钥用于测试包。
- 如果怀疑私钥曾经泄露、随仓库分发或被多人持有，请立即生成新密钥并轮换；轮换时先让新版本同时信任新旧公钥，等客户端升级后再移除旧公钥。
- 发布流程见 [docs/安装与更新.md](docs/安装与更新.md)。

## 运行时安全边界

- 渲染进程启用 `contextIsolation`、`sandbox`，不开启 `nodeIntegration`；所有窗口共用严格 CSP，渲染层不能直接访问 Node、文件系统或网络。
- 预加载脚本只通过 `contextBridge` 暴露白名单 API；主进程 IPC 处理器校验发送方与输入。
- 第三方 Widget 插件通过自定义协议加载在沙箱 iframe 中，使用独立 CSP 与消息通道。
- 更新与安装流程在切换目录前校验文件哈希，并带有启动失败回滚；应用退出后由独立脚本完成替换与清理。
- 应用不收集遥测，不使用账号；联网功能的字段、触发时机与关闭方式记录在 [docs/隐私与数据流.md](docs/隐私与数据流.md)。

## 提交前检查

- `.gitignore` 已忽略 `*.pem`、`keys/`、`.mimoon-keys/`、`.env*`、本地数据库与构建产物。
- 请确认提交中没有真实的 API Key、翻译密钥、OSS AccessKey、签名私钥、个人绝对路径或带隐私内容的截图。
- 修改安全相关逻辑后至少运行 `npm.cmd run verify`。
