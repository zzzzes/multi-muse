import { escapeHtml, getLanguage, t, tBackend, tHtml } from "../i18n";
import { REPLY_SOUND_PRESETS } from "../constants/ui";
import type { ModalMode, SettingsTab } from "../state/uiTypes";
import type { ManagerSnapshot, ThemePluginLoadError, ThemePluginPackage } from "../types";
import { isMobilePlatform, supportsAccountProxy } from "../utils/accountHelpers";
import { resolveReplySoundPreset } from "../utils/sound";
import {
  listBuiltinThemePlugins,
  loadActiveThemePluginId,
  resolveThemePlugin,
  themePluginDisplayDescription,
  themePluginDisplayName,
  themePluginPreviewFor,
} from "../utils/themePlugins";

export const ALMA_SETTINGS_MODAL_CLASS = "alma-settings-modal";
export const SETTINGS_SEARCH_INPUT_ID = "settings-search-input";
export const SETTINGS_SEARCH_EMPTY_CLASS = "settings-search-empty";
/** Marks a top-level settings block (card / panel / collapsible) so search can hide it without re-render. */
export const SETTINGS_SEARCH_BLOCK_ATTR = "data-settings-item";
export const SETTINGS_SEARCH_CLEAR_ATTR = "data-settings-search-clear";
/** 「版本与更新」入口缺省展示的应用版本（与 package.json 当前版本一致，仅在未传 appVersion 时兜底）。 */
export const SETTINGS_FALLBACK_APP_VERSION = "2.1.0";

export interface SettingsModalRenderDeps {
  uiZoomMin: number;
  uiZoomMax: number;
  uiZoomStep: number;
  uiZoomPresets: readonly number[];
  keepAliveNowBusy: boolean;
  keepAliveNowFeedback: string;
  renderImCard: () => string;
  themePlugins?: readonly ThemePluginPackage[];
  activeThemePluginId?: string;
  themePluginErrors?: readonly ThemePluginLoadError[];
  themePluginsDir?: string;
  /** 当前应用版本（「版本与更新」入口展示，缺省 2.1.0）。 */
  appVersion?: string;
  /** 是否已发现新版本（与侧栏「更多」菜单同源）。 */
  hasUpdate?: boolean;
  /** 最新版本号（检查完成后有值；无更新且有值时显示「已是最新」）。 */
  latestVersion?: string;
  /** 是否正在检查更新。 */
  updateChecking?: boolean;
}

/* --------------------------------------------------------------------------
 * Settings search (Alma style)
 * - Pure string helpers (render-time) + a delegated DOM pass (live, no re-render)
 * - Query lives per open modal instance: a fresh open starts with an empty query,
 *   re-renders while open (tab switch, language change, saving) keep it.
 * -------------------------------------------------------------------------- */

interface SettingsSearchBlock {
  html: string;
  text: string;
  heading: string;
}

interface SettingsSearchState {
  modalRef: Extract<ModalMode, { kind: "settings" }> | null;
  query: string;
  index: Partial<Record<SettingsTab, string>>;
  bound: boolean;
}

const settingsSearchState: SettingsSearchState = { modalRef: null, query: "", index: {}, bound: false };

export function normalizeSettingsQuery(query: string): string {
  return String(query ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** All whitespace-separated terms must appear in the (case-insensitive) text. */
export function matchesSettingsQuery(text: string, query: string): boolean {
  const normalizedQuery = normalizeSettingsQuery(query);
  if (!normalizedQuery) return true;
  const haystack = normalizeSettingsQuery(text);
  if (!haystack) return false;
  return normalizedQuery.split(" ").every((term) => haystack.includes(term));
}

/** Programmatically sets the search query (used by tests / external wiring; the DOM path uses events). */
export function setSettingsSearchQuery(query: string): string {
  settingsSearchState.query = normalizeSettingsQuery(query);
  return settingsSearchState.query;
}

export function getSettingsSearchQuery(): string {
  return settingsSearchState.query;
}

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&");
}

function stripSettingsHtmlToText(html: string): string {
  const attrText = Array.from(html.matchAll(/(?:title|aria-label|placeholder)="([^"]*)"/g))
    .map((match) => match[1])
    .join(" ");
  const text = decodeBasicEntities(html.replace(/<[^>]*>/g, " ") + " " + attrText);
  return text.replace(/\s+/g, " ").trim();
}

function extractBlockHeading(html: string): string {
  const patterns = [
    /class="settings-group-title"[^>]*>([\s\S]*?)<\/(?:div|span)>/,
    /class="modal-collapsible-summary"[^>]*>([\s\S]*?)<\/summary>/,
    /class="notify-sound-label"[^>]*>([\s\S]*?)<\/span>/,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) {
      const heading = stripSettingsHtmlToText(match[1]);
      if (heading) return heading;
    }
  }
  return "";
}

/** Wraps one top-level settings block so it can be indexed and toggled by search. */
function settingsBlock(html: string): SettingsSearchBlock {
  return { html, text: stripSettingsHtmlToText(html), heading: extractBlockHeading(html) };
}

function annotateSettingsBlock(block: SettingsSearchBlock, hidden: boolean): string {
  return block.html.replace(
    /^(\s*<[a-zA-Z][\w:-]*)/,
    (_match, openTag: string) => `${openTag} ${SETTINGS_SEARCH_BLOCK_ATTR}${hidden ? " hidden" : ""}`
  );
}

function renderSettingsBlocks(blocks: readonly SettingsSearchBlock[], hiddenIds: ReadonlySet<SettingsSearchBlock>): string {
  return blocks.map((block) => annotateSettingsBlock(block, hiddenIds.has(block))).join("");
}

function domBlockText(block: Element): string {
  const attrText = Array.from(block.querySelectorAll("[title], [aria-label], [placeholder]"))
    .map((el) => `${el.getAttribute("title") ?? ""} ${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("placeholder") ?? ""}`)
    .join(" ");
  return normalizeSettingsQuery(`${block.textContent ?? ""} ${attrText}`);
}

function findSettingsCard(node: ParentNode): HTMLElement | null {
  const selector = `.${ALMA_SETTINGS_MODAL_CLASS}`;
  if (typeof HTMLElement !== "undefined" && node instanceof HTMLElement) {
    return node.closest<HTMLElement>(selector) ?? node.querySelector<HTMLElement>(selector);
  }
  return node.querySelector<HTMLElement>(selector);
}

/**
 * Nav item searchable text: the owning group title plus the tab label.
 * Keeps the live DOM pass in sync with the render-time label match (both include
 * the group title such as 「偏好设置」 / 「系统与连接」).
 */
function navMatchText(btn: HTMLButtonElement | null): string {
  if (!btn) return "";
  const label = btn.textContent ?? "";
  const group = typeof btn.closest === "function" ? btn.closest(".alma-settings-nav-group") : null;
  const groupTitle =
    (group?.querySelector(".alma-settings-nav-group-title")?.textContent ?? "").trim();
  return groupTitle ? `${groupTitle} ${label}` : label;
}

/**
 * Applies the current search query to the live dialog without re-rendering
 * (keeps IME composition, focus and all listeners bound by main.ts intact).
 * Nav items whose section has no hits are hidden; blocks in the active pane are
 * filtered; when the active section has no hits but another does, the first
 * matching nav item is clicked so main.ts switches tabs through its own handler.
 */
export function applySettingsSearchLive(root: ParentNode): void {
  const card = findSettingsCard(root);
  if (!card) return;
  const input = card.querySelector<HTMLInputElement>(`#${SETTINGS_SEARCH_INPUT_ID}`);
  const query = normalizeSettingsQuery(input?.value ?? settingsSearchState.query);
  settingsSearchState.query = query;

  const navButtons = Array.from(card.querySelectorAll<HTMLButtonElement>(`.alma-settings-nav [data-settings-tab]`));
  let firstMatch: string | null = null;
  for (const btn of navButtons) {
    const tabId = btn.dataset.settingsTab ?? "";
    const match =
      !query ||
      matchesSettingsQuery(navMatchText(btn), query) ||
      matchesSettingsQuery(settingsSearchState.index[tabId as SettingsTab] ?? "", query);
    btn.hidden = !match;
    if (match && firstMatch === null) firstMatch = tabId;
  }
  for (const group of Array.from(card.querySelectorAll<HTMLElement>(".alma-settings-nav-group"))) {
    const visible = Array.from(group.querySelectorAll<HTMLButtonElement>("[data-settings-tab]")).some(
      (btn) => !btn.hidden
    );
    group.hidden = !visible;
  }

  const activeBtn = navButtons.find((btn) => btn.classList.contains("active")) ?? null;
  const activeTab = activeBtn?.dataset.settingsTab ?? "";
  const activeLabelMatch = matchesSettingsQuery(navMatchText(activeBtn), query);
  const blocks = Array.from(card.querySelectorAll<HTMLElement>(`.settings-tab-body [${SETTINGS_SEARCH_BLOCK_ATTR}]`));
  let visibleCount = 0;
  for (const block of blocks) {
    const show = !query || activeLabelMatch || matchesSettingsQuery(domBlockText(block), query);
    block.hidden = !show;
    if (show) visibleCount += 1;
  }
  const empty = card.querySelector<HTMLElement>(`.${SETTINGS_SEARCH_EMPTY_CLASS}`);
  if (empty) empty.hidden = !(query && visibleCount === 0);
  const clear = card.querySelector<HTMLElement>(`[${SETTINGS_SEARCH_CLEAR_ATTR}]`);
  if (clear) clear.hidden = !query;

  if (query && firstMatch && firstMatch !== activeTab && activeBtn?.hidden) {
    const target = navButtons.find((btn) => btn.dataset.settingsTab === firstMatch);
    if (target) {
      target.click();
      restoreSettingsSearchFocus(query);
    }
  }
}

function restoreSettingsSearchFocus(query: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  window.requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>(`#${SETTINGS_SEARCH_INPUT_ID}`);
    if (!input) return;
    input.focus({ preventScroll: true });
    if (typeof input.setSelectionRange === "function" && input.type !== "number") {
      try {
        input.setSelectionRange(query.length, query.length);
      } catch {
        // input type may not support selection; ignore
      }
    }
  });
}

function clearSettingsSearch(card: HTMLElement): void {
  const input = card.querySelector<HTMLInputElement>(`#${SETTINGS_SEARCH_INPUT_ID}`);
  if (input) {
    input.value = "";
    input.focus({ preventScroll: true });
  }
  settingsSearchState.query = "";
  applySettingsSearchLive(card);
}

function onSettingsSearchInput(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target || target.id !== SETTINGS_SEARCH_INPUT_ID) return;
  if ((event as InputEvent).isComposing && event.type !== "compositionend") return;
  applySettingsSearchLive(document);
}

function onSettingsSearchClick(event: Event): void {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== "function") return;
  const clearBtn = target.closest<HTMLElement>(`[${SETTINGS_SEARCH_CLEAR_ATTR}]`);
  const card = clearBtn ? findSettingsCard(clearBtn) : null;
  if (!card) return;
  event.preventDefault();
  clearSettingsSearch(card);
}

function onSettingsSearchKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  const target = event.target as HTMLElement | null;
  if (!target || target.id !== SETTINGS_SEARCH_INPUT_ID) return;
  const card = findSettingsCard(target);
  if (!card) return;
  const input = card.querySelector<HTMLInputElement>(`#${SETTINGS_SEARCH_INPUT_ID}`);
  if (!input || !normalizeSettingsQuery(input.value)) return; // empty query: let Escape close the modal as usual
  event.preventDefault();
  event.stopPropagation();
  clearSettingsSearch(card);
}

function ensureSettingsSearchBindings(): void {
  if (settingsSearchState.bound) return;
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  settingsSearchState.bound = true;
  document.addEventListener("input", onSettingsSearchInput);
  document.addEventListener("compositionend", onSettingsSearchInput);
  document.addEventListener("click", onSettingsSearchClick);
  document.addEventListener("keydown", onSettingsSearchKeydown, true);
}

const SETTINGS_NAV_ICONS: Record<SettingsTab, string> = {
  general:
    '<svg class="alma-settings-nav-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M2.5 4.5h3.6M9.4 4.5h3.1M2.5 10.5h1.9M7.4 10.5h5.1"/><circle cx="7.75" cy="4.5" r="1.35"/><circle cx="5.75" cy="10.5" r="1.35"/></svg>',
  notifications:
    '<svg class="alma-settings-nav-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7.5 2.25a3.4 3.4 0 0 0-3.4 3.4c0 2.7-1 3.7-1.5 4.3h9.8c-.5-.6-1.5-1.6-1.5-4.3a3.4 3.4 0 0 0-3.4-3.4Z"/><path d="M6.3 12.35a1.3 1.3 0 0 0 2.4 0"/></svg>',
  automation:
    '<svg class="alma-settings-nav-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2.5 8.25h2.1l1.4-3.4 2 5.4 1.4-3.3 1 1.3h2.1"/><circle cx="7.5" cy="7.5" r="6"/></svg>',
  integrations:
    '<svg class="alma-settings-nav-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="2.5" y="2.5" width="4.2" height="4.2" rx="1"/><rect x="2.5" y="8.3" width="4.2" height="4.2" rx="1"/><rect x="8.3" y="2.5" width="4.2" height="4.2" rx="1"/><path d="M10.4 8.4v3.8M8.5 10.3h3.8"/></svg>',
  network:
    '<svg class="alma-settings-nav-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="7.5" cy="7.5" r="5.5"/><path d="M2.5 7.5h10M7.5 2.2c1.6 1.5 2.4 3.3 2.4 5.3s-.8 3.8-2.4 5.3c-1.6-1.5-2.4-3.3-2.4-5.3s.8-3.8 2.4-5.3Z"/></svg>',
};

export function renderSettingsModalHtml(
  state: ManagerSnapshot,
  modal: Extract<ModalMode, { kind: "settings" }>,
  overlayClass: string,
  deps: SettingsModalRenderDeps
): string {
  const settingsModal = modal;
  const saving = Boolean(modal.saving);
  const shortcutPresets = [
    { label: t("默认"), val: "CommandOrControl+Shift+M" },
    { label: "Alt+Space", val: "Alt+Space" },
    { label: "Cmd/Ctrl+Alt+A", val: "CommandOrControl+Alt+A" },
    { label: t("禁用"), val: "" },
  ];
  const statusText = state.globalShortcutActive
    ? t("快捷键已生效")
    : state.globalShortcutError
      ? state.globalShortcutError
      : state.settings.globalShortcut
        ? t("未激活")
        : t("已禁用");
  const intervalPresets = [
    { label: t("5 分钟"), val: 5 },
    { label: t("15 分钟"), val: 15 },
    { label: t("30 分钟"), val: 30 },
    { label: t("仅手动"), val: 0 },
  ];
  const maxWarmPresets = [
    { label: t("2 极省"), val: 2 },
    { label: t("4 推荐"), val: 4 },
    { label: t("8 均衡"), val: 8 },
    { label: t("16 高保活"), val: 16 },
  ];
  const idleReclaimPresets = [
    { label: t("10 分钟"), val: 10 },
    { label: t("20 分钟"), val: 20 },
    { label: t("60 分钟"), val: 60 },
    { label: t("不回收"), val: 0 },
  ];
  const mhAccounts = state.accounts.filter(
    (a) => a.providerId === "muse" || a.providerId === "hark"
  );
  const mhLightweightCount = mhAccounts.filter((a) => Boolean(a.lightweightChat)).length;
  const mhWebCount = mhAccounts.length - mhLightweightCount;
  const isMobile = isMobilePlatform(state.platform);
  const supportsProxy = supportsAccountProxy(state.platform);
  const generalLabel = isMobile ? t("常规") : t("常规与外观");
  const settingsTabs: Array<{ id: SettingsTab; label: string }> = [
    { id: "general", label: generalLabel },
    { id: "automation", label: t("性能与保活") },
    { id: "notifications", label: t("通知") },
    ...(!isMobile || supportsProxy ? [{ id: "integrations" as const, label: t("高级与扩展") }] : []),
  ];
  const requestedTab: SettingsTab = modal.tab === "network" ? "integrations" : modal.tab;
  const activeTab: SettingsTab = settingsTabs.some((tb) => tb.id === requestedTab)
    ? requestedTab
    : "general";

  const language = getLanguage();
  const themePlugins =
    deps.themePlugins && deps.themePlugins.length > 0
      ? [...deps.themePlugins]
      : listBuiltinThemePlugins();
  const activeThemePlugin = resolveThemePlugin(
    themePlugins,
    deps.activeThemePluginId ?? loadActiveThemePluginId()
  );
  const themePluginName = (plugin: ThemePluginPackage): string =>
    plugin.source === "builtin"
      ? t(plugin.nameZh || plugin.name)
      : themePluginDisplayName(plugin, language);
  const themePluginDescription = (plugin: ThemePluginPackage): string =>
    plugin.source === "builtin"
      ? t(plugin.descriptionZh || plugin.description)
      : themePluginDisplayDescription(plugin, language);
  const renderPreviewPane = (
    kind: "is-light" | "is-dark",
    palette: { bg: string; surface: string; accent: string; text: string }
  ): string => `
    <span class="theme-plugin-preview-pane ${kind}" style="background:linear-gradient(180deg, ${escapeHtml(palette.bg)} 0 46%, ${escapeHtml(palette.surface)} 46% 100%)">
      <span class="theme-plugin-preview-line" style="background:${escapeHtml(palette.text)};opacity:.72"></span>
      <span class="theme-plugin-preview-swatches">
        <i style="background:${escapeHtml(palette.surface)}"></i>
        <i style="background:${escapeHtml(palette.accent)}"></i>
        <i style="background:${escapeHtml(palette.text)}"></i>
      </span>
    </span>
  `;
  const themePluginCardsHtml = themePlugins
    .map((plugin) => {
      const active = plugin.id === activeThemePlugin.id;
      const name = themePluginName(plugin);
      const description = themePluginDescription(plugin);
      const preview = themePluginPreviewFor(plugin);
      const badge =
        plugin.source === "builtin" ? t("内置") : t("插件 v{0}", plugin.version);
      const deleteBtn =
        plugin.source === "builtin"
          ? ""
          : `<button class="theme-plugin-card-delete" type="button" data-theme-delete="${escapeHtml(plugin.id)}" title="${tHtml("删除主题插件")}" aria-label="${tHtml("删除主题插件 {0}", name)}">×</button>`;
      const hasDeleteClass = plugin.source === "builtin" ? "" : " has-delete";
      return `
        <div class="theme-plugin-card${active ? " active" : ""}${hasDeleteClass}" role="button" tabindex="0" data-theme-plugin-card="${escapeHtml(plugin.id)}" data-theme-select="${escapeHtml(plugin.id)}" aria-pressed="${active ? "true" : "false"}" title="${escapeHtml(`${name} — ${description}`)}">
          ${deleteBtn}
          <span class="theme-plugin-preview" aria-hidden="true">
            ${renderPreviewPane("is-light", preview.light)}
            ${renderPreviewPane("is-dark", preview.dark)}
          </span>
          <span class="theme-plugin-card-head">
            <span class="theme-plugin-card-name">${escapeHtml(name)}</span>
            <span class="theme-plugin-card-badge">${escapeHtml(badge)}</span>
          </span>
          <span class="theme-plugin-card-desc">${escapeHtml(description)}</span>
        </div>
      `;
    })
    .join("");
  const themePluginErrorsHtml = (deps.themePluginErrors ?? []).length
    ? `<div class="theme-plugin-errors" role="status">${(deps.themePluginErrors ?? [])
        .map(
          (err) =>
            `<div class="theme-plugin-error-row"><span class="theme-plugin-error-path">${escapeHtml(err.path || err.id || "")}</span><span>${escapeHtml(tBackend(err.error))}</span></div>`
        )
        .join("")}</div>`
    : "";
  const themePluginDir =
    typeof deps.themePluginsDir === "string" ? deps.themePluginsDir.trim() : "";
  const themePluginDirHtml = themePluginDir
    ? `<div class="theme-plugin-dir">${tHtml("当前主题目录")}：<code>${escapeHtml(themePluginDir)}</code></div>`
    : "";
  const themePluginToolbarHtml = `
    <div class="theme-plugin-toolbar" role="toolbar" aria-label="${tHtml("主题插件操作")}">
      <button class="theme-plugin-action-btn" type="button" data-theme-action="reload" ${saving ? "disabled" : ""}>${tHtml("重新加载插件")}</button>
      ${
        isMobile
          ? ""
          : `<button class="theme-plugin-action-btn" type="button" data-theme-action="open-dir" ${saving ? "disabled" : ""}>${tHtml("打开主题目录")}</button>`
      }
      <button class="theme-plugin-action-btn" type="button" data-theme-action="import" ${saving ? "disabled" : ""}>${tHtml("导入主题")}</button>
      <input id="theme-plugin-import-input" type="file" accept=".json,.css" hidden />
      <button class="theme-plugin-action-btn" type="button" data-theme-action="create-sample" ${saving ? "disabled" : ""}>${tHtml("创建示例插件")}</button>
      <button class="theme-plugin-action-btn" type="button" data-theme-action="reset" ${saving ? "disabled" : ""}>${tHtml("恢复默认")}</button>
    </div>
  `;

  // 「版本与更新」徽标：检查中 → 发现新版 → 已是最新（检查完成且无更新）→ 未检查。
  const appVersion = (deps.appVersion ?? "").trim() || SETTINGS_FALLBACK_APP_VERSION;
  const updateChecking = deps.updateChecking === true;
  const hasUpdate = deps.hasUpdate === true;
  const latestVersion = (deps.latestVersion ?? "").trim();
  const updateBadgeClass = updateChecking ? "checking" : hasUpdate && latestVersion ? "update" : latestVersion ? "ok" : "";
  const updateBadgeText = updateChecking
    ? t("检查中...")
    : hasUpdate && latestVersion
      ? t("发现新版 v{0}", latestVersion)
      : latestVersion
        ? t("已是最新")
        : t("未检查");
  const updateBadgeTitle = updateChecking
    ? t("正在检查更新…")
    : hasUpdate && latestVersion
      ? t("发现新版本 v{0}（点击更新）", latestVersion)
      : latestVersion
        ? t("当前已是最新版本")
        : t("尚未检查更新，点击「检查更新」");

  const generalBlocks: SettingsSearchBlock[] = [
    settingsBlock(`
      <div class="settings-group-card">
        <div class="settings-group-title">${tHtml("外观与语言")}</div>
        <label class="setting-row" for="modal-language-select">
          <span class="setting-label">${tHtml("界面语言")}</span>
          <select id="modal-language-select" class="modal-input setting-select">
            <option value="zh-CN" lang="zh-CN" ${getLanguage() === "zh-CN" ? "selected" : ""}>简体中文</option>
            <option value="en" lang="en" ${getLanguage() === "en" ? "selected" : ""}>English</option>
          </select>
        </label>
        <div class="setting-field theme-plugin-field">
          <div class="setting-field-head">
            <span class="setting-label">${tHtml("主题插件")}</span>
            <span class="modal-hint theme-plugin-current-label">${tHtml("当前：{0}", themePluginName(activeThemePlugin))}</span>
          </div>
          ${themePluginToolbarHtml}
          <div class="theme-plugin-grid" role="group" aria-label="${tHtml("主题插件")}">
            ${themePluginCardsHtml}
          </div>
          ${themePluginErrorsHtml}
          ${themePluginDirHtml}
        </div>
        <div class="notify-sound-panel">
          <div class="notify-sound-row">
            <span class="notify-sound-label">${tHtml("字体与缩放")}</span>
            <div class="notify-sound-controls">
              <input id="modal-ui-zoom-slider" class="notify-volume-slider" type="range" min="${deps.uiZoomMin}" max="${deps.uiZoomMax}" step="${deps.uiZoomStep}" value="${escapeHtml(String(modal.uiZoomPercent))}" ${saving ? "disabled" : ""} />
              <span id="modal-ui-zoom-pct" class="notify-volume-pct">${escapeHtml(String(modal.uiZoomPercent))}%</span>
              <button id="modal-ui-zoom-reset-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("重置")}</button>
            </div>
          </div>
          <div class="notify-sound-row">
            <span class="notify-sound-label">${tHtml("快捷档位")}</span>
            <div class="notify-sound-presets">
              ${(() => {
                const currentZoom = modal.uiZoomPercent;
                return deps.uiZoomPresets
                  .map((pct) => {
                    const active = currentZoom === pct;
                    return `<button class="notify-preset-btn${active ? " active" : ""}" type="button" data-ui-zoom-preset="${pct}" ${saving ? "disabled" : ""}>${pct}%</button>`;
                  })
                  .join("");
              })()}
            </div>
          </div>
        </div>
      </div>
    `),
    ...(!isMobile
      ? [
          settingsBlock(`
      <div class="settings-group-card">
        <div class="settings-group-title">${tHtml("窗口与快捷键")}</div>
        <label class="setting-row" for="modal-tray-checkbox">
          <span class="setting-label">${tHtml("关闭主窗口时最小化到托盘")}</span>
          <input id="modal-tray-checkbox" class="setting-checkbox" type="checkbox" ${modal.minimizeToTray ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="setting-field">
          <div class="setting-field-head">
            <label class="modal-desc" for="modal-shortcut-input">${tHtml("全局呼出快捷键")}</label>
            <span class="shortcut-status-pill ${state.globalShortcutActive ? "ok" : state.globalShortcutError ? "err" : ""}" title="${escapeHtml(statusText)}">${escapeHtml(state.globalShortcutActive ? t("已生效") : state.globalShortcutError ? t("注册失败") : t("未启用"))}</span>
          </div>
          <input id="modal-shortcut-input" class="modal-input" maxlength="80" placeholder="${tHtml("CommandOrControl+Shift+M（留空禁用）")}" value="${escapeHtml(modal.globalShortcut)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
          <div class="preset-chips">
            ${shortcutPresets
              .map(
                (p) =>
                  `<button class="preset-chip" data-shortcut-preset="${escapeHtml(p.val)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
              )
              .join("")}
          </div>
          ${state.globalShortcutError && !modal.error ? `<div class="modal-hint error-hint">${escapeHtml(tBackend(state.globalShortcutError))}</div>` : ""}
        </div>
      </div>
      `),
        ]
      : []),
    settingsBlock(`
      <div class="settings-group-card">
        <div class="settings-group-title">${tHtml("本地数据")}</div>
        <div class="modal-hint">${tHtml("单聊与群聊的输入草稿仅保存在本机，不同步。清理后不可恢复。")}</div>
        <div class="setting-field-head">
          <span class="modal-hint">${tHtml("包括所有账号的单聊草稿与群聊草稿。")}</span>
          <button id="modal-clear-chat-drafts-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("清除本地输入草稿")}</button>
        </div>
        <div class="setting-field alma-settings-subsection">
          <div class="setting-field-head">
            <span class="setting-label">${tHtml("数据备份与迁移")}</span>
            <button id="settings-open-backup-btn" class="btn mini-test-btn" type="button" data-desktop-quick-action="sync" ${saving ? "disabled" : ""}>${tHtml("加密备份 / 恢复（.maam 与多端同步）")}</button>
          </div>
          <div class="modal-hint">${tHtml("本地数据目录独立隔离，升级不会覆盖；可加密导出 .maam 备份、导入恢复，或通过多端同步迁移。")}</div>
        </div>
        <div class="setting-field alma-settings-subsection">
          <div class="setting-field-head">
            <span class="setting-label">${tHtml("版本与更新（关于 multi-muse）")}</span>
            <span class="shortcut-status-pill settings-version-pill" title="${tHtml("当前版本 v{0}", appVersion)}">v${escapeHtml(appVersion)}</span>
            <span class="shortcut-status-pill ${updateBadgeClass}" title="${escapeHtml(updateBadgeTitle)}">${escapeHtml(updateBadgeText)}</span>
            <button id="settings-check-update-btn" class="btn mini-test-btn" type="button" ${saving || updateChecking ? "disabled" : ""}>${updateChecking ? t("检查中...") : t("检查更新")}</button>
          </div>
        </div>
      </div>
    `),
  ];

  const automationBlocks: SettingsSearchBlock[] = [
    settingsBlock(`
      <div class="settings-group-card">
        <div class="settings-group-title">${tHtml("自动化与直连")}</div>
        <label class="setting-row" for="modal-auto-approve-checkbox">
          <span class="setting-label">${t("自动审批非高危权限请求")}</span>
          <input id="modal-auto-approve-checkbox" class="setting-checkbox" type="checkbox" ${modal.autoApprove ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <label class="setting-row" for="modal-protocol-transport-checkbox">
          <span class="setting-label">${tHtml("协议直连加速（失败自动回退网页）")}</span>
          <input id="modal-protocol-transport-checkbox" class="setting-checkbox" type="checkbox" ${modal.enableProtocolTransport ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <label class="setting-row" for="modal-ai-note-access-checkbox">
          <span class="setting-label">${tHtml("允许 AI 读写全局笔记本")}</span>
          <input id="modal-ai-note-access-checkbox" class="setting-checkbox" type="checkbox" data-ai-note-access-toggle="1" ${state.settings.aiNoteAccessEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        ${
          !isMobile
            ? `
        <label class="setting-row" for="modal-isolate-proxy-checkbox">
          <span class="setting-label">${tHtml("同代理仅保活当前账号（防限流）")}</span>
          <input id="modal-isolate-proxy-checkbox" class="setting-checkbox" type="checkbox" ${modal.isolateSameProxyKeepAlive ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        `
            : ""
        }
      </div>
    `),
    ...(!isMobile
      ? [
          settingsBlock(`
      <div class="settings-group-card">
        <label class="setting-row setting-row-card-head" for="modal-persistent-keep-alive-checkbox">
          <div class="settings-card-heading">
            <div class="settings-group-title">${tHtml("持久化保活（加密 Cookie 保险库）")}</div>
            <div class="modal-hint">${tHtml("开启后立即全量保活，并在系统休眠唤醒、定时巡检及退出软件时自动加密备份与续期，脱离网页常驻不掉线。")}</div>
          </div>
          <input id="modal-persistent-keep-alive-checkbox" class="setting-checkbox" type="checkbox" ${modal.persistentKeepAliveEnabled ? "checked" : ""} ${saving || deps.keepAliveNowBusy ? "disabled" : ""} />
        </label>
        ${deps.keepAliveNowFeedback ? `<div class="modal-hint ok-hint">${escapeHtml(deps.keepAliveNowFeedback)}</div>` : ""}
      </div>
      `),
          settingsBlock(`
      <div class="settings-group-card">
        <div class="settings-group-title">${tHtml("内存与保活调度")}</div>
        <div class="modal-hint">${tHtml("下次预热优先考虑常用账号。闲置回收会保留当前页、正在执行任务和已设为保持就绪的账号，设为 0 可关闭闲置回收。")}</div>
        <div class="setting-field">
          <div class="setting-field-head">
            <label class="modal-desc" for="modal-max-warm-input">${tHtml("后台保活窗口上限")}</label>
            <input id="modal-max-warm-input" class="modal-input settings-num-inline" type="number" min="1" max="24" step="1" value="${escapeHtml(String(modal.maxWarmDesktopViews))}" ${saving ? "disabled" : ""} />
          </div>
          <div class="preset-chips">
            ${maxWarmPresets
              .map(
                (p) =>
                  `<button class="preset-chip ${settingsModal.maxWarmDesktopViews === p.val ? "active" : ""}" data-max-warm-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
              )
              .join("")}
          </div>
          <div class="modal-hint">${tHtml("未加载窗口的登录态由加密 Cookie 保险库托管，同时保留最近切换页面，切过去即可继续输入。")}</div>
        </div>
        <div class="setting-field">
          <div class="setting-field-head">
            <label class="modal-desc" for="modal-idle-reclaim-input">${tHtml("闲置页自动回收（分钟）")}</label>
            <input id="modal-idle-reclaim-input" class="modal-input settings-num-inline" type="number" min="0" max="180" step="1" value="${escapeHtml(String(modal.idleReclaimMins))}" ${saving ? "disabled" : ""} />
          </div>
          <div class="preset-chips">
            ${idleReclaimPresets
              .map(
                (p) =>
                  `<button class="preset-chip ${settingsModal.idleReclaimMins === p.val ? "active" : ""}" data-idle-reclaim-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="setting-field">
          <div class="setting-field-head">
            <label class="modal-desc" for="modal-sync-interval-input">${tHtml("额度检测间隔（分钟）")}</label>
            <input id="modal-sync-interval-input" class="modal-input settings-num-inline" type="number" min="0" max="120" step="1" value="${escapeHtml(String(modal.silentSyncIntervalMins))}" ${saving ? "disabled" : ""} />
          </div>
          <div class="preset-chips">
            ${intervalPresets
              .map(
                (p) =>
                  `<button class="preset-chip ${settingsModal.silentSyncIntervalMins === p.val ? "active" : ""}" data-sync-interval-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
              )
              .join("")}
          </div>
        </div>
      </div>
      `),
          settingsBlock(`
      <div class="settings-group-card">
        <div class="settings-group-title">${tHtml("低额告警与自动故障转移")}</div>
        <div class="setting-field">
          <div class="setting-field-head">
            <label class="modal-desc" for="modal-low-quota-threshold-input">${tHtml("剩余额度低于阈值触发告警（%）")}</label>
            <input id="modal-low-quota-threshold-input" class="modal-input settings-num-inline" type="number" min="0" max="95" step="1" value="${escapeHtml(String(modal.lowQuotaAlertThresholdPct))}" ${saving ? "disabled" : ""} />
          </div>
          <div class="preset-chips">
            ${[
              { label: "5%", val: 5 },
              { label: "10%", val: 10 },
              { label: "20%", val: 20 },
              { label: t("关闭"), val: 0 },
            ]
              .map(
                (p) =>
                  `<button class="preset-chip ${settingsModal.lowQuotaAlertThresholdPct === p.val ? "active" : ""}" data-low-quota-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
              )
              .join("")}
          </div>
        </div>
        <label class="setting-row" for="modal-auto-failover-checkbox">
          <span class="setting-label">${tHtml("主号限额/失效时自动切换备用号（单聊 / 群聊 / 定时任务）")}</span>
          <input id="modal-auto-failover-checkbox" class="setting-checkbox" type="checkbox" ${modal.autoFailoverEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
      </div>
      `),
        ]
      : []),
    ...(!isMobile && mhAccounts.length > 0
      ? [
          settingsBlock(`
        <details class="modal-collapsible">
          <summary class="modal-collapsible-summary">${tHtml("Muse / Hark 轻量对话批量切换（{0} 网页 · {1} 轻量）", mhWebCount, mhLightweightCount)}</summary>
          <div class="modal-collapsible-body">
            <div class="preset-chips">
              <button id="modal-batch-lightweight-on-btn" class="btn mini-test-btn" type="button" ${saving || mhWebCount === 0 ? "disabled" : ""}>${tHtml("一键全部切轻量")}</button>
              <button id="modal-batch-lightweight-off-btn" class="btn mini-test-btn" type="button" ${saving || mhLightweightCount === 0 ? "disabled" : ""}>${tHtml("全部切回网页")}</button>
            </div>
            <div class="modal-hint">${tHtml("日常推荐保持网页模式；仅需极低内存群发测试时可批量切换。")}</div>
          </div>
        </details>
      `),
        ]
      : []),
  ];

  const notificationsBlocks: SettingsSearchBlock[] = [
    settingsBlock(`
      <div class="settings-group-card">
        <div class="setting-field-head">
          <span class="settings-group-title">${tHtml("回复提醒")}</span>
          <button id="modal-test-notify-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("测试通知")}</button>
        </div>
        <label class="setting-row" for="modal-reply-notification-checkbox">
          <span class="setting-label">${tHtml("弹出系统桌面通知")}</span>
          <input id="modal-reply-notification-checkbox" class="setting-checkbox" type="checkbox" ${modal.replyNotificationEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <label class="setting-row" for="modal-reply-sound-checkbox">
          <span class="setting-label">${tHtml("播放回复提示音")}</span>
          <input id="modal-reply-sound-checkbox" class="setting-checkbox" type="checkbox" ${modal.replySoundEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <label class="setting-row" for="modal-notify-background-only-checkbox">
          <span class="setting-label">${tHtml("仅在后台或非当前会话时提醒")}</span>
          <input id="modal-notify-background-only-checkbox" class="setting-checkbox" type="checkbox" ${modal.notifyOnlyWhenBackground ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
      </div>
    `),
    settingsBlock(`
      <div class="notify-sound-panel">
        <div class="notify-sound-row">
          <span class="notify-sound-label">${tHtml("提示音音量")}</span>
          <div class="notify-sound-controls">
            <input id="modal-reply-sound-volume" class="notify-volume-slider" type="range" min="10" max="100" step="5" value="${escapeHtml(String(modal.replySoundVolume))}" ${saving ? "disabled" : ""} />
            <span id="modal-reply-sound-volume-pct" class="notify-volume-pct">${escapeHtml(String(modal.replySoundVolume))}%</span>
            <button id="modal-preview-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("试听")}</button>
          </div>
        </div>
        <div class="notify-sound-row">
          <span class="notify-sound-label">${tHtml("内置音效")}</span>
          <div class="notify-sound-presets">
            ${(() => {
              const currentPreset = modal.replySoundPreset;
              const hasCustomSound = Boolean(
                modal.replySoundCustomDataUrl ||
                  (!modal.clearReplySoundCustom && modal.replySoundCustomName)
              );
              return REPLY_SOUND_PRESETS.map((preset) => {
                const active = !hasCustomSound && currentPreset === preset.id;
                return `<button class="notify-preset-btn${active ? " active" : ""}" type="button" data-reply-sound-preset="${preset.id}" ${saving ? "disabled" : ""}>${tHtml(preset.label)}</button>`;
              }).join("");
            })()}
          </div>
        </div>
        <div class="notify-sound-row">
          <span class="notify-sound-label">${tHtml("通知音效")}</span>
          ${(() => {
            const hasCustomSound = Boolean(
              modal.replySoundCustomDataUrl ||
                (!modal.clearReplySoundCustom && modal.replySoundCustomName)
            );
            const soundTitle = hasCustomSound
              ? modal.replySoundCustomName || t("自定义通知音")
              : `${t("内置")} · ${t(resolveReplySoundPreset(modal.replySoundPreset).label)}`;
            return `<span class="notify-sound-name" title="${escapeHtml(soundTitle)}">${escapeHtml(soundTitle)}</span>`;
          })()}
          <div class="notify-sound-actions">
            <input id="modal-reply-sound-file" type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm" hidden />
            <button id="modal-pick-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("上传音频")}</button>
            ${
              modal.replySoundCustomDataUrl ||
              (!modal.clearReplySoundCustom && modal.replySoundCustomName)
                ? `<button id="modal-clear-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("恢复默认")}</button>`
                : ""
            }
          </div>
        </div>
      </div>
    `),
  ];

  const integrationsBlocks: SettingsSearchBlock[] = [
    ...(supportsProxy
      ? [
          settingsBlock(`
      <div class="settings-group-card">
        <div class="setting-field-head">
          <div class="settings-card-heading">
            <div class="settings-group-title">${tHtml("代理池路由")}</div>
            <div class="modal-hint">${tHtml("支持 Clash 节点导入与账号独立节点绑定。")}</div>
          </div>
          <button id="settings-open-proxy-pool-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("管理 ({0})", (state.proxyPools ?? []).length)}</button>
        </div>
      </div>
      `),
        ]
      : []),
    ...(!isMobile
      ? [
          settingsBlock(`
      <details class="modal-collapsible">
        <summary class="modal-collapsible-summary">${tHtml("微信 / QQ 机器人通道")}</summary>
        <div class="modal-collapsible-body">
          ${activeTab === "integrations" ? deps.renderImCard() : ""}
        </div>
      </details>
      `),
          settingsBlock(`
      <details class="modal-collapsible" ${state.protocolCaptureEnabled ? "open" : ""}>
        <summary class="modal-collapsible-summary">${tHtml("网络抓包诊断")}</summary>
        <div class="modal-collapsible-body">
          <label class="setting-row" for="modal-proto-capture-checkbox">
            <span class="setting-label">${tHtml("开启协议抓包（自动脱敏密钥）")}</span>
            <input id="modal-proto-capture-checkbox" class="setting-checkbox" type="checkbox" ${state.protocolCaptureEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
          </label>
          <div class="setting-field-head">
            <span class="modal-hint">${tHtml("触发异常或上传后可导出供排查。")}</span>
            <button id="modal-export-proto-capture-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("导出抓包")}</button>
          </div>
        </div>
      </details>
      `),
          settingsBlock(`
      <details class="modal-collapsible">
        <summary class="modal-collapsible-summary">${tHtml("诊断信息")}</summary>
        <div class="modal-collapsible-body">
          <div class="setting-field-head">
            <span class="modal-hint">${tHtml("包含版本、系统、数据目录与数量统计，不含账号名、Cookie、Token 或代理地址。")}</span>
            <button id="modal-copy-diagnostics-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("复制诊断信息")}</button>
          </div>
        </div>
      </details>
      `),
        ]
      : []),
  ];

  const blocksByTab: Partial<Record<SettingsTab, SettingsSearchBlock[]>> = {
    general: generalBlocks,
    automation: automationBlocks,
    notifications: notificationsBlocks,
    integrations: integrationsBlocks,
  };

  if (!isMobile) ensureSettingsSearchBindings();
  // Fresh open => fresh query; re-renders while the same modal instance is open keep it.
  if (settingsSearchState.modalRef !== settingsModal) {
    settingsSearchState.modalRef = settingsModal;
    settingsSearchState.query = "";
  }
  const searchQuery = isMobile ? "" : normalizeSettingsQuery(settingsSearchState.query);
  const labelByTab = new Map(settingsTabs.map((tb) => [tb.id, tb.label]));
  const navGroupDefs: Array<{ title: string; tabs: SettingsTab[] }> = [
    { title: t("偏好设置"), tabs: ["general", "notifications"] },
    { title: t("系统与连接"), tabs: ["automation", "integrations"] },
  ];
  const navGroups = navGroupDefs.map((group) => ({
    ...group,
    tabs: group.tabs.filter((tabId) => labelByTab.has(tabId)),
  }));
  const groupTitleByTab = new Map<SettingsTab, string>();
  for (const group of navGroups) {
    for (const tabId of group.tabs) groupTitleByTab.set(tabId, group.title);
  }
  const searchIndex: Partial<Record<SettingsTab, string>> = {};
  for (const tb of settingsTabs) {
    // The group title is part of the section's searchable text so the live DOM pass
    // (which reads .alma-settings-nav-group-title) and this render-time pass agree.
    searchIndex[tb.id] = normalizeSettingsQuery(
      `${groupTitleByTab.get(tb.id) ?? ""} ${tb.label} ${(blocksByTab[tb.id] ?? []).map((block) => block.text).join(" ")}`
    );
  }
  settingsSearchState.index = searchIndex;

  const labelMatch: Partial<Record<SettingsTab, boolean>> = {};
  const tabMatch: Partial<Record<SettingsTab, boolean>> = {};
  for (const tb of settingsTabs) {
    labelMatch[tb.id] = matchesSettingsQuery(
      `${groupTitleByTab.get(tb.id) ?? ""} ${tb.label}`,
      searchQuery
    );
    tabMatch[tb.id] =
      !searchQuery ||
      labelMatch[tb.id] === true ||
      (blocksByTab[tb.id] ?? []).some((block) => matchesSettingsQuery(block.text, searchQuery));
  }

  const activeBlocks = blocksByTab[activeTab] ?? [];
  const activeLabelMatch = labelMatch[activeTab] === true;
  const hiddenBlocks = new Set<SettingsSearchBlock>();
  if (searchQuery && !activeLabelMatch) {
    for (const block of activeBlocks) {
      if (!matchesSettingsQuery(block.text, searchQuery)) hiddenBlocks.add(block);
    }
  }
  const visibleBlocks = activeBlocks.filter((block) => !hiddenBlocks.has(block));
  const showSearchEmpty = Boolean(searchQuery) && visibleBlocks.length === 0;
  const pageDescription = Array.from(new Set(visibleBlocks.map((block) => block.heading).filter(Boolean)))
    .join(" · ");
  const tabBodyHtml = renderSettingsBlocks(activeBlocks, hiddenBlocks);

  if (isMobile) {
    // Mobile keeps the compact single-column top tab bar.
    return `
      <div class="${overlayClass}" role="dialog" aria-modal="true">
        <div class="modal-card settings-modal-card">
          <div class="modal-title">${t("应用设置")}</div>
          <div class="settings-tabs" role="tablist">
            ${settingsTabs
              .map(
                (tb) =>
                  `<button class="settings-tab-btn${activeTab === tb.id ? " active" : ""}" type="button" role="tab" aria-selected="${activeTab === tb.id ? "true" : "false"}" data-settings-tab="${tb.id}" ${saving ? "disabled" : ""}>${escapeHtml(tb.label)}</button>`
              )
              .join("")}
          </div>
          <div class="settings-tab-body" role="tabpanel">
            ${tabBodyHtml}
          </div>
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(modal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? t("保存中...") : t("保存")}</button>
          </div>
        </div>
      </div>
    `;
  }

  // Desktop: Alma two-column dialog (left searchable nav + right content).
  return `
      <div class="${overlayClass}" role="dialog" aria-modal="true">
        <div class="modal-card settings-modal-card ${ALMA_SETTINGS_MODAL_CLASS}">
          <div class="alma-settings-layout">
            <aside class="alma-settings-nav">
              <div class="modal-title alma-settings-nav-title">${t("桌面端设置")}</div>
              <div class="alma-settings-search">
                <svg class="alma-settings-search-icon" width="15" height="15" viewBox="0 0 15 15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="6.75" cy="6.75" r="4.25"/><path d="M10 10l2.5 2.5"/></svg>
                <input id="${SETTINGS_SEARCH_INPUT_ID}" class="alma-settings-search-input" type="search" placeholder="${tHtml("搜索设置...")}" value="${escapeHtml(searchQuery)}" autocomplete="off" spellcheck="false" aria-label="${tHtml("搜索设置...")}" />
                <button class="alma-settings-search-clear" type="button" ${SETTINGS_SEARCH_CLEAR_ATTR}="1" title="${tHtml("清除搜索")}" aria-label="${tHtml("清除搜索")}" ${searchQuery ? "" : "hidden"}>×</button>
              </div>
              <div class="alma-settings-nav-list" role="tablist" aria-orientation="vertical">
                ${navGroups
                  .map(
                    (group, groupIdx) => `
                <div class="alma-settings-nav-group" data-settings-nav-group="${escapeHtml(group.title)}" ${group.tabs.some((tabId) => tabMatch[tabId]) ? "" : "hidden"}>
                  <div class="alma-settings-nav-group-title" id="settings-nav-group-${groupIdx}">${escapeHtml(group.title)}</div>
                  ${group.tabs
                    .map(
                      (tabId) => `
                  <button class="settings-tab-btn alma-settings-nav-item${activeTab === tabId ? " active" : ""}" type="button" role="tab" aria-selected="${activeTab === tabId ? "true" : "false"}" aria-controls="settings-tab-panel" data-settings-tab="${tabId}" ${tabMatch[tabId] ? "" : "hidden"} ${saving ? "disabled" : ""}>${SETTINGS_NAV_ICONS[tabId] ?? ""}<span class="alma-settings-nav-label">${escapeHtml(labelByTab.get(tabId) ?? "")}</span></button>`
                    )
                    .join("")}
                </div>`
                  )
                  .join("")}
              </div>
            </aside>
            <section class="alma-settings-content">
              <header class="alma-settings-page-head">
                <h2 class="alma-settings-page-title" id="settings-page-title">${escapeHtml(labelByTab.get(activeTab) ?? "")}</h2>
                ${pageDescription ? `<p class="alma-settings-page-desc">${escapeHtml(pageDescription)}</p>` : ""}
              </header>
              <div class="settings-tab-body" id="settings-tab-panel" role="tabpanel" aria-labelledby="settings-page-title">
                ${tabBodyHtml}
                <div class="${SETTINGS_SEARCH_EMPTY_CLASS}" role="status" ${showSearchEmpty ? "" : "hidden"}>${tHtml("无匹配设置项")}</div>
              </div>
            </section>
          </div>
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(modal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${tHtml("取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? t("保存中...") : t("保存")}</button>
          </div>
        </div>
      </div>
    `;
}
