// Run with node scripts/test-account-switch.mjs. Only synthetic, in-memory fixtures.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "vite";

async function loadModule(entry) {
  const [bundle] = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const source = Buffer.from(bundle.output[0].code).toString("base64");
  return import(`data:text/javascript;base64,${source}`);
}

globalThis.document = { documentElement: {} };
const { restoreSwitchHistory, reconcileHistory, applyChatStreamDelta, isCurrentStreamDelta } = await loadModule("src/utils/accountSwitch.ts");
const { getChatActivity, sidebarAccountName } = await loadModule("src/utils/accountHelpers.ts");
const museOwner = { providerId: "muse", agentName: "山雀", alias: "工作主号" };
assert.equal(sidebarAccountName(museOwner), "山雀");
assert.equal(museOwner.alias, "工作主号", "the note is still stored and searchable");
assert.equal(sidebarAccountName({ ...museOwner, agentName: null }), "工作主号");
assert.equal(sidebarAccountName({ ...museOwner, agentName: "(1) 聊天" }), "工作主号");
assert.equal(sidebarAccountName({ ...museOwner, agentName: "（12）聊天" }), "工作主号");
assert.equal(sidebarAccountName({ ...museOwner, agentName: "  晚星 " }), "晚星");
assert.equal(sidebarAccountName({ ...museOwner, alias: "山雀" }), "山雀");
assert.equal(sidebarAccountName({ ...museOwner, alias: "old@example.test" }), "山雀");
assert.equal(sidebarAccountName({ ...museOwner, alias: "工作 @ 华东.主号" }), "山雀");
assert.equal(sidebarAccountName({ ...museOwner, alias: "资料姓名", autoAlias: true }), "山雀");
assert.equal(sidebarAccountName({ ...museOwner, providerId: "hark" }), "工作主号");
const versions = { groupChatsVersion: "7", cueDirectChatsVersion: "8" };
const current = {
  ...versions,
  activeAccount: { providerId: "muse", uuid: "one" },
  groupChats: [{ id: "team", messages: [] }],
  cueDirectChats: [{ accountUuid: "one", messages: [], archivedTopics: [{ id: "topic" }] }],
};
const reply = { ...versions, activeAccount: { providerId: "muse", uuid: "two" } };
const switched = restoreSwitchHistory(reply, current);
assert.equal(switched.activeAccount.uuid, "two");
assert.equal(switched.groupChats, current.groupChats);
assert.equal(switched.cueDirectChats, current.cueDirectChats);
assert.equal(current.activeAccount.uuid, "one");

// Non-navigation commands can resolve after a newer event. Histories advance independently.
const commandResult = reconcileHistory({
  ...current, notice: "saved", groupChatsVersion: "6", groupChats: [],
  cueDirectChatsVersion: "9", cueDirectChats: [],
}, current);
assert.equal(commandResult.notice, "saved");
assert.equal(commandResult.groupChats, current.groupChats);
assert.equal(commandResult.groupChatsVersion, "7");
assert.deepEqual(commandResult.cueDirectChats, []);
assert.equal(commandResult.cueDirectChatsVersion, "9");

// Concurrent updates, local stream text and a missing cache all require a fresh full snapshot.
assert.equal(restoreSwitchHistory(reply, null), null);
assert.equal(restoreSwitchHistory(reply, { ...current, groupChatsVersion: "9" }), null);
assert.equal(restoreSwitchHistory(reply, { ...current, groupChats: undefined }), null);
assert.equal(restoreSwitchHistory(reply, { ...current, cueDirectChatsVersion: undefined }), null);
assert.equal(restoreSwitchHistory(reply, { ...current, cueDirectChats: undefined }), null);
const cleared = restoreSwitchHistory({ ...reply, groupChats: [], groupChatsVersion: "10" }, current);
assert.deepEqual(cleared.groupChats, []);
assert.equal(cleared.cueDirectChats, current.cueDirectChats);
const legacy = { activeAccount: reply.activeAccount, groupChats: [], cueDirectChats: [] };
assert.deepEqual(restoreSwitchHistory(legacy, current), legacy);

// The same guard is needed for a full switch reply and a late get_manager_state fallback.
for (const kind of ["direct", "group"]) {
  const field = kind === "direct" ? "cueDirectChats" : "groupChats";
  const version = field + "Version";
  const make = (v, content, status) => ({
    ...current, [version]: v,
    [field]: [{ ...current[field][0], messages: [{ id: "msg", content, status }] }],
  });
  const stale = { ...make("9", "partial", "streaming"), activeAccount: reply.activeAccount };
  const done = make("10", "complete", "done");
  const restored = restoreSwitchHistory(stale, done);
  assert.equal(restored.activeAccount.uuid, "two");
  assert.equal(restored[field], done[field]);
  assert.equal(restored[version], "10");
  assert.equal(getChatActivity(restored[field][0].messages).pending, undefined);
  const delta = { kind, providerId: "cue", accountUuid: "one", groupId: "team", msgId: "msg",
    content: "second chunk", historyVersion: "11" };
  const streaming = make("8", "first chunk", "streaming");
  assert.equal(applyChatStreamDelta(streaming, delta), true);
  const recovered = restoreSwitchHistory(stale, streaming);
  assert.equal(recovered[field][0].messages[0].content, "second chunk");
  assert.equal(isCurrentStreamDelta(recovered, delta), true);
  assert.equal(applyChatStreamDelta(recovered, { ...delta, historyVersion: "10", content: "late" }), false);
  const final = restoreSwitchHistory(make("12", "complete", "done"), recovered);
  assert.equal(isCurrentStreamDelta(final, delta), false);
  assert.equal(applyChatStreamDelta(final, delta), false);
  assert.equal(final[field][0].messages[0].content, "complete");
  const empty = restoreSwitchHistory({ ...stale, [version]: "13", [field]: [] }, final);
  assert.deepEqual(empty[field], []);
  const big = make("9007199254740993", "complete", "done");
  assert.equal(restoreSwitchHistory({ ...stale, [version]: "9007199254740992" }, big)[field], big[field]);
}

const messages = [
  { id: "a", status: "needs_auth" },
  { id: "b", status: "queued" },
  { id: "c", status: "streaming" },
];
const activity = getChatActivity(messages);
assert.equal(activity.needsAuth, true);
assert.equal(activity.pending.id, "c");
messages[2].content = "stream delta";
assert.equal(getChatActivity(messages), activity);
const completed = messages.map((m) => ({ ...m, status: "done" }));
assert.equal(getChatActivity(completed).pending, undefined);
assert.equal(getChatActivity(completed).needsAuth, false);
console.log("Account switch history, interleaved updates and message status checks passed.");

// The initial mobile row and later account updates share one quota ring and caption.
const quota = await loadModule("src/utils/quota.ts");
const account = {
  providerId: "muse", uuid: "one", authState: "authenticated", quotaPercent: 99,
  quotaDetail: { planLabel: "免费版", planValue: "已用 3%", planUsedPercent: 3,
    planSubtext: "周限额重置时间：12月15日", extraUsedPercent: null },
};
function mobileQuotaRow(acc) {
  const presence = quota.resolveAccountPresence({ accountErrors: [] }, acc);
  const summary = quota.buildSidebarQuotaSummary(acc, presence, quota.resolveQuotaState(acc));
  const caption = quota.renderMobileQuotaCaption(summary, true, false);
  assert.doesNotMatch(caption, /wx-quota-orb/);
  return quota.renderQuotaOrb(acc, summary, "row") + caption;
}
const row = mobileQuotaRow(account);
assert.match(row, /wx-quota-ring-val">97%</);
assert.match(row, /wx-quota-reset">[^<]*15/);
assert.doesNotMatch(row, /99%|wx-quota-text/);
assert.equal(mobileQuotaRow({ ...account, authState: "logged_out" }), "");
const weekly = mobileQuotaRow({ ...account, quotaDetail: {
  ...account.quotaDetail, extraLabel: "周限额", extraUsedPercent: 88,
} });
assert.match(weekly, /wx-quota-ring-val">12%</);
assert.match(weekly, /wx-quota-text">[^<]*97%[^<]*12%/);
const unmeasured = mobileQuotaRow({ ...account, quotaDetail: {
  ...account.quotaDetail, planUsedPercent: 100, extraLabel: "额外额度",
} });
assert.match(unmeasured, /wx-quota-ring-val">—</);
for (const used of [0, 84, 85, 90, 99, 100]) {
  const extra = { ...account, quotaDetail: {
    ...account.quotaDetail, planUsedPercent: 100, planValue: "已使用 100%",
    extraLabel: "额外额度", extraValue: "已使用 " + used + "%", extraUsedPercent: used,
  } };
  const presence = quota.resolveAccountPresence({ accountErrors: [] }, extra);
  const summary = quota.buildSidebarQuotaSummary(extra, presence, quota.resolveQuotaState(extra));
  assert.equal(summary.remainingPct, 100 - used);
  assert.equal(summary.tone, used === 100 ? "limited" : used >= 85 ? "low" : "extra");
  if (used < 100) {
    assert.match(summary.wideText, /额外/);
    const panel = quota.renderQuotaDetailPanel(extra.quotaDetail, quota.resolveQuotaState(extra));
    assert.ok(panel.includes("余 " + (100 - used) + "%"));
    assert.match(panel, /quota-extra-pill [^>]+>[^<]*100% · [^<]+</);
  }
}
const withQuota = (uuid, quotaPercent) => ({ ...account, uuid, quotaPercent, quotaDetail: null });
const ranked = { accounts: [
  withQuota("a", 10), withQuota("b", 75), withQuota("c", 98),
  { ...withQuota("d", 99), authState: "logged_out" }, withQuota("e", 96),
], accountErrors: [{ providerId: "muse", uuid: "e", message: "offline" }] };
assert.equal(quota.findBestAvailableAccount(ranked, "muse", "c")?.uuid, "b");
assert.equal(quota.findBestAvailableAccount(ranked, "muse")?.uuid, "c");
assert.equal(quota.findBestAvailableAccount(ranked, "dot"), null);
console.log("Mobile quota ring, reset caption and smart switch checks passed.");

// Alma 单统一侧栏：更新红点 / 主题插件钩子 / 更多弹层常驻 DOM / 三根节点壳层结构 / 竖向按行主导航 / 平台筛选下拉。
const { renderAlmaSidebar, renderAlmaStageCluster } = await loadModule("src/views/almaSidebar.ts");
const { renderGroupsPanel } = await loadModule("src/views/groupsPanel.ts");
const { ICON_CHAT_BUBBLE, ICON_SIDEBAR_TOGGLE } = await loadModule("src/constants/ui.ts");
const sidebarState = { accounts: [], providers: [], groupChats: [], platform: "macos", settings: {} };
const rail = (hasUpdate, extra = {}) => renderAlmaSidebar({
  state: sidebarState, themeMode: "light", themeLabelText: "Light", themeIconSvg: "", hasUpdate, latestVersion: "1.2.3",
  ...extra,
});
assert.doesNotMatch(rail(false), /update-dot/);
// 收纳进底栏「更多」弹层后，更新项仍保留 has-update 与版本提示，且红点为 update-dot。
assert.match(rail(true), /id="check-update-btn"[^>]*has-update[^>]*1\.2\.3[^>]*>[\s\S]*?<i class="update-dot" aria-hidden="true">/);
const closedMenu = rail(false);
assert.match(closedMenu, /<aside class="alma-sidebar middle-column wx-middle-col " aria-label="/);
assert.match(closedMenu, /<div id="alma-sidebar-resizer" class="wx-col-resizer alma-sidebar-resizer"/);
assert.doesNotMatch(closedMenu, /class="wx-rail"|id="wx-rail-resizer"|wx-sidebar-edge-dock/);
assert.match(closedMenu, /id="alma-more-menu-btn"[^>]*aria-expanded="false"/);
assert.doesNotMatch(closedMenu, /id="alma-platform-filter-menu"|id="desktop-quick-backdrop"|alma-more-dot/, "closed popovers stay unmounted and the more button shows no dot");
assert.match(closedMenu, /<div id="alma-more-popover" class="alma-more-popover" role="menu" aria-label="[^"]*" hidden>/);
// 主导航：竖向按行列表（<nav class="alma-sb-modes alma-sb-nav">），4 个分区全部带 15px 单色图标，工作台用对话气泡而非收起侧栏图标。
assert.match(closedMenu, /<nav class="alma-sb-modes alma-sb-nav" role="tablist" aria-label="[^"]*">/);
assert.match(closedMenu, /<button class="alma-sb-mode active" data-desktop-tab="chats" role="tab" aria-selected="true" title="[^"]*" type="button">\s*<span class="alma-sb-mode-ico">\s*<svg[\s\S]*?<\/svg>\s*<\/span>\s*<span class="alma-sb-mode-label">[^<]*<\/span>\s*<\/button>/);
assert.equal(closedMenu.match(/<span class="alma-sb-mode-ico">\s*<svg/g)?.length, 4, "every mode row carries an inline icon");
const chatsRow = closedMenu.match(/<button class="alma-sb-mode active" data-desktop-tab="chats"[\s\S]*?<\/button>/)?.[0] ?? "";
assert.ok(chatsRow.includes(ICON_CHAT_BUBBLE), "工作台 row must use the chat bubble icon");
assert.ok(!chatsRow.includes(ICON_SIDEBAR_TOGGLE), "工作台 row must not reuse the collapse-sidebar icon");
// 仅 0 / 1 个筛选项时不渲染平台下拉。
assert.doesNotMatch(closedMenu, /alma-platform-filter/);
// 旧横向芯片条 / 收纳按钮 / 收纳浮层已彻底移除。
assert.doesNotMatch(closedMenu, /alma-provider-strip|alma-sb-chip|wx-rail-apps-picker|wx-rail-apps-popover|wx-chat-filter-bar/);
const openMenu = rail(false, { moreMenuOpen: true, alertCount: 3, sidebarWidth: 256 });
assert.match(openMenu, /<div id="alma-more-popover" class="alma-more-popover" role="menu" aria-label="[^"]*">/);
assert.match(openMenu, /id="open-dashboard-btn" class="alma-more-item" data-alert-count="3"/);
assert.match(openMenu, /id="sync-all-btn" class="alma-more-item"/);
assert.match(openMenu, /id="sync-btn" class="alma-more-item"/);
assert.match(openMenu, /id="skin-toggle-btn"[^>]*data-action="cycle-theme-plugin" data-theme-plugin-current="default"/);
assert.match(openMenu, /id="theme-toggle-btn"[^>]*data-theme-mode="light"/);
assert.equal(openMenu.match(/id="open-dashboard-btn"/g)?.length, 1, "dashboard entry exists exactly once");
assert.deepEqual(openMenu.match(/data-desktop-tab="(chats|groups|pools|notes)"/g), ['data-desktop-tab="chats"', 'data-desktop-tab="groups"', 'data-desktop-tab="pools"', 'data-desktop-tab="notes"']);
assert.match(openMenu, /id="desktop-search-input" class="wx-search-input"/);
const filterPills = [
  { id: "all", label: "全部", hasUnread: false, hasAlert: false, count: 5 },
  { id: "group", label: "群聊", hasUnread: true, hasAlert: false, count: 1 },
  { id: "muse", label: "Muse", hasUnread: true, hasAlert: false, count: 3, iconHtml: "<img src=\"/logos/muse.png\">" },
  { id: "hark", label: "Hark <x>", hasUnread: false, hasAlert: true, count: 1, iconHtml: "<img src=\"/logos/hark.png\">" },
];
const collapsed = rail(false, { sidebarVisible: false, searchQuery: "<x>", filterPills, activeFilterId: "muse" });
// 折叠态 aside 携带 inert（syncSidebarInertDom 负责运行时同步），保证内部按钮不可被 Tab 聚焦。
assert.match(collapsed, /<aside class="alma-sidebar middle-column wx-middle-col is-collapsed" inert aria-label="/);
assert.match(collapsed, /id="desktop-search-clear"/);
assert.match(collapsed, /value="&lt;x&gt;"/);
// 查询词非空时搜索框视作展开：开关 active + aria-expanded=true + 搜索框不 hidden。
assert.match(collapsed, /<button id="alma-search-toggle-btn" class="alma-icon-btn alma-sb-search-toggle active" type="button" aria-expanded="true" aria-controls="alma-sb-search-bar"/);
assert.match(collapsed, /<div id="alma-sb-search-bar" class="alma-sb-search">/);
// 列表顶栏：标题 + 轻数字（listCount>0 时）| 平台筛选轻触发器 + 搜索开关；搜索框默认 hidden；无计数时不渲染数字。
assert.match(closedMenu, /<div class="alma-sb-list-head">\s*<div class="alma-sb-list-head-left">\s*<span class="alma-sb-list-title">[^<]*<\/span>\s*<\/div>\s*<div class="alma-sb-list-tools">/);
assert.match(closedMenu, /<button id="alma-search-toggle-btn" class="alma-icon-btn alma-sb-search-toggle " type="button" aria-expanded="false" aria-controls="alma-sb-search-bar"/);
assert.match(closedMenu, /<div id="alma-sb-search-bar" class="alma-sb-search" hidden>/);
const counted = rail(false, { listCount: 7, desktopTab: "pools" });
assert.match(counted, /<span class="alma-sb-list-title">[^<]*<\/span><span class="alma-sb-list-count">7<\/span>/);
const expandedSearch = rail(false, { searchExpanded: true });
assert.match(expandedSearch, /class="alma-icon-btn alma-sb-search-toggle active"[^>]*aria-expanded="true"/);
assert.match(expandedSearch, /<div id="alma-sb-search-bar" class="alma-sb-search">/);
// 「继续上次」轻入口插在搜索框之后、快捷新建 / 主滚动列表之上（可信 HTML 原样透传）。
const withResume = rail(false, { resumeBannerHtml: '<div class="alma-resume-strip"><button type="button" data-resume-last-provider="muse">R</button></div>' });
assert.match(withResume, /<div id="alma-sb-search-bar"[\s\S]*?<\/div>\s*<div class="alma-resume-strip">[\s\S]*?<\/div>\s*<div class="wx-list-scroll account-list alma-sb-scroll">/);
// 平台筛选下拉（默认收起）：触发器展示当前平台 14px 图标 + 名称 + 数量 + 下箭头，菜单用 hidden 属性显隐。
assert.match(collapsed, /<div class="alma-platform-filter">\s*<button id="alma-platform-filter-btn" class="alma-platform-select-btn " type="button" aria-haspopup="listbox" aria-expanded="false"/);
assert.match(collapsed, /<span class="alma-platform-ico"><img src="\/logos\/muse.png"><\/span>\s*<span class="alma-platform-select-label">Muse<\/span>\s*<span class="alma-platform-count">3<\/span>\s*<svg class="alma-platform-chevron"/);
assert.match(collapsed, /<div id="alma-platform-filter-menu" class="alma-platform-menu" role="listbox" aria-label="[^"]*" hidden>/);
assert.match(collapsed, /data-chat-filter="muse" role="option" aria-selected="true" title="Muse"/);
assert.match(collapsed, /data-chat-filter="all" role="option" aria-selected="false" title="全部"/);
const closedMenuHtml = collapsed.match(/<div id="alma-platform-filter-menu"[\s\S]*?<\/div>\s*<\/div>/)?.[0] ?? "";
assert.ok(closedMenuHtml.includes("hidden"), "closed platform menu stays mounted with the hidden attribute");
assert.doesNotMatch(closedMenuHtml, /role="tab"/, "platform options are listbox options, not the old tab chips");
// 选中态：仅当前平台带 active + 勾选图标；未读 / 告警微点位于名称之后，不覆盖文字；数量为真实 count。
assert.equal(collapsed.match(/class="alma-platform-opt active"/g)?.length, 1);
const museOpt = collapsed.match(/<button class="alma-platform-opt active" data-chat-filter="muse"[\s\S]*?<\/button>/)?.[0] ?? "";
assert.match(museOpt, /<span class="alma-platform-opt-label">Muse<\/span>/);
assert.match(museOpt, /<span class="alma-platform-count">3<\/span><span class="alma-platform-check" aria-hidden="true"><svg/);
const harkOpt = collapsed.match(/<button class="alma-platform-opt " data-chat-filter="hark"[\s\S]*?<\/button>/)?.[0] ?? "";
assert.match(harkOpt, /<span class="alma-platform-opt-label">Hark &lt;x&gt;<\/span><i class="alma-platform-opt-dot alert" aria-hidden="true"><\/i>/);
assert.match(harkOpt, /<span class="alma-platform-check" aria-hidden="true"><\/span>/, "inactive rows keep an empty check placeholder");
const groupOpt = collapsed.match(/<button class="alma-platform-opt " data-chat-filter="group"[\s\S]*?<\/button>/)?.[0] ?? "";
assert.match(groupOpt, /<i class="alma-platform-opt-dot unread" aria-hidden="true"><\/i>/);
// 展开态：aria-expanded=true + 菜单不再 hidden；「全部平台」用 4 格图标且文案为“全部平台”。
const openedFilter = rail(false, { filterPills, activeFilterId: "all", platformFilterMenuOpen: true });
assert.match(openedFilter, /<button id="alma-platform-filter-btn" class="alma-platform-select-btn open" type="button" aria-haspopup="listbox" aria-expanded="true"/);
assert.match(openedFilter, /<span class="alma-platform-ico"><svg width="14" height="14"[^>]*><rect x="3" y="3"[\s\S]*?<\/svg><\/span>\s*<span class="alma-platform-select-label">全部平台<\/span>\s*<span class="alma-platform-count">5<\/span>/);
assert.match(openedFilter, /<div id="alma-platform-filter-menu" class="alma-platform-menu" role="listbox" aria-label="[^"]*">/);
assert.doesNotMatch(openedFilter, /id="alma-platform-filter-menu"[^>]*hidden/);
assert.equal(openedFilter.match(/data-chat-filter="/g)?.length, 4, "every pill renders exactly one listbox option");
// 非工作台分区不渲染平台下拉。
const poolsTab = rail(false, { desktopTab: "pools", filterPills, activeFilterId: "muse" });
assert.doesNotMatch(poolsTab, /alma-platform-filter/);
// 下拉菜单必须完全留在侧栏宽度内，不得用内联 left / 像素偏移越界到右侧原生子 WebView 矩形。
assert.doesNotMatch(collapsed + openedFilter, /style="left:\d+px"/, "sidebar markup must not compute pixel offsets from sidebarWidth");
assert.doesNotMatch(collapsed, /<x>/);
assert.doesNotMatch(collapsed + openedFilter, /alma-provider-strip|alma-sb-chip|wx-rail-apps-picker|wx-rail-apps-popover/);
const cluster = renderAlmaStageCluster(true);
assert.match(cluster, /⌘K/);
// 折叠态侧栏（is-collapsed 但仍在 DOM）保留了原 3 个 ID，顶栏图标簇必须使用独立 ID，否则重复 ID 会让 querySelector 漏绑。
assert.match(cluster, /id="alma-stage-expand-btn"[^>]*data-alma-action="toggle-sidebar"/);
assert.match(cluster, /id="alma-stage-cmd-btn"[^>]*data-alma-action="open-cmd-palette"/);
assert.match(cluster, /id="alma-stage-plus-btn"[^>]*data-alma-action="toggle-quick-plus"/);
for (const dup of ["wx-sidebar-collapse-btn", "desktop-cmd-palette-btn", "desktop-quick-plus-btn"]) {
  assert.ok(!cluster.includes(`id="${dup}"`), `stage cluster must not reuse #${dup}`);
}
// 侧栏内三按钮同样携带 data-alma-action，供 main.ts 以 querySelectorAll 全量绑定。
assert.match(closedMenu, /id="wx-sidebar-collapse-btn"[^>]*data-alma-action="toggle-sidebar"/);
assert.match(closedMenu, /id="desktop-cmd-palette-btn"[^>]*data-alma-action="open-cmd-palette"/);
assert.match(closedMenu, /id="desktop-quick-plus-btn"[^>]*data-alma-action="toggle-quick-plus"/);
// 折叠态真实 DOM = 折叠侧栏 + 顶栏簇：六个 ID 各只出现一次。
const collapsedDom = collapsed + cluster;
for (const id of ["wx-sidebar-collapse-btn", "desktop-cmd-palette-btn", "desktop-quick-plus-btn", "alma-stage-expand-btn", "alma-stage-cmd-btn", "alma-stage-plus-btn"]) {
  assert.equal(collapsedDom.split(`id="${id}"`).length - 1, 1, `#${id} must be unique in the collapsed shell`);
}
// B2：「+ 新建」菜单只能渲染一份——展开态在侧栏内，折叠态在舞台内（含 WebView 舞台），且折叠态需抬升 manager 视图。
{
  const mainSource = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.ok(
    mainSource.includes('quickMenuHtml: desktopSidebarLayout.sidebarVisible ? renderDesktopQuickMenu(state) : ""'),
    "collapsed sidebar must pass an empty quick menu (no duplicate #desktop-quick-backdrop)"
  );
  assert.ok(
    mainSource.includes('const stageQuickMenuHtml = sidebarCollapsed ? renderDesktopQuickMenu(state) : "";'),
    "stage quick menu must be shared by both stage branches"
  );
  assert.equal(
    mainSource.split("${stageQuickMenuHtml}").length - 1,
    2,
    "stage quick menu must render in both the WebView and non-WebView stage branches"
  );
  assert.ok(mainSource.includes("if (needRaise && !desktopQuickMenuModalElevated)"), "collapsed quick menu must elevate manager view");
  assert.ok(mainSource.includes('void invoke("set_modal_active", { active: false })'), "elevation must be released on close");
  assert.ok(mainSource.includes("function setDesktopQuickMenuOpen(next: boolean): Promise<void>"), "quick menu must go through the shared helper");
  assert.ok(
    mainSource.includes('!target?.closest("#desktop-quick-plus-btn, #alma-stage-plus-btn")'),
    "outside-click close must cover the collapsed stage button"
  );
  // 平台筛选下拉：main.ts 必须用 almaPlatformFilterOpen 驱动开关、选项点击自动收起、外部点击 / Escape / 切换分区 / 折叠侧栏 / 打开弹窗统一关闭，且旧收纳死代码已清理。
  assert.ok(mainSource.includes("let almaPlatformFilterOpen = false;"), "platform filter open state must exist");
  assert.ok(mainSource.includes("platformFilterMenuOpen: almaPlatformFilterOpen,"), "sidebar must receive the open state");
  assert.ok(mainSource.includes('platformFilterBtn?.addEventListener("click"'), "trigger button must toggle the menu");
  assert.ok(mainSource.includes("const pills = buildAlmaPlatformFilterOptions(state);"), "desktop sidebar must use the full platform list, not the pinned subset");
  // 「全部」count 口径：仅启用平台的账号 + 群聊 + API/CLI 成员，与 renderDesktopChatsTab 的展示规则一致且恒等于各分项之和。
  assert.ok(
    mainSource.includes("const enabledAccountCount = state.accounts.filter((a) => enabledIds.has(a.providerId)).length;"),
    "「全部」count must only count accounts whose provider is enabled"
  );
  assert.ok(
    mainSource.includes("count: enabledAccountCount + state.groupChats.length + exts.length,"),
    "「全部」count must be enabled-provider accounts + groups + external agents"
  );
  assert.ok(!mainSource.includes("count: state.accounts.length + state.groupChats.length,"), "「全部」count must neither count disabled-provider accounts nor skip external agents");
  assert.ok(mainSource.includes('!target?.closest("#alma-platform-filter-menu") &&'), "outside-click close must ignore clicks inside the menu");
  assert.ok(mainSource.includes('!target?.closest("#alma-platform-filter-btn")'), "outside-click close must ignore the trigger button");
  assert.ok(mainSource.includes("if (ev.key === \"Escape\" && modal.kind === \"none\" && almaPlatformFilterOpen) {"), "Escape must close the platform menu");
  const popoversHelper = mainSource.match(/function closeSidebarPopoversExcept\(keep: "platform-filter" \| "more" \| "quick-plus"\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  const platformOpenFn = mainSource.match(/function setAlmaPlatformFilterOpen\(next: boolean, focusTarget: PlatformFilterFocusTarget = "active"\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(popoversHelper, "mutual-exclusion helper must exist");
  // P1：点击「工作台」不再重置为「全部平台」，无论重复点击还是从其他分区切回都保留 chatPlatformFilter 及其持久化值。
  const tabHandler = mainSource.match(/const desktopTabBtn = target\.closest<HTMLElement>\("\[data-desktop-tab\]"\);[\s\S]*?\n    \}/)?.[0] ?? "";
  assert.ok(tabHandler.includes('desktopTabBtn.dataset.desktopTab as DesktopTab | undefined'), "data-desktop-tab handler must exist");
  assert.ok(!tabHandler.includes('setChatPlatformFilter("all")'), "clicking 工作台 must not reset the platform filter to all");
  // P1：折叠侧栏 inert 同步——applyDesktopSidebarDom 与 animateDesktopSidebarToggle 都调用 syncSidebarInertDom。
  const applySidebarDomFn = mainSource.match(/function applyDesktopSidebarDom\(animate = false\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(applySidebarDomFn, "applyDesktopSidebarDom must exist");
  assert.ok(applySidebarDomFn.includes("syncSidebarInertDom(shell, visible);"), "applyDesktopSidebarDom must sync the sidebar inert attribute");
  const sidebarToggleFn = mainSource.match(/function animateDesktopSidebarToggle\(targetVisible: boolean, onDone\?: \(\) => void\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(sidebarToggleFn, "animateDesktopSidebarToggle must exist");
  assert.ok(sidebarToggleFn.includes("syncSidebarInertDom(shell, targetVisible);"), "sidebar toggle animation must sync inert immediately");
  assert.ok(sidebarToggleFn.includes('if (!targetVisible) closeSidebarPopoversExcept("quick-plus");'), "collapsing the sidebar must close the platform filter and the more popover");
  // 局部弹层同步守卫：开关函数优先走 sync* 局部 DOM 同步，命中则不再 rerenderPreservingScroll（整壳 innerHTML 替换会丢焦点）。
  const setMoreOpenFn = mainSource.match(/function setAlmaMoreMenuOpen\(next: boolean, focusTarget: MorePopoverFocusTarget = "first"\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(setMoreOpenFn, "more popover must have a dedicated setter");
  assert.match(setMoreOpenFn, /if \(next\) closeSidebarPopoversExcept\("more"\);/, "opening the more popover must close the other two popovers (closing must not)");
  assert.match(setMoreOpenFn, /if \(shell && syncMorePopoverDom\(shell, next, focusTarget\)\) return;\s*rerenderPreservingScroll\(\);/, "more popover must sync DOM locally and only fall back to a full re-render when the DOM is missing");
  assert.ok(popoversHelper.includes('if (keep !== "platform-filter") syncPlatformFilterPopoverDom(shell, false, "none");'), "helper must locally hide the platform filter menu");
  assert.ok(popoversHelper.includes('if (keep !== "more") syncMorePopoverDom(shell, false, "none");'), "helper must locally hide the more popover");
  assert.ok(popoversHelper.includes("removeDesktopQuickMenuDom(shell);"), "helper must remove the quick menu DOM instead of re-rendering");
  const moreBtnHandler = mainSource.match(/document\.querySelector(?:<HTMLElement>)?\("#alma-more-menu-btn"\)\?\.addEventListener\("click", \(ev\) => \{[\s\S]*?\n  \}\);/)?.[0] ?? "";
  assert.ok(moreBtnHandler.includes("setAlmaMoreMenuOpen(!almaMoreMenuOpen"), "more button must go through the shared setter");
  assert.ok(!moreBtnHandler.includes("rerenderPreservingScroll()"), "more button must not force a full re-render");
  // render()：区域对比用 stripVolatileSidebarMarkup 归一化弹层 / 搜索框开闭态；三条 Fast Path 命中时以 "none" 重新对齐 DOM。
  assert.ok(
    mainSource.includes("stripVolatileSidebarMarkup(lastDesktopRegions.sidebar) === stripVolatileSidebarMarkup(sidebarHtml)"),
    "sidebar comparison must ignore locally synced popover state"
  );
  const renderFn = mainSource.match(/function render\(\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(renderFn, "render must exist");
  assert.ok(renderFn.includes("sidebarUnchanged &&"), "core comparison must use the normalized sidebar result");
  assert.ok(!renderFn.includes("lastDesktopRegions.sidebar === sidebarHtml &&"), "raw sidebar equality must no longer be the core comparison");
  assert.ok((renderFn.match(/resyncSidebarLocalDom\(\);/g) ?? []).length >= 3, "every fast path must re-align the sidebar popover / search / inert DOM");
  const resyncFn = mainSource.match(/function resyncSidebarLocalDom\(\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  for (const call of ["syncPlatformFilterPopoverDom(shell, almaPlatformFilterOpen, \"none\")", "syncMorePopoverDom(shell, almaMoreMenuOpen, \"none\")", "syncSidebarSearchBarDom(shell, isAlmaSearchExpanded(), \"none\")", "syncSidebarInertDom(shell, desktopSidebarLayout.sidebarVisible)"]) {
    assert.ok(resyncFn.includes(call), `fast-path resync must call ${call}`);
  }
  // 键盘焦点闭环：触发器方向键打开、菜单内循环、Escape 归还触发器、Tab 收起；搜索框 Escape 清空并归还开关。
  assert.ok(mainSource.includes('platformFilterBtn?.addEventListener("keydown"'), "platform trigger must handle ArrowDown / ArrowUp");
  assert.ok(mainSource.includes('document.querySelector<HTMLElement>("#alma-more-menu-btn")?.addEventListener("keydown"'), "more trigger must handle ArrowDown / ArrowUp");
  assert.ok(mainSource.includes("handlePopoverMenuKeydown(ev, ev.currentTarget as HTMLElement, PLATFORM_FILTER_OPTION_SELECTOR"), "platform menu must use the shared keyboard loop");
  assert.ok(mainSource.includes("handlePopoverMenuKeydown(ev, ev.currentTarget as HTMLElement, MORE_MENU_ITEM_SELECTOR"), "more popover must use the shared keyboard loop");
  assert.ok(mainSource.includes('setAlmaPlatformFilterOpen(false, "trigger")'), "Escape must return focus to the platform trigger");
  assert.ok(mainSource.includes('setAlmaMoreMenuOpen(false, "trigger")'), "Escape must return focus to the more trigger");
  assert.ok(mainSource.includes('document.querySelector("#alma-search-toggle-btn")?.addEventListener("click"'), "search toggle must be bound");
  assert.ok(mainSource.includes('syncSidebarSearchBarDom(shell, true, "input")'), "expanding search must focus the input through local DOM sync");
  const collapseSearchFn = mainSource.match(/function collapseSidebarSearch\(focusTarget: "trigger" \| "none" = "trigger"\): void \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(collapseSearchFn, "search collapse helper must exist");
  assert.ok(collapseSearchFn.includes('desktopSearchQuery = "";'), "collapsing search must clear the query so no hidden filter state remains");
  assert.ok(mainSource.includes('desktopSearchInput?.addEventListener("keydown"'), "search input must handle Escape");
  // 侧栏三弹层互斥：平台筛选下拉 / 底栏「更多」/ 顶栏「+ 新建」同一时刻只保留一个（三个触发器都 stopPropagation，外部点击关闭看不到彼此）。
  assert.ok(popoversHelper.includes('if (keep !== "platform-filter") almaPlatformFilterOpen = false;'), "helper must close the platform filter for the other two popovers");
  assert.ok(popoversHelper.includes('if (keep !== "more") almaMoreMenuOpen = false;'), "helper must close the more menu for the other two popovers");
  assert.ok(popoversHelper.includes('if (keep !== "quick-plus") closeDesktopQuickMenuState();'), "helper must close (and un-elevate) the quick menu for the other two popovers");
  assert.match(platformOpenFn, /if \(next && !almaPlatformFilterOpen\) closeSidebarPopoversExcept\("platform-filter"\);/, "opening the platform filter must close the other two popovers (closing must not touch them)");
  assert.match(platformOpenFn, /if \(shell && syncPlatformFilterPopoverDom\(shell, next, focusTarget\)\) return;\s*rerenderPreservingScroll\(\);/, "platform filter must sync DOM locally and only fall back to a full re-render when the DOM is missing");
  const quickOpenFn = mainSource.match(/async function setDesktopQuickMenuOpen\(next: boolean\): Promise<void> \{[\s\S]*?\n\}/)?.[0] ?? "";
  const quickCloseIdx = quickOpenFn.indexOf('closeSidebarPopoversExcept("quick-plus");');
  const quickOpenIdx = quickOpenFn.indexOf("desktopQuickMenuOpen = true;");
  assert.ok(quickCloseIdx >= 0 && quickOpenIdx >= 0, "opening the quick menu must close the other two popovers");
  assert.ok(quickCloseIdx < quickOpenIdx, "quick menu must close the others before flagging itself open");
  // 三者的外部点击关闭判定仍各自独立，不能被互斥改动误删。
  assert.ok(mainSource.includes('!target?.closest("#alma-more-popover") &&'), "more menu outside-click guard must stay");
  assert.ok(mainSource.includes('!target?.closest(".wx-plus-menu") &&'), "quick menu outside-click guard must stay");
  for (const dead of ["railAppsPickerOpen", "setRailAppsPickerOpen", "#wx-rail-apps-picker-btn", "#wx-rail-pin-used-btn", "#wx-rail-pin-all-btn", "getPinnedRailProviders", "savePinnedRailProviders", "data-rail-pin-toggle", "data-rail-picker-jump"]) {
    assert.ok(!mainSource.includes(dead), `main.ts must drop legacy rail picker code: ${dead}`);
  }
  assert.ok(mainSource.includes(".wx-chat-filter-bar"), "mobile filter bar scroll restore must stay intact");
  const sidebarSource = readFileSync(new URL("../src/views/almaSidebar.ts", import.meta.url), "utf8");
  assert.doesNotMatch(sidebarSource, /alma-provider-strip|alma-sb-chip|wx-rail-apps-picker|wx-rail-apps-popover|id="wx-rail-pin/, "sidebar view must not render the legacy strip or picker");
  assert.doesNotMatch(sidebarSource, /style="left:\d+px"/, "platform menu must not carry an inline pixel offset");
  assert.ok(sidebarSource.includes("icon: ICON_CHAT_BUBBLE"), "工作台 mode must use the chat bubble icon");
}
const groups = renderGroupsPanel({ state: sidebarState, query: "", viewMode: "groups" });
assert.match(groups, /data-desktop-quick-action="create-group"/);
assert.doesNotMatch(groups, /id="open-dashboard-btn"/, "groups tab must not duplicate the footer dashboard entry");
const oneGroup = { id: "g1", name: "Team <A>", members: [], messages: [], createdAtMs: 1 };
const groupRows = renderGroupsPanel({ state: { ...sidebarState, groupChats: [oneGroup], activeGroupId: "g1" }, query: "", viewMode: "groups" });
assert.match(groupRows, /wx-chat-row alma-sb-row wx-group-list-row active" data-select-group-id="g1"/);
assert.match(groupRows, /data-edit-group-id="g1"[\s\S]*data-delete-group-id="g1"/);
assert.match(groupRows, /Team &lt;A&gt;/);
assert.doesNotMatch(groupRows, /Team <A>/);
console.log("Alma sidebar structure, more-menu hooks and update badge checks passed.");

const { renderBuiltinBrowserSidePane, renderMuseTabActivities } = await loadModule("src/views/builtinBrowserPane.ts");
const accounts = ["one", "two", "three"].map((uuid) => ({
  uuid, alias: uuid, providerId: "muse", authState: "authenticated",
}));
function renderPlugin(active, overrides = {}) {
  return renderBuiltinBrowserSidePane({
    state: { accounts, activeAccount: accounts[active], settings: {} },
    tabs: [], activeTabId: "", widthPct: 50, urlInput: "", title: "", statusText: "",
    pluginPanelOpen: true, pluginBusy: false, museSharing: false,
    pluginStatus: {
      enabled: true, running: true, connected: true, nativeConnectedUuids: ["one", "two"],
      nativeErrors: { three: "代理隧道不可用" }, lastError: "代理隧道不可用", ...overrides,
    },
  });
}
assert.match(renderPlugin(0), /id="bb-translate-btn"[^>]*aria-pressed="false"[^>]*Google[\s\S]*?id="bb-reload-btn"/);
const offline = renderPlugin(2);
assert.match(offline, /id="bb-muse-share"[^>]*has-error/);
assert.match(offline, /2\/3 在线/);
assert.match(offline, /代理隧道不可用/);
assert.match(offline, /当前账号无法通过代理连接 Muse/);
assert.doesNotMatch(offline, /正在连接…/);
assert.deepEqual(offline.match(/data-bb-reconnect-account="[^"]*"/g), ['data-bb-reconnect-account="three"']);
assert.match(renderPlugin(0), /id="bb-muse-share"[^>]*is-online/);
assert.match(renderPlugin(2, { nativeErrors: {}, lastError: null }), /当前账号 · 连接中/);
const recovered = renderPlugin(2, { nativeConnectedUuids: ["one", "two", "three"], nativeErrors: {}, lastError: null });
assert.match(recovered, /3\/3 在线/);
assert.doesNotMatch(recovered, /data-bb-reconnect-account|has-error|代理隧道/);
console.log("Per-account Muse connection state and retry controls passed.");

const { AccountRouteChecks } = await loadModule("src/utils/routeChecks.ts");
const checks = new AccountRouteChecks();
const clearedKeys = [];
const routed = (node, updatedAt = 1) => ({
  accounts: [{ ...accounts[0], proxyPoolId: "pool", proxyPoolNodeId: node }, accounts[1]],
  proxyPools: [{ id: "pool", subscriptionUpdatedAtMs: updatedAt }],
  activeRoutes: [{ providerId: "muse", uuid: "one", nodeId: node }],
});
const sync = (state) => checks.sync(state, (key) => clearedKeys.push(key));
const first = routed("old");
sync(first);
const oldCheck = checks.begin(first.accounts[0]);
const peer = checks.begin(first.accounts[1]);
sync(routed("old"));
assert.ok(oldCheck() && peer());
const changed = routed("new");
sync(changed);
assert.deepEqual(clearedKeys, ["muse:one"]);
const fresh = checks.begin(changed.accounts[0]);
assert.ok(!oldCheck() && fresh() && peer());
sync(first);
assert.ok(!fresh() && !oldCheck() && peer());
const slow = checks.begin(first.accounts[0]);
const retest = checks.begin(first.accounts[0]);
assert.ok(retest() && !slow());
sync(routed("old", 2));
assert.ok(!retest() && peer());
const beforeDirect = checks.begin(first.accounts[0]);
sync({ accounts: accounts.slice(0, 2), proxyPools: [] });
assert.ok(!beforeDirect() && peer());
sync({ accounts: [] });
assert.ok(!peer());
console.log("Route change, delayed results, direct mode and account removal checks passed.");

const manualPool = {
  ...first,
  proxyPools: [{ id: "pool", updatedAtMs: 1, subscriptionUpdatedAtMs: null }],
};
sync(manualPool);
const beforeEdit = checks.begin(manualPool.accounts[0]);
sync({ ...manualPool, proxyPools: [{ ...manualPool.proxyPools[0], updatedAtMs: 2 }] });
assert.ok(!beforeEdit(), "replacing a pool under the same ID expires the old result");
const active = checks.beginManual(first.accounts[0]);
assert.ok(!checks.canRefresh(first.accounts[0]) && checks.canRefresh(first.accounts[1]));
sync(changed);
assert.ok(!active.isCurrent() && checks.canRefresh(changed.accounts[0]));
const replacement = checks.beginManual(changed.accounts[0]);
active.finish();
assert.ok(replacement.isCurrent() && !checks.canRefresh(changed.accounts[0]));
replacement.finish();
assert.ok(checks.canRefresh(changed.accounts[0]));

const relayed = { ...accounts[0], proxyViaRelay: true };
const viaRelay = (nodeId) => ({
  accounts: [relayed, accounts[1]],
  settings: { relayProxy: { enabled: true, poolId: "r", nodeId } },
});
sync(viaRelay("one"));
const relayCheck = checks.begin(relayed);
const directCheck = checks.begin(accounts[1]);
sync(viaRelay("two"));
assert.ok(!relayCheck() && directCheck());
console.log("Manual retests, in-place pool edits and relay changes passed.");

const now = Date.now();
const observed = { ...account, quotaDetail: { ...account.quotaDetail, observedAtMs: now } };
assert.match(quota.renderQuotaTime(observed), /额度更新于/);
assert.doesNotMatch(mobileQuotaRow(observed), / stale/);
assert.equal(quota.quotaFreshness(now, now + 899_999).stale, false);
assert.equal(quota.quotaFreshness(now, now + 900_000).stale, true);
assert.equal(quota.quotaFreshness(now + 60_000, now).stale, true);
assert.match(quota.renderQuotaTime(account), /缓存额度/);
assert.match(mobileQuotaRow(account), / stale/);
assert.equal(quota.renderQuotaTime({}), "");

const tabs = [{ id: "tab_1" }, { id: "tab_2" }];
const tabActivities = [
  { accountUuid: "one", tabId: "tab_1", action: "read", phase: "confirmed", updatedAtMs: now, sequence: 3 },
  { accountUuid: "two", tabId: "tab_2", action: "navigate", phase: "running", updatedAtMs: now, sequence: 2 },
];
const tabState = { enabled: true, tabActivities };
const activeTasks = renderMuseTabActivities({ accounts }, tabs, tabState, now);
assert.match(activeTasks.replace(/<[^>]*>/g, ""), /two · 标签 2 · 正在加载网页[\s\S]*one · 标签 1 · 已读取网页/);
assert.match(renderMuseTabActivities({ accounts }, tabs, tabState, now + 30_000), /结果未确认/);
assert.doesNotMatch(renderMuseTabActivities({ accounts }, tabs.slice(1), tabState, now), /已读取网页/);
assert.equal(renderMuseTabActivities({ accounts: [] }, tabs, tabState, now), "");
assert.equal(renderMuseTabActivities({ accounts }, tabs, { ...tabState, enabled: false }, now), "");
for (const phase of ["created", "blank", "failed", "unconfirmed"]) {
  const result = renderMuseTabActivities({ accounts: [{ ...accounts[0], alias: "<example>" }] }, tabs,
    { enabled: true, tabActivities: [{ ...tabActivities[0], phase }] }, now);
  assert.match(result, /&lt;example&gt;/);
  assert.doesNotMatch(result, /已读取网页|已加载网页|<example>/);
}
for (const activeTabId of ["tab_1", "tab_2"]) {
  const pane = renderBuiltinBrowserSidePane({
    state: { accounts: [accounts[0], { ...accounts[1], agentName: "蓝<鲸>" }], settings: {} },
    tabs, activeTabId, widthPct: 50, urlInput: "", title: "", statusText: "",
    pluginPanelOpen: false, pluginBusy: false, museSharing: false,
    pluginStatus: { ...tabState, nativeConnectedUuids: ["one", "two"] },
  });
  assert.doesNotMatch(pane, /bb-page-frame|bb-frame-head|bb-operator|data-bb-collapse-frame/);
  assert.match(pane, /class="bb-task-strip"[\s\S]*data-task-tab="tab_2"[\s\S]*蓝&lt;鲸&gt;[\s\S]*data-task-tab="tab_1"/);
  assert.equal(pane.match(/id="builtin-browser-mount-hole"/g)?.length, 1);
}
console.log("All Muse tab activities stay in the task strip with no page frame.");
const { canRestoreRoute, routeChoice } = await loadModule("src/utils/routeChecks.ts");
const { routeStatusText } = await loadModule("src/views/poolsPanel.ts");
const routeState = { platform: "macos", accounts, proxyPools: [
  { id: "pool", proxies: ["manual-node"], subscriptionNodes: [
    { id: "new", enabled: true }, { id: "old", enabled: false },
  ] },
] };
assert.equal(canRestoreRoute(routeState, routeChoice(changed.accounts[0])), true);
assert.equal(canRestoreRoute(routeState, routeChoice(first.accounts[0])), false);
for (const platform of ["ios", "android"]) {
  const phone = { ...routeState, platform };
  assert.equal(canRestoreRoute(phone, routeChoice(changed.accounts[0])), false);
  assert.equal(canRestoreRoute(phone, { proxyPoolId: "pool", proxyPoolNodeId: "manual:manual-node" }), true);
  assert.equal(canRestoreRoute(phone, { proxyPoolId: "pool", proxyPoolNodeId: "manual:gone" }), false);
  assert.doesNotMatch(routeStatusText(phone, accounts[0], { ok: true }), /插件/);
}
const plugin = { enabled: true, nativeConnectedUuids: ["two"], nativeErrors: { one: "failed" } };
assert.match(routeStatusText(routeState, accounts[0], undefined, plugin), /正在验证/);
assert.match(routeStatusText(routeState, accounts[0], { ok: true }, null), /插件待确认/);
const resolving = new AccountRouteChecks();
const pendingRoute = { ...changed, activeRoutes: [] };
resolving.sync(pendingRoute, assert.fail);
const beforeResolution = resolving.beginManual(pendingRoute.accounts[0]);
let resolved;
resolving.sync(changed, (_key, account) => { resolved = account; });
assert.equal(resolved, changed.accounts[0]);
assert.ok(!beforeResolution.isCurrent());
resolving.beginManual(resolved);
resolving.sync(first, (_key, account) => { resolved = account; });
assert.equal(resolved, undefined, "switching again must invalidate any scheduled recheck");
assert.match(routeStatusText(routeState, accounts[0], { ok: true, latencyMs: 123 }, plugin), /线路可用.*123ms.*插件连接失败/);
assert.match(routeStatusText(routeState, accounts[1], { ok: false }, plugin), /线路验证失败.*插件已连接/);
assert.match(routeStatusText({ ...routeState, accountErrors: [accounts[1]] }, accounts[1], { ok: true }, plugin), /账号页面异常/);
console.log("Quota freshness, tab receipts and route verification/restore checks passed.");

const picker = await loadModule("src/views/routePicker.ts");
const { renderProxyPoolModalHtml } = await loadModule("src/views/proxyPoolModal.ts");
{
  const storage = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } });
  const realNow = Date.now;
  let clock = now;
  Date.now = () => clock;
  try {
    const cache = new Map();
    const node = { id: "sb_0123456789ab", protocol: "ss", name: "Sample", enabled: true };
    const other = { ...node, id: "sb_fedcba987654", name: "Other" };
    const proxy = "http://demo:example@manual.invalid:8080";
    const pool = { id: "pool", name: "Test", proxies: [proxy], subscriptionNodes: [
      node, other, { ...node, id: "disabled", enabled: false }, { ...node, id: "unsupported", unsupported: "unsupported" },
    ] };
    const message = "Mihomo 统一延迟 · https://www.gstatic.com · 100ms";
    const probe = { nodeId: node.id, proxy: "private-label", ok: true, latencyMs: 100, message };
    const [entry] = picker.recordPoolNodeLatencies(cache, pool.id, [probe]);
    assert.equal(cache.size, 1, "subscription display labels are not cache keys");
    assert.equal(picker.getPoolNodeLatency(cache, "other-pool", node.id), undefined);
    assert.equal(picker.getPoolNodeLatency(new Map([[node.id, entry]]), pool.id, node.id), undefined);
    assert.deepEqual(picker.poolNodesToTest(pool, false, cache), { subscriptionNodes: [other], proxies: [proxy] });
    assert.deepEqual(picker.poolNodesToTest(pool, true, cache), { subscriptionNodes: [], proxies: [proxy] });
    const option = (optKey) => ({ optKey, label: optKey });
    for (const invalid of [{ targetBlocked: true, latencyMs: 1 }, { ok: false, latencyMs: 2 },
      { latencyMs: 0 }, { latencyMs: -1 }, { latencyMs: Infinity }, { latencyMs: NaN }]) {
      const result = { ...entry, ...invalid };
      cache.set(`pool:${other.id}`, result);
      cache.set(`pool:${proxy}`, result);
      assert.equal(picker.getPoolBestLatency(pool, cache).latencyMs, 100);
      assert.equal(picker.getPoolBestLatency(pool, cache, true), undefined);
      assert.ok(picker.compareNodeOptionsByLatency(option(node.id), option(other.id), pool.id, cache) < 0);
      assert.match(picker.formatLatencyBadgeHtml(result), invalid.targetBlocked ? /route-lat warn/ : /route-lat fail/);
    }
    const popover = (testing) => picker.buildRoutePickerPopoverHtml({
      kind: "account-modal", currentValue: `pool:pool|${node.id}`, directLabel: "Direct", searchQuery: "",
      pools: [pool], nodeLatencyMap: cache, testingPoolIds: new Set(testing ? [pool.id] : []),
    });
    const trigger = (mobile = false) => picker.renderRoutePickerTrigger({
      kind: "account-modal", currentValue: `pool:pool|${node.id}`, directLabel: "Direct",
      pools: [pool], nodeLatencyMap: cache, mobile,
    });
    assert.ok(trigger().includes(`title="${message}">100ms`));
    assert.doesNotMatch(trigger(true), /route-lat fast|100ms/);
    assert.ok(popover(false).includes(`title="${message}">100ms`));
    assert.match(popover(false), /selected[^>]*data-route-pick-value="pool:pool\|sb_0123456789ab"/);
    assert.doesNotMatch(popover(true), /route-lat fast|100ms/);
    assert.match(popover(true), /route-lat loading/);
    const partial = picker.buildRoutePickerPopoverHtml({
      kind: "pools-account", currentValue: "", directLabel: "Direct", searchQuery: "",
      pools: [pool], nodeLatencyMap: cache, testingPoolIds: new Set([pool.id]),
      testProgress: new Map([[pool.id, { pending: new Set([other.id, proxy]), total: 3 }]]),
    });
    assert.ok(partial.includes('title="' + message + '">100ms'), "one slow node must not hide measured rows");
    assert.match(partial, /1\s*\/\s*3/, "show per-pool progress until the final result");
    assert.doesNotMatch(partial, /NaNms|Infinityms/);
    assert.match(picker.formatLatencyBadgeHtml({ ...entry, message: 'fallback "<test>"' }), /&quot;&lt;test&gt;&quot;/);
    clock += 299_999;
    const manual = picker.recordPoolNodeLatencies(cache, pool.id, [{ ...probe, nodeId: undefined, proxy }]);
    picker.recordPoolNodeLatencies(cache, pool.id, [{ ...probe, nodeId: other.id, ok: false, message: `failed ${proxy}` }]);
    assert.equal(storage.size, 1);
    assert.doesNotMatch([...storage.values()][0], /private-label|manual\.invalid|demo:example|failed/);
    const loaded = new Map();
    picker.loadNodeLatencyCache(loaded);
    assert.equal(picker.getPoolNodeLatency(loaded, pool.id, node.id).message, message);
    assert.equal(picker.getPoolNodeLatency(loaded, pool.id, proxy), undefined);
    assert.deepEqual(picker.poolNodesToTest(pool, false, cache), { subscriptionNodes: [], proxies: [] });
    const modal = (sourceTab, testing = false) => renderProxyPoolModalHtml(
      { platform: "macos", providers: [], accounts: [], proxyPools: [pool] },
      { sourceTab, testing, subNodes: [node], selectedAccounts: [], subFilterDraft: "", proxiesDraft: "",
        nameDraft: "Test", subUrlDraft: "", timezoneDraft: "", relayManualUrlDraft: "",
        subTestMap: { [node.id]: entry }, testResults: manual },
      "overlay", {}
    );
    assert.ok(modal("sub").includes(`title="${message}">100ms`));
    const oldNode = { ...node, unsupported: "Unsupported <option>" };
    const oldPool = { ...pool, proxies: [], subscriptionNodes: [oldNode] };
    const blocked = picker.buildRoutePickerPopoverHtml({
      kind: "account-modal", currentValue: `pool:pool|${node.id}`, directLabel: "Direct", searchQuery: "",
      pools: [oldPool], nodeLatencyMap: cache, testingPoolIds: new Set(),
    });
    assert.match(blocked, /data-route-pick-value="pool:pool\|" disabled/);
    assert.match(blocked, /data-route-pick-value="pool:pool\|sb_0123456789ab" disabled/);
    assert.doesNotMatch(blocked, /100ms|route-lat fast/);
    const rejected = renderProxyPoolModalHtml(
      { platform: "windows", providers: [], accounts: [], proxyPools: [oldPool] },
      { sourceTab: "sub", subNodes: [oldNode], selectedAccounts: [], subFilterDraft: "", proxiesDraft: "",
        nameDraft: "Test", subUrlDraft: "", timezoneDraft: "", relayManualUrlDraft: "",
        relayEnabledDraft: true, relayPoolIdDraft: oldPool.id, relayNodeIdDraft: oldNode.id,
        subTestMap: { [node.id]: entry } },
      "overlay", {}
    );
    assert.match(rejected, /pool-sub-latency err" title="Unsupported &lt;option&gt;"/);
    assert.match(rejected, /value="sb_0123456789ab" selected disabled/);
    assert.match(rejected, /已勾选 1 个节点，内核支持 0 个|1 selected, 0 supported/);
    assert.doesNotMatch(rejected, /100ms|pool-sub-latency pending|pool-sub-keep-ok-btn|pool-sub-sort-btn/);
    assert.ok(modal("manual").includes(`title="${message}">100ms`));
    assert.doesNotMatch(modal("manual", true), /pool-test-item ok|100ms/);
    clock += 1;
    assert.doesNotMatch(trigger(), /route-lat fast|100ms/);
    assert.doesNotMatch(modal("sub"), /pool-sub-latency fast|pool-sub-keep-ok-btn|100ms/);
    assert.equal(picker.getPoolNodeLatency(loaded, pool.id, node.id), undefined, "saving another node must not renew a measurement");
    assert.deepEqual(picker.poolNodesToTest(pool, false, cache), { subscriptionNodes: [node], proxies: [] });
    assert.deepEqual(picker.poolNodesToTest(pool, false), { subscriptionNodes: [node, other], proxies: [proxy] });
    clock += 300_000;
    assert.doesNotMatch(modal("manual"), /pool-test-item ok|100ms/);
    assert.doesNotMatch(popover(false), /route-lat fast|100ms/);
    assert.deepEqual(picker.poolNodesToTest(pool, false, cache), { subscriptionNodes: [node, other], proxies: [proxy] });
    const expired = new Map();
    picker.loadNodeLatencyCache(expired);
    assert.equal(expired.size, 0);
    for (const measuredAt of [undefined, clock + 1, NaN]) {
      assert.equal(picker.isFreshNodeLatency({ ...entry, measuredAt }), false);
    }
  } finally {
    Date.now = realNow;
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
  }
}
console.log("Node delay isolation, cache expiry, retesting, sorting and badge checks passed.");

{
  const { probePoolNodes } = await loadModule("src/utils/proxyPoolProbe.ts");
  const originalWindow = globalThis.window;
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const callbacks = new Map();
  const timers = new Map();
  const calls = [];
  let next = 0;
  globalThis.window = { __TAURI_INTERNALS__: {
    transformCallback(cb) { callbacks.set(++next, cb); return next; },
    unregisterCallback(id) { callbacks.delete(id); },
    invoke(cmd, args) {
      assert.equal(cmd, "test_proxy_pool");
      return new Promise((resolve, reject) => {
        const send = callbacks.get(args.onProgress.id);
        let index = 0;
        calls.push({ resolve, reject, emit: (message) => send({ index: index++, message }),
          done: () => send({ index, end: true }) });
      });
    },
  } };
  globalThis.setTimeout = (cb, ms) => { assert.equal(ms, 60_000); timers.set(++next, cb); return next; };
  globalThis.clearTimeout = id => timers.delete(id);
  try {
    const request = { providerId: "momo", rawProxies: [], subscriptionNodes: [
      { id: "slow", enabled: true }, { id: "fast", enabled: true }, { id: "disabled", enabled: false },
    ] };
    const rows = [];
    const record = (key, entry) => rows.push([key, entry]);
    const first = probePoolNodes(request, record);
    const fast = { nodeId: "fast", latencyMs: 189, timedOut: false, targetBlocked: false };
    const startTimer = [...timers.keys()][0];
    calls[0].emit(fast);
    assert.ok(!timers.has(startTimer) && timers.size === 1, "progress extends the idle deadline");
    assert.equal(rows[0][0], "fast");
    assert.equal(rows[0][1].latencyMs, 189);
    calls[0].emit(fast);
    calls[0].emit({ ...fast, nodeId: "disabled" });
    calls[0].emit({ ...fast, nodeId: "foreign" });
    assert.equal(rows.length, 1);
    calls[0].resolve([{ ...fast, message: "confirmed" }, { nodeId: "slow", latencyMs: 0 }]);
    const final = await first;
    assert.equal(final[0].measuredAt, rows[0][1].measuredAt);
    assert.equal(final[0].message, "confirmed");
    assert.equal(final.length, 2, "return value fills in missed events");
    assert.equal(timers.size, 0);
    calls[0].emit({ ...fast, nodeId: "slow" });
    calls[0].done();
    const stuck = probePoolNodes(request, record);
    [...timers.values()][0]();
    await assert.rejects(stuck, /无响应/);
    const retry = probePoolNodes({ ...request, subscriptionNodes: null, rawProxies: ["a", "b"] }, record);
    calls[1].emit(fast);
    calls[1].resolve([]);
    calls[1].done();
    calls[2].emit({ nodeId: null, manualIndex: 1, latencyMs: 0, timedOut: true });
    calls[2].emit({ nodeId: null, manualIndex: 0, latencyMs: 52, targetBlocked: true });
    calls[2].reject(new Error("interrupted"));
    await assert.rejects(retry, /interrupted/);
    calls[2].done();
    assert.equal(timers.size, 0);
    assert.equal(callbacks.size, 0);
    assert.deepEqual(rows.map(([key]) => key), ["fast", "b", "a"]);
    assert.equal(rows[1][1].message, "超时");
    assert.equal(rows[2][1].ok, false);
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    globalThis.window = originalWindow;
  }
}
console.log("Pool progress, delayed replies, expiry and retry checks passed.");

const { PageTranslation } = await loadModule("src/utils/pageTranslation.ts");
{
  const calls = [];
  let pending;
  let finish;
  globalThis.window = {
    setTimeout(fn) { pending = fn; return 1; },
    clearTimeout() { pending = undefined; },
  };
  const pages = tabs.map(tab => ({ ...tab, url: "https://example.test/" + tab.id }));
  const controller = new PageTranslation((action, tab, id, url) => {
    calls.push({ action, tab, id, url });
    if (action === "translate_next") return new Promise(resolve => { finish = resolve; });
    return Promise.resolve(action === "translate_start" ? "more" : "gone");
  }, () => {}, assert.fail);
  controller.sync(pages, "tab_1");
  assert.equal(calls.length, 0);
  controller.toggle(pages[0]);
  await Promise.resolve();
  assert.equal(calls[0].url, pages[0].url);
  pending();
  controller.sync(pages, "tab_2");
  finish("more");
  await Promise.resolve();
  assert.equal(pending, undefined);
  assert.equal(controller.state, "off");
  assert.ok(calls.every(c => c.tab === "tab_1"));
  controller.sync(pages, "tab_1");
  assert.equal(controller.state, "translated");
  assert.equal(calls.at(-1).action, "translate_next");
  controller.sync([{ ...pages[0], url: "https://example.test/other" }], "tab_1");
  finish("more");
  await Promise.resolve();
  assert.equal(controller.state, "off");
  assert.equal(calls.at(-1).action, "translate_restore");
  assert.equal(calls.at(-1).id, calls[0].id);
  assert.equal(pending, undefined);
}
console.log("Update badge and tab-scoped translation controls passed.");

// Readiness pip checks (no "!" text, ready / warming / error / sleeping)
{
  const baseAcc = {
    providerId: "muse",
    uuid: "u-readiness",
    alias: "Tester",
    authState: "authenticated",
    keepReady: false,
    lightweightChat: false,
  };
  const makeState = (over = {}) => ({
    accounts: [baseAcc],
    warmAccounts: [],
    activeAccount: null,
    switchingAccount: null,
    keepReadyStatuses: [],
    accountErrors: [],
    ...over,
  });

  const warmPip = quota.resolveAccountReadinessPip(
    makeState({ warmAccounts: [{ providerId: "muse", uuid: "u-readiness" }] }),
    baseAcc,
  );
  assert.equal(warmPip.state, "ready");
  assert.equal(quota.renderReadinessPip(warmPip).includes("!"), false);
  assert.match(quota.renderReadinessPip(warmPip), /wx-presence-dot ready/);

  const warmingPip = quota.resolveAccountReadinessPip(
    makeState({ switchingAccount: { providerId: "muse", uuid: "u-readiness" } }),
    baseAcc,
  );
  assert.equal(warmingPip.state, "warming");
  assert.match(quota.renderReadinessPip(warmingPip), /wx-presence-dot warming/);

  const sleepingPip = quota.resolveAccountReadinessPip(makeState(), baseAcc);
  assert.equal(sleepingPip.state, "sleeping");
  assert.equal(quota.renderReadinessPip(sleepingPip), "");

  const errorPip = quota.resolveAccountReadinessPip(
    makeState(),
    { ...baseAcc, authState: "logged_out" },
  );
  assert.equal(errorPip.state, "error");
  const errorHtml = quota.renderReadinessPip(errorPip);
  assert.match(errorHtml, /wx-presence-dot error/);
  assert.equal(errorHtml.includes("!"), false);

  const unauthedActivePip = quota.resolveAccountReadinessPip(
    makeState({ activeAccount: { providerId: "muse", uuid: "u-readiness" } }),
    { ...baseAcc, authState: "unknown" },
  );
  assert.equal(unauthedActivePip.state, "sleeping");

  const mobileActivePip = quota.resolveAccountReadinessPip(
    makeState({ platform: "android", activeAccount: { providerId: "muse", uuid: "u-readiness" } }),
    baseAcc,
  );
  assert.equal(mobileActivePip.state, "sleeping");
}
console.log("Sidebar readiness pip checks passed.");
