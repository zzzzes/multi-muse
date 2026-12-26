import { ICON_CHEVRON_RIGHT, PROVIDER_LOGOS, customProviderBadgeColor, renderAppLogoSvg } from "../constants/ui";
import { escapeHtml, t, tBackend, tHtml } from "../i18n";
import type { AccountPresenceState } from "../state/uiTypes";
import type { AccountRecord, ManagerSnapshot } from "../types";
import { findAccountPageError, sidebarAccountName } from "../utils/accountHelpers";
import { resolveAccountPresence } from "../utils/quota";

/**
 * 工作台产品体验模块（Wave 1 · 纯视图 / 纯逻辑，零副作用）。
 *
 * 承载 4 类可操作账号异常的分类与恢复入口、每日「继续上次」轻提示条、
 * WebView 42px 顶栏内嵌恢复胶囊、详情抽屉完整诊断卡、首用 3 步引导舞台与
 * 「回到工作」舞台，以及网页 / 原生连接模式的统一一句话说明。
 *
 * 几何红线（与 main.ts 的舞台结构对齐，调用方负责落点）：
 * - WebView 账号激活时 `.wx-stage-header` 固定 42px，其下方 `.wx-webview-mount-hole`
 *   被原生子 WebView 盖住：恢复入口只能放在 ① 顶栏内的 `renderTopbarRecoveryPill()`，
 *   ② 258px `.wx-detail-drawer` 内的 `renderDrawerRecoveryCard()`。
 * - 只有纯 DOM 舞台（直连聊天 / 零账号欢迎舞台）才允许渲染舞台内横幅或卡片。
 *
 * 所有函数只返回 HTML 字符串，用户动态文本一律经 `escapeHtml()`；
 * `*IconHtml` / `logoHtml` 等参数视为可信标记（由 main.ts 的 renderProviderLogo 等构造）。
 */

/* --------------------------------------------------------------------------
 * 1. 可操作账号异常分类
 * -------------------------------------------------------------------------- */

export type AccountIssueKind = "auth_expired" | "proxy_failed" | "page_error" | "quota_limited";

export type AccountIssueActionKind =
  | "relogin"
  | "switch-webview"
  | "switch-direct"
  | "retest-proxy"
  | "edit-account"
  | "reload"
  | "open-drawer"
  | "smart-switch";

export interface AccountIssueInfo {
  /** 异常类别。 */
  kind: AccountIssueKind;
  /** 侧栏账号行 / 顶栏短标（取代以前一律显示「需登录」）。 */
  badgeText: string;
  /** 主动作（顶栏胶囊与抽屉主按钮共用）。 */
  actionKind: AccountIssueActionKind;
  actionLabel: string;
  /** 次动作（可选）。 */
  secondaryActionKind?: AccountIssueActionKind;
  secondaryActionLabel?: string;
  /** 完整诊断说明（抽屉展示；页面异常时为截断到 120 字的具体错误）。 */
  detailText: string;
  severity: "error" | "warn";
}

/** 线路检测结果：兼容 `AccountProxyHealthResult`（其 `message` 字段可直接传入）。 */
export interface AccountIssueProxyHealth {
  ok: boolean;
  targetBlocked?: boolean;
  error?: string | null;
  message?: string | null;
}

export interface ClassifyAccountIssueParams {
  account: AccountRecord;
  presenceState: AccountPresenceState;
  pageError?: string | null;
  proxyHealth?: AccountIssueProxyHealth | null;
  /** 该平台是否支持原生协议直连（决定是否给出「用网页打开」等模式类次动作）。 */
  supportsDirectMode?: boolean;
  /** 当前是否处于原生协议模式；缺省时按账号配置推断（见 `isAccountNativeMode`）。 */
  isDirectMode?: boolean;
}

const PAGE_ERROR_DETAIL_MAX = 120;

function truncateText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * 账号当前配置的连接模式是否为原生协议（按 lightweightChat / 平台类型判定，不以登录态为门槛；
 * 与 main.ts `usesNativeDirectStage` 的差别仅在后者会对未登录账号回退网页舞台）。
 * 调用方若需「当前舞台真实态」，可通过 `isDirectMode` 参数显式覆盖。
 */
export function isAccountNativeMode(account: AccountRecord): boolean {
  if (!account) return false;
  if (account.providerId === "xiaodou" || account.providerId === "dot") return true;
  if (account.providerId === "cue") return true;
  return (
    (account.providerId === "hark" || account.providerId === "muse") &&
    Boolean(account.lightweightChat)
  );
}

/** 账号所属平台是否具备「网页 ↔ 原生」双模式（与 Rust `set_account_lightweight_chat` 对齐：仅 Muse / Hark；
 * Cue 在舞台层恒为原生、不支持切网页，小豆 / Dot 为纯原生，均返回 false）。 */
export function accountSupportsDualMode(account: AccountRecord): boolean {
  if (!account) return false;
  return account.providerId === "hark" || account.providerId === "muse";
}

/**
 * 把账号状态精确归类为 4 类可操作异常之一；一切正常时返回 `null`。
 *
 * 优先级：登录态失效 → 线路不可用（页面异常的根因）→ 页面异常 → 额度已满。
 */
export function classifyAccountIssue(
  params: ClassifyAccountIssueParams | null | undefined
): AccountIssueInfo | null {
  if (!params || !params.account) return null;
  const { account, presenceState } = params;
  const supportsDirectMode = params.supportsDirectMode ?? accountSupportsDualMode(account);
  const isDirectMode = params.isDirectMode ?? isAccountNativeMode(account);

  // ① 登录态失效：最优先，其余检测在此状态下都没有意义。
  if (account.authState === "logged_out") {
    return {
      kind: "auth_expired",
      badgeText: t("需重新登录"),
      actionKind: "relogin",
      actionLabel: t("重新登录"),
      ...(supportsDirectMode && isDirectMode
        ? { secondaryActionKind: "switch-webview" as const, secondaryActionLabel: t("用网页打开") }
        : {}),
      detailText: t("登录态已失效，重新登录后可继续使用"),
      severity: "error",
    };
  }

  // ② 线路不可用：代理连不通或被目标平台拦截，通常是页面异常的根因。
  const proxyHealth = params.proxyHealth ?? null;
  if (proxyHealth && (!proxyHealth.ok || Boolean(proxyHealth.targetBlocked))) {
    const reason = (proxyHealth.error ?? proxyHealth.message ?? "").trim();
    return {
      kind: "proxy_failed",
      badgeText: t("线路不可用"),
      actionKind: "retest-proxy",
      actionLabel: t("检查线路"),
      secondaryActionKind: "edit-account",
      secondaryActionLabel: t("切换线路"),
      detailText: reason ? tBackend(reason) : t("当前代理线路无法连通目标平台"),
      severity: "error",
    };
  }

  // ③ 页面异常：WebView / 直连页面加载失败等具体错误信息。
  const pageError = (params.pageError ?? "").trim();
  if (pageError) {
    return {
      kind: "page_error",
      badgeText: t("连接异常"),
      actionKind: "reload",
      actionLabel: t("重新加载"),
      ...(supportsDirectMode && isDirectMode
        ? { secondaryActionKind: "switch-webview" as const, secondaryActionLabel: t("用网页打开") }
        : { secondaryActionKind: "open-drawer" as const, secondaryActionLabel: t("查看诊断") }),
      detailText: truncateText(tBackend(pageError), PAGE_ERROR_DETAIL_MAX),
      severity: "error",
    };
  }

  // ④ 额度已满：仍可操作，一键切到同平台有余量的账号。
  if (presenceState === "limited") {
    return {
      kind: "quota_limited",
      badgeText: t("额度已满"),
      actionKind: "smart-switch",
      actionLabel: t("智能切号"),
      detailText: t("当前账号额度已耗尽，可一键切换到同平台可用账号"),
      severity: "warn",
    };
  }

  return null;
}

/**
 * 便捷封装：直接从快照推导 `presenceState` / `pageError`，再交给 `classifyAccountIssue`。
 * 线路健康、模式等额外字段仍由调用方按需传入。
 */
export function classifyAccountIssueFromSnapshot(
  state: ManagerSnapshot,
  account: AccountRecord,
  extra: Omit<ClassifyAccountIssueParams, "account" | "presenceState" | "pageError"> = {}
): AccountIssueInfo | null {
  if (!state || !account) return null;
  return classifyAccountIssue({
    account,
    presenceState: resolveAccountPresence(state, account).state,
    pageError: findAccountPageError(state, account),
    ...extra,
  });
}

/* --------------------------------------------------------------------------
 * 2. 连接模式一句话说明
 * -------------------------------------------------------------------------- */

/**
 * 网页 / 原生一句话说明（≤ 2 句），供直连空聊、建号弹窗、详情抽屉复用，统一口径。
 * 返回纯文本，调用方输出时需 `escapeHtml()`。
 */
export function getConnectionModeExplainer(isDirect: boolean): string {
  return isDirect
    ? t("原生协议直连：不加载网页、更轻更快，适合高频对话与群聊调度；遇到验证或复杂操作可随时切回网页。")
    : t("网页模式：保留官方面板与完整功能，独立隔离登录态、互不串号，推荐日常使用。");
}

/** 抽屉 / 建号弹窗内的一句话简版说明（与 `getConnectionModeExplainer` 同源）。 */
export function renderModeBriefText(isDirect: boolean): string {
  return getConnectionModeExplainer(isDirect);
}

/** 网页 vs 原生模式一句话对比（首用引导舞台底部提示）。 */
export function renderModeCompareText(): string {
  return t("网页模式功能完整、登录态隔离；原生协议直连更轻更快，可随时切换。");
}

/** 切换模式时的草稿提示（直连草稿自动保留；网页端未发送内容需先保存）。 */
export function renderModeSwitchDraftNote(): string {
  return t("切换模式时，本地已输入的直连文本草稿会自动保留；网页端正在输入的未发送内容需先保存");
}

/* --------------------------------------------------------------------------
 * 3. 「继续上次」轻提示条
 * -------------------------------------------------------------------------- */

export interface ResumeTarget {
  account: AccountRecord;
  providerName: string;
  /** 可信的平台图标 HTML（main.ts `renderProviderLogo` 构造）。 */
  providerIconHtml: string;
  modeLabel: string;
  issue?: AccountIssueInfo | null;
}

function recoveryAttrs(action: AccountIssueActionKind, account: AccountRecord): string {
  return `data-recovery-action="${action}" data-recovery-provider="${escapeHtml(account.providerId)}" data-recovery-uuid="${escapeHtml(account.uuid)}"`;
}

function resumeDisplayName(account: AccountRecord): string {
  return sidebarAccountName(account) || account.alias || account.uuid;
}

function renderIssueBadge(issue: AccountIssueInfo | null | undefined, cls: string): string {
  if (!issue) return "";
  return `<span class="${cls} ${issue.severity}" title="${escapeHtml(issue.detailText)}">${escapeHtml(issue.badgeText)}</span>`;
}

/**
 * 工作台每日入口「继续上次」轻提示条：图标 + 微标 + 账号名 + 箭头（有异常时附短标）。
 * 仅在纯 DOM 舞台渲染；交互钩子 `data-resume-last-provider` / `data-resume-last-uuid`。
 */
export function renderResumeLastBanner(params: ResumeTarget): string {
  const { account, providerIconHtml, issue } = params;
  if (!account) return "";
  const name = resumeDisplayName(account);
  const title = t("继续上次：{0}", name);
  return `
    <div class="alma-resume-strip">
      <button class="alma-resume-btn${issue ? " has-issue" : ""}" type="button" data-resume-last-provider="${escapeHtml(account.providerId)}" data-resume-last-uuid="${escapeHtml(account.uuid)}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">
        <span class="alma-resume-ico" aria-hidden="true">${providerIconHtml}</span>
        <span class="alma-resume-tag">${tHtml("继续上次")}</span>
        <span class="alma-resume-name">${escapeHtml(name)}</span>
        ${renderIssueBadge(issue, "alma-resume-issue")}
        <span class="alma-resume-arrow" aria-hidden="true">${ICON_CHEVRON_RIGHT}</span>
      </button>
    </div>
  `;
}

/* --------------------------------------------------------------------------
 * 4. WebView 42px 顶栏内嵌恢复胶囊
 * -------------------------------------------------------------------------- */

export interface TopbarRecoveryPillOptions {
  /** 详情抽屉已展开：不再渲染「详情」入口，避免出现已开态死按钮。 */
  drawerOpen?: boolean;
}

/**
 * WebView 账号激活时嵌入 `.wx-stage-header`（42px）的紧凑恢复胶囊：状态短标 + 主恢复按钮 + 可选「详情」入口。
 * 必须单行内联（不换行、不撑高）：只保留主恢复按钮，次动作留在抽屉内展示。
 * 无异常时返回空串。钩子：`data-recovery-action` / `data-recovery-provider` / `data-recovery-uuid`。
 */
export function renderTopbarRecoveryPill(
  account: AccountRecord,
  issue: AccountIssueInfo | null | undefined,
  opts: TopbarRecoveryPillOptions = {}
): string {
  if (!account || !issue) return "";
  // 「详情」入口：次动作已是「查看诊断」时复用其文案；抽屉已开时不渲染。
  const drawerLabel =
    issue.secondaryActionKind === "open-drawer"
      ? issue.secondaryActionLabel || t("详情")
      : t("详情");
  const drawerLink =
    issue.detailText && opts.drawerOpen !== true
      ? `<button class="alma-topbar-recovery-link" type="button" data-recovery-action="open-drawer" data-recovery-provider="${escapeHtml(account.providerId)}" data-recovery-uuid="${escapeHtml(account.uuid)}" title="${escapeHtml(t("展开详情面板"))}">${escapeHtml(drawerLabel)}</button>`
      : "";
  return `
    <div class="alma-topbar-recovery ${issue.severity}" data-issue-kind="${issue.kind}" role="status" aria-live="polite">
      <span class="alma-topbar-recovery-badge" title="${escapeHtml(issue.detailText)}">${escapeHtml(issue.badgeText)}</span>
      <button class="alma-topbar-recovery-btn primary" type="button" ${recoveryAttrs(issue.actionKind, account)} title="${escapeHtml(issue.detailText)}">${escapeHtml(issue.actionLabel)}</button>
      ${drawerLink}
    </div>
  `;
}

/* --------------------------------------------------------------------------
 * 5. 详情抽屉完整诊断与恢复卡
 * -------------------------------------------------------------------------- */

export interface DrawerRecoveryCardParams {
  account: AccountRecord;
  issue?: AccountIssueInfo | null;
  /** 平台是否支持原生协议直连（网页 ↔ 原生双模式）。 */
  supportsDirectMode: boolean;
  isDirectMode: boolean;
  /** 是否已有本地未发送的直连文本草稿。 */
  hasDraft: boolean;
}

/**
 * 258px 详情抽屉内的完整诊断卡：具体原因（含此前漏显的 `pageError`）+ 主 / 次恢复按钮，
 * 以及单号「网页 / 原生」模式切换区块与一句话说明。无异常且不支持双模式时返回空串。
 * 钩子：按钮统一 `data-recovery-action`（含 `switch-webview` / `switch-direct`）。
 */
export function renderDrawerRecoveryCard(params: DrawerRecoveryCardParams): string {
  const { account, supportsDirectMode, isDirectMode, hasDraft } = params;
  if (!account) return "";
  const issue = params.issue ?? null;
  const issueHtml = issue
    ? `
      <div class="wx-drawer-card alma-drawer-recovery ${issue.severity}" data-issue-kind="${issue.kind}">
        <div class="wx-drawer-section-title">${tHtml("异常恢复")}</div>
        <div class="alma-drawer-recovery-badge-row">
          ${renderIssueBadge(issue, "alma-drawer-recovery-badge")}
          ${hasDraft ? `<span class="alma-drawer-draft-pill">${tHtml("已有本地草稿")}</span>` : ""}
        </div>
        <p class="alma-drawer-recovery-detail">${escapeHtml(issue.detailText)}</p>
        <div class="alma-drawer-recovery-actions">
          <button class="wx-drawer-btn primary alma-drawer-recovery-primary" type="button" ${recoveryAttrs(issue.actionKind, account)}>${escapeHtml(issue.actionLabel)}</button>
          ${issue.secondaryActionKind && issue.secondaryActionKind !== "open-drawer" ? `<button class="wx-drawer-btn alma-drawer-recovery-secondary" type="button" ${recoveryAttrs(issue.secondaryActionKind, account)}>${escapeHtml(issue.secondaryActionLabel ?? "")}</button>` : ""}
        </div>
      </div>
    `
    : "";
  const webModeBtn = isDirectMode
    ? `<button class="alma-mode-seg-btn" type="button" aria-pressed="false" ${recoveryAttrs("switch-webview", account)}>${tHtml("网页")}</button>`
    : `<button class="alma-mode-seg-btn active" type="button" aria-pressed="true" disabled>${tHtml("网页")}</button>`;
  const directModeBtn = isDirectMode
    ? `<button class="alma-mode-seg-btn active" type="button" aria-pressed="true" disabled>${tHtml("原生")}</button>`
    : `<button class="alma-mode-seg-btn" type="button" aria-pressed="false" ${recoveryAttrs("switch-direct", account)}>${tHtml("原生")}</button>`;
  const modeHtml =
    supportsDirectMode && accountSupportsDualMode(account)
      ? `
      <div class="wx-drawer-card alma-drawer-mode">
        <div class="wx-drawer-section-title">${tHtml("连接模式")}</div>
        <div class="alma-mode-seg" role="group" aria-label="${tHtml("连接模式")}">
          ${webModeBtn}
          ${directModeBtn}
        </div>
        <p class="alma-mode-brief">${escapeHtml(renderModeBriefText(isDirectMode))}</p>
        <p class="alma-mode-note">${escapeHtml(renderModeSwitchDraftNote())}</p>
      </div>
    `
    : "";
  if (!issueHtml && !modeHtml) return "";
  return `
    <div class="alma-drawer-recovery-wrap">
      ${issueHtml}
      ${modeHtml}
    </div>
  `;
}

/* --------------------------------------------------------------------------
 * 6. 首用 3 步引导舞台
 * -------------------------------------------------------------------------- */

/** 首用判定：没有任何账号、群聊与外部成员。 */
export function isFirstRunState(state: ManagerSnapshot): boolean {
  if (!state) return false;
  return (
    state.accounts.length === 0 &&
    state.groupChats.length === 0 &&
    (state.externalAgents ?? []).length === 0
  );
}

/** 「回到工作」舞台判定：已有账号 / 成员，但当前未选中任何会话。 */
export function shouldShowReturnToWorkStage(state: ManagerSnapshot): boolean {
  if (!state || isFirstRunState(state)) return false;
  return !state.activeAccount && !state.switchingAccount && !state.activeGroupId;
}

export interface OnboardingProviderOption {
  id: string;
  name: string;
  shortName: string;
  isCustom?: boolean;
  /** 可信图标 HTML；缺省按 `PROVIDER_LOGOS` 渲染（自定义站点显示首字母色块）。 */
  iconHtml?: string;
}

/** 内置平台兜底列表（调用方未传 `providers` 时使用；正常应由 `state.providers` 过滤 `enabled` 后传入）。 */
export const ONBOARDING_FALLBACK_PROVIDERS: readonly OnboardingProviderOption[] = [
  { id: "muse", name: "Muse", shortName: "Muse" },
  { id: "hark", name: "Hark", shortName: "Hark" },
  { id: "momo", name: "Momo", shortName: "Momo" },
  { id: "cue", name: "Cue", shortName: "Cue" },
  { id: "xiaodou", name: "小豆", shortName: "小豆" },
  { id: "dot", name: "Dot", shortName: "Dot" },
];

export interface FirstRunOnboardingStageParams {
  /** 已启用平台（`state.providers.filter((p) => p.enabled)`），`ProviderInfo` 可直接传入。 */
  providers?: readonly OnboardingProviderOption[];
  /** 最多展示的平台按钮数，默认 6。 */
  maxProviders?: number;
  /** 可信 logo HTML，缺省为应用图标（双 Muse）。 */
  logoHtml?: string;
}

function renderOnboardingProviderIcon(p: OnboardingProviderOption): string {
  if (p.iconHtml) return p.iconHtml;
  const logo = PROVIDER_LOGOS[p.id];
  if (logo) {
    const cls = `alma-onboarding-provider-img${logo.fullBleed ? " full-bleed" : ""}${logo.monoDark ? " mono-dark-logo" : ""}`;
    return `<img class="${cls}" src="${logo.src}" alt="" draggable="false" />`;
  }
  const initial = Array.from(p.shortName.trim())[0]?.toUpperCase() || "A";
  const color = p.isCustom ? customProviderBadgeColor(p.id) : "";
  const styleAttr = color ? ` style="background:${color};color:#fff"` : "";
  return `<span class="group-provider-tag alma-onboarding-provider-initial"${styleAttr}>${escapeHtml(initial)}</span>`;
}

function renderOnboardingStep(no: number, title: string, desc: string, extraHtml = ""): string {
  return `
        <li class="alma-onboarding-step">
          <span class="alma-onboarding-step-no" aria-hidden="true">${no}</span>
          <div class="alma-onboarding-step-body">
            <div class="alma-onboarding-step-title">${tHtml(title)}</div>
            <div class="alma-onboarding-step-desc">${tHtml(desc)}</div>
            ${extraHtml}
          </div>
        </li>
  `;
}

/**
 * 首用 3 步引导舞台：没有任何账号 / 群聊 / 外部成员时替代旧的单一平台卡片。
 * 平台按钮复用现有 `data-desktop-quick-add` 委托钩子；自定义站点 / API·CLI 与同步入口复用
 * `data-desktop-quick-action` 钩子，无需 main.ts 新增绑定即可工作。
 */
export function renderFirstRunOnboardingStage(params: FirstRunOnboardingStageParams = {}): string {
  const providers = (params.providers ?? ONBOARDING_FALLBACK_PROVIDERS).slice(
    0,
    params.maxProviders ?? 6
  );
  const providerBtns = providers
    .map((p) => {
      const label = t(p.shortName || p.name);
      return `<button class="wx-pill-btn alma-onboarding-provider" data-desktop-quick-add="${escapeHtml(p.id)}" type="button" title="${escapeHtml(t("新增 {0} 账号", label))}"><span class="alma-onboarding-provider-ico" aria-hidden="true">${renderOnboardingProviderIcon(p)}</span><span>${escapeHtml(label)}</span></button>`;
    })
    .join("");
  const logo = params.logoHtml ?? renderAppLogoSvg("alma-onboarding-logo-img");
  return `
    <div class="group-empty-chat alma-empty-hero alma-onboarding-stage">
      <div class="alma-hero-logo alma-onboarding-logo">${logo}</div>
      <div class="group-empty-title alma-hero-title">${tHtml("欢迎使用 multi-muse")}</div>
      <div class="group-empty-desc alma-hero-desc">${tHtml("多 AI 账号隔离工作台，打开即续聊")}</div>
      <ol class="alma-onboarding-steps">
        ${renderOnboardingStep(
          1,
          "添加一个平台账号",
          "选择下方平台快速添加，或添加自定义站点与 API · CLI 成员",
          `
            <div class="alma-onboarding-providers">${providerBtns}</div>
            <div class="alma-onboarding-provider-extra">
              <button class="wx-pill-btn alma-onboarding-provider-extra-btn" data-desktop-quick-action="custom-provider" type="button">${tHtml("添加自定义站点")}</button>
              <button class="wx-pill-btn alma-onboarding-provider-extra-btn" data-desktop-quick-action="external" type="button">${tHtml("API · CLI")}</button>
            </div>
          `
        )}
        ${renderOnboardingStep(2, "确认登录可用", "独立 WebView 隔离保存登录态，互不串号")}
        ${renderOnboardingStep(3, "发出第一条消息", "之后按需开启代理池、多模型群聊与跨端加密同步")}
      </ol>
      <div class="alma-onboarding-foot">
        <span class="alma-onboarding-foot-hint">${escapeHtml(renderModeCompareText())}</span>
        <button class="btn mini-test-btn" data-desktop-quick-action="sync" type="button">${tHtml("已有备份？导入 .maam / 连接同步")}</button>
      </div>
    </div>
  `;
}

/* --------------------------------------------------------------------------
 * 7. 回到工作舞台（已有账号但当前未选中任何会话）
 * -------------------------------------------------------------------------- */

export interface ReturnToWorkStageParams {
  /** 上次提交的账号（`state.lastCommitted` 有效时由调用方解析为 ResumeTarget）。 */
  last?: ResumeTarget | null;
  /** 常用账号快捷直达（调用方排序，内部最多取前 `maxQuick` 个）。 */
  quickAccounts?: readonly ResumeTarget[];
  /** 常用账号上限，默认 3。 */
  maxQuick?: number;
  /** 「+ 新增账号」按钮的目标平台；缺省取上次账号 / 首个常用账号的平台，再退回 muse。 */
  addProviderId?: string;
}

/** 舞台副标题（纯文本）。 */
export function renderReturnToWorkStageHint(): string {
  return t("从左侧选择账号，或直接进入下方常用账号");
}

/**
 * 已有账号但当前未选中任何会话时的舞台：优先放「继续上次：{账号名}」大主按钮
 * （钩子同轻提示条 `data-resume-last-*`），其次「常用账号」前 3 个快捷直达
 * （`data-resume-quick-provider` / `data-resume-quick-uuid` / `data-resume-quick-index`），
 * 以及「+ 新增账号」（复用 `data-desktop-quick-add`）。
 */
export function renderReturnToWorkStage(params: ReturnToWorkStageParams = {}): string {
  const last = params.last ?? null;
  // 去重：与「继续上次」大按钮同一账号的不再重复出现在常用账号里。
  const quick = (params.quickAccounts ?? [])
    .filter(
      (item) =>
        Boolean(item?.account) &&
        !(
          last &&
          item.account.providerId === last.account.providerId &&
          item.account.uuid === last.account.uuid
        )
    )
    .slice(0, params.maxQuick ?? 3);
  const addProviderId =
    params.addProviderId ||
    last?.account.providerId ||
    quick[0]?.account.providerId ||
    "muse";
  const lastHtml = last
    ? `
        <button class="btn primary alma-return-resume-btn${last.issue ? " has-issue" : ""}" type="button" data-resume-last-provider="${escapeHtml(last.account.providerId)}" data-resume-last-uuid="${escapeHtml(last.account.uuid)}" title="${escapeHtml(t("继续上次：{0}", resumeDisplayName(last.account)))}">
          <span class="alma-return-resume-ico" aria-hidden="true">${last.providerIconHtml}</span>
          <span class="alma-return-resume-main">
            <span class="alma-return-resume-tag">${tHtml("继续上次")}</span>
            <span class="alma-return-resume-name">${escapeHtml(resumeDisplayName(last.account))}</span>
          </span>
          ${renderIssueBadge(last.issue, "alma-resume-issue")}
          <span class="alma-resume-arrow" aria-hidden="true">${ICON_CHEVRON_RIGHT}</span>
        </button>
      `
    : "";
  const quickHtml = quick.length
    ? `
        <div class="alma-return-quick">
          <div class="alma-return-quick-title">${tHtml("常用账号")}</div>
          <div class="alma-return-quick-list">
            ${quick
              .map((item, idx) => {
                const name = resumeDisplayName(item.account);
                const title = `${name} · ${item.providerName}${item.issue ? ` · ${item.issue.badgeText}` : ""}`;
                return `<button class="wx-pill-btn alma-return-quick-btn${item.issue ? " has-issue" : ""}" type="button" data-resume-quick-provider="${escapeHtml(item.account.providerId)}" data-resume-quick-uuid="${escapeHtml(item.account.uuid)}" data-resume-quick-index="${idx}" title="${escapeHtml(title)}"><span class="alma-return-quick-ico" aria-hidden="true">${item.providerIconHtml}</span><span class="alma-return-quick-name">${escapeHtml(name)}</span>${renderIssueBadge(item.issue, "alma-return-quick-issue")}</button>`;
              })
              .join("")}
          </div>
        </div>
      `
    : "";
  return `
    <div class="group-empty-chat alma-empty-hero alma-return-stage">
      <div class="group-empty-title alma-hero-title">${last ? tHtml("欢迎回来") : tHtml("开始工作")}</div>
      <div class="group-empty-desc alma-hero-desc">${escapeHtml(renderReturnToWorkStageHint())}</div>
      <div class="alma-hero-actions alma-return-actions">
        ${lastHtml}
        ${quickHtml}
        <div class="alma-return-foot">
          <button class="wx-pill-btn" data-desktop-quick-add="${escapeHtml(addProviderId)}" type="button">+ ${tHtml("新增账号")}</button>
        </div>
      </div>
    </div>
  `;
}
