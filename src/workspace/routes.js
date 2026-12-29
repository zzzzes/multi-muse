// Route management view helpers (线路管理).
// Pure HTML string builders + form draft helpers; no DOM access, no Tauri imports.
// main.js owns state/actions and passes presentation primitives through `h`.

import {
  TIMEZONE_PRESETS,
  accountKey,
  accountDot,
  accountName,
  findAccountError,
  findProvider,
  isAuthenticated,
  isUsableLatency,
  latencyBadge,
  nodeLatencyFor,
  normalizeProxyLines,
  parseNodeFilterTerms,
  poolNodeCounts,
  poolNodeEntries,
  proxyFingerprint,
  proxyModeOf,
  redactProxyText,
  sanitizeProxyDisplay as sanitizeProxyDisplayCore,
  relayPoolNodeOptions,
  relaySummary,
  routeMatrixLabel,
  sameExitDirectWarnings,
  sameExitWarnings,
  sanitizeProxyDisplay,
} from "./core.js";

const enc = encodeURIComponent;

export function localClashPoolName(profileName) {
  return `Clash · ${String(profileName || "本地配置").trim()}`;
}

export function localClashExistingPool(snapshot, profileName) {
  const target = localClashPoolName(profileName).trim();
  return (snapshot?.proxyPools || []).find((pool) => String(pool.name || "").trim() === target) || null;
}

function formatClashTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  try {
    return new Date(n).toLocaleString([], {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function escAttr(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function newPoolDraft(snapshot, overrides = {}) {
  return {
    id: null,
    name: "默认代理池",
    sourceTab: "sub",
    subUrl: "",
    nodeFilter: "",
    subNodes: [],
    subError: "",
    proxiesText: "",
    timezone: "",
    bypassTun: true,
    dynamicRotating: false,
    ipv6Enabled: false,
    accountKeys: {},
    testMap: {},
    busy: false,
    fetching: false,
    testing: false,
    error: "",
    ...overrides,
  };
}

export function poolDraftFromPool(pool, snapshot) {
  const accounts = snapshot?.accounts || [];
  const bound = {};
  for (const acc of accounts) {
    if (acc.proxyPoolId === pool.id) bound[accountKey(acc)] = true;
  }
  const hasSub = Boolean(
    (pool.subscriptionUrl || "").trim() ||
      (pool.subscriptionNodes || []).length > 0,
  );
  const hasManual = (pool.proxies || []).length > 0;
  return {
    id: pool.id,
    name: pool.name || "",
    sourceTab: hasSub || !hasManual ? "sub" : "manual",
    subUrl: pool.subscriptionUrl || "",
    nodeFilter: pool.nodeFilter || "",
    subNodes: (pool.subscriptionNodes || []).map((node) => ({
      ...node,
      enabled: Boolean(node.enabled) && !node.unsupported,
    })),
    subError: "",
    proxiesText: (pool.proxies || []).join("\n"),
    timezone: pool.timezone || "",
    bypassTun: pool.bypassTun !== false,
    dynamicRotating: Boolean(pool.dynamicRotating),
    ipv6Enabled: Boolean(pool.ipv6Enabled),
    accountKeys: bound,
    testMap: {},
    busy: false,
    fetching: false,
    testing: false,
    error: "",
  };
}

export function draftSelectedAccountKeys(draft) {
  const map = draft?.accountKeys || {};
  return Object.keys(map).filter((key) => map[key]);
}

export function poolSaveInputFromPool(pool, snapshot, overrides = {}) {
  const boundKeys = (snapshot?.accounts || [])
    .filter((acc) => acc.proxyPoolId === pool.id)
    .map((acc) => accountKey(acc));
  return {
    id: pool.id,
    name: pool.name || "",
    rawProxies: Array.isArray(overrides.rawProxies) ? overrides.rawProxies : pool.proxies || [],
    timezone: pool.timezone || "",
    accountKeys: overrides.accountKeys !== undefined ? overrides.accountKeys : boundKeys,
    subscriptionUrl: pool.subscriptionUrl || "",
    nodeFilter: pool.nodeFilter || "",
    subscriptionNodes:
      overrides.subscriptionNodes !== undefined
        ? overrides.subscriptionNodes
        : pool.subscriptionNodes || null,
    bypassTun: pool.bypassTun !== false,
    dynamicRotating: Boolean(pool.dynamicRotating),
    ipv6Enabled: Boolean(pool.ipv6Enabled),
    ...overrides,
  };
}

// ---------- page header ----------

export function routesTitleHtml(snapshot, ui, h) {
  const relay = relaySummary(snapshot);
  return `<section class="identity routesIdentity"><div class="routesHeadRow">
    <div class="row routesHeadLeft">${h.btn(
      "backRoutes",
      h.ic("back") + "返回",
      "border mini",
      "返回工作台",
    )}<div class="routesHeadText"><h1 class="routesHeading">线路管理</h1><p class="sub routesSubTitle">Mihomo 主 · Xray 兼容 · 不修改系统代理</p></div></div>
    <div class="row routesHeadActions">${h.btn(
      "relaySheet",
      h.ic("route") + `全局前置线路（${relay.enabled ? "已启用" : "未启用"}）`,
      `border mini ${relay.enabled ? "relayOn" : ""}`,
      "配置全局前置线路",
    )}${h.btn("newPool", h.ic("plus") + "新建代理池", "primary mini", "新建代理池")}</div>
  </div></section>`;
}

// ---------- topology ----------

function topologyHtml(snapshot, ui, h) {
  const pools = snapshot.proxyPools || [];
  const relay = relaySummary(snapshot);
  const boundByPool = new Map();
  for (const acc of snapshot.accounts || []) {
    if (!acc.proxyPoolId) continue;
    const list = boundByPool.get(acc.proxyPoolId) || [];
    list.push(acc);
    boundByPool.set(acc.proxyPoolId, list);
  }
  const activeRoutes = snapshot.activeRoutes || [];
  const cards = pools
    .map((pool) => {
      const counts = poolNodeCounts(pool);
      const bound = boundByPool.get(pool.id) || [];
      const failover = activeRoutes.filter(
        (route) => route.poolId === pool.id && route.failoverActive,
      ).length;
      const avatars = bound
        .slice(0, 4)
        .map(
          (acc) =>
            `<img src="${escAttr(h.thumbSrc(accountKey(acc)))}" alt="${escAttr(
              accountName(acc, snapshot),
            )}" title="${escAttr(accountName(acc, snapshot))}">`,
        )
        .join("");
      return `<button type="button" class="poolTopoNode pool ${
        pool.ipv6Enabled ? "v6" : ""
      }" data-act="editPool:${enc(pool.id)}" title="编辑代理池 ${escAttr(pool.name)}">
        <span class="topoKicker">POOL · ${counts.total} 节点</span>
        <strong class="topoName">${h.esc(pool.name)}</strong>
        <small class="topoMeta">${pool.ipv6Enabled ? "IPv6 开" : "IPv6 关"} · ${bound.length} 账号${
        failover ? ` · 容灾 ${failover}` : ""
      }${pool.dynamicRotating ? " · 动态轮换" : ""}</small>
        <span class="topoAccs">${avatars}${bound.length > 4 ? `<i>+${bound.length - 4}</i>` : ""}</span>
      </button>`;
    })
    .join("");
  return `<section class="poolTopo" aria-label="线路拓扑">
    <div class="poolTopoHead"><strong>线路拓扑</strong><small>全局前置 → 代理池（故障转移 / IPv6 开关）→ 绑定账号</small></div>
    <div class="poolTopoFlow">
      <button type="button" class="poolTopoNode relay ${
        relay.enabled ? "on" : "off"
      }" data-act="relaySheet" title="配置全局前置线路">
        <span class="topoKicker">GLOBAL ENTRY</span>
        <strong class="topoName">全局前置线路</strong>
        <small class="topoMeta">${h.esc(relay.text)}</small>
      </button>
      <span class="poolTopoLink" aria-hidden="true">${h.ic("right")}</span>
      <div class="poolTopoPools">${
        cards ||
        `<button type="button" class="poolTopoNode poolTopoEmpty" data-act="newPool" title="新建代理池">
          <span class="topoKicker">POOL · 0 节点</span>
          <strong class="topoName">尚未创建代理池</strong>
          <small class="topoMeta">点击新建代理池</small>
        </button>`
      }</div>
    </div>
  </section>`;
}

// ---------- quick import ----------

function importPanelHtml(snapshot, ui, h) {
  const activeTab = ui.importTab === "clash" ? "clash" : "sub";
  const message =
    activeTab === "clash" && ui.clashError
      ? { ok: false, text: ui.clashError }
      : ui.subMsg;
  let panel = "";
  if (activeTab === "sub") {
    panel = `<div class="routeFieldRow">
      <input id="routeSubUrl" type="text" maxlength="2048" placeholder="粘贴 Clash 订阅链接 (https://...) 或节点分享链接" value="${escAttr(
        ui.subUrl,
      )}" autocomplete="off" spellcheck="false" ${ui.subBusy ? "disabled" : ""}>
      <input id="routeSubName" type="text" maxlength="40" placeholder="代理池名称（可选）" value="${escAttr(
        ui.subName,
      )}" ${ui.subBusy ? "disabled" : ""}>
      ${h.btn("routeSubImport", ui.subBusy ? "导入中…" : "拉取并建池", "primary mini", "", Boolean(ui.subBusy))}
    </div>`;
  } else {
    const discovery = ui.clashDiscovery;
    const controller = discovery?.controller || null;
    const profiles = [...(discovery?.profiles || [])].sort(
      (a, b) =>
        Number(Boolean(b.isCurrent)) - Number(Boolean(a.isCurrent)) ||
        (Number(b.modifiedMs) || 0) - (Number(a.modifiedMs) || 0),
    );
    const groups = controller?.groups || [];
    const profilesHtml = profiles.length
      ? `<div class="routeClashBlock"><div class="routeClashTitle">本地 Clash 配置 · 当前生效档案置顶</div>${profiles
          .map((profile) => {
            const existing = localClashExistingPool(snapshot, profile.name);
            const stale = Boolean(
              existing &&
                Number(profile.modifiedMs) > 0 &&
                Number(existing.subscriptionUpdatedAtMs || 0) < Number(profile.modifiedMs),
            );
            const timeText = formatClashTime(profile.modifiedMs);
            const actionLabel = ui.clashImportingPath === profile.path
              ? "同步中…"
              : existing
                ? "覆盖更新已有池"
                : "导入新建池";
            return `<div class="routeClashRow ${profile.isCurrent ? "current" : ""} ${stale ? "stale" : ""}">
              <div class="grow"><div class="routeClashNameRow"><strong class="cut" title="${escAttr(profile.path)}">${h.esc(
                profile.name,
              )}</strong>${
                profile.isCurrent ? `<span class="badge routeClashBadge">当前生效</span>` : ""
              }${stale ? `<span class="badge warn routeClashBadge">配置已更新</span>` : ""}</div><small>${h.esc(
                profile.sourceApp || "Clash",
              )} · ${Number(profile.nodeCount) || 0} 个节点${timeText ? ` · 更新于 ${h.esc(timeText)}` : ""}${
                existing ? ` · 已导入到「${h.esc(existing.name)}」` : ""
              }</small>${
                stale
                  ? `<small class="warnText routeClashStaleHint">此配置比已导入的代理池更新，点击「覆盖更新已有池」保留绑定账号并自动重映射固定节点</small>`
                  : ""
              }</div>
              ${h.btn(
                `routeClashImport:${enc(profile.path)}`,
                actionLabel,
                existing ? "border mini" : "primary mini",
                `${existing ? "覆盖更新" : "导入"} ${profile.name}`,
                Boolean(ui.clashImportingPath),
              )}
            </div>`;
          })
          .join("")}</div>`
      : "";
    const groupsHtml = !controller
      ? ""
      : groups.length
        ? groups
          .map(
            (group) => `<div class="routeClashGroupRow">
              <span class="cut grow" title="${escAttr(group.name)}">${h.esc(group.name)}</span>
              <select data-route-clash-group="${escAttr(group.name)}" ${
              ui.clashSwitchingGroup ? "disabled" : ""
            }>${(group.all || [])
              .map((nodeName) => {
                const info = (controller.nodes || []).find((node) => node.name === nodeName);
                const delay = info?.delayMs ? ` · ${info.delayMs}ms` : "";
                return `<option value="${escAttr(nodeName)}" ${
                  group.now === nodeName ? "selected" : ""
                }>${escAttr(nodeName + delay)}</option>`;
              })
              .join("")}</select>
            </div>`,
          )
          .join("")
      : `<p class="sub">已连通 · ${(controller.nodes || []).length} 节点</p>`;
    const controllerHtml = controller
      ? `<div class="routeClashBlock"><div class="routeClashTitle">控制器（${h.esc(
          controller.controllerUrl,
        )}）</div>${groupsHtml}${
          controller.proxyUrl
            ? `<div class="row" style="margin-top:6px">${h.btn(
                "routeClashAddPort",
                h.ic("plus") + `添加 ${h.esc(controller.proxyUrl)} 到代理池`,
                "border mini",
                "把本机 Clash 端口加入代理池",
                Boolean(ui.subBusy),
              )}</div>`
            : ""
        }</div>`
      : discovery && profiles.length === 0
        ? `<p class="sub">未检测到本地 Clash 配置或控制器</p>`
        : "";
    panel = `<div class="routeFieldRow">
      <input id="routeClashCtrlUrl" type="text" maxlength="128" placeholder="控制器 127.0.0.1:9090" value="${escAttr(
        ui.clashControllerUrl,
      )}" autocomplete="off" spellcheck="false" ${ui.clashDiscovering ? "disabled" : ""}>
      <input id="routeClashSecret" type="text" maxlength="128" placeholder="Secret" value="${escAttr(
        ui.clashSecret,
      )}" autocomplete="off" spellcheck="false" ${ui.clashDiscovering ? "disabled" : ""}>
      ${h.btn(
        "routeClashScan",
        ui.clashDiscovering ? "扫描中…" : "检测本地 Clash",
        "primary mini",
        "",
        Boolean(ui.clashDiscovering),
      )}
    </div>${profilesHtml}${controllerHtml}`;
  }
  return `<section class="routeImportCard">
    <div class="routeTabs" role="tablist">
      ${h.btn("routeTab:sub", "Clash 订阅", `routeTab ${activeTab === "sub" ? "on" : ""}`)}
      ${h.btn("routeTab:clash", "本地 Clash", `routeTab ${activeTab === "clash" ? "on" : ""}`)}
    </div>
    ${panel}
    ${
      message
        ? `<div class="routeMsg ${message.ok ? "ok" : "err"}" role="status">${h.esc(
            message.text,
          )}</div>`
        : ""
    }
  </section>`;
}

// ---------- same-exit isolation notices ----------

function sameExitIsolationEnabled(snapshot) {
  return snapshot?.settings?.isolateSameProxyKeepAlive !== false;
}

export function sameExitIsolationNotice(snapshot) {
  return sameExitIsolationEnabled(snapshot)
    ? "当前已开启「同出口防风控隔离」：同平台同出口账号切换时会自动关闭旧网页以防风控；建议为账号分配不同节点，或按需前往「设置 → 性能与保活」调整。"
    : "当前已关闭「同出口防风控隔离」：同出口同平台账号会同时常驻，请留意同 IP 多开风控风险。";
}

function sameExitPolicyNoteHtml(snapshot, h) {
  return `<div class="sameExitPolicy ${sameExitIsolationEnabled(snapshot) ? "on" : "off"}">${h.esc(
    sameExitIsolationNotice(snapshot),
  )}</div><div class="sameExitActions">${h.btn(
    "openSettingsCat:performance",
    "去性能与保活设置 ›",
    "border mini sameExitSettingBtn",
    "前往 设置 → 性能与保活",
  )}</div>`;
}

// ---------- pool cards ----------

function poolCardHtml(pool, snapshot, ui, h) {
  const accounts = snapshot.accounts || [];
  const bound = accounts.filter((acc) => acc.proxyPoolId === pool.id);
  const counts = poolNodeCounts(pool);
  const entries = poolNodeEntries(pool);
  const lookup = (nodeKey) => nodeLatencyFor(ui.nodeLatency, pool.id, nodeKey);
  let usableCount = 0;
  for (const entry of entries) {
    const lat = lookup(entry.key);
    if (!lat || isUsableLatency(lat)) usableCount += 1;
  }
  const hasLatency = entries.some((entry) => Boolean(lookup(entry.key)));
  const expanded = Boolean(ui.expandedPools?.[pool.id]);
  const testing = Boolean(ui.testingPoolIds?.[pool.id]);
  const refreshing = Boolean(ui.refreshingPoolIds?.[pool.id]);
  const visible = expanded ? entries : entries.slice(0, 6);
  const nodeRows = visible
    .map((entry) => {
      const lat = lookup(entry.key);
      const badge = latencyBadge(lat);
      const pinnedNames = bound
        .filter((acc) => String(acc.proxyPoolNodeId ?? "").trim() === entry.key)
        .map((acc) => accountName(acc, snapshot));
      const usedText = pinnedNames.length
        ? `${pinnedNames.slice(0, 3).join("、")}${
            pinnedNames.length > 3 ? ` +${pinnedNames.length - 3}` : ""
          }`
        : bound.length
          ? "池内自动分配"
          : "未绑定";
      let stateLabel = pinnedNames.length >= 2 ? `同出口 ${pinnedNames.length}` : "未测速";
      let stateCls = pinnedNames.length >= 2 ? "warn" : "";
      if (lat) {
        if (isUsableLatency(lat)) {
          stateLabel = pinnedNames.length >= 2 ? `同出口 ${pinnedNames.length}` : "可用";
          stateCls = pinnedNames.length >= 2 ? "warn" : "ok";
        } else if (lat.targetBlocked) {
          stateLabel = "受限";
          stateCls = "warn";
        } else {
          stateLabel = "不可用";
          stateCls = "bad";
        }
      }
      return `<div class="poolNodeRow">
        <span class="poolProto">${h.esc(entry.protocol)}</span>
        <span class="poolNodeName cut" title="${escAttr(entry.label)}">${h.esc(entry.label)}</span>
        <span class="poolLat ${badge.cls}">${h.esc(badge.label)}</span>
        <span class="poolNodeUsed cut" title="${escAttr(usedText)}">${h.esc(usedText)}</span>
        <span class="poolNodeState ${stateCls}">${h.esc(stateLabel)}</span>
      </div>`;
    })
    .join("");
  const exits = sameExitWarnings(snapshot, pool);
  const warnHtml = exits.length
    ? `<div class="sameExitWarn" role="alert">${h.ic("alert")}<div>${exits
        .map(
          (item) =>
            `同平台共用静态出口：${h.esc(item.providerName)} 的「${h.esc(
              item.accounts.join("、"),
            )}」都固定在「${h.esc(item.nodeName)}」，可能触发同出口风控。`,
        )
        .join("<br>")}${sameExitPolicyNoteHtml(snapshot, h)}</div></div>`
    : "";
  const editingBindings = ui.bindingPoolId === pool.id;
  const bindingDraft = ui.bindingDrafts?.[pool.id] || {};
  const bindingHtml = editingBindings
    ? `<div class="poolBindEditor">
        <div class="between"><span class="sub">勾选要绑定到该池的账号</span><div class="row">${h.btn(
          `poolBindAll:${enc(pool.id)}`,
          "全选",
          "textBtn",
        )}${h.btn(`poolBindUnassigned:${enc(pool.id)}`, "仅未配代理", "textBtn")}${h.btn(
          `poolBindClear:${enc(pool.id)}`,
          "清空",
          "textBtn",
        )}</div></div>
        <div class="poolBindList">${
          accounts.length
            ? accounts
                .map((acc) => {
                  const key = accountKey(acc);
                  const provider = findProvider(snapshot, acc.providerId);
                  const otherPool =
                    acc.proxyPoolId && acc.proxyPoolId !== pool.id
                      ? (snapshot.proxyPools || []).find((p) => p.id === acc.proxyPoolId)
                      : null;
                  return `<label class="poolBindItem ${
                    bindingDraft[key] ? "on" : ""
                  }"><input type="checkbox" data-pool-bind-key="${escAttr(key)}" data-pool-bind-pool="${escAttr(
                    pool.id,
                  )}" ${bindingDraft[key] ? "checked" : ""}><span class="badge muted">${h.esc(
                    provider.shortName || provider.name || acc.providerId,
                  )}</span><span class="cut grow">${h.esc(
                    accountName(acc, snapshot),
                  )}</span>${otherPool ? `<small class="warnText">池:${h.esc(otherPool.name)}</small>` : ""}</label>`;
                })
                .join("")
            : `<p class="sub">暂无账号</p>`
        }</div>
        <div class="row" style="justify-content:flex-end;margin-top:7px">${h.btn(
          `poolBindCancel:${enc(pool.id)}`,
          "取消",
          "border mini",
        )}${h.btn(`poolBindSave:${enc(pool.id)}`, "保存绑定", "primary mini")}</div>
      </div>`
    : "";
  const dynamicHtml = pool.dynamicRotating
    ? `<div class="poolDynNote">动态轮换池：已绑定账号使用 <code>{account}</code> / <code>{session}</code> / <code>{rand}</code> 粘性轮换；可一键刷新会话 IP。</div>${
        bound.length
          ? `<div class="poolDynRow">${bound
              .map((acc) => {
                const key = accountKey(acc);
                return h.btn(
                  `rotateSession:${enc(key)}`,
                  ui.rotatingKeys?.[key]
                    ? "换 IP 中…"
                    : `${accountName(acc, snapshot)} · 换 IP`,
                  "border mini",
                  "刷新该账号代理会话 IP",
                  Boolean(ui.rotatingKeys?.[key]),
                );
              })
              .join("")}</div>`
          : ""
      }`
    : "";
  return `<article class="poolCard" data-pool-id="${escAttr(pool.id)}">
    <div class="poolCardTop">
      <div class="poolTitleWrap"><strong class="poolName cut">${h.esc(pool.name || "未命名代理池")}</strong><span class="badge muted">${counts.total} 节点</span><span class="sub">可用 ${usableCount}/${counts.total}</span></div>
      <div class="poolOps">
        ${h.btn(
          `poolTest:${enc(pool.id)}`,
          testing ? "测速中…" : h.ic("clock") + "测速",
          "border mini",
          "一键测速",
          testing || !counts.total,
        )}
        ${
          pool.subscriptionUrl
            ? h.btn(
                `poolRefresh:${enc(pool.id)}`,
                refreshing ? "刷新中…" : h.ic("refresh") + "刷新订阅",
                "border mini",
                "重新拉取订阅节点",
                refreshing,
              )
            : ""
        }
        ${h.btn(`editPool:${enc(pool.id)}`, h.ic("edit") + "编辑", "border mini", "编辑代理池")}
        ${h.btn(`deletePool:${enc(pool.id)}`, "删除", "border mini badText", "删除代理池")}
      </div>
    </div>
    <div class="poolMetaRow">
      <span>${h.esc(pool.timezone || "跟随系统")}</span><span class="vr"></span>
      <span>${bound.length} 账号</span><span class="vr"></span>
      ${h.btn(
        `poolToggle:ipv6:${enc(pool.id)}`,
        pool.ipv6Enabled ? "IPv6 路由 开" : "IPv6 路由 关",
        `poolToggle ${pool.ipv6Enabled ? "on" : ""}`,
        "IPv6 路由开关（默认关闭：仅 IPv4 出站）",
      )}
      ${h.btn(
        `poolToggle:bypassTun:${enc(pool.id)}`,
        pool.bypassTun !== false ? "绕过 TUN 开" : "绕过 TUN 关",
        `poolToggle ${pool.bypassTun !== false ? "on" : ""}`,
        "绕过系统 TUN 直连节点",
      )}
      ${h.btn(
        `poolToggle:dynamic:${enc(pool.id)}`,
        pool.dynamicRotating ? "动态轮换 开" : "动态轮换 关",
        `poolToggle ${pool.dynamicRotating ? "on" : ""}`,
        "动态轮换模式",
      )}
    </div>
    ${
      hasLatency
        ? `<div class="poolLatActions">${h.btn(
            `poolKeepUsable:${enc(pool.id)}`,
            "仅留可用",
            "border mini",
            "仅保留测速可用节点并保存",
          )}${h.btn(
            `poolSortLatency:${enc(pool.id)}`,
            "按延迟排序",
            "border mini",
            "按延迟排序并保存",
          )}</div>`
        : ""
    }
    ${nodeRows ? `<div class="poolNodes">${nodeRows}</div>` : `<p class="sub poolNoNodes">尚无节点</p>`}
    ${
      entries.length > 6
        ? `<div class="row poolExpandRow">${h.btn(
            `poolExpand:${enc(pool.id)}`,
            expanded ? "收起节点" : `展开全部 ${entries.length} 个节点`,
            "textBtn",
          )}</div>`
        : ""
    }
    ${warnHtml}
    ${dynamicHtml}
    <div class="poolBindBar">
      <div class="poolAccChips">${
        bound.length
          ? bound
              .map(
                (acc) =>
                  `<span class="poolAccChip">${h.esc(accountName(acc, snapshot))}</span>`,
              )
              .join("")
          : `<span class="sub">尚未绑定账号</span>`
      }</div>
      ${h.btn(
        `poolBindEditor:${enc(pool.id)}`,
        editingBindings ? "收起绑定管理" : "管理绑定账号",
        "border mini",
        "管理绑定账号",
      )}
    </div>
    ${bindingHtml}
  </article>`;
}

// ---------- account route matrix ----------

const ENV_ISSUE_LABELS = {
  exit_unreachable: "出口不可达",
  exit_leak: "出口 IP 泄漏风险",
  webrtc_off: "WebRTC 未开启防泄漏",
  ipv6_unprotected: "IPv6 未禁用",
  dns_local: "DNS 未经代理解析",
  timezone_drift: "时区与出口地区不一致",
  locale_drift: "语言与出口地区不一致",
};

function envReportHtml(acc, key, report, ui, h) {
  if (!report) return "";
  const fp = report.fingerprint || {};
  const busy = Boolean(ui.envBusyKeys?.[key]);
  const issues = (report.issues || []).map(
    (code) => ENV_ISSUE_LABELS[code] || code,
  );
  const align = (ok, label) =>
    `<span class="envFlag ${ok ? "ok" : "warn"}">${h.esc(label)}${ok ? " ✓" : " · 待对齐"}</span>`;
  return `<div class="envReport" data-env-report="${escAttr(key)}">
    <div class="envGrid">
      <span>出口 IP <b>${h.esc(report.exitIp || "未获取")}${
        report.exitRegion ? ` · ${h.esc(report.exitRegion)}` : ""
      }</b></span>
      <span>协议 / 耗时 <b>${h.esc(report.protocol || "—")}${
        Number(report.latencyMs) > 0 ? ` · ${Number(report.latencyMs)} ms` : ""
      }</b></span>
      <span>时区 <b>${h.esc(report.timezone || report.systemTimezone || "跟随系统")}</b>${align(
        report.timezoneAligned,
        "已对齐",
      )}</span>
      <span>语言 <b>${h.esc(report.locale || report.systemLocale || "跟随系统")}</b>${align(
        report.localeAligned,
        "已对齐",
      )}</span>
      <span>WebRTC <b>${report.webrtcGuard ? "防泄漏已开" : "未开启"}</b></span>
      <span>DNS <b>${report.dnsRemote ? "经代理解析" : "本地解析"}</b></span>
      <span>IPv6 <b>${report.blockIpv6 ? "已禁用（防泄漏）" : "未禁用"}</b></span>
      <span>指纹 <b>稳定档案 · seed ${h.esc(String(fp.seed || "").slice(0, 16))}</b></span>
    </div>
    <div class="envFingerprint">Canvas / WebGL（${h.esc(
      fp.webglVendor || "—",
    )} · ${h.esc(fp.webglRenderer || "—")}）/ Audio / 字体 ${(fp.fonts || []).length} 项 / CPU ${
      fp.hardwareConcurrency ?? "—"
    } 核 / 内存 ${fp.deviceMemory ?? "—"} GB / ${fp.screenWidth ?? "—"}×${
      fp.screenHeight ?? "—"
    }@${fp.devicePixelRatio ?? "—"}x / UA 与 Client Hints 自洽（${h.esc(fp.uaPlatformLabel || "—")}）</div>
    ${
      issues.length
        ? `<div class="envIssues">${issues
            .map((label) => `<span class="badge warn">${h.esc(label)}</span>`)
            .join("")}</div>`
        : `<div class="envOkLine">${h.esc(report.message || "环境检测通过，出口与指纹设置一致")}</div>`
    }
    <div class="row envOps">
      ${h.btn(
        `envAlign:${enc(key)}`,
        busy ? "对齐中…" : "一键对齐时区语言",
        "border mini",
        "按出口地区对齐时区与语言",
        busy,
      )}
      ${h.btn(
        `envReset:${enc(key)}`,
        busy ? "重置中…" : "重置指纹",
        "border mini",
        "重置该账号的稳定指纹档案（仅此操作会改变指纹）",
        busy,
      )}
      ${h.btn(`envDetect:${enc(key)}`, busy ? "检测中…" : "重新检测", "border mini", "重新检测该账号环境", busy)}
    </div>
  </div>`;
}

function matrixHtml(snapshot, ui, h) {
  const accounts = snapshot.accounts || [];
  const directExits = sameExitDirectWarnings(snapshot);
  const directWarnHtml = directExits.length
    ? `<div class="sameExitWarn sameExitDirectWarn" role="alert">${h.ic("alert")}<div>${directExits
        .map(
          (item) =>
            `同平台共用「跟随系统」出口：${h.esc(item.providerName)} 的「${h.esc(
              item.accounts.join("、"),
            )}」都跟随系统网络，可能触发同出口风控。`,
        )
        .join("<br>")}${sameExitPolicyNoteHtml(snapshot, h)}</div></div>`
    : "";
  const focusKey = ui.focusAccountKey || "";
  const rows = accounts
    .map((acc) => {
      const key = accountKey(acc);
      const provider = findProvider(snapshot, acc.providerId);
      const risky = !isAuthenticated(acc) || Boolean(findAccountError(snapshot, acc));
      const err = findAccountError(snapshot, acc);
      const statusText = !isAuthenticated(acc) ? "需登录" : err ? "异常" : "已登录";
      const statusCls = !isAuthenticated(acc) ? "off" : err ? "warn" : "ok";
      const result = ui.routeTestResults?.[key];
      const testing = Boolean(ui.testingRouteKeys?.[key]);
      const envBusy = Boolean(ui.envBusyKeys?.[key]);
      let resultHtml = "";
      if (testing) {
        resultHtml = `<div class="routeResult">测速查 IP 中…（不影响其他账号同时测速）</div>`;
      } else if (result) {
        if (result.pass) {
          resultHtml = `<div class="routeResult ok">${
            Number.isFinite(result.latencyMs) && result.latencyMs > 0
              ? `${result.latencyMs} ms`
              : "已连通"
          }${result.protocol ? ` · ${h.esc(result.protocol)}` : ""}${
            result.exitLocation ? ` · ${h.esc(result.exitLocation)}` : ""
          }${result.exitIp ? ` · ${h.esc(result.exitIp)}` : ""}</div>`;
        } else if (result.targetBlocked) {
          resultHtml = `<div class="routeResult bad">目标站受限：${h.esc(
            redactProxyText(result.message || "请稍后重试"),
          )}</div>`;
        } else {
          resultHtml = `<div class="routeResult bad">测速失败：${h.esc(
            redactProxyText(result.message || "无法连接"),
          )}</div>`;
        }
      }
      return `<div class="routeAccRow ${focusKey === key ? "focused" : ""}" data-account-key="${escAttr(key)}">
        <div class="routeAccTop">
          ${h.avatar(key, accountDot(snapshot, acc) || "ok")}
          <div class="grow routeAccMain">
            <div class="routeAccName"><strong class="cut">${h.esc(
              accountName(acc, snapshot),
            )}</strong><span class="badge muted">${h.esc(
              provider.shortName || provider.name || acc.providerId,
            )}</span><span class="routeStatusPill ${statusCls}">${statusText}</span></div>
            <small class="cut">${h.esc(routeMatrixLabel(snapshot, acc))}</small>
          </div>
          <div class="routeAccOps">${h.btn(
            `routeTestAccount:${enc(key)}`,
            testing ? "测速中…" : "测速查 IP",
            "border mini",
            "测速并查看当前出口 IP",
            testing,
          )}${h.btn(
            `envDetect:${enc(key)}`,
            envBusy ? "检测中…" : "环境检测",
            "border mini",
            "检测出口 IP、时区、语言、WebRTC 与指纹状态",
            envBusy,
          )}${h.btn(
            `routeConfig:${enc(key)}`,
            "配置线路",
            "primary mini",
            "配置该账号使用代理池节点 / 单独代理 / 跟随系统",
          )}</div>
        </div>
        ${resultHtml}
        ${envReportHtml(acc, key, ui.envReports?.[key], ui, h)}
      </div>`;
    })
    .join("");
  return `<section class="routeMatrix" id="routeMatrix">
    <div class="between routeSectionHead"><strong>账号线路与出口（${accounts.length}）</strong><small>账号的代理配置只在这里管理；每个账号可独立并发测速与环境检测</small></div>
    ${directWarnHtml}
    ${rows || `<p class="sub">尚未添加账号。</p>`}
  </section>`;
}

export function routesBodyHtml(snapshot, ui, h) {
  const pools = snapshot.proxyPools || [];
  return `<div class="routesPage">
    ${topologyHtml(snapshot, ui, h)}
    ${importPanelHtml(snapshot, ui, h)}
    <section class="routePoolsSection">
      <div class="between routeSectionHead"><strong>代理池（${pools.length}）</strong><small>测速、订阅刷新与账号绑定会直接落盘</small></div>
      ${
        pools.length
          ? `<div class="poolList">${pools
              .map((pool) => poolCardHtml(pool, snapshot, ui, h))
              .join("")}</div>`
          : `<div class="routeEmpty"><p class="empty">尚未创建代理池。可直接粘贴 Clash 订阅，或新建手动节点池。</p>${h.btn(
              "newPool",
              h.ic("plus") + "新建代理池",
              "primary mini",
            )}</div>`
      }
    </section>
    ${matrixHtml(snapshot, ui, h)}
  </div>`;
}

// ---------- proxy pool sheet ----------

export function poolSheetMeta(draft) {
  return {
    title: draft.id ? "编辑代理池" : "新建代理池",
    sub: draft.id
      ? "修改节点、开关或绑定账号后保存并应用"
      : "从订阅或手动节点创建代理池，仅监听本机随机端口",
  };
}

export function poolSheetBodyHtml(draft, snapshot, h) {
  const accounts = snapshot.accounts || [];
  const selected = draftSelectedAccountKeys(draft);
  const activeTab = draft.sourceTab === "manual" ? "manual" : "sub";
  const enabledSubs = (draft.subNodes || []).filter(
    (node) => node && node.enabled && !node.unsupported,
  ).length;
  const manualLines = normalizeProxyLines(draft.proxiesText);
  const terms = parseNodeFilterTerms(draft.nodeFilter);
  const matches = (node) =>
    terms.length === 0 || terms.some((term) => String(node.name || "").toLowerCase().includes(term));
  const visibleNodes = (draft.subNodes || []).filter(matches);
  const testMap = draft.testMap || {};
  const hasSubLatency = (draft.subNodes || []).some(
    (node) => !node.unsupported && testMap[node.id],
  );
  const busy = Boolean(draft.busy);
  const lock = busy || draft.fetching || draft.testing;

  let sourceHtml = "";
  if (activeTab === "sub") {
    const nodeList = visibleNodes.length
      ? visibleNodes
          .map((node) => {
            const badge = latencyBadge(testMap[node.id]);
            const unsupported = Boolean(node.unsupported);
            return `<label class="draftNodeRow ${node.enabled ? "on" : ""} ${
              unsupported ? "bad" : ""
            }"><input type="checkbox" data-pool-node-id="${escAttr(node.id)}" ${
              node.enabled ? "checked" : ""
            } ${unsupported ? "disabled" : ""} ${lock ? "disabled" : ""}><span class="poolProto">${h.esc(
              String(node.protocol || "node").toUpperCase(),
            )}</span><span class="cut grow" title="${escAttr(
              `${node.server || ""}:${node.port || ""}`,
            )}">${h.esc(node.name || node.id)}</span>${
              unsupported
                ? `<span class="poolLat bad" title="${escAttr(node.unsupported)}">不支持</span>`
                : `<span class="poolLat ${badge.cls}">${h.esc(badge.label)}</span>`
            }</label>`;
          })
          .join("")
      : `<p class="sub">无匹配「${h.esc(draft.nodeFilter)}」的节点</p>`;
    sourceHtml = `<div class="routeFieldRow">
        <input id="poolSubUrlInput" type="text" maxlength="2048" placeholder="粘贴机场订阅链接（Clash / Base64）或 vless:// / ss:// 节点链接" value="${escAttr(
          draft.subUrl,
        )}" autocomplete="off" spellcheck="false" ${
          busy || draft.fetching ? "disabled" : ""
        }>
        ${h.btn(
          "poolSubFetch",
          draft.fetching ? "解析中…" : "拉取解析",
          "border mini",
          "拉取解析订阅节点",
          busy || draft.fetching,
        )}
      </div>
      ${draft.subError ? `<div class="routeMsg err" role="alert">${h.esc(draft.subError)}</div>` : ""}
      ${
        (draft.subNodes || []).length
          ? `<div class="routeFieldRow poolFilterRow">
              <input id="poolNodeFilterInput" type="text" maxlength="80" placeholder="按地区/关键词过滤，如：美国|日本|新加坡" value="${escAttr(
                draft.nodeFilter,
              )}" ${lock ? "disabled" : ""}>
              ${h.btn("poolSubSelectMatched", "仅选匹配", "border mini", "", lock)}
              ${h.btn("poolSubSelectAll", "全选", "border mini", "", lock)}
              ${h.btn("poolSubClear", "清空", "border mini", "", lock)}
              ${
                hasSubLatency
                  ? h.btn("poolSubKeepUsable", "仅留可用", "border mini", "", lock) +
                    h.btn("poolSubSortLatency", "按延迟", "border mini", "", lock)
                  : ""
              }
            </div>
            <div class="poolHint">已启用 ${enabledSubs}/${(draft.subNodes || []).length} 个订阅节点（单池最多同时运行 40 个节点）</div>
            <div class="draftNodeList">${nodeList}</div>`
          : `<div class="poolHint">支持 vmess / vless / ss / trojan / hysteria2 / tuic。仅监听本机随机端口供绑定账号使用，不改系统代理。</div>`
      }`;
  } else {
    const manualResults = Object.entries(testMap)
      .filter(([key]) => key.startsWith("manual:"))
      .map(([key, entry]) => ({ raw: key.slice("manual:".length), entry }));
    const manualRows = manualResults
      .map(({ raw, entry }) => {
        const badge = latencyBadge(entry);
        return `<div class="draftManualRow"><span class="cut grow">${h.esc(
          sanitizeProxyDisplay(raw),
        )}</span><span class="poolLat ${badge.cls}">${h.esc(badge.label)}</span></div>`;
      })
      .join("");
    sourceHtml = `<textarea id="poolProxiesInput" rows="5" spellcheck="false" placeholder="http://{account}:{session}@127.0.0.1:2260&#10;http://127.0.0.1:17891-17895&#10;socks5://user:pw@host:1080" ${
      busy || draft.testing ? "disabled" : ""
    }>${h.esc(draft.proxiesText)}</textarea>
      <div class="poolHint">支持端口区间与动态模板：<code>{account}</code>（按账号粘性会话，可一键换 IP）、<code>{session}</code>、<code>{rand}</code>（按连接随机换 IP）。</div>
      ${manualRows ? `<div class="draftManualList">${manualRows}</div>` : ""}`;
  }

  const timezoneHtml = `<label class="sheetLabel">联动默认时区（可选）</label>
    <input id="poolTimezoneInput" type="text" maxlength="64" placeholder="如 America/Los_Angeles（新绑定账号自动应用）" value="${escAttr(
      draft.timezone,
    )}" ${busy ? "disabled" : ""}>
    <div class="tzChips">${TIMEZONE_PRESETS.map((preset) =>
      h.btn(
        `poolTzPreset:${enc(preset.value)}`,
        h.esc(preset.label),
        `tzChip ${draft.timezone === preset.value ? "on" : ""}`,
        "",
        busy,
      ),
    ).join("")}</div>`;

  const switchHtml = `<label class="checkRow"><input type="checkbox" id="poolBypassTun" ${
    draft.bypassTun !== false ? "checked" : ""
  } ${busy ? "disabled" : ""}><span>绕过系统 TUN 直连节点（避免与小火箭/Clash 双层代理）</span></label>
    <label class="checkRow"><input type="checkbox" id="poolDynamicRotating" ${
      draft.dynamicRotating ? "checked" : ""
    } ${busy ? "disabled" : ""}><span>动态轮换模式（按请求/连接自动换 IP，适配住宅动态代理）</span></label>
    <label class="checkRow"><input type="checkbox" id="poolIpv6" ${
      draft.ipv6Enabled ? "checked" : ""
    } ${busy ? "disabled" : ""}><span>启用 IPv6 出口路由（默认关闭：仅 IPv4 出站防泄漏）</span></label>`;

  const accountRows = accounts.length
    ? accounts
        .map((acc) => {
          const key = accountKey(acc);
          const provider = findProvider(snapshot, acc.providerId);
          const checked = Boolean(draft.accountKeys?.[key]);
          const otherPool =
            acc.proxyPoolId && acc.proxyPoolId !== draft.id
              ? (snapshot.proxyPools || []).find((pool) => pool.id === acc.proxyPoolId)
              : null;
          return `<label class="draftAccRow ${checked ? "on" : ""}"><input type="checkbox" data-pool-account-key="${escAttr(
            key,
          )}" ${checked ? "checked" : ""} ${busy ? "disabled" : ""}><span class="badge muted">${h.esc(
            provider.shortName || provider.name || acc.providerId,
          )}</span><span class="cut grow">${h.esc(accountName(acc, snapshot))}</span>${
            otherPool
              ? `<small class="warnText">池:${h.esc(otherPool.name)}</small>`
              : acc.proxyUrl
                ? `<small class="warnText">独立代理</small>`
                : ""
          }</label>`;
        })
        .join("")
    : `<p class="sub">暂无可绑定账号</p>`;

  return `<div class="poolSheetGrid">
    <div class="poolSheetCol">
      <label class="sheetLabel">代理池名称</label>
      <input id="poolNameInput" type="text" maxlength="40" placeholder="例如：美西住宅池" value="${escAttr(
        draft.name,
      )}" ${busy ? "disabled" : ""}>
      <div class="poolSourceHead">
        <div class="tabs innerTabs">
          ${h.btn("poolSourceTab:sub", `订阅节点 (${enabledSubs})`, activeTab === "sub" ? "on" : "")}
          ${h.btn("poolSourceTab:manual", `手动节点 (${manualLines.length})`, activeTab === "manual" ? "on" : "")}
        </div>
        ${h.btn(
          "poolTestDraft",
          draft.testing ? "测速中…" : "测速",
          "border mini",
          "测试当前草稿节点",
          busy || draft.testing,
        )}
      </div>
      <div class="poolSourceBox">${sourceHtml}</div>
      ${timezoneHtml}
      ${switchHtml}
    </div>
    <div class="poolSheetCol">
      <div class="between poolBindHead"><span class="sheetLabel">批量绑定账号（已选 ${selected.length}/${accounts.length}）</span><div class="row">${h.btn(
        "poolBindAllDraft",
        "全选",
        "textBtn",
        "",
        busy,
      )}${h.btn("poolBindUnassignedDraft", "仅未配代理", "textBtn", "", busy)}${h.btn(
        "poolBindClearDraft",
        "清空",
        "textBtn",
        "",
        busy,
      )}</div></div>
      <div class="draftAccList">${accountRows}</div>
      <div class="poolHint">支持端口区间与占位符 <code>{account}</code> / <code>{session}</code> / <code>{rand}</code>；同地区故障自动转移，全局前置线路可在页头配置。</div>
    </div>
  </div>
  <div class="sheetFooter">
    ${draft.id ? h.btn("poolSheetDelete", "删除此池", "border badText", "删除此池", busy) : ""}
    <span class="grow"></span>
    ${h.btn("close", "取消", "", "", busy)}
    ${h.btn("poolSave", busy ? "保存中…" : "保存并应用", "primary", "", busy)}
  </div>`;
}

// ---------- global relay sheet ----------

export function relaySheetMeta() {
  return {
    title: "全局前置线路",
    sub: "Mihomo 主 · Xray 兼容 · 不修改系统代理",
  };
}

export function relaySheetBodyHtml(draft, snapshot, h) {
  const pools = snapshot.proxyPools || [];
  const pool = draft.poolId ? pools.find((item) => item.id === draft.poolId) || null : null;
  const nodeOptions = pool ? relayPoolNodeOptions(pool) : [];
  const busy = Boolean(draft.busy);
  return `<label class="checkRow"><input type="checkbox" id="relayEnabled" ${
    draft.enabled ? "checked" : ""
  } ${busy ? "disabled" : ""}><span>启用全局前置线路代理（二级中转，免开本机系统代理）</span></label>
  <label class="sheetLabel">选择中转代理池或手填节点</label>
  <select id="relayPoolSelect" ${busy ? "disabled" : ""}>
    <option value="" ${!pool ? "selected" : ""}>手填节点地址</option>
    ${pools
      .map(
        (item) =>
          `<option value="${escAttr(item.id)}" ${draft.poolId === item.id ? "selected" : ""}>代理池 · ${h.esc(
            item.name,
          )}</option>`,
      )
      .join("")}
  </select>
  ${
    pool
      ? `<label class="sheetLabel">前置池内节点（可选）</label>
        <select id="relayNodeSelect" ${busy ? "disabled" : ""}>
          <option value="">自动选择池内首个可用节点</option>
          ${nodeOptions
            .map(
              (opt) =>
                `<option value="${escAttr(opt.id)}" ${draft.nodeId === opt.id ? "selected" : ""}>${h.esc(
                  opt.label,
                )}</option>`,
            )
            .join("")}
        </select>`
      : `<label class="sheetLabel">手填节点地址</label>
        <input id="relayManualUrl" type="text" maxlength="512" placeholder="http://127.0.0.1:7890 / socks5://..." value="${escAttr(
          draft.manualUrl,
        )}" autocomplete="off" spellcheck="false" ${busy ? "disabled" : ""}>`
  }
  <label class="checkRow"><input type="checkbox" id="relayBypassTun" ${
    draft.bypassTun !== false ? "checked" : ""
  } ${busy ? "disabled" : ""}><span>绕过系统 TUN 直连节点（避免与小火箭/Clash 双层代理）</span></label>
  <div class="sheetFooter"><span class="grow"></span>${h.btn("close", "取消", "", "", busy)}${h.btn(
    "relaySave",
    busy ? "保存中…" : "保存前置线路",
    "primary",
    "",
    busy,
  )}</div>`;
}

// ---------- account route configuration sheet ----------

export function routeConfigMeta(acc) {
  return {
    title: "配置线路",
    sub: acc ? `${acc.alias || acc.uuid} · ${acc.providerId}` : "账号代理配置",
  };
}

export function routeConfigBodyHtml(acc, snapshot, draft, h, options = {}) {
  const showOpenRoutes = options.showOpenRoutes !== false;
  const key = acc ? accountKey(acc) : "";
  const pools = snapshot.proxyPools || [];
  const config = {
    mode: draft.proxyMode,
    proxyUrl: draft.proxyUrl,
    poolId: draft.proxyPoolId,
    nodeId: draft.proxyPoolNodeId,
  };
  const probe = draft.probe;
  const probeOk =
    Boolean(probe) &&
    probe.pass === true &&
    probe.fingerprint === proxyFingerprint(acc, config);
  let modeFields = "";
  if (config.mode === "pool") {
    const selectedPool = pools.find((pool) => pool.id === config.poolId) || null;
    const nodeEntries = selectedPool
      ? poolNodeEntries(selectedPool).filter((entry) => !entry.unsupported)
      : [];
    modeFields = selectedPool
      ? `<label>代理池<select id="routeProxyPoolSelect" name="proxyPoolId"><option value="">请选择代理池</option>${pools
          .map(
            (pool) =>
              `<option value="${escAttr(pool.id)}" ${
                pool.id === config.poolId ? "selected" : ""
              }>${h.esc(pool.name)}</option>`,
          )
          .join("")}</select></label><label>池内固定节点<select id="routeProxyNodeSelect" name="proxyPoolNodeId"><option value="">自动分配（池内故障转移）</option>${nodeEntries
          .map(
            (entry) =>
              `<option value="${escAttr(entry.id)}" ${
                entry.id === config.nodeId ? "selected" : ""
              }>${h.esc(
                entry.kind === "manual" ? `[手动] ${entry.label}` : `[${entry.protocol}] ${entry.label}`,
              )}</option>`,
          )
          .join("")}</select></label>`
      : pools.length
        ? `<label>代理池<select id="routeProxyPoolSelect" name="proxyPoolId"><option value="" selected>请选择代理池</option>${pools
            .map(
              (pool) =>
                `<option value="${escAttr(pool.id)}">${h.esc(pool.name)}</option>`,
            )
            .join("")}</select></label>`
        : `<p class="note warn">本机尚未配置代理池，请先在「线路管理」新建代理池、导入订阅或改用单独代理/跟随系统。</p>`;
  } else if (config.mode === "manual") {
    modeFields = `<label>单独代理地址<input id="routeProxyUrlInput" type="text" placeholder="http://127.0.0.1:7890 或 socks5h://host:port" value="${escAttr(
      config.proxyUrl || "",
    )}"></label>`;
  } else {
    modeFields = `<p class="sub">使用系统网络，不使用代理；原有代理配置不再生效。</p>`;
  }
  const configValid =
    config.mode === "system" ||
    (config.mode === "manual"
      ? Boolean(String(config.proxyUrl || "").trim())
      : Boolean(config.poolId));
  const status = draft.testing
    ? "正在检测当前线路…"
    : draft.error
      ? draft.error
      : !configValid
        ? config.mode === "pool"
          ? "请选择要使用的代理池。"
          : "请填写单独代理地址。"
        : probe
          ? probe.pass === true
            ? `测活通过 · ${probe.latencyMs ?? "?"} ms${
                probe.protocol ? " · " + probe.protocol : ""
              }${probe.exitIp ? " · " + probe.exitIp : ""}${
                probe.exitLocation ? " · " + probe.exitLocation : ""
              }`
            : probe.targetBlocked
              ? `目标站点拒绝或限流，未通过验证：${redactProxyText(probe.message || "请稍后重试")}`
              : `检测失败：${redactProxyText(probe.message || "无法连接")}`
          : "应用非系统线路前请先点击「检测」，测活通过后才能保存（测活不通过不允许保存）。";
  const relayNote = acc?.proxyViaRelay ? " · 经全局前置线路" : "";
  return `<div class="routeConfigSheet">
    <div class="lightBox">当前生效：${h.esc(routeMatrixLabel(snapshot, acc))}${h.esc(
      relayNote,
    )}。测活通过后才会保存；保存后切回该账号时后端会再次校验真实出口，失败将阻断打开并给出去线路管理修复的入口。</div>
    <div class="seg" style="margin-top:8px">${[
      ["pool", "代理池节点"],
      ["manual", "单独代理"],
      ["system", "跟随系统"],
    ]
      .map(([id, label]) =>
        h.btn(
          `routeProxyMode:${id}`,
          label,
          config.mode === id ? "on" : "",
          "",
          Boolean(draft.testing || draft.applying),
        ),
      )
      .join("")}</div>
    ${modeFields}
    <div class="note ${probe && !probe.pass ? "warn" : ""}" role="status">${escAttr(status)}</div>
    <div class="end routeConfigFooter">
      ${
        showOpenRoutes
          ? h.btn(
              `openRoutesPage:${encodeURIComponent(key)}`,
              "管理全部代理池 ›",
              "border",
              "打开完整线路管理页并定位此账号",
            )
          : ""
      }
      <span class="grow"></span>
      ${h.btn("close", "取消", "border")}
      ${h.btn(
        "routeProbe",
        draft.testing ? "检测中…" : "检测测活",
        "border",
        "",
        Boolean(draft.testing || draft.applying || config.mode === "system" || !configValid),
      )}
      ${h.btn(
        "routeApply",
        draft.applying ? "保存中…" : "保存并应用",
        "primary",
        "",
        Boolean(
          draft.testing ||
            draft.applying ||
            !configValid ||
            (config.mode !== "system" && !probeOk),
        ),
      )}
    </div>
  </div>`;
}
