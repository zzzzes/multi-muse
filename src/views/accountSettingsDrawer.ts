import { escapeHtml, t, tBackend, tHtml } from "../i18n";
import type { ModalMode, ProxyPoolSubLatency } from "../state/uiTypes";
import type {
  AccountEnvironmentReport,
  AccountRecord,
  ManagerSnapshot,
  ProviderInfo,
  ProxyPool,
} from "../types";
import {
  isMobilePlatform,
  localizeProviderShortName,
  redactProxyCredentialsInText,
} from "../utils/accountHelpers";
import {
  ACCOUNT_COLOR_PRESETS,
  accountExitCapsule,
  accountProxyMode,
  envIssueLabel,
  exitRegionFull,
  fingerprintSummaryLine,
  formatTagsInput,
  isProxyProbePass,
  normalizeAccountColor,
  poolHasDynamicTemplate,
  poolNodeCounts,
  proxyDraftSignature,
  proxyProtocolLabel,
} from "../utils/accountEnvironment";
import { formatCookieExpiry } from "../utils/quota";
import { getPoolNodeLatency } from "./routePicker";

export interface AccountSettingsDrawerDeps {
  poolsNodeLatencyMap?: Map<string, ProxyPoolSubLatency>;
  supportsLightweightChat?: boolean;
  lightweightChat?: boolean;
  proxyRotating?: boolean;
}

const ICON_X = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const ICON_CHECK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
const ICON_REFRESH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2v6h-6"/><path d="M21 13a9 9 0 1 1-2.64-6.36L21 8"/></svg>`;
const ICON_SHIELD = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;

function renderToggle(
  id: string,
  label: string,
  hint: string,
  checked: boolean,
  disabled: boolean
): string {
  return `
    <label class="muse-drawer-toggle ${checked ? "is-on" : ""}" for="${id}">
      <span class="muse-drawer-toggle-text">
        <span class="muse-drawer-toggle-label">${escapeHtml(label)}</span>
        <span class="muse-drawer-toggle-hint">${escapeHtml(hint)}</span>
      </span>
      <input id="${id}" class="setting-checkbox muse-drawer-switch" type="checkbox" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} />
    </label>
  `;
}

function proxyModeCard(
  mode: "pool" | "manual" | "system",
  active: string,
  title: string,
  desc: string,
  disabled: boolean
): string {
  return `
    <button class="muse-mode-card ${active === mode ? "active" : ""}" data-account-proxy-mode="${mode}" type="button" aria-pressed="${active === mode}" ${disabled ? "disabled" : ""}>
      <span class="muse-mode-card-title">${escapeHtml(title)}</span>
      <span class="muse-mode-card-desc">${escapeHtml(desc)}</span>
      <span class="muse-mode-card-check" aria-hidden="true">${active === mode ? ICON_CHECK : ""}</span>
    </button>
  `;
}

function renderPoolNodeOptions(
  pool: ProxyPool,
  selectedNodeId: string,
  latencyMap: Map<string, ProxyPoolSubLatency>
): string {
  const opts: string[] = [
    `<option value="" ${selectedNodeId ? "" : "selected"}>${tHtml("自动选择（按账号哈希 · 同地区故障转移）")}</option>`,
  ];
  for (const raw of pool.proxies) {
    const val = `manual:${raw}`;
    const lat = getPoolNodeLatency(latencyMap, pool.id, val);
    const suffix =
      lat && lat.ok && !lat.targetBlocked
        ? ` · ${lat.latencyMs}ms`
        : lat && !lat.ok
          ? ` · ${t("不可用")}`
          : "";
    const label = redactProxyCredentialsInText(raw);
    opts.push(
      `<option value="${escapeHtml(val)}" ${selectedNodeId === val ? "selected" : ""}>${escapeHtml(label + suffix)}</option>`
    );
  }
  for (const node of pool.subscriptionNodes ?? []) {
    if (!node.enabled || node.unsupported) continue;
    const lat = getPoolNodeLatency(latencyMap, pool.id, node.id);
    const suffix =
      lat && lat.ok && !lat.targetBlocked
        ? ` · ${lat.latencyMs}ms`
        : lat && !lat.ok
          ? ` · ${t("不可用")}`
          : "";
    opts.push(
      `<option value="${escapeHtml(node.id)}" ${selectedNodeId === node.id ? "selected" : ""}>${escapeHtml(node.name + suffix)}</option>`
    );
  }
  return opts.join("");
}

function renderFingerprintCard(report: AccountEnvironmentReport | null): string {
  if (!report) {
    return `
      <div class="muse-env-fp-card is-empty">
        <div class="muse-env-fp-head">
          <span class="muse-env-section-label">${tHtml("稳定指纹档案")}</span>
        </div>
        <div class="muse-env-empty-hint">${tHtml("点击「重新检测」查看按账号 UUID 确定性派生的指纹状态（canvas / WebGL / audio / 字体 / 硬件 / 屏幕 / UA 与 Client Hints）。")}</div>
      </div>
    `;
  }
  const fp = report.fingerprint;
  const fontChips = fp.fonts
    .map((f) => `<span class="muse-fp-chip">${escapeHtml(f)}</span>`)
    .join("");
  const uaBrands = (fp.uaBrands ?? [])
    .map((b) => `${b.brand} ${b.version}`)
    .join(" · ");
  return `
    <div class="muse-env-fp-card">
      <div class="muse-env-fp-head">
        <span class="muse-env-section-label">${tHtml("稳定指纹档案")}</span>
        <span class="muse-fp-seed" title="${tHtml("由账号 UUID + 重置计数确定性派生；跨重启稳定，仅「重置指纹」时变化")}">seed ${escapeHtml(fp.seed)}</span>
      </div>
      <div class="muse-env-fp-summary">${escapeHtml(fingerprintSummaryLine(fp))}</div>
      <div class="muse-env-fp-grid">
        <div class="muse-env-kv"><span>${tHtml("Canvas")}</span><strong>noise#${fp.canvasSeed}</strong></div>
        <div class="muse-env-kv"><span>${tHtml("Audio")}</span><strong>noise#${fp.audioSeed}</strong></div>
        <div class="muse-env-kv"><span>${tHtml("WebGL 厂商")}</span><strong title="${escapeHtml(fp.webglVendor)}">${escapeHtml(fp.webglVendor)}</strong></div>
        <div class="muse-env-kv"><span>${tHtml("WebGL 渲染器")}</span><strong title="${escapeHtml(fp.webglRenderer)}">${escapeHtml(fp.webglRenderer)}</strong></div>
        <div class="muse-env-kv"><span>${tHtml("屏幕 / DPR")}</span><strong>${fp.screenWidth}×${fp.screenHeight} @${fp.devicePixelRatio}x · ${fp.colorDepth}bit</strong></div>
        <div class="muse-env-kv"><span>${tHtml("硬件")}</span><strong>${fp.hardwareConcurrency} core · ${fp.deviceMemory} GB</strong></div>
        <div class="muse-env-kv"><span>${tHtml("UA / Hints")}</span><strong title="${escapeHtml(fp.userAgent)}">${escapeHtml(fp.uaPlatformLabel)} · ${escapeHtml(fp.uaPlatform)}</strong></div>
        <div class="muse-env-kv"><span>${tHtml("Client Hints")}</span><strong title="${escapeHtml(uaBrands)}">${escapeHtml(uaBrands || "—")}</strong></div>
      </div>
      <div class="muse-fp-fonts"><span class="muse-fp-fonts-label">${tHtml("字体")}</span>${fontChips}</div>
    </div>
  `;
}

/**
 * 账号设置抽屉（右侧滑出）。用于 modal.kind === "rename"（编辑已有账号）；新建账号仍走原有居中弹窗。
 * 仅返回 HTML 字符串，不挂事件；所有交互由 main.ts 的事件委托/绑定驱动。
 */
function accAuthLabel(acc: AccountRecord): string {
  if (acc.authState === "authenticated") return t("在线");
  if (acc.authState === "logged_out") return t("需重新登录");
  return t("登录待确认");
}

export function renderAccountSettingsDrawerHtml(
  state: ManagerSnapshot,
  modal: Extract<ModalMode, { kind: "rename" }>,
  provider: ProviderInfo,
  overlayClass: string,
  deps: AccountSettingsDrawerDeps = {}
): string {
  const platform = state.platform;
  const mobile = isMobilePlatform(platform);
  const saving = Boolean(modal.saving);
  const proxyTesting = Boolean(modal.proxyTesting);
  const proxyRotating = Boolean(deps.proxyRotating ?? modal.proxyRotating);
  const currentAcc: AccountRecord =
    state.accounts.find(
      (a) => a.providerId === modal.account.providerId && a.uuid === modal.account.uuid
    ) ?? modal.account;
  const targetProvider =
    state.providers.find((p) => p.id === currentAcc.providerId) ?? provider;
  const supportsProxy = platform !== "ios" && platform !== "android";
  const pools = state.proxyPools ?? [];

  const savedMode = accountProxyMode(currentAcc);
  const mode = modal.proxyModeDraft ?? savedMode;
  const selectedPool =
    mode === "pool"
      ? (pools.find((p) => p.id === (modal.proxyPoolIdDraft ?? "").trim()) ?? null)
      : null;
  const selectedNodeId = (modal.proxyPoolNodeIdDraft ?? "").trim();
  const hasDynamicTemplate = selectedPool ? poolHasDynamicTemplate(selectedPool) : false;

  const savedSignature = proxyDraftSignature({
    mode: savedMode,
    proxyUrl: currentAcc.proxyUrl ?? "",
    proxyPoolId: currentAcc.proxyPoolId ?? "",
    proxyPoolNodeId: currentAcc.proxyPoolNodeId ?? "",
    proxyViaRelay: Boolean(currentAcc.proxyViaRelay),
  });
  const draftSignature = proxyDraftSignature({
    mode,
    proxyUrl: modal.proxyDraft ?? "",
    proxyPoolId: modal.proxyPoolIdDraft ?? "",
    proxyPoolNodeId: modal.proxyPoolNodeIdDraft ?? "",
    proxyViaRelay: Boolean(modal.proxyViaRelayDraft),
  });
  const proxyDraftChanged = draftSignature !== savedSignature;
  const probePassed =
    Boolean(modal.proxyTestedOk) &&
    modal.proxyTestedSignature === draftSignature &&
    isProxyProbePass(modal.proxyTestResult);
  const needsProxyTest = supportsProxy && mode !== "system" && proxyDraftChanged && !probePassed;
  const testRes = modal.proxyTestResult;
  const testOk = Boolean(testRes && isProxyProbePass(testRes));

  const autoAlign = Boolean(modal.proxyAutoAlignDraft ?? currentAcc.proxyAutoAlign ?? false);
  const blockIpv6 = Boolean(modal.proxyBlockIpv6Draft ?? currentAcc.proxyBlockIpv6 ?? true);
  const dnsRemote = Boolean(modal.proxyDnsRemoteDraft ?? currentAcc.proxyDnsRemote ?? true);
  const webrtcGuard = Boolean(
    modal.webrtcGuardDraft ?? currentAcc.webrtcGuard ?? (mode !== "system" || savedMode !== "system")
  );

  const envReport =
    modal.envReport &&
    modal.envReport.providerId === currentAcc.providerId &&
    modal.envReport.uuid === currentAcc.uuid
      ? modal.envReport
      : null;
  const envTesting = Boolean(modal.envTesting);
  const envError = modal.envError ?? null;
  const envAligning = Boolean(modal.envAligning);
  const envResetting = Boolean(modal.envResetting);

  const effectiveExitIp = envReport?.exitIp ?? currentAcc.exitIp ?? null;
  const effectiveExitRegion = envReport?.exitRegion ?? currentAcc.exitRegion ?? null;
  const effectiveLatency = envReport?.latencyMs ?? currentAcc.exitLatencyMs ?? null;
  const effectiveProtocol = envReport?.protocol ?? currentAcc.exitProtocol ?? null;
  const effectiveTimezone = envReport?.timezone ?? modal.timezoneDraft ?? currentAcc.timezone ?? null;
  const effectiveLocale = envReport?.locale ?? modal.localeDraft ?? currentAcc.locale ?? null;
  const exitCapsule = accountExitCapsule({
    exitRegion: effectiveExitRegion,
    exitIp: effectiveExitIp,
  });
  const issues = envReport?.issues ?? [];
  const leakDetected = Boolean(envReport?.leakDetected);

  const cookieInfo = formatCookieExpiry(currentAcc);
  const cookieHasContent = Boolean((modal.cookieDraft ?? "").trim() || modal.cookieImporting);
  const colorDraft = normalizeAccountColor(modal.colorDraft ?? currentAcc.color ?? null) ?? "";
  const tagsDraft = modal.tagsDraft ?? formatTagsInput(currentAcc.tags ?? []);

  const poolOptions = pools
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === (modal.proxyPoolIdDraft ?? "") ? "selected" : ""}>${escapeHtml(p.name)}</option>`
    )
    .join("");

  return `
    <div class="${overlayClass} muse-account-settings-overlay" role="dialog" aria-modal="true" aria-label="${tHtml("账号设置")}">
      <aside class="muse-account-drawer" data-account-drawer="1">
        <header class="muse-drawer-head" data-wx-drag="1">
          <div class="muse-drawer-head-main">
            <div class="muse-drawer-avatar" style="background:${escapeHtml(
              normalizeAccountColor(modal.colorDraft ?? null) ?? currentAcc.color ?? "var(--mm-accent)"
            )}">${escapeHtml(
              Array.from((currentAcc.alias || "A").trim())[0]?.toUpperCase() || "A"
            )}</div>
            <div class="muse-drawer-head-text">
              <div class="muse-drawer-title">${escapeHtml(currentAcc.alias || t("账号设置"))}</div>
              <div class="muse-drawer-sub">${escapeHtml(localizeProviderShortName(targetProvider))} · ${tHtml("账号设置")} · ${escapeHtml(accAuthLabel(currentAcc))}</div>
            </div>
          </div>
          <button class="muse-drawer-close" data-account-drawer-close="1" type="button" title="${tHtml("关闭")}" aria-label="${tHtml("关闭")}" ${saving ? "disabled" : ""}>${ICON_X}</button>
        </header>

        <div class="muse-drawer-body">
          <!-- 基本资料 -->
          <section class="muse-drawer-section">
            <div class="muse-drawer-section-title">${tHtml("基本资料")}</div>
            <label class="muse-drawer-field">
              <span class="muse-drawer-label">${tHtml("备注名")}</span>
              <input id="modal-alias-input" class="modal-input muse-drawer-input" maxlength="60" placeholder="${tHtml("备注名称（留空保留原备注）")}" value="${escapeHtml(modal.draft)}" ${saving ? "disabled" : ""} />
            </label>
            <label class="muse-drawer-field">
              <span class="muse-drawer-label">${tHtml("标签")}</span>
              <input id="account-tags-input" class="modal-input muse-drawer-input" maxlength="120" placeholder="${tHtml("用逗号分隔，最多 8 个标签")}" value="${escapeHtml(tagsDraft)}" ${saving ? "disabled" : ""} />
            </label>
            <div class="muse-drawer-field">
              <span class="muse-drawer-label">${tHtml("颜色标记")}</span>
              <div class="muse-color-swatches" role="radiogroup" aria-label="${tHtml("颜色标记")}">
                ${ACCOUNT_COLOR_PRESETS.map(
                  (c) =>
                    `<button class="muse-color-swatch ${colorDraft.toLowerCase() === c.value.toLowerCase() ? "active" : ""} ${c.value ? "" : "is-none"}" data-account-color="${escapeHtml(c.value)}" type="button" title="${escapeHtml(t(c.label))}" aria-label="${escapeHtml(t(c.label))}" style="${c.value ? `--swatch:${c.value}` : ""}" ${saving ? "disabled" : ""}>${colorDraft.toLowerCase() === c.value.toLowerCase() ? ICON_CHECK : ""}</button>`
                ).join("")}
              </div>
            </div>
          </section>

          <!-- 代理 -->
          ${
            supportsProxy
              ? `
          <section class="muse-drawer-section">
            <div class="muse-drawer-section-title">${tHtml("代理")}</div>
            <div class="muse-mode-cards" role="radiogroup" aria-label="${tHtml("代理模式")}">
              ${proxyModeCard("pool", mode, t("使用代理池节点"), t("池内节点可固定或自动容灾"), saving || proxyTesting)}
              ${proxyModeCard("manual", mode, t("单独代理"), t("http / socks5 独立地址与账密"), saving || proxyTesting)}
              ${proxyModeCard("system", mode, t("跟随系统"), t("直连，不使用代理"), saving || proxyTesting)}
            </div>
            ${
              mode === "pool"
                ? `
              <div class="muse-proxy-panel" data-mode="pool">
                ${
                  pools.length === 0
                    ? `<div class="muse-drawer-hint">${tHtml("暂无代理池。请先到「线路」页导入订阅或添加节点。")}</div>`
                    : `
                  <label class="muse-drawer-field">
                    <span class="muse-drawer-label">${tHtml("代理池")}</span>
                    <select id="account-pool-select" class="modal-input muse-drawer-input" ${saving ? "disabled" : ""}>
                      ${pools.length > 1 ? `<option value="" ${modal.proxyPoolIdDraft ? "" : "selected"}>${tHtml("请选择代理池…")}</option>` : ""}
                      ${poolOptions}
                    </select>
                  </label>
                  ${
                    selectedPool
                      ? `
                  <label class="muse-drawer-field">
                    <span class="muse-drawer-label">${tHtml("池内节点")}</span>
                    <select id="account-pool-node-select" class="modal-input muse-drawer-input" ${saving ? "disabled" : ""}>
                      ${renderPoolNodeOptions(selectedPool, selectedNodeId, deps.poolsNodeLatencyMap ?? new Map())}
                    </select>
                  </label>
                  <div class="muse-pool-meta">
                    <span>${tHtml("节点")} ${poolNodeCounts(selectedPool).usable}/${poolNodeCounts(selectedPool).total}</span>
                    <span>${tHtml("IPv6 路由：")}${selectedPool.ipv6Enabled ? tHtml("已开启") : tHtml("已关闭（仅 IPv4）")}</span>
                    ${poolHasDynamicTemplate(selectedPool) ? `<span class="muse-pool-dynamic-badge">${tHtml("动态轮换模板")}</span>` : ""}
                    ${selectedPool.timezone ? `<span>${escapeHtml(selectedPool.timezone)}</span>` : ""}
                  </div>
                  ${
                    hasDynamicTemplate
                      ? `<div class="muse-drawer-hint">${tHtml("支持 {account} / {session} / {rand} 模板；测活通过后可按当前会话出口验证。")}</div>`
                      : ""
                  }`
                      : ""
                  }`
                }
              </div>`
                : mode === "manual"
                  ? `
              <div class="muse-proxy-panel" data-mode="manual">
                <input id="modal-proxy-input" class="modal-input muse-drawer-input" maxlength="512" placeholder="http://127.0.0.1:7890 / socks5://user:pass@ip:port" value="${escapeHtml(modal.proxyDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
                ${
                  !mobile
                    ? `<label class="modal-check-row muse-drawer-check">
                         <input id="modal-proxy-via-relay-toggle" class="setting-checkbox" type="checkbox" ${modal.proxyViaRelayDraft ? "checked" : ""} ${saving || proxyTesting ? "disabled" : ""} />
                         <span>${tHtml("经全局前置线路中转（二级链路）")}</span>
                       </label>`
                    : ""
                }
              </div>`
                  : `
              <div class="muse-proxy-panel" data-mode="system">
                <div class="muse-drawer-hint">${tHtml("跟随系统网络直连；环境隔离、稳定指纹与时区语言覆写仍然生效。")}</div>
              </div>`
            }
            <div class="muse-proxy-actions">
              <button id="proxy-test-btn" class="btn primary muse-drawer-action-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${proxyTesting ? tHtml("测活中…") : tHtml("测速查 IP（测活）")}</button>
              ${
                !mobile && mode === "pool" && selectedPool && hasDynamicTemplate
                  ? `<button id="proxy-rotate-session-btn" class="btn muse-drawer-action-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${proxyRotating ? tHtml("切换中…") : tHtml("换 IP")}</button>`
                  : ""
              }
            </div>
            ${
              testRes
                ? `<div id="proxy-test-result" class="muse-proxy-result ${testRes.targetBlocked ? "warn" : testOk ? "ok" : "err"}">
                    <div class="muse-proxy-result-head">
                      <span class="muse-proxy-result-badge">${testOk ? tHtml("测活通过") : testRes.targetBlocked ? tHtml("目标站受限") : tHtml("测活未通过")}</span>
                      ${typeof testRes.latencyMs === "number" && testOk ? `<span class="muse-proxy-result-latency">${testRes.latencyMs}ms</span>` : ""}
                    </div>
                    <div class="muse-proxy-result-grid">
                      <div class="muse-env-kv"><span>${tHtml("协议")}</span><strong>${escapeHtml(proxyProtocolLabel(testRes.protocol ?? effectiveProtocol))}</strong></div>
                      <div class="muse-env-kv"><span>${tHtml("耗时")}</span><strong>${testOk ? `${testRes.latencyMs}ms` : "—"}</strong></div>
                      <div class="muse-env-kv"><span>${tHtml("出口 IP")}</span><strong>${escapeHtml(testRes.exitIp ?? "—")}</strong></div>
                      <div class="muse-env-kv"><span>${tHtml("出口地区")}</span><strong>${escapeHtml(exitRegionFull(testRes.exitLocation ?? null) || "—")}</strong></div>
                    </div>
                    <div class="muse-proxy-result-msg">${escapeHtml(redactProxyCredentialsInText(tBackend(testRes.message)))}</div>
                  </div>`
                : ""
            }
            ${
              needsProxyTest
                ? `<div class="muse-proxy-gate" role="status">${tHtml("代理配置已变更：需先通过「测活」才能保存。")}</div>`
                : proxyDraftChanged && mode !== "system" && probePassed
                  ? `<div class="muse-proxy-gate is-ok" role="status">${tHtml("当前代理配置测活通过，可以保存。")}</div>`
                  : ""
            }
          </section>`
              : ""
          }

          <!-- 环境（此账号） -->
          <section class="muse-drawer-section muse-env-section">
            <div class="muse-drawer-section-title-row">
              <span class="muse-drawer-section-title">${ICON_SHIELD}<span>${tHtml("环境（此账号）")}</span></span>
              <button id="env-detect-btn" class="btn mini-test-btn muse-env-detect-btn" type="button" ${envTesting || saving ? "disabled" : ""}>${envTesting ? tHtml("检测中…") : `${ICON_REFRESH}${tHtml("重新检测")}`}</button>
            </div>
            ${
              envError
                ? `<div class="muse-env-error" role="alert">${escapeHtml(tBackend(envError))}</div>`
                : ""
            }
            ${
              leakDetected
                ? `<div class="muse-env-leak" role="alert">${tHtml("检测到出口 IP 泄漏风险：代理出口与本机直连出口相同或为内网地址。请更换节点并在「线路」页确认 IPv6 已关闭。")}</div>`
                : ""
            }
            <div class="muse-env-grid">
              <div class="muse-env-card">
                <div class="muse-env-card-label">${tHtml("出口")}</div>
                <div class="muse-env-card-value ${leakDetected ? "is-err" : envReport && !envReport.exitOk ? "is-warn" : ""}">${escapeHtml(exitCapsule?.text ?? t("未检测"))}</div>
                <div class="muse-env-card-sub">
                  ${escapeHtml(proxyProtocolLabel(effectiveProtocol))}${typeof effectiveLatency === "number" ? ` · ${effectiveLatency}ms` : ""}${effectiveExitRegion ? ` · ${exitRegionFull(effectiveExitRegion)}` : ""}
                </div>
              </div>
              <div class="muse-env-card">
                <div class="muse-env-card-label">${tHtml("时区")}</div>
                <div class="muse-env-card-value">${escapeHtml(effectiveTimezone || envReport?.systemTimezone || t("跟随系统"))}</div>
                <div class="muse-env-card-sub">${envReport ? (envReport.timezoneAligned ? tHtml("已对齐出口地区") : tHtml("与出口地区不一致")) : tHtml("跟随系统")}</div>
              </div>
              <div class="muse-env-card">
                <div class="muse-env-card-label">${tHtml("语言")}</div>
                <div class="muse-env-card-value">${escapeHtml(effectiveLocale || envReport?.systemLocale || tHtml("跟随系统"))}</div>
                <div class="muse-env-card-sub">${envReport ? (envReport.localeAligned ? tHtml("已对齐出口地区") : tHtml("与出口地区不一致")) : tHtml("跟随系统")}</div>
              </div>
              <div class="muse-env-card">
                <div class="muse-env-card-label">${tHtml("WebRTC / IPv6 / DNS")}</div>
                <div class="muse-env-card-value">${webrtcGuard ? tHtml("WebRTC 防泄漏") : tHtml("WebRTC 未防护")} · ${blockIpv6 ? tHtml("IPv6 已禁用") : tHtml("IPv6 未禁用")}</div>
                <div class="muse-env-card-sub">${dnsRemote ? tHtml("DNS 经代理解析") : tHtml("DNS 未走代理")}</div>
              </div>
            </div>
            <div class="muse-env-toggles">
              ${renderToggle("env-auto-align-toggle", t("随出口自动对齐时区/语言"), t("检测到出口地区后自动套用对应时区与语言"), autoAlign, saving || envTesting)}
              ${renderToggle("env-webrtc-toggle", t("WebRTC 防泄漏"), t("强制 relay-only 并过滤 host/srflx 候选"), webrtcGuard, saving)}
              ${renderToggle("env-ipv6-toggle", t("禁用 IPv6 防泄漏"), t("仅 IPv4 出站，避免真实 IPv6 绕过代理"), blockIpv6, saving)}
            </div>
            <div class="muse-env-time-row">
              <label class="muse-drawer-field">
                <span class="muse-drawer-label">${tHtml("伪装时区")}</span>
                <input id="modal-timezone-input" class="modal-input muse-drawer-input" maxlength="64" placeholder="Asia/Hong_Kong" value="${escapeHtml(modal.timezoneDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
              </label>
              <label class="muse-drawer-field">
                <span class="muse-drawer-label">${tHtml("区域语言")}</span>
                <div class="proxy-input-row">
                  <input id="modal-locale-input" class="modal-input muse-drawer-input" maxlength="35" placeholder="zh-HK / en-US" value="${escapeHtml(modal.localeDraft ?? "")}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
                  <button id="modal-locale-match-tz-btn" class="btn tiny" type="button" ${saving ? "disabled" : ""}>${tHtml("按时区匹配")}</button>
                </div>
              </label>
            </div>
            <div class="muse-env-actions">
              <button id="env-align-btn" class="btn tiny" type="button" ${envAligning || saving ? "disabled" : ""}>${envAligning ? tHtml("对齐中…") : tHtml("按出口对齐时区/语言")}</button>
              <button id="env-reset-fingerprint-btn" class="btn tiny" type="button" ${envResetting || saving ? "disabled" : ""}>${envResetting ? tHtml("重置中…") : tHtml("重置指纹")}</button>
            </div>
            ${renderFingerprintCard(envReport)}
            ${
              issues.length > 0
                ? `<div class="muse-env-issues"><div class="muse-env-issues-title">${tHtml("检测提示")}</div>${issues
                    .map((code) => `<span class="muse-env-issue">${escapeHtml(t(envIssueLabel(code)))}</span>`)
                    .join("")}</div>`
                : ""
            }
            ${
              envReport?.message
                ? `<div class="muse-env-msg ${leakDetected || !envReport.exitOk ? "is-bad" : "is-ok"}">${escapeHtml(tBackend(envReport.message))}</div>`
                : ""
            }
          </section>

          <!-- 登录态 -->
          <section class="muse-drawer-section">
            <div class="muse-drawer-section-title">${tHtml("登录态")}</div>
            ${
              cookieInfo
                ? `<div class="cookie-detail-box ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.detailText)}</span></div>`
                : `<div class="muse-drawer-hint">${tHtml("暂无 Cookie 到期信息")}</div>`
            }
            <details class="modal-collapsible" ${cookieHasContent ? "open" : ""}>
              <summary class="modal-collapsible-summary">${tHtml("导入 Cookie（可选）")}</summary>
              <div class="modal-collapsible-body">
                <textarea id="modal-cookie-import-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${tHtml("粘贴 Cookie 或 JSON...")}" ${saving ? "disabled" : ""}>${escapeHtml(modal.cookieDraft ?? "")}</textarea>
                <div class="cookie-import-actions">
                  <span></span>
                  <button id="modal-import-cookie-btn" class="btn mini-test-btn" type="button" ${saving || modal.cookieImporting ? "disabled" : ""}>${modal.cookieImporting ? t("导入中...") : t("导入 Cookie")}</button>
                </div>
              </div>
            </details>
            <div class="muse-login-actions">
              <button class="btn tiny" data-provider-id="${escapeHtml(currentAcc.providerId)}" data-relogin-uuid="${escapeHtml(currentAcc.uuid)}" type="button" ${saving ? "disabled" : ""}>${tHtml("清除并重新登录")}</button>
              ${
                !mobile
                  ? `<label class="modal-check-row muse-drawer-check">
                       <input id="modal-keep-ready-toggle" class="setting-checkbox" type="checkbox" ${modal.keepReady ? "checked" : ""} ${saving ? "disabled" : ""} />
                       <span>${tHtml("保持就绪（后台常驻登录态）")}</span>
                     </label>`
                  : ""
              }
              ${
                deps.supportsLightweightChat
                  ? `<label class="modal-check-row muse-drawer-check">
                       <input id="modal-lightweight-toggle" class="setting-checkbox" type="checkbox" ${(deps.lightweightChat ?? Boolean(modal.lightweightChat)) ? "checked" : ""} ${saving ? "disabled" : ""} />
                       <span>${tHtml("原生协议直连（轻量单聊）")}</span>
                     </label>`
                  : ""
              }
            </div>
            <div class="muse-drawer-danger-row">
              <button id="modal-clear-data-btn" class="muse-link-danger" type="button" ${saving ? "disabled" : ""}>${modal.confirmClear ? t("确认清空？") : t("清空登录缓存")}</button>
              <button class="muse-link-danger" data-provider-id="${escapeHtml(currentAcc.providerId)}" data-remove-uuid="${escapeHtml(currentAcc.uuid)}" type="button" ${saving ? "disabled" : ""}>${tHtml("移除账号")}</button>
            </div>
          </section>

          ${
            modal.error
              ? `<div id="modal-error-box" class="update-error-box muse-drawer-error" role="alert">${escapeHtml(tBackend(modal.error))}</div>`
              : ""
          }
        </div>

        <footer class="muse-drawer-footer">
          <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${tHtml("取消")}</button>
          <button id="modal-confirm-btn" class="btn primary" type="button" ${saving || needsProxyTest || envTesting ? "disabled" : ""} title="${needsProxyTest ? tHtml("请先通过代理测活") : ""}">${saving ? tHtml("保存中…") : tHtml("保存设置")}</button>
        </footer>
      </aside>
    </div>
  `;
}
