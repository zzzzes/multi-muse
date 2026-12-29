<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse 应用图标">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><strong>简体中文</strong> | <a href="README.en.md">English</a></p>

<p align="center">基于 Tauri 2 + 原生 TypeScript / Vite 的跨平台多 AI 账号隔离与协同工作台。<br>
v3.0.1 · Apache-2.0 · <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

> 完整更新说明见 [`docs/v3.0.1-release-notes.md`](docs/v3.0.1-release-notes.md)。

## 主要特性

- **单列多账号工作台**：协作群与各平台账号整合在同一侧栏，支持拖动调节宽度、账号状态与周额度展示，适配浅色 / 深色主题与统一品牌图标。
- **账号管理与协作升级**：卡片式账号设置、账号级默认角色与自定义头像、周额度进度与 Cookie 一键导入导出。
- **线路与代理池强化**：本机 Clash 配置联动、多账号并发测速查 IP、顶栏原地切换线路，以及账号级环境检测、稳定指纹档案与 WebRTC / IPv6 防泄漏校验。
- **原版网页与快速切换**：Muse / Hark 独立隔离原版网页舞台；多源并发探测出口、直连出口缓存、后台预热与原位无闪刷新。
- **性能与保活自定义**：同出口防风控隔离开关、1–24 个常驻网页上限、三档内存压力回收策略与 0–180 分钟闲置自动释放。
- **跨端与生态**：macOS Universal、Windows x64、Android ARM64、iOS 打包；原生协议直连、多智能体群聊、零知识同步、内置浏览器 + Chrome MV3 扩展与主题插件体系。

## 安装

### 下载预构建安装包

前往 **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)** 获取对应平台安装包：

- **macOS**：下载 `multi-muse-macos-universal.dmg` 或 `multi-muse-macos-universal.app.tar.gz`。如被 Gatekeeper 拦截，可在系统设置中允许，或对已安装的应用执行：
  ```bash
  xattr -rd com.apple.quarantine /Applications/multi-muse.app
  ```
- **Windows**：运行 `multi-muse-windows-x64-setup.exe` 安装包。
- **Android / iOS**：下载 `multi-muse-android-arm64-release.apk`（ARM64 正式签名）或 `multi-muse-ios-unsigned.ipa`（未签名，需自签安装）。
- **浏览器扩展**：下载 `multi-muse-browser-extension.zip`。

### 源码安装与本地构建

环境要求：Node.js 22+、Rust 1.85+（macOS 需安装 Xcode；Android 构建需 Android SDK / NDK）。

```bash
# 1. 安装前端依赖并获取代理内核 sidecar
npm ci
node scripts/fetch-mihomo.mjs
node scripts/fetch-xray.mjs

# 2. 启动桌面开发模式
npm run tauri -- dev

# 3. 打包桌面安装包
npm run build:desktop
```

常用校验与测试命令：

```bash
npm test                          # 版本校验 + 前端构建 + 全部 Node/脚本测试
npm run test:all                  # 以上 + 桌面 Rust 与同步服务 Rust 测试
npm run build:desktop -- --check  # 仅执行打包前置检查
npm run check:version             # 校验构建版本号一致
```

## 项目架构

完整模块坐标、数据流与二次开发说明见 [`docs/architecture.md`](docs/architecture.md)。

| 路径 | 职责 |
| --- | --- |
| `src/` | 原生 TypeScript + Vite 前端（桌面工作台壳层、视图面板、状态与工具模块、国际化与样式） |
| `src-tauri/src/` | Tauri 2 Rust 后端（IPC 命令、账号会话与 WebView 生命周期、原生直连、群聊、双内核代理、加密同步与安全边界） |
| `browser-extension/`、`browser-connector/` | Chrome MV3 浏览器扩展与本地连接中继 |
| `sync-server/`、`sync-server-cf/`、`relay-worker/` | Rust 同步服务端、Cloudflare Workers 同步与中继 |
| `website/` | 项目展示站与本地静态资源 |
| `scripts/`、`docs/`、`updates/` | 构建/测试脚本、架构与发布文档、更新清单 |

## 项目参考与协议

- **项目参考**：multi-muse 的基础架构借鉴并演进自开源项目 **[Agent-Me](https://github.com/YANGXULE1412/Agent-Me)**（Apache-2.0），上游致谢链保留 [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)、[qybaihe/botark](https://github.com/qybaihe/botark)、[Resinat/Resin](https://github.com/Resinat/Resin)。
- **开源协议**：本项目基于 **[Apache-2.0](LICENSE)** 开源，第三方组件声明见 [`src-tauri/notices/`](src-tauri/notices)。
