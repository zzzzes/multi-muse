# AGENTS.md

本文件面向在本仓库（`zzzzes/multi-muse`，借鉴自开源项目 Agent-Me 的独立项目；桌面界面设计灵感参考 `yetone/alma`）中工作的开发者和编码代理。

## 项目定位

multi-muse 是基于 Tauri 2 + 原生 TypeScript/Vite 的跨平台（macOS / Windows / Android / iOS）多 AI 账号隔离工作台：每个账号独立 WebView profile，叠加原生协议直连（Muse / Hark / Cue / 小豆 / Dot）、多智能体群聊、代理池（Mihomo 主 + Xray 辅）、零知识同步、内置浏览器 + Chrome MV3 扩展、IM 渠道、定时任务与插件化主题体系（桌面端为 **Alma 极简工作台 UI**：单统一可折叠侧栏 + `42px` 面包屑顶栏 + 去气泡编辑风对话流 + 居中悬浮圆角输入台 + 双栏可搜索设置页；内置主题 `default`（Alma 极简石墨）/ `alma-soft-dark`（Alma 柔和深灰）、复古示例 `retro-platinum` / `retro-instrument` 与 `<dataDir>/themes/` 本地热重载插件，规范见 [`docs/theme-plugin-spec.md`](docs/theme-plugin-spec.md)）。

桌面应用 productName 为 **multi-muse**，identifier 为 `com.zzzzes.multimuse`，macOS / Windows / Linux 应用数据目录统一使用 `com.zzzzes.multimuse`，本地 Browser Bridge 默认端口为 `17895`（旧版 AgentMe 为 `17865`），可与运行中的 `/Applications/AgentMe.app` 安全并行双开。Android 原生插件内部 Kotlin 包名仍保留 `com.yangxule1707.accountmanager`（与 App identifier 独立，保障插件注册与共存安装）。面向用户界面与品牌标识统一为 **multi-muse**，版本以 `package.json` 为准（当前 3.0.1，Apache-2.0）。完整架构见 [`docs/architecture.md`](docs/architecture.md)。

## 目录地图

| 路径 | 说明 |
| --- | --- |
| `src/views/`、`src/utils/` | 前端面板与纯逻辑模块（含主题插件加载 / 校验 / 热重载模块 `themePlugins.ts`，以及 4 套内置主题定义与 `THEME_GEOMETRY_GUARD_CSS` 护栏样式）；新功能优先放这里，不要继续膨胀 `main.ts` |
| `src/views/almaSidebar.ts` | Alma 桌面单统一侧栏渲染：顶部标题带 / 轻量按行竖向主导航（当前行为贴合底色的柔和微填充 + 未读微点，不与列表重复堆叠未读）/ 列表顶栏 `<div class="alma-sb-list-head">`（分区名 + 轻量计数 ｜ 无框平台筛选下拉 + 按需展开的搜索框）/ 主滚动列表 / 极简底栏；输出 `<aside class="alma-sidebar wx-middle-col">`（折叠态携带 `inert`）+ `#alma-sidebar-resizer` 两个根节点，并与 `<main class="wx-stage">` 组成桌面壳层；折叠态的舞台图标簇 `renderAlmaStageCluster`；所有原有交互 ID / data-* 钩子保留 |
| `src/utils/almaPopovers.ts` | 侧栏局部弹层 / 搜索框 / 折叠态 `inert` 的 DOM 同步与键盘焦点闭环（零外部依赖，可在模拟 DOM 下单测）：`syncPlatformFilterPopoverDom` / `syncMorePopoverDom` / `syncSidebarSearchBarDom` / `syncSidebarInertDom` / `handlePopoverMenuKeydown` 让调用方只改状态即可局部开闭并归还焦点；`stripVolatileSidebarMarkup` 让 `render()` 的区域对比忽略这些已被局部同步的差异 |
| `src/views/workbenchUx.ts` | 工作台产品体验纯视图模块（零副作用，只返回 HTML 字符串）：4 类可操作账号异常分类 `classifyAccountIssue`（需重新登录 / 线路不可用 / 连接异常 / 额度已满）、「继续上次」轻提示条、WebView 42px 顶栏内嵌恢复胶囊、258px 详情抽屉诊断卡与「网页 / 原生」模式切换、首用 3 步引导舞台与「回到工作」舞台；恢复入口只能落在 42px 顶栏或 258px 抽屉内，不得侵入原生子 WebView 区域 |
| `src/utils/isolationAudit.ts` | 多账号防封隔离纯审计模块（零副作用）：严格 BCP-47 区域语言校验与 IANA 时区匹配推荐（`suggestLocaleForTimezone`）、代理凭据脱敏（`redactProxyCredentials`）、与 Rust `normalized_proxy_group` 同口径的同平台同出口风险检测（`auditSameExitPeers` / `renderSameExitWarningBanner`）及同平台群聊并发预警（`detectSamePlatformGroupConcurrency`） |
| `src/styles/theme-host.css` | 主题宿主样式层（`data-theme` × `--mm-*` 语义 Token，纯 CSS 零外链，首行声明 `@layer mm-guard` 锁定 5 条 Alma 原生 WebView 几何红线），并承载 `.alma-sidebar` / `.alma-composer-card` / `.alma-settings-*` 的 Token 级润色 |
| `src/styles/alma-desktop.css` | Alma 桌面视觉系统：所有规则限定在 `.desktop-shell.wx-desktop` / `.alma-shell` / `.alma-settings-modal` 下，不触碰 `.wx-mobile` 依赖的共享原子类；仅消费 `--mm-*` Token，文件内 `--alma-*` 为桌面私有派生量（不属于主题插件契约）；在 `mobile-wx.css` 之后、`theme-host.css` 之前引入，几何与 `main.ts` 的 `DESKTOP_TOPBAR_HEIGHT = 42` / `getDesktopLeftPaneWidth()`（侧栏默认 `330` = 56px rail + 274px 账号列，范围 `200`–`380`）对齐 |
| `src/main.ts` | 约 1.99 万行的前端巨石：UI 状态、事件订阅、`callCommand`、`render`、`bootstrap` |
| `src/locales/en.ts` | 英文映射，中文原文即 key |
| `src-tauri/src/lib.rs` | 应用装配与全部 `#[tauri::command]`、`generate_handler![]` |
| `src-tauri/src/theme_plugins.rs` | 主题插件目录 / 单文件加载、manifest 与 CSS 安全审计、导入 / 删除 / 示例插件与打开主题目录 |
| `src-tauri/src/session_manager/` | 领域状态机（`mod.rs`、`webview_lifecycle.rs`、`direct_chat.rs`、`group_chat.rs`、`sync_ops.rs` 等） |
| `src-tauri/src/storage.rs` | `accounts.json` 数据模型、`ChatHistory`、原子保存与迁移 |
| `src-tauri/capabilities/` | Tauri 权限声明；新命令必须加 `allow-*` |
| `src-tauri/binaries/` | gitignore 的 sidecar 二进制（`mihomo-*`、`xray-*`），由 fetch 脚本生成 |
| `browser-connector/`、`browser-extension/` | Node 中继与 MV3 扩展 |
| `sync-server/`、`sync-server-cf/`、`relay-worker/` | 自建 Rust 同步服务、Cloudflare Workers 同步/中继 |
| `scripts/` | 构建辅助、测试脚本、抓取 sidecar；`scripts/test-*.mjs` 会被 `verify.mjs` 自动发现 |
| `updates/latest.json`、`website/`、`.github/workflows/` | 更新清单、官网与发布工作流 |

## 环境前置与常用命令

环境：Node.js 22+、Rust 1.85+（macOS 需 Xcode）。新 shell 若未加载 Cargo，脚本会自动尝试 `~/.cargo/bin/cargo`。

```bash
npm ci
node scripts/fetch-mihomo.mjs     # 下载并校验 mihomo（已缓存则跳过）
node scripts/fetch-xray.mjs       # 下载 xray（已缓存则跳过）
npm run tauri -- dev              # 开发运行
npm run build                     # tsc + vite build
npm run typecheck                 # tsc --noEmit
npm test                          # 版本校验 + 构建 + 全部 Node/脚本测试
npm run test:all                  # 以上 + 桌面 Rust 库测试 + sync-server Rust 测试
npm run build:desktop             # 预检 sidecar 后执行桌面打包
npm run build:desktop -- --check  # 只做前置检查并打印将执行的命令
npm run check:version             # 校验四处构建版本一致
node scripts/version.mjs --set <semver>  # 同步更新四处构建版本（不改 updates/latest.json）
node scripts/version.mjs --check --release  # 发版前额外校验 latest.json 的 fork 归属与 tag
```

说明：

- 默认跳过需要真实浏览器的 `browser-page` 测试；设置 `AGENTME_TEST_BROWSER=1` 后运行（需本机 Chrome）。
- `scripts/verify.mjs` 输出每个步骤的状态/耗时汇总；任一步失败返回非零；可用 `AGENTME_VERIFY_FORCE_FAIL=<step-id>` 验证失败路径。
- 首次 Rust 编译会联网解析依赖，耗时较长；日常子集可用 `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib <filter>`。

## 代码约定

- **新增 IPC 命令四步齐全**：`#[tauri::command]`（`src-tauri/src/lib.rs`）→ 加入 `tauri::generate_handler![]` → `src-tauri/capabilities/manager.json` 增加 `"allow-<command-kebab-case>"`（`permissions/autogenerated/` 由构建生成，不手工编辑）→ 前端 `invoke` 并在 `src/types.ts` 手写对齐的 camelCase interface。漏能力声明会编译通过但运行时被拒。
- **新增界面文案**：中文原文作 key，调用 `t()`/`tHtml()`，同时在 `src/locales/en.ts` 补英文映射。
- **新功能落点**：优先新增独立小模块（`src/utils/`、`src/views/` 或新 Rust 子模块），避免把逻辑继续堆进 `main.ts`、`session_manager/mod.rs`、`lib.rs`。
- **测试脚本**：`scripts/test-*.mjs` 可直接用 `node scripts/test-xxx.mjs` 运行，`verify.mjs` 会自动纳入；纯 TS 模块可参考 `scripts/test-account-switch.mjs` 用 Vite lib 构建加载（零新依赖）。
- **依赖**：新增 npm/Rust 依赖需说明理由，避免大改锁文件；桌面构建保持 `--locked`。
- **前后端契约**：Rust serde camelCase 与 `src/types.ts` 手写对齐；改 `accounts.json` 结构必须考虑 `#[serde(default)]` 与 `STORE_VERSION=2` 兼容/迁移。
- **平台**：跨平台代码不引入 OS 专用 API；移动端探测脚本同时存在于 Rust 注入脚本、Kotlin、Swift，改一处需同步其余。
- **发布归属**：更新源、README、官网统一指向 fork `zzzzes/multi-muse`；不要重新引入上游 owner 的硬编码链接。发版前用 `node scripts/version.mjs --check --release` 核对 `updates/latest.json`。`updates/latest.json` 的资产摘要由 release workflow 在发版时写入，禁止伪造或沿用上游 sha256。
- **主题插件契约**：用户插件位于 `<dataDir>/themes/`（目录插件 `manifest.json` + `theme.css`，单文件 `<id>.theme.json`，均禁止符号链接），合法 ID `^[a-z0-9][a-z0-9_-]{0,47}$`、`schemaVersion: 1`，4 个内置 ID `default` / `alma-soft-dark` / `retro-platinum` / `retro-instrument` 不可覆盖或删除；manifest Token 键必须以 `--mm-` 开头且不得声明受保护布局变量 `--mm-sidebar-w` / `--mm-topbar-h`；`theme.css` / 内联 CSS 中对 `--mm-sidebar-w` / `--mm-topbar-h` / `--wx-rail-w` / `--wx-list-w` / `--wx-list-search-pl` / `--wx-stage-header-pl` 的任何重新赋值都会被前端 `auditThemeCss` 与 Rust `audit_css` 双端拒绝（仅放行 `var()` 只读引用，改任一侧需同步另一侧与 `scripts/test-theme-plugins.mjs`）；5 个主题命令仅限 `manager` WebView。详细字段、安全限制与示例见 [`docs/theme-plugin-spec.md`](docs/theme-plugin-spec.md)。

## 必须谨慎的区域

- **Snapshot 省略语义**：`prepare_snapshot_event` 会省略未变更的 `group_chats` / `cue_direct_chats`；前端 `restoreSwitchHistory` / `reconcileHistory` 依赖 version 决定复用或重取。改任一侧都要同步回归（Rust 单测 + `scripts/test-account-switch.mjs`）。
- **`ChatHistory` 写时复制**：依赖 `DerefMut` bump version；不要绕开它直接改内部数据。
- **代理内核**：`singbox_sidecar/`（实为 Mihomo/Xray）、`proxy_bridge.rs` 的配置/端口/测速/路由粘性；排错顺序见 README 对应小节。
- **同步加密格式**：`sync_bundle.rs` 的 PBKDF2 + AES-GCM 信封与 `SYNC_BUNDLE_VERSION=1`，改动会破坏多端互操作。
- **Cookie 保险库与本地安全边界**：`cookie_vault.rs`、`browser_bridge.rs`（仅 127.0.0.1 + Bearer token）；不要把 token/密钥写日志或文档。
- **窗口与 WebView 生命周期与 5 条 Alma 几何红线**：Windows WebView2 子窗口/z-order/导航竞态、macOS WKWebView、移动端原生插件差异大，非目标平台只保证可编译。桌面壳层固定为 `<aside class="alma-sidebar wx-middle-col">` + `#alma-sidebar-resizer` + `<main class="wx-stage">` 三个子节点（已不再有独立的图标竖栏与折叠边条）。修改 `src/styles/theme-host.css`、基础样式或编写主题插件 CSS 时不得破坏 5 条几何红线：`.wx-stage-header` 固定 `42px` 高且无上下外边距、`.wx-webview-mount-hole` 保持透明、`.wx-detail-drawer` 固定 `258px`、`#bb-split-resizer` / `.bb-split-resizer` 固定 `8px`、`.alma-sidebar.is-collapsed` / `.wx-middle-col.is-collapsed` 折叠态宽高 / 内外边距 / 左右边框宽 / `box-shadow` 全部归零以匹配 `getDesktopLeftPaneWidth()` 公式。几何保护由 `src/styles/theme-host.css` 首行声明 `@layer mm-guard`、运行时注入 `#mm-theme-geometry-guard`（`THEME_GEOMETRY_GUARD_CSS`，位于 `src/utils/themePlugins.ts`）提供：分层 `!important` 规则高于未分层插件 `!important`，同时锁定上述 5 条红线及盒模型（`box-sizing` / `min-width` / `max-width` / `margin`），主题插件 CSS 禁止声明 `@layer mm-guard`，也不得重新赋值受保护布局变量 `--mm-sidebar-w` / `--mm-topbar-h` / `--wx-rail-w` / `--wx-list-w` / `--wx-list-search-pl` / `--wx-stage-header-pl` 或 macOS/Windows/移动端安全区变量。

## 手动测试前

- 先关闭正在运行的 multi-muse 实例；可与旧版 `/Applications/AgentMe.app` 安全并行双开（identifier、数据目录与默认桥接端口均已独立）。
- 备份应用数据目录（macOS：`~/Library/Application Support/com.zzzzes.multimuse/`，以实际 `dataDir` 诊断值为准）与旧版 `.app`/DMG；备份不要提交到仓库。旧版 AgentMe 数据目录不会被自动迁移或改动。
- dev 与正式版共用 `com.zzzzes.multimuse` identifier 和同一数据目录，不要让两个 multi-muse 实例同时写 `accounts.json`。
