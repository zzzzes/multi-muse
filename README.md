<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse 应用图标">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><strong>简体中文</strong> | <a href="README.en.md">English</a></p>

<p align="center">面向多 AI 账号隔离、千禧 Y2K 多主题桌面体验与安全优先多智能体协同的跨平台工作台。<br>
基于 Tauri 2 · 原生 TypeScript / Vite · v1.0.0 · Apache-2.0 · 仓库 <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

## 为什么做 multi-muse

多账号 AI 工作台不该只有千篇一律的扁平蓝白界面，也不该在账号隔离、协同编排与安全边界之间做取舍。`multi-muse` 把独立隔离的多平台账号、千禧 Y2K 桌面美学、多智能体协同和端到端加密同步收进同一扇窗里，并把安全默认值写进每一条关键链路。

### 原创 Y2K 千禧多主题桌面体验

- 以 `data-theme`（浅 / 深）× `data-skin`（4 套原创皮肤）组合出 **8 套高对比配色**：**晴空 2008**、**经典 2006**、**午夜空间**、**像素牧场**。
- 立体光泽标题栏、窗框与纸面分层、斜面立体按钮、标志性选中高亮（暖金为主，午夜空间为电光青）与 LED 状态灯，全部由纯 CSS 主题层构建，零外部字体与网络依赖。
- 界面信息密度与可读性优先：保留清晰的层级、焦点强调和键盘可达性，换肤不牺牲正文对比度。

| 皮肤 | 模式 | 标题栏 | 窗框 | 纸面 / 侧栏 | 主强调 | 选中高亮 | 文字 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 晴空 2008 | 浅 | `#1E6FD0` | `#B8CDF0` | `#F8FBFF` / `#D8E9FC` | `#0D5FC9` | `#FFD166` | `#0C1A31` |
| 晴空 2008 | 深 | `#19558F` | `#1E2F4D` | `#0F1B30` / `#152744` | `#72C0FF` | `#FFD166` | `#EDF5FF` |
| 经典 2006 | 浅 | `#1E5BE6` | `#9DB8E8` | `#FFFFFF` / `#DCE6F8` | `#1546D0` | `#FFE066` | `#101A30` |
| 经典 2006 | 深 | `#163A80` | `#223564` | `#0C1220` / `#111A30` | `#76B0FF` | `#FFD44D` | `#F2F6FF` |
| 午夜空间 | 浅 | `#B233D6` | `#C9A6F0` | `#FBF5FF` / `#EFE2FF` | `#7A1FB5` | `#59ECFF` | `#241036` |
| 午夜空间 | 深 | `#7A1FA8` | `#2A154D` | `#10091F` / `#180D30` | `#5FF5FF` | `#5FF5FF` | `#F8EFFF` |
| 像素牧场 | 浅 | `#3A7F33` | `#C9B385` | `#FFFDF0` / `#F1E5C8` | `#286324` | `#FFD166` | `#2B2313` |
| 像素牧场 | 深 | `#325D28` | `#3A2F1F` | `#17140D` / `#201B11` | `#B7E07A` | `#FFCF6B` | `#F8F2DF` |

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
| `src/` | 原生 TypeScript + Vite 前端、Y2K 8 套主题样式与各功能面板 |
| `src-tauri/src/` | Tauri 2 命令、平台协议适配、会话 / 群聊 / 代理 / 同步 / 安全模块 |
| `browser-extension/`、`browser-connector/` | Chrome MV3 扩展与本地中继 |
| `sync-server/`、`sync-server-cf/`、`relay-worker/` | 自建 Rust 同步服务端、Cloudflare Workers 同步与中继 |
| `website/` | 原创 Y2K 展示官网与本地资源 |
| `scripts/`、`docs/`、`updates/` | 构建与验证脚本、架构与发布文档、更新清单 |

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
- **Y2K 主题设计理念**：Y2K 千禧桌面主题的设计理念参考 **[y2k-agent-themes](https://github.com/hellokaton/y2k-agent-themes)**（MIT License）。multi-muse 的全部 Y2K 样式表与 8 套色板均为原创纯 CSS 实现，零外部字体与网络依赖。
- **开源协议**：本项目遵循 **[Apache-2.0](LICENSE)** 协议开源，第三方组件声明见 [`src-tauri/notices/`](src-tauri/notices)。
