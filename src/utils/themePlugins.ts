import type {
  ThemePluginPackage,
  ThemePluginPreview,
  ThemePluginPreviewPalette,
  ThemePluginTokenSets,
} from "../types";

/**
 * multi-muse 前端插件化主题引擎。
 * - 4 套官方内置主题（Alma Graphite / Alma Soft Dark + 2 套复古示例）+ 本地用户主题插件
 * - Token / CSS 前端纵深消毒与限制（含受保护布局变量覆写拦截）
 * - 不可破坏的 5 条原生 WebView 几何红线守卫（Alma 侧栏体系）
 * - 持久化与冷启动缓存
 */

export const DEFAULT_THEME_PLUGIN_ID = "default";
export const THEME_PLUGIN_STORAGE_KEY = "multimuse_theme_plugin";
export const THEME_PLUGIN_CACHE_KEY = "multimuse_theme_plugin_cache";
export const THEME_TOKEN_STYLE_ID = "mm-theme-plugin-tokens";
export const THEME_CSS_STYLE_ID = "mm-theme-plugin-css";
export const THEME_GUARD_STYLE_ID = "mm-theme-geometry-guard";
export const THEME_PLUGIN_SCHEMA_VERSION = 1;

const BUILTIN_THEME_IDS = ["default", "alma-soft-dark", "retro-platinum", "retro-instrument"] as const;
const MAX_PLUGIN_ID_LEN = 48;
const MAX_TOKEN_KEY_LEN = 64;
const MAX_TOKEN_VALUE_CHARS = 256;
const MAX_CSS_BYTES = 256 * 1024;
const MAX_PREVIEW_COLOR_CHARS = 256;
const MAX_CACHE_CHARS = 600 * 1024;
const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

const PLATINUM_CSS = `:root[data-theme-plugin="retro-platinum"] .wx-stage-header,
:root[data-theme-plugin="retro-platinum"] .wx-search-bar {
  background-color: var(--mm-header-bg);
  background-image: repeating-linear-gradient(180deg, rgba(0, 0, 0, 0.05) 0 1px, transparent 1px 3px);
}
:root[data-theme-plugin="retro-platinum"][data-theme="dark"] .wx-stage-header,
:root[data-theme-plugin="retro-platinum"][data-theme="dark"] .wx-search-bar {
  background-image: repeating-linear-gradient(180deg, rgba(255, 255, 255, 0.045) 0 1px, transparent 1px 3px);
}
:root[data-theme-plugin="retro-platinum"] .alma-composer-card,
:root[data-theme-plugin="retro-platinum"] .alma-sidebar .wx-plus-btn,
:root[data-theme-plugin="retro-platinum"] .alma-sidebar .wx-cmd-trigger-btn,
:root[data-theme-plugin="retro-platinum"] .alma-sidebar .btn:not(.primary):not(.danger):not(.danger-outline) {
  border-radius: var(--mm-radius);
  box-shadow: var(--mm-bevel, inset 1px 1px 0 #ffffff);
}
:root[data-theme-plugin="retro-platinum"] .alma-composer-card .wx-composer-input,
:root[data-theme-plugin="retro-platinum"] .wx-search-box,
:root[data-theme-plugin="retro-platinum"] .modal-input {
  border-radius: var(--mm-radius-sm);
  box-shadow: inset 1px 1px 0 rgba(0, 0, 0, 0.06);
}
:root[data-theme-plugin="retro-platinum"] .wx-chat-row.active,
:root[data-theme-plugin="retro-platinum"] .wx-contact-row.active,
:root[data-theme-plugin="retro-platinum"] .wx-contact-row.account-row.active {
  background: var(--mm-list-active);
  color: var(--mm-list-active-text, var(--mm-bubble-user-text));
  box-shadow: inset 2px 0 0 var(--mm-accent);
}`;

const INSTRUMENT_CSS = `:root[data-theme-plugin="retro-instrument"] .desktop-shell.wx-desktop,
:root[data-theme-plugin="retro-instrument"] .wx-mobile {
  background-image:
    linear-gradient(color-mix(in srgb, var(--mm-border) 46%, transparent) 1px, transparent 1px),
    linear-gradient(90deg, color-mix(in srgb, var(--mm-border) 46%, transparent) 1px, transparent 1px);
  background-size: 24px 24px;
}
:root[data-theme-plugin="retro-instrument"] .wx-search-box,
:root[data-theme-plugin="retro-instrument"] .modal-input,
:root[data-theme-plugin="retro-instrument"] .alma-composer-card,
:root[data-theme-plugin="retro-instrument"] .wx-composer-card {
  border-radius: var(--mm-radius-sm);
  box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.24), inset 0 0 0 1px var(--mm-border);
}
:root[data-theme-plugin="retro-instrument"] .wx-chat-row.active,
:root[data-theme-plugin="retro-instrument"] .wx-contact-row.active,
:root[data-theme-plugin="retro-instrument"] .wx-contact-row.account-row.active {
  background: var(--mm-list-active);
  color: var(--mm-list-active-text, var(--mm-text));
  box-shadow: inset 2px 0 0 var(--mm-accent-signal, var(--mm-accent));
}
:root[data-theme-plugin="retro-instrument"] .wx-quota-text,
:root[data-theme-plugin="retro-instrument"] .wx-quota-ring-val,
:root[data-theme-plugin="retro-instrument"] .quota-warning-badge,
:root[data-theme-plugin="retro-instrument"] .wx-quota-popover,
:root[data-theme-plugin="retro-instrument"] .wx-quota-popover-note {
  font-variant-numeric: tabular-nums;
}`;

export const THEME_GEOMETRY_GUARD_LAYER = "mm-guard";
/**
 * Alma 5 条几何红线（`@layer mm-guard` 高于所有未分层插件 `!important`）：
 * 1. 顶栏固定 42px；2. WebView 挂载孔透明；3. 详情抽屉固定 258px；
 * 4. 内置浏览器分栏拖条固定 8px；5. 侧栏 / 中列折叠态必须归零（含左右边框宽）。
 */
export const THEME_GEOMETRY_GUARD_CSS = `@layer mm-guard {
.wx-stage-header { height: 42px !important; min-height: 42px !important; max-height: 42px !important; flex: 0 0 42px !important; margin-top: 0 !important; margin-bottom: 0 !important; box-sizing: border-box !important; }
.wx-webview-mount-hole { background: transparent !important; background-color: transparent !important; background-image: none !important; }
.wx-detail-drawer { width: 258px !important; min-width: 258px !important; max-width: 258px !important; flex: 0 0 258px !important; box-sizing: border-box !important; margin-left: 0 !important; margin-right: 0 !important; }
#bb-split-resizer, .bb-split-resizer { width: 8px !important; min-width: 8px !important; max-width: 8px !important; flex: 0 0 8px !important; box-sizing: border-box !important; }
.alma-sidebar.is-collapsed, .wx-middle-col.is-collapsed { width: 0 !important; min-width: 0 !important; max-width: 0 !important; flex: 0 0 0px !important; padding: 0 !important; margin: 0 !important; border-right-width: 0 !important; border-left-width: 0 !important; box-shadow: none !important; box-sizing: border-box !important; }
}`;

/** Alma Graphite Light（对照 yetone/alma `theme.go` `Light()`，无彩色石墨体系）。 */
const DEFAULT_LIGHT_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#f4f4f6",
  "--mm-list-bg": "#f4f4f6",
  "--mm-header-bg": "#ffffff",
  "--mm-stage-bg": "#ffffff",
  "--mm-card-bg": "#ffffff",
  "--mm-input-bg": "#f1f1f4",
  "--mm-list-hover": "#e9e9ee",
  "--mm-list-active": "#ffffff",
  "--mm-list-active-text": "#1c1c21",
  "--mm-border": "#e3e3e8",
  "--mm-border-strong": "#d1d1d9",
  "--mm-text": "#1c1c21",
  "--mm-text-sub": "#4b4b53",
  "--mm-text-muted": "#6c6c75",
  "--mm-accent": "#45474e",
  "--mm-accent-hover": "#2f3137",
  "--mm-accent-fg": "#ffffff",
  "--mm-bubble-user": "#f1f1f4",
  "--mm-bubble-user-text": "#1c1c21",
  "--mm-bubble-ai": "transparent",
  "--mm-drawer-bg": "#f7f7f9",
  "--mm-composer-bg": "#ffffff",
  "--mm-online": "#22c55e",
  "--mm-radius": "10px",
  "--mm-radius-sm": "6px",
};

/** Alma Graphite Dark（对照 yetone/alma `theme.go` `Dark()`）。 */
const DEFAULT_DARK_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#161619",
  "--mm-list-bg": "#161619",
  "--mm-header-bg": "#1a1a1e",
  "--mm-stage-bg": "#1a1a1e",
  "--mm-card-bg": "#232327",
  "--mm-input-bg": "#242429",
  "--mm-list-hover": "#26262c",
  "--mm-list-active": "#27272d",
  "--mm-list-active-text": "#ededf1",
  "--mm-border": "#2e2e35",
  "--mm-border-strong": "#3d3d47",
  "--mm-text": "#ededf1",
  "--mm-text-sub": "#b9b9c1",
  "--mm-text-muted": "#93939d",
  "--mm-accent": "#c6c8ce",
  "--mm-accent-hover": "#dedfe4",
  "--mm-accent-fg": "#17181b",
  "--mm-bubble-user": "#27272d",
  "--mm-bubble-user-text": "#ededf1",
  "--mm-bubble-ai": "transparent",
  "--mm-drawer-bg": "#18181c",
  "--mm-composer-bg": "#222227",
  "--mm-online": "#34d399",
  "--mm-radius": "10px",
  "--mm-radius-sm": "6px",
};

/** Alma Soft Dark · 深色（对照 yetone/alma `theme.go` `SoftDark()`）。 */
const ALMA_SOFT_DARK_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#1e1e22",
  "--mm-list-bg": "#1e1e22",
  "--mm-header-bg": "#222226",
  "--mm-stage-bg": "#222226",
  "--mm-card-bg": "#2a2a2f",
  "--mm-input-bg": "#2e2e34",
  "--mm-list-hover": "#313138",
  "--mm-list-active": "#34343b",
  "--mm-list-active-text": "#e2e2e7",
  "--mm-border": "#383840",
  "--mm-border-strong": "#484852",
  "--mm-text": "#e2e2e7",
  "--mm-text-sub": "#b9b9c1",
  "--mm-text-muted": "#9898a3",
  "--mm-accent": "#c6c8ce",
  "--mm-accent-hover": "#dcdde2",
  "--mm-accent-fg": "#17181b",
  "--mm-bubble-user": "#2f2f36",
  "--mm-bubble-user-text": "#e2e2e7",
  "--mm-bubble-ai": "transparent",
  "--mm-drawer-bg": "#202024",
  "--mm-composer-bg": "#2a2a2f",
  "--mm-online": "#34d399",
  "--mm-radius": "10px",
  "--mm-radius-sm": "6px",
};

/** Alma Soft Dark · 浅色（Warm Paper 暖纸色，面向中文长文阅读）。 */
const ALMA_SOFT_LIGHT_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#f3f1ec",
  "--mm-list-bg": "#f3f1ec",
  "--mm-header-bg": "#fcfbf9",
  "--mm-stage-bg": "#fcfbf9",
  "--mm-card-bg": "#ffffff",
  "--mm-input-bg": "#eeece6",
  "--mm-list-hover": "#e8e5de",
  "--mm-list-active": "#ffffff",
  "--mm-list-active-text": "#22201d",
  "--mm-border": "#e2dfd7",
  "--mm-border-strong": "#ccc7bc",
  "--mm-text": "#22201d",
  "--mm-text-sub": "#545049",
  "--mm-text-muted": "#6c675e",
  "--mm-accent": "#4c4842",
  "--mm-accent-hover": "#35322e",
  "--mm-accent-fg": "#ffffff",
  "--mm-bubble-user": "#f0eee8",
  "--mm-bubble-user-text": "#22201d",
  "--mm-bubble-ai": "transparent",
  "--mm-drawer-bg": "#f7f5f0",
  "--mm-composer-bg": "#ffffff",
  "--mm-online": "#16a34a",
  "--mm-radius": "10px",
  "--mm-radius-sm": "6px",
};

const PLATINUM_LIGHT_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#e4e2dc",
  "--mm-list-bg": "#f4f2ec",
  "--mm-header-bg": "#e9e7e1",
  "--mm-stage-bg": "#ecebe6",
  "--mm-card-bg": "#faf8f3",
  "--mm-input-bg": "#f7f5ef",
  "--mm-list-hover": "#eae7df",
  "--mm-list-active": "#39485e",
  "--mm-list-active-text": "#f7f5ef",
  "--mm-border": "#b9b4a8",
  "--mm-border-strong": "#9c978b",
  "--mm-text": "#26251f",
  "--mm-text-sub": "#55524a",
  "--mm-text-muted": "#636058",
  "--mm-accent": "#2c4668",
  "--mm-accent-hover": "#223653",
  "--mm-accent-fg": "#f7f5ef",
  "--mm-bevel": "inset 1px 1px 0 #ffffff",
  "--mm-bubble-user": "#39485e",
  "--mm-bubble-user-text": "#f7f5ef",
  "--mm-bubble-ai": "#f4f2ec",
  "--mm-drawer-bg": "#f4f2ec",
  "--mm-composer-bg": "#f4f2ec",
  "--mm-online": "#1f7a4d",
  "--mm-radius": "3px",
  "--mm-radius-sm": "3px",
};

const PLATINUM_DARK_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#1a1b1e",
  "--mm-list-bg": "#212226",
  "--mm-header-bg": "#1e1f22",
  "--mm-stage-bg": "#16171a",
  "--mm-card-bg": "#26272b",
  "--mm-input-bg": "#2a2b30",
  "--mm-list-hover": "#2a2b30",
  "--mm-list-active": "#2b3442",
  "--mm-list-active-text": "#e8e5dc",
  "--mm-border": "#35373d",
  "--mm-border-strong": "#4a4d55",
  "--mm-text": "#e8e5dc",
  "--mm-text-sub": "#b0aea5",
  "--mm-text-muted": "#a09f98",
  "--mm-accent": "#9cb4d6",
  "--mm-accent-hover": "#b0c5e2",
  "--mm-accent-fg": "#10151d",
  "--mm-bevel": "inset 1px 1px 0 rgba(255, 255, 255, 0.07)",
  "--mm-bubble-user": "#2b3442",
  "--mm-bubble-user-text": "#e8e5dc",
  "--mm-bubble-ai": "#26272b",
  "--mm-drawer-bg": "#212226",
  "--mm-composer-bg": "#212226",
  "--mm-online": "#4cc38a",
  "--mm-radius": "3px",
  "--mm-radius-sm": "3px",
};

const INSTRUMENT_LIGHT_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#e9e3d8",
  "--mm-list-bg": "#f5f0e6",
  "--mm-header-bg": "#efe9de",
  "--mm-stage-bg": "#e5ded1",
  "--mm-card-bg": "#faf6ee",
  "--mm-input-bg": "#ebe4d7",
  "--mm-list-hover": "#e9e1d3",
  "--mm-list-active": "#e5dbc9",
  "--mm-list-active-text": "#231f1b",
  "--mm-border": "#cfc6b6",
  "--mm-border-strong": "#b3a894",
  "--mm-text": "#231f1b",
  "--mm-text-sub": "#4c4338",
  "--mm-text-muted": "#5f564a",
  "--mm-accent": "#a0450c",
  "--mm-accent-hover": "#8a3b0a",
  "--mm-accent-fg": "#ffffff",
  "--mm-accent-signal": "#b85316",
  "--mm-bubble-user": "#e5dbc9",
  "--mm-bubble-user-text": "#231f1b",
  "--mm-bubble-ai": "#faf6ee",
  "--mm-drawer-bg": "#f5f0e6",
  "--mm-composer-bg": "#f5f0e6",
  "--mm-online": "#2f7d4f",
  "--mm-radius": "4px",
  "--mm-radius-sm": "3px",
};

const INSTRUMENT_DARK_TOKENS: Record<string, string> = {
  "--mm-rail-bg": "#141312",
  "--mm-list-bg": "#1a1816",
  "--mm-header-bg": "#171615",
  "--mm-stage-bg": "#121110",
  "--mm-card-bg": "#211e1b",
  "--mm-input-bg": "#151413",
  "--mm-list-hover": "#211e1b",
  "--mm-list-active": "#2a221c",
  "--mm-list-active-text": "#f0ebe2",
  "--mm-border": "#2e2a26",
  "--mm-border-strong": "#443e37",
  "--mm-text": "#f0ebe2",
  "--mm-text-sub": "#bdb5a8",
  "--mm-text-muted": "#978f83",
  "--mm-accent": "#d97736",
  "--mm-accent-hover": "#e78a4b",
  "--mm-accent-fg": "#17120e",
  "--mm-accent-signal": "#d97736",
  "--mm-bubble-user": "#2a221c",
  "--mm-bubble-user-text": "#f0ebe2",
  "--mm-bubble-ai": "#201d1a",
  "--mm-drawer-bg": "#1a1816",
  "--mm-composer-bg": "#1a1816",
  "--mm-online": "#5cb878",
  "--mm-radius": "4px",
  "--mm-radius-sm": "3px",
};

const BUILTIN_THEME_RAW: ThemePluginPackage[] = [
  {
    schemaVersion: THEME_PLUGIN_SCHEMA_VERSION,
    id: "default",
    name: "Alma Graphite",
    nameZh: "Alma 极简石墨",
    description: "Achromatic graphite palette from Alma: pure white canvas, hairline borders and calm floating selection.",
    descriptionZh: "Alma 无彩色石墨体系：纯白画布、发丝线与安静的纯白浮卡选中态。",
    version: "1.1.0",
    author: "multi-muse",
    source: "builtin",
    modes: ["light", "dark"],
    preview: {
      light: { bg: "#ffffff", surface: "#f4f4f6", accent: "#45474e", text: "#1c1c21" },
      dark: { bg: "#1a1a1e", surface: "#232327", accent: "#c6c8ce", text: "#ededf1" },
    },
    tokens: { light: { ...DEFAULT_LIGHT_TOKENS }, dark: { ...DEFAULT_DARK_TOKENS } },
    css: "",
    warnings: [],
    dirPath: null,
  },
  {
    schemaVersion: THEME_PLUGIN_SCHEMA_VERSION,
    id: "alma-soft-dark",
    name: "Alma Soft Dark",
    nameZh: "Alma 柔和深灰",
    description: "Soft graphite dark and warm paper light tuned for long-form Chinese reading.",
    descriptionZh: "专为中文长文阅读调校的柔和深灰与暖白纸面主题",
    version: "1.0.0",
    author: "multi-muse",
    source: "builtin",
    modes: ["light", "dark"],
    preview: {
      light: { bg: "#fcfbf9", surface: "#f3f1ec", accent: "#4c4842", text: "#22201d" },
      dark: { bg: "#222226", surface: "#2a2a2f", accent: "#c6c8ce", text: "#e2e2e7" },
    },
    tokens: { light: { ...ALMA_SOFT_LIGHT_TOKENS }, dark: { ...ALMA_SOFT_DARK_TOKENS } },
    css: "",
    warnings: [],
    dirPath: null,
  },
  {
    schemaVersion: THEME_PLUGIN_SCHEMA_VERSION,
    id: "retro-platinum",
    name: "Retro Platinum",
    nameZh: "经典白金",
    description: "Classic Mac OS 9 paper bevels and NeXTSTEP graphite workstations.",
    descriptionZh: "Classic Mac OS 9 纸感斜切高光与 NeXTSTEP 暗炭工作站。",
    version: "1.0.0",
    author: "multi-muse",
    source: "builtin",
    modes: ["light", "dark"],
    preview: {
      light: { bg: "#e4e2dc", surface: "#f4f2ec", accent: "#39485e", text: "#26251f" },
      dark: { bg: "#1a1b1e", surface: "#212226", accent: "#9cb4d6", text: "#e8e5dc" },
    },
    tokens: { light: { ...PLATINUM_LIGHT_TOKENS }, dark: { ...PLATINUM_DARK_TOKENS } },
    css: PLATINUM_CSS,
    warnings: [],
    dirPath: null,
  },
  {
    schemaVersion: THEME_PLUGIN_SCHEMA_VERSION,
    id: "retro-instrument",
    name: "Retro Instrument",
    nameZh: "复古仪器",
    description: "Braun-inspired industrial panels on warm ceramic drafting paper.",
    descriptionZh: "Braun 工业仪器面板与温润陶土图纸，暖琥珀指示色。",
    version: "1.0.0",
    author: "multi-muse",
    source: "builtin",
    modes: ["light", "dark"],
    preview: {
      light: { bg: "#e9e3d8", surface: "#f5f0e6", accent: "#b85316", text: "#231f1b" },
      dark: { bg: "#141312", surface: "#1a1816", accent: "#d97736", text: "#f0ebe2" },
    },
    tokens: { light: { ...INSTRUMENT_LIGHT_TOKENS }, dark: { ...INSTRUMENT_DARK_TOKENS } },
    css: INSTRUMENT_CSS,
    warnings: [],
    dirPath: null,
  },
];

/* --------------------------------------------------------------------------
   CSS / token sanitization (mirrors backend theme_plugins.rs defense-in-depth)
   -------------------------------------------------------------------------- */

function stripCssComments(input: string): string {
  let out = "";
  let i = 0;
  let quote: '"' | "'" | null = null;
  while (i < input.length) {
    const ch = input[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === "\n" || ch === "\r") {
        // CSS strings cannot contain unescaped newlines; terminate to stay safe.
        quote = null;
      } else if (ch === quote) {
        quote = null;
      }
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "\\" && i + 1 < input.length) {
      out += ch + input[i + 1];
      i += 2;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      let j = i + 2;
      while (j + 1 < input.length && !(input[j] === "*" && input[j + 1] === "/")) j += 1;
      i = j + 1 < input.length ? j + 2 : input.length;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function decodeCssEscapes(input: string): string {
  const chars = Array.from(input);
  let out = "";
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if (c !== "\\") {
      out += c;
      i += 1;
      continue;
    }
    i += 1;
    if (i >= chars.length) {
      out += "\\";
      break;
    }
    const next = chars[i];
    if (next === "\n" || next === "\f") {
      i += 1;
      continue;
    }
    if (next === "\r") {
      i += 1;
      if (i < chars.length && chars[i] === "\n") i += 1;
      continue;
    }
    if (/[0-9a-fA-F]/.test(next)) {
      let value = 0;
      let count = 0;
      while (i < chars.length && count < 6 && /[0-9a-fA-F]/.test(chars[i])) {
        value = value * 16 + parseInt(chars[i], 16);
        i += 1;
        count += 1;
      }
      if (i < chars.length) {
        const ws = chars[i];
        if (ws === "\r") {
          i += 1;
          if (i < chars.length && chars[i] === "\n") i += 1;
        } else if (ws === " " || ws === "\t" || ws === "\n" || ws === "\f") {
          i += 1;
        }
      }
      if (value === 0 || value > 0x10ffff) out += "\uFFFD";
      else out += String.fromCodePoint(value);
      continue;
    }
    out += next;
    i += 1;
  }
  return out;
}

function normalizeCssForAudit(input: string): string {
  let current = input;
  for (let i = 0; i < 8; i += 1) {
    const stripped = stripCssComments(current);
    const decoded = decodeCssEscapes(stripped);
    if (decoded === current) break;
    current = decoded;
  }
  return current.toLowerCase();
}

function containsCssFunction(haystack: string, name: string): boolean {
  if (!name) return false;
  let from = 0;
  while (from <= haystack.length - name.length) {
    const idx = haystack.indexOf(name, from);
    if (idx < 0) return false;
    let j = idx + name.length;
    while (j < haystack.length && /\s/.test(haystack[j])) j += 1;
    if (haystack[j] === "(") return true;
    from = idx + 1;
  }
  return false;
}

function containsBehaviorProperty(haystack: string): boolean {
  return /(^|[^a-z0-9_-])behavior\s*:/.test(haystack);
}

function containsGuardLayer(haystack: string): boolean {
  return /@layer\b[^;{]*\bmm-guard\b/.test(haystack);
}

/**
 * 受保护的布局 Token / CSS 变量：由宿主（Alma 侧栏几何与 `getDesktopLeftPaneWidth()` 公式）独占写入，
 * 用户主题插件只能通过 `var(--mm-sidebar-w)` 之类只读引用消费，禁止赋值。
 */
const PROTECTED_LAYOUT_TOKEN_KEYS: ReadonlySet<string> = new Set(["--mm-sidebar-w", "--mm-topbar-h"]);
/** 受保护的布局自定义属性名，与 Rust `PROTECTED_LAYOUT_CUSTOM_PROPERTIES` 1:1 对齐。 */
const PROTECTED_LAYOUT_VAR_NAMES =
  "wx-rail-w|wx-list-w|wx-list-search-pl|wx-stage-header-pl|mm-sidebar-w|mm-topbar-h";
const PROTECTED_LAYOUT_VAR_DECL_RE = new RegExp(
  `--(?:${PROTECTED_LAYOUT_VAR_NAMES})\\s*:`
);
/**
 * `@property` 注册受保护布局变量（与 Rust `guarded_property_at_rule` 1:1 对齐）。
 * 规范化文本已去注释、解码转义并小写化，因此 `@pro/**\/perty`、`@\70 roperty`、`\2d\2d mm-sidebar-w`
 * 与大写写法都会命中；普通 `@property --mm-custom-angle { ... }` 不受影响。
 */
const PROTECTED_LAYOUT_PROPERTY_AT_RULE_RE = new RegExp(
  `@property\\s+--(?:${PROTECTED_LAYOUT_VAR_NAMES})(?![a-z0-9_-])`
);
const PROTECTED_LAYOUT_VAR_REASON =
  "禁止覆写受保护的布局变量（--wx-rail-w / --wx-list-w / --wx-list-search-pl / --wx-stage-header-pl / --mm-sidebar-w / --mm-topbar-h）";
const PROTECTED_LAYOUT_PROPERTY_REASON =
  "禁止通过 @property 注册受保护的布局变量（--wx-rail-w / --wx-list-w / --wx-list-search-pl / --wx-stage-header-pl / --mm-sidebar-w / --mm-topbar-h）";

const FORBIDDEN_URL_PATTERNS = [
  "https:",
  "http:",
  "//",
  "javascript:",
  "vbscript:",
  "file:",
  "data:text/",
  "data:image/svg",
] as const;

function forbiddenUrlReason(arg: string): string | null {
  const lower = arg.trim().toLowerCase();
  for (const pattern of FORBIDDEN_URL_PATTERNS) {
    if (lower.includes(pattern)) return pattern;
  }
  return null;
}

/** image-set() 复用与 url() / Rust 完全相同的禁用资源判定表。 */
function forbiddenImageSetReason(haystack: string): string | null {
  const needle = "image-set";
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    let j = idx + needle.length;
    while (j < haystack.length && /\s/.test(haystack[j])) j += 1;
    if (haystack[j] === "(") {
      let depth = 1;
      let k = j + 1;
      while (k < haystack.length && depth > 0) {
        if (haystack[k] === "(") depth += 1;
        else if (haystack[k] === ")") depth -= 1;
        k += 1;
      }
      const arg = haystack.slice(j + 1, depth === 0 ? k - 1 : k);
      const reason = forbiddenUrlReason(arg);
      if (reason) return reason;
      from = k;
      continue;
    }
    from = idx + 1;
  }
  return null;
}

/** Returns a human-readable reason when CSS is unsafe, otherwise null. */
export function auditThemeCss(css: string): string | null {
  const normalized = normalizeCssForAudit(css);
  const lower = normalized.toLowerCase();
  if (lower.includes("</style")) return "禁止闭合 style 标签（</style）";
  if (lower.includes("@import")) return "禁止使用 @import";
  if (lower.includes("-moz-binding")) return "禁止使用 -moz-binding";
  if (lower.includes("javascript:") || lower.includes("vbscript:")) {
    return "禁止使用脚本协议 URL";
  }
  if (containsCssFunction(normalized, "expression")) return "禁止使用 expression()";
  if (containsBehaviorProperty(normalized)) return "禁止使用 behavior";
  if (containsGuardLayer(normalized)) return "禁止在用户 CSS 中声明 @layer mm-guard";
  if (PROTECTED_LAYOUT_VAR_DECL_RE.test(normalized)) return PROTECTED_LAYOUT_VAR_REASON;
  if (PROTECTED_LAYOUT_PROPERTY_AT_RULE_RE.test(normalized)) return PROTECTED_LAYOUT_PROPERTY_REASON;
  const imageSetRemote = forbiddenImageSetReason(normalized);
  if (imageSetRemote) {
    return `image-set() 包含禁止的外部或不安全资源（${imageSetRemote}）`;
  }
  let i = 0;
  const needle = "url";
  while (i <= normalized.length - needle.length) {
    const idx = normalized.indexOf(needle, i);
    if (idx < 0) break;
    let j = idx + needle.length;
    while (j < normalized.length && /\s/.test(normalized[j])) j += 1;
    if (normalized[j] === "(") {
      const start = j + 1;
      const end = normalized.indexOf(")", start);
      const arg = end < 0 ? normalized.slice(start) : normalized.slice(start, end);
      const reason = forbiddenUrlReason(arg);
      if (reason) return `url() 包含禁止的外部或不安全资源（${reason}）`;
      i = end < 0 ? normalized.length : end + 1;
      continue;
    }
    i = idx + 1;
  }
  return null;
}

export interface ThemeCssSanitizeResult {
  css: string;
  blocked: boolean;
  reason?: string;
}

/** Strips comments, audits normalized syntax and blocks unsafe plugin CSS. */
export function sanitizeThemeCss(raw: unknown): ThemeCssSanitizeResult {
  if (typeof raw !== "string") return { css: "", blocked: false };
  if (raw.length > MAX_CSS_BYTES) {
    return { css: "", blocked: true, reason: "CSS 超过 256 KiB 上限" };
  }
  const cleaned = stripCssComments(raw);
  const reason = auditThemeCss(cleaned);
  if (reason) return { css: "", blocked: true, reason };
  return { css: cleaned.trim(), blocked: false };
}

function containsDangerousCssSyntax(lower: string, normalized: string): boolean {
  const banned = ["</style", "@import", "javascript:", "vbscript:", "-moz-binding"];
  for (const pattern of banned) {
    if (lower.includes(pattern) || normalized.includes(pattern)) return true;
  }
  if (containsCssFunction(lower, "expression") || containsCssFunction(normalized, "expression")) {
    return true;
  }
  if (containsCssFunction(lower, "url") || containsCssFunction(normalized, "url")) return true;
  if (containsBehaviorProperty(lower) || containsBehaviorProperty(normalized)) return true;
  if (containsGuardLayer(lower) || containsGuardLayer(normalized)) return true;
  if (PROTECTED_LAYOUT_VAR_DECL_RE.test(lower) || PROTECTED_LAYOUT_VAR_DECL_RE.test(normalized)) return true;
  if (PROTECTED_LAYOUT_PROPERTY_AT_RULE_RE.test(lower) || PROTECTED_LAYOUT_PROPERTY_AT_RULE_RE.test(normalized)) return true;
  if (forbiddenImageSetReason(lower) || forbiddenImageSetReason(normalized)) return true;
  return false;
}

export function isValidThemeTokenKey(key: unknown): key is string {
  if (typeof key !== "string") return false;
  if (key.length > MAX_TOKEN_KEY_LEN || !key.startsWith("--mm-")) return false;
  if (PROTECTED_LAYOUT_TOKEN_KEYS.has(key)) return false;
  const rest = key.slice("--mm-".length);
  if (!rest) return false;
  return /^[a-z0-9-]+$/.test(rest);
}

export function sanitizeThemeTokenValue(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.includes("\r") || raw.includes("\n")) return null;
  const trimmed = raw.trim();
  if (!trimmed || Array.from(trimmed).length > MAX_TOKEN_VALUE_CHARS) return null;
  if (/[{};]/.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  const normalized = normalizeCssForAudit(trimmed);
  if (/[{};]/.test(normalized)) return null;
  if (containsDangerousCssSyntax(lower, normalized)) return null;
  return trimmed;
}

export function sanitizeThemeTokens(raw: unknown): ThemePluginTokenSets {
  const out: ThemePluginTokenSets = { light: {}, dark: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const source = raw as Partial<Record<"light" | "dark", unknown>>;
  for (const mode of ["light", "dark"] as const) {
    const bag = source[mode];
    if (!bag || typeof bag !== "object" || Array.isArray(bag)) continue;
    for (const [key, value] of Object.entries(bag as Record<string, unknown>)) {
      if (!isValidThemeTokenKey(key)) continue;
      const safe = sanitizeThemeTokenValue(value);
      if (safe !== null) out[mode][key] = safe;
    }
  }
  return out;
}

function sanitizePreviewColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.includes("\r") || raw.includes("\n")) return null;
  const trimmed = raw.trim();
  if (!trimmed || Array.from(trimmed).length > MAX_PREVIEW_COLOR_CHARS) return null;
  if (/[{};<>"'\\]/.test(trimmed)) return null;
  const lower = trimmed.toLowerCase();
  const normalized = normalizeCssForAudit(trimmed);
  if (containsDangerousCssSyntax(lower, normalized)) return null;
  return trimmed;
}

function sanitizePreviewPalette(raw: unknown): ThemePluginPreviewPalette | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Partial<Record<keyof ThemePluginPreviewPalette, unknown>>;
  const bg = sanitizePreviewColor(src.bg);
  const surface = sanitizePreviewColor(src.surface);
  const accent = sanitizePreviewColor(src.accent);
  const text = sanitizePreviewColor(src.text);
  if (bg === null || surface === null || accent === null || text === null) return null;
  return { bg, surface, accent, text };
}

function sanitizePreview(raw: unknown): ThemePluginPreview | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as { light?: unknown; dark?: unknown };
  const light = sanitizePreviewPalette(src.light);
  const dark = sanitizePreviewPalette(src.dark);
  if (!light && !dark) return null;
  return { light, dark };
}

export function isValidThemePluginId(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_PLUGIN_ID_LEN && PLUGIN_ID_RE.test(value);
}

export function isBuiltinThemePluginId(id: unknown): boolean {
  return typeof id === "string" && (BUILTIN_THEME_IDS as readonly string[]).includes(id);
}

interface SanitizePluginOptions {
  forceSource?: "builtin" | "user";
  allowBuiltinId?: boolean;
}

export function sanitizeThemePlugin(
  raw: unknown,
  options: SanitizePluginOptions = {}
): ThemePluginPackage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Partial<ThemePluginPackage>;
  const schemaVersion = src.schemaVersion;
  if (schemaVersion !== THEME_PLUGIN_SCHEMA_VERSION) return null;
  if (!isValidThemePluginId(src.id)) return null;
  const id = src.id;
  const builtinId = isBuiltinThemePluginId(id);
  if (builtinId && options.forceSource === "user") return null;
  if (builtinId && options.allowBuiltinId === false) return null;
  const source = options.forceSource ?? (builtinId ? "builtin" : "user");
  const name = typeof src.name === "string" ? src.name.trim() : "";
  if (!name) return null;
  const nameZh = typeof src.nameZh === "string" && src.nameZh.trim() ? src.nameZh.trim() : null;
  const description = typeof src.description === "string" ? src.description.trim() : "";
  const descriptionZh =
    typeof src.descriptionZh === "string" && src.descriptionZh.trim()
      ? src.descriptionZh.trim()
      : null;
  const version =
    typeof src.version === "string" && src.version.trim() ? src.version.trim() : "1.0.0";
  const author = typeof src.author === "string" ? src.author.trim() : "";
  const modesRaw = Array.isArray(src.modes) ? src.modes : [];
  const modes: Array<"light" | "dark"> = [];
  for (const mode of modesRaw) {
    if ((mode === "light" || mode === "dark") && !modes.includes(mode)) modes.push(mode);
  }
  if (modes.length === 0) modes.push("light", "dark");
  const preview = sanitizePreview(src.preview);
  const tokens = sanitizeThemeTokens(src.tokens);
  const cssResult = sanitizeThemeCss(src.css ?? "");
  const warnings = Array.isArray(src.warnings)
    ? src.warnings.filter((item): item is string => typeof item === "string").slice(0, 32)
    : [];
  if (cssResult.blocked && cssResult.reason) warnings.push(cssResult.reason);
  const dirPath =
    typeof src.dirPath === "string" && src.dirPath.trim() ? src.dirPath.trim() : null;
  return {
    schemaVersion: THEME_PLUGIN_SCHEMA_VERSION,
    id,
    name,
    nameZh,
    description,
    descriptionZh,
    version,
    author,
    source,
    modes,
    preview,
    tokens,
    css: cssResult.css,
    warnings,
    dirPath,
  };
}

function cloneThemePlugin(plugin: ThemePluginPackage): ThemePluginPackage {
  return {
    ...plugin,
    modes: [...plugin.modes],
    preview: plugin.preview
      ? {
          light: plugin.preview.light ? { ...plugin.preview.light } : plugin.preview.light,
          dark: plugin.preview.dark ? { ...plugin.preview.dark } : plugin.preview.dark,
        }
      : plugin.preview,
    tokens: { light: { ...plugin.tokens.light }, dark: { ...plugin.tokens.dark } },
    warnings: [...plugin.warnings],
  };
}

export const BUILTIN_THEME_PLUGINS: readonly ThemePluginPackage[] = BUILTIN_THEME_RAW.map((raw) => {
  const clean = sanitizeThemePlugin(raw, { forceSource: "builtin", allowBuiltinId: true });
  if (!clean) throw new Error(`invalid builtin theme plugin: ${raw.id}`);
  return clean;
});

export const DEFAULT_THEME_PLUGIN: ThemePluginPackage =
  BUILTIN_THEME_PLUGINS.find((plugin) => plugin.id === DEFAULT_THEME_PLUGIN_ID) ??
  BUILTIN_THEME_PLUGINS[0];

export function listBuiltinThemePlugins(): ThemePluginPackage[] {
  return BUILTIN_THEME_PLUGINS.map(cloneThemePlugin);
}

export function getBuiltinThemePlugin(id: string): ThemePluginPackage | null {
  const found = BUILTIN_THEME_PLUGINS.find((plugin) => plugin.id === id);
  return found ? cloneThemePlugin(found) : null;
}

export function mergeThemePlugins(userPlugins: unknown): ThemePluginPackage[] {
  const out = listBuiltinThemePlugins();
  const seen = new Set(out.map((plugin) => plugin.id));
  if (Array.isArray(userPlugins)) {
    for (const raw of userPlugins) {
      const plugin = sanitizeThemePlugin(raw, { forceSource: "user", allowBuiltinId: false });
      if (!plugin || seen.has(plugin.id)) continue;
      seen.add(plugin.id);
      out.push(plugin);
    }
  }
  return out;
}

export function resolveThemePlugin(
  installed: readonly ThemePluginPackage[],
  id: unknown
): ThemePluginPackage {
  if (typeof id === "string") {
    const found = installed.find((plugin) => plugin.id === id);
    if (found) return found;
  }
  const fallback = installed.find((plugin) => plugin.id === DEFAULT_THEME_PLUGIN_ID);
  if (fallback) return fallback;
  const builtinDefault = BUILTIN_THEME_PLUGINS.find(
    (plugin) => plugin.id === DEFAULT_THEME_PLUGIN_ID
  );
  return builtinDefault ?? DEFAULT_THEME_PLUGIN;
}

export function nextThemePlugin(
  installed: readonly ThemePluginPackage[],
  currentId: unknown
): ThemePluginPackage {
  const list = installed.length > 0 ? [...installed] : listBuiltinThemePlugins();
  if (list.length === 0) return DEFAULT_THEME_PLUGIN;
  let idx = list.findIndex((plugin) => plugin.id === currentId);
  if (idx < 0) idx = list.findIndex((plugin) => plugin.id === DEFAULT_THEME_PLUGIN_ID);
  if (idx < 0) idx = 0;
  return list[(idx + 1) % list.length];
}

export function themePluginDisplayName(
  plugin: ThemePluginPackage,
  language: string = "zh-CN"
): string {
  const isEn = typeof language === "string" && language.toLowerCase().startsWith("en");
  if (isEn) return (plugin.name || plugin.nameZh || plugin.id).trim();
  return (plugin.nameZh || plugin.name || plugin.id).trim();
}

export function themePluginDisplayDescription(
  plugin: ThemePluginPackage,
  language: string = "zh-CN"
): string {
  const isEn = typeof language === "string" && language.toLowerCase().startsWith("en");
  if (isEn) return (plugin.description || plugin.descriptionZh || plugin.name).trim();
  return (plugin.descriptionZh || plugin.description || plugin.nameZh || "").trim();
}

function pickPreviewColor(tokens: Record<string, string>, keys: string[], fallback: string): string {
  for (const key of keys) {
    const value = tokens[key];
    if (value) {
      const safe = sanitizePreviewColor(value);
      if (safe) return safe;
    }
  }
  return fallback;
}

export interface ResolvedThemePluginPreview {
  light: ThemePluginPreviewPalette;
  dark: ThemePluginPreviewPalette;
}

export function themePluginPreviewFor(plugin: ThemePluginPackage): ResolvedThemePluginPreview {
  const derive = (mode: "light" | "dark"): ThemePluginPreviewPalette => {
    const tokens = plugin.tokens?.[mode] ?? {};
    return {
      bg: pickPreviewColor(tokens, ["--mm-stage-bg", "--mm-bg", "--mm-rail-bg"], mode === "dark" ? "#1a1a1e" : "#ffffff"),
      surface: pickPreviewColor(tokens, ["--mm-card-bg", "--mm-surface", "--mm-list-bg"], mode === "dark" ? "#232327" : "#f4f4f6"),
      accent: pickPreviewColor(tokens, ["--mm-accent"], mode === "dark" ? "#c6c8ce" : "#45474e"),
      text: pickPreviewColor(tokens, ["--mm-text"], mode === "dark" ? "#ededf1" : "#1c1c21"),
    };
  };
  const light = plugin.preview?.light ? { ...plugin.preview.light } : derive("light");
  const dark = plugin.preview?.dark ? { ...plugin.preview.dark } : derive("dark");
  return { light, dark };
}

/* --------------------------------------------------------------------------
   Persistence & cold-start cache
   -------------------------------------------------------------------------- */

export interface ThemePluginStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function resolveStorage(storage?: ThemePluginStorage | null): ThemePluginStorage | null {
  if (storage) return storage;
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // storage unavailable or blocked
  }
  return null;
}

function removeStorageItem(store: ThemePluginStorage, key: string): void {
  try {
    if (typeof store.removeItem === "function") store.removeItem(key);
    else store.setItem(key, "");
  } catch {
    // ignore quota / privacy-mode errors
  }
}

export function loadActiveThemePluginId(storage?: ThemePluginStorage | null): string {
  const store = resolveStorage(storage);
  if (!store) return DEFAULT_THEME_PLUGIN_ID;
  try {
    const raw = store.getItem(THEME_PLUGIN_STORAGE_KEY);
    return isValidThemePluginId(raw) ? raw : DEFAULT_THEME_PLUGIN_ID;
  } catch {
    return DEFAULT_THEME_PLUGIN_ID;
  }
}

export function saveActiveThemePluginId(
  id: unknown,
  storage?: ThemePluginStorage | null
): string {
  const safe = isValidThemePluginId(id) ? id : DEFAULT_THEME_PLUGIN_ID;
  const store = resolveStorage(storage);
  if (!store) return safe;
  try {
    store.setItem(THEME_PLUGIN_STORAGE_KEY, safe);
  } catch {
    // ignore storage errors
  }
  return safe;
}

export function saveThemePluginCache(
  plugin: ThemePluginPackage | null,
  storage?: ThemePluginStorage | null
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  if (!plugin || plugin.source === "builtin" || isBuiltinThemePluginId(plugin.id)) {
    removeStorageItem(store, THEME_PLUGIN_CACHE_KEY);
    return;
  }
  const clean = sanitizeThemePlugin(plugin, { forceSource: "user", allowBuiltinId: false });
  if (!clean) {
    removeStorageItem(store, THEME_PLUGIN_CACHE_KEY);
    return;
  }
  const lightweight: ThemePluginPackage = {
    schemaVersion: THEME_PLUGIN_SCHEMA_VERSION,
    id: clean.id,
    name: clean.name,
    nameZh: clean.nameZh,
    description: clean.description,
    descriptionZh: clean.descriptionZh,
    version: clean.version,
    author: clean.author,
    source: "user",
    modes: clean.modes,
    preview: clean.preview,
    tokens: clean.tokens,
    css: clean.css,
    warnings: [],
    dirPath: null,
  };
  try {
    store.setItem(THEME_PLUGIN_CACHE_KEY, JSON.stringify(lightweight));
  } catch {
    // ignore quota errors
  }
}

export function loadThemePluginCache(
  storage?: ThemePluginStorage | null
): ThemePluginPackage | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(THEME_PLUGIN_CACHE_KEY);
    if (!raw || raw.length > MAX_CACHE_CHARS) return null;
    const parsed: unknown = JSON.parse(raw);
    const clean = sanitizeThemePlugin(parsed, { forceSource: "user", allowBuiltinId: false });
    if (!clean || clean.source !== "user") return null;
    return clean;
  } catch {
    return null;
  }
}

/** Synchronous cold-start resolution: builtin or cached last active user plugin. */
export function resolveInitialThemePlugin(
  storage?: ThemePluginStorage | null
): ThemePluginPackage {
  const activeId = loadActiveThemePluginId(storage);
  const builtin = getBuiltinThemePlugin(activeId);
  if (builtin) return builtin;
  const cached = loadThemePluginCache(storage);
  if (cached && cached.id === activeId) return cached;
  return cloneThemePlugin(DEFAULT_THEME_PLUGIN);
}

/** Reconciles stored id against the fresh installed list after IPC refresh. */
export function reconcileThemePluginSelection(
  installed: readonly ThemePluginPackage[],
  storage?: ThemePluginStorage | null
): ThemePluginPackage {
  const storedId = loadActiveThemePluginId(storage);
  const resolved = resolveThemePlugin(installed, storedId);
  if (resolved.id !== storedId) saveActiveThemePluginId(resolved.id, storage);
  saveThemePluginCache(resolved.source === "builtin" ? null : resolved, storage);
  return resolved;
}

/* --------------------------------------------------------------------------
   Runtime <style> injection + geometry guard
   -------------------------------------------------------------------------- */

const ALIAS_EXPANSION: Record<string, string[]> = {
  "--mm-bg": ["--mm-rail-bg", "--mm-stage-bg"],
  "--mm-surface": ["--mm-list-bg", "--mm-header-bg", "--mm-card-bg", "--mm-bubble-ai", "--mm-drawer-bg", "--mm-composer-bg"],
  "--mm-border-subtle": ["--mm-border", "--mm-border-strong"],
  "--mm-radius-sm": ["--mm-radius"],
};

function expandAliasTokens(tokens: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { ...tokens };
  for (const [alias, targets] of Object.entries(ALIAS_EXPANSION)) {
    if (!Object.hasOwn(out, alias)) continue;
    for (const target of targets) {
      if (!Object.hasOwn(out, target)) out[target] = `var(${alias})`;
    }
  }
  if (Object.hasOwn(out, "--mm-text")) {
    if (!Object.hasOwn(out, "--mm-text-sub")) out["--mm-text-sub"] = "var(--mm-text)";
    if (!Object.hasOwn(out, "--mm-text-muted")) out["--mm-text-muted"] = "var(--mm-text)";
  }
  if (Object.hasOwn(out, "--mm-accent") && !Object.hasOwn(out, "--mm-accent-hover")) {
    out["--mm-accent-hover"] = "var(--mm-accent)";
  }
  return out;
}

function formatTokenDeclarations(tokens: Record<string, string>): string {
  return Object.entries(tokens)
    .map(([key, value]) => `${key}: ${value};`)
    .join("\n");
}

/** Builds the token stylesheet for a plugin; exposed for tests and diagnostics. */
export function buildThemePluginTokensCss(plugin: ThemePluginPackage): string {
  const tokens = sanitizeThemeTokens(plugin.tokens);
  const selector = `:root[data-theme-plugin="${plugin.id}"]`;
  const blocks: string[] = [];
  const lightDecls = formatTokenDeclarations(expandAliasTokens(tokens.light));
  if (lightDecls) blocks.push(`${selector}:not([data-theme="dark"]) {\n${lightDecls}\n}`);
  const darkDecls = formatTokenDeclarations(expandAliasTokens(tokens.dark));
  if (darkDecls) blocks.push(`${selector}[data-theme="dark"] {\n${darkDecls}\n}`);
  return blocks.join("\n");
}

function findStyleElement(doc: Document, head: HTMLElement, id: string): HTMLElement | null {
  if (typeof doc.getElementById === "function") {
    const found = doc.getElementById(id);
    if (found) return found;
  }
  if (typeof head.querySelector === "function") {
    const found = head.querySelector(`#${id}`);
    if (found) return found as HTMLElement;
  }
  const children = (head as unknown as { children?: ArrayLike<{ id?: string }> }).children;
  if (children) {
    for (let i = 0; i < children.length; i += 1) {
      if (children[i]?.id === id) return children[i] as unknown as HTMLElement;
    }
  }
  return null;
}

function ensureStyleElement(doc: Document, head: HTMLElement, id: string): HTMLElement {
  const existing = findStyleElement(doc, head, id);
  if (existing) return existing;
  const el = doc.createElement("style");
  el.id = id;
  return el;
}

function appendToHead(head: HTMLElement, el: HTMLElement): void {
  if (typeof head.appendChild === "function") {
    head.appendChild(el);
  } else if (typeof head.append === "function") {
    head.append(el);
  }
}

/**
 * Applies a theme plugin to the document.
 * Maintains three <style> tags in strict order and guarantees the geometry guard
 * stays the last <style> in <head>.
 */
export function applyThemePlugin(
  plugin: ThemePluginPackage,
  docArg?: Document | null
): ThemePluginPackage {
  const raw = plugin as unknown as Partial<ThemePluginPackage> | null | undefined;
  const candidateId = raw && typeof raw === "object" ? raw.id : null;
  const safePlugin =
    sanitizeThemePlugin(plugin, {
      forceSource: isBuiltinThemePluginId(candidateId) ? "builtin" : "user",
      allowBuiltinId: isBuiltinThemePluginId(candidateId),
    }) ?? cloneThemePlugin(DEFAULT_THEME_PLUGIN);

  const doc =
    docArg ?? (typeof document !== "undefined" ? document : null);
  if (!doc) return safePlugin;
  const root = doc.documentElement;
  if (root?.dataset) root.dataset.themePlugin = safePlugin.id;

  const head = doc.head;
  if (!head) return safePlugin;

  const tokenStyle = ensureStyleElement(doc, head, THEME_TOKEN_STYLE_ID);
  const cssStyle = ensureStyleElement(doc, head, THEME_CSS_STYLE_ID);
  const guardStyle = ensureStyleElement(doc, head, THEME_GUARD_STYLE_ID);

  tokenStyle.textContent = buildThemePluginTokensCss(safePlugin);
  const cssResult = sanitizeThemeCss(safePlugin.css);
  cssStyle.textContent = cssResult.css;
  guardStyle.textContent = THEME_GEOMETRY_GUARD_CSS;

  appendToHead(head, tokenStyle);
  appendToHead(head, cssStyle);
  appendToHead(head, guardStyle);
  return safePlugin;
}
