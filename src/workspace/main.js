// Production workspace entry.
// The visual language, landscape canvas, plush logo, sidebar and settings layout
// are kept intact; all data and actions come from the real Tauri backend through
// controller.js.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import packageJson from "../../package.json";
import { createController } from "./controller.js";
import {
  MODES,
  SIDEBAR_DEFAULT_WIDTH,
  accountCode,
  accountDot,
  accountKey,
  accountName,
  accountStatus,
  artIndex,
  baseAccountKey,
  clampIdleReclaimMins,
  clampSidebarWidth,
  clampWarmDesktopViews,
  compactResetLabel,
  compactSidebarRouteLabel,
  computeDesktopLayout,
  computeDropAccountOrder,
  computeNativeOverlayHidden,
  defaultRolePrompt,
  directBusy,
  directChatFor,
  directTopics,
  existingSidebarGroups,
  findAccount,
  findAccountError,
  findProvider,
  groupBusy,
  groupMemberRole,
  groupModeKey,
  groupsForAccount,
  isAccountEligible,
  isAuthenticated,
  isBusyStatus,
  isPureNativeProvider,
  isUsableLatency,
  keepUsablePool,
  keyString,
  latencyBadge,
  memberDisplay,
  mergeSubscriptionNodes,
  modeIndex,
  modeKey,
  modeName,
  moveAccountOrder,
  moveGroupOrder,
  nodeLatencyFor,
  normalizeProxyLines,
  normalizeSidebarGroup,
  normalizeUserBubbleSelection,
  parseNodeFilterTerms,
  pendingDirectMessage,
  poolNodeCounts,
  poolNodeEntries,
  poolTestResultMap,
  proxyFingerprint,
  quotaCardModel,
  recordNodeLatencies,
  redactProxyText,
  remainingQuota,
  renderSafeChatMarkdown,
  resolvePoolNodeDisplayName,
  routeMatrixLabel,
  safeCustomAvatarUrl,
  sidebarAccountSections,
  sidebarRouteLabel,
  sortPoolByLatency,
  supportsDirectChat,
  usesNativeDirectStage,
} from "./core.js";
import {
  localClashExistingPool,
  localClashPoolName,
  newPoolDraft,
  poolDraftFromPool,
  poolSaveInputFromPool,
  poolSheetBodyHtml,
  poolSheetMeta,
  relaySheetBodyHtml,
  relaySheetMeta,
  routeConfigBodyHtml,
  routeConfigMeta,
  routesBodyHtml,
  routesTitleHtml,
} from "./routes.js";

const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;
const APP_VERSION = packageJson.version || "";
const UI_PREFS_KEY = "mm-workspace-ui-v1";
const DRAFTS_KEY = "mm-workspace-drafts-v1";

const paths = {
  menu: "M3 5h18v14H3zM9 5v14",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
  book: "M12 6c-3-2-7-2-10-1v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  route: "M7 6h9a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h9M7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M21 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  moon: "M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z",
  sun: "M16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19",
  settings:
    "M10 3h4l.6 2.2 2 .9 2.1-.9 2.2 3.6-1.7 1.6v3.1l1.7 1.6-2.2 3.7-2.2-.9-1.9.9L14 21h-4l-.7-2.2-1.9-.9-2.1.9-2.2-3.7 1.7-1.6v-3.1L3.1 8.8l2.2-3.6 2 .9 2-.9ZM15.2 12a3.2 3.2 0 1 0-6.4 0 3.2 3.2 0 1 0 6.4 0",
  shield: "M12 2.5 20 6v5c0 5-3.5 8.4-8 10.5C7.5 19.4 4 16 4 11V6ZM8.5 11.6l2.3 2.4 4.8-5",
  arrow: "M12 20V4M5 11l7-7 7 7",
  plus: "M12 5v14M5 12h14",
  down: "m6 9 6 6 6-6",
  right: "m9 6 6 6-6 6",
  edit: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l1-4 8-8 3 3-8 8Z",
  bubble: "M20.5 11.6A8.5 8 0 0 1 12 20q-2 0-4-.8L3 20.5l1.4-4.8A8.5 8.5 0 1 1 20.5 11.6Z",
  team: "M9 11a4 4 0 1 0 0-8 4 4 0 1 0 0 8Zm-7 9v-2a5 5 0 0 1 5-4h4a5 5 0 0 1 5 4v2M16 4a3.5 3.5 0 0 1 0 7m2 3q4 1 4 6",
  layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
  close: "M6 6l12 12M18 6 6 18",
  alert: "M12 4 2 20h20ZM12 10v4m0 3v.1",
  spark: "M12 3c.9 6 3 8 9 9-6 1-8 3-9 9-1-6-3-8-9-9 6-1 8-3 9-9Z",
  back: "M20 12H4m6-6-6 6 6 6",
  check: "m4 12 5 5 11-11",
  lock: "M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  save: "M6 3h12v18l-6-4-6 4z",
  at: "M16 8v7q0 4 4 1a9.4 9.4 0 1 0-4 5M16 12a4 4 0 1 0-8 0 4 4 0 1 0 8 0",
  branch: "M4 12h5q3 0 3-3t3-3h5m-4-3 4 3-4 3M9 12q3 0 3 3t3 3h5m-4-3 4 3-4 3",
  eye: "M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0",
  copy: "M9 8h11v13H9zM5 16H3V3h13v2",
  stop: "M7 7h10v10H7z",
  clock: "M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0m-9-5v5l3 2",
  refresh: "M20 11a8.2 8.2 0 0 0-14-5L4 8m0-4v4h4M4 13a8.2 8.2 0 0 0 14 5l2-2m0 4v-4h-4",
  download: "M12 3v12m-5-5 5 5 5-5M4 20h16",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  minus: "M5 12h14",
  square: "M6 6h12v12H6z",
};

const themes = [
  ["#f6f4e9", "#e2ebe0", "#d8e1d6", "#a3c1b6", "#638e82", "#2c6359", "#163f39", "#dc7650"],
  ["#fff4e6", "#f7e1c6", "#f5d6bc", "#ebb08d", "#bc7058", "#914737", "#653e35", "#ef673c"],
  ["#f8f6ef", "#dae7f1", "#bdcfdf", "#96afc5", "#64879e", "#345873", "#203d55", "#e48969"],
  ["#fbf5e6", "#f2e7c8", "#ead7aa", "#d3b177", "#ae8c52", "#796536", "#504827", "#dd723d"],
  ["#f6f3ec", "#e8e1eb", "#dcd3e6", "#b6abc8", "#8b7ca8", "#685985", "#453f64", "#de977a"],
];
const artNames = ["松林", "晚霞", "雪山", "沙丘", "暮色"];

const artSceneCache = new Map();
const ART_SCENE_CACHE_LIMIT = 8;

function drawArtScene(c, index, thumbImage = false, nightMode = false) {
  let seed = index * 30121 + 2357;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const w = thumbImage ? 115 : c.clientWidth;
  const h = thumbImage ? 115 : c.clientHeight;
  const d = thumbImage ? 1 : Math.min(2, devicePixelRatio || 1);
  if (!w || !h) return;
  const cacheKey = `${index}|${w}|${h}|${d}|${nightMode ? 1 : 0}|${thumbImage ? 1 : 0}`;
  const cached = artSceneCache.get(cacheKey);
  if (cached) {
    artSceneCache.delete(cacheKey);
    artSceneCache.set(cacheKey, cached);
    c.width = cached.width;
    c.height = cached.height;
    const target = c.getContext("2d");
    if (target) target.drawImage(cached, 0, 0);
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = w * d;
  canvas.height = h * d;
  const g = canvas.getContext("2d");
  if (!g) return;
  g.scale(d, d);
  const p = nightMode
    ? [
        "#182831",
        "#24373c",
        "#375052",
        ["#44635e", "#664e4d", "#405a79", "#665b49", "#524d70"][index],
        ["#2e524e", "#523d3b", "#2f465c", "#504631", "#3e3955"][index],
        "#183636",
        "#0c2629",
        "#f7eac7",
      ]
    : themes[index];
  const base = nightMode ? "#121e20" : "#f8f8f3";
  const grad = (y, z, stops) => {
    const v = g.createLinearGradient(0, y, 0, z);
    stops.forEach(([k, col]) => v.addColorStop(k, col));
    return v;
  };
  const fill = (v) => {
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
  };
  const circle = (x, y, r, v) => {
    g.fillStyle = v;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  fill(grad(0, h, [[0, p[1]], [0.42, p[0]], [0.92, base]]));
  if (!thumbImage) {
    const glow = g.createRadialGradient(w * 0.5, h * 0.34, 0, w * 0.5, h * 0.34, w * 0.47);
    glow.addColorStop(0, base);
    glow.addColorStop(1, `${base}00`);
    fill(glow);
    if (nightMode) {
      const saved = seed;
      for (let i = 0; i < 100; i += 1) circle(rand() * w, rand() * h * 0.5, rand() * 0.85, "#fff8");
      seed = saved;
    }
  }
  circle(
    w * (thumbImage ? 0.67 : index % 2 ? 0.18 : w < 580 ? 0.895 : 0.756),
    h * (thumbImage ? 0.28 : 0.295),
    thumbImage ? 13 : Math.min(h * 0.062, w * 0.039),
    p[7],
  );
  for (let i = 0; i < 80; i += 1) {
    const y = rand() * h * 0.45 + h * 0.14;
    g.fillStyle = `${p[0]}42`;
    g.fillRect(rand() * w - w * 0.07, y, rand() * w * 0.22, rand() * 0.9);
  }
  const noise = Array.from({ length: 1024 }, rand);
  const wave = (t) => {
    const k = Math.floor(t);
    const f = t - k;
    return noise[k % 1024] * (1 - f) + noise[(k + 1) % 1024] * f - 0.5;
  };
  const pine = (x, y, s, col) => {
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(x, y - s);
    g.lineTo(x + s * 0.016, y);
    g.lineTo(x - s * 0.014, y);
    g.fill();
    for (let j = 0; j < 13; j += 1) {
      const u = j / 14;
      const span = s * (0.025 + u * 0.17) * (0.64 + rand() * 0.42);
      const py = y - s + s * (u * 0.88 + 0.05);
      g.beginPath();
      g.moveTo(x, py - s * 0.08);
      for (const dir of [-1, 1]) {
        g.lineTo(x + dir * span, py + s * (0.07 + rand() * 0.04));
        g.lineTo(x + dir * span * 0.45, py + s * 0.08);
        g.lineTo(x, py + s * 0.1);
        g.lineTo(x, py - s * 0.08);
      }
      g.fill();
    }
  };
  for (let k = 0; k < 6; k += 1) {
    const points = [];
    const shift = rand() * 300;
    const scale = Math.max(200, Math.min(w, 1450));
    for (let x = 0; x <= w + 1; x += 1) {
      const t = x / w;
      const edge = Math.abs(t * 2 - 1);
      const e = thumbImage ? 0 : Math.pow(1 - Math.min(edge, 1), 1.28);
      const a = shift + (x / scale) * 8;
      const ripple =
        0.19 * wave(a) +
        0.1 * wave(2.4 * a) +
        0.036 * wave(5 * a) +
        0.018 * wave(13 * a) +
        0.009 * wave(31 * a) +
        0.005 * wave(89 * a);
      let y =
        h *
        (0.26 +
          0.087 * k +
          e * (0.48 + 0.064 * k) +
          ripple * (thumbImage ? 1.2 : 1) +
          Math.sin(t * 14 + k * 3 + index) * 0.05 +
          (thumbImage ? -0.02 : 0));
      if (index === 2 && k === 2) {
        const peak = Math.abs((t - (thumbImage ? 0.47 : 0.81)) * (thumbImage ? 1.1 : 4));
        y = Math.min(y, h * (0.2 + peak * 0.64 + 0.025 * wave(a * 10)));
      }
      points.push(y);
    }
    const col = p[Math.min(k + 2, 6)];
    g.globalAlpha = k === 5 ? 0.93 : 0.87;
    g.beginPath();
    g.moveTo(0, h);
    points.forEach((y, x) => g.lineTo(x, y));
    g.lineTo(w, h);
    g.closePath();
    g.fillStyle = grad(h * 0.3, h, [[0, col], [0.6, col], [1, p[2]]]);
    g.fill();
    if (k >= 2 && index !== 3) {
      for (let x = 0; x < w; x += 0.8 + rand() * 3) {
        const yy = points[x | 0];
        if (yy > h) continue;
        const size = (0.004 + rand() * 0.031) * (k - 1.4) * h;
        pine(x, yy + size * 0.3, size, col);
      }
    }
    g.globalAlpha = 1;
    if (k === 2 || k === 4) {
      fill(grad(h * (k === 2 ? 0.36 : 0.53), h, [[0, `${p[0]}00`], [0.45, `${p[0]}91`], [1, base]]));
    }
  }
  if (!thumbImage) {
    for (let i = 0; i < 7; i += 1) {
      const x = (index % 2 ? w * 0.78 : w * 0.21) + (rand() - 0.5) * w * 0.11;
      const y = h * (0.265 + rand() * 0.1) + (x % 5);
      const s = 2.5 + rand() * 4.5;
      g.beginPath();
      g.moveTo(x - s, y - s * 0.4);
      g.quadraticCurveTo(x - s * 0.4, y - s * 0.36, x, y + s * 0.26);
      g.quadraticCurveTo(x + s * 0.4, y - s * 0.47, x + s, y - s * 0.52);
      g.strokeStyle = nightMode ? "#becac4" : p[6];
      g.lineWidth = 0.97;
      g.stroke();
    }
    const fog = g.createRadialGradient(w * 0.5, h * 0.48, w * 0.055, w * 0.5, h * 0.48, w * 0.385);
    fog.addColorStop(0, `${base}e8`);
    fog.addColorStop(0.68, `${base}70`);
    fog.addColorStop(1, `${base}00`);
    fill(fog);
    fill(grad(0, h, [[0, `${base}87`], [0.17, `${base}00`], [0.48, `${base}00`], [0.74, `${base}77`], [0.94, `${base}f0`], [1, base]]));
  }
  const image = g.getImageData(0, 0, canvas.width, canvas.height);
  const v = image.data;
  for (let j = 0; j < v.length; j += 4) {
    const grain = (rand() - 0.5) * (thumbImage ? 20 : 12) * (1 - Math.pow(j / v.length, 4));
    v[j] += grain;
    v[j + 1] += grain;
    v[j + 2] += grain;
  }
  g.putImageData(image, 0, 0);
  artSceneCache.set(cacheKey, canvas);
  while (artSceneCache.size > ART_SCENE_CACHE_LIMIT) {
    const oldest = artSceneCache.keys().next().value;
    artSceneCache.delete(oldest);
  }
  c.width = canvas.width;
  c.height = canvas.height;
  const target = c.getContext("2d");
  if (target) target.drawImage(canvas, 0, 0);
}

const thumbs = themes.map((_, i) => {
  const c = document.createElement("canvas");
  drawArtScene(c, i, true);
  return c.toDataURL();
});

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k] || paths.bubble}"/></svg>`;
const btn = (act, s, cl = "", tip = "", disabled = false) =>
  `<button type="button" class="${cl}" data-act="${act}" ${disabled ? "disabled" : ""} ${tip ? `aria-label="${esc(tip)}" title="${esc(tip)}"` : ""}>${s}</button>`;
const ico = (v, k, a = "", b = "") => (b ? btn(v, ic(k), `icon ${a}`, b) : btn(v, ic(k), "icon", a));
const kv = (k, v) => `<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;

function loadUiPrefs() {
  const defaults = {
    theme: "light",
    showArt: true,
    reduceMotion: false,
    landing: "account",
    enterSend: true,
    sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
    artOverrides: {},
    collapsedGroups: {},
    lastView: null,
  };
  try {
    const raw = localStorage.getItem(UI_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...(parsed && typeof parsed === "object" ? parsed : {}),
      sidebarWidth: clampSidebarWidth(parsed?.sidebarWidth),
      artOverrides: parsed?.artOverrides && typeof parsed.artOverrides === "object" ? parsed.artOverrides : {},
      collapsedGroups:
        parsed?.collapsedGroups && typeof parsed.collapsedGroups === "object" && !Array.isArray(parsed.collapsedGroups)
          ? parsed.collapsedGroups
          : {},
      lastView: parsed?.lastView && typeof parsed.lastView === "object" ? parsed.lastView : null,
    };
  } catch {
    return defaults;
  }
}

function saveUiPrefs() {
  try {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify(uiPrefs));
  } catch {
    // UI preferences are secondary; failure must not block the workspace.
  }
}

function loadDrafts() {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveDrafts() {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // ignore
  }
}

const uiPrefs = loadUiPrefs();
let night = uiPrefs.theme === "dark";
let showArt = uiPrefs.showArt !== false;
const drafts = loadDrafts();
const groupTargets = {};

let screen = null;
let settingsCat = "general";
let activeFocus = null;
let skyKey = "";
let toastTimer = 0;
let sendErrorByRoom = {};
let switchingKey = null;
let switchingEpoch = 0;
let switchingError = "";
let switchingErrorKey = "";
let stageEpoch = 0;
let bootstrapped = false;
const refreshingAccountKeys = new Set();
let sheetError = "";
let openSheet = null;
let renderedSheetKey = null;
let prefFocus = null;
let wasNarrow = innerWidth <= 760;
let sidebarOrganize = false;
let sidebarOrderBusy = false;
let sidebarRenderDeferred = false;
let acctDrag = null;
const domMemo = { side: "", head: "", title: "", scroll: "", writebox: "" };
let renderTimer = 0;

let addDraft = null;
let renameDraft = null;
let botDraft = null;
let inspectDraft = null;
let groupDraft = null;
let memberDraft = null;
let noteDraft = null;
let memoryDraft = null;
let backupDraft = null;
let searchDraft = null;

function createRouteUiState() {
  return {
    importTab: "sub",
    subUrl: "",
    subName: "",
    subBusy: false,
    subMsg: null,
    clashControllerUrl: "",
    clashSecret: "",
    clashDiscovering: false,
    clashDiscovery: null,
    clashError: "",
    clashSwitchingGroup: null,
    clashImportingPath: null,
    testingPoolIds: {},
    refreshingPoolIds: {},
    rotatingKeys: {},
    testingRouteKeys: {},
    envBusyKeys: {},
    envReports: {},
    focusAccountKey: "",
    pendingFocusScroll: false,
    routeDraft: null,
    routeTestResults: {},
    nodeLatency: {},
    expandedPools: {},
    bindingPoolId: null,
    bindingDrafts: {},
    poolSheet: null,
    relaySheet: null,
  };
}
const routeUi = createRouteUiState();
function routeHelpers() {
  return {
    esc,
    ic,
    btn,
    avatar,
    thumbSrc: (keyOrAcc) => avatarSrc(keyOrAcc),
  };
}

const controller = createController({
  invoke,
  listen,
  onChange: () => scheduleRender(),
});
const cstate = controller.state;

function snapshot() {
  return cstate.snapshot;
}
function accounts() {
  return snapshot()?.accounts || [];
}
function groups() {
  return snapshot()?.groupChats || [];
}
function accountByKey(key) {
  return findAccount(snapshot(), key);
}
function currentAccountKey() {
  return cstate.selection.accountKey;
}
function currentAccount() {
  const acc = accountByKey(currentAccountKey());
  if (acc) return acc;
  return accounts()[0] || null;
}
function currentBotAccount() {
  return accountByKey(cstate.selection.botKey) || currentAccount();
}
function currentGroup() {
  return groups().find((g) => g.id === cstate.selection.groupId) || groups()[0] || null;
}
function artOf(keyOrAcc) {
  const key = keyString(keyOrAcc);
  const override = uiPrefs.artOverrides?.[key];
  if (typeof override === "number" && override >= 0 && override < themes.length) return override;
  return artIndex(baseAccountKey(keyOrAcc) ? keyString(baseAccountKey(keyOrAcc)) : key);
}
function customAvatarOf(keyOrAcc) {
  const acc =
    keyOrAcc && typeof keyOrAcc === "object" && "customAvatar" in keyOrAcc
      ? keyOrAcc
      : accountByKey(keyOrAcc);
  return safeCustomAvatarUrl(acc?.customAvatar);
}
function avatarSrc(keyOrAcc) {
  return customAvatarOf(keyOrAcc) || thumbs[artOf(keyOrAcc)];
}
function avatar(keyOrAcc, status = "") {
  const src = avatarSrc(keyOrAcc);
  return `<span class="thumb"><img src="${esc(src)}" alt="">${
    status ? `<i class="${status === "off" ? "off" : status === "warn" ? "down" : ""}"></i>` : ""
  }</span>`;
}
function applySidebarWidth(width) {
  const clamped = clampSidebarWidth(width);
  uiPrefs.sidebarWidth = clamped;
  document.documentElement.style.setProperty("--side-w", `${clamped}px`);
  return clamped;
}
function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  toastTimer = setTimeout(() => {
    $("toast").textContent = "";
  }, 2600);
}
function shortError(err) {
  const text = String(err ?? "").trim();
  return text.length > 90 ? `${text.slice(0, 87)}…` : text;
}

function applyThemeClass() {
  document.documentElement.classList.toggle("dark", night);
  document.documentElement.classList.toggle("reduce-motion", Boolean(uiPrefs.reduceMotion));
}

function setHtmlMemo(key, el, html) {
  if (!el) return false;
  if (domMemo[key] === html) return false;
  domMemo[key] = html;
  el.innerHTML = html;
  return true;
}

function resetDomMemo() {
  for (const key of Object.keys(domMemo)) domMemo[key] = "";
}

let composingDraft = false;
document.addEventListener("compositionstart", (e) => {
  if (e.target.id === "draft") composingDraft = true;
});
document.addEventListener("compositionend", (e) => {
  if (e.target.id === "draft") {
    composingDraft = false;
    scheduleRender();
  }
});
function cancelScheduledRender() {
  if (renderTimer) {
    clearTimeout(renderTimer);
    renderTimer = 0;
  }
  scheduleRender.queued = false;
}
function scheduleRender() {
  if (scheduleRender.queued) return;
  scheduleRender.queued = true;
  // setTimeout keeps backend-driven updates paintable even when the webview is
  // occluded/backgrounded and requestAnimationFrame is throttled by the OS.
  renderTimer = setTimeout(() => {
    renderTimer = 0;
    scheduleRender.queued = false;
    if (composingDraft && document.activeElement === $("draft")) return;
    composingDraft = false;
    render(false);
  }, 0);
}

function scheduleNativeSync() {
  if (scheduleNativeSync.queued) return;
  scheduleNativeSync.queued = true;
  setTimeout(() => {
    scheduleNativeSync.queued = false;
    void syncNativeNow();
  }, 0);
}

// Serialize native visibility changes. A slow layout reply must not reopen a page
// over a newer account selection, a modal or a group conversation.
let nativeQueue = Promise.resolve();
let nativeRevision = 0;
function syncNativeNow() {
  const revision = ++nativeRevision;
  nativeQueue = nativeQueue.then(() => syncNativeLayout(revision), () => syncNativeLayout(revision));
  return nativeQueue;
}

async function syncNativeLayout(revision) {
  const snap = snapshot();
  if (!snap) return;
  const folded = $("app").classList.contains("folded");
  const narrow = innerWidth <= 760;
  const acc = currentAccount();
  const hasWebAccount = Boolean(
    acc && screen === "accountWeb" && !usesNativeDirectStage(acc) &&
    snap.activeAccount && keyString(snap.activeAccount) === accountKey(acc),
  );
  const hidden = computeNativeOverlayHidden({
    screen,
    sheetOpen: !$("shade").hidden,
    prefsOpen: !$("preferences").hidden,
    folded,
    narrow,
    hasAccount: hasWebAccount,
    switching: Boolean(switchingKey) || Boolean(snap.switchingAccount),
  });
  if (hidden) await controller.setNativeOverlayHidden(true);
  const sideRect = $("side")?.getBoundingClientRect();
  const scrollRect = $("scroll")?.getBoundingClientRect();
  const headRect = $("head")?.getBoundingClientRect();
  const layout = computeDesktopLayout({
    platform: snap.platform,
    screen,
    folded,
    narrow,
    sidebarRight: sideRect?.right,
    scrollTop: scrollRect?.top,
    headerBottom: headRect?.bottom,
    windowWidth: innerWidth,
    windowHeight: innerHeight,
  });
  if (layout) {
    const result = await controller.syncDesktopLayout(layout);
    if (!result.ok) {
      await controller.setNativeOverlayHidden(true);
      toast(result.error || "网页布局同步失败");
      return;
    }
  }
  if (!hidden && revision === nativeRevision && screen === "accountWeb" &&
      $("shade").hidden && preferences.hidden && !switchingKey && !snapshot()?.switchingAccount &&
      currentAccountKey() === keyString(snapshot()?.activeAccount) &&
      (innerWidth > 760 || $("app").classList.contains("folded"))) {
    const result = await controller.setNativeOverlayHidden(false);
    if (!result.ok) toast(result.error || "打开网页失败");
  }
}

function syncInert() {
  const sheetOpen = !$("shade").hidden;
  const prefsOpen = !$("preferences").hidden;
  $("app").inert = sheetOpen || prefsOpen;
  $("preferences").inert = sheetOpen;
}

function groupIsCollapsed(groupId) {
  const map =
    uiPrefs.collapsedGroups && typeof uiPrefs.collapsedGroups === "object"
      ? uiPrefs.collapsedGroups
      : {};
  const key = String(groupId ?? "");
  return Boolean(Object.prototype.hasOwnProperty.call(map, key) && map[key]);
}

function setGroupCollapsed(groupId, collapsed) {
  const key = String(groupId ?? "");
  const next = {
    ...(uiPrefs.collapsedGroups && typeof uiPrefs.collapsedGroups === "object"
      ? uiPrefs.collapsedGroups
      : {}),
  };
  if (collapsed) next[key] = true;
  else delete next[key];
  uiPrefs.collapsedGroups = next;
  saveUiPrefs();
}

function sidebarAccountListHtml(accs) {
  const view = sidebarAccountSections(accs);
  if (!view.grouped) {
    const flat = view.sections[0]?.accounts || [];
    return flat
      .map((acc, idx) =>
        accountItem(acc, {
          moveUpDisabled: idx === 0,
          moveDownDisabled: idx === flat.length - 1,
        }),
      )
      .join("");
  }
  return view.sections
    .map((section, sectionIndex) => {
      const collapsed = groupIsCollapsed(section.id);
      const arrow = collapsed ? "▸" : "▾";
      const moves = sidebarOrganize
        ? `<span class="acctGroupMoves">
            <button type="button" class="acctMoveBtn" data-act="groupMove:up:${enc(section.id)}" ${
              sectionIndex === 0 ? "disabled" : ""
            } aria-label="上移分组" title="上移分组">↑</button>
            <button type="button" class="acctMoveBtn" data-act="groupMove:down:${enc(section.id)}" ${
              sectionIndex === view.sections.length - 1 ? "disabled" : ""
            } aria-label="下移分组" title="下移分组">↓</button>
          </span>`
        : "";
      const rows = collapsed
        ? ""
        : section.accounts
            .map((acc, idx) =>
              accountItem(acc, {
                moveUpDisabled: idx === 0,
                moveDownDisabled: idx === section.accounts.length - 1,
              }),
            )
            .join("");
      return `<div class="acctGroup" data-group-id="${esc(section.id)}">
        <div class="acctGroupHead${section.ungrouped ? " ungrouped" : ""}" data-group-id="${esc(section.id)}">
          <button type="button" class="acctGroupToggle" data-act="toggleGroup:${enc(section.id)}" aria-expanded="${
            collapsed ? "false" : "true"
          }">
            <span class="acctGroupArrow" aria-hidden="true">${arrow}</span>
            <span class="acctGroupName cut">${esc(section.label)}</span>
            <span class="acctGroupCount">${section.accounts.length}</span>
          </button>
          ${moves}
        </div>
        ${rows ? `<div class="acctGroupRows">${rows}</div>` : ""}
      </div>`;
    })
    .join("");
}

function sidebar() {
  if (acctDrag?.active) {
    sidebarRenderDeferred = true;
    return;
  }
  const snap = snapshot();
  const accs = snap?.accounts || [];
  const grps = snap?.groupChats || [];
  const old = $("lists")?.scrollTop || 0;
  const organizeControl = accs.length
    ? `<button type="button" class="secAct${sidebarOrganize ? " on" : ""}" data-act="toggleOrganize" aria-pressed="${
        sidebarOrganize ? "true" : "false"
      }">${sidebarOrganize ? "完成" : "整理"}</button>`
    : "";
  const html = `<div class="brand row" data-drag="1"><div class="wordmark"><img src="/logos/multi-muse-logo.png" alt="multi-muse">multi-muse</div><div class="grow"></div></div><div class="tools"><button class="primary grow" data-act="new">${ic("edit")}新对话</button><button class="searchBtn" data-act="search" title="搜索 · ⌘K" aria-label="搜索">${ic("search")}</button></div><div class="lists" id="lists"><div class="sec"><div>协作群<small>${grps.length}</small></div>${ico(
    "createGroup",
    "plus",
    "mini",
    "新建协作群",
  )}</div>${
    grps.map(roomItem).join("") || `<div class="sideEmpty">尚未创建协作群</div>`
  }<div class="sec"><div>账号<small>${accs.length}</small></div><div class="secTools">${organizeControl}${ico(
    "addAccount",
    "plus",
    "mini",
    "添加账号",
  )}</div></div>${
    sidebarOrganize && accs.length
      ? `<div class="acctOrganizeHint">拖动或点上下按钮调整顺序，跨组拖动可切换分组</div>`
      : ""
  }${
    accs.length
      ? sidebarAccountListHtml(accs)
      : `<div class="sideEmpty">尚无账号，点击 + 添加并登录</div>`
  }</div><div class="sideFoot">${btn("routes", ic("route") + "线路管理", "mini")}<div class="row">${ico(
    "theme",
    night ? "sun" : "moon",
    "mini",
    night ? "切换浅色主题" : "切换深色主题",
  )}${btn("settings", ic("settings") + "设置", "mini", "设置 (⌘,)")}</div></div>`;
  if (setHtmlMemo("side", $("side"), html) && $("lists")) {
    $("lists").scrollTop = old;
  }
}

function roomItem(group) {
  const busy = groupBusy(group);
  const mode = MODES[modeIndex(groupModeKey(group))];
  const chosen = screen === "group" && cstate.selection.groupId === group.id;
  return `<div class="entry ${chosen ? "chosen" : ""}"><button class="pick" data-act="group:${enc(group.id)}"><span class="gmark ${cstate.selection.groupId === group.id ? "" : "alt"}">${ic(
    mode.icon,
  )}</span><span class="grow"><strong>${esc(group.name)}</strong><small>${(group.members || []).length} 个成员 · ${
    busy ? "回复中…" : esc(mode.name)
  }</small></span></button>${ico(`roster:${enc(group.id)}`, "right", "mini", "群成员与规则")}</div>`;
}

function accountItem(acc, opts = {}) {
  const snap = snapshot();
  const key = accountKey(acc);
  const groupId = normalizeSidebarGroup(acc.sidebarGroup);
  const err = findAccountError(snap, acc);
  const logged = isAuthenticated(acc);
  const risky = !logged || Boolean(err);
  const chosen =
    (screen === "accountWeb" || screen === "botHome" || screen === "botChat") &&
    currentAccountKey() === key;
  const quota = remainingQuota(acc);
  const showQuota = !risky && quota.kind !== "none" && Boolean(quota.text);
  const hintText = !logged ? "需登录" : err ? shortError(err) : "额度未获取";
  const bar = showQuota
    ? `<span class="quotaTrack" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${
        quota.kind === "infinite" ? 100 : quota.percent
      }" aria-label="剩余额度"><span class="quotaFill ${quota.tone}" style="width:${
        quota.kind === "infinite" ? 100 : quota.percent
      }%"></span></span>`
    : `<small class="acctHint ${risky ? "warnText" : ""}">${esc(hintText)}</small>`;
  const fullRouteText = sidebarRouteLabel(snap, acc);
  const shortRouteText = compactSidebarRouteLabel(snap, acc);
  const singleTag = usesNativeDirectStage(acc) ? `<span class="modeTag">单聊</span>` : "";
  const planSub = String(acc.quotaDetail?.planSubtext || "").trim();
  const quotaText = String(acc.quotaText || "").trim();
  const fullResetNote = planSub || quotaText;
  const shortResetNote = compactResetLabel(fullResetNote);
  const label = accountName(acc, snap);
  const tailControl = sidebarOrganize
    ? `<span class="acctMoveBtns">
        <button type="button" class="acctMoveBtn" data-act="acctMove:up:${enc(key)}" ${
          opts.moveUpDisabled ? "disabled" : ""
        } aria-label="上移 ${esc(label)}" title="上移">↑</button>
        <button type="button" class="acctMoveBtn" data-act="acctMove:down:${enc(key)}" ${
          opts.moveDownDisabled ? "disabled" : ""
        } aria-label="下移 ${esc(label)}" title="下移">↓</button>
      </span>`
    : ico(`inspect:${enc(key)}`, "settings", "mini", "账号设置 " + label);
  return `<div class="entry acctRow ${chosen ? "chosen" : ""}${
    sidebarOrganize ? " organizing" : ""
  }" data-account-key="${esc(key)}" data-group-id="${esc(groupId)}"><button class="pick" data-act="account:${enc(
    key,
  )}">${avatar(acc, accountDot(snap, acc) || "ok")}<span class="grow acctMain"><span class="acctHead"><span class="acctNameWrap"><strong>${esc(
    label,
  )}</strong>${singleTag}</span>${showQuota ? `<span class="pct">${esc(quota.text)}</span>` : ""}</span>${bar}<span class="acctMeta"><span class="acctRoute" title="${esc(
    fullRouteText,
  )}">${esc(shortRouteText)}</span>${
    shortResetNote
      ? `<span class="acctReset" title="${esc(fullResetNote)}">${esc(shortResetNote)}</span>`
      : ""
  }</span></span></button>${tailControl}</div>`;
}

function renderHead(title) {
  const snap = snapshot();
  const winControls =
    snap?.platform === "windows"
      ? `<span class="winControls" role="group" aria-label="窗口控制"><button type="button" data-act="win:min" aria-label="最小化" title="最小化">${ic(
          "minus",
        )}</button><button type="button" data-act="win:max" aria-label="最大化" title="最大化">${ic(
          "square",
        )}</button><button type="button" class="close" data-act="win:close" aria-label="关闭" title="关闭">${ic(
          "close",
        )}</button></span>`
      : "";
  setHtmlMemo(
    "head",
    $("head"),
    `${ico("fold", "menu", "mini", "展开或收起导航")}<span class="headTitle cut">${esc(
      title,
    )}</span><span class="grow"></span>${winControls}`,
  );
}

function draw() {
  const c = $("sky");
  c.hidden = !showArt || screen === "settings" || screen === "routes" || screen === "welcome";
  if (c.hidden) return;
  let index = 0;
  const acc = currentAccount();
  if (screen === "accountWeb" && acc) index = artOf(accountKey(acc));
  else if (screen === "botHome" || screen === "botChat") {
    const bot = currentBotAccount();
    index = bot ? artOf(accountKey(bot)) : 0;
  } else if (screen === "group") {
    const group = currentGroup();
    const firstMember = group?.members?.[0];
    if (firstMember) index = artOf(keyString(firstMember));
  }
  const key = [index, c.clientHeight, c.clientWidth, night].join("/");
  if (key !== skyKey) {
    drawArtScene(c, index, false, night);
    skyKey = key;
  }
}

function render(bottom = false) {
  cancelScheduledRender();
  applyThemeClass();
  if (!snapshot()) {
    renderBoot();
    return;
  }
  const snap = snapshot();
  document.documentElement.dataset.platform = snap.platform || "";
  const accs = snap.accounts || [];
  const grps = snap.groupChats || [];
  if (!screen) {
    if (uiPrefs.landing === "last") restoreLastView();
    if (!screen) screen = accs.length ? "accountWeb" : "welcome";
  }
  if (screen === "accountWeb" && !currentAccount()) screen = "welcome";
  if (screen === "welcome" && accs.length) screen = "accountWeb";
  if (screen === "group" && !currentGroup()) screen = accs.length ? "accountWeb" : "welcome";
  if ((screen === "botHome" || screen === "botChat") && !currentBotAccount()) {
    screen = accs.length ? "accountWeb" : "welcome";
  }
  // Single entry per account: the isolated webview stage and the native direct stage
  // are mutually exclusive and always follow the real backend mode flags.
  const stageAccount = currentAccount();
  if (stageAccount) {
    const nativeStage = usesNativeDirectStage(stageAccount);
    if (screen === "accountWeb" && nativeStage) {
      const chat = directChatFor(snap, stageAccount.providerId, stageAccount.uuid);
      screen = chat && (chat.messages || []).length ? "botChat" : "botHome";
      cstate.selection.botKey = accountKey(stageAccount);
    } else if ((screen === "botHome" || screen === "botChat") && !nativeStage) {
      screen = "accountWeb";
    }
  }
  if (!preferences.hidden) renderSettings();
  const field = $("draft");
  const focus =
    field && document.activeElement === field ? [field.selectionStart, field.selectionEnd] : null;
  const oldScroll = $("scroll").scrollTop;
  const prevScreen = $("main").dataset.screen || "";
  $("main").dataset.screen = screen;
  $("scroll").classList.toggle("webScroll", screen === "accountWeb");
  $("scroll").classList.toggle("settingsScroll", screen === "settings");
  sidebar();
  const titles = {
    welcome: "multi-muse",
    accountWeb: "原版网页",
    group: "多 Bot 协作",
    botHome: "单聊",
    botChat: "单聊",
    settings: "设置",
    routes: "线路管理",
  };
  renderHead(titles[screen] || "multi-muse");
  if (screen === "welcome") {
    renderWelcome();
  } else if (screen === "routes") {
    const nestedScrolls = captureNestedScrolls($("scroll"));
    const located = renderRoutes();
    if (!located) {
      restoreNestedScrolls($("scroll"), nestedScrolls);
      $("scroll").scrollTop = prevScreen === "routes" ? oldScroll : 0;
    }
  } else if (screen === "accountWeb") {
    renderAccountWeb();
  } else if (screen === "group") {
    renderGroup();
    $("scroll").scrollTop = bottom ? $("scroll").scrollHeight : oldScroll;
  } else if (screen === "botHome" || screen === "botChat") {
    renderBot();
    $("scroll").scrollTop = bottom && screen === "botChat" ? $("scroll").scrollHeight : oldScroll;
  }
  draw();
  syncInert();
  scheduleNativeSync();
  recordLastView();
  if ($("draft")) $("draft").dataset.room = currentRoomKey();
  if (focus && $("draft") && !$("draft").disabled && !sheetOpenBool() && field.dataset.room === currentRoomKey()) {
    $("draft").focus({ preventScroll: true });
    try {
      $("draft").setSelectionRange(focus[0], focus[1]);
    } catch {
      // ignore
    }
  }
  if (!bootstrapped && cstate.phase === "ready") {
    bootstrapped = true;
    const acc = currentAccount();
    const accountScreen = ["accountWeb", "botHome", "botChat"].includes(screen);
    if (acc && accountScreen) {
      const key = accountKey(acc);
      const backendOwnsTarget =
        (snap.activeAccount && keyString(snap.activeAccount) === key) ||
        (snap.switchingAccount && keyString(snap.switchingAccount) === key);
      if (usesNativeDirectStage(acc) || !backendOwnsTarget) {
        void openAccount(key, { initial: true });
      }
    }
  }
}

function restoreLastView() {
  const view = uiPrefs.lastView;
  const snap = snapshot();
  if (!view || !snap) return;
  if (view.screen === "group") {
    const group = groups().find((g) => g.id === view.groupId);
    if (group) {
      const savedAcc = findAccount(snap, view.accountKey);
      cstate.selection.groupId = group.id;
      if (savedAcc) {
        cstate.selection.accountKey = accountKey(savedAcc);
        cstate.selection.botKey = accountKey(savedAcc);
      }
      screen = "group";
      return;
    }
  }
  // Account views: an authoritative backend target (cold-opening or active account)
  // must win over a stale localStorage.lastView.accountKey so startup is not interrupted.
  const acc =
    findAccount(snap, snap.activeAccount) ||
    findAccount(snap, snap.switchingAccount) ||
    findAccount(snap, snap.lastCommitted) ||
    findAccount(snap, view.accountKey);
  if (!acc) return;
  const key = accountKey(acc);
  cstate.selection.accountKey = key;
  cstate.selection.botKey = key;
  const nativeStage = usesNativeDirectStage(acc);
  const chat = directChatFor(snap, acc.providerId, acc.uuid);
  const hasMessages = Boolean(chat && (chat.messages || []).length);
  const viewScreen = ["accountWeb", "botHome", "botChat"].includes(view.screen)
    ? view.screen
    : "accountWeb";
  if (viewScreen === "botHome" || viewScreen === "botChat") {
    if (nativeStage && supportsDirectChat(acc.providerId)) {
      screen = viewScreen === "botChat" && hasMessages ? "botChat" : "botHome";
    } else if (!nativeStage) {
      screen = "accountWeb";
    } else {
      screen = hasMessages ? "botChat" : "botHome";
    }
    return;
  }
  screen = nativeStage ? (hasMessages ? "botChat" : "botHome") : "accountWeb";
}

function recordLastView() {
  if (!snapshot() || !screen) return;
  if (!["accountWeb", "group", "botHome", "botChat"].includes(screen)) return;
  const next = {
    screen,
    accountKey: screen === "group" ? cstate.selection.accountKey : currentAccountKey(),
    groupId: screen === "group" ? cstate.selection.groupId : null,
    botKey: cstate.selection.botKey,
  };
  const prev = uiPrefs.lastView;
  if (
    prev &&
    prev.screen === next.screen &&
    prev.accountKey === next.accountKey &&
    prev.groupId === next.groupId &&
    prev.botKey === next.botKey
  ) {
    return;
  }
  uiPrefs.lastView = next;
  saveUiPrefs();
}

function renderBoot() {
  document.documentElement.dataset.platform = /Mac/.test(navigator.platform) ? "macos" : "";
  const error = cstate.phase === "error";
  const message = error ? cstate.error || "读取本机数据失败" : "";
  applyThemeClass();
  resetDomMemo();
  $("main").dataset.screen = "boot";
  setHtmlMemo(
    "side",
    $("side"),
    `<div class="brand row"><div class="wordmark"><img src="/logos/multi-muse-logo.png" alt="multi-muse">multi-muse</div></div>`,
  );
  setHtmlMemo("head", $("head"), "");
  setHtmlMemo("title", $("title"), "");
  $("writebox").hidden = true;
  setHtmlMemo("writebox", $("writebox"), "");
  $("scroll").classList.remove("webScroll", "settingsScroll");
  setHtmlMemo(
    "scroll",
    $("scroll"),
    `<div class="content"><section class="pauseCard webBlock" role="${
      error ? "alert" : "status"
    }"><h3 class="row ${error ? "warnText" : ""}">${error ? ic("alert") : ic("clock")}${
      error ? "无法读取 multi-muse 数据" : "正在读取本机账号与协作数据…"
    }</h3><p>${
      error
        ? `${esc(message)}<br>请检查本机存储权限后重试。`
        : "正在恢复对话记录…"
    }</p>${error ? `<div class="row"><button class="primary" data-act="retryLoad">重新读取</button></div>` : ""}</section></div>`,
  );
  applyThemeClass();
}

function renderWelcome() {
  setHtmlMemo(
    "title",
    $("title"),
    `<section class="identity homeTitle"><h1><span class="cut">开始使用 multi-muse</span><span class="seal">工作台</span></h1><div class="meta"><span class="sub">账号隔离 · 原版网页 · 群组协作</span></div></section>`,
  );
  $("writebox").hidden = true;
  setHtmlMemo("writebox", $("writebox"), "");
  const scrollEl = $("scroll");
  const changed = setHtmlMemo(
    "scroll",
    scrollEl,
    `<div class="content"><section class="pauseCard webBlock"><h3>还没有账号</h3><p>添加第一个账号并登录，即可开始对话或创建协作群。</p><div class="row" style="flex-wrap:wrap"><button class="primary" data-act="addAccount">添加账号</button><button class="border" data-act="retryLoad">重新读取数据</button><button class="border" data-act="settings">设置</button></div></section></div>`,
  );
  if (changed) scrollEl.scrollTop = 0;
}

function modeSwitchHtml(acc) {
  if (!acc) return "";
  if (isPureNativeProvider(acc.providerId)) {
    return `<span class="badge modeBadge">原生单聊</span>`;
  }
  // Muse / Hark are fixed to the isolated original webpage on desktop.
  return "";
}

function renderAccountWeb() {
  const acc = currentAccount();
  $("writebox").hidden = true;
  setHtmlMemo("writebox", $("writebox"), "");
  if (!acc) {
    screen = "welcome";
    renderWelcome();
    return;
  }
  const key = accountKey(acc);
  const snapNow = snapshot();
  const err = findAccountError(snapNow, acc);
  const logged = isAuthenticated(acc);
  const refreshing = refreshingAccountKeys.has(key);
  setHtmlMemo(
    "title",
    $("title"),
    `<div class="webHead"><div class="webWho">${avatar(
      key,
      accountDot(snapNow, acc) || "ok",
    )}<span><strong>${esc(accountName(acc, snapNow))}</strong><small>${esc(accountCode(acc, snapNow))}</small></span></div><div class="grow"></div>${modeSwitchHtml(
      acc,
    )}${btn(
      `routeConfig:${enc(key)}`,
      ic("route") + `<span class="webPillText">${esc(sidebarRouteLabel(snapNow, acc))}</span>`,
      "webPill routePill",
      "修改此账号线路 · 测活后直接应用",
    )}${
      err ? `<span class="webPill badText" title="${esc(err)}">${esc(shortError(err))}</span>` : ""
    }${
      logged
        ? ""
        : btn(`login:${enc(key)}`, ic("lock") + "登录账号", "webPill primary", "登录账号")
    }${btn(
      `reloadAccount:${enc(key)}`,
      ic("refresh") + (refreshing ? "刷新中…" : "刷新"),
      "webPill",
      "刷新账号网页",
      refreshing,
    )}</div>`,
  );
  const switching =
    switchingKey === key ||
    (snapshot().switchingAccount &&
      keyString(snapshot().switchingAccount) === key);
  const active = snapshot().activeAccount && keyString(snapshot().activeAccount) === key;
  let state = "";
  if (switching) {
    state = `<div class="holeState"><p class="empty" role="status">正在打开账号网页…</p></div>`;
  } else if (!active) {
    const blockedText =
      switchingError && switchingErrorKey === key ? switchingError : err || "";
    const blockedReason = blockedText || "尚未打开该账号的隔离网页";
    const blockedByExit = /出口校验|泄漏|出口/.test(blockedText);
    state = `<div class="holeState"><section class="pauseCard webBlock"><h3>${
      blockedByExit ? "出口校验未通过，已阻断打开" : blockedText ? "打开该账号失败" : "尚未打开该账号的隔离网页"
    }</h3><p class="blockedReason">${esc(blockedReason)}</p><div class="row" style="flex-wrap:wrap">${btn(
      `routeConfig:${enc(key)}`,
      ic("route") + "修改此账号线路",
      "primary",
    )}${btn(
      `openRoutesPage:${enc(key)}`,
      ic("route") + "打开线路管理",
      "border",
    )}${btn(
      `openAccount:${enc(key)}`,
      ic("refresh") + "重新打开隔离网页",
      "border",
    )}${
      logged ? "" : btn(`login:${enc(key)}`, ic("lock") + "登录账号", "border")
    }${btn(`inspect:${enc(key)}`, "账号设置", "border")}</div></section></div>`;
  } else {
    state = `<div class="holeState ghost" aria-hidden="true"></div>`;
  }
  $("scroll").classList.add("webScroll");
  const scrollEl = $("scroll");
  const changed = setHtmlMemo(
    "scroll",
    scrollEl,
    `<div id="accountWebHole" class="accountWebHole">${state}</div>`,
  );
  if (changed) scrollEl.scrollTop = 0;
}

function messageMedia(msg) {
  const media = Array.isArray(msg?.media) ? msg.media : [];
  if (!media.length) return "";
  return `<small>附件 · ${esc(
    media
      .map((item) => item.name || item.kind || "文件")
      .filter(Boolean)
      .join("、"),
  )}</small>`;
}

function approvalButtons(msg, ctx) {
  const options = msg?.pendingApproval?.options || [];
  if (!options.length) return "";
  return `<div class="row approvalRow" style="flex-wrap:wrap;margin-top:6px">${options
    .map((option) => {
      const decision = String(option.decision || "");
      const label = String(option.label || decision);
      if (!decision) return "";
      const act =
        ctx.kind === "group"
          ? `approveGroup:${enc(ctx.groupId)}:${enc(msg.id)}:${enc(decision)}`
          : `approveDirect:${enc(ctx.providerId)}:${enc(ctx.uuid)}:${enc(msg.id)}:${enc(decision)}`;
      return btn(act, esc(label), option.destructive ? "border badText" : "primary");
    })
    .join("")}</div>`;
}

function renderMessage(msg, ctx) {
  if (!msg) return "";
  if (msg.role === "user") {
    return `<div class="msg mine"><span class="mineBody">${esc(msg.content || "")}</span>${messageMedia(msg)}</div>`;
  }
  const info = msg.sender
    ? memberDisplay(snapshot(), keyString(msg.sender))
    : {
        key: "",
        name: msg.senderName || "Bot",
        code: "",
        art: 0,
      };
  const status = msg.status || "done";
  const pending = isBusyStatus(status);
  const content = msg.content || "";
  const statusBadge =
    status === "waiting_approval"
      ? `<span class="badge warn">等待授权</span>`
      : status === "needs_auth"
        ? `<span class="badge warn">需要登录</span>`
        : status === "error"
          ? `<span class="badge warn">失败</span>`
          : status === "streaming"
            ? `<span class="badge">生成中</span>`
            : "";
  const tools = [];
  if (content) {
    tools.push(
      `<button type="button" class="mini" data-act="copyMsg" data-msg-id="${esc(msg.id)}" title="复制回复">${ic(
        "copy",
      )}<span>复制</span></button>`,
    );
    tools.push(
      `<button type="button" class="mini hidePhone" data-act="pinMsg" data-msg-id="${esc(msg.id)}" title="${
        ctx.kind === "group" ? "存入群共享记忆" : "摘录到协作群"
      }">${ic("save")}<span>${ctx.kind === "group" ? "记住" : "分享至群"}</span></button>`,
    );
  }
  const retryable = status === "error" || status === "needs_auth";
  if (retryable) {
    const retryAct =
      ctx.kind === "group"
        ? `retryGroup:${enc(ctx.groupId)}:${enc(msg.id)}`
        : `retryDirect:${enc(ctx.providerId)}:${enc(ctx.uuid)}:${enc(msg.id)}`;
    tools.push(
      `<button type="button" class="mini" data-act="${retryAct}" title="重试这条回复">${ic(
        "refresh",
      )}<span>重试</span></button>`,
    );
  }
  const bodyHtml = content
    ? `<div class="msgBody">${renderSafeChatMarkdown(content)}</div>`
    : pending
      ? `<p class="typing" role="status">${esc(msg.stageLabel || (status === "queued" ? "排队中…" : "正在生成回复…"))}</p>`
      : retryable
        ? `<p class="sub badText">${esc(
            msg.error || (status === "needs_auth" ? "需要重新登录后重试" : "回复失败，未生成内容"),
          )}</p>`
        : `<p class="sub">无内容</p>`;
  return `<article class="bot">${info.key ? avatar(info.key) : `<span class="gmark">${ic("spark")}</span>`}<div class="body"><div class="botTop"><b>${esc(
    info.name,
  )}</b>${
    msg.stageLabel ? `<span class="badge">${esc(msg.stageLabel)}</span>` : ""
  }${statusBadge}<small>${esc(info.code || "")}</small><div class="tools2">${tools.join(
    "",
  )}</div></div>${bodyHtml}${
    content && pending ? `<p class="typing" role="status">${esc(msg.stageLabel || "正在生成回复…")}</p>` : ""
  }${msg.error && !retryable ? `<p class="sub badText">${esc(msg.error)}</p>` : ""}${
    retryable && content ? `<p class="sub badText">${esc(msg.error || "")}</p>` : ""
  }${approvalButtons(msg, ctx)}</div></article>`;
}

function closestMineBody(node) {
  if (!node) return null;
  const el = node.nodeType === 1 ? node : node.parentElement;
  return el && typeof el.closest === "function" ? el.closest(".mineBody") : null;
}

function rangeStartsAtNodeStart(range, root) {
  if (!range || !root) return false;
  const endNode = range.endContainer;
  const endOffset = range.endOffset;
  if (root === endNode) return endOffset === 0;
  if (!root.contains || !root.contains(endNode)) return false;
  if (endOffset !== 0) return false;
  let cur = endNode;
  while (cur && cur !== root) {
    if (cur.parentNode && Array.prototype.indexOf.call(cur.parentNode.childNodes, cur) !== 0) {
      return false;
    }
    cur = cur.parentNode;
  }
  return cur === root;
}

function rangeEndsAtBoundaryAfterNode(range, target) {
  if (!range || !target) return false;
  const parent = target.parentNode;
  if (!parent) return false;
  const targetIdx = Array.prototype.indexOf.call(parent.childNodes, target);
  if (targetIdx < 0) return false;
  const endNode = range.endContainer;
  const endOffset = range.endOffset;
  if (endNode === parent) {
    return endOffset === targetIdx + 1;
  }
  const nextSibling = parent.childNodes[targetIdx + 1];
  if (!nextSibling) return false;
  if (endNode === nextSibling) return endOffset === 0;
  if (nextSibling.nodeType === 1 && nextSibling.contains && nextSibling.contains(endNode)) {
    return rangeStartsAtNodeStart(range, nextSibling);
  }
  return false;
}

function rangeSelectionOnlyWithinMineBody(range, startBody) {
  let raw = "";
  let expected = "";
  try {
    raw = range.cloneContents().textContent ?? "";
    const tail = document.createRange();
    tail.setStart(range.startContainer, range.startOffset);
    tail.setEnd(startBody, startBody.childNodes.length);
    expected = tail.cloneContents().textContent ?? "";
  } catch {
    return false;
  }
  if (raw !== expected) return false;
  // Never absorb real content from a later message: an overshoot must sit at
  // that message's very start (offset 0), not inside its text/media.
  const startMsg = typeof startBody.closest === "function" ? startBody.closest(".msg.mine") : null;
  const endNode = range.endContainer;
  const endAnchor = endNode && endNode.nodeType === 1 ? endNode : endNode?.parentElement;
  const otherMsg = endAnchor?.closest?.(".msg, .bot, article");
  if (otherMsg && otherMsg !== startMsg) {
    if (range.endOffset !== 0 || !rangeStartsAtNodeStart(range, otherMsg)) return false;
  }
  return true;
}

function selectionMineBody(range) {
  if (!range) return null;
  const startBody = closestMineBody(range.startContainer);
  if (!startBody) return null;
  const endBody = closestMineBody(range.endContainer);
  if (endBody === startBody) return startBody;
  const msgMine = typeof startBody.closest === "function" ? startBody.closest(".msg.mine") : null;
  if (!msgMine) return null;
  const bodies = msgMine.querySelectorAll(".mineBody");
  if (bodies.length !== 1) return null;
  const startInside = startBody === range.startContainer || startBody.contains(range.startContainer);
  if (!startInside) return null;
  if (range.endContainer === msgMine) {
    const bodyIndex = Array.prototype.indexOf.call(msgMine.childNodes, startBody);
    if (bodyIndex >= 0 && range.endOffset <= bodyIndex + 1) return startBody;
  }
  // WKWebView double-click often leaves the Range end just outside .msg.mine
  // (parent container right after it, or the next sibling at offset 0).
  if (rangeEndsAtBoundaryAfterNode(range, msgMine)) return startBody;
  if (rangeSelectionOnlyWithinMineBody(range, startBody)) return startBody;
  return null;
}

function normalizeUserBubbleCopy(event) {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.rangeCount || !event.clipboardData) return;
  const range = sel.getRangeAt(0);
  if (!selectionMineBody(range)) return;
  const raw = range.cloneContents().textContent ?? "";
  const selected = sel.toString();
  const normalized = normalizeUserBubbleSelection(raw, selected);
  if (normalized === selected) return;
  event.preventDefault();
  event.clipboardData.setData("text/plain", normalized);
}

function lastTextNodeIn(root) {
  const textNodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  return textNodes[textNodes.length - 1] || null;
}

function clampMineBodySelectionDom(targetBody) {
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (targetBody) {
    const startInsideTarget =
      range.startContainer === targetBody || targetBody.contains(range.startContainer);
    const endInsideTarget =
      range.endContainer === targetBody || targetBody.contains(range.endContainer);
    // Real macOS WKWebView double-click overshoot can skip user-select:none
    // siblings (.thumb/.botTop) and land in the next bot's .msgBody text at offset 0.
    // A double-click is single-point, so clamp directly when the selection starts
    // inside the clicked bubble and ends outside it.
    if (startInsideTarget && !endInsideTarget) {
      const last = lastTextNodeIn(targetBody);
      if (!last) return;
      const next = document.createRange();
      next.setStart(range.startContainer, range.startOffset);
      next.setEnd(last, last.nodeValue.length);
      sel.removeAllRanges();
      sel.addRange(next);
      return;
    }
  }
  const body =
    targetBody &&
    (range.startContainer === targetBody || targetBody.contains(range.startContainer))
      ? targetBody
      : selectionMineBody(range);
  if (!body) return;
  const last = lastTextNodeIn(body);
  if (!last) return;
  const endAlreadyInText = range.endContainer === last && range.endOffset <= last.nodeValue.length;
  if (endAlreadyInText) return;
  const endInsideBody = range.endContainer === body || body.contains(range.endContainer);
  if (endInsideBody) {
    const endIsBoundary =
      range.endContainer === body ||
      range.endContainer === last.parentElement ||
      (range.endContainer.nodeType === 1 && range.endContainer.contains(last));
    if (!endIsBoundary) return;
  }
  const next = document.createRange();
  next.setStart(range.startContainer, range.startOffset);
  next.setEnd(last, last.nodeValue.length);
  sel.removeAllRanges();
  sel.addRange(next);
}

document.addEventListener("copy", normalizeUserBubbleCopy);
document.addEventListener("dblclick", (e) => {
  const targetBody = e.target instanceof Element ? e.target.closest(".mineBody") : null;
  setTimeout(() => clampMineBodySelectionDom(targetBody), 0);
});
document.addEventListener("mouseup", () => {
  setTimeout(() => clampMineBodySelectionDom(), 0);
});

function renderMessageList(messages, ctx) {
  if (!messages.length) {
    return `<p class="empty">写下第一条消息，开始对话。</p>`;
  }
  return messages.map((msg) => renderMessage(msg, ctx)).join("");
}

function currentRoomKey() {
  if (screen === "group") {
    const group = currentGroup();
    return group ? `group:${group.id}` : "";
  }
  if (screen === "botHome" || screen === "botChat") {
    const acc = currentBotAccount();
    return acc ? `direct:${accountKey(acc)}` : "";
  }
  return "";
}

function composeHtml(mode) {
  const snap = snapshot();
  const roomKey = currentRoomKey();
  const draft = drafts[roomKey] || "";
  const sendingRoom = Boolean(cstate.sending[roomKey]);
  const errorHtml = sendErrorByRoom[roomKey]
    ? `<div class="note warn" role="alert">${esc(sendErrorByRoom[roomKey])}</div>`
    : "";
  if (mode === "group") {
    const group = currentGroup();
    if (!group) return "";
    const busy = groupBusy(group) || sendingRoom;
    const targetKey = groupTargets[group.id] || null;
    const targetInfo = targetKey ? memberDisplay(snap, targetKey) : null;
    const recipients = targetInfo ? targetInfo.name : `${(group.members || []).length} 个成员`;
    return `${errorHtml}<div class="ctxBar"><div class="cut">${ic(
      "lock",
    )} ${targetInfo ? `仅发送给 ${esc(recipients)}` : `发送给本群 ${(group.members || []).length} 个成员`}</div>${btn(
      `preview:${enc(group.id)}`,
      ic("eye") + "查看群共享记忆",
      "mini",
      "查看群共享记忆与成员分工",
    )}</div><div class="compose"><textarea id="draft" maxlength="2000" placeholder="继续讨论，输入消息…" aria-label="输入消息" ${
      busy ? "disabled" : ""
    }>${esc(draft)}</textarea><div class="row"><button type="button" class="plus" disabled title="暂不支持附件">${ic(
      "plus",
    )}</button>${btn(
      "mode",
      ic(MODES[modeIndex(groupModeKey(group))].icon) + esc(modeName(groupModeKey(group))) + ic("down"),
      "mode",
      "选择协作方式",
      busy,
    )}${btn("mention", ic("at") + (targetInfo ? esc(recipients) : "成员"), "mini", "指定接收者", busy)}<div class="grow"></div>${
      busy ? `<span class="sender">${sendingRoom ? "正在发送…" : "回复进行中…"}</span>` : ""
    }<span class="sender">${
      targetInfo ? `发送至 ${esc(recipients)}` : `发送至 ${(group.members || []).length} 个成员`
    }</span>${btn("send", ic("arrow"), "primary send", "发送", busy)}</div></div>`;
  }
  const acc = currentBotAccount();
  if (!acc) return "";
  const key = accountKey(acc);
  const providerId = acc.providerId;
  if (!supportsDirectChat(providerId)) {
    return `${errorHtml}<section class="pauseCard" style="margin-bottom:10px"><h3 class="row warnText">${ic(
      "alert",
    )}${esc(providerId)} 仅支持原版网页</h3><p>请打开账号的原版网页进行对话。</p><div class="row">${btn(
      `account:${enc(key)}`,
      "打开账号原版网页",
      "primary",
    )}</div></section>`;
  }
  if (!isAuthenticated(acc)) {
    return `${errorHtml}<section class="pauseCard" style="margin-bottom:10px"><h3 class="row warnText">${ic(
      "alert",
    )}${esc(accountName(acc, snap))} 尚未登录</h3><p>完成登录后才能通过原生协议发送消息。</p><div class="row">${btn(
      `login:${enc(key)}`,
      "登录账号",
      "primary",
    )}${btn(`inspect:${enc(key)}:2`, "账号设置", "border")}</div></section>`;
  }
  const chat = directChatFor(snap, providerId, acc.uuid);
  const busy = directBusy(chat) || sendingRoom;
  const pending = pendingDirectMessage(chat);
  const supported = supportsDirectChat(providerId);
  return `${errorHtml}<div class="compose"><textarea id="draft" maxlength="2000" placeholder="和 ${esc(
    accountName(acc, snap),
  )} 聊点什么？" aria-label="输入消息" ${busy ? "disabled" : ""}>${esc(draft)}</textarea><div class="row"><button type="button" class="plus" disabled title="暂不支持附件">${ic(
    "plus",
  )}</button><div class="grow"></div>${
    !pending && busy ? `<span class="sender">正在发送…</span>` : ""
  }<span class="sender">${esc(accountName(acc, snap))}</span>${
    pending
      ? btn("stop", ic("stop") + "停止", "stopBtn", "停止回复")
      : btn("send", ic("arrow"), "primary send", "发送", busy || !supported)
  }</div></div>`;
}

function renderGroup() {
  const group = currentGroup();
  if (!group) return;
  const members = group.members || [];
  const mode = MODES[modeIndex(groupModeKey(group))];
  setHtmlMemo(
    "title",
    $("title"),
    `<section class="identity"><h1><span class="cut">${esc(
      group.name,
    )}</span><span class="seal">协作</span></h1><div class="meta">${btn(
      `roster:${enc(group.id)}`,
      `<span class="stack">${members
        .slice(0, 4)
        .map((m) => `<img src="${esc(avatarSrc(keyString(m)))}" alt="">`)
        .join("")}</span>${members.length} 个成员${ic("down")}`,
      "",
      "群成员与规则",
    )}<span class="mtDot"></span>${btn(
      "memory",
      ic("book") + `群共享记忆${String(group.sharedContext || "").trim() ? " 1" : " 0"}`,
      "mem",
      "查看群共享记忆",
    )}<span class="mtDot"></span><span class="sub">${esc(mode.name)}</span></div></section>`,
  );
  if (
    groupTargets[group.id] &&
    !(group.members || []).some((member) => keyString(member) === groupTargets[group.id])
  ) {
    delete groupTargets[group.id];
  }
  const ctx = { kind: "group", groupId: group.id };
  const messages = group.messages || [];
  const busyPending = messages.some(
    (m) => m.role === "assistant" && isBusyStatus(m.status) && !String(m.content || "").trim(),
  );
  setHtmlMemo(
    "scroll",
    $("scroll"),
    `<div class="content messages">${renderMessageList(messages, ctx)}${
      busyPending ? `<p class="typing" role="status">正在等待成员回复…</p>` : ""
    }</div>`,
  );
  $("writebox").hidden = false;
  setHtmlMemo("writebox", $("writebox"), `<div class="content">${composeHtml("group")}</div>`);
}

function renderBot() {
  const acc = currentBotAccount();
  if (!acc) return;
  const snap = snapshot();
  const key = accountKey(acc);
  const chat = directChatFor(snap, acc.providerId, acc.uuid);
  setHtmlMemo(
    "title",
    $("title"),
    `<section class="identity ${
      screen === "botHome" ? "homeTitle" : ""
    }"><h1><span class="cut">${esc(accountName(acc, snap))}</span><span class="seal">单聊</span></h1><div class="meta">${modeSwitchHtml(
      acc,
    )}${btn("history", ic("history") + "会话记录", "mem", "会话记录与历史话题")}<span class="mtDot"></span>${btn(
      "freshDirect",
      ic("plus") + "新话题",
      "",
      "清空当前对话并开启新话题",
    )}</div></section>`,
  );
  const messages = chat?.messages || [];
  const ctx = { kind: "direct", providerId: acc.providerId, uuid: acc.uuid };
  let scrollChanged = false;
  if (screen === "botHome") {
    const topics = directTopics(chat);
    const topicHtml = topics
      .slice(0, 4)
      .map((topic) =>
        btn(
          `thread:${enc(topic.id)}`,
          ic("bubble") + `<span class="cut grow">${esc(topic.title || "历史话题")}</span><small>${(topic.messages || []).length} 条</small>`,
          "hist",
        ),
      )
      .join("");
    scrollChanged = setHtmlMemo(
      "scroll",
      $("scroll"),
      `<div class="content">${composeHtml("direct")}<section class="recent"><div class="between"><h2>${ic(
        "history",
      )}最近会话</h2>${btn("history", "查看全部" + ic("right"), "sub mini")}</div>${
        topicHtml || `<p class="empty">还没有归档会话。</p>`
      }</section></div>`,
    );
    $("writebox").hidden = true;
    setHtmlMemo("writebox", $("writebox"), "");
  } else {
    scrollChanged = setHtmlMemo(
      "scroll",
      $("scroll"),
      `<div class="content messages">${renderMessageList(messages, ctx)}</div>`,
    );
    $("writebox").hidden = false;
    setHtmlMemo("writebox", $("writebox"), `<div class="content">${composeHtml("direct")}</div>`);
  }
  if (scrollChanged) $("scroll").scrollTop = screen === "botChat" ? $("scroll").scrollHeight : 0;
}

function renderRoutes() {
  const snap = snapshot();
  if (!snap) return;
  setHtmlMemo("title", $("title"), routesTitleHtml(snap, routeUi, routeHelpers()));
  $("writebox").hidden = true;
  setHtmlMemo("writebox", $("writebox"), "");
  setHtmlMemo(
    "scroll",
    $("scroll"),
    `<div class="content">${routesBodyHtml(snap, routeUi, routeHelpers())}</div>`,
  );
  let located = false;
  if (routeUi.focusAccountKey && routeUi.pendingFocusScroll) {
    const row = $("scroll").querySelector(
      `.routeAccRow[data-account-key="${CSS.escape(routeUi.focusAccountKey)}"]`,
    );
    if (row && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ block: "nearest" });
      located = true;
    }
  }
  routeUi.pendingFocusScroll = false;
  return located;
}

// ---------- account route configuration (single home for proxy settings) ----------

function openRouteConfig(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) {
    toast("未找到对应的账号");
    return;
  }
  const key = accountKey(acc);
  routeUi.focusAccountKey = key;
  routeUi.routeDraft = {
    key,
    proxyMode: proxyModeOfAccount(acc),
    proxyUrl: acc.proxyUrl || "",
    proxyPoolId: acc.proxyPoolId || "",
    proxyPoolNodeId: acc.proxyPoolNodeId || "",
    probe: null,
    testing: false,
    applying: false,
    error: "",
  };
  sheetError = "";
  openSheet = "routeConfig";
  renderRouteConfigSheet();
}

function syncRouteDraftFromDom() {
  const draft = routeUi.routeDraft;
  if (!draft) return null;
  if ($("routeProxyUrlInput")) draft.proxyUrl = $("routeProxyUrlInput").value;
  if ($("routeProxyPoolSelect")) draft.proxyPoolId = $("routeProxyPoolSelect").value;
  if ($("routeProxyNodeSelect")) draft.proxyPoolNodeId = $("routeProxyNodeSelect").value;
  return draft;
}

function renderRouteConfigSheet() {
  const draft = routeUi.routeDraft;
  const acc = accountByKey(draft?.key);
  const snap = snapshot();
  if (!draft || !acc || !snap) return;
  const meta = routeConfigMeta(acc);
  sheetError = draft.error || "";
  openSheet = "routeConfig";
  sheet(
    meta.title,
    meta.sub,
    routeConfigBodyHtml(acc, snap, draft, routeHelpers(), {
      showOpenRoutes: screen !== "routes",
    }),
    true,
  );
}

function openRoutesForAccount(keyValue, edit = false) {
  const acc = accountByKey(keyValue);
  if (!acc) {
    toast("未找到对应的账号");
    return;
  }
  const key = accountKey(acc);
  closeSheet();
  if (!preferences.hidden) exitSettings();
  screen = "routes";
  routeUi.focusAccountKey = key;
  routeUi.pendingFocusScroll = true;
  render(true);
  scheduleNativeSync();
  if (edit) openRouteConfig(key);
}

async function handleEnvDetect(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) return;
  const key = accountKey(acc);
  if (routeUi.envBusyKeys[key]) return;
  routeUi.envBusyKeys[key] = true;
  render(false);
  const res = await controller.detectEnvironment(acc);
  delete routeUi.envBusyKeys[key];
  if (!res.ok) {
    routeUi.envReports[key] = {
      ...(routeUi.envReports[key] || {}),
      message: res.error || "环境检测失败",
      issues: ["exit_unreachable"],
    };
    toast(`环境检测失败：${shortError(res.error)}`);
  } else {
    routeUi.envReports[key] = res.report || {};
  }
  render(false);
}

async function handleEnvAlign(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) return;
  const key = accountKey(acc);
  if (routeUi.envBusyKeys[key]) return;
  routeUi.envBusyKeys[key] = true;
  render(false);
  const res = await controller.alignEnvironment(acc);
  delete routeUi.envBusyKeys[key];
  if (!res.ok) {
    toast(`对齐失败：${shortError(res.error)}`);
    render(false);
    return;
  }
  toast("已按出口地区对齐时区与语言");
  render(false);
  await handleEnvDetect(key);
}

async function handleEnvReset(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) return;
  const key = accountKey(acc);
  if (routeUi.envBusyKeys[key]) return;
  routeUi.envBusyKeys[key] = true;
  render(false);
  const res = await controller.resetFingerprint(acc);
  delete routeUi.envBusyKeys[key];
  if (!res.ok) {
    toast(`重置指纹失败：${shortError(res.error)}`);
    render(false);
    return;
  }
  toast("已重置该账号的稳定指纹档案");
  render(false);
  await handleEnvDetect(key);
}

// ---------- sheets ----------

const NESTED_SCROLL_SELECTOR =
  ".poolSourceBox, .draftAccList, .poolBindList, .draftNodeList, .draftManualList";

function currentSheetInstanceKey(title) {
  switch (openSheet) {
    case "inspect":
      return `inspect:${inspectDraft?.key || ""}`;
    case "routeConfig":
      return `routeConfig:${routeUi.routeDraft?.key || ""}`;
    case "proxyPool":
      return `proxyPool:${routeUi.poolSheet?.id || "new"}`;
    case "botSettings":
      return `botSettings:${botDraft?.key || ""}`;
    case "note":
      return `note:${noteDraft?.groupId || noteDraft?.targetGroupId || ""}`;
    case "groupForm":
      return `groupForm:${groupDraft?.id || "new"}`;
    case "memberRole":
      return `memberRole:${memberDraft?.groupId || ""}:${memberDraft?.memberKey || ""}`;
    case "memory":
      return `memory:${memoryDraft?.groupId || ""}`;
    case "addAccount":
      return `addAccount:${addDraft?.providerId || ""}`;
    case "renameAccount":
      return `renameAccount:${renameDraft?.key || ""}`;
    default:
      return `${openSheet || ""}:${title || ""}`;
  }
}

function captureNestedScrolls(root) {
  if (!root) return [];
  return [...root.querySelectorAll(NESTED_SCROLL_SELECTOR)].map((node) => ({
    cls: node.classList[0] || "",
    scrollTop: node.scrollTop,
  }));
}

function restoreNestedScrolls(root, saved = []) {
  if (!root || !saved.length) return;
  const nodes = [...root.querySelectorAll(NESTED_SCROLL_SELECTOR)];
  const used = new Set();
  for (const item of saved) {
    if (!item.cls || !(item.scrollTop > 0)) continue;
    const idx = nodes.findIndex((node, i) => !used.has(i) && node.classList.contains(item.cls));
    if (idx < 0) continue;
    used.add(idx);
    nodes[idx].scrollTop = item.scrollTop;
  }
}

function captureSheetFocus(sheetEl) {
  const active = document.activeElement;
  if (!sheetEl || !active || !sheetEl.contains(active)) return null;
  return {
    id: active.id || "",
    act: active.dataset?.act || "",
    roleInput: active.getAttribute?.("data-group-role-input") || "",
    selection:
      typeof active.selectionStart === "number"
        ? [active.selectionStart, active.selectionEnd]
        : null,
  };
}

function restoreSheetFocus(sheetEl, saved) {
  if (!sheetEl || !saved) return;
  let el = null;
  if (saved.id) el = sheetEl.querySelector(`#${CSS.escape(saved.id)}`);
  if (!el && saved.act) {
    el =
      [...sheetEl.querySelectorAll("[data-act]")].find(
        (node) => node.dataset.act === saved.act,
      ) || null;
  }
  if (!el && saved.roleInput) {
    el =
      [...sheetEl.querySelectorAll("[data-group-role-input]")].find(
        (node) => node.getAttribute("data-group-role-input") === saved.roleInput,
      ) || null;
  }
  if (!el) return;
  el.focus({ preventScroll: true });
  if (saved.selection && typeof el.setSelectionRange === "function") {
    try {
      el.setSelectionRange(saved.selection[0], saved.selection[1]);
    } catch {
      // ignore non-selectable inputs
    }
  }
}

function sheet(title, sub, body, wide = false) {
  const sheetEl = $("sheet");
  const wasOpen = !$("shade").hidden;
  const nextKey = currentSheetInstanceKey(title);
  const sameSheet = wasOpen && renderedSheetKey !== null && renderedSheetKey === nextKey;
  if (!wasOpen) activeFocus = document.activeElement;
  const prevScroll = sameSheet ? sheetEl.scrollTop : 0;
  const prevScrolls = sameSheet ? captureNestedScrolls(sheetEl) : [];
  const prevFocus = sameSheet ? captureSheetFocus(sheetEl) : null;
  $("shade").hidden = false;
  sheetEl.className = wide ? "wide" : "";
  sheetEl.innerHTML = `<div class="shead between"><div class="grow"><h2 id="heading">${esc(
    title,
  )}</h2><small>${esc(sub)}</small></div>${ico("close", "close", "", "关闭")}</div>${
    sheetError ? `<div class="note warn" role="alert">${esc(sheetError)}</div>` : ""
  }${body}`;
  if (sameSheet) {
    sheetEl.scrollTop = prevScroll;
    restoreNestedScrolls(sheetEl, prevScrolls);
  } else {
    sheetEl.scrollTop = 0;
  }
  renderedSheetKey = nextKey;
  syncInert();
  scheduleNativeSync();
  if (sameSheet) {
    restoreSheetFocus(sheetEl, prevFocus);
  } else {
    const auto = sheetEl.querySelector("[autofocus]") || sheetEl.querySelector("button");
    auto?.focus({ preventScroll: true });
  }
}

function closeSheet() {
  if ($("shade").hidden) return;
  $("shade").hidden = true;
  sheetError = "";
  openSheet = null;
  renderedSheetKey = null;
  addDraft = null;
  renameDraft = null;
  botDraft = null;
  inspectDraft = null;
  groupDraft = null;
  memberDraft = null;
  noteDraft = null;
  memoryDraft = null;
  backupDraft = null;
  searchDraft = null;
  routeUi.poolSheet = null;
  routeUi.relaySheet = null;
  routeUi.routeDraft = null;
  syncInert();
  scheduleNativeSync();
  if (activeFocus?.isConnected) activeFocus.focus({ preventScroll: true });
  else if (!$("preferences").hidden) $("sheet").querySelector("[data-act]")?.focus({ preventScroll: true });
  activeFocus = null;
}

function openAddAccountSheet(preselectProvider = null) {
  const snap = snapshot();
  const providers = (snap.providers || []).filter((p) => p.enabled !== false);
  if (!providers.length) {
    sheetError = "";
    sheet("添加账号", "当前没有可用服务", `<p class="note warn">暂时没有可用服务，请稍后重试。</p><div class="end">${btn("close", "关闭", "primary")}</div>`);
    return;
  }
  addDraft = {
    providerId: preselectProvider || providers[0].id,
    alias: "",
  };
  sheetError = "";
  openSheet = "addAccount";
  renderAddAccountSheet();
}

function renderAddAccountSheet() {
  const snap = snapshot();
  const providers = (snap.providers || []).filter((p) => p.enabled !== false);
  const provider = providers.find((p) => p.id === addDraft.providerId) || providers[0];
  const body = `<label>服务<select id="providerSelect">${providers
    .map(
      (p) =>
        `<option value="${esc(p.id)}" ${p.id === provider.id ? "selected" : ""}>${esc(
          p.shortName || p.name || p.id,
        )} · ${esc(p.name || p.id)}</option>`,
    )
    .join("")}</select></label><label>账号别名<input id="alias" type="text" maxlength="32" autofocus placeholder="例如，工作账号" value="${esc(
    addDraft.alias || "",
  )}"></label><p class="sub">添加后请按所选服务的提示登录。</p><div class="end">${btn(
    "close",
    "取消",
  )}${btn("saveNewAccount", "添加账号", "primary")}</div>`;
  sheet("添加账号", "每个账号独立保存登录状态", body, true);
}

function openRenameSheet(key, initialAlias = null, errorMessage = "") {
  const acc = accountByKey(key);
  if (!acc) return;
  sheetError = errorMessage;
  renameDraft = {
    key: accountKey(acc),
    alias: initialAlias !== null ? initialAlias : accountName(acc, snapshot()),
  };
  openSheet = "renameAccount";
  const body = `<label>账号别名<input id="alias" type="text" maxlength="32" autofocus value="${esc(
    renameDraft.alias,
  )}"></label><p class="sub">只修改应用内显示名称，不会影响账号登录态或网站数据。</p><div class="end">${btn(
    "close",
    "取消",
  )}${btn(`saveAccount:${enc(renameDraft.key)}`, "保存", "primary")}</div>`;
  sheet("修改账号别名", accountCode(acc, snapshot()), body);
}

function openBotSettings(key) {
  const acc = accountByKey(key);
  if (!acc) return;
  botDraft = {
    key: accountKey(acc),
    alias: accountName(acc, snapshot()),
    art: artOf(key),
  };
  sheetError = "";
  openSheet = "botSettings";
  renderBotSettingsSheet();
}

function renderBotSettingsSheet() {
  const acc = accountByKey(botDraft.key);
  if (!acc) return;
  const snap = snapshot();
  const provider = findProvider(snap, acc.providerId);
  const body = `<div class="lightBox">账号名称与头像风景是本地显示偏好，保存在这台设备；协作群内的分工仍在群设置中单独调整。</div><label>账号名称 / 别名<input id="botName" type="text" maxlength="32" autofocus value="${esc(
    botDraft.alias,
  )}"></label><div class="kv"><span>绑定账号</span><b>${esc(accountName(acc, snap))} · ${esc(
    provider.shortName || provider.name,
  )}</b></div><div class="kv"><span>原生对话</span><b>${
    supportsDirectChat(acc.providerId) ? "支持" : "仅原版网页"
  }</b></div><h3>头像风景</h3><div class="artPick">${themes
    .map((_, i) =>
      btn(
        `botArt:${i}`,
        `<img src="${thumbs[i]}" alt="${artNames[i]}">`,
        i === botDraft.art ? "chosen" : "",
      ),
    )
    .join("")}</div><label>角色指令（暂不可用）<textarea id="botPrompt" disabled placeholder="当前版本不保存自定义角色指令"></textarea></label><label>回复风格（暂不可用）</label><div class="seg">${["简洁", "均衡", "详细"]
    .map((label) => `<button type="button" disabled>${label}</button>`)
    .join("")}</div><label>开场问题（暂不可用）</label><input id="botOpening" type="text" disabled placeholder="当前版本不保存开场问题"><p class="openingInputHint">当前仅支持修改名称和头像。</p><div class="end"><span class="grow"></span>${btn(
    "close",
    "取消",
  )}${btn("saveBotSettings", "保存显示设定", "primary")}</div>`;
  sheet("账号显示设定", `${accountName(acc, snap)} · ${provider.shortName || provider.name}`, body, true);
}

function openInspect(key, tab = 0) {
  const acc = accountByKey(key);
  if (!acc) return;
  const keyValue = accountKey(acc);
  const initialAlias = accountName(acc, snapshot());
  inspectDraft = {
    key: keyValue,
    alias: initialAlias,
    initialAlias,
    art: artOf(keyValue),
    defaultRole: defaultRolePrompt(acc),
    sidebarGroup: normalizeSidebarGroup(acc.sidebarGroup),
    groupRoles: {},
    cookieOpen: false,
    cookieText: "",
    cookieBusy: false,
    avatarBusy: false,
    modeBusy: false,
    cookieBusyKey: "",
    saving: false,
    error: "",
  };
  sheetError = "";
  openSheet = "inspect";
  renderInspectSheet();
}

function proxyModeOfAccount(acc) {
  const raw = String(acc?.proxyMode || "").trim().toLowerCase();
  if (raw === "pool" || raw === "manual" || raw === "system") return raw;
  if (acc?.proxyPoolId) return "pool";
  if (acc?.proxyUrl) return "manual";
  return "system";
}

function syncInspectDraftFromDom() {
  const draft = inspectDraft;
  if (!draft) return null;
  if ($("accountAliasInput")) draft.alias = $("accountAliasInput").value;
  if ($("accountDefaultRole")) draft.defaultRole = $("accountDefaultRole").value;
  if ($("accountSidebarGroup")) draft.sidebarGroup = normalizeSidebarGroup($("accountSidebarGroup").value);
  if ($("accountCookieInput")) draft.cookieText = $("accountCookieInput").value;
  if (!$("shade").hidden) {
    const nextRoles = { ...(draft.groupRoles || {}) };
    document.querySelectorAll("[data-group-role-input]").forEach((el) => {
      const groupId = el.getAttribute("data-group-role-input");
      if (groupId) nextRoles[groupId] = el.value;
    });
    draft.groupRoles = nextRoles;
  }
  return draft;
}

function renderInspectSheet() {
  const draft = inspectDraft;
  const acc = accountByKey(draft?.key);
  if (!acc) return;
  const snap = snapshot();
  const provider = findProvider(snap, acc.providerId);
  const key = accountKey(acc);
  const logged = isAuthenticated(acc);
  const q = quotaCardModel(acc);
  const bound = groupsForAccount(snap, acc);
  const direct = directChatFor(snap, acc.providerId, acc.uuid);
  const pureNative = isPureNativeProvider(acc.providerId);
  const fixedMuseHark = acc.providerId === "muse" || acc.providerId === "hark";
  const busy = Boolean(draft.saving || draft.modeBusy || draft.cookieBusy || draft.avatarBusy);
  const currentCustomAvatar = safeCustomAvatarUrl(acc.customAvatar);
  const previewSrc = currentCustomAvatar || thumbs[Number(draft.art) || 0] || thumbs[0];
  const cookieExpiry = acc.cookieSessionOnly
    ? "会话级（关闭后失效）"
    : acc.cookieExpiresAtMs
      ? new Date(acc.cookieExpiresAtMs).toLocaleString()
      : logged
        ? "未获取"
        : "尚未登录";
  const modeControl = pureNative
    ? `<span class="badge modeBadge">原生对话</span>`
    : `<span class="badge muted modeBadge">原版网页</span>`;
  const modeHintText = pureNative
    ? "该平台固定为原生对话"
    : fixedMuseHark
      ? "桌面端 Muse / Hark 固定使用原版网页模式"
      : "该平台仅支持原版网页";
  const groupRows = bound.length
    ? bound
        .map((group) => {
          const role =
            draft.groupRoles && Object.prototype.hasOwnProperty.call(draft.groupRoles, group.id)
              ? draft.groupRoles[group.id]
              : groupMemberRole(group, key);
          return `<div class="acctGroupRole" data-group-id="${esc(group.id)}">
            <div class="grow"><strong class="cut">${esc(group.name)}</strong><small>${
              String(role || "").trim() ? "已设置本群分工" : "未设置（使用账号默认角色）"
            }</small></div>
            <input type="text" maxlength="80" data-group-role-input="${esc(group.id)}" value="${esc(
              role,
            )}" placeholder="本群分工，如：负责标题评审" ${busy ? "disabled" : ""}>
          </div>`;
        })
        .join("")
    : `<p class="sub">该账号尚未加入任何协作群。</p>`;
  const cueRoles =
    acc.providerId === "cue"
      ? (acc.cueAgents || []).filter((agent) => agent && (agent.name || agent.rolePrompt))
      : [];
  const cueRoleHtml = cueRoles.length
    ? `<div class="acctCueRoles"><strong>Cue 自定义角色</strong>${cueRoles
        .map(
          (agent) =>
            `<span class="badge muted" title="${esc(agent.rolePrompt || "")}">${esc(
              agent.name || agent.agentUid,
            )}${agent.rolePrompt ? ` · ${esc(String(agent.rolePrompt).slice(0, 60))}` : ""}</span>`,
        )
        .join("")}</div>`
    : "";
  const currentSidebarGroup = normalizeSidebarGroup(draft.sidebarGroup);
  const suggestedSidebarGroups = ["主力工作", "日常聊天", "备用"];
  const extraSidebarGroups = existingSidebarGroups(snap.accounts || []).filter(
    (group) => !suggestedSidebarGroups.includes(group),
  );
  const sidebarGroupChips = [...suggestedSidebarGroups, ...extraSidebarGroups]
    .map(
      (group) =>
        `<button type="button" class="acctGroupChip${
          currentSidebarGroup === group ? " on" : ""
        }" data-act="sidebarGroupPick:${enc(group)}" data-group-value="${esc(
          group,
        )}" ${busy ? "disabled" : ""}>${esc(group)}</button>`,
    )
    .concat(
      `<button type="button" class="acctGroupChip clear${
        currentSidebarGroup === "" ? " on" : ""
      }" data-act="sidebarGroupPick:" data-group-value="" ${
        busy ? "disabled" : ""
      }>不分组</button>`,
    )
    .join("");
  const quotaBlock =
    q.kind === "none"
      ? `<div class="quotaCardModel"><div class="between"><strong>${esc(q.title)}</strong><span class="quotaBig">${esc(
          q.rawText || "未获取",
        )}</span></div><p class="sub">${
          logged ? "尚未同步到额度数据，可点击「刷新额度」从账号页面重新读取。" : "登录后可同步额度。"
        }</p></div>`
      : `<div class="quotaCardModel"><div class="between"><strong>${esc(q.title)}</strong><span class="quotaBig">${esc(
          q.remainingText,
        )}</span></div><span class="quotaTrack quotaTrackBig" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${
          q.percent
        }" aria-label="剩余额度"><span class="quotaFill ${q.tone}" style="width:${
          q.percent
        }%"></span></span><div class="quotaMeta">${
          q.planSubtext ? `<span>${esc(q.planSubtext)}</span>` : ""
        }${q.extraText ? `<span>${esc(q.extraText)}</span>` : ""}${
          !q.planSubtext && !q.extraText && q.rawText ? `<span>${esc(q.rawText)}</span>` : ""
        }</div></div>`;
  const body = `<div class="acctSettings">
    <section class="acctCard">
      <div class="acctCardHead"><strong>资料与偏好</strong><small>只作用于这个账号本身</small></div>
      <label>账号名称 / 备注<input id="accountAliasInput" type="text" maxlength="32" value="${esc(
        draft.alias,
      )}" ${busy ? "disabled" : ""}></label>
      <label>侧栏分组（可选，用于区分用途）<input id="accountSidebarGroup" type="text" maxlength="16" value="${esc(
        currentSidebarGroup,
      )}" placeholder="例如：主力工作、日常聊天、备用（留空为未分组）" autocomplete="off" ${
        busy ? "disabled" : ""
      }></label>
      <div class="acctGroupChips" id="accountGroupChips">${sidebarGroupChips}</div>
      <div class="acctAvatarBox">
        <img class="acctAvatarPreview" src="${esc(previewSrc)}" alt="当前头像预览">
        <div class="acctAvatarControls">
          <div class="acctAvatarButtons">
            ${btn(
              "accountAvatarPick",
              draft.avatarBusy ? "处理中…" : "上传自定义头像",
              "border mini",
              "上传本地 PNG / JPEG / WebP 图片作为头像",
              busy,
            )}
            ${
              currentCustomAvatar
                ? btn(
                    "accountAvatarClear",
                    "恢复风景头像",
                    "border mini",
                    "清除自定义头像并恢复风景头像",
                    busy,
                  )
                : ""
            }
            <input id="accountAvatarFile" type="file" accept="image/png,image/jpeg,image/webp" hidden>
          </div>
          <div class="acctAvatarHint">支持 PNG / JPEG / WebP（≤2MB），上传时自动居中裁切为 256×256 PNG 并由后端校验文件头，禁止 SVG 或脚本。</div>
        </div>
      </div>
      <div class="acctArtRow"><span class="acctPrefLabel">风景头像</span><div class="artPick">${themes
        .map((_, i) =>
          btn(
            `accountArt:${i}`,
            `<img src="${thumbs[i]}" alt="${artNames[i]}">`,
            !currentCustomAvatar && i === Number(draft.art) ? "chosen" : "",
            artNames[i],
            busy,
          ),
        )
        .join("")}</div></div>
      <div class="acctPrefLine"><div class="grow"><b>默认打开方式</b><small>${modeHintText}</small></div>${modeControl}</div>
      <div class="acctPrefLine"><div class="grow"><b>后台保活</b><small>保持登录态与额度刷新，仅对已登录账号生效</small></div><span class="acctToggleWrap"><span class="acctToggleState">${
        acc.keepReady ? "已开启" : "已关闭"
      }</span>${btn(
        "accountKeepReady",
        "",
        `toggle ${acc.keepReady ? "on" : ""}`,
        acc.keepReady ? "点击关闭后台保活" : "点击开启后台保活",
        busy || !logged,
      )}</span></div>
    </section>
    <section class="acctCard">
      <div class="acctCardHead"><strong>角色与协作</strong><small>账号默认人设与各协作群分工</small></div>
      <label>账号默认角色 / 人设提示词<textarea id="accountDefaultRole" rows="4" maxlength="800" placeholder="例如：资深产品经理，回答先给结论，再列关键依据。协作群未单独设置本群分工时作为默认角色（原生对话平台如 Dot 同步生效）。" ${
        busy ? "disabled" : ""
      }>${esc(draft.defaultRole)}</textarea></label>
      <p class="sub">协作群未单独设置本群分工时作为默认角色（原生对话平台如 Dot 同步生效）。留空表示清除。</p>
      <div class="acctSubHead">各协作群分工（${bound.length}）</div>
      ${groupRows}
      ${cueRoleHtml}
    </section>
    <section class="acctCard">
      <div class="acctCardHead"><strong>额度与登录</strong><small>Cookie 仅保存在本机保险库</small></div>
      ${quotaBlock}
      <div class="row acctQuotaActions">${btn(
        "quotaSync",
        ic("clock") + "刷新额度",
        "border mini",
        "刷新账号额度",
        busy,
      )}</div>
      <div class="kv"><span>服务</span><b>${esc(provider.name || provider.id)} (${esc(provider.id)})</b></div>
      <div class="kv"><span>登录状态</span><b>${logged ? "已登录" : "尚未登录 / 已退出"}</b></div>
      <div class="kv"><span>Cookie 有效期</span><b>${esc(cookieExpiry)}</b></div>
      <div class="kv"><span>原生对话消息</span><b>${(direct?.messages || []).length} 条</b></div>
      <div class="row acctCookieOps">${btn(
        "copyAccountCookie",
        "导出 Cookie",
        "border mini",
        "复制该账号 Cookie 到剪贴板",
        busy || !logged,
      )}${btn(
        "accountCookieToggle",
        draft.cookieOpen ? "收起导入 Cookie" : "导入 Cookie",
        "border mini",
        "粘贴 Cookie 内容导入该账号",
        busy,
      )}${
        logged
          ? btn(`logoutConfirm:${enc(key)}`, "退出账号", "border mini", "清除登录态", busy)
          : btn(`login:${enc(key)}`, "登录账号", "primary mini", "登录账号", busy)
      }${btn(`removeAccount:${enc(key)}`, "移除账号", "border mini badText", "移除账号", busy)}${btn(
        `openAccount:${enc(key)}`,
        "打开账号舞台",
        "border mini",
        "打开该账号舞台",
        busy,
      )}</div>
      ${
        draft.cookieOpen
          ? `<label>粘贴 Cookie 内容（JSON 或 key=value 行）<textarea id="accountCookieInput" rows="3" placeholder="粘贴从原版网页/备份导出的 Cookie" ${
              draft.cookieBusy ? "disabled" : ""
            }>${esc(draft.cookieText || "")}</textarea></label><div class="end">${btn(
              "accountCookieCancel",
              "取消",
              "border",
              "",
              draft.cookieBusy,
            )}${btn(
              "importAccountCookie",
              draft.cookieBusy ? "导入中…" : "导入并保存",
              "primary",
              "",
              draft.cookieBusy,
            )}</div>`
          : ""
      }
      <div class="acctRouteSummary"><span class="grow">当前线路：<b>${esc(
        routeMatrixLabel(snap, acc),
      )}</b><small>代理与线路配置只在「线路管理」中修改</small></span>${btn(
        `goRoutesForAccount:${enc(key)}`,
        "去线路管理修改 ›",
        "border mini",
        "前往线路管理定位并修改此账号线路",
      )}</div>
    </section>
  </div>
  <div class="end acctSettingsEnd">${btn("close", "取消", "border", "", busy)}${btn(
    "saveAccountSettings",
    draft.saving ? "保存中…" : "保存设置",
    "primary",
    "保存账号设置",
    busy,
  )}</div>`;
  sheet(
    `账号设置 · ${accountName(acc, snap)}`,
    `${accountCode(acc, snap)} · ${provider.shortName || provider.name || provider.id}`,
    body,
    true,
  );
  $("sheet")?.classList.add("accountWide");
  if (draft.error) {
    const note = document.createElement("div");
    note.className = "note warn";
    note.setAttribute("role", "alert");
    note.textContent = draft.error;
    $("sheet")?.querySelector(".acctSettings")?.before(note);
  }
}

function openGroupForm(groupId = null, draftOverride = null, errorMessage = "") {
  const group = groupId ? groups().find((g) => g.id === groupId) : null;
  const snap = snapshot();
  const accs = snap.accounts || [];
  groupDraft = draftOverride
    ? {
        id: groupId,
        name: draftOverride.name,
        memberKeys: new Set(draftOverride.memberKeys || []),
        mode: draftOverride.mode || "parallel",
      }
    : {
        id: group?.id || null,
        name: group?.name || "",
        memberKeys: new Set((group?.members || []).map((m) => keyString(m))),
        mode: group ? groupModeKey(group) : "parallel",
      };
  sheetError = errorMessage;
  openSheet = "groupForm";
  const existing = group?.members?.map((m) => keyString(m)) || [];
  const options = accs
    .map((acc) => {
      const key = accountKey(acc);
      const isExisting = existing.includes(key);
      const eligible = isAuthenticated(acc) && !findAccountError(snap, acc);
      const disabled = !eligible && !isExisting;
      return `<label class="opt"><input type="checkbox" value="${esc(key)}" ${
        groupDraft.memberKeys.has(key) ? "checked" : ""
      } ${disabled ? "disabled" : ""}>${avatar(key, accountDot(snap, acc) || "ok")}<span class="grow">${esc(
        accountName(acc, snap),
      )}<small> · ${esc(findProvider(snap, acc.providerId).shortName || acc.providerId)}</small></span><small class="${
        eligible ? "" : "warnText"
      }">${eligible ? esc(accountCode(acc, snap)) : "未登录 / 不可用"}</small></label>`;
    })
    .join("");
  const externalOptions = (snap.externalAgents || [])
    .map((agent) => {
      const providerId = agent.kind === "local_cli" ? "cli" : "api";
      const key = `${providerId}:${agent.id}`;
      return `<label class="opt"><input type="checkbox" value="${esc(key)}" ${
        groupDraft.memberKeys.has(key) ? "checked" : ""
      }>${avatar(key)}<span class="grow">${esc(agent.name || agent.id)}<small> · ${
        providerId === "cli" ? "本地 CLI" : "API"
      }</small></span><small>外部成员</small></label>`;
    })
    .join("");
  const covered = new Set([
    ...accs.map((acc) => accountKey(acc)),
    ...(snap.externalAgents || []).map((agent) => `${agent.kind === "local_cli" ? "cli" : "api"}:${agent.id}`),
  ]);
  const fallbackOptions = existing
    .filter((key) => !covered.has(key))
    .map((key) => {
      const info = memberDisplay(snap, key);
      return `<label class="opt"><input type="checkbox" value="${esc(key)}" ${
        groupDraft.memberKeys.has(key) ? "checked" : ""
      }>${avatar(key)}<span class="grow">${esc(info.name)}<small> · 现有成员</small></span><small>保留现有成员</small></label>`;
    })
    .join("");
  const body = `<label>群名称<input type="text" id="groupName" maxlength="32" autofocus placeholder="例如，产品方案讨论" value="${esc(
    groupDraft.name,
  )}"></label><h3>选择 1 至 30 个成员（建议 2 至 4 个）</h3>${
    options + externalOptions + fallbackOptions ||
    `<p class="note warn">尚未添加账号，请先添加并登录账号。</p>`
  }<label>协作方式<select id="startMode">${MODES.map(
    (m) => `<option value="${m.key}" ${m.key === groupDraft.mode ? "selected" : ""}>${m.name}</option>`,
  ).join("")}</select></label><p class="sub">成员与协作方式会按群保存成员与协作方式；新建后可在群内继续调整分工与共享记忆。</p><div class="end">${btn(
    "close",
    "取消",
  )}${btn("saveGroup", group?.id ? "保存群设置" : "创建并打开", "primary")}</div>`;
  sheet(group ? "编辑协作群" : "新建协作群", "按群保存成员与协作方式", body, true);
}

function rosterSheet(groupId) {
  const group = groups().find((g) => g.id === groupId);
  if (!group) return;
  const snap = snapshot();
  const members = group.members || [];
  const mode = modeIndex(groupModeKey(group));
  sheetError = "";
  openSheet = "roster";
  const body = `<h3>协作方式</h3><div class="seg">${MODES.map((m, idx) =>
    btn(`groupModeSet:${enc(group.id)}:${idx}`, m.name, mode === idx ? "on" : ""),
  ).join("")}</div><p class="sub">${esc(MODES[mode].desc)}</p><h3>成员</h3>${
    members
      .map((member) => {
        const key = keyString(member);
        const info = memberDisplay(snap, key);
        const role = groupMemberRole(group, key);
        const risky = info.account && (!isAuthenticated(info.account) || findAccountError(snap, info.account));
        return `<button class="choice memberBtn" data-act="memberRole:${enc(group.id)}:${enc(key)}">${avatar(
          info.key,
          risky ? "warn" : "",
        )}<span class="grow"><b>${esc(info.name)}</b><div class="memberMeta"><span class="badge">${esc(
          info.code,
        )}</span>${
          risky ? `<span class="badge warn">不可用</span>` : ""
        }</div><div class="roleLine">本群分工：${esc(role || "未设置（使用账号默认）")}</div></span><span class="arr">${ic(
          "right",
        )}</span></button>`;
      })
      .join("") || `<p class="empty">群成员为空。</p>`
  }<div class="note">本群分工、协作方式与共享记忆保存在该群聊记录中，只作用于当前群。</div><div class="end">${btn(
    `deleteGroup:${enc(group.id)}`,
    "删除群聊",
    "border badText",
  )}${btn("close", "关闭")}${btn(
    `editGroup:${enc(group.id)}`,
    "调整成员",
    "border",
  )}${btn(`memory:${enc(group.id)}`, "群共享记忆", "border")}${btn(
    `newGroupTopic:${enc(group.id)}`,
    "开启新话题",
    "primary",
  )}</div>`;
  sheet(group.name, `成员与规则 · ${members.length} 个成员`, body, true);
}

function memberRoleSheet(groupId, memberKey) {
  const group = groups().find((g) => g.id === groupId);
  if (!group) return;
  const info = memberDisplay(snapshot(), memberKey);
  memberDraft = {
    groupId,
    memberKey,
    role: groupMemberRole(group, memberKey),
  };
  sheetError = "";
  openSheet = "memberRole";
  const body = `<div class="lightBox">这里只修改当前群里的分工，并保存到群记录；不影响其他群。</div><label>本群分工<input id="memberRole" type="text" maxlength="80" placeholder="例如：负责文案与标题评审" value="${esc(
    memberDraft.role,
  )}"></label><p class="sub">留空将移除该成员的分工设置。</p><div class="end">${btn("close", "取消")}${btn(
    "saveMemberRole",
    "保存本群分工",
    "primary",
  )}</div>`;
  sheet(`${info.name} · 本群分工`, group.name, body, true);
}

function memorySheet(groupId = null, errorMessage = "") {
  const group = groupId
    ? groups().find((g) => g.id === groupId)
    : currentGroup();
  if (!group) return;
  if (!memoryDraft || memoryDraft.groupId !== group.id) {
    memoryDraft = { groupId: group.id, text: group.sharedContext || "" };
  }
  sheetError = errorMessage;
  openSheet = "memory";
  const body = `<div class="kv"><span>群共享记忆</span><b>${memoryDraft.text.trim() ? "已保存" : "暂无"}</b></div><p class="sub">群内所有成员都能使用这些内容。</p><label>共享记忆内容<textarea id="sharedContext" autofocus placeholder="写入希望本群所有成员共同遵守的背景、约束或摘录…">${esc(
    memoryDraft.text,
  )}</textarea></label><div class="end">${btn("close", "取消")}${btn(
    "clearSharedContext",
    "清空",
    "border",
  )}${btn("saveSharedContext", "保存群共享记忆", "primary")}</div>`;
  sheet(`群共享记忆 · ${group.name}`, `${(group.members || []).length} 个成员统一可见`, body, true);
}

function previewSheet(groupId = null) {
  const group = groupId ? groups().find((g) => g.id === groupId) : currentGroup();
  if (!group) return;
  const snap = snapshot();
  const mode = modeName(groupModeKey(group));
  const rows = (group.members || [])
    .map((m) => {
      const info = memberDisplay(snap, keyString(m));
      const role = groupMemberRole(group, keyString(m));
      return kv(info.name, role || "未设置分工");
    })
    .join("");
  sheet(
    "本轮上下文",
    group.name,
    `<div class="note">以下是当前协作群的共享记忆和成员分工。</div>${kv(
      "协作方式",
      mode,
    )}${kv("群共享记忆", String(group.sharedContext || "").trim() || "空")}${
      group.sharedContext ? `<p class="detailText note">${esc(group.sharedContext)}</p>` : ""
    }<h3>成员分工</h3>${rows || "<p>无</p>"}<div class="end">${btn(
      `memory:${enc(group.id)}`,
      "编辑群共享记忆",
      "border",
    )}${btn("close", "返回对话", "primary")}</div>`,
    true,
  );
}

function noteSheet(msgId) {
  const snap = snapshot();
  let message = null;
  let source = "";
  if (screen === "group") {
    const group = currentGroup();
    message = (group?.messages || []).find((m) => m.id === msgId);
    source = group ? `群内摘录 · ${group.name}` : "";
  } else {
    const acc = currentBotAccount();
    const chat = acc ? directChatFor(snap, acc.providerId, acc.uuid) : null;
    message = (chat?.messages || []).find((m) => m.id === msgId);
    source = acc ? `私聊摘录 · ${accountName(acc, snap)}` : "";
  }
  if (!message || !String(message.content || "").trim()) {
    toast("这条消息没有可保存的内容");
    return;
  }
  noteDraft = {
    text: String(message.content).trim().slice(0, 4000),
    source,
    targetGroupId: screen === "group" ? currentGroup()?.id : groups()[0]?.id || null,
  };
  openSheet = "note";
  renderNoteSheet("");
}

function renderNoteSheet(errorMessage = "") {
  if (!noteDraft) return;
  sheetError = errorMessage;
  const groupChoices = groups()
    .map(
      (g) =>
        `<option value="${esc(g.id)}" ${g.id === noteDraft.targetGroupId ? "selected" : ""}>${esc(
          g.name,
        )}</option>`,
    )
    .join("");
  const body = `${
    screen === "group"
      ? ""
      : `<label>目标协作群<select id="noteGroupSelect">${groupChoices || "<option value=''>（尚无协作群）</option>"}</select></label>`
  }<div class="note warn">此摘录将写入所选群的共享记忆，对该群所有成员可见。确认前请删去不宜共享的内容。</div><label>摘录内容<textarea id="noteText" maxlength="4000" autofocus>${esc(
    noteDraft.text,
  )}</textarea></label><div class="end">${btn("close", "取消")}${btn(
    "confirmNote",
    "写入群共享记忆",
    "primary",
    "",
    !groups().length,
  )}</div>`;
  sheet("确认共享摘录", noteDraft.source, body, true);
}

function historySheet() {
  const acc = currentBotAccount();
  if (!acc) return;
  const chat = directChatFor(snapshot(), acc.providerId, acc.uuid);
  const topics = directTopics(chat);
  const rows = topics
    .map((topic) =>
      `<button class="hist" data-act="thread:${enc(topic.id)}">${ic("bubble")}<span class="cut grow">${esc(
        topic.title || "历史话题",
      )}</span><small>${(topic.messages || []).length} 条</small></button>`,
    )
    .join("");
  sheet(
    "会话记录",
    `${accountName(acc, snapshot())} · 原生对话历史`,
    `${rows || '<p class="empty">还没有归档会话。</p>'}<div class="end">${btn("close", "取消")}${btn(
      "freshDirect",
      "开启新对话",
      "primary",
    )}</div>`,
    true,
  );
}

function searchSheet() {
  searchDraft = { query: "" };
  sheetError = "";
  openSheet = "search";
  const body = `<input type="search" id="searchQuery" aria-label="搜索" placeholder="输入群名、账号别名或服务" autofocus><div id="found"></div>`;
  sheet("搜索", "查找协作群与账号", body);
  renderSearchResults();
  $("searchQuery")?.addEventListener("input", (e) => {
    searchDraft.query = e.target.value;
    renderSearchResults();
  });
}

function renderSearchResults() {
  const box = $("found");
  if (!box || !searchDraft) return;
  const q = String(searchDraft.query || "").trim().toLowerCase();
  const snap = snapshot();
  const gs = groups()
    .filter((g) => !q || String(g.name || "").toLowerCase().includes(q))
    .map((g) => {
      const mode = MODES[modeIndex(groupModeKey(g))];
      return `<button class="hist" data-act="group:${enc(g.id)}">${ic("team")}<span class="cut grow">${esc(
        g.name,
      )}</span><small>协作群 · ${esc(mode.name)}</small></button>`;
    })
    .join("");
  const as = accounts()
    .filter((acc) => {
      const text = `${accountName(acc, snap)} ${accountCode(acc, snap)} ${acc.providerId}`.toLowerCase();
      return !q || text.includes(q);
    })
    .map(
      (acc) =>
        `<button class="hist" data-act="account:${enc(accountKey(acc))}">${ic("bubble")}<span class="cut grow">${esc(
          accountName(acc, snap),
        )}</span><small>${esc(accountCode(acc, snap))}</small></button>`,
    )
    .join("");
  box.innerHTML = gs + as || `<p class="empty">没有匹配项</p>`;
}

function chooseNewSheet() {
  const accs = accounts();
  if (!accs.length) {
    sheet("新对话", "尚无账号", `<p class="note">先添加并登录一个账号。</p><div class="end">${btn(
      "close",
      "取消",
    )}${btn("addAccount", "添加账号", "primary")}</div>`);
    return;
  }
  const body = `${option(
    "createGroup",
    ic("team"),
    "新建协作群",
    "选择 1 至 30 个成员（建议 2 至 4 个）",
  )}${option(
    "addAccount",
    ic("plus"),
    "添加账号",
    "添加新账号并登录",
  )}`;
  sheet("新对话", "选择开始方式", body);
}

function option(call, icon, name, desc, active = false) {
  return btn(
    call,
    icon +
      `<span class="grow"><b>${esc(name)}</b><small>${esc(desc)}</small></span>` +
      `<span class="arr">${ic(active ? "check" : "right")}</span>`,
    "choice " + (active ? "selected" : ""),
  );
}

function modesSheet() {
  const group = currentGroup();
  if (!group) return;
  const mode = modeIndex(groupModeKey(group));
  const body =
    MODES.map((m, idx) =>
      option(`modePick:${idx}`, ic(m.icon), m.name, m.desc, mode === idx),
    ).join("") +
    `<div class="note">切换协作方式会保存到该群聊设置；成员分工与共享记忆保留。</div>`;
  sheet("协作方式", group.name, body);
}

function mentionSheet() {
  const group = currentGroup();
  if (!group) return;
  const snap = snapshot();
  const targetKey = groupTargets[group.id] || null;
  const body =
    option("target:", ic("team"), "全体成员", "发送给本群所有成员", !targetKey) +
    (group.members || [])
      .map((member) => {
        const key = keyString(member);
        const info = memberDisplay(snap, key);
        const role = groupMemberRole(group, key);
        return option(
          `target:${enc(key)}`,
          avatar(info.key),
          info.name,
          `${info.code}${role ? " · " + role : ""}`,
          targetKey === key,
        );
      })
      .join("");
  sheet("本轮接收者", "发送给选中的成员", body);
}

function backupExportSheet() {
  backupDraft = { passphrase: "", includeProxy: false, busy: false, result: null, error: "" };
  sheetError = "";
  openSheet = "backupExport";
  renderBackupExportSheet();
}

function renderBackupExportSheet() {
  const result = backupDraft.result;
  const body = result
    ? `<div class="lightBox">备份已生成：${esc(result.filename || "")}</div>${kv(
        "保存位置",
        result.savedPath || "（下载目录不可用，未写出本地文件）",
      )}${kv("账号数", String(result.accountCount ?? 0))}${kv(
        "含 Cookie 账号数",
        String(result.cookieAccountCount ?? 0),
      )}<p class="sub">请妥善保存该加密备份文件与口令；口令丢失将无法恢复。</p><div class="end">${btn(
        "close",
        "完成",
        "primary",
      )}</div>`
    : `<label>加密口令（至少 8 位）<input id="backupPassphrase" type="password" autofocus autocomplete="new-password" value="${esc(
        backupDraft.passphrase,
      )}"></label><label class="opt"><input type="checkbox" id="backupIncludeProxy" ${
        backupDraft.includeProxy ? "checked" : ""
      }>包含代理配置</label><p class="sub">加密备份保存到下载目录，不包含界面偏好。</p><div class="end">${btn(
        "close",
        "取消",
      )}${btn("doExportBackup", backupDraft.busy ? "正在导出…" : "导出加密备份", "primary", "", backupDraft.busy)}</div>`;
  sheet("导出加密备份", "保存到下载目录", body, true);
}

function backupImportSheet() {
  backupDraft = {
    passphrase: "",
    includeProxy: false,
    busy: false,
    result: null,
    error: "",
    fileName: "",
    fileText: "",
  };
  sheetError = "";
  openSheet = "backupImport";
  renderBackupImportSheet();
}

function renderBackupImportSheet() {
  const result = backupDraft.result;
  const body = result
    ? `<div class="lightBox">导入完成</div>${kv("新增账号", String(result.addedAccounts ?? 0))}${kv(
        "更新账号",
        String(result.updatedAccounts ?? 0),
      )}${kv("导入 Cookie 账号", String(result.importedCookieAccounts ?? 0))}${kv(
        "合并群聊",
        String(result.mergedGroups ?? 0),
      )}<div class="end">${btn("close", "完成", "primary")}</div>`
    : `<label>备份文件（.maam）<input id="backupFile" type="file" accept=".maam,application/json,.json" value=""></label>${
        backupDraft.fileName ? `<p class="sub">已读取：${esc(backupDraft.fileName)}</p>` : ""
      }<label>备份口令<input id="backupPassphrase" type="password" autofocus value="${esc(
        backupDraft.passphrase,
      )}"></label><label class="opt"><input type="checkbox" id="backupIncludeProxy" ${
        backupDraft.includeProxy ? "checked" : ""
      }>包含代理配置</label><p class="sub">导入会合并账号、群聊与配置到本机；不会自动发送任何消息。</p><div class="end">${btn(
        "close",
        "取消",
      )}${btn("doImportBackup", backupDraft.busy ? "正在导入…" : "导入备份", "primary", "", backupDraft.busy || !backupDraft.fileText)}</div>`;
  sheet("导入加密备份", "合并到本机数据", body, true);
}

// ---------- preferences (settings) ----------

const SET_CATS = [
  ["general", "常规", "settings"],
  ["appearance", "外观", "sun"],
  ["bots", "账号与角色", "spark"],
  ["collab", "协作与记忆", "team"],
  ["notifications", "通知", "bell"],
  ["performance", "性能与保活", "clock"],
  ["accounts", "账号与网络", "route"],
  ["data", "数据与备份", "download"],
  ["about", "关于", "book"],
];
const prefKeywords = [
  "启动 默认 网页 快捷键 输入 发送 换行",
  "风景 背景 颜色 暗色 浅色 深色 主题 动效",
  "机器人 角色 账号 显示 名称 头像 原版网页 原生对话",
  "群聊 分工 摘要 历史 并行 评审 指挥官 接力",
  "声音 音量 提醒 额度",
  "后台 防风控 同出口 隔离 上限 常驻 压力 内存 回收 闲置 保活",
  "登录 代理 线路 连接 原版网页 原生对话",
  "导出 备份 导入 同步",
  "版本 功能说明 使用指南 multi-muse",
];
const preferences = $("preferences");
const compactPrefs = () => innerWidth <= 620;

function toggleBtn(key, on, label) {
  return `<button type="button" class="toggle${on ? " on" : ""}" data-act="prefToggle:${key}" role="switch" aria-checked="${on}" aria-label="${esc(
    label,
  )}" title="${esc(label)}"></button>`;
}

function sRow(title, desc, control) {
  return `<div class="setRow"><div class="setRowMain"><b>${esc(title)}</b><small>${desc}</small></div>${
    control ? `<div class="setControl">${control}</div>` : ""
  }</div>`;
}

function settingsBodyHtml() {
  const snap = snapshot();
  const settings = snap?.settings || {};
  const cat = settingsCat;
  if (cat === "appearance") {
    return `<div class="setGroup">${sRow(
      "主题",
      "切换浅色或深色界面，并同步原生窗口主题。",
      btn("prefSet:theme:light", "浅色", night ? "" : "on") + btn("prefSet:theme:dark", "深色", night ? "on" : ""),
    )}${sRow(
      "风景背景",
      "在对话页和原版网页顶部显示账号风景（本地界面偏好）。",
      toggleBtn("art", showArt, "风景背景"),
    )}${sRow(
      "减少动效",
      "关闭界面过渡和打开面板时的动画（本地界面偏好）。",
      toggleBtn("motion", Boolean(uiPrefs.reduceMotion), "减少动效"),
    )}</div>`;
  }
  if (cat === "bots") {
    const rows = accounts()
      .map((acc) => {
        const key = accountKey(acc);
        const provider = findProvider(snap, acc.providerId);
        const risky = !isAuthenticated(acc);
        return `<div class="botSetRow">${avatar(key, accountDot(snap, acc) || "ok")}<div class="grow"><strong>${esc(
          accountName(acc, snap),
        )}</strong><small class="${risky ? "warnText" : ""}">${esc(
          provider.shortName || provider.name,
        )} · ${esc(accountCode(acc, snap))}${risky ? " · 未登录" : ""}</small></div><div class="setControl">${btn(
          `botSettings:${enc(key)}`,
          "编辑",
          "border mini",
        )}</div></div>`;
      })
      .join("");
    return `<h1 class="setTitle">账号与角色</h1><p class="setDesc">账号显示名称与风景头像保存在本机；每个账号独立保存原版网页或原生对话状态。</p><div class="between" style="margin:10px 0 6px"><span class="sub">共 ${accounts().length} 个账号</span>${btn(
      "addAccount",
      ic("plus") + "添加账号",
      "border mini",
    )}</div><div>${rows || '<p class="empty">尚未添加账号。</p>'}</div>`;
  }
  if (cat === "collab") {
    const rows = groups()
      .map((group) => {
        const mode = MODES[modeIndex(groupModeKey(group))];
        return `<div class="botSetRow"><span class="gmark">${ic(mode.icon)}</span><div class="grow"><strong>${esc(
          group.name,
        )}</strong><small>${(group.members || []).length} 个成员 · ${esc(mode.name)}</small></div><div class="setControl">${btn(
          `roster:${enc(group.id)}`,
          "管理",
          "border mini",
        )}</div></div>`;
      })
      .join("");
    return `<h1 class="setTitle">协作与记忆</h1><p class="setDesc">协作方式、成员分工和群共享记忆均保存在每个群聊记录中，在各群内单独管理。</p><div>${rows || '<p class="empty">尚未创建协作群。</p>'}</div><div class="note">群共享记忆统一对本群全体成员生效。需要不同可见范围时，请建立独立协作群；群成员调整会更新该群记录。</div>`;
  }
  if (cat === "notifications") {
    const soundOff = settings.replySoundEnabled === false;
    const preset = settings.replySoundPreset || "crystal";
    return `<div class="setGroup">${sRow(
      "回复完成提醒",
      "多成员回合或原生对话回复完成时提醒。",
      toggleBtn("notify", settings.replyNotificationEnabled !== false, "回复完成提醒"),
    )}${sRow(
      "提示音",
      "选择回复完成时的提示音。",
      btn("prefSet:sound:off", "关闭", soundOff ? "on" : "") +
        [
          ["crystal", "清透"],
          ["marimba", "木琴"],
          ["piano", "钢琴"],
          ["pop", "点击"],
        ]
          .map(([id, label]) => btn(`prefSet:sound:${id}`, label, !soundOff && preset === id ? "on" : ""))
          .join(""),
    )}</div>`;
  }
  if (cat === "performance") {
    const warmLimit = clampWarmDesktopViews(settings.maxWarmDesktopViews ?? 6) ?? 6;
    const reclaim = clampIdleReclaimMins(settings.idleReclaimMins ?? 30) ?? 30;
    const policy =
      settings.memoryPressurePolicy === "auto" || settings.memoryPressurePolicy === "off"
        ? settings.memoryPressurePolicy
        : "critical_only";
    const policyNote = {
      critical_only:
        "仅紧急时回收（默认推荐）：常规系统内存预警不强降常驻上限，仅系统极端吃紧时收缩到当前账号以防卡死。",
      auto: "按压力自动收紧：系统警告时收紧到最多 3 个常驻网页、紧急时只留当前账号，更省内存。",
      off: "关闭自动回收：忽略系统内存压力，完全按上方常驻上限与闲置时长管理（内存占用较高时可能卡顿）。",
    }[policy];
    return `<div class="setGroup">${sRow(
      "后台保活",
      "切到其他账号或 Bot 后，保留后台账号网页的登录会话。",
      toggleBtn("keepAlive", settings.persistentKeepAliveEnabled !== false, "后台保活"),
    )}${sRow(
      "同出口防风控隔离（默认开启）",
      "同一平台且同一出口（含多个账号同时「跟随系统」）同时仅保留 1 个活跃网页；切到同出口其他账号时会自动关闭旧网页，以降低同 IP 多开触发风控的风险。关闭后同出口账号可同时常驻实现快速切换，风控风险由使用者自行承担。",
      toggleBtn("isolateSameProxy", settings.isolateSameProxyKeepAlive !== false, "同出口防风控隔离"),
    )}<div class="setRow perfRow"><div class="setRowMain"><b>同时常驻网页上限</b><small>允许在后台同时保持登录态的网页数量上限（1–24 个）。设得越高快速切换越少重载，内存占用也越高。</small></div><div class="setControl perfCtrl"><div class="prefChipRow">${[4, 6, 10, 16]
      .map((n) =>
        btn(`prefSet:warmLimit:${n}`, String(n), warmLimit === n ? "on" : "", `设为 ${n} 个常驻网页`),
      )
      .join("")}</div><div class="prefStepper">${btn(
      "prefSet:warmStep:-1",
      "−",
      "",
      "减少常驻上限",
    )}<input id="prefWarmLimitInput" class="prefNumInput" type="number" min="1" max="24" step="1" value="${warmLimit}" inputmode="numeric" aria-label="同时常驻网页上限"><span class="prefUnit">个</span>${btn(
      "prefSet:warmStep:1",
      "+",
      "",
      "增加常驻上限",
    )}</div></div></div><div class="setRow perfRow"><div class="setRowMain"><b>系统内存紧张时自动回收</b><small>${esc(
      policyNote,
    )}</small></div><div class="setControl perfCtrl"><div class="prefSeg">${[
      ["critical_only", "仅紧急时回收"],
      ["auto", "按压力自动收紧"],
      ["off", "关闭自动回收"],
    ]
      .map(([id, label]) => btn(`prefSet:pressure:${id}`, label, policy === id ? "on" : ""))
      .join("")}</div></div></div><div class="setRow perfRow"><div class="setRowMain"><b>闲置自动释放</b><small>账号闲置达到设定分钟数后释放网页内存，再次使用时重新加载；0 表示不自动回收（范围 0–180 分钟）。</small></div><div class="setControl perfCtrl"><div class="prefChipRow">${btn(
      "prefSet:reclaim:20",
      "20 分钟",
      reclaim === 20 ? "on" : "",
    )}${btn("prefSet:reclaim:60", "60 分钟", reclaim === 60 ? "on" : "")}${btn(
      "prefSet:reclaim:0",
      "不回收",
      reclaim === 0 ? "on" : "",
    )}</div><div class="prefStepper"><input id="prefIdleReclaimInput" class="prefNumInput" type="number" min="0" max="180" step="1" value="${reclaim}" inputmode="numeric" aria-label="闲置自动释放分钟数"><span class="prefUnit">分钟</span></div></div></div></div>`;
  }
  if (cat === "accounts") {
    const rows = accounts()
      .map((acc) => {
        const key = accountKey(acc);
        const risky = !isAuthenticated(acc) || Boolean(findAccountError(snap, acc));
        return `<div class="acctSetRow">${avatar(key, accountDot(snap, acc) || "ok")}<div class="grow"><strong>${esc(
          accountName(acc, snap),
        )}</strong><small class="${risky ? "warnText" : ""}">${esc(accountCode(acc, snap))} · ${esc(
          routeMatrixLabel(snap, acc),
        )}</small></div><div class="setControl">${btn(
          `inspect:${enc(key)}`,
          "管理",
          "border mini",
        )}</div></div>`;
      })
      .join("");
    return `<h1 class="setTitle">账号与网络</h1><p class="setDesc">每个账号拥有独立 Profile、Cookie 与线路配置。</p><div class="between" style="margin:10px 0 6px"><span class="sub">共 ${accounts().length} 个账号</span>${btn(
      "routes",
      ic("route") + "线路管理",
      "border mini",
    )}</div><div>${rows || '<p class="empty">尚未添加账号。</p>'}</div>`;
  }
  if (cat === "data") {
    return `<h1 class="setTitle">数据与备份</h1><div class="setGroup">${sRow(
      "加密备份",
      "导出账号、群聊、配置与 Cookie（口令加密）到下载目录。",
      btn("backupExport", ic("download") + "导出加密备份", "border"),
    )}${sRow(
      "导入备份",
      "读取 .maam 加密备份并合并到本机数据。",
      btn("backupImport", ic("download") + "导入加密备份", "border"),
    )}${sRow(
      "界面偏好",
      "仅包含主题、风景、快捷键等本地界面偏好，不含账号凭证、对话与群记忆。",
      btn("exportUiPrefs", ic("download") + "导出界面偏好", "border"),
    )}</div>`;
  }
  if (cat === "about") {
    return `<div class="aboutBox"><canvas class="aboutScene" id="aboutScene" aria-hidden="true"></canvas><div class="aboutMark" aria-hidden="true"><img src="/logos/multi-muse-logo.png" alt="multi-muse"></div><h2>multi-muse</h2><p>版本 ${esc(
      APP_VERSION,
    )}</p>${btn("help", ic("book") + "使用指南", "border mini")}</div>`;
  }
  const landing = uiPrefs.landing === "last" ? "last" : "account";
  return `<div class="setGroup">${sRow(
    "启动后打开",
    "本地界面偏好。",
    btn("prefSet:landing:account", "账号工作台", landing === "account" ? "on" : "") +
      btn("prefSet:landing:last", "上次的页面", landing === "last" ? "on" : ""),
  )}${sRow(
    "工作台发送消息",
    "本地界面偏好。",
    btn("prefSet:enterSend:enter", "Enter", uiPrefs.enterSend ? "on" : "") +
      btn("prefSet:enterSend:mod", "⌘ Enter", !uiPrefs.enterSend ? "on" : ""),
  )}</div><div class="setGroup"><div class="setGroupTitle">快捷键</div>${[
    ["打开设置", "⌘ ,"],
    ["快速搜索", "⌘ K"],
    ["输入时换行", "Shift Enter"],
    ["关闭面板", "Esc"],
  ]
    .map(([label, keyName]) => sRow(label, "", `<kbd class="badge muted">${keyName}</kbd>`))
    .join("")}</div>`;
}

let activePrefCategory = null;

function filterPrefs() {
  const snap = snapshot();
  const q = $("prefQuery").value.trim().toLowerCase();
  $("prefList").innerHTML =
    SET_CATS.map(([id, label, icon], i) => {
      const extra =
        id === "bots"
          ? accounts().map((acc) => `${accountName(acc, snap)} ${acc.providerId}`).join(" ")
          : id === "accounts"
            ? accounts().map((acc) => `${accountName(acc, snap)} ${accountCode(acc, snap)}`).join(" ")
            : id === "collab"
              ? groups().map((g) => g.name).join(" ")
              : "";
      if (!q.split(/\s+/).every((term) => `${label} ${prefKeywords[i]} ${extra}`.toLowerCase().includes(term))) {
        return "";
      }
      return `${
        !q && [2, 4, 8].includes(i) ? '<div class="prefLine"></div>' : ""
      }<button type="button" data-act="settingsCat:${id}" aria-current="${
        id === settingsCat ? "page" : "false"
      }" class="${id === settingsCat ? "on" : ""}">${ic(icon)}<span>${label}</span></button>`;
    }).join("") || '<p class="empty">没有匹配的设置</p>';
}

function renderSettings(reset = false) {
  if (!snapshot()) return;
  const prev = $("settingsBody").scrollTop;
  const focusAct = preferences.contains(document.activeElement)
    ? document.activeElement.dataset?.act
    : null;
  filterPrefs();
  const about = settingsCat === "about";
  $("prefTitle").textContent = SET_CATS.find((c) => c[0] === settingsCat)?.[1] || "设置";
  preferences.querySelector(".prefPane").classList.toggle("aboutPane", about);
  $("prefInner").innerHTML = settingsBodyHtml();
  $("settingsBody").scrollTop = reset ? 0 : prev;
  paintAbout();
  if (focusAct) {
    const el = [...preferences.querySelectorAll("[data-act]")].find(
      (node) => node.dataset.act === focusAct && node.getClientRects().length,
    );
    el?.focus({ preventScroll: true });
  }
}

function paintAbout() {
  const c = $("aboutScene");
  if (c && c.clientWidth && showArt) drawArtScene(c, 0, false, night);
}

function enterSettings() {
  if (!preferences.hidden || !$("shade").hidden) return;
  prefFocus = document.activeElement;
  preferences.hidden = false;
  if (innerWidth <= 760) $("app").classList.add("folded");
  $("prefQuery").value = "";
  preferences.classList.toggle("showCategories", compactPrefs());
  renderSettings(true);
  syncInert();
  scheduleNativeSync();
  preferences.querySelector("[aria-current=page]")?.focus({ preventScroll: true });
}

function exitSettings() {
  if (preferences.hidden) return;
  preferences.hidden = true;
  $("prefInner").replaceChildren();
  const prev = prefFocus;
  prefFocus = null;
  syncInert();
  scheduleNativeSync();
  render(false);
  const focus =
    prev?.isConnected && prev.getClientRects().length
      ? prev
      : document.querySelector(
          innerWidth <= 760 || $("app").classList.contains("folded")
            ? "#head [data-act=fold]"
            : "#side [data-act=settings]",
        );
  focus?.focus({ preventScroll: true });
}

// ---------- command handlers ----------

function markSwitching(key, epoch) {
  switchingKey = key;
  switchingEpoch = epoch;
}

function clearSwitching(key, epoch) {
  if (switchingKey === key && switchingEpoch === epoch) {
    switchingKey = null;
    switchingEpoch = 0;
  }
}

function clearStaleSwitching(epoch) {
  if (switchingKey && switchingEpoch < epoch) {
    switchingKey = null;
    switchingEpoch = 0;
  }
}

function accountSwitchState(snap, key) {
  const activeMatches = Boolean(
    snap?.activeAccount && keyString(snap.activeAccount) === key && !snap.switchingAccount,
  );
  const loadingMatches = Boolean(
    snap?.switchingAccount && keyString(snap.switchingAccount) === key,
  );
  return { activeMatches, loadingMatches, accepted: activeMatches || loadingMatches };
}

function directScreenFor(acc) {
  const chat = directChatFor(snapshot(), acc.providerId, acc.uuid);
  return chat && (chat.messages || []).length ? "botChat" : "botHome";
}

async function openAccount(keyValue, opts = {}) {
  const acc = accountByKey(keyValue);
  if (!acc) {
    toast("未找到对应的账号");
    return;
  }
  const key = accountKey(acc);
  const epoch = ++stageEpoch;
  clearStaleSwitching(epoch);
  cstate.selection.accountKey = key;
  cstate.selection.botKey = key;
  switchingError = "";
  switchingErrorKey = "";
  const nativeStage = usesNativeDirectStage(acc);
  screen = nativeStage ? directScreenFor(acc) : "accountWeb";
  if (!opts.initial) {
    closeSheet();
    if (!preferences.hidden) exitSettings();
  }
  const snap = snapshot();
  const switchState = accountSwitchState(snap, key);
  const mustSwitch =
    (Boolean(opts.initial) && !switchState.loadingMatches) ||
    !switchState.accepted ||
    controller.isSwitchInFlight();
  if (!mustSwitch) {
    if (switchingKey === key) {
      switchingKey = null;
      switchingEpoch = 0;
    }
    render(true);
    await syncNativeNow();
    return;
  }
  markSwitching(key, epoch);
  render(true);
  await syncNativeNow();
  if (epoch !== stageEpoch) {
    clearSwitching(key, epoch);
    scheduleNativeSync();
    return;
  }
  const result = await controller.switchAccount(key);
  if (epoch !== stageEpoch) {
    clearSwitching(key, epoch);
    scheduleNativeSync();
    return;
  }
  clearSwitching(key, epoch);
  if (
    currentAccountKey() !== key ||
    !["accountWeb", "botHome", "botChat"].includes(screen)
  ) {
    scheduleNativeSync();
    return;
  }
  if (!result.ok) {
    switchingError = result.error || "切换账号失败";
    switchingErrorKey = key;
    toast(`切换失败：${shortError(switchingError)}`);
  } else {
    const fresh = accountByKey(key) || acc;
    if (usesNativeDirectStage(fresh)) {
      screen = directScreenFor(fresh);
      cstate.selection.botKey = key;
    } else {
      screen = "accountWeb";
    }
  }
  render(true);
  await syncNativeNow();
}

async function enterDirectChat(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) {
    toast("未找到对应的账号");
    return;
  }
  if (!supportsDirectChat(acc.providerId)) {
    toast("该账号仅支持原版网页");
    return;
  }
  if (!isAuthenticated(acc)) {
    toast("请先登录该账号");
    return;
  }
  await openAccount(accountKey(acc));
}

async function openGroup(groupId) {
  stageEpoch += 1;
  switchingKey = null;
  switchingEpoch = 0;
  cstate.selection.groupId = groupId;
  screen = "group";
  closeSheet();
  render(true);
  await syncNativeNow();
  const result = await controller.selectGroup(groupId);
  if (!result.ok) toast(`切换群聊失败：${shortError(result.error)}`);
  render(true);
  await syncNativeNow();
}

function openBot(keyValue) {
  void enterDirectChat(keyValue);
}

async function sendCurrent() {
  if (screen === "group") {
    const group = currentGroup();
    if (!group) return;
    const roomKey = `group:${group.id}`;
    const text = String(drafts[roomKey] || "").trim();
    if (!text) {
      toast("先输入一条消息");
      return;
    }
    if (/^\s*@/.test(text)) {
      toast("请用「@ 成员」选择接收者，无需手写 @");
      return;
    }
    sendErrorByRoom[roomKey] = "";
    const result = await controller.sendGroup(group.id, text, groupTargets[group.id] || null);
    if (result.ok) {
      drafts[roomKey] = "";
      saveDrafts();
      render(true);
    } else {
      sendErrorByRoom[roomKey] = result.error || "发送失败";
      render(true);
      toast(`发送失败：${shortError(result.error)}`);
    }
    return;
  }
  if (screen === "botHome" || screen === "botChat") {
    const acc = currentBotAccount();
    if (!acc) return;
    const roomKey = `direct:${accountKey(acc)}`;
    const text = String(drafts[roomKey] || "").trim();
    if (!text) {
      toast("先输入一条消息");
      return;
    }
    sendErrorByRoom[roomKey] = "";
    if (screen === "botHome") screen = "botChat";
    render(true);
    const result = await controller.sendDirect(acc.providerId, acc.uuid, text);
    if (result.ok) {
      drafts[roomKey] = "";
      saveDrafts();
      render(true);
    } else {
      sendErrorByRoom[roomKey] = result.error || "发送失败";
      render(true);
      toast(`发送失败：${shortError(result.error)}`);
    }
  }
}

async function stopDirectReply() {
  const acc = currentBotAccount();
  if (!acc) return;
  const chat = directChatFor(snapshot(), acc.providerId, acc.uuid);
  const pending = pendingDirectMessage(chat);
  if (!pending) return;
  const result = await controller.cancelDirect(acc.providerId, acc.uuid, pending.id);
  if (!result.ok) toast(`停止失败：${shortError(result.error)}`);
  render(true);
}

async function copyMessageById(msgId) {
  let text = "";
  if (screen === "group") {
    const group = currentGroup();
    text = (group?.messages || []).find((m) => m.id === msgId)?.content || "";
  } else {
    const acc = currentBotAccount();
    const chat = acc ? directChatFor(snapshot(), acc.providerId, acc.uuid) : null;
    text = (chat?.messages || []).find((m) => m.id === msgId)?.content || "";
  }
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("已复制回复");
  } catch {
    toast("请手动选中回复内容复制");
  }
}

function windowControl(action) {
  void invoke("window_control", { action }).catch((err) => toast(String(err)));
}

async function refreshSettings() {
  renderSettings(false);
}

async function applyWarmDesktopViews(raw) {
  const next = clampWarmDesktopViews(raw);
  if (next === null) {
    toast("常驻网页上限请输入 1–24 的整数");
    renderSettings();
    return false;
  }
  const result = await controller.updateSettings({ maxWarmDesktopViews: next });
  if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
  renderSettings();
  return result.ok;
}

async function applyIdleReclaimMins(raw) {
  const next = clampIdleReclaimMins(raw);
  if (next === null) {
    toast("闲置释放分钟数请输入 0–180 的整数");
    renderSettings();
    return false;
  }
  const result = await controller.updateSettings({ idleReclaimMins: next });
  if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
  renderSettings();
  return result.ok;
}

function openSettingsCategory(cat) {
  if (SET_CATS.some((c) => c[0] === cat)) settingsCat = cat;
  closeSheet();
  $("prefQuery").value = "";
  preferences.classList.remove("showCategories");
  if (preferences.hidden) {
    enterSettings();
    preferences.classList.remove("showCategories");
    renderSettings(true);
  } else {
    renderSettings(true);
  }
  const focusSelector = compactPrefs()
    ? ".prefTop [data-act=categories]"
    : "[aria-current=page]";
  preferences.querySelector(focusSelector)?.focus({ preventScroll: true });
}

async function actionSettingsPref(cmd) {
  const parts = cmd.split(":");
  const key = parts[1];
  const value = parts[2] ?? "";
  if (key === "theme") {
    night = value === "dark";
    uiPrefs.theme = value;
    saveUiPrefs();
    applyThemeClass();
    if (snapshot()) {
      const result = await controller.setTheme(value);
      if (!result.ok) toast(`主题同步失败：${shortError(result.error)}`);
    }
    renderSettings();
    sidebar();
    draw();
    return;
  }
  if (key === "landing") {
    uiPrefs.landing = value === "last" ? "last" : "account";
    saveUiPrefs();
    renderSettings();
    return;
  }
  if (key === "enterSend") {
    uiPrefs.enterSend = value === "enter";
    saveUiPrefs();
    renderSettings();
    return;
  }
  if (key === "sound") {
    const current = snapshot()?.settings || {};
    const overrides =
      value === "off"
        ? { replySoundEnabled: false }
        : { replySoundEnabled: true, replySoundPreset: value };
    const result = await controller.updateSettings(overrides);
    if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
    renderSettings();
    return;
  }
  if (key === "reclaim") {
    await applyIdleReclaimMins(value);
    return;
  }
  if (key === "warmLimit") {
    await applyWarmDesktopViews(value);
    return;
  }
  if (key === "warmStep") {
    const current = snapshot()?.settings || {};
    const currentValue = clampWarmDesktopViews(current.maxWarmDesktopViews ?? 6) ?? 6;
    await applyWarmDesktopViews(currentValue + (Number(value) || 0));
    return;
  }
  if (key === "pressure") {
    const policy = ["critical_only", "auto", "off"].includes(value) ? value : "critical_only";
    const result = await controller.updateSettings({ memoryPressurePolicy: policy });
    if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
    renderSettings();
    return;
  }
}

async function actionPrefToggle(key) {
  if (key === "art") {
    showArt = !showArt;
    uiPrefs.showArt = showArt;
    saveUiPrefs();
    draw();
    renderSettings();
    return;
  }
  if (key === "motion") {
    uiPrefs.reduceMotion = !uiPrefs.reduceMotion;
    saveUiPrefs();
    applyThemeClass();
    renderSettings();
    return;
  }
  if (key === "notify") {
    const current = snapshot()?.settings || {};
    const result = await controller.updateSettings({
      replyNotificationEnabled: !(current.replyNotificationEnabled !== false),
    });
    if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
    renderSettings();
    return;
  }
  if (key === "keepAlive") {
    const current = snapshot()?.settings || {};
    const result = await controller.updateSettings({
      persistentKeepAliveEnabled: !(current.persistentKeepAliveEnabled !== false),
    });
    if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
    renderSettings();
    return;
  }
  if (key === "isolateSameProxy") {
    const current = snapshot()?.settings || {};
    const result = await controller.updateSettings({
      isolateSameProxyKeepAlive: !(current.isolateSameProxyKeepAlive !== false),
    });
    if (!result.ok) toast(`保存失败：${shortError(result.error)}`);
    renderSettings();
    return;
  }
}

function exportUiPrefs() {
  try {
    const data = JSON.stringify(
      {
        theme: night ? "dark" : "light",
        showArt,
        reduceMotion: Boolean(uiPrefs.reduceMotion),
        landing: uiPrefs.landing,
        enterSend: uiPrefs.enterSend,
        artOverrides: uiPrefs.artOverrides,
      },
      null,
      2,
    );
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "multi-muse-ui-preferences.json";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
    toast("已导出界面偏好");
  } catch {
    toast("导出未完成");
  }
}

// ---------- route management handlers ----------

function syncPoolDraftFromDom() {
  const draft = routeUi.poolSheet;
  if (!draft) return null;
  if ($("poolNameInput")) draft.name = $("poolNameInput").value;
  if ($("poolSubUrlInput")) draft.subUrl = $("poolSubUrlInput").value;
  if ($("poolNodeFilterInput")) draft.nodeFilter = $("poolNodeFilterInput").value;
  if ($("poolProxiesInput")) draft.proxiesText = $("poolProxiesInput").value;
  if ($("poolTimezoneInput")) draft.timezone = $("poolTimezoneInput").value;
  if ($("poolBypassTun")) draft.bypassTun = $("poolBypassTun").checked;
  if ($("poolDynamicRotating")) draft.dynamicRotating = $("poolDynamicRotating").checked;
  if ($("poolIpv6")) draft.ipv6Enabled = $("poolIpv6").checked;
  return draft;
}

function renderProxyPoolSheet() {
  const draft = routeUi.poolSheet;
  const snap = snapshot();
  if (!draft || !snap) return;
  const active = document.activeElement;
  const focusId = active?.id || "";
  const selection =
    active && typeof active.selectionStart === "number"
      ? [active.selectionStart, active.selectionEnd]
      : null;
  const meta = poolSheetMeta(draft);
  sheetError = draft.error || "";
  openSheet = "proxyPool";
  sheet(meta.title, meta.sub, poolSheetBodyHtml(draft, snap, routeHelpers()), true);
  $("sheet")?.classList.add("poolWide");
  if (focusId && $(focusId)) {
    const el = $(focusId);
    el.focus({ preventScroll: true });
    if (selection && typeof el.setSelectionRange === "function") {
      try {
        el.setSelectionRange(selection[0], selection[1]);
      } catch {
        // ignore
      }
    }
  }
}

function openPoolSheetNew(overrides = {}) {
  routeUi.poolSheet = newPoolDraft(snapshot(), overrides);
  sheetError = "";
  openSheet = "proxyPool";
  renderProxyPoolSheet();
}

function openPoolSheetEdit(poolId) {
  const pool = findPool(poolId);
  if (!pool) {
    toast("未找到对应的代理池");
    return;
  }
  const draft = poolDraftFromPool(pool, snapshot());
  for (const [key, entry] of Object.entries(routeUi.nodeLatency || {})) {
    if (key.startsWith(`${pool.id}:`)) draft.testMap[key.slice(pool.id.length + 1)] = entry;
  }
  routeUi.poolSheet = draft;
  sheetError = "";
  openSheet = "proxyPool";
  renderProxyPoolSheet();
}

function renderRelaySheet() {
  const draft = routeUi.relaySheet;
  const snap = snapshot();
  if (!draft || !snap) return;
  const meta = relaySheetMeta();
  sheetError = draft.error || "";
  openSheet = "relayProxy";
  sheet(meta.title, meta.sub, relaySheetBodyHtml(draft, snap, routeHelpers()), true);
}

function openRelaySheet() {
  const cfg = snapshot()?.settings?.relayProxy || {};
  routeUi.relaySheet = {
    enabled: Boolean(cfg.enabled),
    poolId: cfg.poolId || "",
    nodeId: cfg.nodeId || "",
    manualUrl: cfg.manualUrl || "",
    bypassTun: cfg.bypassTun !== false,
    busy: false,
    error: "",
  };
  sheetError = "";
  openSheet = "relayProxy";
  renderRelaySheet();
}

function syncRelayDraftFromDom() {
  const draft = routeUi.relaySheet;
  if (!draft) return null;
  if ($("relayEnabled")) draft.enabled = $("relayEnabled").checked;
  if ($("relayPoolSelect")) draft.poolId = $("relayPoolSelect").value;
  if ($("relayNodeSelect")) draft.nodeId = $("relayNodeSelect").value;
  if ($("relayManualUrl")) draft.manualUrl = $("relayManualUrl").value;
  if ($("relayBypassTun")) draft.bypassTun = $("relayBypassTun").checked;
  return draft;
}

function findPool(poolId) {
  return (snapshot()?.proxyPools || []).find((pool) => pool.id === poolId) || null;
}

function setRouteMsg(ok, text) {
  routeUi.subMsg = text ? { ok, text } : null;
}

async function persistPool(pool, overrides = {}) {
  const saved = await controller.saveProxyPool(
    poolSaveInputFromPool(pool, snapshot(), overrides),
  );
  if (!saved.ok) {
    toast(`保存失败：${shortError(saved.error)}`);
    render(false);
    return false;
  }
  render(false);
  return true;
}

async function handleRouteSubImport() {
  if (routeUi.subBusy) return;
  routeUi.subUrl = $("routeSubUrl")?.value ?? routeUi.subUrl;
  routeUi.subName = $("routeSubName")?.value ?? routeUi.subName;
  const source = routeUi.subUrl.trim();
  if (!source) {
    setRouteMsg(false, "请输入 Clash 订阅链接或节点内容");
    render(false);
    return;
  }
  routeUi.subBusy = true;
  routeUi.subMsg = null;
  render(false);
  const res = await controller.fetchSubscriptionNodes(source);
  if (!res.ok || !res.nodes.length) {
    routeUi.subBusy = false;
    setRouteMsg(false, res.error || "未能从该链接解析出可用节点");
    render(false);
    return;
  }
  let autoName = routeUi.subName.trim();
  if (!autoName) {
    try {
      const host = new URL(source).hostname;
      autoName = host ? `Clash · ${host}` : "";
    } catch {
      autoName = "";
    }
    if (!autoName) autoName = `Clash 订阅池 ${(snapshot()?.proxyPools || []).length + 1}`;
  }
  const subUrl = /^https?:\/\//i.test(source) ? source : "";
  const existing =
    (snapshot()?.proxyPools || []).find(
      (pool) =>
        (subUrl && String(pool.subscriptionUrl || "").trim() === subUrl) ||
        String(pool.name || "").trim() === autoName.trim(),
    ) || null;
  const nodes = mergeSubscriptionNodes(
    existing?.subscriptionNodes,
    res.nodes,
    (node) => !node.unsupported,
  );
  const boundKeys = existing
    ? accounts()
        .filter((acc) => acc.proxyPoolId === existing.id)
        .map((acc) => accountKey(acc))
    : [];
  const saved = await controller.saveProxyPool({
    id: existing ? existing.id : null,
    name: autoName,
    rawProxies: existing ? existing.proxies || [] : [],
    timezone: existing?.timezone || "",
    accountKeys: boundKeys,
    subscriptionUrl: subUrl || existing?.subscriptionUrl || "",
    nodeFilter: existing?.nodeFilter || "",
    subscriptionNodes: nodes,
    bypassTun: existing?.bypassTun !== false,
    dynamicRotating: Boolean(existing?.dynamicRotating),
    ipv6Enabled: Boolean(existing?.ipv6Enabled),
  });
  routeUi.subBusy = false;
  if (!saved.ok) {
    setRouteMsg(false, saved.error || "保存代理池失败");
    render(false);
    return;
  }
  routeUi.subUrl = "";
  routeUi.subName = "";
  setRouteMsg(true, `已导入 ${res.nodes.length} 个节点到「${autoName}」`);
  render(false);
  if (routeUi.subMsg) toast(routeUi.subMsg.text);
}

async function handleRouteClashScan() {
  if (routeUi.clashDiscovering) return;
  routeUi.clashControllerUrl = $("routeClashCtrlUrl")?.value ?? routeUi.clashControllerUrl;
  routeUi.clashSecret = $("routeClashSecret")?.value ?? routeUi.clashSecret;
  routeUi.clashDiscovering = true;
  routeUi.clashError = "";
  routeUi.subMsg = null;
  render(false);
  const res = await controller.discoverLocalClashSources(
    routeUi.clashControllerUrl,
    routeUi.clashSecret,
  );
  routeUi.clashDiscovering = false;
  if (!res.ok) {
    routeUi.clashError = res.error || "检测本地 Clash 失败";
    render(false);
    return;
  }
  routeUi.clashDiscovery = res.result || { profiles: [], controller: null, scannedPaths: 0 };
  if (
    routeUi.clashDiscovery.controller?.controllerUrl &&
    !routeUi.clashControllerUrl.trim()
  ) {
    routeUi.clashControllerUrl = routeUi.clashDiscovery.controller.controllerUrl;
  }
  render(false);
}

async function handleRouteClashImport(pathValue) {
  if (routeUi.clashImportingPath || routeUi.subBusy) return;
  const path = String(pathValue || "").trim();
  if (!path) return;
  const profile = (routeUi.clashDiscovery?.profiles || []).find((item) => item.path === path);
  const profileName = profile?.name || "本地配置";
  routeUi.clashImportingPath = path;
  routeUi.clashError = "";
  routeUi.subMsg = null;
  render(false);
  const res = await controller.importLocalClashFile(path);
  if (!res.ok || !res.nodes.length) {
    routeUi.clashImportingPath = null;
    routeUi.clashError = res.error || "该 Clash 配置文件中未包含可导入节点";
    render(false);
    return;
  }
  const poolName = localClashPoolName(profileName);
  const existing = localClashExistingPool(snapshot(), profileName);
  const nodes = mergeSubscriptionNodes(
    existing?.subscriptionNodes,
    res.nodes,
    (node) => !node.unsupported,
  );
  const boundKeys = existing
    ? accounts()
        .filter((acc) => acc.proxyPoolId === existing.id)
        .map((acc) => accountKey(acc))
    : [];
  const saved = await controller.saveProxyPool({
    id: existing ? existing.id : null,
    name: poolName,
    rawProxies: existing ? existing.proxies || [] : [],
    timezone: existing?.timezone || "",
    accountKeys: boundKeys,
    subscriptionUrl: existing?.subscriptionUrl || "",
    nodeFilter: existing?.nodeFilter || "",
    subscriptionNodes: nodes,
    bypassTun: existing?.bypassTun !== false,
    dynamicRotating: Boolean(existing?.dynamicRotating),
    ipv6Enabled: Boolean(existing?.ipv6Enabled),
  });
  routeUi.clashImportingPath = null;
  if (!saved.ok) {
    routeUi.clashError = saved.error || "保存代理池失败";
    render(false);
    return;
  }
  setRouteMsg(
    true,
    existing
      ? `已用本地 Clash「${profileName}」覆盖更新「${poolName}」：${res.nodes.length} 个节点，绑定账号保留，固定节点按名称自动重映射`
      : `已从本地 Clash「${profileName}」导入 ${res.nodes.length} 个节点到「${poolName}」`,
  );
  render(false);
  if (routeUi.subMsg) toast(routeUi.subMsg.text);
}

async function handleRouteClashAddPort() {
  if (routeUi.subBusy) return;
  const proxyUrl = routeUi.clashDiscovery?.controller?.proxyUrl;
  if (!proxyUrl) return;
  routeUi.subBusy = true;
  routeUi.clashError = "";
  routeUi.subMsg = null;
  render(false);
  const poolName = `本机 Clash (${proxyUrl})`;
  const existing =
    (snapshot()?.proxyPools || []).find(
      (pool) => pool.name === poolName || (pool.proxies || []).includes(proxyUrl),
    ) || null;
  const mergedProxies = existing
    ? Array.from(new Set([...(existing.proxies || []), proxyUrl]))
    : [proxyUrl];
  const boundKeys = existing
    ? accounts()
        .filter((acc) => acc.proxyPoolId === existing.id)
        .map((acc) => accountKey(acc))
    : [];
  const saved = await controller.saveProxyPool({
    id: existing ? existing.id : null,
    name: existing ? existing.name : poolName,
    rawProxies: mergedProxies,
    timezone: existing?.timezone || "",
    accountKeys: boundKeys,
    subscriptionUrl: existing?.subscriptionUrl || "",
    nodeFilter: existing?.nodeFilter || "",
    subscriptionNodes: existing?.subscriptionNodes || null,
    bypassTun: false,
    dynamicRotating: Boolean(existing?.dynamicRotating),
    ipv6Enabled: Boolean(existing?.ipv6Enabled),
  });
  routeUi.subBusy = false;
  if (!saved.ok) {
    routeUi.clashError = saved.error || "添加失败";
    render(false);
    return;
  }
  setRouteMsg(true, `已添加本机 Clash 入口 ${proxyUrl} 到代理池`);
  render(false);
  if (routeUi.subMsg) toast(routeUi.subMsg.text);
}

async function handleRouteClashGroupSelect(groupName, proxyName) {
  const ctrl = routeUi.clashDiscovery?.controller;
  if (!ctrl || !groupName || !proxyName || routeUi.clashSwitchingGroup) return;
  routeUi.clashSwitchingGroup = groupName;
  routeUi.clashError = "";
  routeUi.subMsg = null;
  render(false);
  const res = await controller.selectClashControllerProxy({
    controllerUrl: ctrl.controllerUrl,
    secret: routeUi.clashSecret.trim() || ctrl.secret || "",
    groupName,
    proxyName,
  });
  routeUi.clashSwitchingGroup = null;
  if (!res.ok) {
    routeUi.clashError = res.error || "切换 Clash 节点失败";
    render(false);
    return;
  }
  if (routeUi.clashDiscovery) {
    routeUi.clashDiscovery = { ...routeUi.clashDiscovery, controller: res.controller };
  }
  setRouteMsg(true, `Clash「${groupName}」已切换为 ${proxyName}`);
  render(false);
}

async function handlePoolTest(poolId) {
  if (routeUi.testingPoolIds[poolId]) return;
  const pool = findPool(poolId);
  if (!pool) return;
  routeUi.testingPoolIds[poolId] = true;
  routeUi.subMsg = null;
  render(false);
  const res = await controller.testProxyPool(pool);
  delete routeUi.testingPoolIds[poolId];
  if (!res.ok) {
    setRouteMsg(false, `测速失败：${res.error || "未知错误"}`);
    render(false);
    if (routeUi.subMsg) toast(routeUi.subMsg.text);
    return;
  }
  recordNodeLatencies(routeUi.nodeLatency, pool.id, res.results);
  const okCount = res.results.filter((row) => row.ok && !row.targetBlocked).length;
  setRouteMsg(true, `测速完成：${okCount}/${res.results.length} 个节点可用`);
  render(false);
  if (routeUi.subMsg) toast(routeUi.subMsg.text);
}

async function handlePoolRefresh(poolId) {
  if (routeUi.refreshingPoolIds[poolId]) return;
  const pool = findPool(poolId);
  if (!pool?.subscriptionUrl) return;
  routeUi.refreshingPoolIds[poolId] = true;
  routeUi.subMsg = null;
  render(false);
  const res = await controller.fetchSubscriptionNodes(pool.subscriptionUrl);
  if (!res.ok || !res.nodes.length) {
    delete routeUi.refreshingPoolIds[poolId];
    setRouteMsg(false, res.error || "订阅刷新未返回有效节点");
    render(false);
    return;
  }
  const merged = mergeSubscriptionNodes(
    pool.subscriptionNodes,
    res.nodes,
    (node) => !node.unsupported,
  );
  const saved = await controller.saveProxyPool(
    poolSaveInputFromPool(pool, snapshot(), { subscriptionNodes: merged }),
  );
  delete routeUi.refreshingPoolIds[poolId];
  if (!saved.ok) {
    setRouteMsg(false, saved.error || "保存失败");
    render(false);
    return;
  }
  setRouteMsg(true, `已刷新「${pool.name}」，共 ${res.nodes.length} 个节点`);
  render(false);
  if (routeUi.subMsg) toast(routeUi.subMsg.text);
}

async function handlePoolToggle(poolId, field) {
  const pool = findPool(poolId);
  if (!pool) return;
  let overrides = null;
  if (field === "ipv6") overrides = { ipv6Enabled: !pool.ipv6Enabled };
  else if (field === "bypassTun") overrides = { bypassTun: pool.bypassTun === false };
  else if (field === "dynamic") overrides = { dynamicRotating: !pool.dynamicRotating };
  if (!overrides) return;
  await persistPool(pool, overrides);
}

async function handlePoolKeepUsable(poolId) {
  const pool = findPool(poolId);
  if (!pool) return;
  const lookup = (key) => nodeLatencyFor(routeUi.nodeLatency, pool.id, key);
  const hasAny = poolNodeEntries(pool).some((entry) => Boolean(lookup(entry.key)));
  if (!hasAny) {
    toast("请先测速，再筛选可用节点");
    return;
  }
  const kept = keepUsablePool(pool, lookup);
  const activeSub = (kept.subscriptionNodes || []).some(
    (node) => node.enabled && !node.unsupported,
  );
  if (!kept.proxies.length && !activeSub) {
    toast("没有测速可用的节点可保留");
    return;
  }
  const ok = await persistPool(pool, {
    rawProxies: kept.proxies,
    subscriptionNodes: kept.subscriptionNodes,
  });
  if (ok) toast("已仅保留可用节点并保存");
}

async function handlePoolSortLatency(poolId) {
  const pool = findPool(poolId);
  if (!pool) return;
  const lookup = (key) => nodeLatencyFor(routeUi.nodeLatency, pool.id, key);
  const sorted = sortPoolByLatency(pool, lookup);
  const ok = await persistPool(pool, {
    rawProxies: sorted.proxies,
    subscriptionNodes: sorted.subscriptionNodes,
  });
  if (ok) toast("已按延迟排序并保存");
}

function togglePoolExpand(poolId) {
  routeUi.expandedPools[poolId] = !routeUi.expandedPools[poolId];
  render(false);
}

function setBindingDraft(poolId, keys) {
  const map = {};
  for (const key of keys) map[key] = true;
  routeUi.bindingDrafts[poolId] = map;
}

function toggleBindingEditor(poolId) {
  if (routeUi.bindingPoolId === poolId) {
    routeUi.bindingPoolId = null;
    render(false);
    return;
  }
  const pool = findPool(poolId);
  if (!pool) return;
  routeUi.bindingPoolId = poolId;
  setBindingDraft(
    poolId,
    accounts()
      .filter((acc) => acc.proxyPoolId === poolId)
      .map((acc) => accountKey(acc)),
  );
  render(false);
}

function handlePoolBindQuick(poolId, mode) {
  if (!findPool(poolId)) return;
  if (mode === "all") {
    setBindingDraft(poolId, accounts().map((acc) => accountKey(acc)));
  } else if (mode === "unassigned") {
    setBindingDraft(
      poolId,
      accounts()
        .filter((acc) => !acc.proxyPoolId && !acc.proxyUrl)
        .map((acc) => accountKey(acc)),
    );
  } else {
    setBindingDraft(poolId, []);
  }
  render(false);
}

async function handlePoolSaveBinding(poolId) {
  const pool = findPool(poolId);
  if (!pool) return;
  const draft = routeUi.bindingDrafts[poolId] || {};
  const keys = Object.keys(draft).filter((key) => draft[key]);
  const ok = await persistPool(pool, { accountKeys: keys });
  if (ok) {
    routeUi.bindingPoolId = null;
    render(false);
    toast("已更新绑定账号");
  }
}

async function handleRotateSession(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) return;
  const key = accountKey(acc);
  if (routeUi.rotatingKeys[key]) return;
  routeUi.rotatingKeys[key] = true;
  render(false);
  const res = await controller.rotateAccountProxySession(acc);
  delete routeUi.rotatingKeys[key];
  if (!res.ok) {
    toast(`换 IP 失败：${shortError(res.error)}`);
    render(false);
    return;
  }
  toast("已刷新代理会话 IP");
  render(false);
}

async function handleRouteTestAccount(keyValue) {
  const acc = accountByKey(keyValue);
  if (!acc) return;
  const key = accountKey(acc);
  if (routeUi.testingRouteKeys[key]) return;
  routeUi.testingRouteKeys[key] = true;
  render(false);
  const res = await controller.testSavedAccountRoute(acc);
  delete routeUi.testingRouteKeys[key];
  routeUi.routeTestResults[key] = res;
  render(false);
}

async function handlePoolSubFetch() {
  const draft = syncPoolDraftFromDom();
  if (!draft || draft.fetching || draft.busy || draft.testing) return;
  const source = draft.subUrl.trim();
  if (!source) {
    draft.subError = "请先输入订阅链接或分享节点内容";
    renderProxyPoolSheet();
    return;
  }
  draft.fetching = true;
  draft.subError = "";
  draft.error = "";
  renderProxyPoolSheet();
  const res = await controller.fetchSubscriptionNodes(source);
  draft.fetching = false;
  if (!res.ok) {
    draft.subError = res.error || "拉取订阅失败";
    renderProxyPoolSheet();
    return;
  }
  if (!res.nodes.length) {
    draft.subError = "未能从该链接解析出可用节点";
    renderProxyPoolSheet();
    return;
  }
  const terms = parseNodeFilterTerms(draft.nodeFilter);
  draft.subNodes = mergeSubscriptionNodes(draft.subNodes, res.nodes, (node, idx) => {
    if (node.unsupported) return false;
    return terms.length
      ? terms.some((term) => String(node.name || "").toLowerCase().includes(term))
      : idx < 40;
  });
  const ids = new Set(draft.subNodes.map((node) => node.id));
  for (const key of Object.keys(draft.testMap || {})) {
    if (!key.startsWith("manual:") && !ids.has(key)) delete draft.testMap[key];
  }
  renderProxyPoolSheet();
}

async function handlePoolDraftTest() {
  const draft = syncPoolDraftFromDom();
  if (!draft || draft.testing || draft.busy) return;
  const rawProxies = normalizeProxyLines(draft.proxiesText);
  const subNodes = (draft.subNodes || []).filter(
    (node) => node && node.enabled && !node.unsupported,
  );
  if (!rawProxies.length && !subNodes.length) {
    draft.error = "请先添加或勾选至少 1 个节点再测速";
    renderProxyPoolSheet();
    return;
  }
  draft.testing = true;
  draft.error = "";
  renderProxyPoolSheet();
  const res = await controller.testProxyPool({
    id: draft.id || "__draft__",
    proxies: rawProxies,
    subscriptionNodes: subNodes,
    bypassTun: draft.bypassTun !== false,
  });
  draft.testing = false;
  if (!res.ok) {
    draft.error = `测速失败：${res.error || "未知错误"}`;
    renderProxyPoolSheet();
    return;
  }
  draft.testMap = { ...(draft.testMap || {}), ...poolTestResultMap(res.results) };
  if (draft.id) recordNodeLatencies(routeUi.nodeLatency, draft.id, res.results);
  const okCount = res.results.filter((row) => row.ok && !row.targetBlocked).length;
  renderProxyPoolSheet();
  toast(`测速完成：${okCount}/${res.results.length} 个节点可用`);
}

function handlePoolSubBulk(mode) {
  const draft = syncPoolDraftFromDom();
  if (!draft) return;
  const terms = parseNodeFilterTerms(draft.nodeFilter);
  if (mode === "matched") {
    draft.subNodes = (draft.subNodes || []).map((node) => ({
      ...node,
      enabled:
        !node.unsupported &&
        (terms.length === 0 ||
          terms.some((term) => String(node.name || "").toLowerCase().includes(term))),
    }));
  } else if (mode === "all") {
    draft.subNodes = (draft.subNodes || []).map((node) => ({
      ...node,
      enabled: !node.unsupported,
    }));
  } else if (mode === "clear") {
    draft.subNodes = (draft.subNodes || []).map((node) => ({ ...node, enabled: false }));
  } else if (mode === "keepUsable") {
    const map = draft.testMap || {};
    draft.subNodes = (draft.subNodes || []).map((node) => ({
      ...node,
      enabled: !node.unsupported && isUsableLatency(map[node.id]),
    }));
  } else if (mode === "sort") {
    const map = draft.testMap || {};
    const sorted = sortPoolByLatency(
      { proxies: [], subscriptionNodes: draft.subNodes || [] },
      (key) => map[key],
    );
    draft.subNodes = sorted.subscriptionNodes;
  }
  renderProxyPoolSheet();
}

async function handlePoolDraftSave() {
  const draft = syncPoolDraftFromDom();
  if (!draft || draft.busy) return;
  if (!draft.name.trim()) {
    draft.error = "请填写代理池名称";
    renderProxyPoolSheet();
    return;
  }
  const rawProxies = normalizeProxyLines(draft.proxiesText);
  const subscriptionNodes = (draft.subNodes || []).length
    ? draft.subNodes.map((node) => ({
        ...node,
        enabled: Boolean(node && node.enabled) && !node.unsupported,
      }))
    : null;
  const activeSub = Boolean(
    subscriptionNodes &&
      subscriptionNodes.some((node) => node && node.enabled && !node.unsupported),
  );
  if (!rawProxies.length && !activeSub) {
    draft.error = "请至少输入一条有效代理地址，或拉取并勾选至少 1 个订阅节点";
    renderProxyPoolSheet();
    return;
  }
  draft.busy = true;
  draft.error = "";
  renderProxyPoolSheet();
  const isEdit = Boolean(draft.id);
  const accountKeys = Object.keys(draft.accountKeys || {}).filter((key) => draft.accountKeys[key]);
  const saved = await controller.saveProxyPool({
    id: draft.id || null,
    name: draft.name.trim(),
    rawProxies,
    timezone: draft.timezone.trim(),
    accountKeys,
    subscriptionUrl: draft.subUrl.trim(),
    nodeFilter: draft.nodeFilter.trim(),
    subscriptionNodes,
    bypassTun: draft.bypassTun !== false,
    dynamicRotating: Boolean(draft.dynamicRotating),
    ipv6Enabled: Boolean(draft.ipv6Enabled),
  });
  draft.busy = false;
  if (!saved.ok) {
    draft.error = saved.error || "保存失败";
    renderProxyPoolSheet();
    return;
  }
  routeUi.poolSheet = null;
  closeSheet();
  toast(isEdit ? "已保存代理池" : "已创建代理池");
  render(false);
}

function openConfirmDeletePool(poolOrId) {
  const pool = typeof poolOrId === "string" ? findPool(poolOrId) : poolOrId;
  if (!pool) {
    toast("未找到对应的代理池");
    return;
  }
  closeSheet();
  sheet(
    "删除代理池？",
    pool.name || "未命名代理池",
    `<div class="note warn">删除后，已绑定账号将恢复跟随系统；该池的订阅与手动节点配置不可恢复。</div><div class="end">${btn(
      "close",
      "取消",
    )}${btn(`confirmDeletePool:${enc(pool.id)}`, "确认删除", "primary")}</div>`,
  );
}

async function handleConfirmDeletePool(poolId) {
  const res = await controller.deleteProxyPool(poolId);
  if (!res.ok) {
    toast(`删除失败：${shortError(res.error)}`);
    sheetError = res.error || "删除失败";
    const pool = findPool(poolId);
    if (pool) {
      sheet(
        "删除代理池？",
        pool.name || "未命名代理池",
        `<div class="note warn">${esc(sheetError)}</div><div class="end">${btn(
          "close",
          "关闭",
          "primary",
        )}</div>`,
      );
    }
    return;
  }
  if (routeUi.bindingPoolId === poolId) routeUi.bindingPoolId = null;
  delete routeUi.bindingDrafts[poolId];
  delete routeUi.expandedPools[poolId];
  closeSheet();
  toast("已删除代理池");
  render(false);
}

async function handleRelaySave() {
  const draft = syncRelayDraftFromDom();
  if (!draft || draft.busy) return;
  if (draft.enabled && !draft.poolId.trim() && !draft.manualUrl.trim()) {
    draft.error = "请选择前置代理池或填写节点地址";
    renderRelaySheet();
    return;
  }
  draft.busy = true;
  draft.error = "";
  renderRelaySheet();
  const res = await controller.updateRelayProxySettings({
    enabled: draft.enabled,
    poolId: draft.poolId,
    nodeId: draft.poolId ? draft.nodeId : "",
    manualUrl: draft.poolId ? "" : draft.manualUrl,
    bypassTun: draft.bypassTun !== false,
  });
  draft.busy = false;
  if (!res.ok) {
    draft.error = res.error || "保存失败";
    renderRelaySheet();
    return;
  }
  routeUi.relaySheet = null;
  closeSheet();
  toast("已保存全局前置线路");
  render(false);
}

function helpSheet() {
  sheet(
    "功能说明",
    "账号、原生对话与协作群",
    `<h3>账号与网页</h3><p>每个账号独立保存登录状态。Muse / Hark 在桌面端固定使用原版网页；Dot、Cue、小豆使用原生对话。</p><h3>原生对话</h3><p>原生对话支持会话记录、新话题；历史保存在本机。</p><h3>协作群</h3><p>在群内设置成员分工和共享记忆，使用 @ 指定接收者。</p><h3>线路与备份</h3><p>修改代理后请先检测线路。可在设置中导入或导出加密备份。</p><div class="end">${btn("close", "关闭", "primary")}</div>`,
    true,
  );
}

function act(cmd, el = null) {
  const rawParts = String(cmd || "").split(":");
  const k = rawParts[0];
  let v = "";
  let w = "";
  try {
    v = rawParts[1] !== undefined ? decodeURIComponent(rawParts[1]) : "";
    w = rawParts[2] !== undefined ? decodeURIComponent(rawParts[2]) : "";
  } catch {
    v = rawParts[1] || "";
    w = rawParts[2] || "";
  }
  const parts = String(cmd || "").split(":");
  const decoded = parts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  const arg = (idx) => decoded[idx] ?? "";

  switch (k) {
    case "close":
      closeSheet();
      return;
    case "retryLoad":
      void controller.retry();
      return;
    case "fold": {
      $("app").classList.toggle("folded");
      render(false);
      scheduleNativeSync();
      return;
    }
    case "theme": {
      night = !night;
      uiPrefs.theme = night ? "dark" : "light";
      saveUiPrefs();
      applyThemeClass();
      if (snapshot()) void controller.setTheme(uiPrefs.theme);
      render(false);
      return;
    }
    case "settings":
      enterSettings();
      return;
    case "exitSettings":
      exitSettings();
      return;
    case "categories":
      preferences.classList.add("showCategories");
      preferences.querySelector("[aria-current=page]")?.focus();
      return;
    case "settingsCat":
      settingsCat = v;
      $("prefQuery").value = "";
      preferences.classList.remove("showCategories");
      renderSettings(true);
      (compactPrefs()
        ? preferences.querySelector(".prefTop [data-act=categories]")
        : preferences.querySelector("[aria-current=page]")
      )?.focus({ preventScroll: true });
      return;
    case "openSettingsCat":
      openSettingsCategory(v);
      return;
    case "prefSet":
      void actionSettingsPref(cmd);
      return;
    case "prefToggle":
      void actionPrefToggle(v);
      return;
    case "exportUiPrefs":
      exportUiPrefs();
      return;
    case "help":
      helpSheet();
      return;
    case "routes":
      if (!preferences.hidden) {
        exitSettings();
        screen = "routes";
        render(true);
        return;
      }
      screen = "routes";
      closeSheet();
      render(true);
      scheduleNativeSync();
      return;
    case "backRoutes":
      if (currentAccount()) return void openAccount(accountKey(currentAccount()));
      screen = "welcome";
      render(true);
      scheduleNativeSync();
      return;
    case "account":
    case "openAccount":
      void openAccount(v);
      return;
    case "group":
      void openGroup(v);
      return;
    case "bot":
    case "newBotChat":
      void enterDirectChat(v);
      return;
    case "inspect":
      openInspect(v, w === "" ? 0 : Number(w));
      return;
    case "toggleOrganize":
      sidebarOrganize = !sidebarOrganize;
      sidebar();
      return;
    case "toggleGroup":
      setGroupCollapsed(v, !groupIsCollapsed(v));
      sidebar();
      return;
    case "acctMove": {
      if (sidebarOrderBusy) return;
      const direction = v === "up" ? -1 : v === "down" ? 1 : 0;
      if (!direction) return;
      const orderedKeys = moveAccountOrder(snapshot()?.accounts || [], w, direction);
      if (!orderedKeys) return;
      sidebarOrderBusy = true;
      void (async () => {
        const result = await controller.reorderAllAccounts(orderedKeys);
        sidebarOrderBusy = false;
        if (!result.ok) {
          toast(`调整顺序失败：${shortError(result.error)}`);
          render(false);
          return;
        }
        render(false);
      })();
      return;
    }
    case "groupMove": {
      if (sidebarOrderBusy) return;
      const direction = v === "up" ? -1 : v === "down" ? 1 : 0;
      if (!direction) return;
      const orderedKeys = moveGroupOrder(snapshot()?.accounts || [], w, direction);
      if (!orderedKeys) return;
      sidebarOrderBusy = true;
      void (async () => {
        const result = await controller.reorderAllAccounts(orderedKeys);
        sidebarOrderBusy = false;
        if (!result.ok) {
          toast(`调整分组顺序失败：${shortError(result.error)}`);
          render(false);
          return;
        }
        render(false);
      })();
      return;
    }
    case "sidebarGroupPick": {
      if (!inspectDraft) return;
      syncInspectDraftFromDom();
      const next = normalizeSidebarGroup(v);
      inspectDraft.sidebarGroup = next;
      inspectDraft.error = "";
      const input = $("accountSidebarGroup");
      if (input) input.value = next;
      document.querySelectorAll("#accountGroupChips .acctGroupChip").forEach((chip) => {
        chip.classList.toggle("on", normalizeSidebarGroup(chip.dataset.groupValue) === next);
      });
      return;
    }
    case "tab":
      if (inspectDraft) {
        syncInspectDraftFromDom();
        inspectDraft.tab = Number(v) || 0;
        inspectDraft.probe = null;
        inspectDraft.error = "";
        renderInspectSheet();
      }
      return;
    case "addAccount":
      closeSheet();
      openAddAccountSheet();
      return;
    case "saveNewAccount": {
      if (!addDraft) return;
      addDraft.alias = $("alias")?.value || addDraft.alias;
      addDraft.providerId = $("providerSelect")?.value || addDraft.providerId;
      void (async () => {
        const result = await controller.addAccount(addDraft.providerId, addDraft.alias);
        if (!result.ok) {
          sheetError = result.error || "添加失败";
          renderAddAccountSheet();
          return;
        }
        closeSheet();
        toast("已添加账号，正在打开登录入口");
        if (result.key) await openAccount(result.key);
        else render(true);
      })();
      return;
    }
    case "renameAccount":
      closeSheet();
      openRenameSheet(v);
      return;
    case "saveAccount": {
      if (!renameDraft) return;
      renameDraft.alias = $("alias")?.value ?? renameDraft.alias;
      const parsed = baseAccountKey(v);
      void (async () => {
        if (!parsed) return;
        const result = await controller.renameAccount(parsed.providerId, parsed.uuid, renameDraft.alias);
        if (!result.ok) {
          const acc = accountByKey(parsed);
          if (acc) openRenameSheet(accountKey(acc), renameDraft.alias, result.error || "保存失败");
          return;
        }
        closeSheet();
        toast("已保存账号别名");
        render(false);
      })();
      return;
    }
    case "removeAccount":
      closeSheet();
      sheetError = "";
      sheet(
        "移除账号？",
        "将删除该账号记录与其独立 Profile",
        `<div class="note warn">移除后该账号的登录态与 Profile 会被清理；协作群记录会保留但可能缺少该成员。此操作不可撤销。</div><div class="end">${btn("close", "取消")}${btn(
          `confirmRemoveAccount:${enc(v)}`,
          "确认移除",
          "primary",
        )}</div>`,
      );
      return;
    case "confirmRemoveAccount": {
      const parsed = baseAccountKey(v);
      void (async () => {
        if (!parsed) return;
        const result = await controller.removeAccount(parsed.providerId, parsed.uuid);
        if (!result.ok) {
          toast(`移除失败：${shortError(result.error)}`);
          return;
        }
        closeSheet();
        toast("已移除账号");
        if (screen === "accountWeb" || screen === "botHome" || screen === "botChat") {
          screen = accounts().length ? "accountWeb" : "welcome";
        }
        render(true);
      })();
      return;
    }
    case "botSettings":
      closeSheet();
      openBotSettings(v);
      return;
    case "botArt":
      if (botDraft) {
        botDraft.art = Number(v) || 0;
        renderBotSettingsSheet();
      }
      return;
    case "saveBotSettings": {
      if (!botDraft) return;
      const parsed = baseAccountKey(botDraft.key);
      botDraft.alias = $("botName")?.value ?? botDraft.alias;
      void (async () => {
        if (!parsed) return;
        const result = await controller.renameAccount(parsed.providerId, parsed.uuid, botDraft.alias);
        if (!result.ok) {
          sheetError = result.error || "保存失败";
          renderBotSettingsSheet();
          return;
        }
        uiPrefs.artOverrides[botDraft.key] = botDraft.art;
        saveUiPrefs();
        closeSheet();
        toast("已保存账号显示设定");
        render(false);
      })();
      return;
    }
    case "new":
      chooseNewSheet();
      return;
    case "createGroup":
      closeSheet();
      openGroupForm(null);
      return;
    case "editGroup":
      closeSheet();
      openGroupForm(v);
      return;
    case "saveGroup": {
      if (!groupDraft) return;
      groupDraft.name = $("groupName")?.value ?? groupDraft.name;
      groupDraft.mode = $("startMode")?.value || groupDraft.mode;
      const checked = [...$("sheet").querySelectorAll("input[type=checkbox]:checked")]
        .map((input) => input.value)
        .filter(Boolean);
      const editingId = groupDraft.id;
      void (async () => {
        const result = editingId
          ? await controller.updateGroup(editingId, groupDraft.name, checked, groupDraft.mode)
          : await controller.createGroup(groupDraft.name, checked, groupDraft.mode);
        if (!result.ok) {
          openGroupForm(
            editingId,
            { name: groupDraft?.name || "", memberKeys: checked, mode: groupDraft?.mode || "parallel" },
            result.error || "保存失败",
          );
          return;
        }
        const groupId = result.groupId;
        closeSheet();
        if (result.warning) toast(`已保存，但协作方式未更新：${shortError(result.warning)}`);
        else toast(editingId ? "已保存群设置" : "已创建协作群");
        if (groupId) await openGroup(groupId);
        else render(true);
      })();
      return;
    }
    case "roster":
      closeSheet();
      rosterSheet(v);
      return;
    case "groupModeSet": {
      const gid = arg(1);
      const modeIdx = Number(arg(2));
      void (async () => {
        const result = await controller.updateGroupWorkflow(gid, modeKey(modeIdx));
        if (!result.ok) {
          toast(`保存失败：${shortError(result.error)}`);
          return;
        }
        rosterSheet(gid);
        render(false);
      })();
      return;
    }
    case "memberRole":
      closeSheet();
      memberRoleSheet(arg(1), arg(2));
      return;
    case "saveMemberRole": {
      if (!memberDraft) return;
      memberDraft.role = $("memberRole")?.value ?? memberDraft.role;
      const draft = memberDraft;
      void (async () => {
        const result = await controller.saveMemberRole(draft.groupId, draft.memberKey, draft.role);
        if (!result.ok) {
          sheetError = result.error || "保存失败";
          memberRoleSheet(draft.groupId, draft.memberKey);
          return;
        }
        closeSheet();
        toast("已保存本群分工");
        rosterSheet(draft.groupId);
        render(false);
      })();
      return;
    }
    case "deleteGroup": {
      const group = groups().find((g) => g.id === v);
      if (!group) return;
      sheetError = "";
      sheet(
        "删除协作群？",
        group.name,
        `<div class="note warn">删除会移除该群聊记录、成员分工与群共享记忆，且不可撤销。</div><div class="end">${btn(
          "close",
          "取消",
        )}${btn(`confirmDeleteGroup:${enc(group.id)}`, "确认删除", "primary")}</div>`,
      );
      return;
    }
    case "confirmDeleteGroup": {
      void (async () => {
        const result = await controller.deleteGroup(v);
        if (!result.ok) {
          sheetError = result.error || "删除失败";
          sheet("删除协作群？", v, `<div class="note warn">${esc(sheetError)}</div><div class="end">${btn(
            "close",
            "关闭",
            "primary",
          )}</div>`);
          return;
        }
        closeSheet();
        toast("已删除协作群");
        if (screen === "group" && !currentGroup()) screen = accounts().length ? "accountWeb" : "welcome";
        render(true);
        await syncNativeNow();
      })();
      return;
    }
    case "newGroupTopic": {
      void (async () => {
        const result = await controller.startGroupNewTopic(v);
        if (!result.ok) {
          toast(`开启新话题失败：${shortError(result.error)}`);
          return;
        }
        closeSheet();
        toast("已开启新话题，群共享记忆已保留");
        render(true);
      })();
      return;
    }
    case "memory":
      memoryDraft = null;
      closeSheet();
      memorySheet(v || null);
      return;
    case "preview":
      closeSheet();
      previewSheet(v || null);
      return;
    case "saveSharedContext": {
      if (!memoryDraft) return;
      memoryDraft.text = $("sharedContext")?.value ?? memoryDraft.text;
      const draft = memoryDraft;
      void (async () => {
        const result = await controller.saveSharedContext(draft.groupId, draft.text);
        if (!result.ok) {
          memorySheet(draft.groupId, result.error || "保存失败");
          return;
        }
        closeSheet();
        toast("已保存群共享记忆");
        render(false);
      })();
      return;
    }
    case "clearSharedContext": {
      if (!memoryDraft) return;
      const draft = memoryDraft;
      void (async () => {
        const result = await controller.saveSharedContext(draft.groupId, "");
        if (!result.ok) {
          memorySheet(draft.groupId, result.error || "清空失败");
          return;
        }
        closeSheet();
        toast("已清空群共享记忆");
        render(false);
      })();
      return;
    }
    case "mode":
      modesSheet();
      return;
    case "modePick": {
      const group = currentGroup();
      if (!group) return;
      void (async () => {
        const result = await controller.updateGroupWorkflow(group.id, modeKey(Number(v)));
        if (!result.ok) {
          toast(`保存失败：${shortError(result.error)}`);
          return;
        }
        closeSheet();
        render(false);
        $("draft")?.focus({ preventScroll: true });
      })();
      return;
    }
    case "mention":
      mentionSheet();
      return;
    case "target": {
      const group = currentGroup();
      if (!group) return;
      groupTargets[group.id] = v === "" ? null : v;
      closeSheet();
      render(false);
      $("draft")?.focus({ preventScroll: true });
      return;
    }
    case "send":
      void sendCurrent();
      return;
    case "stop":
      void stopDirectReply();
      return;
    case "copyMsg":
      void copyMessageById(el?.dataset.msgId || "");
      return;
    case "pinMsg":
      noteSheet(el?.dataset.msgId || "");
      return;
    case "confirmNote": {
      if (!noteDraft) return;
      noteDraft.text = $("noteText")?.value ?? noteDraft.text;
      const target = screen === "group" ? currentGroup()?.id : $("noteGroupSelect")?.value || noteDraft.targetGroupId;
      if (!target) {
        toast("请选择目标协作群");
        return;
      }
      const draft = noteDraft;
      draft.targetGroupId = target;
      void (async () => {
        const result = await controller.appendSharedContext(target, draft.text);
        if (!result.ok) {
          renderNoteSheet(result.error || "保存失败");
          return;
        }
        closeSheet();
        toast("已写入群共享记忆");
        render(false);
      })();
      return;
    }
    case "retryGroup": {
      const gid = arg(1);
      const msgId = arg(2);
      void (async () => {
        const result = await controller.retryGroup(gid, msgId);
        if (!result.ok) toast(`重试失败：${shortError(result.error)}`);
        render(true);
      })();
      return;
    }
    case "retryDirect": {
      const pid = arg(1);
      const uuid = arg(2);
      const msgId = arg(3);
      void (async () => {
        const result = await controller.retryDirect(pid, uuid, msgId);
        if (!result.ok) toast(`重试失败：${shortError(result.error)}`);
        render(true);
      })();
      return;
    }
    case "approveGroup": {
      const gid = arg(1);
      const msgId = arg(2);
      const decision = arg(3);
      void (async () => {
        const result = await controller.approveGroup(gid, msgId, decision, null);
        if (!result.ok) toast(`操作失败：${shortError(result.error)}`);
        render(true);
      })();
      return;
    }
    case "approveDirect": {
      const pid = arg(1);
      const uuid = arg(2);
      const msgId = arg(3);
      const decision = arg(4);
      void (async () => {
        const result = await controller.approveDirect(pid, uuid, msgId, decision);
        if (!result.ok) toast(`操作失败：${shortError(result.error)}`);
        render(true);
      })();
      return;
    }
    case "thread": {
      const acc = currentBotAccount();
      if (!acc) return;
      void (async () => {
        const result = await controller.switchDirectTopic(acc.providerId, acc.uuid, v);
        if (!result.ok) {
          toast(`切换话题失败：${shortError(result.error)}`);
          return;
        }
        closeSheet();
        screen = "botChat";
        render(true);
      })();
      return;
    }
    case "history":
      historySheet();
      return;
    case "freshDirect": {
      const acc = currentBotAccount();
      if (!acc) return;
      void (async () => {
        const result = await controller.clearDirectChat(acc.providerId, acc.uuid);
        if (!result.ok) {
          toast(`开启新对话失败：${shortError(result.error)}`);
          return;
        }
        closeSheet();
        screen = "botHome";
        render(true);
      })();
      return;
    }
    case "search":
      searchSheet();
      return;
    case "login": {
      const acc = accountByKey(v);
      if (!acc) return;
      void (async () => {
        closeSheet();
        if (!preferences.hidden) exitSettings();
        if (!["cue", "dot", "xiaodou"].includes(acc.providerId) &&
            !(acc.providerId === "hark" && snapshot().harkBrowserWaitingUuid === acc.uuid)) {
          await openAccount(accountKey(acc));
          if (switchingError || currentAccountKey() !== accountKey(acc)) return;
        }
        const result = await controller.loginAccount(acc);
        if (!result.ok) toast(`登录失败：${shortError(result.error)}`);
        else toast("已打开登录流程，请完成授权");
        render(true);
        await syncNativeNow();
      })();
      return;
    }
    case "logoutConfirm":
      closeSheet();
      sheet(
        "退出账号？",
        "将清除该账号的登录态与 Profile",
        `<p>退出后该账号需要重新登录；协作群记录与本地会话历史会保留。</p><div class="end">${btn("close", "取消")}${btn(
          `doLogout:${enc(v)}`,
          "退出账号",
          "primary",
        )}</div>`,
      );
      return;
    case "doLogout": {
      const acc = accountByKey(v);
      if (!acc) return;
      void (async () => {
        const result = await controller.logoutAccount(acc);
        if (!result.ok) {
          toast(`退出失败：${shortError(result.error)}`);
          return;
        }
        closeSheet();
        toast("已退出账号");
        render(true);
        await syncNativeNow();
      })();
      return;
    }
    case "reloadAccount": {
      const acc = accountByKey(v);
      if (!acc) return;
      const key = accountKey(acc);
      if (refreshingAccountKeys.has(key)) return;
      const snapNow = snapshot();
      const loadingCurrent =
        switchingKey === key ||
        (snapNow?.switchingAccount && keyString(snapNow.switchingAccount) === key);
      // Refreshing an account while it is still entering would tear down the
      // target page; let the in-flight switch finish first.
      if (loadingCurrent) return;
      const startedStage = stageEpoch;
      refreshingAccountKeys.add(key);
      render(false);
      void (async () => {
        try {
          const result = await controller.reloadAccount(acc);
          const stale =
            result?.superseded ||
            startedStage !== stageEpoch ||
            currentAccountKey() !== key;
          if (!stale) {
            if (!result.ok) {
              toast(`刷新失败：${shortError(result.error)}`);
            } else {
              toast("正在刷新网页…");
            }
            render(false);
            if (currentAccountKey() === key && screen === "accountWeb") {
              await syncNativeNow();
            }
          }
        } finally {
          refreshingAccountKeys.delete(key);
          render(false);
        }
      })();
      return;
    }
    case "quotaSync":
      if (inspectDraft) syncInspectDraftFromDom();
      void controller.triggerQuotaSync().then((result) => {
        if (!result.ok) toast(`刷新额度失败：${shortError(result.error)}`);
        else toast("已触发额度同步");
        if (inspectDraft) renderInspectSheet();
        render(false);
      });
      return;
    case "accountArt": {
      if (!inspectDraft) return;
      syncInspectDraftFromDom();
      const idx = Number(v);
      const nextArt = Number.isInteger(idx) && idx >= 0 && idx < themes.length ? idx : 0;
      inspectDraft.art = nextArt;
      const acc = accountByKey(inspectDraft.key);
      if (acc) {
        const key = accountKey(acc);
        uiPrefs.artOverrides[key] = nextArt;
        saveUiPrefs();
        if (safeCustomAvatarUrl(acc.customAvatar)) {
          inspectDraft.avatarBusy = true;
          inspectDraft.error = "";
          renderInspectSheet();
          void (async () => {
            const res = await controller.setCustomAvatar(acc, "");
            if (inspectDraft) {
              inspectDraft.avatarBusy = false;
              if (!res.ok) inspectDraft.error = res.error || "恢复风景头像失败";
              else toast(`已切换头像为「${artNames[nextArt]}」`);
              renderInspectSheet();
            }
            render(false);
          })();
          return;
        }
        toast(`已切换头像为「${artNames[nextArt]}」`);
      }
      renderInspectSheet();
      render(false);
      return;
    }
    case "accountAvatarPick": {
      if (!inspectDraft || inspectDraft.avatarBusy) return;
      const input = $("accountAvatarFile");
      if (input) {
        input.value = "";
        input.click();
      }
      return;
    }
    case "accountAvatarClear": {
      if (!inspectDraft || inspectDraft.avatarBusy) return;
      syncInspectDraftFromDom();
      const acc = accountByKey(inspectDraft.key);
      if (!acc) return;
      inspectDraft.avatarBusy = true;
      inspectDraft.error = "";
      renderInspectSheet();
      void (async () => {
        const res = await controller.setCustomAvatar(acc, "");
        if (!inspectDraft) return;
        inspectDraft.avatarBusy = false;
        if (!res.ok) inspectDraft.error = res.error || "恢复风景头像失败";
        else toast("已恢复风景头像");
        renderInspectSheet();
        render(false);
      })();
      return;
    }
    case "accountKeepReady": {
      if (!inspectDraft) return;
      syncInspectDraftFromDom();
      const acc = accountByKey(inspectDraft.key);
      if (!acc) return;
      void (async () => {
        const result = await controller.setKeepReady(acc, !acc.keepReady);
        if (!inspectDraft) return;
        if (!result.ok) {
          inspectDraft.error = `设置后台保活失败：${shortError(result.error)}`;
        } else {
          inspectDraft.error = "";
          toast(!acc.keepReady ? "已开启后台保活" : "已关闭后台保活");
        }
        renderInspectSheet();
      })();
      return;
    }
    case "accountCookieToggle":
      if (inspectDraft) {
        syncInspectDraftFromDom();
        const opening = !inspectDraft.cookieOpen;
        inspectDraft.cookieOpen = opening;
        inspectDraft.error = "";
        renderInspectSheet();
        if (opening) {
          const input = $("accountCookieInput");
          if (input) {
            input.scrollIntoView({ block: "nearest" });
            input.focus({ preventScroll: true });
          }
        }
      }
      return;
    case "accountCookieCancel":
      if (inspectDraft) {
        syncInspectDraftFromDom();
        inspectDraft.cookieOpen = false;
        inspectDraft.error = "";
        renderInspectSheet();
      }
      return;
    case "copyAccountCookie": {
      if (!inspectDraft) return;
      syncInspectDraftFromDom();
      const acc = accountByKey(inspectDraft.key);
      if (!acc) return;
      void (async () => {
        const result = await controller.copyCookie(acc);
        if (!inspectDraft) return;
        if (!result.ok) {
          inspectDraft.error = `导出 Cookie 失败：${shortError(result.error)}`;
          renderInspectSheet();
          return;
        }
        inspectDraft.error = "";
        toast("Cookie 已复制到剪贴板");
        renderInspectSheet();
      })();
      return;
    }
    case "importAccountCookie": {
      if (!inspectDraft) return;
      syncInspectDraftFromDom();
      const acc = accountByKey(inspectDraft.key);
      if (!acc) return;
      if (!String(inspectDraft.cookieText || "").trim()) {
        inspectDraft.error = "请先粘贴 Cookie 内容";
        renderInspectSheet();
        return;
      }
      inspectDraft.cookieBusy = true;
      inspectDraft.error = "";
      renderInspectSheet();
      void (async () => {
        const result = await controller.importCookies(acc, inspectDraft.cookieText);
        if (!inspectDraft) return;
        inspectDraft.cookieBusy = false;
        if (!result.ok) {
          inspectDraft.error = `导入 Cookie 失败：${shortError(result.error)}`;
          renderInspectSheet();
          return;
        }
        inspectDraft.cookieOpen = false;
        inspectDraft.cookieText = "";
        toast("已导入 Cookie 并保存");
        renderInspectSheet();
      })();
      return;
    }
    case "saveAccountSettings": {
      if (!inspectDraft) return;
      const draft = syncInspectDraftFromDom();
      const acc = accountByKey(draft.key);
      if (!acc) return;
      if (!String(draft.alias || "").trim()) {
        draft.error = "请填写账号名称";
        renderInspectSheet();
        return;
      }
      draft.saving = true;
      draft.error = "";
      renderInspectSheet();
      void (async () => {
        const key = accountKey(acc);
        const patch = {
          defaultRole: draft.defaultRole,
          sidebarGroup: draft.sidebarGroup,
        };
        if (
          String(draft.alias || "").trim() !== String(draft.initialAlias || "").trim()
        ) {
          patch.alias = draft.alias;
        }
        const saved = await controller.saveAccountWorkspace(acc, patch);
        if (!saved.ok) {
          draft.saving = false;
          draft.error = saved.error || "保存失败";
          renderInspectSheet();
          return;
        }
        let saveError = "";
        for (const group of groupsForAccount(snapshot(), acc)) {
          const original = String(groupMemberRole(group, accountKey(acc)) || "").trim();
          const next = String(
            draft.groupRoles && Object.prototype.hasOwnProperty.call(draft.groupRoles, group.id)
              ? draft.groupRoles[group.id]
              : original,
          ).trim();
          if (next === original) continue;
          const updated = await controller.saveMemberRole(group.id, accountKey(acc), next);
          if (!updated.ok) {
            saveError = `保存「${group.name}」本群分工失败：${shortError(updated.error)}`;
            break;
          }
        }
        if (saveError) {
          draft.saving = false;
          draft.error = saveError;
          renderInspectSheet();
          return;
        }
        uiPrefs.artOverrides[key] = Number(draft.art) || 0;
        saveUiPrefs();
        draft.saving = false;
        closeSheet();
        toast("已保存账号设置");
        render(true);
      })();
      return;
    }
    case "goRoutesForAccount":
      openRoutesForAccount(v, false);
      return;
    case "openRoutesPage":
      openRoutesForAccount(v, false);
      return;
    case "routeConfig": {
      openRouteConfig(v);
      return;
    }
    case "routeProxyMode": {
      const draft = routeUi.routeDraft;
      if (!draft) return;
      syncRouteDraftFromDom();
      draft.proxyMode = v === "pool" || v === "manual" ? v : "system";
      draft.probe = null;
      draft.error = "";
      renderRouteConfigSheet();
      return;
    }
    case "routeProbe": {
      const draft = routeUi.routeDraft;
      if (!draft) return;
      const acc = accountByKey(draft.key);
      if (!acc) return;
      syncRouteDraftFromDom();
      const config = {
        mode: draft.proxyMode,
        proxyUrl: draft.proxyUrl,
        poolId: draft.proxyPoolId,
        nodeId: draft.proxyPoolNodeId,
      };
      draft.testing = true;
      draft.probe = null;
      draft.error = "";
      renderRouteConfigSheet();
      void (async () => {
        const result = await controller.testProxy(acc, config);
        if (routeUi.routeDraft !== draft) return;
        draft.testing = false;
        draft.probe = result;
        draft.error = "";
        renderRouteConfigSheet();
      })();
      return;
    }
    case "routeApply": {
      const draft = routeUi.routeDraft;
      if (!draft) return;
      const acc = accountByKey(draft.key);
      if (!acc) return;
      syncRouteDraftFromDom();
      const config = {
        mode: draft.proxyMode,
        proxyUrl: draft.proxyUrl,
        poolId: draft.proxyPoolId,
        nodeId: draft.proxyPoolNodeId,
      };
      draft.applying = true;
      draft.error = "";
      renderRouteConfigSheet();
      void (async () => {
        const result = await controller.applyProxy(acc, config, draft.probe);
        if (routeUi.routeDraft !== draft) return;
        draft.applying = false;
        if (!result.ok) {
          draft.error = result.error || "保存失败";
          renderRouteConfigSheet();
          toast(`保存失败：${shortError(draft.error)}`);
          return;
        }
        routeUi.routeDraft = null;
        closeSheet();
        toast("已保存线路配置");
        render(true);
      })();
      return;
    }
    case "envDetect":
      void handleEnvDetect(v);
      return;
    case "envAlign":
      void handleEnvAlign(v);
      return;
    case "envReset":
      void handleEnvReset(v);
      return;
    case "routeTab":
      routeUi.importTab = v === "clash" ? "clash" : "sub";
      render(false);
      return;
    case "routeSubImport":
      void handleRouteSubImport();
      return;
    case "routeClashScan":
      void handleRouteClashScan();
      return;
    case "routeClashImport":
      void handleRouteClashImport(v);
      return;
    case "routeClashAddPort":
      void handleRouteClashAddPort();
      return;
    case "newPool":
      openPoolSheetNew();
      return;
    case "editPool":
      openPoolSheetEdit(v);
      return;
    case "deletePool":
      openConfirmDeletePool(v);
      return;
    case "confirmDeletePool":
      void handleConfirmDeletePool(v);
      return;
    case "poolTest":
      void handlePoolTest(v);
      return;
    case "poolRefresh":
      void handlePoolRefresh(v);
      return;
    case "poolToggle":
      void handlePoolToggle(w, v);
      return;
    case "poolKeepUsable":
      void handlePoolKeepUsable(v);
      return;
    case "poolSortLatency":
      void handlePoolSortLatency(v);
      return;
    case "poolExpand":
      togglePoolExpand(v);
      return;
    case "poolBindEditor":
      toggleBindingEditor(v);
      return;
    case "poolBindAll":
      handlePoolBindQuick(v, "all");
      return;
    case "poolBindUnassigned":
      handlePoolBindQuick(v, "unassigned");
      return;
    case "poolBindClear":
      handlePoolBindQuick(v, "clear");
      return;
    case "poolBindSave":
      void handlePoolSaveBinding(v);
      return;
    case "poolBindCancel":
      routeUi.bindingPoolId = null;
      render(false);
      return;
    case "rotateSession":
      void handleRotateSession(v);
      return;
    case "routeTestAccount":
      void handleRouteTestAccount(v);
      return;
    case "relaySheet":
      openRelaySheet();
      return;
    case "relaySave":
      void handleRelaySave();
      return;
    case "poolSourceTab":
      if (routeUi.poolSheet) {
        syncPoolDraftFromDom();
        routeUi.poolSheet.sourceTab = v === "manual" ? "manual" : "sub";
        routeUi.poolSheet.error = "";
        renderProxyPoolSheet();
      }
      return;
    case "poolSubFetch":
      void handlePoolSubFetch();
      return;
    case "poolTestDraft":
      void handlePoolDraftTest();
      return;
    case "poolSubSelectMatched":
      handlePoolSubBulk("matched");
      return;
    case "poolSubSelectAll":
      handlePoolSubBulk("all");
      return;
    case "poolSubClear":
      handlePoolSubBulk("clear");
      return;
    case "poolSubKeepUsable":
      handlePoolSubBulk("keepUsable");
      return;
    case "poolSubSortLatency":
      handlePoolSubBulk("sort");
      return;
    case "poolTzPreset":
      if (routeUi.poolSheet) {
        syncPoolDraftFromDom();
        routeUi.poolSheet.timezone = v;
        renderProxyPoolSheet();
      }
      return;
    case "poolBindAllDraft":
      if (routeUi.poolSheet) {
        syncPoolDraftFromDom();
        routeUi.poolSheet.accountKeys = Object.fromEntries(
          accounts().map((acc) => [accountKey(acc), true]),
        );
        renderProxyPoolSheet();
      }
      return;
    case "poolBindUnassignedDraft":
      if (routeUi.poolSheet) {
        syncPoolDraftFromDom();
        routeUi.poolSheet.accountKeys = Object.fromEntries(
          accounts()
            .filter((acc) => !acc.proxyPoolId && !acc.proxyUrl)
            .map((acc) => [accountKey(acc), true]),
        );
        renderProxyPoolSheet();
      }
      return;
    case "poolBindClearDraft":
      if (routeUi.poolSheet) {
        syncPoolDraftFromDom();
        routeUi.poolSheet.accountKeys = {};
        renderProxyPoolSheet();
      }
      return;
    case "poolSave":
      void handlePoolDraftSave();
      return;
    case "poolSheetDelete":
      if (routeUi.poolSheet?.id) openConfirmDeletePool(routeUi.poolSheet.id);
      return;
    case "backupExport":
      closeSheet();
      backupExportSheet();
      return;
    case "doExportBackup": {
      if (!backupDraft) return;
      backupDraft.passphrase = $("backupPassphrase")?.value ?? backupDraft.passphrase;
      backupDraft.includeProxy = Boolean($("backupIncludeProxy")?.checked);
      const draft = backupDraft;
      draft.busy = true;
      renderBackupExportSheet();
      void (async () => {
        const result = await controller.exportBackup(draft.passphrase, draft.includeProxy);
        draft.busy = false;
        if (!result.ok) {
          draft.error = result.error || "导出失败";
          sheetError = draft.error;
          renderBackupExportSheet();
          return;
        }
        draft.result = result.result;
        sheetError = "";
        renderBackupExportSheet();
        toast("已导出加密备份");
      })();
      return;
    }
    case "backupImport":
      closeSheet();
      backupImportSheet();
      return;
    case "doImportBackup": {
      if (!backupDraft) return;
      backupDraft.passphrase = $("backupPassphrase")?.value ?? backupDraft.passphrase;
      backupDraft.includeProxy = Boolean($("backupIncludeProxy")?.checked);
      const draft = backupDraft;
      draft.busy = true;
      renderBackupImportSheet();
      void (async () => {
        const result = await controller.importBackup(draft.fileText, draft.passphrase, draft.includeProxy);
        draft.busy = false;
        if (!result.ok) {
          draft.error = result.error || "导入失败";
          sheetError = draft.error;
          renderBackupImportSheet();
          return;
        }
        draft.result = result.summary;
        sheetError = "";
        renderBackupImportSheet();
        toast("已导入加密备份");
      })();
      return;
    }
    case "win":
      windowControl(v === "min" ? "minimize" : v === "max" ? "toggle_maximize" : "close");
      return;
    case "reload":
      location.reload();
      return;
    default:
      return;
  }
}

// ---------- DOM listeners ----------

const ALLOWED_AVATAR_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_AVATAR_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_AVATAR_ENCODED_CHARS = 700_000;

async function prepareSafeAvatarDataUrl(file) {
  if (!file) throw new Error("请选择图片文件");
  const nameLower = String(file.name || "").toLowerCase();
  if (nameLower.endsWith(".svg") || nameLower.endsWith(".html") || nameLower.endsWith(".htm")) {
    throw new Error("为防止脚本注入，禁止上传 SVG 或 HTML 文件");
  }
  const mime = String(file.type || "").toLowerCase();
  if (!ALLOWED_AVATAR_MIMES.has(mime)) {
    throw new Error("仅支持 PNG / JPEG / WebP 图片作为自定义头像");
  }
  if (file.size <= 0 || file.size > MAX_AVATAR_UPLOAD_BYTES) {
    throw new Error("头像文件大小需在 2MB 以内");
  }
  const headerBuf = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isPng =
    headerBuf.length >= 8 &&
    headerBuf[0] === 0x89 &&
    headerBuf[1] === 0x50 &&
    headerBuf[2] === 0x4e &&
    headerBuf[3] === 0x47 &&
    headerBuf[4] === 0x0d &&
    headerBuf[5] === 0x0a &&
    headerBuf[6] === 0x1a &&
    headerBuf[7] === 0x0a;
  const isJpeg =
    headerBuf.length >= 3 &&
    headerBuf[0] === 0xff &&
    headerBuf[1] === 0xd8 &&
    headerBuf[2] === 0xff;
  const isWebp =
    headerBuf.length >= 12 &&
    headerBuf[0] === 0x52 &&
    headerBuf[1] === 0x49 &&
    headerBuf[2] === 0x46 &&
    headerBuf[3] === 0x46 &&
    headerBuf[8] === 0x57 &&
    headerBuf[9] === 0x45 &&
    headerBuf[10] === 0x42 &&
    headerBuf[11] === 0x50;
  if (!isPng && !isJpeg && !isWebp) {
    throw new Error("文件内容不是有效的 PNG / JPEG / WebP 图片");
  }
  const rawDataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片文件失败"));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("无法解码所选图片，请换一张 PNG / JPEG / WebP 图片"));
    el.src = rawDataUrl;
  });
  const natW = img.naturalWidth || img.width || 0;
  const natH = img.naturalHeight || img.height || 0;
  if (natW <= 0 || natH <= 0 || natW > 8192 || natH > 8192) {
    throw new Error("图片分辨率无效或超过 8192×8192 安全上限");
  }
  const size = Math.min(256, Math.max(64, Math.min(natW, natH)));
  const crop = Math.min(natW, natH);
  const sx = Math.floor((natW - crop) / 2);
  const sy = Math.floor((natH - crop) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法初始化图片画布");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, crop, crop, 0, 0, size, size);
  const dataUrl = canvas.toDataURL("image/png");
  if (!safeCustomAvatarUrl(dataUrl) || dataUrl.length > MAX_AVATAR_ENCODED_CHARS) {
    const jpegUrl = canvas.toDataURL("image/jpeg", 0.88);
    if (!safeCustomAvatarUrl(jpegUrl) || jpegUrl.length > MAX_AVATAR_ENCODED_CHARS) {
      throw new Error("头像压缩后仍超出体积限制，请换一张更简洁的图片");
    }
    return jpegUrl;
  }
  return dataUrl;
}

document.addEventListener("click", (e) => {
  const mdLink = e.target instanceof Element ? e.target.closest(".msgBody a.mdLink") : null;
  if (mdLink) {
    e.preventDefault();
    const href = mdLink.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href)) {
      void invoke("open_external_url", { url: href }).catch((err) => toast(shortError(err)));
    }
    return;
  }
  if (e.target === $("shade")) {
    closeSheet();
    return;
  }
  const el = e.target.closest("[data-act]");
  if (!el || el.disabled) return;
  if (e.target.closest("#scrim")) {
    act(el.dataset.act, el);
    return;
  }
  act(el.dataset.act, el);
});

preferences.addEventListener("click", (e) => {
  if (e.target === preferences) exitSettings();
});

$("prefQuery").addEventListener("input", filterPrefs);

document.addEventListener("input", (e) => {
  const id = e.target.id;
  const value = e.target.value;
  if (id === "draft") {
    const roomKey = currentRoomKey();
    if (roomKey) {
      drafts[roomKey] = value;
      saveDrafts();
    }
    if (screen === "group" && e.data === "@" && /(^|\s)@$/.test(value)) {
      const group = currentGroup();
      if (group) {
        const next = value.replace(/@$/, "");
        drafts[roomKey] = next;
        e.target.value = next;
        saveDrafts();
        mentionSheet();
      }
    }
    return;
  }
  if (id === "alias") {
    if (openSheet === "addAccount" && addDraft) addDraft.alias = value;
    else if (openSheet === "renameAccount" && renameDraft) renameDraft.alias = value;
    return;
  }
  if (id === "accountSidebarGroup" && inspectDraft) {
    const next = normalizeSidebarGroup(value);
    inspectDraft.sidebarGroup = next;
    document.querySelectorAll("#accountGroupChips .acctGroupChip").forEach((chip) => {
      chip.classList.toggle("on", normalizeSidebarGroup(chip.dataset.groupValue) === next);
    });
    return;
  }
  if (id === "botName" && botDraft) {
    botDraft.alias = value;
    return;
  }
  if (id === "memberRole" && memberDraft) {
    memberDraft.role = value;
    return;
  }
  if (id === "sharedContext" && memoryDraft) {
    memoryDraft.text = value;
    return;
  }
  if (id === "noteText" && noteDraft) {
    noteDraft.text = value;
    return;
  }
  if (id === "proxyUrlInput" && inspectDraft) {
    inspectDraft.proxyUrl = value;
    return;
  }
  if (id === "routeSubUrl") {
    routeUi.subUrl = value;
    return;
  }
  if (id === "routeSubName") {
    routeUi.subName = value;
    return;
  }
  if (id === "routeClashCtrlUrl") {
    routeUi.clashControllerUrl = value;
    routeUi.clashError = "";
    return;
  }
  if (id === "routeClashSecret") {
    routeUi.clashSecret = value;
    routeUi.clashError = "";
    return;
  }
  if (routeUi.poolSheet) {
    const draft = routeUi.poolSheet;
    if (id === "poolNameInput") {
      draft.name = value;
      return;
    }
    if (id === "poolSubUrlInput") {
      draft.subUrl = value;
      return;
    }
    if (id === "poolNodeFilterInput") {
      draft.nodeFilter = value;
      if ((draft.subNodes || []).length) renderProxyPoolSheet();
      return;
    }
    if (id === "poolProxiesInput") {
      draft.proxiesText = value;
      for (const key of Object.keys(draft.testMap || {})) {
        if (key.startsWith("manual:")) delete draft.testMap[key];
      }
      return;
    }
    if (id === "poolTimezoneInput") {
      draft.timezone = value;
      return;
    }
  }
  if (id === "relayManualUrl" && routeUi.relaySheet) {
    routeUi.relaySheet.manualUrl = value;
    routeUi.relaySheet.error = "";
    return;
  }
  if (id === "backupPassphrase" && backupDraft) {
    backupDraft.passphrase = value;
    return;
  }
});

document.addEventListener("change", (e) => {
  const id = e.target.id;
  const data = e.target.dataset || {};
  if (id === "prefWarmLimitInput") {
    void applyWarmDesktopViews(e.target.value);
    return;
  }
  if (id === "prefIdleReclaimInput") {
    void applyIdleReclaimMins(e.target.value);
    return;
  }
  if (id === "accountAvatarFile" && inspectDraft) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    syncInspectDraftFromDom();
    const acc = accountByKey(inspectDraft.key);
    if (!acc) return;
    inspectDraft.avatarBusy = true;
    inspectDraft.error = "";
    renderInspectSheet();
    void (async () => {
      try {
        const dataUrl = await prepareSafeAvatarDataUrl(file);
        const res = await controller.setCustomAvatar(acc, dataUrl);
        if (!inspectDraft) return;
        inspectDraft.avatarBusy = false;
        if (!res.ok) {
          inspectDraft.error = res.error || "保存自定义头像失败";
        } else {
          inspectDraft.error = "";
          toast("已更新自定义头像");
        }
      } catch (err) {
        if (!inspectDraft) return;
        inspectDraft.avatarBusy = false;
        inspectDraft.error = shortError(err instanceof Error ? err.message : String(err));
      }
      renderInspectSheet();
      render(false);
    })();
    return;
  }
  if (data.poolNodeId && routeUi.poolSheet) {
    syncPoolDraftFromDom();
    const node = (routeUi.poolSheet.subNodes || []).find((item) => item.id === data.poolNodeId);
    if (node && !node.unsupported) node.enabled = Boolean(e.target.checked);
    renderProxyPoolSheet();
    return;
  }
  if (data.poolAccountKey && routeUi.poolSheet) {
    syncPoolDraftFromDom();
    routeUi.poolSheet.accountKeys[data.poolAccountKey] = Boolean(e.target.checked);
    renderProxyPoolSheet();
    return;
  }
  if (data.poolBindKey && data.poolBindPool) {
    const poolId = data.poolBindPool;
    const map = routeUi.bindingDrafts[poolId] || {};
    map[data.poolBindKey] = Boolean(e.target.checked);
    routeUi.bindingDrafts[poolId] = map;
    render(false);
    return;
  }
  if (data.routeClashGroup) {
    void handleRouteClashGroupSelect(data.routeClashGroup, e.target.value);
    return;
  }
  if (id === "providerSelect" && addDraft) {
    addDraft.providerId = e.target.value;
    return;
  }
  if (id === "proxyPoolSelect" && inspectDraft) {
    inspectDraft.proxyPoolId = e.target.value;
    inspectDraft.proxyPoolNodeId = "";
    inspectDraft.probe = null;
    inspectDraft.error = "";
    renderInspectSheet();
    return;
  }
  if (id === "proxyPoolNodeSelect" && inspectDraft) {
    inspectDraft.proxyPoolNodeId = e.target.value;
    inspectDraft.probe = null;
    inspectDraft.error = "";
    renderInspectSheet();
    return;
  }
  if (id === "poolBypassTun" && routeUi.poolSheet) {
    routeUi.poolSheet.bypassTun = Boolean(e.target.checked);
    return;
  }
  if (id === "poolDynamicRotating" && routeUi.poolSheet) {
    routeUi.poolSheet.dynamicRotating = Boolean(e.target.checked);
    return;
  }
  if (id === "poolIpv6" && routeUi.poolSheet) {
    routeUi.poolSheet.ipv6Enabled = Boolean(e.target.checked);
    return;
  }
  if (id === "routeProxyPoolSelect" && routeUi.routeDraft) {
    syncRouteDraftFromDom();
    routeUi.routeDraft.proxyPoolNodeId = "";
    routeUi.routeDraft.probe = null;
    routeUi.routeDraft.error = "";
    renderRouteConfigSheet();
    return;
  }
  if (id === "routeProxyNodeSelect" && routeUi.routeDraft) {
    routeUi.routeDraft.proxyPoolNodeId = e.target.value;
    routeUi.routeDraft.probe = null;
    routeUi.routeDraft.error = "";
    return;
  }
  if (id === "relayEnabled" && routeUi.relaySheet) {
    routeUi.relaySheet.enabled = Boolean(e.target.checked);
    routeUi.relaySheet.error = "";
    return;
  }
  if (id === "relayPoolSelect" && routeUi.relaySheet) {
    routeUi.relaySheet.poolId = e.target.value;
    routeUi.relaySheet.nodeId = "";
    routeUi.relaySheet.error = "";
    renderRelaySheet();
    return;
  }
  if (id === "relayNodeSelect" && routeUi.relaySheet) {
    routeUi.relaySheet.nodeId = e.target.value;
    routeUi.relaySheet.error = "";
    return;
  }
  if (id === "relayBypassTun" && routeUi.relaySheet) {
    routeUi.relaySheet.bypassTun = Boolean(e.target.checked);
    routeUi.relaySheet.error = "";
    return;
  }
  if (id === "noteGroupSelect" && noteDraft) {
    noteDraft.targetGroupId = e.target.value;
    return;
  }
  if (id === "backupIncludeProxy" && backupDraft) {
    backupDraft.includeProxy = e.target.checked;
    return;
  }
  if (id === "backupFile" && backupDraft && e.target.files?.[0]) {
    const file = e.target.files[0];
    backupDraft.fileName = file.name;
    const reader = new FileReader();
    reader.onload = () => {
      backupDraft.fileText = String(reader.result || "");
      renderBackupImportSheet();
    };
    reader.onerror = () => {
      sheetError = "读取备份文件失败";
      renderBackupImportSheet();
    };
    reader.readAsText(file);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (!preferences.hidden && $("shade").hidden) {
    if (e.key === "Escape") {
      e.preventDefault();
      if ($("prefQuery").value) {
        $("prefQuery").value = "";
        filterPrefs();
      } else if (compactPrefs() && !preferences.classList.contains("showCategories")) {
        act("categories");
      } else exitSettings();
    } else if ((e.metaKey || e.ctrlKey) && ["k", "f"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      if (compactPrefs()) preferences.classList.add("showCategories");
      $("prefQuery").focus();
      $("prefQuery").select();
    } else if (e.key === "Enter" && e.target === $("prefQuery")) {
      e.preventDefault();
      $("prefList").querySelector("button")?.click();
    } else if (
      e.key === "Enter" &&
      (e.target?.id === "prefWarmLimitInput" || e.target?.id === "prefIdleReclaimInput")
    ) {
      e.preventDefault();
      if (e.target.id === "prefWarmLimitInput") void applyWarmDesktopViews(e.target.value);
      else void applyIdleReclaimMins(e.target.value);
    } else if (e.key === "Tab") {
      const els = [...preferences.querySelectorAll("input,button:not(:disabled)")].filter(
        (node) => node.getClientRects().length,
      );
      if (
        !els.includes(e.target) ||
        (e.shiftKey ? e.target === els[0] : e.target === els[els.length - 1])
      ) {
        e.preventDefault();
        (e.shiftKey ? els[els.length - 1] : els[0])?.focus();
      }
    }
    return;
  }
  if (!$("shade").hidden) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeSheet();
    }
    if (e.key === "Tab") {
      const els = [...$("sheet").querySelectorAll("button:not(:disabled),input:not(:disabled),textarea,select,summary")].filter(
        (node) => node.getClientRects().length,
      );
      if (!els.length) return;
      if (e.shiftKey && e.target === els[0]) {
        e.preventDefault();
        els[els.length - 1].focus();
      } else if (!e.shiftKey && e.target === els[els.length - 1]) {
        e.preventDefault();
        els[0].focus();
      }
    }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === ",") {
    e.preventDefault();
    enterSettings();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    searchSheet();
    return;
  }
  if (e.key === "Escape" && innerWidth <= 760) {
    $("app").classList.add("folded");
    render(false);
    scheduleNativeSync();
    return;
  }
  const target = e.target;
  if (target.id === "draft" && e.key === "Enter") {
    const mod = e.metaKey || e.ctrlKey;
    const want = uiPrefs.enterSend ? !e.shiftKey && !mod : mod && !e.shiftKey;
    if (want) {
      e.preventDefault();
      if (!e.repeat) void sendCurrent();
    }
  }
});

// Window dragging uses the real backend command; synthetic traffic lights were removed.
document.addEventListener("mousedown", (e) => {
  if (e.button !== 0 || sheetOpenBool()) return;
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (target.closest("button, a, input, textarea, select, [role=button], [data-act]")) return;
  const dragArea = target.closest(".brand, #head");
  if (!dragArea) return;
  if (snapshot()?.platform === "windows" || snapshot()?.platform === "macos") {
    if (e.detail === 2) void invoke("window_control", { action: "toggle_maximize" }).catch(() => {});
    else void invoke("window_control", { action: "start_dragging" }).catch(() => {});
  }
});

function sheetOpenBool() {
  return !$("shade").hidden || !preferences.hidden;
}

window.addEventListener("resize", () => {
  if (!preferences.hidden) {
    if (!compactPrefs()) preferences.classList.remove("showCategories");
    paintAbout();
  }
  const narrow = innerWidth <= 760;
  if (narrow !== wasNarrow) {
    wasNarrow = narrow;
    $("app").classList.toggle("folded", narrow);
    sidebar();
  }
  draw();
  scheduleNativeSync();
});

// Draggable sidebar resizer (220px..420px), persists in uiPrefs and syncs native WebView bounds.
{
  const resizer = $("sideResizer");
  if (resizer) {
    let dragging = false;
    let dragPointerId = null;
    let startX = 0;
    let startWidth = SIDEBAR_DEFAULT_WIDTH;
    let rafId = 0;
    const onMove = (ev) => {
      if (!dragging) return;
      const maxForViewport = Math.max(220, Math.min(420, Math.floor(innerWidth - 360)));
      const next = Math.min(maxForViewport, clampSidebarWidth(startWidth + (ev.clientX - startX)));
      applySidebarWidth(next);
      if (!rafId) {
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          void syncNativeNow();
        });
      }
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      if (dragPointerId !== null) {
        try {
          resizer.releasePointerCapture(dragPointerId);
        } catch {
          // ignore release errors if capture already ended
        }
        dragPointerId = null;
      }
      $("app").classList.remove("resizing");
      resizer.removeEventListener("pointermove", onMove);
      resizer.removeEventListener("pointerup", onUp);
      resizer.removeEventListener("pointercancel", onUp);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      saveUiPrefs();
      void syncNativeNow();
    };
    resizer.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || innerWidth <= 760 || $("app").classList.contains("folded")) return;
      ev.preventDefault();
      ev.stopPropagation();
      dragging = true;
      startX = ev.clientX;
      startWidth = $("side")?.getBoundingClientRect().width || uiPrefs.sidebarWidth || SIDEBAR_DEFAULT_WIDTH;
      dragPointerId = typeof ev.pointerId === "number" ? ev.pointerId : null;
      if (dragPointerId !== null) {
        try {
          resizer.setPointerCapture(dragPointerId);
        } catch {
          // synthetic events in tests may not have an active pointer id
        }
      }
      $("app").classList.add("resizing");
      resizer.addEventListener("pointermove", onMove);
      resizer.addEventListener("pointerup", onUp);
      resizer.addEventListener("pointercancel", onUp);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    resizer.addEventListener("dblclick", () => {
      applySidebarWidth(SIDEBAR_DEFAULT_WIDTH);
      saveUiPrefs();
      void syncNativeNow();
    });
  }
}

// Pointer-based account drag sorting (avoids macOS WKWebView native HTML5 DnD conflicts).
let suppressSideClick = false;

function clearAccountDropHighlight() {
  const side = $("side");
  if (!side) return;
  side
    .querySelectorAll(".acctRow.dropBefore, .acctRow.dropAfter")
    .forEach((row) => row.classList.remove("dropBefore", "dropAfter"));
  side
    .querySelectorAll(".acctGroupHead.dropInto")
    .forEach((head) => head.classList.remove("dropInto"));
}

function resolveAccountDropTarget(ev, drag) {
  const side = $("side");
  if (!side) return null;
  const sideRect = side.getBoundingClientRect();
  const listRect = $("lists")?.getBoundingClientRect() || null;
  const tolX = 24;
  const withinSide =
    ev.clientX >= sideRect.left - tolX &&
    ev.clientX <= sideRect.right + tolX &&
    ev.clientY >= sideRect.top &&
    ev.clientY <= sideRect.bottom;
  const withinList =
    !listRect || (ev.clientY >= listRect.top && ev.clientY <= listRect.bottom);
  if (!withinSide || !withinList) return null;
  const heads = [...side.querySelectorAll(".acctGroupHead")];
  for (const head of heads) {
    const rect = head.getBoundingClientRect();
    if (
      rect.height > 0 &&
      ev.clientY >= rect.top &&
      ev.clientY <= rect.bottom &&
      ev.clientX >= rect.left - tolX &&
      ev.clientX <= rect.right + tolX
    ) {
      const groupId = normalizeSidebarGroup(head.dataset.groupId);
      return {
        targetKey: groupId,
        placement: "intoGroup",
        targetGroupOverride: groupId,
        head,
      };
    }
  }
  const ownRow =
    side.querySelector(`.acctRow[data-account-key="${CSS.escape(drag.key)}"]`) || drag.row;
  if (ownRow) {
    const rect = ownRow.getBoundingClientRect();
    if (rect.height > 0 && ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
      return null;
    }
  }
  const rows = [...side.querySelectorAll(".acctRow")].filter(
    (row) => row.dataset.accountKey !== drag.key && !row.classList.contains("dragging"),
  );
  if (!rows.length) {
    if (!heads.length) return null;
    let best = null;
    let bestDist = Infinity;
    for (const head of heads) {
      const rect = head.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const mid = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(ev.clientY - mid);
      if (dist <= rect.height / 2 + 12 && dist < bestDist) {
        bestDist = dist;
        best = head;
      }
    }
    if (!best) return null;
    const groupId = normalizeSidebarGroup(best.dataset.groupId);
    return {
      targetKey: groupId,
      placement: "intoGroup",
      targetGroupOverride: groupId,
      head: best,
    };
  }
  let targetRow = null;
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    if (
      rect.height > 0 &&
      ev.clientY >= rect.top &&
      ev.clientY <= rect.bottom &&
      ev.clientX >= rect.left - tolX &&
      ev.clientX <= rect.right + tolX
    ) {
      targetRow = row;
      break;
    }
  }
  if (!targetRow) {
    let bestDist = Infinity;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const mid = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(ev.clientY - mid);
      if (dist <= rect.height / 2 + 24 && dist < bestDist) {
        bestDist = dist;
        targetRow = row;
      }
    }
  }
  if (!targetRow) return null;
  const rect = targetRow.getBoundingClientRect();
  const placement = ev.clientY < rect.top + rect.height / 2 ? "before" : "after";
  return {
    targetKey: targetRow.dataset.accountKey || "",
    placement,
    targetGroupOverride: undefined,
    row: targetRow,
  };
}

function applyAccountDropHighlight(drop) {
  clearAccountDropHighlight();
  if (!drop) return;
  if (drop.head) drop.head.classList.add("dropInto");
  else if (drop.row) {
    drop.row.classList.add(drop.placement === "before" ? "dropBefore" : "dropAfter");
  }
}

async function applyAccountDrop(dragKey, drop) {
  if (!dragKey || !drop || sidebarOrderBusy) return;
  const result = computeDropAccountOrder(
    snapshot()?.accounts || [],
    dragKey,
    drop.targetKey,
    drop.placement,
    drop.targetGroupOverride,
  );
  if (!result.groupChanged && !result.orderChanged) return;
  const acc = accountByKey(dragKey);
  if (!acc) return;
  sidebarOrderBusy = true;
  try {
    if (result.groupChanged) {
      const groupRes = await controller.setAccountSidebarGroup(acc, result.nextGroup);
      if (!groupRes.ok) {
        toast(`调整分组失败：${shortError(groupRes.error)}`);
        render(false);
        return;
      }
    }
    if (result.groupChanged || result.orderChanged) {
      const orderRes = await controller.reorderAllAccounts(result.orderedKeys);
      if (!orderRes.ok) {
        toast(`调整顺序失败：${shortError(orderRes.error)}`);
        render(false);
        return;
      }
    }
    render(false);
  } finally {
    sidebarOrderBusy = false;
  }
}

{
  const side = $("side");
  if (side) {
    side.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || sheetOpenBool()) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      const row = target.closest(".acctRow");
      if (!row || !row.dataset.accountKey) return;
      if (target.closest("button:not(.pick), [data-act]:not(.pick)")) return;
      if (acctDrag) return;
      acctDrag = {
        pointerId: typeof ev.pointerId === "number" ? ev.pointerId : null,
        startX: ev.clientX,
        startY: ev.clientY,
        key: row.dataset.accountKey,
        row,
        active: false,
        drop: null,
        lastDropKey: "",
      };
      suppressSideClick = false;
    });
    side.addEventListener(
      "click",
      (ev) => {
        if (!suppressSideClick) return;
        suppressSideClick = false;
        ev.preventDefault();
        ev.stopPropagation();
      },
      true,
    );
  }
  const onMove = (ev) => {
    if (!acctDrag) return;
    if (
      acctDrag.pointerId !== null &&
      typeof ev.pointerId === "number" &&
      ev.pointerId !== acctDrag.pointerId
    ) {
      return;
    }
    const dx = ev.clientX - acctDrag.startX;
    const dy = ev.clientY - acctDrag.startY;
    if (!acctDrag.active) {
      if (Math.hypot(dx, dy) <= 6) return;
      acctDrag.active = true;
      suppressSideClick = true;
      $("app")?.classList.add("acctDragging");
      const currentRow = $("side")?.querySelector(
        `.acctRow[data-account-key="${CSS.escape(acctDrag.key)}"]`,
      );
      if (currentRow) {
        acctDrag.row = currentRow;
        currentRow.classList.add("dragging");
      }
      if (acctDrag.row && acctDrag.pointerId !== null) {
        try {
          acctDrag.row.setPointerCapture(acctDrag.pointerId);
        } catch {
          // synthetic pointer events may not have an active pointer id
        }
      }
    }
    if (typeof ev.preventDefault === "function") ev.preventDefault();
    const drop = resolveAccountDropTarget(ev, acctDrag);
    const stamp = drop
      ? `${drop.placement}:${drop.targetKey}:${drop.row ? drop.row.dataset.accountKey : ""}`
      : "";
    if (stamp !== acctDrag.lastDropKey) {
      acctDrag.drop = drop;
      acctDrag.lastDropKey = stamp;
      applyAccountDropHighlight(drop);
    }
  };
  const finish = (ev, cancelled) => {
    if (!acctDrag) return;
    if (
      acctDrag.pointerId !== null &&
      typeof ev?.pointerId === "number" &&
      ev.pointerId !== acctDrag.pointerId
    ) {
      return;
    }
    const drag = acctDrag;
    acctDrag = null;
    clearAccountDropHighlight();
    $("app")?.classList.remove("acctDragging");
    drag.row?.classList.remove("dragging");
    if (drag.row && drag.pointerId !== null) {
      try {
        drag.row.releasePointerCapture(drag.pointerId);
      } catch {
        // ignore release errors
      }
    }
    if (sidebarRenderDeferred) {
      sidebarRenderDeferred = false;
      sidebar();
    }
    if (!drag.active) return;
    const shouldSuppress = suppressSideClick;
    setTimeout(() => {
      if (suppressSideClick === shouldSuppress) suppressSideClick = false;
    }, 0);
    if (cancelled || !drag.drop) return;
    void applyAccountDrop(drag.key, drag.drop);
  };
  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", (ev) => finish(ev, false));
  window.addEventListener("pointercancel", (ev) => finish(ev, true));
}

// ---------- boot ----------

applySidebarWidth(uiPrefs.sidebarWidth);
applyThemeClass();
$("app").classList.toggle("folded", innerWidth <= 760);
renderBoot();
void (async () => {
  await controller.start();
  render(false);
  if (snapshot()) {
    applyThemeClass();
    void controller.setTheme(night ? "dark" : "light");
  }
})();
