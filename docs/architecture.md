# multi-muse 架构总览

- 基线：`main` @ `9d019ed`（2026-12-23），版本 `0.8.23`，Apache-2.0
- 仓库：`https://github.com/zzzzes/multi-muse`（借鉴自开源项目 Agent-Me 的独立仓库）
- 文档整理：2026-12-24；详细分析来源为仓库外的架构分析报告与源码走读
- 说明：行数与模块坐标基于基线；后续改动可能在细节上漂移，以源码为准

---

## 1. 分层与目录

| 层 | 位置 | 说明 |
| --- | --- | --- |
| 壳与窗口 | `src-tauri/src/lib.rs`（~4,046 行） | Tauri Builder、单实例、托盘、全局快捷键、主窗口 + `manager` 子 WebView；**全部 `#[tauri::command]` 集中在此**并转发给 `Arc<SessionManager>` |
| 前端 SPA | `src/`（~4.7 万行） | 原生 TypeScript + Vite 6，无框架，字符串模板 `innerHTML` 渲染；`src/main.ts`（~19,882 行）是巨石 |
| 领域状态机 | `src-tauri/src/session_manager/`（~4.5 万行） | `SessionManager` + `InnerState`（tokio Mutex）：切号、WebView 预热/回收、单聊/群聊、认证、同步、调度、保活、内置浏览器 |
| 平台/协议适配 | `providers.rs`、`site_adapters.rs`、`protocol_*.rs`、`protocol_client.rs`、`webview_scripts.rs` | 平台注册表、DOM 选择器表、原生协议客户端、注入网页的 JS |
| 网络/代理 | `singbox_sidecar/`、`proxy_bridge.rs`、`platform.rs` | Mihomo（主）/ Xray（兼容）配置/运行/测速，本地 CONNECT 桥与池路由 |
| 存储/安全 | `storage.rs`、`cookie_vault.rs`、`sync_bundle.rs`、`self_hosted_sync.rs` | `accounts.json` 原子写与迁移、AES-GCM Cookie 保险库、零知识同步信封、自建同步 WS |
| 扩展端 | `browser-extension/`、`browser-connector/`、`sync-server/`、`sync-server-cf/`、`relay-worker/`、`plugins/account-session/` | MV3 扩展、Node 中继、Rust/CF 同步服务端、移动端原生插件 |
| 其他后端模块 | `builtin_browser.rs`、`browser_bridge.rs`、`muse_native_bridge.rs`、`group_orchestrator.rs`、`group_transport.rs`、`im_channel.rs`、`note_agent.rs`、`scheduler.rs`、`updater.rs`、`runtime_log.rs`、`memory_pressure.rs` | 内置浏览器、扩展桥、Muse 直连、群聊编排、IM、笔记 AI、调度、更新 |

> `singbox_sidecar/` 只是沿用的模块名，实际是 Mihomo（主）+ Xray（辅）双内核。

---

## 2. 核心模块坐标

| 文件 | 职责与关键坐标 |
| --- | --- |
| `README.md` | 功能总览 + 后半段官方故障排查手册；改功能前先读对应小节 |
| `src-tauri/src/lib.rs` | 命令区约 559 行起；`generate_handler![]` 约 3772 行；单实例/托盘/窗口事件在 setup 段 |
| `session_manager/mod.rs` | `InnerState` 约 648 起；`SessionManager` 约 1251 起；`new()` 约 1329；`prepare_snapshot_event`/`emit_snapshot` 约 3504–3600 |
| `storage.rs` | `AppSettings` 约 460；`AccountRecord` 约 660；`GroupChatRecord` 约 945；`ChatHistory` 约 1152；`AccountsStoreFile` 约 1224 |
| `src/main.ts` | `callCommand` 约 4357；`render` 约 8537；`bootstrap` 约 17931；事件订阅约 18275 起 |
| `src/types.ts` / `src/state/uiTypes.ts` | 前后端手写契约（camelCase 对齐 serde）与前端 UI 态类型 |
| `providers.rs` / `site_adapters.rs` | `builtin_provider_specs()`、站点选择器表与用户覆盖合并 |
| `session_manager/webview_lifecycle.rs` / `webview_scripts.rs` | WebView 创建/切号/预热/回收/身份探测与注入脚本 |
| `session_manager/group_chat.rs` / `direct_chat.rs` | 群聊 4 模式编排（30 人并发上限）与单聊/协议/审批/流式回填 |
| `group_orchestrator.rs` / `group_transport.rs` | 指挥官拆解提示词/JSON envelope 解析；外部 Agent（OpenAI API SSE / 本地 CLI） |
| `session_manager/auth_flows.rs` | Cue/Hark/Dot/小豆登录、OAuth PKCE、二维码 |
| `session_manager/integrations.rs` / `platform.rs` | 内置浏览器命令、Chrome Cookie 导入、Windows 特殊处理、代理/时区/系统 |
| `singbox_sidecar/mihomo_{config,runtime,delay}.rs`、`proxy_bridge.rs` | 协议转换、节点与中转端口、统一测速、本地 CONNECT 桥 |
| `session_manager/sync_ops.rs`、`sync_bundle.rs`、`self_hosted_sync.rs` | 导出/导入/合并、LAN/WebDAV/Cloudflare/自建同步、事件合并 |
| `protocol_muse.rs`、`protocol_cue.rs`、`protocol_hark.rs`、`protocol_dot.rs`、`protocol_xiaodou.rs` | 原生协议客户端 |
| `updater.rs` | 四源更新检查、SHA-256 校验、URL 白名单（4 个 URL 常量 + `RELEASES_PAGE_URL`） |
| `src/views/*`、`src/utils/*` | 各面板（`railPanel`、`settingsModal`、`syncModal`、`builtinBrowserPane` 等）与纯工具（`accountSwitch`、`quota`、`markdown`、`routeChecks` 等） |
| `src/styles.css` + 7 个 CSS | `base`、`dark-and-chat`、`sync-and-pools`、`desktop-wx`、`builtin-browser`、`dashboard-diff`、`mobile-wx` |

---

## 3. 扩展点

### 3.1 新增平台/站点

- 内置平台：`providers.rs` 的 `builtin_provider_specs()`（`ProviderInfo` + `allowed_hosts` + `entry_url`/`callback_origins`）；必要时加 `protocol_<x>.rs`、`auth_flows.rs` 登录流、`direct_chat.rs` 发送分支、前端图标/预设与 `locales/en.ts`。
- 自定义网页站点（无需改后端）：`CustomProviderRecord` + `add_custom_provider`/`delete_custom_provider`；仅接受 `https://` 且 id 前缀 `custom-`，自动放通 host；UI 预设 `CUSTOM_SITE_PRESETS`。
- 页面适配器：`site_adapters.rs` 的 `builtin_site_adapters()` + 用户覆盖落盘（`load_effective_adapters`、`save_site_adapter_overrides`、`reset_site_adapter_overrides`），可不改 Rust 修 DOM 规则。
- Momo 特化：`providers.rs` 入口 + `session_manager/momo_chat.js` + `scripts/test-account-probes.mjs` / `test-momo-chat.mjs` 回归。

### 3.2 外部智能体（通用执行器）

- `ExternalAgentRecord`（`OpenaiApi` / `LocalCli`）；`group_transport.rs` 现成接口：`build_openai_endpoint`、`extract_openai_sse_delta`、`execute_openai_api_turn_with_attachments`、`build_cli_args_and_stdin`、`execute_local_cli_turn`。
- 目前主要用于群聊；做单聊外部模型或自动化节点可直接复用传输层。

### 3.3 群聊编排

- `GroupWorkflowMode::{Parallel, Review, A2aRelay, Commander}`；`group_orchestrator.rs` 的 `CommanderPlan`/`MAX_DISPATCHES_PER_ROUND=6`；`group_chat.rs` 的 `send_group_message` 模式分支；共享上下文/知识库/绑定命令 `update_group_knowledge`、`append_group_shared_context`、`reset_group_thread_binding`。

### 3.4 新增一条 IPC 命令（四步）

1. `lib.rs`：`#[tauri::command] async fn my_cmd(app: AppHandle, mgr: State<'_, Arc<SessionManager>>, ...) -> Result<T, String>`。
2. 加入 `tauri::generate_handler![]`。
3. `src-tauri/capabilities/manager.json` 增加 `allow-my-cmd`（`permissions/autogenerated/*.toml` 构建生成）。
4. 前端 `invoke<T>("my_cmd", { camelCaseArg })` 或 `callCommand(...)`，并在 `src/types.ts` 补类型。
5. 改 `locked.store` 后调用 `emit_snapshot` / `emit_current_snapshot`，或推 `account-meta-patch` / `chat-stream-delta` 局部事件。

### 3.5 前端面板与文案

- `views/*.ts` 统一导出 `renderXxxPanel(state, ...): string` 返回 HTML；在 `main.ts` 的 `render()`/`renderModal()` 挂载；交互走 document 级事件委托 + `data-*` 属性。
- i18n：`t("中文原文")` 为 key，英文映射写 `src/locales/en.ts`；后端错误用 `tBackend`。

### 3.6 代理/线路

- `proxy_bridge.rs`：`resolve_pool_http_proxy`、`update_account_pool_route_if_present`、`connect_proxied_tcp`、`sync_all_pool_and_account_routes_awaited`、`EphemeralProxyBridge`。
- `singbox_sidecar`：`parse_subscription_content`、`fetch_subscription_nodes`、`refresh_node_support`、`mihomo_config`、`mihomo_runtime`、`mihomo_delay`。
- 排错顺序：`mihomo_config.rs` 协议转换 → `mihomo_runtime.rs` 节点与中转端口 → `mihomo_delay.rs` 测速 → `views/routePicker.ts` 显示缓存。

### 3.7 同步

- `sync_bundle.rs`：`SyncBundlePayload`、`EncryptedSyncEnvelope`（`PBKDF2_ITERATIONS=120_000`、`SYNC_BUNDLE_VERSION=1`、`SYNC_BUNDLE_MAGIC="MAAM_SYNC"`）、`OFFICIAL_RELAY_URL`。
- `self_hosted_sync.rs`：认证、设备列表/吊销、WS `wss://.../v1/ws`、`/v1/events`。
- `session_manager/sync_ops.rs`：`export_sync_bundle`/`import_sync_bundle`、LAN、WebDAV、Cloudflare、自建同步与 `apply_self_hosted_sync_events_internal`。
- 服务端：`sync-server/`（axum + rusqlite）、`sync-server-cf/`（Workers + Durable Object + D1）、`relay-worker/`。

### 3.8 浏览器自动化

- `browser_bridge.rs`：本地 `127.0.0.1:17895`（`DEFAULT_BROWSER_BRIDGE_PORT`）`/health` + `/ws`，Bearer token；`BrowserAction`、`assess_action_risk` 高危审批、`validate_extension_origin`、`is_blocked_url_scheme`。
- `browser-extension/`（MV3）：`chrome.debugger` CDP 引擎、侧边栏、Cookie 导入、接管遮罩。
- `builtin_browser.rs` + `builtin_browser_fit.js`：右栏多标签 WebView（最多 16 标签，闲置 30 分钟卸载）。
- `muse_native_bridge.rs` + `muse_native_page.js`：Muse 原生 Noise 通道操作右栏。
- 外部客户端：`browser-connector/server.mjs`（`/device/*` + `/mcp`）或同步服务 `/browser/mcp`。

### 3.9 定时任务 / IM / 通知 / 更新

- `scheduler.rs`：60 秒循环、`upsert_scheduled_task`、`run_scheduled_task_now`、网页监控、7 天用量指标、故障转移规则。
- `im_channel.rs`：`parse_im_command`、`parse_wechat_inbound_msgs`、`parse_qq_dispatch_event`、`ImChannelRuntime`；命令 `save_im_channel`、`get_im_channel_statuses` 等。
- 通知：`tauri-plugin-notification` + `ai-reply-notify`、`notification-open-target` 事件。
- 更新：`updater.rs` 的 `check_for_updates` / `download_and_install_update`：四源回退 + SHA-256 + URL 白名单。

### 3.10 移动端插件接口

`plugins/account-session/src/lib.rs` 公开 `open_account_session`、`update_account_title`、`close_active_session`、`delete_profile`、`copy_profile_cookie`、`import_profile_cookies`、`export_profile_cookies`、`open_external_url`、`open_auth_tab`、`authenticate_web_session`、`fetch_text`、`http_request`、`scan_qr_code`、`download_and_install_apk`、`check_capabilities`、`set_ui_language`、`subscribe_events`。Android Kotlin 与 iOS Swift 各自实现 WebView 控制器与注入脚本，同一功能需多处同步维护。

---

## 4. 关键数据流

### 4.1 启动

```
main.rs -> lib.rs run()
  -> Builder（通知/托盘/快捷键/单实例/菜单）+ setup
  -> SessionManager::new(app_data_dir)
       load_or_migrate_store(accounts.json)
       sync_custom_providers(custom_providers)
       spawn 去抖保存 / run_startup_tasks（预热、保活、调度、同步、托盘）
  -> 主窗口 + add_child("manager", index.html)
前端 bootstrap()
  -> 读 localStorage 冷启动缓存骨架
  -> document 级事件委托（点击/输入/IME）
  -> 注册 listen 订阅（manager-state-changed / account-meta-patch / chat-stream-delta / builtin-browser-* / download-event / update-progress / ...）
  -> invoke("get_manager_state") -> render()
```

### 4.2 状态同步（后端 → 前端）

```
修改 InnerState.store
  -> emit_current_snapshot / emit_snapshot
  -> prepare_snapshot_event：
       hash 去重；group_chats / cue_direct_chats 为 ChatHistory<T>（Cow，Arc 改写 bump version）
       仅当 version 变化才附完整列表，否则省略
  -> "manager-state-changed" -> 前端 restoreSwitchHistory / reconcileHistory
       （缺失列表且版本不一致 -> 重新 get_manager_state）
     -> snapshot = next -> scheduleCoalescedRender -> render()（差分 Fast Path + 局部 patch）
局部更新走 "account-meta-patch" 与 "chat-stream-delta"
```

### 4.3 账号会话（桌面）

- `switch_account` -> `webview_lifecycle.rs` 创建/唤起账号子 WebView（label 与账号绑定），独立 profile 位于 `app_data_dir/profiles/<uuid>`。
- Live Deck 叠层：不 `hide()`，只切换层级/焦点/尺寸；默认最多 6 个预热视图，支持 `prewarm_account`、`keep_ready`、闲置回收（默认 30 分钟）、内存压力收紧。
- 弹窗/抽屉/栏宽通过 `set_modal_active`、`set_desktop_drawer_open`、`set_desktop_left_pane_width` 重算子窗口 bounds。
- `webview_scripts.rs` 注入身份/额度探测、常驻 visibility hook、网络 hook、翻译、站点适配自动化、Momo 特化；结果回写 `AccountRecord` / 错误状态 -> snapshot/patch。

### 4.4 单聊与群聊

- 单聊 `send_direct_message`（`direct_chat.rs`）：按 provider 选择 WebView 注入或原生协议；流式 `chat-stream-delta`；写入 `CueDirectChatRecord`/账号消息；支持草稿、审批、取消、重试、话题切换、Prompt 模板。
- 群聊 `send_group_message`（`group_chat.rs`）：`@` 解析 -> 按 `workflow_mode` 派发（Parallel / Review / A2aRelay / Commander）-> 并发限流（桌面 6）-> `ResolvedMemberTransport`（网页/协议/外部 OpenAI/CLI）-> 写入 `GroupChatRecord` -> snapshot/delta；`sync_group_message_reply` 回填原生协议/网页结果。
- 媒体缓存 `media_cache/`：`load_cached_media` / `save_cached_media_to_downloads`。

### 4.5 代理路由

```
账号 proxy_url / (proxy_pool_id + node_id) / proxy_via_relay
  -> SessionManager 配置
  -> 启动 Mihomo（主）/ 按需 Xray（XHTTP 兼容）
  -> 本地端口 -> proxy_bridge 为账号建本地 CONNECT 桥
  -> 测速 mihomo_delay / 线路验证 verifyRouteSwitch -> routePicker 缓存
池/节点变更：pool_route_changed -> sync_all_pool_and_account_routes_awaited 热更新
```

### 4.6 存储与同步

- 单一 `accounts.json`（`AccountsStoreFile`：accounts、group_chats、cue_direct_chats、external_agents、proxy_pools、custom_providers、prompt_templates、notes、scheduled_tasks、usage_metrics、settings）。
- 保存：`debounced_store_save_delay`（250ms 合并；桌面最小 1s、最长 10 分钟；移动即时），`save_store_atomic` 原子写；退出 `flush_pending_store_save_blocking`。
- 旁路文件：`profiles/<uuid>`、`media_cache/`、`avatars/`、Cookie 保险库、`protocol-capture.json`、`custom_reply_sound.dataurl`。
- 同步：`SyncBundlePayload` -> 可选 `EncryptedSyncEnvelope` -> LAN / Relay / WebDAV / Cloudflare / 自建（快照 + 增量事件 + WS）；导入合并由 `profile_mutation_lock` 与 `conflicts` 串行化。

### 4.7 浏览器自动化

```
Chrome MV3 扩展 -> 127.0.0.1:17895 /health + /ws（Bearer token）
  -> BrowserAction -> assess_action_risk 高危审批 -> chrome.debugger CDP 执行
  -> content_bridge.js 采集 / takeover_overlay.js 用户接管
Muse 另有原生直连通道（muse_native_bridge.rs）
外部客户端走 browser-connector/server.mjs 或同步服务 /mcp
```

---

## 5. 二次开发风险清单

1. **发布/更新链归属**：`updater.rs` 5 个常量、`updates/latest.json`、README、官网、Docker 镜像名必须指向 fork `zzzzes/multi-muse`；发版前用 `node scripts/version.mjs --check --release` 核对。首个 fork Release 前应用内更新检查失败是预期；禁止伪造或沿用上游 sha256。
2. **构建前置**：`src-tauri/binaries/` 被 gitignore，桌面打包需先跑 `fetch-mihomo.mjs`、`fetch-xray.mjs`；`npm run build:desktop` 已自动预检并按需抓取。
3. **巨石文件与集中注册**：`src/main.ts`（~1.99 万行）、`session_manager/mod.rs`（~1.1 万行）、`lib.rs`（~4 千行）；新功能优先独立模块，小改注意整页 `render()` 的焦点/滚动/IME 回归。
4. **前后端契约无代码生成**：Rust camelCase ↔ `src/types.ts` 手写同步；`accounts.json` 旧数据兼容依赖 `#[serde(default)]` 与 `STORE_VERSION=2` 迁移。
5. **Snapshot 省略语义脆弱**：动 `prepare_snapshot_event` 或前端 `restoreSwitchHistory`/`reconcileHistory` 必须同步回归（Rust 单测 + `scripts/test-account-switch.mjs`）。
6. **多平台条件编译**：`#[cfg(desktop)]` / `#[cfg(mobile)]` / `#[cfg(target_os)]` 分支多；Windows WebView2 子窗口、macOS WKWebView、移动端插件差异大。移动端探测脚本同时存在于 Rust/Kotlin/Swift。
7. **权限与 CSP**：每条命令需在 `capabilities/manager.json` 加 `allow-xxx`；CSP 严格，新增外链/协议需改 `tauri.conf.json`。
8. **测试与 CI**：无 vitest/jest/eslint；`npm test` 统一跑 Node/脚本测试，`npm run test:all` 含 Rust；CI 见 `.github/workflows/ci.yml`（web + rust 两个 job）。
9. **外部服务/协议易变**：Muse（Noise+Protobuf）、Cue、Dot、小豆、Hark、Momo（DOM）都是私有/非稳定接口；可用 `set_protocol_capture_enabled`/`export_protocol_capture` 抓包辅助。
10. **加密/兼容面**：Cookie 保险库 AES-256-GCM、同步信封 PBKDF2 120k + AES-GCM；改格式需版本兼容与迁移。
11. **本地安全边界**：`browser_bridge` 仅 127.0.0.1 + Bearer token + origin 校验 + 高危审批；不要把 token/密钥写日志或文档。
12. **发版一致性**：版本号同步 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json`，发版前另外核对 `updates/latest.json`；Android/iOS 需 SDK/NDK/Xcode。
13. **许可证**：Apache-2.0，分发衍生版本需保留 `LICENSE` 与 `src-tauri/notices/` 第三方声明。

---

## 6. 推荐阅读顺序

1. **跑起来**：`README.md`（含排查手册）→ `package.json` / `vite.config.ts` / `tsconfig.json` → `src-tauri/tauri.conf.json`、`tauri.desktop.conf.json` → `capabilities/manager.json` → `scripts/fetch-mihomo.mjs`、`fetch-xray.mjs`
2. **改 UI / IPC**：`src/main.ts`（`callCommand` 4357、`render` 8537、`bootstrap` 17931、订阅 18275+）→ `src/types.ts` / `state/uiTypes.ts` → `views/*.ts` → `i18n.ts` / `locales/en.ts` → `styles/*.css`
3. **改后端逻辑**：`lib.rs`（命令区 559+、`generate_handler!` 3772）→ `session_manager/mod.rs`（`InnerState` 648、`SessionManager` 1251、`emit_snapshot` 3504+）→ `storage.rs`（`AppSettings` 460、`AccountRecord` 660、`AccountsStoreFile` 1224、`ChatHistory` 1152）→ `providers.rs` / `site_adapters.rs`
4. **按功能深潜**：单聊 `direct_chat.rs` → 群聊 `group_chat.rs`/`group_orchestrator.rs`/`group_transport.rs` → 会话与注入 `webview_lifecycle.rs`/`webview_scripts.rs` → 登录 `auth_flows.rs` → 内置浏览器 `integrations.rs`/`builtin_browser.rs`/`browser_bridge.rs`/`muse_native_bridge.rs` → 同步 `sync_ops.rs`/`sync_bundle.rs`/`self_hosted_sync.rs` → 代理 `singbox_sidecar/*` + `proxy_bridge.rs` → 调度/IM/保活 `scheduler.rs`/`im_channel.rs`/`keep_alive.rs`/`cookie_vault.rs` → 协议 `protocol_*.rs`
5. **移动端/外围**：`plugins/account-session/{src/lib.rs, android/…, ios/…}`、`browser-extension/*`、`sync-server/*`、`sync-server-cf/*`、`relay-worker/*`、`scripts/*`
