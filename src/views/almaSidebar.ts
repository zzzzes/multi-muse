import { escapeHtml, t, tHtml } from "../i18n";
import {
  ICON_CHAT_BUBBLE,
  ICON_CONTACTS_RAIL,
  ICON_DASHBOARD,
  ICON_MORE_DOTS,
  ICON_NOTEBOOK,
  ICON_POOL_RAIL,
  ICON_SEARCH,
  ICON_SETTINGS,
  ICON_SIDEBAR_TOGGLE,
  ICON_SKIN,
  ICON_SYNC,
  ICON_UPDATE,
  renderAppLogoSvg,
} from "../constants/ui";
import type {
  AccountRecord,
  ManagerSnapshot,
  ThemeMode,
  ThemePluginPackage,
} from "../types";
import { findAccountPageError, groupHasNeedsAuth } from "../utils/accountHelpers";
import { getUnreadCount, totalUnreadCount, unreadKeyForGroup } from "../utils/unread";
import {
  listBuiltinThemePlugins,
  loadActiveThemePluginId,
  resolveThemePlugin,
} from "../utils/themePlugins";

/**
 * Alma 单统一侧栏（桌面端）。
 *
 * 结构固定为 5 段：顶部标题带 / 按行竖向主导航 / 轻量检索 + 平台筛选下拉 / 主滚动列表 / 极简底栏。
 * 渲染结果为两个根节点：`<aside class="alma-sidebar wx-middle-col">` 与 `<div id="alma-sidebar-resizer">`，
 * 由 main.ts 与 `<main class="wx-stage">` 共同组成桌面壳层的 3 个子节点。
 * 所有原有交互 ID / data-* 钩子全部保留，仅视觉与结构精简。
 */

export type RailTabId = "chats" | "groups" | "pools" | "notes";

export interface RailSyncIndicator {
  dotClass: "online" | "connecting" | "idle";
  tooltip: string;
}

export interface AlmaFilterPill {
  id: string;
  label: string;
  hasUnread: boolean;
  hasAlert: boolean;
  /** 该筛选项下的真实条目数（账号数 / 群聊数），用于下拉触发器与选项的克制数字微标。 */
  count?: number;
  /** 可信的 14px 平台图标 HTML（由 main.ts 的 renderProviderLogo 等构造，不经过用户输入）。 */
  iconHtml?: string;
}

export interface AlmaSidebarRenderParams {
  state: ManagerSnapshot;
  platform?: ManagerSnapshot["platform"];
  desktopTab?: RailTabId;
  sidebarVisible?: boolean;
  sidebarWidth?: number;
  searchPlaceholder?: string;
  searchQuery?: string;
  filterPills?: readonly AlmaFilterPill[];
  activeFilterId?: string;
  /** 「平台筛选」下拉菜单展开态（仅 desktopTab === "chats" 且 pills.length > 1 时渲染）。 */
  platformFilterMenuOpen?: boolean;
  isMacCmd?: boolean;
  /** @deprecated 旧「平台收纳」浮层已移除，字段仅为兼容外部调用保留，不再参与渲染。 */
  railAppsPickerOpen?: boolean;
  /** @deprecated 旧「平台收纳」勾选列表已移除，字段仅为兼容外部调用保留，不再参与渲染。 */
  pinnedRailProviders?: string[];
  quickMenuHtml?: string;
  conflictsHtml?: string;
  bodyHtml?: string;
  moreMenuOpen?: boolean;
  alertCount?: number;
  themeMode: ThemeMode;
  themeLabelText: string;
  themeIconSvg: string;
  hasUpdate: boolean;
  latestVersion?: string;
  syncInd?: RailSyncIndicator | null;
  themePlugins?: readonly ThemePluginPackage[];
  activeThemePluginId?: string;
  themePluginName?: string;
}

const ICON_PLUS_SB = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const ICON_REFRESH_SB = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.5 2v6h-6"/><path d="M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>`;

/** 「全部平台」的 4 格极简图标（14px，单色），同时供 main.ts 构造 "all" 筛选项的 iconHtml。 */
export const ICON_PLATFORM_ALL = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;
const ICON_PLATFORM_CHEVRON = `<svg class="alma-platform-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
const ICON_PLATFORM_CHECK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;

const MODE_TABS: ReadonlyArray<{ id: RailTabId; label: string; title: string; icon: string }> = [
  { id: "chats", label: "工作台", title: "消息与对话", icon: ICON_CHAT_BUBBLE },
  { id: "groups", label: "群聊", title: "群聊（已创建的多 AI 协同群组）", icon: ICON_CONTACTS_RAIL },
  { id: "pools", label: "代理池", title: "代理池路由", icon: ICON_POOL_RAIL },
  { id: "notes", label: "笔记", title: "全局笔记本（跨端同步 Markdown 备忘与 AI 摘录）", icon: ICON_NOTEBOOK },
];

function renderModeDot(badge: number, alert: boolean): string {
  if (badge <= 0) return "";
  return `<span class="alma-sb-mode-dot ${alert ? "alert" : "unread"}" data-count="${badge}" aria-label="${escapeHtml(String(badge))}">${badge > 9 ? "9+" : badge}</span>`;
}

function renderPlatformIcon(p: AlmaFilterPill): string {
  return `<span class="alma-platform-ico">${p.id === "all" ? ICON_PLATFORM_ALL : p.iconHtml ?? ""}</span>`;
}

function renderPlatformCount(p: AlmaFilterPill): string {
  return typeof p.count === "number" ? `<span class="alma-platform-count">${p.count}</span>` : "";
}

/** 下拉菜单中的单个平台选项：14px 图标 + 名称 + 未读/告警微点 + 数量 + 选中态轻量勾选。 */
function renderPlatformOption(p: AlmaFilterPill, active: boolean): string {
  const dotHtml = !active && p.hasUnread
    ? `<i class="alma-platform-opt-dot unread" aria-hidden="true"></i>`
    : !active && p.hasAlert
      ? `<i class="alma-platform-opt-dot alert" aria-hidden="true"></i>`
      : "";
  return `<button class="alma-platform-opt ${active ? "active" : ""}" data-chat-filter="${escapeHtml(p.id)}" role="option" aria-selected="${active}" title="${escapeHtml(p.label)}" type="button">${renderPlatformIcon(p)}<span class="alma-platform-opt-label">${p.id === "all" ? tHtml("全部平台") : escapeHtml(p.label)}</span>${dotHtml}${renderPlatformCount(p)}<span class="alma-platform-check" aria-hidden="true">${active ? ICON_PLATFORM_CHECK : ""}</span></button>`;
}

export function renderAlmaSidebar(params: AlmaSidebarRenderParams): string {
  const { state, themeMode, themeLabelText, themeIconSvg, hasUpdate, latestVersion } = params;
  const desktopTab = params.desktopTab ?? "chats";
  const sidebarVisible = params.sidebarVisible ?? true;
  const isMac = params.platform === "macos";
  const isMacCmd = params.isMacCmd ?? false;
  const platformFilterMenuOpen = params.platformFilterMenuOpen ?? false;
  const moreMenuOpen = params.moreMenuOpen ?? false;
  const alertCount = params.alertCount ?? 0;
  const searchQuery = params.searchQuery ?? "";
  const syncInd = params.syncInd ?? null;

  const installedThemes = params.themePlugins ?? listBuiltinThemePlugins();
  const activeTheme = resolveThemePlugin(
    installedThemes,
    params.activeThemePluginId ?? loadActiveThemePluginId()
  );
  const activeThemeName =
    params.themePluginName ?? t(activeTheme.nameZh || activeTheme.name);

  const enabledProviders = new Set(
    state.providers.filter((p) => p.enabled).map((p) => p.id)
  );
  const anyGroupNeedsAuth = state.groupChats.some(groupHasNeedsAuth);
  const needsAuthCount = state.accounts.filter((a: AccountRecord) =>
    enabledProviders.has(a.providerId) &&
    (a.authState === "logged_out" || Boolean(findAccountPageError(state, a)))
  ).length;
  const unreadTotal = totalUnreadCount();
  const workspaceBadge = unreadTotal > 0 ? unreadTotal : (anyGroupNeedsAuth ? 1 : 0) + needsAuthCount;
  const workspaceAlert = anyGroupNeedsAuth || needsAuthCount > 0;
  const groupUnreadCount = state.groupChats.reduce(
    (sum, g) => sum + getUnreadCount(unreadKeyForGroup(g.id)),
    0
  );

  const modeBtn = (tab: (typeof MODE_TABS)[number], badge: number, alert: boolean) => {
    const active = desktopTab === tab.id;
    return `
      <button class="alma-sb-mode ${active ? "active" : ""}" data-desktop-tab="${tab.id}" role="tab" aria-selected="${active}" title="${tHtml(tab.title)}" type="button">
        <span class="alma-sb-mode-ico">${tab.icon}</span>
        <span class="alma-sb-mode-label">${tHtml(tab.label)}</span>
        ${renderModeDot(badge, alert)}
      </button>
    `;
  };

  // 平台筛选下拉：仅在工作台分区且存在多个筛选项时渲染，取代旧横向芯片条与「平台收纳」二级浮层。
  const pills = params.filterPills ?? [];
  const activeFilterId = params.activeFilterId ?? "all";
  const activePill = pills.find((p) => p.id === activeFilterId) ?? pills[0];
  const platformFilterHtml =
    desktopTab === "chats" && pills.length > 1 && activePill
      ? `
        <div class="alma-platform-filter">
          <button id="alma-platform-filter-btn" class="alma-platform-select-btn ${platformFilterMenuOpen ? "open" : ""}" type="button" aria-haspopup="listbox" aria-expanded="${platformFilterMenuOpen}" aria-label="${tHtml("按平台筛选")}" title="${tHtml("按平台筛选")}">
            ${renderPlatformIcon(activePill)}
            <span class="alma-platform-select-label">${activePill.id === "all" ? tHtml("全部平台") : escapeHtml(activePill.label)}</span>
            ${renderPlatformCount(activePill)}
            ${ICON_PLATFORM_CHEVRON}
          </button>
          <div id="alma-platform-filter-menu" class="alma-platform-menu" role="listbox" aria-label="${tHtml("平台筛选")}"${platformFilterMenuOpen ? "" : " hidden"}>
            ${pills.map((p) => renderPlatformOption(p, p.id === activeFilterId)).join("")}
          </div>
        </div>
      `
      : "";

  const moreDot = hasUpdate || syncInd?.dotClass === "online" || Boolean(state.globalShortcutError);
  const syncTitle = syncInd ? syncInd.tooltip : t("跨设备多端加密同步");
  const settingsTitle = state.globalShortcutError
    ? state.globalShortcutError
    : t("托盘常驻与全局快捷键设置");

  return `
    <aside class="alma-sidebar middle-column wx-middle-col ${sidebarVisible ? "" : "is-collapsed"}" aria-label="${tHtml("主导航")}">
      <div class="alma-sb-head" data-wx-drag="1">
        <div class="alma-sb-brand" data-wx-drag="1">
          ${isMac ? "" : `<span class="alma-sb-brand-img-wrap">${renderAppLogoSvg("alma-sb-brand-img")}</span><span class="alma-sb-brand-name">multi-muse</span>`}
        </div>
        <div class="alma-sb-head-actions">
          <button id="wx-sidebar-collapse-btn" class="alma-icon-btn alma-sb-collapse-btn" type="button" title="${tHtml("收起侧边栏")}" aria-label="${tHtml("收起侧边栏")}" data-alma-action="toggle-sidebar">${ICON_SIDEBAR_TOGGLE}</button>
          <button id="desktop-cmd-palette-btn" class="alma-icon-btn alma-sb-cmd-btn" type="button" title="${tHtml("打开全局命令面板 ({0})", isMacCmd ? "⌘K" : "Ctrl+K")}" data-alma-action="open-cmd-palette">${ICON_SEARCH}</button>
          <button id="desktop-quick-plus-btn" class="alma-icon-btn alma-sb-plus-btn" type="button" title="${tHtml("快速新建 / 管理")}" aria-haspopup="menu" data-alma-action="toggle-quick-plus">${ICON_PLUS_SB}</button>
        </div>
      </div>
      <nav class="alma-sb-modes alma-sb-nav" role="tablist" aria-label="${tHtml("工作台分区")}">
        ${modeBtn(MODE_TABS[0], workspaceBadge, workspaceAlert)}
        ${modeBtn(MODE_TABS[1], groupUnreadCount, false)}
        ${modeBtn(MODE_TABS[2], 0, false)}
        ${modeBtn(MODE_TABS[3], 0, false)}
      </nav>
      <div class="alma-sb-search">
        <div class="wx-search-box alma-sb-search-box">
          <span class="wx-search-icon">${ICON_SEARCH}</span>
          <input id="desktop-search-input" class="wx-search-input" type="text" placeholder="${escapeHtml(params.searchPlaceholder ?? t("搜索会话 / 群聊…"))}" value="${escapeHtml(searchQuery)}" autocomplete="off" />
          ${searchQuery ? `<button id="desktop-search-clear" class="wx-search-clear" title="${tHtml("清除搜索")}" type="button">×</button>` : ""}
        </div>
      </div>
      ${platformFilterHtml}
      ${params.quickMenuHtml ?? ""}
      ${params.conflictsHtml ?? ""}
      <div class="wx-list-scroll account-list alma-sb-scroll">
        ${params.bodyHtml ?? ""}
      </div>
      <div class="alma-sb-footer">
        <div class="alma-sb-footer-left">
          <button id="alma-more-menu-btn" class="alma-icon-btn alma-more-btn ${moreMenuOpen ? "active" : ""}" type="button" title="${tHtml("更多功能")}" aria-label="${tHtml("更多功能")}" aria-haspopup="menu" aria-expanded="${moreMenuOpen}">${ICON_MORE_DOTS}${moreDot ? `<i class="alma-more-dot" aria-hidden="true"></i>` : ""}</button>
          <div id="alma-more-popover" class="alma-more-popover" role="menu" aria-label="${tHtml("更多功能")}"${moreMenuOpen ? "" : " hidden"}>
            <button id="open-dashboard-btn" class="alma-more-item" data-alert-count="${alertCount}" role="menuitem" type="button">${ICON_DASHBOARD}<span>${tHtml("数据看板")}</span>${alertCount > 0 ? `<span class="alma-more-item-badge">${alertCount > 99 ? "99+" : alertCount}</span>` : ""}</button>
            <button id="sync-all-btn" class="alma-more-item" role="menuitem" type="button">${ICON_REFRESH_SB}<span>${tHtml("一键刷新全部状态")}</span></button>
            <button id="sync-btn" class="alma-more-item" role="menuitem" type="button" title="${escapeHtml(syncTitle)}">${ICON_SYNC}<span>${tHtml("跨设备多端加密同步")}</span>${syncInd ? `<i class="sync-rail-dot ${syncInd.dotClass}" aria-hidden="true"></i>` : ""}</button>
            <button id="skin-toggle-btn" class="alma-more-item" role="menuitem" type="button" data-action="cycle-theme-plugin" data-theme-plugin-current="${escapeHtml(activeTheme.id)}" title="${tHtml("切换主题插件（当前：{0}）", activeThemeName)}">${ICON_SKIN}<span>${tHtml("主题插件")}</span><span class="alma-more-item-sub">${escapeHtml(activeThemeName)}</span></button>
            <button id="check-update-btn" class="alma-more-item ${hasUpdate ? "has-update" : ""}" role="menuitem" type="button" title="${hasUpdate ? tHtml("发现新版本 v{0}（点击更新）", latestVersion || "") : t("检查更新")}">${ICON_UPDATE}<span>${hasUpdate ? tHtml("新版 v{0}", latestVersion || "") : tHtml("检查更新")}</span>${hasUpdate ? `<i class="update-dot" aria-hidden="true"></i>` : ""}</button>
          </div>
        </div>
        <div class="alma-sb-footer-right">
          <button id="theme-toggle-btn" class="alma-icon-btn alma-theme-btn" type="button" title="${tHtml("外观主题：{0}（点击切换）", themeLabelText)}" data-theme-mode="${escapeHtml(themeMode)}" aria-label="${tHtml("外观主题：{0}（点击切换）", themeLabelText)}">${themeIconSvg}</button>
          <button id="settings-btn" class="alma-icon-btn alma-settings-btn ${state.globalShortcutError ? "has-warn" : ""}" type="button" title="${escapeHtml(settingsTitle)}" aria-label="${tHtml("设置")}">${ICON_SETTINGS}${state.globalShortcutError ? `<span class="warn-dot" aria-hidden="true"></span>` : ""}</button>
        </div>
      </div>
    </aside>
    <div id="alma-sidebar-resizer" class="wx-col-resizer alma-sidebar-resizer" title="${tHtml("拖拽缩放侧边栏宽度（双击恢复默认，拖至最左收起）")}"></div>
  `;
}

/**
 * 侧栏折叠时嵌入舞台顶栏 / 拖拽条的「展开侧栏 + 搜索 + 新建」紧凑图标簇。
 * 注意：折叠态下 `<aside class="alma-sidebar is-collapsed">` 仍在 DOM 中并保留了
 * `#wx-sidebar-collapse-btn` / `#desktop-cmd-palette-btn` / `#desktop-quick-plus-btn`，
 * 因此这里必须使用独立 ID，避免重复 ID 导致 querySelector 只绑到隐藏侧栏里的那组。
 * 三处按钮统一通过 `data-alma-action` 由 main.ts 以 querySelectorAll 全量绑定。
 */
export function renderAlmaStageCluster(isMacCmd: boolean): string {
  return `
    <div class="alma-topbar-cluster" data-alma-cluster="collapsed">
      <button id="alma-stage-expand-btn" class="alma-icon-btn is-collapsed" type="button" title="${tHtml("展开侧边栏")}" aria-label="${tHtml("展开侧边栏")}" data-alma-action="toggle-sidebar">${ICON_SIDEBAR_TOGGLE}</button>
      <button id="alma-stage-cmd-btn" class="alma-icon-btn" type="button" title="${tHtml("打开全局命令面板 ({0})", isMacCmd ? "⌘K" : "Ctrl+K")}" aria-label="${tHtml("打开全局命令面板")}" data-alma-action="open-cmd-palette">${ICON_SEARCH}</button>
      <button id="alma-stage-plus-btn" class="alma-icon-btn" type="button" title="${tHtml("快速新建 / 管理")}" aria-haspopup="menu" aria-label="${tHtml("快速新建 / 管理")}" data-alma-action="toggle-quick-plus">${ICON_PLUS_SB}</button>
    </div>
  `;
}
