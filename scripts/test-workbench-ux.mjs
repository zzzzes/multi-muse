// Run with node scripts/test-workbench-ux.mjs. Only synthetic, in-memory fixtures; no browser or network required.
// 覆盖 Wave 1A 的 utils/almaPopovers.ts（局部弹层 / 搜索栏 / inert 同步与键盘焦点闭环）、Wave 1B 的
// views/workbenchUx.ts（异常分类 / 继续上次 / 顶栏胶囊 / 抽屉诊断卡 / 首用引导 / 回到工作舞台 / 双模型评审预设），
// 以及 Wave 2 在 main.ts / alma-desktop.css 中的集成接线与样式层级约束。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "vite";

// ---------------------------------------------------------------------------
// 极简模拟 DOM（零依赖）：只实现 almaPopovers.ts 用到的 querySelector / classList / attribute / focus。
// ---------------------------------------------------------------------------
const documentStub = { documentElement: {}, activeElement: null };
globalThis.document = documentStub;

/** 支持 `#id`、`.class`、`[attr]`、`[attr="value"]` 的无空格组合选择器。 */
function matchesSelector(el, selector) {
  const tokens = selector.match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) ?? [];
  if (!tokens.length || tokens.join("") !== selector) return false;
  return tokens.every((tok) => {
    if (tok[0] === "#") return el.getAttribute("id") === tok.slice(1);
    if (tok[0] === ".") return (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).includes(tok.slice(1));
    const [name, raw] = tok.slice(1, -1).split("=");
    if (raw === undefined) return el.hasAttribute(name);
    return el.getAttribute(name) === raw.replace(/^"|"$/g, "");
  });
}

class FakeElement {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map(Object.entries(attrs));
    this.children = [];
    this.parentElement = null;
    this.disabled = false;
    this.inert = false;
    this.focusCalls = 0;
    this.classList = {
      toggle: (cls, on) => {
        const tokens = (this.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
        const has = tokens.includes(cls);
        if (on && !has) tokens.push(cls);
        if (!on && has) tokens.splice(tokens.indexOf(cls), 1);
        if (tokens.length) this.setAttribute("class", tokens.join(" "));
        else this.removeAttribute("class");
        return on;
      },
    };
  }
  add(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  get className() { return this.getAttribute("class") ?? ""; }
  set className(value) { this.setAttribute("class", value); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  hasAttribute(name) { return this.attrs.has(name); }
  focus() { documentStub.activeElement = this; this.focusCalls += 1; }
  matches(selector) { return matchesSelector(this, selector); }
  *walk() { for (const child of this.children) { yield child; yield* child.walk(); } }
  querySelectorAll(selector) { return [...this.walk()].filter((el) => matchesSelector(el, selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

const el = (tag, attrs) => new FakeElement(tag, attrs);

function buildShell() {
  const shell = el("div", { class: "desktop-shell wx-desktop" });
  const aside = shell.add(el("aside", { class: "alma-sidebar middle-column wx-middle-col" }));
  const trigger = aside.add(el("button", { id: "alma-platform-filter-btn", class: "alma-platform-select-btn", "aria-expanded": "false" }));
  const menu = aside.add(el("div", { id: "alma-platform-filter-menu", class: "alma-platform-menu", role: "listbox", hidden: "" }));
  const all = menu.add(el("button", { class: "alma-platform-opt", role: "option", "aria-selected": "false", "data-chat-filter": "all" }));
  const muse = menu.add(el("button", { class: "alma-platform-opt active", role: "option", "aria-selected": "true", "data-chat-filter": "muse" }));
  const hark = menu.add(el("button", { class: "alma-platform-opt", role: "option", "aria-selected": "false", "data-chat-filter": "hark" }));
  hark.disabled = true;
  const moreBtn = aside.add(el("button", { id: "alma-more-menu-btn", class: "alma-icon-btn alma-more-btn", "aria-expanded": "false" }));
  const more = aside.add(el("div", { id: "alma-more-popover", class: "alma-more-popover", role: "menu", hidden: "" }));
  const itemA = more.add(el("button", { class: "alma-more-item", role: "menuitem" }));
  itemA.disabled = true;
  const itemB = more.add(el("button", { class: "alma-more-item", role: "menuitem", "aria-disabled": "true" }));
  const itemC = more.add(el("button", { class: "alma-more-item", role: "menuitem" }));
  const searchToggle = aside.add(el("button", { id: "alma-search-toggle-btn", class: "alma-icon-btn alma-sb-search-toggle", "aria-expanded": "false" }));
  const searchBar = aside.add(el("div", { id: "alma-sb-search-bar", class: "alma-sb-search", hidden: "" }));
  const input = searchBar.add(el("input", { id: "desktop-search-input", class: "wx-search-input" }));
  return { shell, aside, trigger, menu, all, muse, hark, moreBtn, more, itemA, itemB, itemC, searchToggle, searchBar, input };
}

function keyEvent(target, key) {
  return {
    key, target, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
  };
}

const vite = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const i18n = await vite.ssrLoadModule("/src/i18n.ts");
const pop = await vite.ssrLoadModule("/src/utils/almaPopovers.ts");
const ux = await vite.ssrLoadModule("/src/views/workbenchUx.ts");
const core = await vite.ssrLoadModule("/src/workspace/core.js");
const { renderAlmaSidebar } = await vite.ssrLoadModule("/src/views/almaSidebar.ts");
const { GROUP_WORKFLOW_PRESETS } = await vite.ssrLoadModule("/src/views/groupWorkflowPresets.ts");
await i18n.ensureLanguageLoaded("en");
await vite.close();
i18n.setLanguage("zh-CN");

// ---------------------------------------------------------------------------
// 1. almaPopovers · 平台筛选下拉：打开聚焦当前项 / 首项，关闭归还触发器，未命中返回 false
// ---------------------------------------------------------------------------
{
  const dom = buildShell();
  documentStub.activeElement = null;
  assert.equal(pop.syncPlatformFilterPopoverDom(dom.shell, true, "active"), true, "must report a DOM hit");
  assert.ok(dom.trigger.classList.toggle.length >= 0 && dom.trigger.getAttribute("class").split(/\s+/).includes("open"), "trigger gets the open class");
  assert.equal(dom.trigger.getAttribute("aria-expanded"), "true");
  assert.equal(dom.menu.hasAttribute("hidden"), false, "menu becomes visible");
  assert.equal(documentStub.activeElement, dom.muse, "opening focuses the currently selected option");
  assert.equal(pop.syncPlatformFilterPopoverDom(dom.shell, true, "first"), true);
  assert.equal(documentStub.activeElement, dom.all, "first targets the first option");
  documentStub.activeElement = null;
  assert.equal(pop.syncPlatformFilterPopoverDom(dom.shell, true, "none"), true);
  assert.equal(documentStub.activeElement, null, "none must not move focus");
  // 收起 + 归还焦点到触发器
  assert.equal(pop.syncPlatformFilterPopoverDom(dom.shell, false, "trigger"), true);
  assert.equal(dom.trigger.getAttribute("class"), "alma-platform-select-btn", "open class removed, other classes kept");
  assert.equal(dom.trigger.getAttribute("aria-expanded"), "false");
  assert.ok(dom.menu.hasAttribute("hidden"), "menu hidden again");
  assert.equal(dom.menu.hidden, true, "IDL hidden property mirrors the attribute");
  assert.equal(documentStub.activeElement, dom.trigger, "closing with trigger returns focus to the trigger");
  documentStub.activeElement = dom.all;
  assert.equal(pop.syncPlatformFilterPopoverDom(dom.shell, false, "none"), true);
  assert.equal(documentStub.activeElement, dom.all, "closing with none leaves focus alone");
  // 未命中 DOM（非工作台分区没有平台下拉）：返回 false 让调用方回退整体重渲染，且不抛错。
  const bare = el("div", { class: "desktop-shell wx-desktop" }).add(el("aside", { class: "alma-sidebar" })).parentElement;
  assert.equal(pop.syncPlatformFilterPopoverDom(bare, true, "active"), false);
  assert.equal(pop.syncPlatformFilterPopoverDom(bare, false, "trigger"), false);
}
console.log("Platform filter popover: open focus, close focus return and DOM miss fallback passed.");

// ---------------------------------------------------------------------------
// 2. almaPopovers · 键盘焦点闭环：ArrowDown / ArrowUp 循环（跳过禁用项）、Home / End、Escape 归还、Tab 收起
// ---------------------------------------------------------------------------
{
  const dom = buildShell();
  const closes = [];
  const onClose = (reason) => closes.push(reason);
  // 事件目标沿 parentElement 向上解析；当前项 = aria-selected 的 muse（index 1），hark 禁用被跳过。
  let ev = keyEvent(dom.muse, "ArrowDown");
  assert.equal(pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose), true);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(documentStub.activeElement, dom.all, "ArrowDown wraps to the first enabled option past a disabled one");
  ev = keyEvent(dom.muse, "ArrowUp");
  pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose);
  assert.equal(documentStub.activeElement, dom.all, "ArrowUp moves to the previous option");
  ev = keyEvent(dom.all, "ArrowUp");
  pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose);
  assert.equal(documentStub.activeElement, dom.muse, "ArrowUp wraps around to the last enabled option");
  ev = keyEvent(dom.hark, "ArrowDown");
  pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose);
  assert.equal(documentStub.activeElement, dom.all, "a disabled item resolves to the list start");
  ev = keyEvent(dom.menu, "End");
  pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose);
  assert.equal(documentStub.activeElement, dom.muse, "End jumps to the last enabled option (event target inside the menu)");
  ev = keyEvent(dom.menu, "Home");
  pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose);
  assert.equal(documentStub.activeElement, dom.all, "Home jumps to the first option");
  // 焦点在菜单但事件目标不在任何项上：回退用 document.activeElement 定位当前项。
  documentStub.activeElement = dom.all;
  ev = keyEvent(dom.menu, "ArrowDown");
  pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose);
  assert.equal(documentStub.activeElement, dom.muse, "falls back to document.activeElement to find the current item");
  // Enter / 空格交给原生 button，不处理。
  assert.equal(pop.handlePopoverMenuKeydown(keyEvent(dom.muse, "Enter"), dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose), false);
  assert.equal(closes.length, 0, "arrow keys never close the menu");
  // Escape：阻止默认 + 冒泡，并以 escape 关闭。
  ev = keyEvent(dom.muse, "Escape");
  assert.equal(pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose), true);
  assert.equal(ev.defaultPrevented, true);
  assert.equal(ev.stopped, true);
  // Tab：不阻止默认顺序导航，仅收起弹层。
  ev = keyEvent(dom.muse, "Tab");
  assert.equal(pop.handlePopoverMenuKeydown(ev, dom.menu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose), true);
  assert.equal(ev.defaultPrevented, false);
  assert.deepEqual(closes, ["escape", "tab"]);
  // 菜单没有可用项时方向键不处理。
  const emptyMenu = el("div", { role: "listbox" });
  assert.equal(pop.handlePopoverMenuKeydown(keyEvent(emptyMenu, "ArrowDown"), emptyMenu, pop.PLATFORM_FILTER_OPTION_SELECTOR, onClose), false);
}
console.log("Popover keyboard loop, Home/End, Escape focus return and Tab close passed.");

// ---------------------------------------------------------------------------
// 3. almaPopovers · 「更多」弹层 / 搜索栏 / 折叠 inert 同步
// ---------------------------------------------------------------------------
{
  const dom = buildShell();
  documentStub.activeElement = null;
  assert.equal(pop.syncMorePopoverDom(dom.shell, true, "first"), true);
  assert.ok(dom.moreBtn.getAttribute("class").split(/\s+/).includes("active"), "more trigger gets the active class");
  assert.equal(dom.moreBtn.getAttribute("aria-expanded"), "true");
  assert.equal(dom.more.hasAttribute("hidden"), false);
  assert.equal(documentStub.activeElement, dom.itemC, "opening focuses the first enabled menu item (skips disabled / aria-disabled)");
  assert.equal(dom.more.querySelectorAll(pop.MORE_MENU_ITEM_SELECTOR).length, 3, "selector constant is exported for the caller");
  assert.equal(pop.syncMorePopoverDom(dom.shell, false, "trigger"), true);
  assert.equal(dom.moreBtn.getAttribute("class"), "alma-icon-btn alma-more-btn");
  assert.ok(dom.more.hasAttribute("hidden"));
  assert.equal(documentStub.activeElement, dom.moreBtn, "closing returns focus to the more trigger");
  const bare = el("div", { class: "desktop-shell wx-desktop" });
  assert.equal(pop.syncMorePopoverDom(bare, true), false);

  documentStub.activeElement = null;
  assert.equal(pop.syncSidebarSearchBarDom(dom.shell, true, "input"), true);
  assert.ok(dom.searchToggle.getAttribute("class").split(/\s+/).includes("active"));
  assert.equal(dom.searchToggle.getAttribute("aria-expanded"), "true");
  assert.equal(dom.searchBar.hasAttribute("hidden"), false);
  assert.equal(documentStub.activeElement, dom.input, "expanding focuses the search input");
  assert.equal(pop.syncSidebarSearchBarDom(dom.shell, false, "trigger"), true);
  assert.equal(dom.searchToggle.getAttribute("class"), "alma-icon-btn alma-sb-search-toggle");
  assert.equal(dom.searchToggle.getAttribute("aria-expanded"), "false");
  assert.ok(dom.searchBar.hasAttribute("hidden"));
  assert.equal(documentStub.activeElement, dom.searchToggle, "collapsing returns focus to the search toggle");
  assert.equal(pop.syncSidebarSearchBarDom(bare, true), false);

  // 折叠 inert：root 既可为祖先也可为 aside 自身；仅处理 inert，不动 is-collapsed。
  pop.syncSidebarInertDom(dom.shell, false);
  assert.ok(dom.aside.hasAttribute("inert"));
  assert.equal(dom.aside.inert, true);
  pop.syncSidebarInertDom(dom.aside, true);
  assert.equal(dom.aside.hasAttribute("inert"), false);
  assert.equal(dom.aside.inert, false);
  assert.equal(dom.aside.getAttribute("class"), "alma-sidebar middle-column wx-middle-col", "inert sync must not touch layout classes");
  pop.syncSidebarInertDom(bare, false);
  pop.syncSidebarInertDom(el("div"), false);
}
console.log("More popover, search bar and collapsed-sidebar inert sync passed.");

// ---------------------------------------------------------------------------
// 4. almaPopovers · stripVolatileSidebarMarkup：真实侧栏 HTML 的开 / 闭态归一化一致，内容差异仍可识别
// ---------------------------------------------------------------------------
const sidebarState = { accounts: [], providers: [], groupChats: [], platform: "macos", settings: {} };
const filterPills = [
  { id: "all", label: "全部", hasUnread: false, hasAlert: false, count: 5 },
  { id: "muse", label: "Muse", hasUnread: true, hasAlert: false, count: 3, iconHtml: '<img src="/logos/muse.png">' },
];
const sidebarBase = { state: sidebarState, themeMode: "light", themeLabelText: "Light", themeIconSvg: "", hasUpdate: false, filterPills, activeFilterId: "muse" };
{
  const strip = pop.stripVolatileSidebarMarkup;
  const closedHtml = renderAlmaSidebar(sidebarBase);
  const openHtml = renderAlmaSidebar({ ...sidebarBase, platformFilterMenuOpen: true, moreMenuOpen: true, searchExpanded: true });
  assert.notEqual(closedHtml, openHtml);
  assert.equal(strip(closedHtml), strip(openHtml), "open / closed popover states normalize to the same markup");
  assert.equal(strip(strip(openHtml)), strip(openHtml), "normalization is idempotent");
  assert.match(strip(openHtml), /id="alma-platform-filter-btn" class="alma-platform-select-btn" type="button" aria-haspopup="listbox" aria-expanded="false"/);
  assert.match(strip(openHtml), /id="alma-more-menu-btn" class="alma-icon-btn alma-more-btn" type="button"/);
  assert.doesNotMatch(strip(openHtml), /id="alma-platform-filter-menu"[^>]*hidden/);
  assert.doesNotMatch(strip(openHtml), /id="alma-more-popover"[^>]*hidden/);
  assert.doesNotMatch(strip(openHtml), /id="alma-sb-search-bar"[^>]*hidden/);
  // 归一化只忽略开闭态：计数 / 查询词 / 折叠态等内容差异仍需触发重建。
  assert.notEqual(strip(renderAlmaSidebar({ ...sidebarBase, listCount: 3 })), strip(closedHtml));
  assert.notEqual(strip(renderAlmaSidebar({ ...sidebarBase, searchQuery: "abc" })), strip(closedHtml));
  assert.notEqual(strip(renderAlmaSidebar({ ...sidebarBase, sidebarVisible: false })), strip(closedHtml));
  assert.match(strip(renderAlmaSidebar({ ...sidebarBase, sidebarVisible: false })), /is-collapsed" inert aria-label=/, "collapsed inert is content, not volatile state");
  // 只按 id 命中开始标签：属性值里的同名文本、其他元素一律不动。
  const decoy = '<div class="alma-platform-filter" data-note="alma-platform-filter-btn"><span title="alma-more-popover" aria-expanded="true">x</span><b id="alma-sb-search-bar-x" hidden>y</b></div>';
  assert.equal(strip(decoy), decoy);
  assert.equal(strip(""), "");
}
console.log("Volatile sidebar markup normalization passed.");

// ---------------------------------------------------------------------------
// 5. workbenchUx · 4 类可操作异常分类与优先级
// ---------------------------------------------------------------------------
const acc = (overrides = {}) => ({
  providerId: "muse", uuid: "one", alias: "工作主号", authState: "authenticated",
  quotaPercent: 99, quotaDetail: null, createdAtMs: 1, lightweightChat: false, ...overrides,
});
const healthy = { account: acc(), presenceState: "online", proxyHealth: null };
assert.equal(ux.classifyAccountIssue(healthy), null, "a healthy account has no issue");
assert.equal(ux.classifyAccountIssue({ ...healthy, presenceState: "low" }), null, "low quota is not actionable");
assert.equal(ux.classifyAccountIssue({ account: null, presenceState: "online" }), null);
assert.equal(ux.classifyAccountIssue(null), null, "null params return null without throwing");
assert.equal(ux.classifyAccountIssue(undefined), null, "undefined params return null without throwing");
assert.equal(ux.accountSupportsDualMode(acc()), true);
assert.equal(ux.accountSupportsDualMode(acc({ providerId: "cue" })), false, "Cue is always native on stage, so it has no web mode to switch back to");
assert.equal(ux.accountSupportsDualMode(acc({ providerId: "xiaodou" })), false);
assert.equal(ux.isAccountNativeMode(acc({ providerId: "muse", lightweightChat: true })), true);
assert.equal(ux.isAccountNativeMode(acc({ providerId: "muse", lightweightChat: false })), false);
assert.equal(ux.isAccountNativeMode(acc({ providerId: "dot" })), true);

// ① 登录态失效优先于线路 / 页面异常 / 限额。
const expired = ux.classifyAccountIssue({
  account: acc({ authState: "logged_out", quotaDetail: { planLabel: "Plus", planValue: "已用 100%", planUsedPercent: 100, planSubtext: null, extraUsedPercent: null } }),
  presenceState: "offline",
  pageError: "ERR_TUNNEL_CONNECTION_FAILED",
  proxyHealth: { ok: false, message: "timeout" },
});
assert.equal(expired.kind, "auth_expired");
assert.equal(expired.badgeText, "需重新登录");
assert.equal(expired.actionKind, "relogin");
assert.equal(expired.actionLabel, "重新登录");
assert.equal(expired.severity, "error");
assert.equal(expired.secondaryActionKind, undefined, "webview accounts get no mode switch");
assert.equal(
  ux.classifyAccountIssue({ account: acc({ authState: "logged_out" }), presenceState: "offline", supportsDirectMode: true, isDirectMode: true }).secondaryActionKind,
  "switch-webview",
  "direct-mode dual accounts may fall back to the web view"
);
// ② 线路不可用：代理连不通或目标站受限，通常是页面异常的根因。
const route = ux.classifyAccountIssue({ account: acc(), presenceState: "online", pageError: "net::ERR", proxyHealth: { ok: false, message: "proxy handshake failed" } });
assert.equal(route.kind, "proxy_failed");
assert.equal(route.badgeText, "线路不可用");
assert.equal(route.actionKind, "retest-proxy");
assert.equal(route.secondaryActionKind, "edit-account");
assert.equal(route.secondaryActionLabel, "切换线路");
assert.equal(route.detailText, "proxy handshake failed");
assert.equal(route.severity, "error");
const blocked = ux.classifyAccountIssue({ account: acc(), presenceState: "online", proxyHealth: { ok: true, targetBlocked: true } });
assert.equal(blocked.kind, "proxy_failed");
assert.equal(blocked.detailText, "当前代理线路无法连通目标平台", "missing reason falls back to a generic explanation");
// ③ 页面异常：无线路问题时才归类，详情截断到 120 字。
const pageError = ux.classifyAccountIssue({ account: acc(), presenceState: "offline", pageError: "  " + "E".repeat(200) + "  " });
assert.equal(pageError.kind, "page_error");
assert.equal(pageError.badgeText, "连接异常");
assert.equal(pageError.actionKind, "reload");
assert.equal(pageError.actionLabel, "重新加载");
assert.equal(pageError.secondaryActionKind, "open-drawer");
assert.equal(pageError.detailText.length, 120);
assert.ok(pageError.detailText.endsWith("…"));
const directPageError = ux.classifyAccountIssue({
  account: acc({ lightweightChat: true }), presenceState: "offline", pageError: "stream closed", supportsDirectMode: true,
});
assert.equal(directPageError.secondaryActionKind, "switch-webview");
assert.equal(directPageError.secondaryActionLabel, "用网页打开");
assert.equal(ux.classifyAccountIssue({ account: acc(), presenceState: "online", pageError: "   " }), null, "blank page errors are ignored");
// ④ 额度已满：仍可操作，一键切到同平台有余量账号（warn）。
const limited = ux.classifyAccountIssue({ account: acc(), presenceState: "limited" });
assert.equal(limited.kind, "quota_limited");
assert.equal(limited.badgeText, "额度已满");
assert.equal(limited.actionKind, "smart-switch");
assert.equal(limited.actionLabel, "智能切号");
assert.equal(limited.severity, "warn");
assert.equal(limited.secondaryActionKind, undefined);

// 快照便捷封装：presenceState / pageError 由快照推导，线路健康等额外字段透传。
const snapshot = {
  accounts: [acc({ uuid: "a" }), acc({ uuid: "b", authState: "logged_out" }), acc({ uuid: "c" }), acc({ uuid: "d" })],
  accountErrors: [{ providerId: "muse", uuid: "c", message: "ERR_PROXY_CONNECTION_FAILED" }, { providerId: "muse", uuid: "d", message: "   " }],
  providers: [],
  groupChats: [],
};
snapshot.accounts[3].quotaDetail = { planLabel: "Plus", planValue: "已用 100%", planUsedPercent: 100, planSubtext: null, extraUsedPercent: null };
assert.equal(ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[0]), null);
assert.equal(ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[1]).kind, "auth_expired");
assert.equal(ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[2]).kind, "page_error");
assert.equal(ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[2]).detailText, "ERR_PROXY_CONNECTION_FAILED");
assert.equal(ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[3]).kind, "quota_limited");
assert.equal(
  ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[0], { proxyHealth: { ok: false, message: "down" } }).kind,
  "proxy_failed",
  "proxy health is passed through"
);
assert.equal(ux.classifyAccountIssueFromSnapshot(snapshot, snapshot.accounts[0], { proxyHealth: null }), null);
assert.equal(ux.classifyAccountIssueFromSnapshot(null, snapshot.accounts[0]), null);
console.log("Account issue classification, priority and snapshot helper passed.");

// ---------------------------------------------------------------------------
// 6. workbenchUx · 渲染：继续上次 / 顶栏胶囊 / 抽屉诊断卡 / 回到工作 / 首用引导（含 XSS 转义）
// ---------------------------------------------------------------------------
const untrusted = `"><img src=x onerror=bad>&'`;
const escaped = "&quot;&gt;&lt;img src=x onerror=bad&gt;&amp;&#39;";
const evil = acc({ alias: untrusted, uuid: untrusted });
const evilIssue = { kind: "page_error", badgeText: "连接异常", actionKind: "reload", actionLabel: "重新加载", detailText: untrusted, severity: "error" };
const icon = '<img src="/logos/muse.png" class="alma-resume-ico-img">';
{
  const banner = ux.renderResumeLastBanner({ account: evil, providerName: "Muse", providerIconHtml: icon, modeLabel: "网页模式", issue: evilIssue });
  assert.ok(banner.includes(`<div class="alma-resume-strip">`));
  assert.ok(banner.includes(`<button class="alma-resume-btn has-issue" type="button" data-resume-last-provider="muse" data-resume-last-uuid="${escaped}"`));
  assert.match(banner, /<span class="alma-resume-tag">继续上次<\/span>\s*<span class="alma-resume-name">&quot;&gt;&lt;img src=x onerror=bad&gt;&amp;&#39;<\/span>/);
  assert.ok(banner.includes(`<span class="alma-resume-issue error" title="${escaped}">连接异常</span>`));
  assert.ok(banner.includes(icon), "provider icon markup is trusted and passes through");
  assert.ok(!banner.includes(untrusted) && !banner.includes("<img src=x"));
  assert.equal(ux.renderResumeLastBanner({ account: null, providerName: "", providerIconHtml: "", modeLabel: "" }), "");

  const pill = ux.renderTopbarRecoveryPill(evil, evilIssue);
  assert.match(pill, /<div class="alma-topbar-recovery error" data-issue-kind="page_error" role="status" aria-live="polite">/);
  assert.ok(pill.includes(`<button class="alma-topbar-recovery-btn primary" type="button" data-recovery-action="reload" data-recovery-provider="muse" data-recovery-uuid="${escaped}"`));
  assert.ok(pill.includes(`data-recovery-action="open-drawer"`), "page errors link to the diagnostics drawer");
  assert.ok(!pill.includes(untrusted));
  const quotaIssue = ux.classifyAccountIssue({ account: acc(), presenceState: "limited" });
  const quotaPill = ux.renderTopbarRecoveryPill(acc(), quotaIssue);
  assert.match(quotaPill, /class="alma-topbar-recovery warn" data-issue-kind="quota_limited"/);
  assert.ok(quotaPill.includes(`data-recovery-action="smart-switch"`));
  assert.ok(quotaPill.includes(`data-recovery-action="open-drawer"`));
  const authIssue = ux.classifyAccountIssue({ account: acc({ authState: "logged_out" }), presenceState: "offline", supportsDirectMode: true, isDirectMode: true });
  assert.equal(authIssue.secondaryActionKind, "switch-webview", "the issue still carries a secondary action for the drawer");
  const authPill = ux.renderTopbarRecoveryPill(acc({ authState: "logged_out" }), authIssue);
  assert.ok(authPill.includes(`class="alma-topbar-recovery-btn primary" type="button" data-recovery-action="relogin"`), "topbar pill keeps the primary relogin action");
  assert.ok(!authPill.includes('data-recovery-action="switch-webview"'), "secondary actions stay in the drawer, never in the topbar");
  assert.ok(authPill.includes("alma-topbar-recovery-link"), "a separate details link is offered");
  assert.equal(pill.split('data-recovery-action="open-drawer"').length - 1, 1, "when the secondary action is already open-drawer, no duplicate entry is rendered");
  assert.ok(pill.includes(`>详情</button>`), "the details link defaults to 详情 when the secondary action is something else");
  const diagPill = ux.renderTopbarRecoveryPill(acc(), pageError);
  assert.ok(diagPill.includes(`>查看诊断</button>`), "the details link reuses the secondary action label");
  assert.equal(diagPill.split('data-recovery-action="open-drawer"').length - 1, 1, "exactly one drawer entry");
  assert.ok(!diagPill.includes('class="alma-topbar-recovery-btn" type="button" data-recovery-action="open-drawer"'), "the secondary slot is not duplicated");
  // 抽屉已展开时不再渲染死按钮「详情」。
  const drawerOpenPill = ux.renderTopbarRecoveryPill(acc(), pageError, { drawerOpen: true });
  assert.ok(drawerOpenPill.includes('data-recovery-action="reload"'), "primary action stays visible while the drawer is open");
  assert.ok(!drawerOpenPill.includes("open-drawer") && !drawerOpenPill.includes("alma-topbar-recovery-link"), "no dead 详情 button once the drawer is open");
  const drawerOpenAuthPill = ux.renderTopbarRecoveryPill(acc({ authState: "logged_out" }), authIssue, { drawerOpen: true });
  assert.ok(!drawerOpenAuthPill.includes("open-drawer"), "drawerOpen suppresses the details link for every issue kind");
  assert.equal(ux.renderTopbarRecoveryPill(acc(), null), "");
  assert.equal(ux.renderTopbarRecoveryPill(null, evilIssue), "");

  const drawer = ux.renderDrawerRecoveryCard({ account: evil, issue: evilIssue, supportsDirectMode: true, isDirectMode: true, hasDraft: true });
  assert.ok(drawer.includes(`<div class="wx-drawer-card alma-drawer-recovery error" data-issue-kind="page_error">`));
  assert.match(drawer, /<span class="alma-drawer-recovery-badge error" title="&quot;&gt;&lt;img src=x onerror=bad&gt;&amp;&#39;">连接异常<\/span>\s*<span class="alma-drawer-draft-pill">已有本地草稿<\/span>/);
  assert.ok(drawer.includes(`<p class="alma-drawer-recovery-detail">${escaped}</p>`), "the concrete pageError is visible in the drawer");
  assert.ok(!drawer.includes('data-recovery-action="open-drawer"'), "the drawer never renders an open-drawer secondary button");
  assert.ok(!drawer.includes("alma-drawer-recovery-secondary"), "open-drawer secondary is filtered out of the drawer actions");
  // 已处于原生的账号：原生一档 disabled 且不带 data-recovery-action；网页一档仍可一键切换。
  assert.match(drawer, /class="alma-mode-seg-btn active" type="button" aria-pressed="true" disabled>原生<\/button>/);
  assert.match(drawer, /class="alma-mode-seg-btn" type="button" aria-pressed="false" data-recovery-action="switch-webview"[^>]*>网页<\/button>/);
  assert.ok(drawer.includes('data-recovery-action="switch-webview"'), "drawer offers a one-click web view switch");
  assert.equal(drawer.split('data-recovery-action="switch-direct"').length - 1, 0, "the active native button carries no recovery action");
  assert.equal(drawer.split("data-recovery-action=").length - 1, 2, "only the primary reload action and the inactive web switch remain");
  assert.ok(drawer.includes(ux.getConnectionModeExplainer(true)));
  assert.ok(!drawer.includes(untrusted));
  const webDrawer = ux.renderDrawerRecoveryCard({ account: acc(), issue: null, supportsDirectMode: true, isDirectMode: false, hasDraft: false });
  assert.ok(!webDrawer.includes("alma-drawer-recovery\""), "no recovery card without an issue");
  assert.match(webDrawer, /class="alma-mode-seg-btn active" type="button" aria-pressed="true" disabled>网页<\/button>/);
  assert.match(webDrawer, /class="alma-mode-seg-btn" type="button" aria-pressed="false" data-recovery-action="switch-direct"[^>]*>原生<\/button>/);
  assert.equal(webDrawer.split('data-recovery-action="switch-webview"').length - 1, 0, "the active web button carries no recovery action");
  assert.ok(webDrawer.includes(ux.getConnectionModeExplainer(false)));
  assert.ok(!webDrawer.includes("alma-drawer-draft-pill"));
  assert.equal(ux.renderDrawerRecoveryCard({ account: acc(), issue: null, supportsDirectMode: false, isDirectMode: true, hasDraft: false }), "", "pure native accounts without issues render nothing");

  assert.equal(ux.isFirstRunState({ accounts: [], groupChats: [], externalAgents: [] }), true);
  assert.equal(ux.isFirstRunState({ accounts: [], groupChats: [], externalAgents: undefined }), true);
  assert.equal(ux.isFirstRunState({ accounts: [acc()], groupChats: [], externalAgents: [] }), false);
  assert.equal(ux.isFirstRunState({ accounts: [], groupChats: [{ id: "g" }], externalAgents: [] }), false);
  assert.equal(ux.isFirstRunState({ accounts: [], groupChats: [], externalAgents: [{ id: "e" }] }), false);
  assert.equal(ux.isFirstRunState(null), false);
  const idle = { accounts: [acc()], groupChats: [], externalAgents: [], activeAccount: null, switchingAccount: null, activeGroupId: null };
  assert.equal(ux.shouldShowReturnToWorkStage(idle), true);
  assert.equal(ux.shouldShowReturnToWorkStage({ ...idle, activeAccount: { providerId: "muse", uuid: "one" } }), false);
  assert.equal(ux.shouldShowReturnToWorkStage({ ...idle, switchingAccount: { providerId: "muse", uuid: "one" } }), false);
  assert.equal(ux.shouldShowReturnToWorkStage({ ...idle, activeGroupId: "g" }), false);
  assert.equal(ux.shouldShowReturnToWorkStage({ ...idle, accounts: [] }), false, "first run shows onboarding instead");
  assert.equal(ux.shouldShowReturnToWorkStage(null), false);

  const targets = ["a", "b", "c", "d", "e"].map((uuid, idx) => ({
    account: acc({ uuid, alias: idx === 4 ? untrusted : `name-${uuid}` }), providerName: "Muse", providerIconHtml: icon, modeLabel: "网页模式",
    issue: idx === 1 ? quotaIssue : null,
  }));
  const stage = ux.renderReturnToWorkStage({ last: targets[0], quickAccounts: targets.slice(1), addProviderId: "muse" });
  assert.ok(stage.includes(`<div class="group-empty-chat alma-empty-hero alma-return-stage">`));
  assert.ok(stage.includes(`<div class="group-empty-title alma-hero-title">欢迎回来</div>`));
  assert.ok(stage.includes(ux.renderReturnToWorkStageHint()));
  assert.ok(stage.includes(`<button class="btn primary alma-return-resume-btn" type="button" data-resume-last-provider="muse" data-resume-last-uuid="a" title="继续上次：name-a">`));
  assert.equal(stage.split("data-resume-quick-provider").length - 1, 3, "at most three quick accounts");
  assert.ok(stage.includes(`data-resume-quick-uuid="b" data-resume-quick-index="0"`));
  assert.ok(stage.includes(`data-resume-quick-uuid="c" data-resume-quick-index="1"`));
  assert.ok(!stage.includes('data-resume-quick-uuid="e"'));
  assert.ok(stage.includes(`<span class="alma-return-quick-issue warn" title="${quotaIssue.detailText}">额度已满</span>`), "quick chips carry the issue badge");
  assert.ok(stage.includes(`<button class="wx-pill-btn" data-desktop-quick-add="muse" type="button">+ 新增账号</button>`));
  const noLast = ux.renderReturnToWorkStage({ quickAccounts: [targets[4], targets[3], targets[2], targets[1]] });
  assert.ok(noLast.includes("开始工作") && !noLast.includes("alma-return-resume-btn"));
  assert.ok(noLast.includes(`data-resume-quick-uuid="e" data-resume-quick-index="0" title="${escaped} · Muse">`), "quick account names are escaped in attributes");
  assert.ok(noLast.includes(`<span class="alma-return-quick-name">${escaped}</span>`));
  assert.ok(!noLast.includes(untrusted));
  assert.ok(noLast.includes('data-desktop-quick-add="muse"'), "add button falls back to the first quick account provider");
  assert.equal(ux.renderReturnToWorkStage({}).includes("alma-return-quick"), false);
  // 去重：传入与「继续上次」重复的账号时自动剔除，不会重复出现同一账号。
  const deduped = ux.renderReturnToWorkStage({ last: targets[0], quickAccounts: [targets[0], targets[1], targets[0], targets[2], targets[3]] });
  assert.equal(deduped.split("data-resume-last-provider").length - 1, 1, "continue button renders once");
  assert.equal(deduped.split("data-resume-quick-provider").length - 1, 3, "duplicate of last is dropped, still three other accounts");
  assert.ok(!deduped.includes('data-resume-quick-uuid="a"'), "the last account never repeats in quick chips");
  assert.ok(deduped.includes('data-resume-quick-uuid="b" data-resume-quick-index="0"'));
  assert.ok(deduped.includes('data-resume-quick-uuid="c" data-resume-quick-index="1"'));
  assert.ok(deduped.includes('data-resume-quick-uuid="d" data-resume-quick-index="2"'));
  const onlySame = ux.renderReturnToWorkStage({ last: targets[0], quickAccounts: [targets[0]] });
  assert.ok(onlySame.includes("alma-return-resume-btn") && !onlySame.includes("alma-return-quick"), "no quick section when every candidate duplicates last");

  const providers = [
    { id: "muse", name: "Muse", shortName: "Muse" }, { id: "hark", name: "Hark", shortName: "Hark" },
    { id: "custom", name: untrusted, shortName: untrusted, isCustom: true },
  ];
  const onboarding = ux.renderFirstRunOnboardingStage({ providers, logoHtml: '<img class="alma-onboarding-logo-img" src="/logos/x.png">' });
  assert.ok(onboarding.includes(`<div class="group-empty-chat alma-empty-hero alma-onboarding-stage">`));
  assert.ok(onboarding.includes('<img class="alma-onboarding-logo-img" src="/logos/x.png">'));
  assert.ok(onboarding.includes("欢迎使用 multi-muse") && onboarding.includes("多 AI 账号隔离工作台，打开即续聊"));
  assert.equal(onboarding.split('class="alma-onboarding-step-no"').length - 1, 3, "exactly three onboarding steps");
  for (const no of [1, 2, 3]) assert.ok(onboarding.includes(`<span class="alma-onboarding-step-no" aria-hidden="true">${no}</span>`));
  assert.ok(onboarding.includes('<button class="wx-pill-btn alma-onboarding-provider" data-desktop-quick-add="muse"'));
  assert.ok(onboarding.includes('<button class="wx-pill-btn alma-onboarding-provider" data-desktop-quick-add="hark"'));
  assert.ok(onboarding.includes('<button class="wx-pill-btn alma-onboarding-provider" data-desktop-quick-add="custom"'));
  assert.ok(onboarding.includes('data-desktop-quick-action="custom-provider"') && onboarding.includes('data-desktop-quick-action="external"'));
  assert.ok(onboarding.includes('data-desktop-quick-action="sync"'), "existing backups can be imported from the onboarding foot");
  assert.ok(onboarding.includes(ux.renderModeCompareText()));
  assert.ok(onboarding.includes(`<img class="alma-onboarding-provider-img full-bleed" src="/logos/muse.png" alt="" draggable="false" />`));
  assert.ok(onboarding.includes(`alma-onboarding-provider-initial" style="background:`), "custom sites fall back to a colored initial");
  assert.ok(!onboarding.includes(untrusted), "custom provider short name is escaped");
  assert.equal(ux.renderFirstRunOnboardingStage({ providers, maxProviders: 1 }).split("data-desktop-quick-add").length - 1, 1, "maxProviders caps the provider row");
  const fallback = ux.renderFirstRunOnboardingStage();
  assert.equal(fallback.split("data-desktop-quick-add").length - 1, ux.ONBOARDING_FALLBACK_PROVIDERS.length);
  assert.ok(fallback.includes('data-desktop-quick-add="dot"'));
  // 首用 3 步引导的 6 条中文 key 必须在 en.ts 中有英文映射（这些文案以变量传参给 renderOnboardingStep，静态扫描 t() 扫不到）。
  const enSource = readFileSync(new URL("../src/locales/en.ts", import.meta.url), "utf8");
  for (const key of [
    "添加一个平台账号",
    "选择下方平台快速添加，或添加自定义站点与 API · CLI 成员",
    "确认登录可用",
    "独立 WebView 隔离保存登录态，互不串号",
    "发出第一条消息",
    "之后按需开启代理池、多模型群聊与跨端加密同步",
  ]) {
    assert.ok(onboarding.includes(key), `onboarding stage must render ${key}`);
    assert.match(enSource, new RegExp(`^\\s*"${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}":\\s*"[^"]+"`, "m"), `en.ts must map ${key}`);
  }
}
console.log("Resume banner, topbar pill, drawer card, return stage and onboarding rendering (XSS-safe) passed.");

// ---------------------------------------------------------------------------
// 7. workbenchUx · 模式说明与双模型评审预设；英文口径
// ---------------------------------------------------------------------------
assert.equal(ux.renderModeBriefText(true), ux.getConnectionModeExplainer(true));
assert.equal(ux.renderModeBriefText(false), ux.getConnectionModeExplainer(false));
assert.match(ux.getConnectionModeExplainer(true), /^原生协议直连：/);
assert.match(ux.getConnectionModeExplainer(false), /^网页模式：/);
assert.ok(ux.renderModeSwitchDraftNote().includes("草稿"));
assert.match(ux.renderModeCompareText(), /网页模式.*原生协议直连/);
const dual = GROUP_WORKFLOW_PRESETS.find((p) => p.id === "dual_model_review");
assert.ok(dual, "dual-model review preset exists");
assert.equal(dual.name, "双模型评审");
assert.equal(dual.workflowMode, "review");
assert.match(dual.sharedContext, /两位模型独立审阅/);
assert.equal(new Set(GROUP_WORKFLOW_PRESETS.map((p) => p.id)).size, GROUP_WORKFLOW_PRESETS.length, "preset ids stay unique");
i18n.setLanguage("en");
assert.equal(ux.classifyAccountIssue({ account: acc({ authState: "logged_out" }), presenceState: "offline" }).badgeText, "Sign in again");
assert.equal(ux.classifyAccountIssue({ account: acc(), presenceState: "limited" }).badgeText, "Quota used up");
assert.equal(ux.classifyAccountIssue({ account: acc(), presenceState: "online", proxyHealth: { ok: false } }).badgeText, "Route unavailable");
assert.equal(ux.classifyAccountIssue({ account: acc(), presenceState: "offline", pageError: "boom" }).badgeText, "Connection error");
assert.match(ux.getConnectionModeExplainer(true), /^Native protocol mode/);
assert.ok(ux.renderFirstRunOnboardingStage().includes("Welcome to multi-muse"));
assert.ok(ux.renderReturnToWorkStage().includes("Get to work"));
assert.ok(ux.renderResumeLastBanner({ account: acc(), providerName: "Muse", providerIconHtml: icon, modeLabel: "" }).includes("Continue"));
assert.equal(i18n.t("双模型评审"), "Dual-model review");
i18n.setLanguage("zh-CN");
console.log("Mode explainers, dual-model review preset and English copy passed.");

// ---------------------------------------------------------------------------
// 8. Wave 2 集成接线（main.ts）：侧栏异常短标 / 顶栏胶囊 / 抽屉卡 / 引导舞台 / 弹窗与设置 / 委托钩子
// ---------------------------------------------------------------------------
{
  const mainSource = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const fn = (signature) => mainSource.match(new RegExp(`${signature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?\\n\\}`))?.[0] ?? "";
  // 侧栏账号行：精确短标 + warn / error 色调；存在 issue 的账号归入「需关注」。
  assert.ok(mainSource.includes("const issue = resolveAccountIssue(state, acc);"), "chats tab must classify each account row");
  assert.ok(mainSource.includes('presence.state === "limited" || Boolean(issue);'), "accounts with an issue join the attention group");
  assert.ok(mainSource.includes('<span class="alma-sb-alert ${issue.severity === "warn" ? "is-warn" : "is-error"}" title="${escapeHtml(issue.detailText)}">${escapeHtml(issue.badgeText)}</span>'));
  assert.ok(!mainSource.includes('<span class="alma-sb-alert" title="${escapeHtml(dotTitle)}">${tHtml("需登录")}</span>'), "the blanket 需登录 badge is gone");
  const metaPatch = mainSource.slice(mainSource.indexOf("function flushPendingMetaPatches(): void {"), mainSource.indexOf("function scheduleMetaPatch(evt: AccountMetaPatchEvent): void {"));
  assert.ok(metaPatch.includes('alertEl.className = `alma-sb-alert ${issue.severity === "warn" ? "is-warn" : "is-error"}`;'), "meta patches keep the same badge wording as full renders");
  assert.ok(!metaPatch.includes('alertEl.textContent = t("需登录");'));
  const resolveIssue = fn("function resolveAccountIssue(");
  assert.ok(resolveIssue.includes("proxyHealth: proxyHealthMap.get(proxyHealthKey(acc.providerId, acc.uuid)) ?? null,"), "sidebar / header classification carries proxy health");
  assert.ok(resolveIssue.includes("isDirectMode: usesNativeDirectStage(acc),"));
  // WebView 顶栏：内嵌恢复胶囊，移除 offline 时单独冒出的垃圾桶按钮；限额态的智能切号由胶囊承接。
  const stageArea = fn("function renderDesktopStageArea(");
  assert.ok(stageArea.includes("const recoveryPillHtml = renderTopbarRecoveryPill(displayAcc, resolveAccountIssue(state, displayAcc), {"), "pill passes the account issue into the topbar");
  assert.ok(stageArea.includes("drawerOpen: desktopDrawerOpen,"), "pill hides the dead 详情 button while the drawer is open");
  assert.ok(stageArea.includes("${recoveryPillHtml}\n          <div class=\"wx-stage-actions alma-topbar-actions\">"), "pill sits between the crumb and the actions inside the 42px header");
  assert.ok(!stageArea.includes('data-remove-uuid="${escapeHtml(displayAcc.uuid)}"'), "no delete button pops out of the top bar any more");
  assert.ok(stageArea.includes('presence.state === "limited" && !recoveryPillHtml'), "limit switch button defers to the recovery pill");
  // 详情抽屉：状态区下方渲染完整诊断卡（具体 pageError 可见 + 网页 ↔ 原生切换 + 草稿标记）。
  const drawer = fn("function renderDesktopDetailDrawer(");
  assert.ok(drawer.includes('data-remove-uuid="${escapeHtml(acc.uuid)}"'), "remove stays available in the drawer");
  assert.ok(drawer.includes("const drawerRecoveryHtml = renderDrawerRecoveryCard({"));
  for (const fragment of ["issue: drawerIssue,", "supportsDirectMode: accountSupportsDualStage(acc),", "isDirectMode: lightweight,", "hasDraft: Boolean(cueDirectDrafts[`${acc.providerId}:${acc.uuid}`]?.trim()),"]) {
    assert.ok(drawer.includes(fragment), `drawer recovery card must pass ${fragment}`);
  }
  assert.ok(drawer.includes("</div>\n        ${drawerRecoveryHtml}\n"), "recovery card renders right below the profile / status card");
  // 零账号 3 步引导与回到工作舞台接入 renderRightStage 默认空态分支。
  const rightStage = fn("function renderRightStage(");
  assert.ok(rightStage.includes("if (isFirstRunState(state)) {") && rightStage.includes("renderFirstRunOnboardingStage({"));
  assert.ok(rightStage.includes("if (shouldShowReturnToWorkStage(state)) {") && rightStage.includes("renderReturnToWorkStage({"));
  assert.ok(rightStage.includes("last: resolveResumeTarget(state, state.lastCommitted),") && rightStage.includes("quickAccounts: buildQuickResumeTargets(state),"));
  assert.ok(rightStage.indexOf("if (!provider.enabled) {") < rightStage.indexOf("if (isFirstRunState(state)) {"), "disabled providers keep their placeholder card");
  // 直连空聊说明与抽屉 / 建号弹窗同源。
  assert.ok(mainSource.includes(": getConnectionModeExplainer(true),"), "lightweight direct empty hint reuses the shared explainer");
  // 侧栏「继续上次」轻入口：仅 chats 分区、目标存在且平台启用、且不是当前激活账号时渲染。
  const resume = fn("function renderAlmaResumeBanner(");
  assert.ok(resume.includes('if (desktopTab !== "chats") return "";') && resume.includes("return renderResumeLastBanner(target);"));
  assert.ok(fn("function renderDesktopSidebar(").includes("resumeBannerHtml: renderAlmaResumeBanner(state),"));
  assert.ok(fn("function renderDesktopSidebar(").includes("searchExpanded: isAlmaSearchExpanded(),") && fn("function renderDesktopSidebar(").includes("listCount: countDesktopListEntries(bodyHtml),"));
  // 列表计数：代理池与账号 / 群聊 / 笔记一样从已渲染 bodyHtml 统计，搜索时与可见条目一致。
  const listCountFn = fn("function countDesktopListEntries(");
  assert.ok(listCountFn.includes('(bodyHtml.match(/class="wx-pool-card"/g) ?? []).length'), "pool count must follow the filtered markup, not the unfiltered state.proxyPools.length");
  assert.ok(!listCountFn.includes("state.proxyPools?.length"), "pool count must not bypass the search filter");
  // 常用账号去重：排除 lastCommitted（与「继续上次」大按钮不重复）。
  const quickFn = fn("function buildQuickResumeTargets(");
  assert.ok(quickFn.includes('!(a.providerId === state.lastCommitted?.providerId && a.uuid === state.lastCommitted?.uuid)'), "quick accounts must exclude lastCommitted");
  // 同态守卫：switch-webview / switch-direct 先比对账号当前模式，已是目标模式则直接 return。
  const modeGuardFn = fn("function accountAlreadyInMode(");
  assert.ok(modeGuardFn.includes("if (!accountSupportsDualStage(acc)) return true;"), "pure native platforms have no web mode to switch to");
  assert.ok(modeGuardFn.includes("return Boolean(acc.lightweightChat) === wantDirect;"), "dual-mode accounts compare the configured mode against the target");
  // 平台下拉选项选完后把焦点归还到触发器（同值不重绘与重绘后两条路径都要）。
  const filterStart = mainSource.indexOf('const chatFilterBtn = target.closest<HTMLElement>("[data-chat-filter]")');
  const filterBlock = mainSource.slice(filterStart, mainSource.indexOf("const desktopQuickAddBtn", filterStart));
  assert.ok(filterStart > 0 && filterBlock.length > 0, "chat filter delegation must exist");
  assert.ok(filterBlock.includes('chatFilterBtn.closest("#alma-platform-filter-menu")'), "must detect option clicks coming from the platform dropdown");
  assert.ok(filterBlock.includes('setAlmaPlatformFilterOpen(false, fromPlatformMenu ? "trigger" : "none")'), "closing the dropdown returns focus to the trigger for platform option clicks");
  assert.equal(filterBlock.split('document.querySelector<HTMLElement>("#alma-platform-filter-btn")?.focus({ preventScroll: true });').length - 1, 2, "focus returns to the trigger both without and after a re-render");
  // 拖拽折叠侧栏与钮折叠同口径：三弹层一并局部复位（不再遗留「更多」弹层）。
  const resizerStart = mainSource.indexOf("const attachSidebarResizer = (");
  const resizerBlock = mainSource.slice(resizerStart, mainSource.indexOf("attachSidebarResizer(\n", resizerStart + 10));
  assert.ok(resizerBlock.includes('closeSidebarPopoversExcept("quick-plus");'), "dragging the sidebar to collapse must also reset the more popover");
  assert.ok(!resizerBlock.includes("closeDesktopQuickMenuState();\n          almaPlatformFilterOpen = false;"), "the partial manual reset was replaced by the shared helper");
  // 建号 / 编辑弹窗：仅 rename + 真正支持网页 ↔ 原生切换的平台渲染「连接模式」开关（add_account 不接受 lightweightChat）。
  assert.ok(mainSource.includes("supportsLightweightChat: accountSupportsDualStage(modeTarget),"), "add / rename modal receives the connection-mode flag");
  assert.ok(fn("function renderModal(").includes('const modeTarget = modal.kind === "rename" ? modal.account : undefined;'));
  assert.equal(fn("function providerSupportsDualStage(").includes('return pid === "hark" || pid === "muse";'), true, "only Muse / Hark really toggle between web and native stages");
  // 设置页：版本 / 更新状态与备份入口。
  const renderModal = fn("function renderModal(");
  for (const fragment of ["appVersion: APP_VERSION,", "hasUpdate: Boolean(updateState.result?.hasUpdate),", "latestVersion: updateState.result?.latestVersion,", "updateChecking: updateState.checking,"]) {
    assert.ok(renderModal.includes(fragment), `settings modal deps must include ${fragment}`);
  }
  assert.ok(mainSource.includes('document.querySelector("#settings-check-update-btn")?.addEventListener("click"'), "settings check-update button is bound");
  assert.ok(mainSource.includes('if (btn.id === "settings-open-backup-btn" && modal.kind !== "none") {'), "backup entry closes settings before opening the sync modal");
  // 统一委托：[data-recovery-action] 覆盖全部 8 种动作；[data-resume-*] 切回工作台并打开会话。
  const recoveryStart = mainSource.indexOf('document.querySelectorAll<HTMLElement>("[data-recovery-action]")');
  const recoveryEnd = mainSource.indexOf('document.querySelectorAll<HTMLElement>("[data-resume-last-provider], [data-resume-quick-provider]")');
  assert.ok(recoveryStart > 0 && recoveryEnd > recoveryStart, "recovery / resume delegation must be bound inside bindEvents");
  const recoveryBlock = mainSource.slice(recoveryStart, recoveryEnd);
  for (const action of ["relogin", "switch-webview", "switch-direct", "retest-proxy", "edit-account", "reload", "open-drawer", "smart-switch"]) {
    assert.ok(recoveryBlock.includes(`action === "${action}"`), `recovery delegation must handle ${action}`);
  }
  assert.ok(recoveryBlock.includes('await callCommand("set_account_lightweight_chat", {'), "mode switches reuse set_account_lightweight_chat");
  assert.ok(recoveryBlock.includes('await callCommand("start_cue_browser_login", { uuid });') && recoveryBlock.includes('await callCommand("start_dot_browser_login", { uuid });'));
  // 小豆 relogin：走真实登录流（切会话 + 收起抽屉 + 拉起官方认证窗口），不再空跑 reload_account。
  assert.ok(recoveryBlock.includes('} else if (targetPid === "xiaodou") {'), "xiaodou relogin has its own branch");
  assert.ok(recoveryBlock.includes('await openAccountSession("xiaodou", uuid);'), "xiaodou relogin opens the account session so the login card renders");
  assert.ok(recoveryBlock.includes('xiaodouLoginTab = "sms";'), "xiaodou relogin focuses the sms login tab");
  assert.ok(recoveryBlock.includes('snapshot = await invoke<ManagerSnapshot>("open_xiaodou_sso_login", { uuid });'), "xiaodou relogin launches the official auth window");
  assert.ok(recoveryBlock.includes('if (accountAlreadyInMode(acc, wantDirect)) return;'), "mode switches must be a no-op when already in the target mode");
  assert.ok(!recoveryBlock.includes('enabled: action === "switch-direct",'), "the raw comparison is gone in favour of the guard");
  assert.ok(recoveryBlock.includes('await callCommand("reload_account", { providerId: targetPid, uuid }, optimistic);'));
  assert.ok(recoveryBlock.includes("await testSavedAccountRoute(acc, \"drawer\");"));
  assert.ok(recoveryBlock.includes("await handleSmartSwitchProvider(targetPid);"));
  assert.ok(recoveryBlock.includes('await setDesktopDrawerOpen(true);'));
  const resumeBlock = mainSource.slice(recoveryEnd, mainSource.indexOf("});", mainSource.indexOf("await openAccountSession(targetPid, uuid);")));
  assert.ok(resumeBlock.includes('desktopTab = "chats";') && resumeBlock.includes("await openAccountSession(targetPid, uuid);"));
}
console.log("main.ts integration wiring passed.");

// ---------------------------------------------------------------------------
// 9. alma-desktop.css：主导航变轻 / 列表顶栏轻触发器 / 激活层级 / 窄侧栏 / 新组件几何，且不越出桌面壳层
// ---------------------------------------------------------------------------
{
  const css = readFileSync(new URL("../src/styles/alma-desktop.css", import.meta.url), "utf8");
  const rule = (selector) => css.slice(css.indexOf(`${selector} {`)).split("}")[0];
  const modes = rule(".desktop-shell.wx-desktop .alma-sb-modes");
  assert.ok(!modes.includes("border-bottom"), "main nav drops the heavy bottom divider");
  assert.match(modes, /padding: 0 0 6px;/);
  assert.match(modes, /margin: 2px 8px 6px;/);
  const active = rule(".desktop-shell.wx-desktop .alma-sb-mode.active");
  assert.match(active, /background: color-mix\(in srgb, var\(--mm-text\) 6\.5%, transparent\);/);
  assert.match(active, /box-shadow: none;/);
  assert.match(active, /font-weight: 600;/);
  assert.ok(!active.includes("var(--mm-card-bg)"), "active nav row is no longer a floating card");
  const micro = rule(".desktop-shell.wx-desktop .alma-sb-mode-dot.micro");
  for (const decl of ["width: 6px;", "height: 6px;", "min-width: 6px;", "padding: 0;"]) assert.ok(micro.includes(decl), `micro dot must declare ${decl}`);
  const listHead = rule(".desktop-shell.wx-desktop .alma-sb-list-head");
  for (const decl of ["position: relative;", "display: flex;", "align-items: center;", "justify-content: space-between;", "gap: 6px;", "padding: 4px 10px 4px 12px;", "min-height: 28px;", "flex-shrink: 0;"]) {
    assert.ok(listHead.includes(decl), `list head must declare ${decl}`);
  }
  const filter = rule(".desktop-shell.wx-desktop .alma-platform-filter");
  assert.match(filter, /position: static;/);
  assert.match(filter, /padding: 0;/);
  const menu = rule(".desktop-shell.wx-desktop .alma-platform-menu");
  assert.match(menu, /left: 10px;/);
  assert.match(menu, /right: 10px;/);
  assert.match(menu, /top: calc\(100% \+ 2px\);/);
  const selectBtn = rule(".desktop-shell.wx-desktop .alma-platform-select-btn");
  for (const decl of ["width: auto;", "max-width: 128px;", "height: 24px;", "padding: 0 6px;", "border: none;", "background: transparent;", "box-shadow: none;", "font-size: 12px;"]) {
    assert.ok(selectBtn.includes(decl), `platform trigger must declare ${decl}`);
  }
  assert.ok(css.includes(".desktop-shell.wx-desktop .alma-sb-search[hidden] {\n  display: none !important;\n}"));
  const toggle = rule(".desktop-shell.wx-desktop .alma-icon-btn.alma-sb-search-toggle");
  assert.ok(toggle.includes("width: 24px;") && toggle.includes("height: 24px;"));
  const activeRow = rule(".desktop-shell.wx-desktop .alma-sb-scroll .alma-sb-row.active");
  assert.match(activeRow, /background: var\(--mm-list-active\);/);
  assert.match(activeRow, /color: var\(--mm-list-active-text, var\(--mm-text\)\);/);
  assert.match(activeRow, /inset 0 0 0 1px color-mix\(in srgb, var\(--mm-accent\) 16%, var\(--mm-border\)\)/);
  assert.ok(css.includes(".desktop-shell.wx-desktop .alma-sb-alert.is-warn {") && css.includes(".desktop-shell.wx-desktop .alma-sb-alert.is-error {"));
  assert.ok(css.includes(".desktop-shell.wx-desktop .alma-sidebar.is-narrow .alma-sb-quota {\n  display: none;\n}"), "narrow sidebars hide the quota micro pill");
  const narrowSelect = rule(".desktop-shell.wx-desktop .alma-sidebar.is-narrow .alma-platform-select-btn");
  assert.match(narrowSelect, /max-width: 112px;/, "narrow sidebars keep 全部平台 fully readable");
  assert.ok(css.includes(".desktop-shell.wx-desktop .alma-sidebar.is-narrow .alma-platform-select-btn .alma-platform-count {\n  display: none;\n}"), "narrow sidebars drop the duplicated count inside the trigger");
  const pill = rule(".desktop-shell.wx-desktop .alma-topbar-recovery");
  for (const decl of ["height: 26px;", "white-space: nowrap;", "min-width: 0;", "max-width: 240px;", "flex: 0 1 auto;", "overflow: hidden;"]) assert.ok(pill.includes(decl), `topbar recovery pill must declare ${decl}`);
  const pillBadge = rule(".desktop-shell.wx-desktop .alma-topbar-recovery-badge");
  for (const decl of ["flex: 0 1 auto;", "min-width: 0;", "overflow: hidden;", "text-overflow: ellipsis;"]) assert.ok(pillBadge.includes(decl), `topbar recovery badge must declare ${decl}`);
  assert.ok(css.includes(".desktop-shell.wx-desktop .wx-stage-header {\n  overflow: hidden;\n}"), "stage header clips overflow on narrow windows");
  assert.ok(css.includes(".desktop-shell.wx-desktop .alma-mode-seg-btn:disabled {"), "the disabled active mode button keeps its active look");
  for (const cls of ["alma-resume-strip", "alma-resume-btn", "alma-drawer-recovery", "alma-mode-seg", "alma-mode-seg-btn", "alma-mode-brief", "alma-mode-note", "alma-onboarding-stage", "alma-onboarding-step-no", "alma-return-resume-btn", "alma-return-quick-btn", "modal-conn-mode", "alma-settings-subsection", "settings-version-pill", "shortcut-status-pill.update", "shortcut-status-pill.checking"]) {
    assert.ok(css.includes(cls), `stylesheet must style ${cls}`);
  }
  // 作用域：所有规则都限定在 .desktop-shell.wx-desktop 下，不触碰 .wx-mobile，也不声明受保护布局变量或 mm-guard 层。
  assert.ok(!css.includes("@layer mm-guard"), "desktop stylesheet must not declare the guard layer");
  assert.doesNotMatch(css, /--mm-sidebar-w:|--mm-topbar-h:|--wx-rail-w:|--wx-list-w:|--wx-stage-header-pl:|--wx-list-search-pl:/, "protected layout variables must not be reassigned");
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  assert.ok(!withoutComments.includes(".wx-mobile"), "desktop stylesheet must never target the mobile shell");
  const blocks = withoutComments.replace(/@media[^{]*\{/, "").match(/([^{}]+)\{[^{}]*\}/g) ?? [];
  const offenders = blocks.map((b) => b.slice(0, b.indexOf("{")).trim()).filter((sel) => sel && !sel.startsWith("@") && !sel.includes(".desktop-shell.wx-desktop"));
  assert.deepEqual(offenders, [], "every desktop rule is scoped under .desktop-shell.wx-desktop");
  // 5 条几何红线未被改写：42px 顶栏 / 258px 抽屉 / 折叠归零仍由既有规则承载。
  assert.match(css, /\.desktop-shell\.wx-desktop \.wx-detail-drawer \{\s*width: 258px;/);
  assert.match(css, /\.desktop-shell\.wx-desktop \.alma-sidebar\.is-collapsed \{\s*width: 0;/);
  assert.match(css, /height: var\(--alma-topbar-h, 42px\);/);
}
console.log("alma-desktop.css visual hierarchy, new components and scoping passed.");

// ---------------------------------------------------------------------------
// 10. workspace/core.js：侧栏分组首现顺序与排序 / 跨组拖拽纯函数
// ---------------------------------------------------------------------------
{
  const acc = (uuid, sidebarGroup) => ({ providerId: "muse", uuid, sidebarGroup });
  const keysOf = (list) => list.map((a) => core.accountKey(a));
  const applyOrder = (list, keys) => {
    const byKey = new Map(list.map((a) => [core.accountKey(a), a]));
    return keys.map((k) => byKey.get(k));
  };
  const sectionIds = (list) =>
    core.sidebarAccountSections(list).sections.map((section) => section.id);

  // normalizeSidebarGroup：去控制字符与首尾空白，最多 16 个字符，空串归一为空分组。
  assert.equal(core.normalizeSidebarGroup(""), "");
  assert.equal(core.normalizeSidebarGroup(null), "");
  assert.equal(core.normalizeSidebarGroup("  主力\r\n工作\t "), "主力工作");
  assert.equal(
    core.normalizeSidebarGroup("一二三四五六七八九十一二三四五六七八"),
    "一二三四五六七八九十一二三四五六",
  );

  // existingSidebarGroups：按首次出现顺序去重，忽略空分组。
  const groupSource = [
    acc("u1", ""),
    acc("u2", "主力工作"),
    acc("u3", "  日常聊天 "),
    acc("u4", "主力工作"),
    acc("u5", ""),
    acc("u6", "备用"),
  ];
  assert.deepEqual(core.existingSidebarGroups(groupSource), ["主力工作", "日常聊天", "备用"]);
  assert.deepEqual(core.existingSidebarGroups([acc("x", ""), acc("y", "  ")]), []);

  // sidebarAccountSections：没有命名分组时保持平铺；有命名分组时「未分组」按首次出现顺序参与。
  const flatView = core.sidebarAccountSections([acc("a", ""), acc("b", "")]);
  assert.equal(flatView.grouped, false);
  assert.equal(flatView.sections.length, 1);
  assert.equal(flatView.sections[0].id, "");
  assert.equal(flatView.sections[0].label, "");
  assert.equal(flatView.sections[0].ungrouped, true);
  assert.deepEqual(flatView.sections[0].accounts.map((a) => a.uuid), ["a", "b"]);

  const mixedAccounts = [
    acc("a", ""),
    acc("b", "主力工作"),
    acc("c", "日常聊天"),
    acc("d", ""),
    acc("e", "主力工作"),
    acc("f", "备用"),
  ];
  const mixedView = core.sidebarAccountSections(mixedAccounts);
  assert.equal(mixedView.grouped, true);
  assert.deepEqual(
    mixedView.sections.map((s) => s.id),
    ["", "主力工作", "日常聊天", "备用"],
    "未分组应和命名分组一起按首次出现顺序排列（置顶）",
  );
  assert.deepEqual(
    mixedView.sections.map((s) => s.label),
    ["未分组", "主力工作", "日常聊天", "备用"],
  );
  assert.deepEqual(mixedView.sections.map((s) => s.ungrouped), [true, false, false, false]);
  assert.deepEqual(
    mixedView.sections.map((s) => s.accounts.map((a) => a.uuid)),
    [["a", "d"], ["b", "e"], ["c"], ["f"]],
  );
  assert.deepEqual(
    sectionIds([acc("x", "主力工作"), acc("y", ""), acc("z", "日常聊天")]),
    ["主力工作", "", "日常聊天"],
    "未分组也可位于中间",
  );

  // moveAccountOrder：平铺与分组内移动；不跨组，边界返回 null。
  const flatAccounts = [acc("a", ""), acc("b", ""), acc("c", "")];
  assert.deepEqual(core.moveAccountOrder(flatAccounts, "muse:b", -1), [
    "muse:b",
    "muse:a",
    "muse:c",
  ]);
  assert.deepEqual(core.moveAccountOrder(flatAccounts, "muse:b", 1), [
    "muse:a",
    "muse:c",
    "muse:b",
  ]);
  assert.equal(core.moveAccountOrder(flatAccounts, "muse:a", -1), null);
  assert.equal(core.moveAccountOrder(flatAccounts, "muse:c", 1), null);
  assert.equal(core.moveAccountOrder(flatAccounts, "muse:missing", 1), null);

  const groupedAccounts = [
    acc("a", "主力工作"),
    acc("b", "主力工作"),
    acc("c", "日常聊天"),
    acc("d", "日常聊天"),
    acc("e", ""),
  ];
  assert.deepEqual(core.moveAccountOrder(groupedAccounts, "muse:b", -1), [
    "muse:b",
    "muse:a",
    "muse:c",
    "muse:d",
    "muse:e",
  ]);
  assert.deepEqual(core.moveAccountOrder(groupedAccounts, "muse:c", 1), [
    "muse:a",
    "muse:b",
    "muse:d",
    "muse:c",
    "muse:e",
  ]);
  assert.equal(core.moveAccountOrder(groupedAccounts, "muse:a", -1), null);
  assert.equal(core.moveAccountOrder(groupedAccounts, "muse:b", 1), null);
  assert.equal(core.moveAccountOrder(groupedAccounts, "muse:d", 1), null);
  assert.equal(core.moveAccountOrder(groupedAccounts, "muse:e", -1), null);

  // moveGroupOrder：未分组上移与命名分组下移后，按返回 key 重排账号再渲染，
  // sidebarAccountSections 的展示顺序必须与预期完全一致。
  const renderAfterOrder = (list, keys) => {
    const reordered = applyOrder(list, keys);
    const view = core.sidebarAccountSections(reordered);
    return {
      keys: keysOf(reordered),
      ids: view.sections.map((s) => s.id),
      groups: view.sections.map((s) => s.accounts.map((a) => a.uuid)),
    };
  };
  const groupOrderAccounts = [
    acc("a", "主力工作"),
    acc("b", "主力工作"),
    acc("c", "备用"),
    acc("d", "备用"),
    acc("e", ""),
  ];
  assert.deepEqual(sectionIds(groupOrderAccounts), ["主力工作", "备用", ""]);
  const ungroupedUp = core.moveGroupOrder(groupOrderAccounts, "", -1);
  assert.deepEqual(ungroupedUp, ["muse:a", "muse:b", "muse:e", "muse:c", "muse:d"]);
  assert.deepEqual(renderAfterOrder(groupOrderAccounts, ungroupedUp), {
    keys: ["muse:a", "muse:b", "muse:e", "muse:c", "muse:d"],
    ids: ["主力工作", "", "备用"],
    groups: [["a", "b"], ["e"], ["c", "d"]],
  });
  const namedDown = core.moveGroupOrder(groupOrderAccounts, "主力工作", 1);
  assert.deepEqual(namedDown, ["muse:c", "muse:d", "muse:a", "muse:b", "muse:e"]);
  assert.deepEqual(renderAfterOrder(groupOrderAccounts, namedDown), {
    keys: ["muse:c", "muse:d", "muse:a", "muse:b", "muse:e"],
    ids: ["备用", "主力工作", ""],
    groups: [["c", "d"], ["a", "b"], ["e"]],
  });
  // 未分组位于中间时同样可上移 / 命名分组可下移。
  const middleGroupAccounts = [acc("a", "主力工作"), acc("b", ""), acc("c", "备用")];
  assert.deepEqual(sectionIds(middleGroupAccounts), ["主力工作", "", "备用"]);
  const middleUngroupedUp = core.moveGroupOrder(middleGroupAccounts, "", -1);
  assert.deepEqual(middleUngroupedUp, ["muse:b", "muse:a", "muse:c"]);
  assert.deepEqual(renderAfterOrder(middleGroupAccounts, middleUngroupedUp).ids, [
    "",
    "主力工作",
    "备用",
  ]);
  const middleRenamedDown = core.moveGroupOrder(middleGroupAccounts, "主力工作", 1);
  assert.deepEqual(middleRenamedDown, ["muse:b", "muse:a", "muse:c"]);
  assert.deepEqual(renderAfterOrder(middleGroupAccounts, middleRenamedDown).ids, [
    "",
    "主力工作",
    "备用",
  ]);
  assert.equal(core.moveGroupOrder(groupOrderAccounts, "主力工作", -1), null);
  assert.equal(core.moveGroupOrder(groupOrderAccounts, "", 1), null);
  assert.equal(core.moveGroupOrder(groupOrderAccounts, "不存在", 1), null);
  assert.equal(core.moveGroupOrder([acc("a", ""), acc("b", "")], "", 1), null);

  // computeDropAccountOrder：组内排序、跨组改分组、拖到分组头、无变化 noop。
  const dropAccounts = [
    acc("a", "主力工作"),
    acc("b", "主力工作"),
    acc("c", "日常聊天"),
    acc("d", ""),
  ];
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "muse:b", "after", undefined),
    {
      orderedKeys: ["muse:b", "muse:a", "muse:c", "muse:d"],
      nextGroup: "主力工作",
      groupChanged: false,
      orderChanged: true,
    },
  );
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "muse:b", "before", undefined),
    {
      orderedKeys: ["muse:a", "muse:b", "muse:c", "muse:d"],
      nextGroup: "主力工作",
      groupChanged: false,
      orderChanged: false,
    },
  );
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "muse:c", "after", undefined),
    {
      orderedKeys: ["muse:b", "muse:c", "muse:a", "muse:d"],
      nextGroup: "日常聊天",
      groupChanged: true,
      orderChanged: true,
    },
  );
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "muse:c", "before", undefined),
    {
      orderedKeys: ["muse:b", "muse:a", "muse:c", "muse:d"],
      nextGroup: "日常聊天",
      groupChanged: true,
      orderChanged: true,
    },
  );
  // 拖到「未分组」分组头：保留分组顺序，未分组已存在则加入并移到对应位置。
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "", "intoGroup", ""),
    {
      orderedKeys: ["muse:b", "muse:c", "muse:d", "muse:a"],
      nextGroup: "",
      groupChanged: true,
      orderChanged: true,
    },
  );
  // 拖到命名分组头：放入该分组末尾。
  const intoNamed = core.computeDropAccountOrder(
    dropAccounts,
    "muse:d",
    "主力工作",
    "intoGroup",
    "主力工作",
  );
  assert.deepEqual(intoNamed, {
    orderedKeys: ["muse:a", "muse:b", "muse:d", "muse:c"],
    nextGroup: "主力工作",
    groupChanged: true,
    orderChanged: true,
  });
  // 拖到自身且分组未变：noop。
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "muse:a", "after", undefined),
    {
      orderedKeys: ["muse:a", "muse:b", "muse:c", "muse:d"],
      nextGroup: "主力工作",
      groupChanged: false,
      orderChanged: false,
    },
  );
  // 目标不存在 / 被拖账号不存在：返回原顺序。
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:missing", "muse:a", "after", undefined),
    {
      orderedKeys: ["muse:a", "muse:b", "muse:c", "muse:d"],
      nextGroup: "",
      groupChanged: false,
      orderChanged: false,
    },
  );
  assert.deepEqual(
    core.computeDropAccountOrder(dropAccounts, "muse:a", "muse:none", "after", undefined),
    {
      orderedKeys: ["muse:a", "muse:b", "muse:c", "muse:d"],
      nextGroup: "主力工作",
      groupChanged: false,
      orderChanged: false,
    },
  );
  // 将唯一未分组账号拖入命名分组后，按结果重排并改组时应只保留仍非空的分组。
  const afterCross = core.computeDropAccountOrder(
    dropAccounts,
    "muse:d",
    "muse:a",
    "after",
    undefined,
  );
  assert.deepEqual(afterCross, {
    orderedKeys: ["muse:a", "muse:d", "muse:b", "muse:c"],
    nextGroup: "主力工作",
    groupChanged: true,
    orderChanged: true,
  });
  const crossApplied = applyOrder(dropAccounts, afterCross.orderedKeys).map((item) =>
    item.uuid === "d" ? { ...item, sidebarGroup: afterCross.nextGroup } : item,
  );
  assert.deepEqual(sectionIds(crossApplied), ["主力工作", "日常聊天"]);
  assert.deepEqual(
    core.sidebarAccountSections(crossApplied).sections[0].accounts.map((a) => a.uuid),
    ["a", "d", "b"],
  );
}
console.log("workspace/core.js sidebar grouping and ordering passed.");
console.log("All workbench UX checks passed.");
