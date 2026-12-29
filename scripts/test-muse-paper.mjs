// Muse Paper 设计系统（调研后方案）回归检查：配色 / 布局骨架 / 线路全屏页 / 账号抽屉 / 旧矩阵残留清理
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles/muse-paper.css", import.meta.url), "utf8");
const stylesEntry = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const mainSource = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
const sidebarSource = readFileSync(new URL("../src/views/almaSidebar.ts", import.meta.url), "utf8");
const poolsSource = readFileSync(new URL("../src/views/poolsPanel.ts", import.meta.url), "utf8");
const drawerSource = readFileSync(new URL("../src/views/accountSettingsDrawer.ts", import.meta.url), "utf8");
const enSource = readFileSync(new URL("../src/locales/en.ts", import.meta.url), "utf8");

// 1. 调研方案的两套调色板（暖纸浅色 / 深林暗色）
for (const token of [
  "--mm-bg: #f5f2ea",
  "--mm-rail-bg: #e4dfd2",
  "--mm-list-bg: #ece8de",
  "--mm-card-bg: #fbfaf6",
  "--mm-border: #d9d4c7",
  "--mm-text: #20241f",
  "--mm-text-muted: #767b71",
  "--mm-accent: #146655",
  "--mm-accent-fg: #f4fbf8",
  "--muse-amber: #9a6212",
  "--muse-red: #b4553c",
  "--mm-bg: #121a17",
  "--mm-list-bg: #17211d",
  "--mm-card-bg: #1b2722",
  "--mm-accent: #8fd8bf",
  "--mm-accent-fg: #0d241d",
  "--mm-text: #e9efe9",
  "--mm-text-muted: #8fa097",
]) {
  assert.ok(css.includes(token), `Muse Paper palette must define ${token}`);
}
assert.ok(css.includes('data-theme-plugin="default"'), "paper palette applies to default built-in theme");
assert.ok(css.includes("padding-left: 56px"), "desktop rail is 56px");
assert.ok(css.includes(".alma-sb-modes::before"), "rail carries the concentric brand mark");
assert.ok(css.includes("width: 38px;") && css.includes("height: 38px;"), "rail buttons are 38px");

// 2. 布局风格：账号列行 / 搜索 / 抽屉 / 线路全屏页
for (const needle of [
  ".alma-sb-search-box",
  ".alma-acc-avatar",
  ".alma-acc-line1",
  ".alma-acc-quota",
  ".alma-acc-sub",
  ".alma-acc-gear",
  ".alma-sb-scroll .alma-sb-row.active::before",
  ".alma-sb-footer",
  ".wx-stage.wx-stage-pools",
  ".muse-pools-page",
  ".muse-node-row",
  ".muse-node-st.ok",
  ".muse-account-drawer",
  "width: 400px;",
  ".muse-mode-card.active",
  ".muse-drawer-switch:checked",
]) {
  assert.ok(css.includes(needle), `Muse Paper CSS must style ${needle}`);
}
assert.ok(!css.includes(".mtx-console") && !css.includes(".alma-account-tile") && !css.includes(".wx-cockpit"), "old matrix console / tile / cockpit styles removed");
assert.ok(!/https?:\/\//i.test(css), "stylesheet must not embed external URLs");
assert.ok(!/#07c160/i.test(css), "stylesheet must not reintroduce WeChat green");
assert.ok(stylesEntry.trim().endsWith('@import "./styles/theme-host.css";'), "theme-host remains the last import");
assert.ok(stylesEntry.includes('@import "./styles/muse-paper.css";'), "styles entry imports muse-paper.css");

// 3. main.ts：默认宽度（56 rail + 274 账号列）、线路全屏切换、旧矩阵入口已移除
assert.ok(mainSource.includes("const DESKTOP_SIDEBAR_DEFAULT_W = 330;"), "default left pane is 56 + 274");
assert.ok(mainSource.includes("const MUSE_ACCOUNT_AVATAR_COLORS"), "account avatar color palette present");
assert.ok(mainSource.includes("alma-acc-avatar") && mainSource.includes("alma-acc-gear"), "desktop account rows render avatar + gear");
assert.ok(mainSource.includes('alma-acc-line1') && mainSource.includes("alma-acc-quota"), "account rows render quota bar + line");
assert.ok(mainSource.includes('isPoolsTabView() ? " is-pools-view" : ""'), "shell flags pools full-page mode");
assert.ok(mainSource.includes("async function syncPoolsStageElevation"), "pools page hides native webview via modal-active elevation");
assert.ok(mainSource.includes("renderPoolsPanelForState(state, \"\")"), "pools page renders inside main stage");
assert.ok(mainSource.includes('t("搜索名称或标签")'), "account search placeholder matches scheme");
assert.ok(mainSource.includes("let almaSearchExpanded = true;"), "account search is visible by default");
assert.ok(mainSource.includes('t("账号")'), "account column title is 账号");
assert.ok(!mainSource.includes("desktopStageDeck") && !mainSource.includes("renderMatrixConsoleHtml") && !mainSource.includes("renderAccountCockpitHtml"), "matrix landing / cockpit wiring removed");
assert.ok(!mainSource.includes("stage-matrix-btn") && !mainSource.includes("alma-matrix-strip"), "matrix entry points removed from desktop shell");
assert.ok(mainSource.includes('t("需重新登录")'), "logged-out rows keep artifact-style red sub-line");

// 4. 侧栏 rail：4 个模式 + 设置，矩阵按钮已移除
assert.ok(!sidebarSource.includes("alma-matrix-btn") && !sidebarSource.includes("ICON_MATRIX_RAIL"));
assert.ok(sidebarSource.includes('id="alma-rail-settings-btn"'));
for (const id of ["chats", "groups", "pools", "notes"]) {
  assert.ok(sidebarSource.includes(`{ id: "${id}",`), `MODE_TABS must keep ${id}`);
}
assert.ok(sidebarSource.includes('{ id: "chats", label: "账号"') && sidebarSource.includes('{ id: "pools", label: "线路"'));

// 5. 线路页：节点行与折叠的账号节点配置
for (const needle of [
  "路由代理池",
  "Mihomo 主 · Xray 兼容 · 不修改系统代理",
  "muse-node-list",
  "muse-node-row",
  "muse-pool-status",
  '<details class="wx-pool-account-routing-section">',
  "同出口 {0}",
  "测速",
]) {
  assert.ok(poolsSource.includes(needle), `pools panel must include ${needle}`);
}

// 6. 账号抽屉：方案式头部（头像 + 备注名 + 状态）与暖色样式依赖
assert.ok(drawerSource.includes('muse-drawer-avatar" style="background:'), "drawer avatar uses account color");
assert.ok(drawerSource.includes('class="muse-drawer-title">${escapeHtml(currentAcc.alias'), "drawer title shows account alias");
assert.ok(drawerSource.includes("账号设置") && drawerSource.includes("accAuthLabel(currentAcc)"));
for (const mode of ['pool', 'manual', 'system']) {
  assert.ok(drawerSource.includes(`proxyModeCard("${mode}"`), `drawer must offer ${mode} proxy mode`);
}
assert.ok(drawerSource.includes("env-detect-btn") && drawerSource.includes("env-reset-fingerprint-btn"));

// 7. 新增文案英文映射
for (const key of [
  "搜索名称或标签",
  "Mihomo 主 · Xray 兼容 · 不修改系统代理",
  "运行中",
  "{0} 节点",
  "测速",
  "展开为每个账号指定代理池节点 / 独立代理 / 直连",
]) {
  assert.ok(enSource.includes(JSON.stringify(key)), `en.ts must map ${key}`);
}

console.log("Muse Paper palette, rail/account column, full-page pools, account drawer and cleanup checks passed.");
