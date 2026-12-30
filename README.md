<p align="center">
  <img src="website/assets/app-logo.png" width="104" height="104" alt="multi-muse">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><strong>简体中文</strong> | <a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://github.com/zzzzes/multi-muse/releases"><img src="https://img.shields.io/badge/Release-v3.0.1-blue?style=flat-square" alt="Release v3.0.1"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-green?style=flat-square" alt="License Apache-2.0"></a>
  <img src="https://img.shields.io/badge/Platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Android%20%C2%B7%20iOS-64748b?style=flat-square" alt="Platforms macOS · Windows · Android · iOS">
</p>

<p align="center">基于 Tauri 2 构建的跨平台多 AI 账号隔离与协同工作台。</p>

## 核心特性

- **多账号隔离工作台**：支持 Muse、Hark、Cue、Dot、小豆（Xiaodou）等多平台账号集中管理。每个账号拥有独立的 WebView 会话存储、独立 Cookie 与跨重启稳定的浏览器指纹，互不串号；单列可调节侧栏直观展示账号在线状态、周额度进度与重置时间。
- **精细化代理与防泄漏治理**：内置 Mihomo / Xray 双内核代理池，并支持联动本机 Clash 配置；支持账号级独立线路（代理池节点 / 单独代理 / 跟随系统）、全局前置线路与多账号并发测速查 IP；内置出口地区时区与语言自动对齐、WebRTC 防泄漏、代理账号禁用 IPv6 出站，以及切号前的真实出口校验拦截。
- **原版网页与多智能体协作**：Muse / Hark 提供独立隔离的原版网页体验，Dot / Cue / 小豆支持原生对话；支持创建多账号协作群（并行、接力、评审等协作模式），灵活配置账号默认角色与群内分工。
- **可定制的性能与保活策略**：支持后台保活、冷启动预热与原位无闪刷新；提供清晰可控的「同出口防风控隔离」开关、1–24 个同时常驻网页上限、三档系统内存压力回收策略与 0–180 分钟闲置自动释放。
- **本地优先与安全边界**：账号 Cookie 通过 AES-256-GCM 本地加密保险库保护，支持口令加密备份与 Cookie 导入导出；可选端到端加密同步（默认关闭，仅存本机）；零遥测，不上传用户对话与凭据。

## 下载与安装

前往 **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)** 下载安装包；各版本更新日志见对应 Release / Tag 说明。

| 平台 | 安装包 | 说明 |
| --- | --- | --- |
| macOS（Universal Apple Silicon + Intel） | `multi-muse-macos-universal.dmg` / `multi-muse-macos-universal.app.tar.gz` | Universal 二进制，同时支持 Apple Silicon 与 Intel |
| Windows（x64） | `multi-muse-windows-x64-setup.exe` | x64 安装程序 |
| Android（ARM64） | `multi-muse-android-arm64-release.apk` | ARM64 正式版 APK |
| iOS（未签名 IPA） | `multi-muse-ios-unsigned.ipa` | 未签名 IPA |
| Chrome 扩展（MV3） | `multi-muse-browser-extension.zip` | Manifest V3 浏览器扩展 |

- macOS 未公证应用若触发 Gatekeeper 提示，可在系统设置中放行，或执行 `xattr -rd com.apple.quarantine /Applications/multi-muse.app`。
- iOS 未签名 IPA 需使用 AltStore、SideStore、Sideloadly 等自签工具安装。

## 安全与隐私

- **纯本地运行与加密保险库**：应用在本地运行，账号 Cookie 保存在使用 AES-256-GCM 加密的本地保险库中。
- **代理账号防泄漏**：代理账号默认使用远端 DNS 解析、禁用 IPv6 出站，并开启 WebRTC 防泄漏。
- **同步默认关闭**：端到端加密同步默认关闭，数据仅存本机；启用后同步内容端到端加密。
- **最小化本地桥接**：本地浏览器扩展桥接仅监听 `127.0.0.1`，并要求 Token 鉴权。

## 从源码构建

环境要求：Node.js 22+、Rust 1.85+，macOS 需安装 Xcode。

```bash
# 安装前端依赖并获取代理内核 sidecar
npm ci
node scripts/fetch-mihomo.mjs
node scripts/fetch-xray.mjs

# 启动开发模式
npm run tauri -- dev

# 打包桌面安装包
npm run build:desktop
```

核心源码目录：

| 目录 | 说明 |
| --- | --- |
| `src/` | 前端界面与交互（TypeScript + Vite） |
| `src-tauri/` | Tauri 2 Rust 后端、会话隔离、代理与本地安全能力 |
| `browser-extension/` | Chrome MV3 浏览器扩展 |
| `browser-connector/` | 本地浏览器连接桥接 |
| `sync-server/` | 自建 Rust 同步服务端 |
| `sync-server-cf/` | Cloudflare Workers 同步服务 |
| `relay-worker/` | Cloudflare Workers 中继服务 |

## 致谢与开源协议

- **上游致谢**：感谢以下开源项目提供的基础与启发：[Agent-Me](https://github.com/YANGXULE1412/Agent-Me)、[ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)、[qybaihe/botark](https://github.com/qybaihe/botark)、[Resinat/Resin](https://github.com/Resinat/Resin)。
- **开源协议**：本项目基于 [Apache-2.0](LICENSE) 协议开源，第三方组件声明见 [`src-tauri/notices/`](src-tauri/notices)。
