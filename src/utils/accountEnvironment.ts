import type { AccountRecord, ProxyPool } from "../types";

/**
 * 账号级环境与代理模式的纯逻辑辅助：不依赖 DOM / Tauri，可在 Node 单测中直接加载。
 */

export type AccountProxyMode = "pool" | "manual" | "system";

const PROXY_MODES: readonly AccountProxyMode[] = ["pool", "manual", "system"];

export function normalizeProxyMode(raw: unknown): AccountProxyMode | null {
  return typeof raw === "string" && (PROXY_MODES as readonly string[]).includes(raw)
    ? (raw as AccountProxyMode)
    : null;
}

/** 账号当前生效代理模式：优先显式 proxyMode，否则按旧字段推导（与服务端迁移同口径）。 */
export function accountProxyMode(
  acc: Pick<AccountRecord, "proxyMode" | "proxyPoolId" | "proxyUrl"> | null | undefined
): AccountProxyMode {
  if (!acc) return "system";
  const explicit = normalizeProxyMode(acc.proxyMode);
  if (explicit === "system") return "system";
  if (explicit === "pool" && acc.proxyPoolId && acc.proxyPoolId.trim()) return "pool";
  if (explicit === "manual" && acc.proxyUrl && acc.proxyUrl.trim()) return "manual";
  if (acc.proxyPoolId && acc.proxyPoolId.trim()) return "pool";
  if (acc.proxyUrl && acc.proxyUrl.trim()) return "manual";
  return "system";
}

export function proxyModeLabel(mode: AccountProxyMode): string {
  if (mode === "pool") return "代理池节点";
  if (mode === "manual") return "单独代理";
  return "跟随系统";
}

export function proxyModeShortLabel(mode: AccountProxyMode): string {
  if (mode === "pool") return "代理池";
  if (mode === "manual") return "单独代理";
  return "系统直连";
}

/** 用于测活保存门禁的草稿配置签名：任一字段变化都需要重新测活。 */
export function proxyDraftSignature(input: {
  mode: AccountProxyMode;
  proxyUrl?: string | null;
  proxyPoolId?: string | null;
  proxyPoolNodeId?: string | null;
  proxyViaRelay?: boolean;
}): string {
  const mode = input.mode;
  if (mode === "system") return "system";
  if (mode === "pool") {
    return `pool|${(input.proxyPoolId ?? "").trim()}|${(input.proxyPoolNodeId ?? "").trim()}`;
  }
  return `manual|${(input.proxyUrl ?? "").trim()}|${input.proxyViaRelay ? "1" : "0"}`;
}

const REGION_LABELS: Record<string, string> = {
  HK: "香港",
  MO: "澳门",
  TW: "台湾",
  CN: "中国大陆",
  JP: "日本",
  KR: "韩国",
  SG: "新加坡",
  MY: "马来西亚",
  TH: "泰国",
  VN: "越南",
  ID: "印度尼西亚",
  PH: "菲律宾",
  IN: "印度",
  TR: "土耳其",
  RU: "俄罗斯",
  US: "美国",
  CA: "加拿大",
  MX: "墨西哥",
  BR: "巴西",
  AR: "阿根廷",
  GB: "英国",
  UK: "英国",
  IE: "爱尔兰",
  DE: "德国",
  FR: "法国",
  NL: "荷兰",
  BE: "比利时",
  CH: "瑞士",
  AT: "奥地利",
  ES: "西班牙",
  IT: "意大利",
  PT: "葡萄牙",
  SE: "瑞典",
  NO: "挪威",
  DK: "丹麦",
  FI: "芬兰",
  PL: "波兰",
  CZ: "捷克",
  AU: "澳大利亚",
  NZ: "新西兰",
  AE: "阿联酋",
  IL: "以色列",
  ZA: "南非",
  EG: "埃及",
  NG: "尼日利亚",
};

const REGION_NAME_LABELS: Record<string, string> = {
  "hong kong": "香港",
  macau: "澳门",
  macao: "澳门",
  taiwan: "台湾",
  china: "中国大陆",
  japan: "日本",
  "south korea": "韩国",
  korea: "韩国",
  singapore: "新加坡",
  "united states": "美国",
  usa: "美国",
  "united kingdom": "英国",
  england: "英国",
  germany: "德国",
  france: "法国",
  netherlands: "荷兰",
  canada: "加拿大",
  australia: "澳大利亚",
  india: "印度",
  brazil: "巴西",
};

/** 从 ipinfo 风格地区文本（`HK · Hong Kong` / `United States`）解析国家码（可能为 null）。 */
export function regionCode(region: string | null | undefined): string | null {
  if (!region) return null;
  const first = region.trim().split(/[·,|/()]/)[0]?.trim() ?? "";
  if (/^[A-Za-z]{2}$/.test(first)) return first.toUpperCase();
  return null;
}

/** 地区中文短名（列表 / 胶囊用）：`HK · Hong Kong` → 香港；未知地区返回首个片段。 */
export function regionLabel(region: string | null | undefined): string {
  if (!region) return "";
  const raw = region.trim();
  if (!raw) return "";
  const first = raw.split(/[·,|/()]/)[0]?.trim() ?? "";
  const code = /^[A-Za-z]{2}$/.test(first) ? first.toUpperCase() : "";
  if (code && REGION_LABELS[code]) return REGION_LABELS[code];
  const byName = REGION_NAME_LABELS[first.toLowerCase()];
  if (byName) return byName;
  return first;
}

/** 完整地区展示：`HK · Hong Kong` → `香港 · Hong Kong`；`United States` → `美国`。 */
export function regionFullLabel(region: string | null | undefined): string {
  if (!region) return "";
  const raw = region.trim();
  if (!raw) return "";
  const parts = raw.split(/[·]/).map((p) => p.trim()).filter(Boolean);
  const head = regionLabel(parts[0] ?? raw);
  if (parts.length > 1) return `${head} · ${parts.slice(1).join(" · ")}`;
  return head || raw;
}

/** 完整地区展示别名（与抽屉 / 顶栏命名保持一致）。 */
export const exitRegionFull = regionFullLabel;

/** 账号列表 / 顶栏胶囊用的出口摘要：`香港 · 103.75.x.x`。 */
export function accountExitCapsule(acc: Pick<AccountRecord, "exitRegion" | "exitIp"> | null | undefined): {
  region: string;
  ip: string;
  text: string;
} | null {
  if (!acc) return null;
  const region = regionLabel(acc.exitRegion ?? null);
  const ip = (acc.exitIp ?? "").trim();
  if (!region && !ip) return null;
  const text = region && ip ? `${region} · ${ip}` : region || ip;
  return { region, ip, text };
}

/** 顶栏胶囊环境状态颜色：泄漏 / 离线 / 正常。 */
export function exitHealthTone(acc: Pick<AccountRecord, "exitIp" | "exitRegion" | "proxyMode" | "proxyPoolId" | "proxyUrl"> | null | undefined): "ok" | "warn" | "unknown" {
  if (!acc) return "unknown";
  const mode = accountProxyMode(acc);
  if (mode === "system") return "warn";
  if (!acc.exitIp) return "unknown";
  return "ok";
}

export const ACCOUNT_COLOR_PRESETS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "默认" },
  { value: "#d9534f", label: "珊瑚红" },
  { value: "#e08a2e", label: "琥珀" },
  { value: "#c9a227", label: "藤黄" },
  { value: "#3aa675", label: "松绿" },
  { value: "#3b82c4", label: "湖蓝" },
  { value: "#7c5cd6", label: "鸢尾紫" },
  { value: "#c2478f", label: "玫红" },
  { value: "#5b6472", label: "石墨" },
];

/** 颜色值归一校验（#rrggbb），非法返回 null。 */
export function normalizeAccountColor(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(v)) return null;
  return v.toLowerCase();
}

/** 标签输入框解析：逗号 / 中文逗号 / 分号 / 换行分隔，去重、去空、截断 24 字、最多 8 个。 */
export function parseTagsInput(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const piece of raw.split(/[,，;；\n]/)) {
    const tag = piece.trim().slice(0, 24);
    if (!tag || out.includes(tag)) continue;
    out.push(tag);
    if (out.length >= 8) break;
  }
  return out;
}

export function formatTagsInput(tags: string[] | null | undefined): string {
  return (tags ?? []).join("，");
}

export function envIssueLabel(code: string): string {
  switch (code) {
    case "exit_unreachable":
      return "出口不可达";
    case "exit_leak":
      return "出口 IP 泄漏";
    case "webrtc_off":
      return "WebRTC 防泄漏已关闭";
    case "ipv6_unprotected":
      return "IPv6 未禁用";
    case "dns_local":
      return "DNS 未走代理";
    case "timezone_drift":
      return "时区与出口地区不一致";
    case "locale_drift":
      return "语言与出口地区不一致";
    default:
      return code;
  }
}

export function proxyProtocolLabel(protocol: string | null | undefined): string {
  const p = (protocol ?? "").trim().toLowerCase();
  if (!p) return "—";
  if (p === "system") return "直连";
  if (p === "pool") return "代理池";
  return p.toUpperCase();
}

/** 指纹档案一句话摘要（抽屉 / 提示）。 */
export function fingerprintSummaryLine(profile: {
  seed: string;
  webglRenderer: string;
  fonts: string[];
  hardwareConcurrency: number;
  deviceMemory: number;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  uaPlatformLabel: string;
}): string {
  return `${profile.uaPlatformLabel} · ${profile.hardwareConcurrency} 核 / ${profile.deviceMemory}GB · ${profile.screenWidth}×${profile.screenHeight}@${profile.devicePixelRatio}x`;
}

/** 进程内缓存的动态模板提示检测（服务端 resolve_proxy_url_template_with_session 支持）。 */
export function poolHasDynamicTemplate(pool: Pick<ProxyPool, "proxies" | "dynamicRotating"> | null | undefined): boolean {
  if (!pool) return false;
  if (pool.dynamicRotating) return true;
  return pool.proxies.some((p) => /\{(account|session|rand|provider|uuid|short_uuid|alias)\}|%7b(account|session|rand|provider|uuid|short_uuid|alias)%7d/i.test(p));
}

/** 统计代理池内可用（启用且支持）订阅节点 + 手写节点总数。 */
export function poolNodeCounts(pool: Pick<ProxyPool, "proxies" | "subscriptionNodes"> | null | undefined): {
  total: number;
  usable: number;
} {
  if (!pool) return { total: 0, usable: 0 };
  const subs = pool.subscriptionNodes ?? [];
  const total = pool.proxies.length + subs.length;
  const usable =
    pool.proxies.length + subs.filter((n) => n.enabled && !n.unsupported).length;
  return { total, usable };
}

/** 测活结果是否允许保存：仅当结果为 ok（非目标站受限/失败）时可作为保存凭据。 */
export function isProxyProbePass(result: { ok?: boolean; targetBlocked?: boolean } | null | undefined): boolean {
  return Boolean(result && result.ok === true && !result.targetBlocked);
}
