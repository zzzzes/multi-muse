<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse 应用图标">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><strong>简体中文</strong> | <a href="README.en.md">English</a></p>

<p align="center">面向多 AI 账号隔离、插件化主题体系与安全优先多智能体协同的跨平台工作台。<br>
基于 Tauri 2 · 原生 TypeScript / Vite · v1.1.0 · Apache-2.0 · 仓库 <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

## 为什么做 multi-muse

多账号 AI 工作台不该只有千篇一律的扁平界面，也不该在账号隔离、协同编排与安全边界之间做取舍。`multi-muse` 把独立隔离的多平台账号、干净克制的插件化主题体系、多智能体协同和端到端加密同步收进同一扇窗里，并把安全默认值写进每一条关键链路。

### 插件化主题体系（Pluggable Theme System）

- **干净克制的现代基础主题**：默认主题 `default`（极简默认 / Clean Default）以中性灰阶与低饱和强调色为主，与暗色 / 亮色 AI 网页自然融合，不抢内容焦点。
- **内置 2 套低饱和真复古官方插件示例**：`retro-platinum`（经典白金 / Retro Platinum）与 `retro-instrument`（复古仪器 / Retro Instrument），均由纯 CSS 与 `--mm-*` 语义 Token 构建，零外部字体与网络依赖。
- **本地热重载插件**：支持 `<dataDir>/themes/` 目录插件（`<id>/manifest.json` + `theme.css`）与单文件插件（`<id>.theme.json`），提供一键导入、创建示例插件、删除插件与一键恢复默认；在设置中重新加载即可秒级生效，无需重启应用。
- **安全与几何护栏**：插件 CSS 强制执行安全审计（禁止 `@import`、`</style`、远程 `url()`、`expression()` 等危险语法并拒绝符号链接），全部主题插件命令仅限 `manager` WebView；运行时以 `#mm-theme-geometry-guard` 锁定 6 条原生 WebView 几何红线。
- 完整插件目录 / 单文件规范、字段与 `--mm-*` Token 速查表、安全限制及可直接复制的复古主题示例见 [`docs/theme-plugin-spec.md`](docs/theme-plugin-spec.md)。

### 多平台强隔离账号工作台

- **独立 WebView Profile 隔离**：每个账号拥有独立会话存储、Cookie 与缓存，互不串号。
- **Live Deck 低延迟切换**：后台页面保持真实视口尺寸与存活连接，切号只做层级置顶与焦点唤醒，草稿不丢、生成不断。
- **覆盖主流平台与扩展形态**：Muse、Hark、Momo、Cue、小豆、ChatGPT Dot，以及 OpenAI 兼容 API、本地 CLI 与自定义 HTTPS 站点。
- **省心细节**：草稿跨重启持久化；额度与重置倒计时直观呈现；一键复制白名单脱敏诊断信息，排障不泄露密钥。

### 多智能体协同与内置控页工作流

- **单聊原生 / 网页双模**：按平台选择原生协议直连或隔离网页交互，支持流式回复、审批、取消与重试。
- **群聊 4 种编排**：并行广播、串行交叉评审、A2A 接力、指挥官派活，支持 `@` 点名、多模态文件互传与防循环保护。
- **全局 Markdown 笔记本**：AI 生成内容可一键摘录、保存或追写，所有 AI 笔记动作纳入审批与撤销闭环，并支持跨端加密同步。
- **内置浏览器与外部通道**：多标签内置浏览器、Chrome MV3 扩展桥与微信 / QQ IM 通道，让网页操作和远程协同在同一处完成。

### 双内核代理路由与端到端加密同步

- **双内核代理**：内置 Mihomo（主）与 Xray（XHTTP 兼容辅），按账号隔离路由、统一测速，固定节点不可用时明确报错而不静默直连。
- **多源零知识同步**：支持本地加密包、局域网高熵扫码、WebDAV、Cloudflare Workers 与自建 Rust 同步服务端，PBKDF2 + AES-GCM 端到端保护。

### 内建安全边界

- **浏览器命令闭包密钥 + 同步 SHA-256 MAC 防重放**：内置浏览器命令由闭包私有密钥与单调序号保护，配合 SHA-256 MAC 拦截重放、参数篡改与合成事件。
- **全链路 SSRF 与重定向拦截**：协议客户端、内置浏览器、定时监控、订阅拉取与外部模型请求统一阻断回环、内网、云元数据主机及危险重定向。
- **桌面 / Android 更新强制 SHA-256 与防降级**：更新包强制校验完整摘要、限定可信资产域，并在安装前强制严格升级版本。
- **`0o600` 本地凭据与防覆盖 Cookie 保险库**：敏感配置落盘即收紧权限；Cookie 保险库密文损坏时绝不静默覆盖历史数据。
- **AI 笔记级联审批**：笔记创建、追加与读取默认纳入审批，支持同批依赖级联激活、拒绝联动取消与撤销。
- **Local CLI 环境变量白名单隔离**：外部 CLI 以净空环境启动，仅放行安全白名单变量，屏蔽密钥 / 令牌类变量并限制输出体积。
- **前端 `tHtml` 默认转义防 XSS**：模板动态参数默认自动转义，受信任片段需显式包装；媒体外链补全协议白名单。
- **同步服务端限流与吊销联动清理**：Rust 服务端、Cloudflare Workers 与 Relay 三端具备限流保护，设备吊销后联动清理全部浏览器配对与活跃会话。

## 项目架构概览

详细模块坐标、数据流与扩展指南见 [`docs/architecture.md`](docs/architecture.md)。

| 路径 | 职责 |
| --- | --- |
| `src/` | 原生 TypeScript + Vite 前端、插件化主题宿主与主题插件模块、各功能面板 |
| `src-tauri/src/` | Tauri 2 命令、平台协议适配、会话 / 群聊 / 代理 / 同步 / 安全与主题插件模块 |
| `browser-extension/`、`browser-connector/` | Chrome MV3 扩展与本地中继 |
| `sync-server/`、`sync-server-cf/`、`relay-worker/` | 自建 Rust 同步服务端、Cloudflare Workers 同步与中继 |
| `website/` | 交互式官网（3 套官方主题 × 浅 / 深实时换肤与插件化主题展示）与本地资源 |
| `scripts/`、`docs/`、`updates/` | 构建与验证脚本、架构 / 主题插件规范与发布文档、更新清单 |

## 本地开发、验证与构建

环境要求：Node.js 22+、Rust 1.85+（macOS 需 Xcode；Android 构建需 Android SDK 与 NDK）。

```bash
npm ci
node scripts/fetch-mihomo.mjs
node scripts/fetch-xray.mjs
npm run tauri -- dev
```

统一验证与打包入口（零额外依赖）：

```bash
npm test                          # 版本校验 + 前端构建 + 全部 Node/脚本测试
npm run test:all                  # 以上 + 桌面 Rust 库测试 + 同步服务 Rust 测试
npm run build:desktop             # 预检并按需抓取 sidecar 后执行桌面打包
npm run build:desktop -- --check  # 只做前置检查并打印将执行的命令
npm run check:version             # 校验四处构建版本一致
```

说明：首次 Rust 编译需要联网解析依赖；新 shell 未加载 Cargo 环境时，脚本会自动尝试 `~/.cargo/bin/cargo`。如需单独执行 Rust 子集，可使用 `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib <filter>`。

### 下载与安装

前往 **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)** 获取各平台构建：

- **macOS**：下载 `.dmg` 或 `.app.tar.gz`。构建未经过 Apple 公证，若被 Gatekeeper 拦截，可在系统设置中放行，或对已安装的应用包执行 `xattr -rd com.apple.quarantine <应用包路径>`。
- **Windows**：下载 `-setup.exe` 安装运行，内置 Mihomo、Xray 与隔离 WebView2 Profile。
- **Android / iOS**：支持 ARM64 `.apk` 与未签名 `.ipa` 自签安装，可与旧版 AgentMe 共存安装。
- **自建零知识同步服务端**：Docker 镜像 `ghcr.io/zzzzes/multi-muse-sync-server:latest`（[`sync-server/`](sync-server)）或 Cloudflare Workers 一键部署（[`sync-server-cf/`](sync-server-cf)）。

### 与旧版 AgentMe 并行双开

- **独立应用标识**：multi-muse v1.0.0 使用 `productName` `multi-muse` 与 identifier `com.zzzzes.multimuse`，可与运行中的 `AgentMe.app` 安全共存，互不覆盖安装、数据与单实例锁。
- **独立数据目录**：macOS `~/Library/Application Support/com.zzzzes.multimuse/`；Windows `%APPDATA%\com.zzzzes.multimuse\`；Linux `~/.local/share/com.zzzzes.multimuse/`。旧版 AgentMe 数据目录保持不动；如手动迁移旧版 `accounts.json`，迁移后请将其中 `browserBridge.port` 从 `17865` 改为 `17895`（或留空以采用默认端口），避免与运行中的旧版端口冲突。
- **本地桥接端口隔离**：默认 Browser Bridge 端口为 `17895`（旧版 AgentMe 为 `17865`）。Chrome MV3 扩展默认连接 `17895`，仍兼容在扩展设置中自定义任意 `>= 1024` 端口。
- **双开注意事项**：
  - 两版默认全局快捷键均为 `Alt+Space`，双开时建议在其中一版的设置里改用不同快捷键。
  - 双开期间避免在两版同时发起 `cuedev://` / `hark-desktop://` OAuth 协议回调登录（系统仅保留一个默认协议处理器）。
  - Windows 平台执行安装或升级 multi-muse 前请先退出旧版 AgentMe，避免安装器按可执行文件名误检运行中进程。

## 参考与致谢

- **架构借鉴与演进**：multi-muse 的核心设计与架构借鉴并演进自开源项目 **[Agent-Me](https://github.com/YANGXULE1412/Agent-Me)**（Apache-2.0 License），特此致谢。上游开源致谢链同时保留：[ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)、[qybaihe/botark](https://github.com/qybaihe/botark)、[Resinat/Resin](https://github.com/Resinat/Resin)。
- **主题体系**：内置极简默认主题与经典白金 / 复古仪器两套官方插件示例均为原创纯 CSS 实现，遵循 `--mm-*` 语义 Token 契约与 6 条原生 WebView 几何红线，零外部字体与网络依赖。主题插件开发规范见 [`docs/theme-plugin-spec.md`](docs/theme-plugin-spec.md)。
- **开源协议**：本项目遵循 **[Apache-2.0](LICENSE)** 协议开源，第三方组件声明见 [`src-tauri/notices/`](src-tauri/notices)。
