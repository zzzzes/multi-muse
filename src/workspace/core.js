// Workspace pure domain helpers (no DOM, no Tauri imports).
// Everything here is deterministic so both the production UI and Node tests can share it.

export const ART_COUNT = 5;

export const MODES = [
  { key: "parallel", name: "并行", icon: "layers", desc: "每个成员独立回答，互相看不到本轮答案。" },
  { key: "review", name: "评审", icon: "branch", desc: "主笔起草，其余成员分别评审，主笔收回意见并定稿。" },
  { key: "a2a_relay", name: "A2A 接力", icon: "route", desc: "按成员顺序传递上一位的回答，最后一位停止。" },
  { key: "commander", name: "指挥官", icon: "team", desc: "第一位分派任务，其他成员各自执行，再由指挥官汇总。" },
];

// Pure native no-web platforms only. Muse / Hark are fixed to the isolated web stage on desktop.
export const DIRECT_PROVIDERS = new Set(["cue", "xiaodou", "dot"]);

export function modeIndex(key) {
  const idx = MODES.findIndex((m) => m.key === key);
  return idx < 0 ? 0 : idx;
}

export function modeKey(index) {
  return MODES[Number(index)]?.key || "parallel";
}

export function modeName(key) {
  return MODES[modeIndex(key)].name;
}

export function hashString(input) {
  let hash = 2166136261;
  const text = String(input ?? "");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function accountKey(acc) {
  return `${acc?.providerId || ""}:${acc?.uuid || ""}`;
}

export function keyString(keyOrAccount) {
  if (typeof keyOrAccount === "string") return keyOrAccount;
  return accountKey(keyOrAccount);
}

export function parseKey(key) {
  const raw = String(key ?? "");
  const idx = raw.indexOf(":");
  if (idx <= 0) return null;
  const providerId = raw.slice(0, idx);
  const uuid = raw.slice(idx + 1);
  if (!providerId || !uuid) return null;
  return { providerId, uuid };
}

export function baseAccountKey(keyOrAccount) {
  const key = typeof keyOrAccount === "string" ? parseKey(keyOrAccount) : keyOrAccount;
  if (!key) return null;
  if (key.providerId === "cue") {
    const hash = String(key.uuid).indexOf("#");
    if (hash > 0) return { providerId: key.providerId, uuid: String(key.uuid).slice(0, hash) };
  }
  return { providerId: key.providerId, uuid: key.uuid };
}

export function sameKey(a, b) {
  if (!a || !b) return false;
  return a.providerId === b.providerId && a.uuid === b.uuid;
}

export function sameAccountMember(memberKey, acc) {
  if (!memberKey || !acc) return false;
  const base = baseAccountKey(memberKey);
  return Boolean(base && base.providerId === acc.providerId && base.uuid === acc.uuid);
}

// ---- sidebar grouping & ordering (pure) ----

export function normalizeSidebarGroup(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .trim();
  return Array.from(cleaned).slice(0, 16).join("").trim();
}

export function existingSidebarGroups(accounts) {
  const out = [];
  const seen = new Set();
  for (const acc of Array.isArray(accounts) ? accounts : []) {
    const group = normalizeSidebarGroup(acc?.sidebarGroup);
    if (!group || seen.has(group)) continue;
    seen.add(group);
    out.push(group);
  }
  return out;
}

export function sidebarAccountSections(accounts) {
  const list = Array.isArray(accounts) ? accounts : [];
  const groups = existingSidebarGroups(list);
  if (!groups.length) {
    return {
      grouped: false,
      sections: [{ id: "", label: "", ungrouped: true, accounts: [...list] }],
    };
  }
  const byGroup = new Map();
  for (const acc of list) {
    const group = normalizeSidebarGroup(acc?.sidebarGroup);
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(acc);
  }
  const sections = [...byGroup.entries()].map(([group, accs]) => ({
    id: group,
    label: group || "未分组",
    ungrouped: !group,
    accounts: accs,
  }));
  return { grouped: true, sections };
}

function sectionAccountKeys(sections) {
  return sections.flatMap((section) => section.accounts.map((acc) => accountKey(acc)));
}

export function moveAccountOrder(accounts, key, direction) {
  const dir = Number(direction) < 0 ? -1 : Number(direction) > 0 ? 1 : 0;
  if (!dir) return null;
  const view = sidebarAccountSections(accounts);
  const sections = view.sections.map((section) => ({
    ...section,
    accounts: [...section.accounts],
  }));
  if (!view.grouped) {
    const flat = sections[0].accounts;
    const idx = flat.findIndex((acc) => accountKey(acc) === key);
    if (idx < 0) return null;
    const next = idx + dir;
    if (next < 0 || next >= flat.length) return null;
    [flat[idx], flat[next]] = [flat[next], flat[idx]];
    return flat.map((acc) => accountKey(acc));
  }
  const section = sections.find((item) =>
    item.accounts.some((acc) => accountKey(acc) === key),
  );
  if (!section) return null;
  const idx = section.accounts.findIndex((acc) => accountKey(acc) === key);
  const next = idx + dir;
  if (next < 0 || next >= section.accounts.length) return null;
  [section.accounts[idx], section.accounts[next]] = [
    section.accounts[next],
    section.accounts[idx],
  ];
  return sectionAccountKeys(sections);
}

export function moveGroupOrder(accounts, groupId, direction) {
  const dir = Number(direction) < 0 ? -1 : Number(direction) > 0 ? 1 : 0;
  if (!dir) return null;
  const view = sidebarAccountSections(accounts);
  if (!view.grouped) return null;
  const sections = view.sections.map((section) => ({
    ...section,
    accounts: [...section.accounts],
  }));
  const id = normalizeSidebarGroup(groupId);
  const idx = sections.findIndex((section) => section.id === id);
  if (idx < 0) return null;
  const next = idx + dir;
  if (next < 0 || next >= sections.length) return null;
  [sections[idx], sections[next]] = [sections[next], sections[idx]];
  return sectionAccountKeys(sections);
}

export function computeDropAccountOrder(
  accounts,
  draggedKey,
  targetKey,
  placement,
  targetGroupOverride,
) {
  const list = Array.isArray(accounts) ? accounts : [];
  const beforeKeys = sectionAccountKeys(sidebarAccountSections(list).sections);
  const noop = (nextGroup = "", groupChanged = false) => ({
    orderedKeys: beforeKeys,
    nextGroup,
    groupChanged,
    orderChanged: false,
  });
  const drag = list.find((acc) => accountKey(acc) === draggedKey);
  if (!drag) return noop("", false);
  const dragGroup = normalizeSidebarGroup(drag.sidebarGroup);
  const mode =
    placement === "before" || placement === "after" || placement === "intoGroup"
      ? placement
      : "after";
  const targetAcc = targetKey
    ? list.find((acc) => accountKey(acc) === targetKey) || null
    : null;
  let nextGroup = dragGroup;
  if (targetGroupOverride !== undefined && targetGroupOverride !== null) {
    nextGroup = normalizeSidebarGroup(targetGroupOverride);
  } else if (mode === "intoGroup") {
    nextGroup = targetAcc
      ? normalizeSidebarGroup(targetAcc.sidebarGroup)
      : normalizeSidebarGroup(targetKey);
  } else if (targetAcc) {
    nextGroup = normalizeSidebarGroup(targetAcc.sidebarGroup);
  } else {
    return noop(dragGroup, false);
  }
  const groupChanged = nextGroup !== dragGroup;
  // 保留原分组顺序；只把被拖动账号从旧分组移到目标分组（新分组追加到末尾）。
  const sections = sidebarAccountSections(list).sections.map((section) => ({
    ...section,
    accounts: section.accounts.filter((acc) => accountKey(acc) !== draggedKey),
  }));
  const dragAcc = drag;

  const findOrCreateSection = (groupId) => {
    let section = sections.find((item) => item.id === groupId);
    if (!section) {
      section = {
        id: groupId,
        label: groupId === "" ? "未分组" : groupId,
        ungrouped: groupId === "",
        accounts: [],
      };
      sections.push(section);
    }
    return section;
  };

  if (mode === "intoGroup") {
    findOrCreateSection(nextGroup).accounts.push(dragAcc);
  } else if (targetKey === draggedKey) {
    if (!groupChanged) {
      return {
        orderedKeys: beforeKeys,
        nextGroup,
        groupChanged: false,
        orderChanged: false,
      };
    }
    findOrCreateSection(nextGroup).accounts.push(dragAcc);
  } else {
    const targetAccGroup = targetAcc ? normalizeSidebarGroup(targetAcc.sidebarGroup) : "";
    if (targetAcc && nextGroup !== targetAccGroup) {
      // 明确覆盖为目标分组时，无法跨组定位到目标行，放入目标分组末尾保持分组一致。
      findOrCreateSection(nextGroup).accounts.push(dragAcc);
    } else {
      let targetSection = null;
      let targetIndex = -1;
      for (const section of sections) {
        const idx = section.accounts.findIndex((acc) => accountKey(acc) === targetKey);
        if (idx >= 0) {
          targetSection = section;
          targetIndex = idx;
          break;
        }
      }
      if (!targetSection) return noop(dragGroup, false);
      const insertAt = mode === "before" ? targetIndex : targetIndex + 1;
      targetSection.accounts.splice(insertAt, 0, dragAcc);
    }
  }

  const orderedKeys = sectionAccountKeys(sections);
  const orderChanged =
    orderedKeys.length !== beforeKeys.length ||
    orderedKeys.some((key, idx) => key !== beforeKeys[idx]);
  return { orderedKeys, nextGroup, groupChanged, orderChanged };
}

export function artIndex(key) {
  return hashString(key) % ART_COUNT;
}

export function findProvider(snapshot, providerId) {
  const builtIn = (snapshot?.providers || []).find((p) => p.id === providerId);
  if (builtIn) return builtIn;
  const custom = (snapshot?.customProviders || []).find((p) => p.id === providerId);
  if (custom) {
    return {
      id: custom.id,
      name: custom.name || providerId,
      shortName: custom.shortName || custom.name || providerId,
      enabled: true,
    };
  }
  return { id: providerId, name: providerId, shortName: providerId, enabled: true };
}

export function accountName(acc, snapshot) {
  if (!acc) return "";
  const alias = String(acc.alias || "").trim();
  const agentName = acc.providerId === "muse" ? String(acc.agentName || "").trim() : "";
  if (agentName && !/^(?:[(（]\s*\d+\+?\s*[)）]\s*)?(?:聊天|chats?)(?:\s*[(（]\s*\d+\+?\s*[)）])?$/i.test(agentName)) {
    return agentName;
  }
  if (alias) return alias;
  if (agentName) return agentName;
  return findProvider(snapshot, acc.providerId).shortName || acc.providerId;
}

export function shortUuid(uuid) {
  const clean = String(uuid || "").replace(/#.*$/, "");
  return clean.slice(0, 4).toUpperCase() || "????";
}

export function accountCode(acc, snapshot) {
  if (!acc) return "";
  const provider = findProvider(snapshot, acc.providerId);
  return `${provider.shortName || provider.name || acc.providerId} · ${shortUuid(acc.uuid)}`;
}

export function findAccount(snapshot, keyOrAccount) {
  const base = baseAccountKey(keyOrAccount);
  if (!base) return null;
  return (
    (snapshot?.accounts || []).find(
      (acc) => acc.providerId === base.providerId && acc.uuid === base.uuid,
    ) || null
  );
}

export function findExternalAgent(snapshot, key) {
  if (!key) return null;
  if (key.providerId !== "api" && key.providerId !== "cli") return null;
  return (snapshot?.externalAgents || []).find((agent) => agent.id === key.uuid) || null;
}

export function findAccountError(snapshot, keyOrAccount) {
  const base = baseAccountKey(keyOrAccount);
  if (!base) return "";
  const hit = (snapshot?.accountErrors || []).find(
    (item) => item.providerId === base.providerId && item.uuid === base.uuid,
  );
  return hit && String(hit.message || "").trim() ? String(hit.message).trim() : "";
}

export function isAuthenticated(acc) {
  return acc?.authState === "authenticated";
}

export function accountExpired(acc, now = Date.now()) {
  return typeof acc?.cookieExpiresAtMs === "number" && acc.cookieExpiresAtMs > 0 && acc.cookieExpiresAtMs <= now;
}

export function isAccountEligible(snapshot, acc, now = Date.now()) {
  if (!acc) return false;
  const provider = (snapshot?.providers || []).find((p) => p.id === acc.providerId);
  if (provider && !provider.enabled) return false;
  if (acc.authState === "logged_out") return false;
  if (!isAuthenticated(acc)) return false;
  if (accountExpired(acc, now)) return false;
  if (findAccountError(snapshot, acc)) return false;
  return true;
}

export function isAccountRisky(snapshot, acc) {
  if (!acc) return true;
  return !isAuthenticated(acc) || Boolean(findAccountError(snapshot, acc));
}

export function accountStatus(snapshot, acc) {
  if (!acc) return "未选择账号";
  if (!isAuthenticated(acc)) return "需登录";
  const err = findAccountError(snapshot, acc);
  if (err) return err.slice(0, 28);
  const quota = acc.quotaText ? String(acc.quotaText).trim() : "";
  if (quota) return quota.slice(0, 28);
  return accountCode(acc, snapshot);
}

export function accountDot(snapshot, acc) {
  if (!acc) return "off";
  if (!isAuthenticated(acc)) return "off";
  return findAccountError(snapshot, acc) ? "warn" : "";
}

export function quotaLabel(acc) {
  return remainingQuota(acc).text;
}

// Remaining-quota calculation mirrors src/utils/quota.ts (planUsedPercent is *used*,
// quotaPercent is already *remaining*). Never fabricate a percentage from quotaText.
export function remainingQuota(acc) {
  const none = { kind: "none", percent: null, text: "", tone: "" };
  if (!acc) return none;
  const detail = acc.quotaDetail;
  if (detail && typeof detail === "object") {
    const planValue = String(detail.planValue ?? "");
    if (detail.planUsedPercent === null && /无限|UNLIMITED/i.test(planValue)) {
      return { kind: "infinite", percent: 100, text: "∞", tone: "jade" };
    }
    if (typeof detail.planUsedPercent === "number" && Number.isFinite(detail.planUsedPercent)) {
      let remaining;
      if (
        detail.planUsedPercent >= 100 &&
        typeof detail.extraUsedPercent === "number" &&
        Number.isFinite(detail.extraUsedPercent)
      ) {
        remaining = 100 - detail.extraUsedPercent;
      } else {
        remaining = 100 - detail.planUsedPercent;
      }
      return percentQuota(remaining);
    }
  }
  if (typeof acc.quotaPercent === "number" && Number.isFinite(acc.quotaPercent)) {
    return percentQuota(acc.quotaPercent);
  }
  return none;
}

export function defaultRolePrompt(acc) {
  return String(acc?.defaultRole ?? acc?.defaultRolePrompt ?? "").trim();
}

export function quotaCardModel(acc) {
  const quota = remainingQuota(acc);
  const detail = acc?.quotaDetail && typeof acc.quotaDetail === "object" ? acc.quotaDetail : null;
  const planLabel = String(detail?.planLabel || "").trim();
  const planValue = String(detail?.planValue || "").trim();
  const title = [planLabel, planValue].filter(Boolean).join(" · ") || "剩余额度";
  const extraParts = [];
  if (detail?.extraValue) {
    extraParts.push(`${String(detail.extraLabel || "额外额度").trim()} ${String(detail.extraValue).trim()}`);
  }
  if (typeof detail?.extraUsedPercent === "number" && Number.isFinite(detail.extraUsedPercent)) {
    extraParts.push(`已用 ${clampPercent(detail.extraUsedPercent)}%`);
  }
  const remainingText =
    quota.kind === "none"
      ? String(acc?.quotaText || "").trim() || "未获取"
      : quota.kind === "infinite"
        ? "无限额度"
        : `剩余 ${quota.text}`;
  return {
    kind: quota.kind,
    percent: quota.kind === "infinite" ? 100 : quota.percent ?? 0,
    text: quota.text,
    tone: quota.tone,
    title,
    remainingText,
    planSubtext: String(detail?.planSubtext || "").trim(),
    extraText: extraParts.join(" · "),
    rawText: String(acc?.quotaText || "").trim(),
    hasDetail: Boolean(detail),
  };
}

function clampPercent(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function quotaTone(percent) {
  if (percent > 25) return "jade";
  if (percent >= 1) return "warn";
  return "bad";
}

function percentQuota(value) {
  const percent = clampPercent(value);
  return { kind: "percent", percent, text: `${percent}%`, tone: quotaTone(percent) };
}

export function proxyModeOf(acc) {
  const raw = String(acc?.proxyMode || "").trim().toLowerCase();
  if (raw === "pool" || raw === "manual" || raw === "system") return raw;
  if (acc?.proxyPoolId) return "pool";
  if (acc?.proxyUrl) return "manual";
  return "system";
}

export function redactProxyUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  return raw.replace(/\/\/[^/@]+@/, "//***@");
}

export function routeLabel(snapshot, acc) {
  if (!acc) return "未选择";
  const mode = proxyModeOf(acc);
  if (mode === "pool") {
    const pool = (snapshot?.proxyPools || []).find((p) => p.id === acc.proxyPoolId);
    return `代理池 · ${pool?.name || "已配置"}`;
  }
  if (mode === "manual") return `单独代理 · ${redactProxyUrl(acc.proxyUrl) || "已配置"}`;
  return "跟随系统";
}

// ---- route management pure helpers (shared by routes panel, sheet and tests) ----

export const TIMEZONE_PRESETS = [
  { label: "跟随系统", value: "" },
  { label: "纽约", value: "America/New_York" },
  { label: "洛杉矶", value: "America/Los_Angeles" },
  { label: "伦敦", value: "Europe/London" },
  { label: "东京", value: "Asia/Tokyo" },
  { label: "新加坡", value: "Asia/Singapore" },
  { label: "上海", value: "Asia/Shanghai" },
  { label: "UTC", value: "UTC" },
];

export const NODE_LATENCY_TTL_MS = 5 * 60 * 1000;

// Remove credentials from a single proxy/template value while keeping scheme/host:port.
export function sanitizeProxyDisplay(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)/.exec(text);
  const scheme = schemeMatch ? schemeMatch[1] : "";
  const rest = scheme ? text.slice(scheme.length) : text;
  const at = rest.lastIndexOf("@");
  const authority = at >= 0 ? rest.slice(at + 1) : rest;
  const host = authority.split(/[/?#]/)[0];
  if (at >= 0) return `${scheme}***@${host}`;
  return `${scheme}${host}` || text;
}

export function redactProxyText(raw) {
  return String(raw ?? "").replace(
    /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s<>?#]+)/g,
    (_match, scheme, authority) => {
      const at = authority.lastIndexOf("@");
      return at >= 0 ? `${scheme}***${authority.slice(at)}` : `${scheme}${authority}`;
    },
  );
}

export function normalizeProxyLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

export function parseNodeFilterTerms(raw) {
  return String(raw ?? "")
    .split(/[|,，\s]+/)
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean);
}

export function poolNodeEntries(pool) {
  const manuals = (pool?.proxies || []).map((raw) => ({
    id: `manual:${raw}`,
    key: `manual:${raw}`,
    kind: "manual",
    label: sanitizeProxyDisplay(raw),
    protocol: "手动",
    unsupported: false,
    raw,
  }));
  const subs = (pool?.subscriptionNodes || [])
    .filter((node) => node && node.enabled && !node.unsupported)
    .map((node) => ({
      id: node.id,
      key: node.id,
      kind: "sub",
      label: node.name || node.id,
      protocol: String(node.protocol || "节点").toUpperCase(),
      unsupported: false,
      raw: null,
    }));
  return [...manuals, ...subs];
}

export function poolNodeCounts(pool) {
  const manualCount = (pool?.proxies || []).length;
  const enabledSubs = (pool?.subscriptionNodes || []).filter(
    (node) => node && node.enabled && !node.unsupported,
  );
  return { manualCount, subCount: enabledSubs.length, total: manualCount + enabledSubs.length };
}

export function resolvePoolNodeDisplayName(pool, nodeId) {
  const clean = String(nodeId ?? "").trim();
  if (!clean) return null;
  if (clean.startsWith("manual:")) {
    const raw = clean.slice("manual:".length);
    return (pool?.proxies || []).includes(raw) ? sanitizeProxyDisplay(raw) : null;
  }
  const found = (pool?.subscriptionNodes || []).find(
    (node) => node && node.enabled && !node.unsupported && node.id === clean,
  );
  return found ? found.name || found.id : null;
}

export function sidebarRouteLabel(snapshot, acc) {
  if (!acc) return "未选择";
  const mode = proxyModeOf(acc);
  if (mode === "pool") {
    const pool = (snapshot?.proxyPools || []).find((p) => p.id === acc.proxyPoolId);
    if (!pool) return "代理池";
    const nodeName = resolvePoolNodeDisplayName(pool, acc.proxyPoolNodeId);
    return nodeName ? `${pool.name} · ${nodeName}` : pool.name;
  }
  if (mode === "manual") {
    const clean = sanitizeProxyDisplay(acc.proxyUrl);
    return clean ? `单独代理 · ${clean}` : "单独代理";
  }
  return "跟随系统";
}

export function compactSidebarRouteLabel(snapshot, acc) {
  if (!acc) return "未选择";
  const mode = proxyModeOf(acc);
  if (mode === "pool") {
    const pool = (snapshot?.proxyPools || []).find((p) => p.id === acc.proxyPoolId);
    if (!pool) return "代理池";
    const nodeName = resolvePoolNodeDisplayName(pool, acc.proxyPoolNodeId);
    if (nodeName) return nodeName;
    return String(pool.name || "代理池").replace(/^Clash\s*[·・-]\s*/i, "").trim() || pool.name;
  }
  if (mode === "manual") return "单独代理";
  return "跟随系统";
}

export function compactResetLabel(rawText) {
  const raw = String(rawText ?? "").trim();
  if (!raw) return "";
  const dateMatch = raw.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (dateMatch) {
    return `${dateMatch[1]}/${dateMatch[2]} 重置`;
  }
  const dayMatch = raw.match(/(\d+)\s*天(?:\s*(\d+)\s*小时)?\s*后?重置/);
  if (dayMatch) {
    return `${dayMatch[1]}天重置`;
  }
  const hourMatch = raw.match(/(\d+)\s*小时(?:\s*(\d+)\s*分)?\s*后?重置/);
  if (hourMatch) {
    return `${hourMatch[1]}h 重置`;
  }
  const minMatch = raw.match(/(\d+)\s*分钟?\s*后?重置/);
  if (minMatch) {
    return `${minMatch[1]}m 重置`;
  }
  const cleaned = raw
    .replace(/^(?:周限额|月限额|额度|限额)?重置时间\s*[：:]\s*/i, "")
    .replace(/^约\s*/, "")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 10 ? `${cleaned.slice(0, 9)}…` : cleaned;
}

export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_DEFAULT_WIDTH = 284;

export function clampSidebarWidth(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(num)));
}

const SAFE_AVATAR_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function safeCustomAvatarUrl(raw) {
  const text = String(raw ?? "").trim();
  if (!text || text.length > 750_000) return "";
  return SAFE_AVATAR_DATA_URL_RE.test(text) ? text : "";
}

function escapeHtmlText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function renderInlineMarkdown(escapedLine) {
  const codeSlots = [];
  let line = escapedLine.replace(/`([^`\n]+)`/g, (_m, code) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code class="mdInlineCode">${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  line = line.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) => {
    const safeUrl = url.replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(safeUrl)) return label;
    return `<a class="mdLink" href="${escapeHtmlText(safeUrl)}" rel="noopener noreferrer">${label}</a>`;
  });
  line = line.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  line = line.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  line = line.replace(/\u0000CODE(\d+)\u0000/g, (_m, i) => codeSlots[Number(i)] || "");
  return line;
}

export function renderSafeChatMarkdown(raw) {
  const text = String(raw ?? "").replace(/\r\n?/g, "\n");
  if (!text) return "";
  const fenceParts = text.split(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g);
  const blocks = [];
  for (let i = 0; i < fenceParts.length; i += 3) {
    const plain = fenceParts[i] || "";
    if (plain) {
      const lines = plain.split("\n");
      let para = [];
      let listKind = null;
      let listItems = [];
      const flushPara = () => {
        if (!para.length) return;
        blocks.push(`<p>${para.map((l) => renderInlineMarkdown(escapeHtmlText(l))).join("<br>")}</p>`);
        para = [];
      };
      const flushList = () => {
        if (!listItems.length) return;
        const tag = listKind === "ol" ? "ol" : "ul";
        blocks.push(
          `<${tag} class="mdList">${listItems
            .map((item) => `<li>${renderInlineMarkdown(escapeHtmlText(item))}</li>`)
            .join("")}</${tag}>`,
        );
        listItems = [];
        listKind = null;
      };
      for (const line of lines) {
        const trimmed = line.trim();
        const ulMatch = /^\s*[-*•]\s+(.+)$/.exec(line);
        const olMatch = /^\s*\d+\.\s+(.+)$/.exec(line);
        if (!trimmed) {
          flushPara();
          flushList();
        } else if (ulMatch) {
          flushPara();
          if (listKind && listKind !== "ul") flushList();
          listKind = "ul";
          listItems.push(ulMatch[1]);
        } else if (olMatch) {
          flushPara();
          if (listKind && listKind !== "ol") flushList();
          listKind = "ol";
          listItems.push(olMatch[1]);
        } else {
          flushList();
          para.push(line);
        }
      }
      flushPara();
      flushList();
    }
    if (i + 2 < fenceParts.length) {
      const lang = String(fenceParts[i + 1] || "").trim();
      const code = fenceParts[i + 2] || "";
      const langAttr = lang ? ` data-lang="${escapeHtmlText(lang)}"` : "";
      blocks.push(`<pre class="mdCode"${langAttr}><code>${escapeHtmlText(code.replace(/\n$/, ""))}</code></pre>`);
    }
  }
  return blocks.join("");
}

export function routeMatrixLabel(snapshot, acc) {
  if (!acc) return "未选择";
  const mode = proxyModeOf(acc);
  if (mode === "pool") {
    const pool = (snapshot?.proxyPools || []).find((p) => p.id === acc.proxyPoolId);
    if (!pool) return "代理池（未找到）";
    const rawNode = String(acc.proxyPoolNodeId ?? "").trim();
    if (rawNode) {
      const nodeName = resolvePoolNodeDisplayName(pool, rawNode);
      return nodeName ? `${pool.name} · ${nodeName}` : `${pool.name} · 失效节点`;
    }
    return `${pool.name} · 自动`;
  }
  if (mode === "manual") {
    const clean = sanitizeProxyDisplay(acc.proxyUrl);
    return clean ? `单独代理 · ${clean}` : "单独代理";
  }
  return "跟随系统";
}

export function mergeSubscriptionNodes(prevNodes, fetchedNodes, defaultEnabledFn = () => true) {
  const prevEnabledById = new Map(
    (prevNodes || []).filter((n) => n && n.id).map((n) => [n.id, Boolean(n.enabled)]),
  );
  // 机场换中转域名后 server 变化会导致节点 stable id 变化，但节点名通常不变：
  // 按名称回退保留旧的启用勾选状态，避免「覆盖更新已有池」后节点被合并逻辑重置。
  const prevEnabledByName = new Map(
    (prevNodes || [])
      .filter((n) => n && n.name)
      .map((n) => [String(n.name).trim(), Boolean(n.enabled)]),
  );
  return (fetchedNodes || []).map((node, index) => {
    const name = String(node?.name || "").trim();
    const enabled = prevEnabledById.has(node.id)
      ? prevEnabledById.get(node.id)
      : prevEnabledByName.has(name)
        ? prevEnabledByName.get(name)
        : Boolean(defaultEnabledFn(node, index));
    return { ...node, enabled };
  });
}

export function poolTestResultMap(rows, now = Date.now()) {
  const map = {};
  for (const row of rows || []) {
    if (!row) continue;
    const rawProxy = String(row.proxy ?? "");
    const key = row.nodeId || (rawProxy ? `manual:${rawProxy}` : "");
    if (!key) continue;
    map[key] = {
      ok: Boolean(row.ok) && !row.targetBlocked,
      latencyMs: Number(row.latencyMs) || 0,
      targetBlocked: Boolean(row.targetBlocked),
      message: redactProxyText(row.message || ""),
      measuredAt: Number(row.measuredAt) || now,
    };
  }
  return map;
}

export function recordNodeLatencies(target, poolId, rows, now = Date.now()) {
  if (!target || !poolId) return;
  const map = poolTestResultMap(rows, now);
  for (const [key, entry] of Object.entries(map)) {
    target[`${poolId}:${key}`] = entry;
  }
}

export function nodeLatencyFor(latencyMap, poolId, nodeKey, now = Date.now()) {
  if (!latencyMap || !poolId || !nodeKey) return null;
  const entry = latencyMap[`${poolId}:${nodeKey}`];
  if (!entry || !Number.isFinite(entry.measuredAt)) return null;
  if (entry.measuredAt > now || now - entry.measuredAt >= NODE_LATENCY_TTL_MS) return null;
  return entry;
}

export function isUsableLatency(entry) {
  return Boolean(
    entry && entry.ok && !entry.targetBlocked && Number.isFinite(entry.latencyMs) && entry.latencyMs > 0,
  );
}

export function latencyBadge(entry) {
  if (!entry) return { label: "未测速", cls: "" };
  if (isUsableLatency(entry)) return { label: `${entry.latencyMs} ms`, cls: "ok" };
  if (entry.targetBlocked) return { label: "受限", cls: "warn" };
  const msg = String(entry.message || "");
  return { label: /timeout|超时/i.test(msg) ? "超时" : "不可用", cls: "bad" };
}

function latencyRank(entry) {
  if (!entry) return 2_000_000_000;
  if (isUsableLatency(entry)) return entry.latencyMs;
  return 1_000_000_000;
}

export function sortPoolByLatency(pool, lookup) {
  const get = typeof lookup === "function" ? lookup : () => null;
  const manual = (pool?.proxies || []).map((raw, index) => ({ raw, index })).sort((a, b) => {
    const ra = latencyRank(get(`manual:${a.raw}`));
    const rb = latencyRank(get(`manual:${b.raw}`));
    return ra !== rb ? ra - rb : a.index - b.index;
  });
  const sub = (pool?.subscriptionNodes || []).map((node, index) => ({ node, index })).sort((a, b) => {
    const ra = a.node.unsupported ? 3_000_000_000 : latencyRank(get(a.node.id));
    const rb = b.node.unsupported ? 3_000_000_000 : latencyRank(get(b.node.id));
    return ra !== rb ? ra - rb : a.index - b.index;
  });
  return {
    proxies: manual.map((item) => item.raw),
    subscriptionNodes: sub.map((item) => item.node),
  };
}

export function keepUsablePool(pool, lookup) {
  const get = typeof lookup === "function" ? lookup : () => null;
  const proxies = (pool?.proxies || []).filter((raw) => isUsableLatency(get(`manual:${raw}`)));
  const subscriptionNodes = (pool?.subscriptionNodes || []).map((node) => ({
    ...node,
    enabled: !node.unsupported && isUsableLatency(get(node.id)),
  }));
  return { proxies, subscriptionNodes };
}

export function sameExitWarnings(snapshot, pool) {
  if (!pool || pool.dynamicRotating) return [];
  const groups = new Map();
  for (const acc of snapshot?.accounts || []) {
    if (acc.proxyPoolId !== pool.id) continue;
    const nodeId = String(acc.proxyPoolNodeId ?? "").trim();
    if (!nodeId) continue;
    const key = `${acc.providerId}|${nodeId}`;
    let group = groups.get(key);
    if (!group) {
      const provider = findProvider(snapshot, acc.providerId);
      const resolved = resolvePoolNodeDisplayName(pool, nodeId);
      const rawNode = nodeId.startsWith("manual:") ? nodeId.slice("manual:".length) : nodeId;
      group = {
        providerId: acc.providerId,
        providerName: provider.shortName || provider.name || acc.providerId,
        nodeId,
        nodeName: resolved || sanitizeProxyDisplay(rawNode),
        accounts: [],
      };
      groups.set(key, group);
    }
    group.accounts.push(accountName(acc, snapshot));
  }
  return [...groups.values()].filter((group) => group.accounts.length >= 2);
}

// 同平台下多个账号都「跟随系统」（既无 proxyPoolId 也无有效 proxyUrl）时，
// 它们会共享同一个本机出口；用于在「账号线路与出口」顶部提示同出口防风控隔离状态。
export function sameExitDirectWarnings(snapshot) {
  const groups = new Map();
  for (const acc of snapshot?.accounts || []) {
    if (!acc) continue;
    const hasPool = Boolean(String(acc.proxyPoolId ?? "").trim());
    const hasUrl = Boolean(String(acc.proxyUrl ?? "").trim());
    if (hasPool || hasUrl) continue;
    const providerId = String(acc.providerId || "").trim();
    if (!providerId) continue;
    let group = groups.get(providerId);
    if (!group) {
      const provider = findProvider(snapshot, providerId);
      group = {
        providerId,
        providerName: provider.shortName || provider.name || providerId,
        accounts: [],
      };
      groups.set(providerId, group);
    }
    group.accounts.push(accountName(acc, snapshot));
  }
  return [...groups.values()].filter((group) => group.accounts.length >= 2);
}

export function relaySummary(snapshot) {
  const cfg = snapshot?.settings?.relayProxy || {};
  if (!cfg.enabled) return { enabled: false, text: "未启用（各池直连）" };
  if (cfg.poolId) {
    const pool = (snapshot?.proxyPools || []).find((p) => p.id === cfg.poolId);
    if (pool) {
      const nodeName = cfg.nodeId ? resolvePoolNodeDisplayName(pool, cfg.nodeId) : null;
      return {
        enabled: true,
        text: `${pool.name}${nodeName ? ` · ${nodeName}` : " · 自动选线"}`,
        pool,
        nodeName,
      };
    }
  }
  if (cfg.manualUrl) return { enabled: true, text: sanitizeProxyDisplay(cfg.manualUrl) };
  return { enabled: true, text: "已启用" };
}

export function relayPoolNodeOptions(pool) {
  if (!pool) return [];
  return poolNodeEntries(pool)
    .filter((entry) => !entry.unsupported)
    .map((entry) => ({
      id: entry.id,
      label: entry.kind === "manual" ? `[手动] ${entry.label}` : `[${entry.protocol}] ${entry.label}`,
    }));
}

export function groupsForAccount(snapshot, acc) {
  if (!acc) return [];
  return (snapshot?.groupChats || []).filter((group) =>
    (group.members || []).some((member) => sameAccountMember(member, acc)),
  );
}

export const PURE_NATIVE_PROVIDERS = new Set(["cue", "xiaodou", "dot"]);

// Desktop no longer offers Muse / Hark single-chat switching.
export function supportsLightweightToggle(_providerId) {
  return false;
}

export function isPureNativeProvider(providerId) {
  return PURE_NATIVE_PROVIDERS.has(providerId);
}

export function isWebOnlyProvider(providerId) {
  return !DIRECT_PROVIDERS.has(providerId);
}

// Only pure-native no-web platforms (Cue / Xiaodou / Dot) are always native.
// Muse / Hark always use the isolated web stage on desktop.
export function configuredDirectMode(acc) {
  return Boolean(acc && isPureNativeProvider(acc.providerId));
}

// Native protocol accounts do not render an isolated website webview in the backend.
// Keep 1:1 parity with Rust SessionManager::uses_native_direct_stage.
export function usesNativeDirectStage(acc) {
  if (!acc) return false;
  const providerId = acc.providerId;
  if (providerId === "xiaodou" || providerId === "dot") return true;
  if (providerId === "api" || providerId === "cli") return true;
  if (providerId === "cue") return acc.authState === "authenticated";
  return false;
}

export function supportsDirectChat(providerId) {
  return isPureNativeProvider(providerId);
}

export function directChatFor(snapshot, providerId, uuid) {
  return (
    (snapshot?.cueDirectChats || []).find(
      (chat) => (chat.providerId || "cue") === providerId && chat.accountUuid === uuid,
    ) || null
  );
}

export function isBusyStatus(status) {
  return status === "queued" || status === "sending" || status === "streaming";
}

export function groupBusy(group) {
  return (group?.messages || []).some(
    (message) => message.role === "assistant" && isBusyStatus(message.status),
  );
}

export function directBusy(chat) {
  return (chat?.messages || []).some(
    (message) => message.role === "assistant" && isBusyStatus(message.status),
  );
}

export function pendingDirectMessage(chat) {
  const list = chat?.messages || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const message = list[i];
    if (message.role === "assistant" && isBusyStatus(message.status)) return message;
  }
  return null;
}

export function directTopics(chat) {
  return [...(chat?.archivedTopics || [])].sort(
    (a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0),
  );
}

export function groupModeKey(group) {
  const key = String(group?.workflowMode || "parallel");
  return MODES.some((m) => m.key === key) ? key : "parallel";
}

export function groupMemberRole(group, memberKey) {
  const target = baseAccountKey(memberKey);
  if (!target) return "";
  const hit = (group?.memberRoles || []).find((role) => {
    const base = baseAccountKey(role?.member);
    return base && base.providerId === target.providerId && base.uuid === target.uuid && keyString(role?.member) === keyString(memberKey);
  });
  return hit?.role || "";
}

export function memberDisplay(snapshot, memberKey) {
  const key = typeof memberKey === "string" ? memberKey : keyString(memberKey);
  const parsed = parseKey(key);
  const acc = findAccount(snapshot, key);
  if (acc) {
    return {
      key,
      providerId: parsed?.providerId || acc.providerId,
      uuid: parsed?.uuid || acc.uuid,
      name: accountName(acc, snapshot),
      code: accountCode(acc, snapshot),
      art: artIndex(accountKey(acc)),
      account: acc,
      external: null,
    };
  }
  const external = findExternalAgent(snapshot, parsed);
  if (external) {
    return {
      key,
      providerId: parsed?.providerId || external.providerId || "api",
      uuid: parsed?.uuid || external.id,
      name: external.name || parsed?.uuid || key,
      code: parsed?.providerId || external.providerId || "API",
      art: artIndex(key),
      account: null,
      external,
    };
  }
  return {
    key,
    providerId: parsed?.providerId || "",
    uuid: parsed?.uuid || key,
    name: parsed?.uuid || key,
    code: parsed?.providerId || "",
    art: artIndex(key),
    account: null,
    external: null,
  };
}

export function buildMemberRoles(group, memberKey, nextRole) {
  const parsedMember = parseKey(memberKey) || memberKey;
  const cleanRole = String(nextRole ?? "").trim().slice(0, 80);
  const existing = [...(group?.memberRoles || [])];
  const idx = existing.findIndex((entry) => keyString(entry?.member) === keyString(parsedMember));
  if (idx >= 0) {
    if (!cleanRole) existing.splice(idx, 1);
    else existing[idx] = { ...existing[idx], role: cleanRole };
    return existing;
  }
  if (!cleanRole) return existing;
  const matchedMember =
    (group?.members || []).find((m) => keyString(m) === keyString(parsedMember)) || parsedMember;
  existing.push({ member: matchedMember, role: cleanRole });
  return existing;
}

export function buildMemberOptions(group, selectedKeys) {
  const selected = new Set(selectedKeys || []);
  return (group?.members || []).map((member) => ({
    key: keyString(member),
    selected: selected.has(keyString(member)),
  }));
}

export function normalizeSnapshot(raw) {
  return {
    ...raw,
    providers: Array.isArray(raw?.providers) ? raw.providers : [],
    accounts: Array.isArray(raw?.accounts) ? raw.accounts : [],
    groupChats: Array.isArray(raw?.groupChats) ? raw.groupChats : [],
    cueDirectChats: Array.isArray(raw?.cueDirectChats) ? raw.cueDirectChats : [],
    externalAgents: Array.isArray(raw?.externalAgents) ? raw.externalAgents : [],
    proxyPools: Array.isArray(raw?.proxyPools) ? raw.proxyPools : [],
    accountErrors: Array.isArray(raw?.accountErrors) ? raw.accountErrors : [],
    customProviders: Array.isArray(raw?.customProviders) ? raw.customProviders : [],
    settings: raw?.settings && typeof raw.settings === "object" ? raw.settings : {},
  };
}

// ---- snapshot reconciliation (same semantics as src/utils/accountSwitch.ts) ----

const streamPatches = new WeakMap();

function newer(a, b) {
  return Boolean(a) && Boolean(b) && BigInt(a) > BigInt(b);
}

export function applyChatStreamDelta(state, evt) {
  if (!state || !evt) return false;
  const direct = evt.kind === "direct";
  const list = direct ? state.cueDirectChats : state.groupChats;
  if (!list) return false;
  const version = direct ? state.cueDirectChatsVersion : state.groupChatsVersion;
  const patches = streamPatches.get(list);
  const last = patches?.get(evt.msgId)?.historyVersion;
  if (
    evt.historyVersion &&
    ((version && !newer(evt.historyVersion, version)) || (last && !newer(evt.historyVersion, last)))
  ) {
    return false;
  }
  const chat = direct
    ? (state.cueDirectChats || []).find(
        (c) => (c.providerId || "cue") === evt.providerId && c.accountUuid === evt.accountUuid,
      )
    : (state.groupChats || []).find((g) => g.id === evt.groupId);
  const msg = (chat?.messages || []).find((m) => m.id === evt.msgId);
  if (!msg) return false;
  msg.content = evt.content;
  if (evt.historyVersion) {
    if (patches) patches.set(evt.msgId, evt);
    else streamPatches.set(list, new Map([[evt.msgId, evt]]));
  } else if (direct) {
    state.cueDirectChatsVersion = undefined;
  } else {
    state.groupChatsVersion = undefined;
  }
  return true;
}

export function reconcileHistory(next, current) {
  if (!current) return next;
  let merged = next;
  for (const field of ["groupChats", "cueDirectChats"]) {
    const list = current[field];
    if (!list || list === merged[field]) continue;
    const versionKey = field === "groupChats" ? "groupChatsVersion" : "cueDirectChatsVersion";
    if (newer(current[versionKey], merged[versionKey])) {
      merged = { ...merged, [field]: list, [versionKey]: current[versionKey] };
    } else {
      streamPatches.get(list)?.forEach((evt) => applyChatStreamDelta(merged, evt));
    }
  }
  return merged;
}

export function restoreSwitchHistory(reply, current) {
  if (!reply) return null;
  let { groupChats, cueDirectChats } = reply;
  if (groupChats === undefined) {
    if (
      !reply.groupChatsVersion ||
      reply.groupChatsVersion !== current?.groupChatsVersion ||
      !current?.groupChats
    ) {
      return null;
    }
    groupChats = current.groupChats;
  }
  if (cueDirectChats === undefined) {
    if (
      !reply.cueDirectChatsVersion ||
      reply.cueDirectChatsVersion !== current?.cueDirectChatsVersion ||
      !current?.cueDirectChats
    ) {
      return null;
    }
    cueDirectChats = current.cueDirectChats;
  }
  return reconcileHistory({ ...reply, groupChats, cueDirectChats }, current);
}

export function mergeManagerEvent(payload, current) {
  if (!payload) return current;
  if (!current) {
    // A manager-state event may omit either history list when its version was
    // unchanged since the previous emit. Without a loaded baseline we cannot
    // tell an omitted list from a truly empty one, so force a full snapshot.
    if (payload.groupChats === undefined || payload.cueDirectChats === undefined) {
      return null;
    }
    return normalizeSnapshot(payload);
  }
  const restored = restoreSwitchHistory(payload, current);
  return restored ? normalizeSnapshot(restored) : null;
}

// Browser selections in WebKit can append block-boundary line breaks even
// when the DOM text has none (double-click on an inline user bubble). Strip
// only trailing overflow newlines that are not part of the DOM text;
// intentional newlines/spaces and partial selections are preserved verbatim.
export function normalizeUserBubbleSelection(raw, selected) {
  const rawText = String(raw ?? "");
  const selectedText = String(selected ?? "");
  if (selectedText === rawText) return selectedText;
  if (selectedText.length > rawText.length && selectedText.startsWith(rawText)) {
    const overflow = selectedText.slice(rawText.length);
    if (/^[\r\n]+$/.test(overflow)) return rawText;
  }
  return selectedText;
}

export function mergeMetaPatch(snapshot, patch) {
  if (!snapshot || !patch) return false;
  const acc = (snapshot.accounts || []).find(
    (a) => a.providerId === patch.providerId && a.uuid === patch.accountUuid,
  );
  if (!acc) return false;
  acc.alias = patch.alias;
  acc.agentName = patch.agentName ?? null;
  acc.avatarUrl = patch.avatarUrl ?? null;
  acc.quotaText = patch.quotaText ?? null;
  acc.quotaPercent = patch.quotaPercent ?? null;
  acc.quotaDetail = patch.quotaDetail ?? null;
  acc.authState = patch.authState;
  acc.cookieExpiresAtMs = patch.cookieExpiresAtMs ?? null;
  acc.cookieSessionOnly = patch.cookieSessionOnly;
  const rest = (snapshot.accountErrors || []).filter(
    (e) => !(e.providerId === patch.providerId && e.uuid === patch.accountUuid),
  );
  if (patch.pageError) {
    rest.push({ providerId: patch.providerId, uuid: patch.accountUuid, message: patch.pageError });
  }
  snapshot.accountErrors = rest;
  return true;
}

// ---- validation & IPC argument builders ----

export function validateAddAccount({ providerId, alias }, snapshot) {
  const provider = (snapshot?.providers || []).find((p) => p.id === providerId);
  if (!provider) return "请选择有效的服务";
  if (!provider.enabled) return "该服务当前不可用";
  const cleanAlias = String(alias || "").trim();
  if (!cleanAlias) return "请填写账号别名";
  if (cleanAlias.length > 32) return "账号别名不能超过 32 个字";
  const duplicate = (snapshot?.accounts || []).some(
    (acc) => acc.providerId === providerId && String(acc.alias || "").trim() === cleanAlias,
  );
  if (duplicate) return "同服务下已存在同名账号";
  return "";
}

export function validateGroupForm({ name, memberKeys }, snapshot, editingGroupId = null, now = Date.now()) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return "请填写群名称";
  if (cleanName.length > 32) return "群名称不能超过 32 个字";
  const groups = snapshot?.groupChats || [];
  const duplicate = groups.some(
    (group) => group.id !== editingGroupId && String(group.name || "").trim() === cleanName,
  );
  if (duplicate) return "请填写不重复的群名称";
  const keys = [...new Set((memberKeys || []).filter(Boolean))];
  if (keys.length < 1 || keys.length > 30) return "请选择 1 至 30 个成员";
  const editing = groups.find((group) => group.id === editingGroupId);
  const existingKeys = new Set((editing?.members || []).map((m) => keyString(m)));
  for (const key of keys) {
    const parsed = parseKey(key);
    if (!parsed) return "成员标识无效";
    // Existing members are preserved even if their account is temporarily ineligible;
    // the backend keeps them via allowed_existing.
    if (existingKeys.has(key)) continue;
    if (findExternalAgent(snapshot, parsed)) continue;
    const acc = findAccount(snapshot, key);
    if (!acc) return "所选账号不存在或已被移除";
    if (acc.authState === "logged_out") return `账号「${accountName(acc, snapshot)}」已退出登录，不能加入群聊`;
    if (!isAccountEligible(snapshot, acc, now)) {
      return `账号「${accountName(acc, snapshot)}」尚未完成有效登录（或登录态已过期）`;
    }
  }
  return "";
}

export function proxyPatchFor({ mode, proxyUrl, poolId, nodeId, viaRelay }) {
  const cleanMode = ["pool", "manual", "system"].includes(mode) ? mode : "system";
  if (cleanMode === "pool") {
    return {
      proxyMode: "pool",
      proxyUrl: "",
      proxyPoolId: String(poolId || "").trim(),
      proxyPoolNodeId: String(nodeId || "").trim(),
      proxyViaRelay: Boolean(viaRelay),
    };
  }
  if (cleanMode === "manual") {
    return {
      proxyMode: "manual",
      proxyUrl: String(proxyUrl || "").trim(),
      proxyPoolId: "",
      proxyPoolNodeId: "",
      proxyViaRelay: false,
    };
  }
  return {
    proxyMode: "system",
    proxyUrl: "",
    proxyPoolId: "",
    proxyPoolNodeId: "",
    proxyViaRelay: false,
  };
}

export function proxyTestArgs(acc, { mode, proxyUrl, poolId, nodeId, viaRelay } = {}) {
  const cleanMode = ["pool", "manual"].includes(mode) ? mode : "system";
  return {
    providerId: acc.providerId,
    proxyUrl: cleanMode === "manual" ? String(proxyUrl || "").trim() : "",
    accountUuid: acc.uuid,
    proxyPoolId: cleanMode === "pool" ? String(poolId || "").trim() : null,
    proxyPoolNodeId: cleanMode === "pool" ? String(nodeId || "").trim() : null,
    proxyViaRelay: Boolean(viaRelay),
  };
}

export function proxyFingerprint(acc, config = {}) {
  const args = proxyTestArgs(acc, config);
  const mode = args.proxyPoolId ? "pool" : args.proxyUrl ? "manual" : "system";
  return [
    args.providerId,
    args.accountUuid,
    mode,
    args.proxyUrl,
    args.proxyPoolId || "",
    args.proxyPoolNodeId || "",
    args.proxyViaRelay ? "1" : "0",
  ].join("|");
}

export function savedRouteConfig(acc) {
  const mode = proxyModeOf(acc);
  return {
    mode,
    proxyUrl: mode === "manual" ? String(acc?.proxyUrl || "").trim() : "",
    poolId: mode === "pool" ? String(acc?.proxyPoolId || "").trim() : "",
    nodeId: mode === "pool" ? String(acc?.proxyPoolNodeId || "").trim() : "",
    viaRelay: mode === "pool" ? Boolean(acc?.proxyViaRelay) : false,
  };
}

export function computeNativeOverlayHidden({
  screen,
  sheetOpen,
  prefsOpen,
  folded,
  narrow,
  hasAccount,
  switching = false,
}) {
  if (sheetOpen || prefsOpen) return true;
  if (switching) return true;
  if (screen !== "accountWeb") return true;
  if (!hasAccount) return true;
  if (narrow && !folded) return true;
  return false;
}

export function computeDesktopLayout({
  platform,
  screen,
  folded,
  narrow,
  sidebarRight,
  scrollTop,
  headerBottom,
  windowWidth,
  windowHeight,
}) {
  if (platform === "android" || platform === "ios") return null;
  let width = 0;
  if (!folded && !narrow && Number.isFinite(sidebarRight) && sidebarRight > 0) {
    width = Math.max(0, Math.min(900, sidebarRight));
  }
  const rawTop = screen === "accountWeb" && Number.isFinite(scrollTop) ? scrollTop : headerBottom;
  const top = Number.isFinite(rawTop) ? Math.max(0, Math.min(200, rawTop)) : 50;
  return {
    width: Math.round(width * 100) / 100,
    topOffset: Math.round(top * 100) / 100,
    viewportWidth: Number.isFinite(windowWidth) ? windowWidth : undefined,
    viewportHeight: Number.isFinite(windowHeight) ? windowHeight : undefined,
  };
}

export function settingsArgs(current, overrides = {}) {
  const s = current && typeof current === "object" ? current : {};
  return {
    minimizeToTray: s.minimizeToTray ?? true,
    globalShortcut: s.globalShortcut ?? "",
    autoApprove: s.autoApprove ?? false,
    isolateSameProxyKeepAlive: s.isolateSameProxyKeepAlive ?? true,
    maxWarmDesktopViews: s.maxWarmDesktopViews ?? 6,
    idleReclaimMins: s.idleReclaimMins ?? 30,
    memoryPressurePolicy: s.memoryPressurePolicy ?? "critical_only",
    silentSyncIntervalMins: s.silentSyncIntervalMins ?? 15,
    enableProtocolTransport: s.enableProtocolTransport ?? true,
    uiZoomPercent: s.uiZoomPercent ?? 100,
    replyNotificationEnabled: s.replyNotificationEnabled ?? true,
    replySoundEnabled: s.replySoundEnabled ?? true,
    replySoundPreset: s.replySoundPreset ?? "crystal",
    replySoundVolume: s.replySoundVolume ?? 85,
    // Never echo the offloaded custom-sound sentinel back as a data URL; null keeps
    // the existing custom sound untouched server-side.
    replySoundCustomName: null,
    replySoundCustomDataUrl: null,
    clearReplySoundCustom: false,
    notifyOnlyWhenBackground: s.notifyOnlyWhenBackground ?? false,
    persistentKeepAliveEnabled: s.persistentKeepAliveEnabled ?? true,
    ...overrides,
  };
}

export function dedupeError(err) {
  let text = String(err ?? "").trim();
  if (text.startsWith("Error: ")) text = text.slice("Error: ".length).trim();
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

// 同时常驻网页上限（1–24 的整数）；空值 / 非数字返回 null 由调用方提示并回显真实值。
export function clampWarmDesktopViews(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean") return null;
  if (typeof raw === "string" && !raw.trim()) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.max(1, Math.min(24, Math.round(num)));
}

// 闲置自动释放分钟数（0–180 的整数，0 表示不自动回收）；非法输入返回 null。
export function clampIdleReclaimMins(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean") return null;
  if (typeof raw === "string" && !raw.trim()) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(180, Math.round(num)));
}
