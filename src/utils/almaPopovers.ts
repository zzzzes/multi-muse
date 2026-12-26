/**
 * Alma 侧栏局部弹层 / 搜索栏 / inert 的 DOM 同步与键盘焦点闭环（零外部依赖）。
 *
 * 覆盖 renderAlmaSidebar 中四类「只在 HTML 里体现为 class / aria-expanded / hidden 差异」的局部状态：
 *   1. 列表顶栏「平台筛选」下拉（#alma-platform-filter-btn + #alma-platform-filter-menu）
 *   2. 底栏「更多」弹层（#alma-more-menu-btn + #alma-more-popover）
 *   3. 列表顶栏搜索框（#alma-search-toggle-btn + #alma-sb-search-bar）
 *   4. 侧栏折叠态 `<aside class="alma-sidebar" inert>`（syncSidebarInertDom）
 *
 * 调用方只改状态 + 调用 sync* 函数局部同步 DOM，即可在不开合整壳的前提下完成开闭与焦点归还，
 * 不会打断键盘焦点；再用 stripVolatileSidebarMarkup 让 render() 的区域对比忽略这些已被局部同步的差异。
 *
 * 实现仅依赖 querySelector / setAttribute / classList / focus 等基础 DOM API，
 * 可在 headless DOM 或 Node 模拟 DOM 下单测；未命中目标 DOM 时返回 false，由调用方回退到整体重渲染。
 */

export type PlatformFilterFocusTarget = "active" | "first" | "trigger" | "none";
export type MorePopoverFocusTarget = "first" | "trigger" | "none";
export type SidebarSearchFocusTarget = "input" | "trigger" | "none";
/** 弹层被 Escape / Tab 收起的原因，供调用方决定是否把焦点归还触发器（Tab 通常保持浏览器默认顺序导航）。 */
export type PopoverCloseReason = "escape" | "tab";

export const PLATFORM_FILTER_TRIGGER_ID = "alma-platform-filter-btn";
export const PLATFORM_FILTER_MENU_ID = "alma-platform-filter-menu";
export const MORE_MENU_TRIGGER_ID = "alma-more-menu-btn";
export const MORE_POPOVER_ID = "alma-more-popover";
export const SEARCH_TOGGLE_ID = "alma-search-toggle-btn";
export const SEARCH_BAR_ID = "alma-sb-search-bar";
export const SEARCH_INPUT_ID = "desktop-search-input";

/** 平台筛选下拉的选项按钮（listbox option）。 */
export const PLATFORM_FILTER_OPTION_SELECTOR = '[role="option"]';
/** 底栏「更多」弹层的菜单项（menu item）。 */
export const MORE_MENU_ITEM_SELECTOR = '[role="menuitem"]';

const PLATFORM_FILTER_OPEN_CLASS = "open";
const MORE_MENU_OPEN_CLASS = "active";
const SEARCH_TOGGLE_OPEN_CLASS = "active";

// ---------------------------------------------------------------------------
// 基础 DOM 小工具（对模拟 DOM 保持宽容：缺少 classList / IDL 反射时回退到 attribute 操作）
// ---------------------------------------------------------------------------

function queryById<T extends HTMLElement>(root: ParentNode, id: string): T | null {
  return safeQuery<T>(root, `#${id}`);
}

/** 模拟 DOM 可能缺少 querySelector：此时视为未命中（返回 null），由调用方回退重渲染。 */
function safeQuery<T extends HTMLElement>(root: ParentNode, selector: string): T | null {
  return typeof root.querySelector === "function" ? root.querySelector<T>(selector) : null;
}

function setClass(el: Element, cls: string, on: boolean): void {
  const list = el.classList as DOMTokenList | undefined;
  if (list && typeof list.toggle === "function") {
    list.toggle(cls, on);
    return;
  }
  const tokens = (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  const has = tokens.includes(cls);
  if (on && !has) tokens.push(cls);
  if (!on && has) tokens.splice(tokens.indexOf(cls), 1);
  el.setAttribute("class", tokens.join(" "));
}

function setExpanded(el: HTMLElement, expanded: boolean): void {
  el.setAttribute("aria-expanded", expanded ? "true" : "false");
}

function setHidden(el: HTMLElement, hidden: boolean): void {
  if (hidden) el.setAttribute("hidden", "");
  else el.removeAttribute("hidden");
  // 同步 IDL 属性（真实浏览器会自动反射，模拟 DOM 不一定）。
  el.hidden = hidden;
}

function focusEl(el: HTMLElement | null | undefined): boolean {
  if (!el || typeof el.focus !== "function") return false;
  el.focus({ preventScroll: true });
  return true;
}

interface PopoverSyncSpec {
  triggerId: string;
  panelId: string;
  openClass: string;
  open: boolean;
  /** open === true 时用于解析要聚焦的元素；返回 null 表示不移动焦点。 */
  resolveFocusOnOpen?: (panel: HTMLElement) => HTMLElement | null;
  /** open === false 时是否把焦点归还触发器。 */
  focusTriggerOnClose: boolean;
}

function syncPopoverDom(root: ParentNode, spec: PopoverSyncSpec): boolean {
  const trigger = queryById<HTMLElement>(root, spec.triggerId);
  const panel = queryById<HTMLElement>(root, spec.panelId);
  if (!trigger || !panel) return false;
  setClass(trigger, spec.openClass, spec.open);
  setExpanded(trigger, spec.open);
  // 先显隐再聚焦：仍处于 hidden 子树内的 focus() 会被浏览器忽略。
  setHidden(panel, !spec.open);
  if (spec.open) {
    if (spec.resolveFocusOnOpen) focusEl(spec.resolveFocusOnOpen(panel));
  } else if (spec.focusTriggerOnClose) {
    focusEl(trigger);
  }
  return true;
}

// ---------------------------------------------------------------------------
// 三个弹层 / 搜索框的局部同步
// ---------------------------------------------------------------------------

/**
 * 同步平台筛选下拉：触发器 `.open` + `aria-expanded`，菜单 `hidden`。
 * - `open === true` 且 focusTarget 为 `"active"`（默认）：聚焦 `[role="option"][aria-selected="true"]`，找不到则聚焦首个 `[role="option"]`；
 *   `"first"`：聚焦首个选项；`"none"`：不移动焦点。
 * - `open === false` 且 focusTarget 为 `"trigger"`：显式把焦点归还 `#alma-platform-filter-btn`。
 *   注意 `"trigger"` 仅在收起时生效，展开时等同于 `"none"`。
 * @returns 是否命中触发器与菜单 DOM；false 表示当前未渲染平台下拉（非工作台分区 / 不足 2 个筛选项），调用方应回退重渲染。
 */
export function syncPlatformFilterPopoverDom(
  root: ParentNode,
  open: boolean,
  focusTarget: PlatformFilterFocusTarget = "active",
): boolean {
  let resolveFocusOnOpen: ((panel: HTMLElement) => HTMLElement | null) | undefined;
  if (open && focusTarget !== "none") {
    resolveFocusOnOpen = (panel) => {
      const first = () => panel.querySelector<HTMLElement>(PLATFORM_FILTER_OPTION_SELECTOR);
      return focusTarget === "active"
        ? panel.querySelector<HTMLElement>('[role="option"][aria-selected="true"]') ?? first()
        : first();
    };
  }
  return syncPopoverDom(root, {
    triggerId: PLATFORM_FILTER_TRIGGER_ID,
    panelId: PLATFORM_FILTER_MENU_ID,
    openClass: PLATFORM_FILTER_OPEN_CLASS,
    open,
    resolveFocusOnOpen,
    focusTriggerOnClose: focusTarget === "trigger",
  });
}

/**
 * 同步底栏「更多」弹层：触发器 `.active` + `aria-expanded`，弹层 `hidden`。
 * - `open === true` 且 focusTarget 为 `"first"`（默认）：聚焦首个 `[role="menuitem"]:not(:disabled)`；`"none"`：不移动焦点。
 * - `open === false` 且 focusTarget 为 `"trigger"`：把焦点归还 `#alma-more-menu-btn`。
 * @returns 是否命中触发器与弹层 DOM；false 时调用方应回退重渲染。
 */
export function syncMorePopoverDom(
  root: ParentNode,
  open: boolean,
  focusTarget: MorePopoverFocusTarget = "first",
): boolean {
  const resolveFocusOnOpen =
    open && focusTarget === "first"
      ? (panel: HTMLElement) => listMenuItems(panel, MORE_MENU_ITEM_SELECTOR)[0] ?? null
      : undefined;
  return syncPopoverDom(root, {
    triggerId: MORE_MENU_TRIGGER_ID,
    panelId: MORE_POPOVER_ID,
    openClass: MORE_MENU_OPEN_CLASS,
    open,
    resolveFocusOnOpen,
    focusTriggerOnClose: focusTarget === "trigger",
  });
}

/**
 * 同步列表顶栏搜索框：开关 `.active` + `aria-expanded`，`#alma-sb-search-bar` `hidden`。
 * - `open === true` 且 focusTarget 为 `"input"`（默认）：聚焦 `#desktop-search-input`；`"none"`：不移动焦点。
 * - `open === false` 且 focusTarget 为 `"trigger"`：把焦点归还 `#alma-search-toggle-btn`。
 * 注意：收起搜索框不会清空查询词；若查询词非空仍收起，列表会处于「不可见的过滤态」，调用方应收起时一并清空查询词
 * 或保持展开（renderAlmaSidebar 在未显式传 searchExpanded 时按查询词推断展开态）。
 * @returns 是否命中开关与搜索框 DOM；false 时调用方应回退重渲染。
 */
export function syncSidebarSearchBarDom(
  root: ParentNode,
  open: boolean,
  focusTarget: SidebarSearchFocusTarget = "input",
): boolean {
  const resolveFocusOnOpen =
    open && focusTarget === "input"
      ? () => queryById<HTMLElement>(root, SEARCH_INPUT_ID)
      : undefined;
  return syncPopoverDom(root, {
    triggerId: SEARCH_TOGGLE_ID,
    panelId: SEARCH_BAR_ID,
    openClass: SEARCH_TOGGLE_OPEN_CLASS,
    open,
    resolveFocusOnOpen,
    focusTriggerOnClose: focusTarget === "trigger",
  });
}

/**
 * 同步 `.alma-sidebar` 的 `inert`：折叠态置 inert（焦点 / 指针 / 可访问性树整体移除），展开态移除。
 * 仅处理 inert 属性；`is-collapsed` class 仍由 main.ts 的 applyDesktopSidebarDom 负责。
 * `root` 既可以是侧栏的祖先（document / .desktop-shell），也可以直接传入 `<aside class="alma-sidebar">` 自身。
 */
export function syncSidebarInertDom(root: ParentNode, sidebarVisible: boolean): void {
  const rootEl = root as Partial<Element>;
  const sidebar =
    typeof rootEl.matches === "function" && rootEl.matches(".alma-sidebar")
      ? (root as HTMLElement)
      : safeQuery<HTMLElement>(root, ".alma-sidebar");
  if (!sidebar) return;
  if (sidebarVisible) sidebar.removeAttribute("inert");
  else sidebar.setAttribute("inert", "");
  sidebar.inert = !sidebarVisible;
}

// ---------------------------------------------------------------------------
// 键盘焦点闭环（WAI-ARIA listbox / menu）
// ---------------------------------------------------------------------------

function isFocusableMenuItem(el: HTMLElement): boolean {
  return (
    (el as HTMLButtonElement).disabled !== true &&
    !el.hasAttribute("hidden") &&
    el.getAttribute("aria-disabled") !== "true"
  );
}

function listMenuItems(menu: HTMLElement, itemSelector: string): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(itemSelector)).filter(isFocusableMenuItem);
}

/** 当前焦点所在的菜单项下标：优先沿事件目标向上查找，兜底用 document.activeElement；找不到返回 -1。 */
function indexOfCurrentItem(ev: KeyboardEvent, menu: HTMLElement, items: HTMLElement[]): number {
  let node: HTMLElement | null | undefined = ev.target as HTMLElement | null | undefined;
  while (node && typeof node === "object") {
    const idx = items.indexOf(node);
    if (idx >= 0) return idx;
    if (node === menu) break;
    const parent: unknown = (node as { parentElement?: unknown }).parentElement;
    node = parent && typeof parent === "object" ? (parent as HTMLElement) : null;
  }
  const active =
    typeof document !== "undefined" && document.activeElement ? (document.activeElement as HTMLElement | null) : null;
  return active ? items.indexOf(active) : -1;
}

/**
 * 弹层内部的键盘路径（绑定在菜单容器 keydown 上）：
 * - ArrowDown / ArrowUp：下一项 / 上一项，首尾回绕；Home / End：首项 / 末项。以上均 `preventDefault()`。
 * - Escape：`preventDefault()` + `stopPropagation()` + `onCloseToTrigger("escape")`。
 * - Tab：`onCloseToTrigger("tab")`，不阻止默认 Tab，收起弹层避免焦点滞留。
 * - Enter / ` `：交由原生 `<button>` 触发 click，不合成点击（避免双重激活）。
 * @returns 事件是否已被本模块处理。
 */
export function handlePopoverMenuKeydown(
  ev: KeyboardEvent,
  menu: HTMLElement,
  itemSelector: string,
  onCloseToTrigger: (reason: PopoverCloseReason) => void,
): boolean {
  const key = ev.key;
  if (key === "Escape") {
    ev.preventDefault();
    ev.stopPropagation();
    onCloseToTrigger("escape");
    return true;
  }
  if (key === "Tab") {
    onCloseToTrigger("tab");
    return true;
  }
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return false;
  const items = listMenuItems(menu, itemSelector);
  if (items.length === 0) return false;
  ev.preventDefault();
  const current = indexOfCurrentItem(ev, menu, items);
  const last = items.length - 1;
  let next: number;
  if (key === "Home") next = 0;
  else if (key === "End") next = last;
  else if (key === "ArrowDown") next = current < 0 || current >= last ? 0 : current + 1;
  else next = current <= 0 ? last : current - 1;
  focusEl(items[next]);
  return true;
}

// ---------------------------------------------------------------------------
// 区域对比归一化
// ---------------------------------------------------------------------------

interface VolatileTagRule {
  id: string;
  removeClasses?: readonly string[];
  setAttrs?: ReadonlyArray<readonly [string, string]>;
  removeAttrs?: readonly string[];
}

/** 会被 sync* 函数局部同步、因此可被区域对比忽略的元素及其「收起态」归一化规则。 */
const VOLATILE_TAG_RULES: readonly VolatileTagRule[] = [
  { id: PLATFORM_FILTER_TRIGGER_ID, removeClasses: [PLATFORM_FILTER_OPEN_CLASS], setAttrs: [["aria-expanded", "false"]] },
  { id: PLATFORM_FILTER_MENU_ID, removeAttrs: ["hidden"] },
  { id: MORE_MENU_TRIGGER_ID, removeClasses: [MORE_MENU_OPEN_CLASS], setAttrs: [["aria-expanded", "false"]] },
  { id: MORE_POPOVER_ID, removeAttrs: ["hidden"] },
  { id: SEARCH_TOGGLE_ID, removeClasses: [SEARCH_TOGGLE_OPEN_CLASS], setAttrs: [["aria-expanded", "false"]] },
  { id: SEARCH_BAR_ID, removeAttrs: ["hidden"] },
];

// 仅匹配开始标签：标签名 + 若干「无值属性 | 带双引号值的属性」+ 可选自闭合斜杠。侧栏模板的所有属性值均为双引号且已转义。
const OPENING_TAG_RE = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'=<>`]+(?:="[^"]*")?)*)\s*(\/?)>/g;
const ATTR_RE = /\s+([^\s"'=<>`]+)(?:="([^"]*)")?/g;

function parseAttrs(attrText: string): Map<string, string | null> {
  const attrs = new Map<string, string | null>();
  for (const match of attrText.matchAll(ATTR_RE)) {
    attrs.set(match[1], match[2] === undefined ? null : match[2]);
  }
  return attrs;
}

function serializeAttrs(attrs: Map<string, string | null>): string {
  let out = "";
  for (const [name, value] of attrs) out += value === null ? ` ${name}` : ` ${name}="${value}"`;
  return out;
}

function removeClassToken(attrs: Map<string, string | null>, cls: string): void {
  const value = attrs.get("class");
  if (value === null || value === undefined) return;
  const tokens = value.split(/\s+/).filter((tok) => tok && tok !== cls);
  if (tokens.length === 0) attrs.delete("class");
  else attrs.set("class", tokens.join(" "));
}

/**
 * 把侧栏 HTML 中已被 sync* 局部同步的开闭态归一化为「收起态」：
 * 平台下拉 / 更多弹层 / 搜索开关去掉 open class 并把 aria-expanded 置 false，对应面板移除 hidden。
 * 用于 main.ts 对比 `lastDesktopRegions.sidebar` 时忽略这些差异，避免后台推送刷新时整壳重建打断键盘焦点。
 *
 * 不处理 `is-collapsed` / `inert`（由 `sidebarVisible` 单独对比）与查询词 / 清除按钮（属于内容变化，应正常重建）。
 * 建议调用方在判定「核心区域未变化」后，用 focusTarget `"none"` 再调一次各 sync* 函数把 DOM 重新对齐到当前状态，
 * 防止状态已改但 DOM 未同步时被归一化对比掩盖。
 */
export function stripVolatileSidebarMarkup(html: string): string {
  if (!html) return html;
  return html.replace(OPENING_TAG_RE, (whole: string, name: string, attrText: string, selfClose: string) => {
    const attrs = parseAttrs(attrText);
    const id = attrs.get("id");
    const rule = VOLATILE_TAG_RULES.find((r) => r.id === id);
    if (!rule) return whole;
    for (const cls of rule.removeClasses ?? []) removeClassToken(attrs, cls);
    for (const attr of rule.removeAttrs ?? []) attrs.delete(attr);
    for (const [k, v] of rule.setAttrs ?? []) attrs.set(k, v);
    return `<${name}${serializeAttrs(attrs)}${selfClose}>`;
  });
}
