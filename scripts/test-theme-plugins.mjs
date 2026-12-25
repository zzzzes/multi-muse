// Run with node scripts/test-theme-plugins.mjs. No browser or network required.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function createFakeDocument() {
  const head = {
    children: [],
    appendChild(el) {
      const existing = this.children.indexOf(el);
      if (existing >= 0) this.children.splice(existing, 1);
      this.children.push(el);
      return el;
    },
    append(el) {
      this.appendChild(el);
    },
    querySelector(sel) {
      if (!sel.startsWith("#")) return null;
      const id = sel.slice(1);
      return this.children.find((child) => child.id === id) ?? null;
    },
  };
  return {
    documentElement: { dataset: {} },
    head,
    createElement(tag) {
      return { tagName: String(tag).toUpperCase(), id: "", textContent: "" };
    },
    getElementById(id) {
      return head.children.find((child) => child.id === id) ?? null;
    },
  };
}

const vite = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const mod = await vite.ssrLoadModule("/src/utils/themePlugins.ts");
const { REPLY_SOUND_PRESETS } = await vite.ssrLoadModule("/src/constants/ui.ts");

// settingsModal.ts imports ../i18n, which touches document/localStorage/navigator at load time.
// Provide the smallest stubs only for the module evaluation, then remove them again.
const g = globalThis;
const stubs = {};
const defineStub = (key, value) => {
  stubs[key] = { had: Object.hasOwn(g, key), descriptor: Object.getOwnPropertyDescriptor(g, key) };
  Object.defineProperty(g, key, { value, configurable: true, writable: true });
};
defineStub("document", { documentElement: { lang: "" }, title: "" });
defineStub("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
defineStub("navigator", { language: "zh-CN" });
let settingsMod;
try {
  settingsMod = await vite.ssrLoadModule("/src/views/settingsModal.ts");
} finally {
  for (const key of Object.keys(stubs)) {
    const { had, descriptor } = stubs[key];
    if (had) Object.defineProperty(g, key, descriptor);
    else delete g[key];
  }
}
await vite.close();

const {
  DEFAULT_THEME_PLUGIN_ID,
  THEME_PLUGIN_STORAGE_KEY,
  THEME_PLUGIN_CACHE_KEY,
  THEME_TOKEN_STYLE_ID,
  THEME_CSS_STYLE_ID,
  THEME_GUARD_STYLE_ID,
  THEME_GEOMETRY_GUARD_CSS,
  listBuiltinThemePlugins,
  mergeThemePlugins,
  resolveThemePlugin,
  nextThemePlugin,
  applyThemePlugin,
  buildThemePluginTokensCss,
  sanitizeThemeCss,
  sanitizeThemeTokenValue,
  sanitizeThemeTokens,
  isValidThemeTokenKey,
  themePluginDisplayName,
  themePluginPreviewFor,
  loadActiveThemePluginId,
  saveActiveThemePluginId,
  saveThemePluginCache,
  loadThemePluginCache,
  resolveInitialThemePlugin,
  reconcileThemePluginSelection,
  getBuiltinThemePlugin,
  isBuiltinThemePluginId,
} = mod;

const {
  renderSettingsModalHtml,
  setSettingsSearchQuery,
  getSettingsSearchQuery,
  matchesSettingsQuery,
  normalizeSettingsQuery,
  applySettingsSearchLive,
  ALMA_SETTINGS_MODAL_CLASS,
  SETTINGS_SEARCH_INPUT_ID,
  SETTINGS_SEARCH_BLOCK_ATTR,
  SETTINGS_SEARCH_EMPTY_CLASS,
  SETTINGS_SEARCH_CLEAR_ATTR,
} = settingsMod;

const BUILTIN_IDS = ["default", "alma-soft-dark", "retro-platinum", "retro-instrument"];
const REQUIRED_TOKENS = [
  "--mm-rail-bg",
  "--mm-list-bg",
  "--mm-header-bg",
  "--mm-stage-bg",
  "--mm-card-bg",
  "--mm-input-bg",
  "--mm-list-hover",
  "--mm-list-active",
  "--mm-list-active-text",
  "--mm-border",
  "--mm-border-strong",
  "--mm-text",
  "--mm-text-sub",
  "--mm-text-muted",
  "--mm-accent",
  "--mm-accent-hover",
  "--mm-accent-fg",
  "--mm-bubble-user",
  "--mm-bubble-user-text",
  "--mm-bubble-ai",
  "--mm-drawer-bg",
  "--mm-composer-bg",
  "--mm-online",
  "--mm-radius",
  "--mm-radius-sm",
];

function hexToLum(hex) {
  const c = hex.replace("#", "");
  const channel = (v) => {
    const n = parseInt(v, 16) / 255;
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(c.slice(0, 2)) + 0.7152 * channel(c.slice(2, 4)) + 0.0722 * channel(c.slice(4, 6));
}

function contrast(a, b) {
  const l1 = hexToLum(a);
  const l2 = hexToLum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** `transparent` surfaces (e.g. --mm-bubble-ai) render on the stage canvas. */
function surfaceOf(tokens, key) {
  const value = tokens[key];
  return value === "transparent" ? tokens["--mm-stage-bg"] : value;
}

test("four builtin theme plugins are structurally valid and accessible (WCAG >= 4.5:1)", () => {
  const builtins = listBuiltinThemePlugins();
  assert.deepEqual(builtins.map((plugin) => plugin.id), BUILTIN_IDS);
  assert.equal(DEFAULT_THEME_PLUGIN_ID, "default");
  assert.equal(listBuiltinThemePlugins()[0].id, "default");
  assert.equal(listBuiltinThemePlugins()[0].css, "");
  assert.equal(listBuiltinThemePlugins()[1].css, "", "alma-soft-dark is token-only");

  for (const plugin of builtins) {
    assert.equal(plugin.schemaVersion, 1);
    assert.equal(plugin.source, "builtin");
    assert.equal(isBuiltinThemePluginId(plugin.id), true);
    assert.ok(plugin.name.trim().length > 0);
    assert.ok((plugin.nameZh || "").trim().length > 0);
    assert.ok(plugin.description.trim().length > 0);
    assert.ok((plugin.descriptionZh || "").trim().length > 0);
    assert.deepEqual(plugin.modes, ["light", "dark"]);
    assert.deepEqual(plugin.warnings, []);
    assert.deepEqual(sanitizeThemeCss(plugin.css), { css: plugin.css, blocked: false });
    assert.ok(plugin.preview?.light && plugin.preview?.dark, `${plugin.id} preview`);
    for (const palette of [plugin.preview.light, plugin.preview.dark]) {
      for (const key of ["bg", "surface", "accent", "text"]) {
        assert.match(palette[key], /^#[0-9a-f]{6}$/i, `${plugin.id} preview ${key}`);
      }
    }

    for (const mode of ["light", "dark"]) {
      const tokens = plugin.tokens[mode];
      for (const key of REQUIRED_TOKENS) {
        assert.ok(tokens[key], `${plugin.id}/${mode} missing ${key}`);
      }
      assert.deepEqual(sanitizeThemeTokens({ [mode]: tokens })[mode], tokens);
      for (const key of Object.keys(tokens)) {
        assert.equal(isValidThemeTokenKey(key), true, `${plugin.id}/${mode} bad key ${key}`);
        assert.notEqual(sanitizeThemeTokenValue(tokens[key]), null, `${plugin.id}/${mode} bad ${key}`);
      }

      const surfaces = [
        "--mm-rail-bg",
        "--mm-list-bg",
        "--mm-stage-bg",
        "--mm-card-bg",
        "--mm-input-bg",
      ];
      for (const surface of surfaces) {
        for (const fg of ["--mm-text", "--mm-text-sub", "--mm-accent"]) {
          assert.ok(
            contrast(tokens[fg], tokens[surface]) >= 4.5,
            `${plugin.id}/${mode} ${fg} on ${surface} below 4.5:1`
          );
        }
      }
      const mutedSurfaces = [
        "--mm-rail-bg",
        "--mm-list-bg",
        "--mm-header-bg",
        "--mm-stage-bg",
        "--mm-card-bg",
        "--mm-input-bg",
        "--mm-bubble-ai",
        "--mm-drawer-bg",
        "--mm-composer-bg",
      ];
      for (const surface of mutedSurfaces) {
        assert.ok(
          contrast(tokens["--mm-text-muted"], surfaceOf(tokens, surface)) >= 4.5,
          `${plugin.id}/${mode} text-muted on ${surface} below 4.5:1`
        );
      }
      // Hover is a transient surface: primary text must still pass AA, muted text must stay legible (>= 4:1).
      for (const fg of ["--mm-text", "--mm-text-sub", "--mm-accent"]) {
        assert.ok(contrast(tokens[fg], tokens["--mm-list-hover"]) >= 4.5, `${plugin.id}/${mode} ${fg} on hover`);
      }
      assert.ok(contrast(tokens["--mm-text-muted"], tokens["--mm-list-hover"]) >= 4, `${plugin.id}/${mode} text-muted on hover`);
      assert.ok(
        contrast(tokens["--mm-accent-fg"], tokens["--mm-accent"]) >= 4.5,
        `${plugin.id}/${mode} accent button contrast`
      );
      assert.ok(
        contrast(tokens["--mm-list-active-text"], tokens["--mm-list-active"]) >= 4.5,
        `${plugin.id}/${mode} selected row contrast`
      );
      assert.ok(
        contrast(tokens["--mm-bubble-user-text"], tokens["--mm-bubble-user"]) >= 4.5,
        `${plugin.id}/${mode} user bubble contrast`
      );
      assert.ok(
        contrast(tokens["--mm-text"], surfaceOf(tokens, "--mm-bubble-ai")) >= 4.5,
        `${plugin.id}/${mode} ai bubble contrast`
      );
      // The same 6-token minimal plugin contract must still drive surfaces.
      const minimal = {
        "--mm-bg": tokens["--mm-rail-bg"],
        "--mm-surface": tokens["--mm-card-bg"],
        "--mm-accent": tokens["--mm-accent"],
        "--mm-text": tokens["--mm-text"],
        "--mm-border-subtle": tokens["--mm-border"],
        "--mm-radius-sm": tokens["--mm-radius-sm"],
      };
      const css = buildThemePluginTokensCss({
        ...plugin,
        id: `minimal-${plugin.id}-${mode}`,
        tokens: { light: minimal, dark: minimal },
      });
      assert.ok(css.includes("--mm-rail-bg: var(--mm-bg);"));
      assert.ok(css.includes("--mm-list-bg: var(--mm-surface);"));
      assert.ok(css.includes("--mm-border: var(--mm-border-subtle);"));
      assert.ok(css.includes("--mm-radius: var(--mm-radius-sm);"));
    }
  }

  // Alma Graphite (default) — exact yetone/alma Light()/Dark() palette.
  const graphite = getBuiltinThemePlugin("default");
  assert.ok(graphite);
  assert.equal(graphite.name, "Alma Graphite");
  assert.equal(graphite.nameZh, "Alma 极简石墨");
  assert.equal(graphite.tokens.light["--mm-rail-bg"], "#f4f4f6");
  assert.equal(graphite.tokens.light["--mm-list-bg"], "#f4f4f6");
  assert.equal(graphite.tokens.light["--mm-header-bg"], "#ffffff");
  assert.equal(graphite.tokens.light["--mm-stage-bg"], "#ffffff");
  assert.equal(graphite.tokens.light["--mm-card-bg"], "#ffffff");
  assert.equal(graphite.tokens.light["--mm-input-bg"], "#f1f1f4");
  assert.equal(graphite.tokens.light["--mm-list-hover"], "#e9e9ee");
  assert.equal(graphite.tokens.light["--mm-list-active"], "#ffffff");
  assert.equal(graphite.tokens.light["--mm-list-active-text"], "#1c1c21");
  assert.equal(graphite.tokens.light["--mm-border"], "#e3e3e8");
  assert.equal(graphite.tokens.light["--mm-border-strong"], "#d1d1d9");
  assert.equal(graphite.tokens.light["--mm-text"], "#1c1c21");
  assert.equal(graphite.tokens.light["--mm-text-sub"], "#4b4b53");
  assert.equal(graphite.tokens.light["--mm-text-muted"], "#6c6c75");
  assert.equal(graphite.tokens.light["--mm-accent"], "#45474e");
  assert.equal(graphite.tokens.light["--mm-accent-hover"], "#2f3137");
  assert.equal(graphite.tokens.light["--mm-accent-fg"], "#ffffff");
  assert.equal(graphite.tokens.light["--mm-bubble-user"], "#f1f1f4");
  assert.equal(graphite.tokens.light["--mm-bubble-user-text"], "#1c1c21");
  assert.equal(graphite.tokens.light["--mm-bubble-ai"], "transparent");
  assert.equal(graphite.tokens.light["--mm-drawer-bg"], "#f7f7f9");
  assert.equal(graphite.tokens.light["--mm-composer-bg"], "#ffffff");
  assert.equal(graphite.tokens.light["--mm-online"], "#22c55e");
  assert.equal(graphite.tokens.light["--mm-radius"], "10px");
  assert.equal(graphite.tokens.light["--mm-radius-sm"], "6px");
  assert.equal(graphite.tokens.dark["--mm-rail-bg"], "#161619");
  assert.equal(graphite.tokens.dark["--mm-list-bg"], "#161619");
  assert.equal(graphite.tokens.dark["--mm-header-bg"], "#1a1a1e");
  assert.equal(graphite.tokens.dark["--mm-stage-bg"], "#1a1a1e");
  assert.equal(graphite.tokens.dark["--mm-card-bg"], "#232327");
  assert.equal(graphite.tokens.dark["--mm-input-bg"], "#242429");
  assert.equal(graphite.tokens.dark["--mm-list-hover"], "#26262c");
  assert.equal(graphite.tokens.dark["--mm-list-active"], "#27272d");
  assert.equal(graphite.tokens.dark["--mm-list-active-text"], "#ededf1");
  assert.equal(graphite.tokens.dark["--mm-border"], "#2e2e35");
  assert.equal(graphite.tokens.dark["--mm-border-strong"], "#3d3d47");
  assert.equal(graphite.tokens.dark["--mm-text"], "#ededf1");
  assert.equal(graphite.tokens.dark["--mm-text-sub"], "#b9b9c1");
  assert.equal(graphite.tokens.dark["--mm-text-muted"], "#93939d");
  assert.equal(graphite.tokens.dark["--mm-accent"], "#c6c8ce");
  assert.equal(graphite.tokens.dark["--mm-accent-hover"], "#dedfe4");
  assert.equal(graphite.tokens.dark["--mm-accent-fg"], "#17181b");
  assert.equal(graphite.tokens.dark["--mm-bubble-user"], "#27272d");
  assert.equal(graphite.tokens.dark["--mm-bubble-user-text"], "#ededf1");
  assert.equal(graphite.tokens.dark["--mm-bubble-ai"], "transparent");
  assert.equal(graphite.tokens.dark["--mm-drawer-bg"], "#18181c");
  assert.equal(graphite.tokens.dark["--mm-composer-bg"], "#222227");
  assert.equal(graphite.tokens.dark["--mm-online"], "#34d399");
  // The default must be achromatic: no blue/green accent remnants.
  assert.notEqual(graphite.tokens.light["--mm-accent"], "#2563eb");
  assert.notEqual(graphite.tokens.dark["--mm-accent"], "#7aa2f7");
  assert.deepEqual(graphite.preview, {
    light: { bg: "#ffffff", surface: "#f4f4f6", accent: "#45474e", text: "#1c1c21" },
    dark: { bg: "#1a1a1e", surface: "#232327", accent: "#c6c8ce", text: "#ededf1" },
  });

  // Alma Soft Dark — SoftDark() + Warm Paper light, tuned for long-form Chinese reading.
  const soft = getBuiltinThemePlugin("alma-soft-dark");
  assert.ok(soft);
  assert.equal(soft.name, "Alma Soft Dark");
  assert.equal(soft.nameZh, "Alma 柔和深灰");
  assert.equal(soft.descriptionZh, "专为中文长文阅读调校的柔和深灰与暖白纸面主题");
  assert.equal(soft.tokens.dark["--mm-rail-bg"], "#1e1e22");
  assert.equal(soft.tokens.dark["--mm-list-bg"], "#1e1e22");
  assert.equal(soft.tokens.dark["--mm-header-bg"], "#222226");
  assert.equal(soft.tokens.dark["--mm-stage-bg"], "#222226");
  assert.equal(soft.tokens.dark["--mm-card-bg"], "#2a2a2f");
  assert.equal(soft.tokens.dark["--mm-input-bg"], "#2e2e34");
  assert.equal(soft.tokens.dark["--mm-list-hover"], "#313138");
  assert.equal(soft.tokens.dark["--mm-list-active"], "#34343b");
  assert.equal(soft.tokens.dark["--mm-list-active-text"], "#e2e2e7");
  assert.equal(soft.tokens.dark["--mm-border"], "#383840");
  assert.equal(soft.tokens.dark["--mm-border-strong"], "#484852");
  assert.equal(soft.tokens.dark["--mm-text"], "#e2e2e7");
  assert.equal(soft.tokens.dark["--mm-text-sub"], "#b9b9c1");
  assert.equal(soft.tokens.dark["--mm-text-muted"], "#9898a3");
  assert.equal(soft.tokens.dark["--mm-accent"], "#c6c8ce");
  assert.equal(soft.tokens.dark["--mm-accent-hover"], "#dcdde2");
  assert.equal(soft.tokens.dark["--mm-accent-fg"], "#17181b");
  assert.equal(soft.tokens.dark["--mm-bubble-user"], "#2f2f36");
  assert.equal(soft.tokens.dark["--mm-bubble-user-text"], "#e2e2e7");
  assert.equal(soft.tokens.dark["--mm-bubble-ai"], "transparent");
  assert.equal(soft.tokens.dark["--mm-drawer-bg"], "#202024");
  assert.equal(soft.tokens.dark["--mm-composer-bg"], "#2a2a2f");
  assert.equal(soft.tokens.dark["--mm-online"], "#34d399");
  assert.equal(soft.tokens.light["--mm-rail-bg"], "#f3f1ec");
  assert.equal(soft.tokens.light["--mm-list-bg"], "#f3f1ec");
  assert.equal(soft.tokens.light["--mm-header-bg"], "#fcfbf9");
  assert.equal(soft.tokens.light["--mm-stage-bg"], "#fcfbf9");
  assert.equal(soft.tokens.light["--mm-card-bg"], "#ffffff");
  assert.equal(soft.tokens.light["--mm-input-bg"], "#eeece6");
  assert.equal(soft.tokens.light["--mm-list-hover"], "#e8e5de");
  assert.equal(soft.tokens.light["--mm-list-active"], "#ffffff");
  assert.equal(soft.tokens.light["--mm-list-active-text"], "#22201d");
  assert.equal(soft.tokens.light["--mm-border"], "#e2dfd7");
  assert.equal(soft.tokens.light["--mm-border-strong"], "#ccc7bc");
  assert.equal(soft.tokens.light["--mm-text"], "#22201d");
  assert.equal(soft.tokens.light["--mm-text-sub"], "#545049");
  assert.equal(soft.tokens.light["--mm-text-muted"], "#6c675e");
  assert.equal(soft.tokens.light["--mm-accent"], "#4c4842");
  assert.equal(soft.tokens.light["--mm-accent-hover"], "#35322e");
  assert.equal(soft.tokens.light["--mm-accent-fg"], "#ffffff");
  assert.equal(soft.tokens.light["--mm-bubble-user"], "#f0eee8");
  assert.equal(soft.tokens.light["--mm-bubble-user-text"], "#22201d");
  assert.equal(soft.tokens.light["--mm-bubble-ai"], "transparent");
  assert.equal(soft.tokens.light["--mm-drawer-bg"], "#f7f5f0");
  assert.equal(soft.tokens.light["--mm-composer-bg"], "#ffffff");
  assert.equal(soft.tokens.light["--mm-online"], "#16a34a");
  for (const mode of ["light", "dark"]) {
    assert.equal(soft.tokens[mode]["--mm-radius"], "10px");
    assert.equal(soft.tokens[mode]["--mm-radius-sm"], "6px");
  }

  const platinum = getBuiltinThemePlugin("retro-platinum");
  assert.ok(platinum);
  assert.equal(platinum.tokens.light["--mm-rail-bg"], "#e4e2dc");
  assert.equal(platinum.tokens.light["--mm-list-bg"], "#f4f2ec");
  assert.equal(platinum.tokens.light["--mm-list-active"], "#39485e");
  assert.equal(platinum.tokens.light["--mm-list-active-text"], "#f7f5ef");
  assert.equal(platinum.tokens.dark["--mm-rail-bg"], "#1a1b1e");
  assert.equal(platinum.tokens.dark["--mm-list-bg"], "#212226");
  assert.equal(platinum.tokens.dark["--mm-list-active"], "#2b3442");
  assert.equal(platinum.tokens.dark["--mm-list-active-text"], "#e8e5dc");
  assert.ok(platinum.tokens.light["--mm-bevel"].includes("inset 1px 1px 0 #ffffff"));
  assert.ok(platinum.css.includes("repeating-linear-gradient"));
  // Retro selectors follow the Alma shell (no stale .wx-rail-app-tile dependency).
  assert.ok(!platinum.css.includes(".wx-rail-app-tile"), "retro-platinum must not depend on removed .wx-rail-app-tile");
  assert.ok(platinum.css.includes(".alma-composer-card"));
  assert.ok(platinum.css.includes(".alma-sidebar .btn:not(.primary):not(.danger):not(.danger-outline)"));
  assert.ok(platinum.css.includes(".wx-stage-header"));
  assert.ok(platinum.css.includes(".wx-chat-row.active"));

  const instrument = getBuiltinThemePlugin("retro-instrument");
  assert.ok(instrument);
  assert.equal(instrument.tokens.dark["--mm-rail-bg"], "#141312");
  assert.equal(instrument.tokens.dark["--mm-list-bg"], "#1a1816");
  assert.equal(instrument.tokens.dark["--mm-border"], "#2e2a26");
  assert.equal(instrument.tokens.dark["--mm-accent"], "#d97736");
  assert.equal(instrument.tokens.dark["--mm-list-active"], "#2a221c");
  assert.equal(instrument.tokens.dark["--mm-list-active-text"], "#f0ebe2");
  assert.equal(instrument.tokens.light["--mm-rail-bg"], "#e9e3d8");
  assert.equal(instrument.tokens.light["--mm-list-bg"], "#f5f0e6");
  assert.equal(instrument.tokens.light["--mm-border"], "#cfc6b6");
  assert.equal(instrument.tokens.light["--mm-list-active"], "#e5dbc9");
  assert.equal(instrument.tokens.light["--mm-list-active-text"], "#231f1b");
  assert.equal(instrument.tokens.light["--mm-accent-signal"], "#b85316");
  assert.ok(instrument.css.includes("tabular-nums"));
  assert.ok(instrument.css.includes("color-mix"));
  assert.ok(instrument.css.includes(".alma-composer-card"));
  assert.ok(instrument.css.includes(".wx-chat-row.active"));

  for (const plugin of [...builtins, platinum, instrument]) {
    assert.ok(!/#ffd166|#ffe066|#07c160/i.test(JSON.stringify(plugin)), `${plugin.id} must avoid bright yellow / QQ green`);
  }
});

test("token and CSS sanitizers block XSS, imports, obfuscation, remote resources and layout-variable overrides", () => {
  assert.equal(isValidThemeTokenKey("--mm-rail-bg"), true);
  assert.equal(isValidThemeTokenKey("--mm-bg"), true);
  assert.equal(isValidThemeTokenKey("--wx-rail-bg"), false);
  assert.equal(isValidThemeTokenKey("--mm-Bad"), false);
  assert.equal(isValidThemeTokenKey("--mm-"), false);
  assert.equal(isValidThemeTokenKey("--mm-has space"), false);
  assert.equal(isValidThemeTokenKey(null), false);
  // Protected layout tokens are host-owned (Alma sidebar geometry).
  assert.equal(isValidThemeTokenKey("--mm-sidebar-w"), false);
  assert.equal(isValidThemeTokenKey("--mm-topbar-h"), false);
  assert.equal(isValidThemeTokenKey("--mm-sidebar-width"), true, "only the exact protected names are rejected");
  assert.equal(isValidThemeTokenKey("--mm-topbar-height"), true);

  const badTokenValues = [
    "#fff; background:url(https://evil.test/x.png)",
    "red\nblue",
    "url(https://evil.test/x.png)",
    "url('//evil.test/x.png')",
    "url(javascript:alert(1))",
    "ex/**/pression(alert(1))",
    "\\65 xpression(alert(1))",
    "behavior: url(#default#time2)",
    "</style>",
    "@import 'https://evil.test/a.css'",
    "javascript:alert(1)",
    "-moz-binding: url(https://evil.test/x.xml#x)",
    "a{b:c}",
    "a;b",
    "image-set(https://evil.test/x.png)",
    "@layer mm-guard",
    "--mm-sidebar-w: 72px",
    "--wx-rail-w:300px",
  ];
  for (const bad of badTokenValues) {
    assert.equal(sanitizeThemeTokenValue(bad), null, `token value should be rejected: ${bad}`);
  }
  assert.equal(sanitizeThemeTokenValue(" #123456 "), "#123456");
  assert.equal(sanitizeThemeTokenValue("rgba(10, 20, 30, 0.5)"), "rgba(10, 20, 30, 0.5)");
  assert.equal(sanitizeThemeTokenValue("inset 1px 1px 0 #ffffff"), "inset 1px 1px 0 #ffffff");
  // Read-only references to protected layout variables are fine.
  assert.equal(sanitizeThemeTokenValue("var(--mm-sidebar-w)"), "var(--mm-sidebar-w)");
  assert.equal(sanitizeThemeTokenValue("calc(var(--wx-rail-w) + 8px)"), "calc(var(--wx-rail-w) + 8px)");

  assert.deepEqual(
    sanitizeThemeTokens({
      light: { "--mm-accent": "#123456", "--bad": "red", "--mm-bg": "url(x)", "--mm-text": "ok", "--mm-sidebar-w": "72px", "--mm-topbar-h": "42px" },
      dark: { "--mm-bg": "#000000", "--mm-text": "nope; drop" },
    }),
    { light: { "--mm-accent": "#123456", "--mm-text": "ok" }, dark: { "--mm-bg": "#000000" } }
  );

  const badCssCases = [
    "</style><script>alert(1)</script>",
    "@import 'https://evil.test/a.css';",
    "@im/**/port 'local.css';",
    "ex/**/pression(alert(1))",
    "\\65 xpression(alert(1))",
    "@\\69 mport 'https://evil.test/a.css';",
    "</\\73 tyle>",
    ".a { background: url(https://evil.test/a.png); }",
    ".a { background: url('//evil.test/a.png'); }",
    ".a { background: url(javascript:alert(1)); }",
    ".a { background: url(data:image/svg+xml;base64,AAAA); }",
    ".a { width: expression(alert(1)); }",
    ".a { behavior: url(#default#time2); }",
    ".a { behavior: normal; }",
    ".a { -moz-binding: url(https://evil.test/x.xml#x); }",
    '.a::before { content: "/*"; background: url(https://evil.test/x.png); }',
    '.a { background-image: image-set("https://evil.test/a.png" 1x); }',
    ".a { background-image: -webkit-image-set(url('https://evil.test/a.png') 1x); }",
    "@layer mm-guard { .wx-stage-header { height: auto !important; } }",
    "@layer mm-guard;",
    "@layer mm-/**/guard { .wx-stage-header { height: auto !important; } }",
    // Protected layout variable assignments (plain, commented, escaped, case-folded).
    ":root { --wx-rail-w: 300px; }",
    ":root { --wx-list-w : 260px; }",
    ":root { --mm-sidebar-w: 72px; }",
    ":root { --mm-topbar-h:42px; }",
    ":root { --wx-list-search-pl: 0; }",
    ":root { --wx-stage-header-pl: 0px; }",
    "/* keep out */ :root { --mm-/**/sidebar-w: 72px; }",
    ":root { --\\6d m-sidebar-w: 72px; }",
    ":root { --mm-sidebar-w\\9 : 72px; }",
    ":root { --WX-RAIL-W: 300px; }",
    ".alma-sidebar { width: 72px; --mm-sidebar-w: 72px; }",
    // `@property` registration of protected layout variables (plain, commented, escaped, case-folded).
    "@property --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property --mm-topbar-h { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property --wx-rail-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property --wx-list-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property --wx-list-search-pl { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property --wx-stage-header-pl { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@pro/**/perty --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property /* note */ --mm-topbar-h { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "\\@property --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@\\70 roperty --mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@property \\2d\\2d mm-sidebar-w { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    "@PROPERTY --MM-SIDEBAR-W { syntax: \"<length>\"; inherits: false; initial-value: 0px; }",
    // image-set() reuses the full url() deny list (file:, data:, javascript:, vbscript:).
    '.a { background-image: image-set("file:/x.png" 1x); }',
    '.a { background-image: image-set("file:///x.png" 1x); }',
    '.a { background-image: image-set("data:image/svg+xml;base64,AAAA" 1x); }',
    '.a { background-image: image-set("data:text/html,<b>x</b>" 1x); }',
    '.a { background-image: image-set("javascript:alert(1)" 1x); }',
    '.a { background-image: image-set("vbscript:msgbox" 1x); }',
  ];
  for (const bad of badCssCases) {
    const result = sanitizeThemeCss(bad);
    assert.equal(result.blocked, true, `CSS should be blocked: ${bad}`);
    assert.equal(result.css, "", `blocked CSS must be empty: ${bad}`);
    assert.ok(result.reason, `blocked CSS must include a reason: ${bad}`);
  }
  for (const layoutOverride of [":root { --mm-sidebar-w: 72px; }", ":root { --wx-rail-w: 300px; }"]) {
    assert.ok(sanitizeThemeCss(layoutOverride).reason.includes("布局变量"), "layout override reason must name the layout-variable rule");
  }
  for (const atRule of [
    "@property --mm-sidebar-w { syntax: \"<length>\"; }",
    "@pro/**/perty --mm-sidebar-w { syntax: \"<length>\"; }",
    "@\\70 roperty --mm-sidebar-w { syntax: \"<length>\"; }",
  ]) {
    const reason = sanitizeThemeCss(atRule).reason ?? "";
    assert.ok(reason.includes("@property"), `reason must name @property: ${reason}`);
    assert.ok(reason.includes("布局变量"), `reason must name the layout variable: ${reason}`);
  }
  for (const imgSet of [
    '.a { background-image: image-set("file:/x.png" 1x); }',
    '.a { background-image: image-set("data:image/svg+xml,x" 1x); }',
    '.a { background-image: image-set("data:text/html,x" 1x); }',
  ]) {
    assert.ok((sanitizeThemeCss(imgSet).reason ?? "").includes("image-set()"), `image-set reason: ${imgSet}`);
  }
  // Script protocols are rejected by the earlier generic URL guard for both url() and image-set().
  for (const imgSet of [
    '.a { background-image: image-set("javascript:alert(1)" 1x); }',
    '.a { background-image: image-set("vbscript:msgbox" 1x); }',
  ]) {
    assert.equal(sanitizeThemeCss(imgSet).blocked, true, `image-set script protocol must be blocked: ${imgSet}`);
  }
  // Non-protected `@property` rules and protected-name prefix variants stay allowed.
  const customPropertySafe = sanitizeThemeCss(
    '@property --mm-custom-angle { syntax: "<angle>"; inherits: false; initial-value: 0deg; }\n@property --mm-sidebar-width { syntax: "<length>"; inherits: false; initial-value: 10px; }'
  );
  assert.equal(customPropertySafe.blocked, false, customPropertySafe.reason);
  assert.ok(customPropertySafe.css.includes("@property --mm-custom-angle"));
  // Token values cannot smuggle an `@property` rule for a protected layout variable either.
  assert.equal(sanitizeThemeTokenValue("@property --mm-custom-angle"), "@property --mm-custom-angle");
  assert.equal(sanitizeThemeTokenValue("@property --mm-sidebar-w"), null);
  assert.equal(sanitizeThemeTokenValue("@pro/**/perty --mm-sidebar-w"), null);

  // Read-only consumption of protected layout variables is allowed.
  const readOnly = sanitizeThemeCss(
    ":root[data-theme-plugin=\"x\"] .alma-sidebar { padding-left: calc(var(--mm-sidebar-w) - 16px); } .b { width: var(--wx-rail-w); } .c { --mm-sidebar-width: 10px; }"
  );
  assert.equal(readOnly.blocked, false, sanitizeThemeCss(readOnly.css).reason);

  const safe = sanitizeThemeCss(
    "/* note */ .a { color: var(--mm-accent); } .b { background: linear-gradient(180deg, #ffffff, #eeeeee); }"
  );
  assert.equal(safe.blocked, false);
  assert.ok(!safe.css.includes("/*"));
  assert.ok(safe.css.includes(".a { color: var(--mm-accent); }"));
  assert.ok(safe.css.includes("linear-gradient(180deg, #ffffff, #eeeeee)"));

  const behaviorSafe = sanitizeThemeCss(
    ".a { overscroll-behavior: contain; scroll-behavior: smooth; transition-behavior: allow-discrete; }"
  );
  assert.equal(behaviorSafe.blocked, false);
  assert.ok(behaviorSafe.css.includes("overscroll-behavior: contain"));
  assert.ok(behaviorSafe.css.includes("scroll-behavior: smooth"));
  assert.ok(behaviorSafe.css.includes("transition-behavior: allow-discrete"));

  const stringCommentSafe = sanitizeThemeCss(
    '.a::before { content: "/*"; color: red; } .b { color: blue; }'
  );
  assert.equal(stringCommentSafe.blocked, false);
  assert.ok(stringCommentSafe.css.includes('content: "/*"'));
  assert.ok(stringCommentSafe.css.includes(".b { color: blue; }"));

  const huge = sanitizeThemeCss("a".repeat(300 * 1024));
  assert.equal(huge.blocked, true);
  assert.equal(huge.css, "");
});

test("mergeThemePlugins rejects user overrides of builtin ids and sanitizes user plugins", () => {
  const user = {
    schemaVersion: 1,
    id: "my-retro",
    name: "My Retro",
    nameZh: "我的复古",
    description: "demo",
    version: "0.1.0",
    author: "me",
    source: "user",
    modes: ["light", "dark", "weird"],
    preview: {
      light: { bg: "#f4efe6", surface: "#fbf7ef", accent: "#9b6b43", text: "#3a2f27" },
      dark: { bg: "#211c18", surface: "#2c2520", accent: "#d3a878", text: "#f0e6da" },
    },
    tokens: {
      light: { "--mm-bg": "#f4efe6", "--mm-surface": "#fbf7ef", "--mm-accent": "#9b6b43", "--mm-text": "#3a2f27", "--mm-border-subtle": "rgba(122, 98, 76, 0.24)", "--mm-radius-sm": "8px" },
      dark: { "--mm-bg": "#211c18", "--mm-surface": "#2c2520", "--mm-accent": "#d3a878", "--mm-text": "#f0e6da" },
    },
    css: ".x { color: var(--mm-accent); } /* keep */",
    warnings: [],
  };
  const merged = mergeThemePlugins([
    user,
    { ...user, id: "default" },
    { ...user, id: "alma-soft-dark", name: "hijack" },
    { ...user, id: "my-retro", name: "dupe" },
    { ...user, id: "Bad/Id" },
    { ...user, id: "evil-css", css: ".x { background: url(https://evil.test/x); }" },
    { ...user, id: "layout-hijack", css: ":root { --mm-sidebar-w: 999px; }" },
  ]);
  assert.deepEqual(merged.map((plugin) => plugin.id), ["default", "alma-soft-dark", "retro-platinum", "retro-instrument", "my-retro", "evil-css", "layout-hijack"]);
  assert.equal(merged.find((plugin) => plugin.id === "alma-soft-dark").name, "Alma Soft Dark");
  const added = merged.find((plugin) => plugin.id === "my-retro");
  assert.equal(added.source, "user");
  assert.equal(added.name, "My Retro");
  assert.deepEqual(added.modes, ["light", "dark"]);
  assert.ok(!added.css.includes("/*"));
  const evil = merged.find((plugin) => plugin.id === "evil-css");
  assert.equal(evil.css, "");
  assert.ok(evil.warnings.some((warning) => warning.includes("url()")));
  const hijack = merged.find((plugin) => plugin.id === "layout-hijack");
  assert.equal(hijack.css, "");
  assert.ok(hijack.warnings.some((warning) => warning.includes("布局变量")));
  assert.equal(themePluginDisplayName(added, "zh-CN"), "我的复古");
  assert.equal(themePluginDisplayName(added, "en"), "My Retro");
  assert.equal(themePluginDisplayName(getBuiltinThemePlugin("default"), "zh-CN"), "Alma 极简石墨");
  assert.equal(themePluginDisplayName(getBuiltinThemePlugin("default"), "en"), "Alma Graphite");
  assert.equal(themePluginDisplayName(getBuiltinThemePlugin("alma-soft-dark"), "zh-CN"), "Alma 柔和深灰");
  const preview = themePluginPreviewFor(added);
  assert.equal(preview.light.bg, "#f4efe6");
  assert.equal(preview.light.surface, "#fbf7ef");
  assert.equal(preview.dark.bg, "#211c18");
});

test("applyThemePlugin maintains 3 ordered styles and the Alma geometry guard (5 red lines) is always last", () => {
  const doc = createFakeDocument();
  const pre = doc.createElement("style");
  pre.id = "vite-style";
  doc.head.appendChild(pre);

  const saved = applyThemePlugin(getBuiltinThemePlugin("default"), doc);
  assert.equal(saved.id, "default");
  assert.equal(doc.documentElement.dataset.themePlugin, "default");
  let ids = doc.head.children.map((el) => el.id);
  assert.deepEqual(ids, ["vite-style", THEME_TOKEN_STYLE_ID, THEME_CSS_STYLE_ID, THEME_GUARD_STYLE_ID]);

  const tokensCss = doc.getElementById(THEME_TOKEN_STYLE_ID).textContent;
  assert.ok(tokensCss.includes(':root[data-theme-plugin="default"]:not([data-theme="dark"]) {'));
  assert.ok(tokensCss.includes(':root[data-theme-plugin="default"][data-theme="dark"] {'));
  assert.ok(tokensCss.includes("--mm-text: #1c1c21;"));
  assert.ok(tokensCss.includes("--mm-text: #ededf1;"));
  assert.ok(tokensCss.includes("--mm-bubble-ai: transparent;"));
  assert.ok(tokensCss.includes("--mm-drawer-bg: #f7f7f9;"));

  const late = doc.createElement("style");
  late.id = "late-style";
  doc.head.appendChild(late);
  applyThemePlugin(getBuiltinThemePlugin("retro-platinum"), doc);
  ids = doc.head.children.map((el) => el.id);
  assert.equal(ids[ids.length - 1], THEME_GUARD_STYLE_ID, "guard must stay the last style");
  assert.ok(ids.indexOf(THEME_TOKEN_STYLE_ID) < ids.indexOf(THEME_CSS_STYLE_ID));
  assert.ok(ids.indexOf(THEME_CSS_STYLE_ID) < ids.indexOf(THEME_GUARD_STYLE_ID));
  assert.equal(ids.filter((id) => id === THEME_TOKEN_STYLE_ID).length, 1);
  assert.equal(ids.filter((id) => id === THEME_CSS_STYLE_ID).length, 1);
  assert.equal(ids.filter((id) => id === THEME_GUARD_STYLE_ID).length, 1);
  assert.equal(doc.documentElement.dataset.themePlugin, "retro-platinum");
  assert.ok(doc.getElementById(THEME_CSS_STYLE_ID).textContent.includes("repeating-linear-gradient"));

  applyThemePlugin(getBuiltinThemePlugin("alma-soft-dark"), doc);
  assert.ok(doc.getElementById(THEME_TOKEN_STYLE_ID).textContent.includes("--mm-rail-bg: #1e1e22;"));
  assert.ok(doc.getElementById(THEME_TOKEN_STYLE_ID).textContent.includes("--mm-stage-bg: #fcfbf9;"));
  assert.equal(doc.getElementById(THEME_CSS_STYLE_ID).textContent, "");

  const guard = doc.getElementById(THEME_GUARD_STYLE_ID).textContent;
  assert.equal(guard, THEME_GEOMETRY_GUARD_CSS);
  assert.ok(guard.trimStart().startsWith("@layer mm-guard {"), "guard must live in @layer mm-guard");
  assert.ok(guard.trimEnd().endsWith("}"));
  // 5 red lines only: 42px header, transparent mount hole, 258px drawer, 8px resizer, collapsed sidebar/middle column.
  const rules = guard.slice("@layer mm-guard {".length, -1).split("\n").map((line) => line.trim()).filter(Boolean);
  assert.equal(rules.length, 5, `expected exactly 5 guard rules, got:\n${rules.join("\n")}`);
  assert.match(rules[0], /^\.wx-stage-header \{ height: 42px !important; min-height: 42px !important; max-height: 42px !important; flex: 0 0 42px !important; margin-top: 0 !important; margin-bottom: 0 !important; box-sizing: border-box !important; \}$/);
  assert.match(rules[1], /^\.wx-webview-mount-hole \{ background: transparent !important; background-color: transparent !important; background-image: none !important; \}$/);
  assert.match(rules[2], /^\.wx-detail-drawer \{ width: 258px !important; min-width: 258px !important; max-width: 258px !important; flex: 0 0 258px !important; box-sizing: border-box !important; margin-left: 0 !important; margin-right: 0 !important; \}$/);
  assert.match(rules[3], /^#bb-split-resizer, \.bb-split-resizer \{ width: 8px !important; min-width: 8px !important; max-width: 8px !important; flex: 0 0 8px !important; box-sizing: border-box !important; \}$/);
  assert.match(rules[4], /^\.alma-sidebar\.is-collapsed, \.wx-middle-col\.is-collapsed \{ width: 0 !important; min-width: 0 !important; max-width: 0 !important; flex: 0 0 0px !important; padding: 0 !important; margin: 0 !important; border-right-width: 0 !important; border-left-width: 0 !important; box-shadow: none !important; box-sizing: border-box !important; \}$/);
  assert.ok(!guard.includes("wx-sidebar-edge-dock"), "the legacy 18px edge dock red line is gone");
  assert.ok(!guard.includes("18px"));
  assert.ok(!guard.includes("52px"), "header red line is 42px in the Alma shell");
  assert.ok(!guard.includes(".wx-rail.is-collapsed"), "collapsed red line follows .alma-sidebar");

  // Malicious CSS must be blocked and invalid plugins fall back to default.
  const badPlugin = {
    ...getBuiltinThemePlugin("default"),
    id: "xss-theme",
    tokens: {
      light: { "--mm-accent": "#123456", "--mm-text": "red; } body { display:none", "--mm-sidebar-w": "0px" },
      dark: { "--mm-bg": "url(https://evil.test/x)" },
    },
    css: "@import 'https://evil.test/x.css'; body { background: url(https://evil.test/x); } :root { --wx-rail-w: 0; }",
  };
  applyThemePlugin(badPlugin, doc);
  const injected = doc.getElementById(THEME_TOKEN_STYLE_ID).textContent;
  assert.ok(!injected.includes("display:none"));
  assert.ok(!injected.includes("evil.test"));
  assert.ok(!injected.includes("--mm-sidebar-w"));
  assert.ok(injected.includes("--mm-accent: #123456;"));
  assert.equal(doc.getElementById(THEME_CSS_STYLE_ID).textContent, "");

  const invalidApplied = applyThemePlugin({ ...getBuiltinThemePlugin("default"), id: "Bad/Id" }, doc);
  assert.equal(invalidApplied.id, "default");
  assert.equal(doc.documentElement.dataset.themePlugin, "default");
});

test("single-polarity plugins do not overwrite the other polarity defaults", () => {
  const base = getBuiltinThemePlugin("default");
  assert.ok(base);
  const lightOnly = buildThemePluginTokensCss({
    ...base,
    id: "light-only",
    tokens: {
      light: { "--mm-bg": "#f4efe6", "--mm-text": "#2a2a2a" },
      dark: {},
    },
  });
  assert.ok(lightOnly.includes(':root[data-theme-plugin="light-only"]:not([data-theme="dark"]) {'));
  assert.ok(!lightOnly.includes('[data-theme-plugin="light-only"][data-theme="dark"]'));
  assert.ok(!lightOnly.includes(":root[data-theme-plugin=\"light-only\"] {"));

  const darkOnly = buildThemePluginTokensCss({
    ...base,
    id: "dark-only",
    tokens: { light: {}, dark: { "--mm-bg": "#101010" } },
  });
  assert.ok(!darkOnly.includes(":not([data-theme=\"dark\"])"));
  assert.ok(darkOnly.includes(':root[data-theme-plugin="dark-only"][data-theme="dark"] {'));
  assert.ok(darkOnly.includes("--mm-bg: #101010;"));
});

test("persistence, cold-start cache, fallback for deleted/corrupt plugins and cycling", () => {
  assert.equal(THEME_PLUGIN_STORAGE_KEY, "multimuse_theme_plugin");
  assert.equal(THEME_PLUGIN_CACHE_KEY, "multimuse_theme_plugin_cache");

  const store = memoryStorage();
  assert.equal(loadActiveThemePluginId(store), "default");
  assert.equal(saveActiveThemePluginId("retro-platinum", store), "retro-platinum");
  assert.equal(store.getItem(THEME_PLUGIN_STORAGE_KEY), "retro-platinum");
  assert.equal(loadActiveThemePluginId(store), "retro-platinum");
  assert.equal(saveActiveThemePluginId("alma-soft-dark", store), "alma-soft-dark");
  assert.equal(loadActiveThemePluginId(store), "alma-soft-dark");
  assert.equal(saveActiveThemePluginId("Bad/Id", store), "default");
  assert.equal(store.getItem(THEME_PLUGIN_STORAGE_KEY), "default");

  const throwing = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(loadActiveThemePluginId(throwing), "default");
  assert.equal(saveActiveThemePluginId("retro-instrument", throwing), "retro-instrument");

  const userPlugin = {
    schemaVersion: 1,
    id: "my-retro",
    name: "My Retro",
    nameZh: "我的复古",
    description: "demo",
    version: "0.1.0",
    author: "me",
    source: "user",
    modes: ["light", "dark"],
    preview: {
      light: { bg: "#f4efe6", surface: "#fbf7ef", accent: "#9b6b43", text: "#3a2f27" },
      dark: { bg: "#211c18", surface: "#2c2520", accent: "#d3a878", text: "#f0e6da" },
    },
    tokens: {
      light: { "--mm-bg": "#f4efe6", "--mm-surface": "#fbf7ef", "--mm-accent": "#9b6b43", "--mm-text": "#3a2f27", "--mm-border-subtle": "rgba(122, 98, 76, 0.24)", "--mm-radius-sm": "8px" },
      dark: { "--mm-bg": "#211c18", "--mm-surface": "#2c2520", "--mm-accent": "#d3a878", "--mm-text": "#f0e6da" },
    },
    css: ".x { color: var(--mm-accent); }",
    warnings: [],
    dirPath: "/tmp/themes/my-retro",
  };
  const merged = mergeThemePlugins([userPlugin]);
  const installedUser = merged.find((plugin) => plugin.id === "my-retro");
  assert.ok(installedUser);
  assert.equal(installedUser.dirPath, "/tmp/themes/my-retro");

  const cacheStore = memoryStorage();
  saveActiveThemePluginId("my-retro", cacheStore);
  saveThemePluginCache(installedUser, cacheStore);
  const cachedRaw = cacheStore.getItem(THEME_PLUGIN_CACHE_KEY);
  assert.ok(cachedRaw);
  const cachedJson = JSON.parse(cachedRaw);
  assert.equal(cachedJson.id, "my-retro");
  assert.equal(cachedJson.dirPath, null);
  assert.equal(cachedJson.source, "user");
  const cached = loadThemePluginCache(cacheStore);
  assert.ok(cached);
  assert.equal(cached.id, "my-retro");
  assert.equal(cached.css, ".x { color: var(--mm-accent); }");
  const initial = resolveInitialThemePlugin(cacheStore);
  assert.equal(initial.id, "my-retro");
  assert.equal(initial.name, "My Retro");

  // Builtin active clears the user plugin cache.
  const builtinStore = memoryStorage();
  saveActiveThemePluginId("retro-platinum", builtinStore);
  saveThemePluginCache(installedUser, builtinStore);
  assert.ok(builtinStore.getItem(THEME_PLUGIN_CACHE_KEY));
  saveThemePluginCache(null, builtinStore);
  assert.equal(builtinStore.getItem(THEME_PLUGIN_CACHE_KEY), null);
  assert.equal(resolveInitialThemePlugin(builtinStore).id, "retro-platinum");
  saveActiveThemePluginId("alma-soft-dark", builtinStore);
  assert.equal(resolveInitialThemePlugin(builtinStore).nameZh, "Alma 柔和深灰");

  // Corrupt / malformed cache is ignored and safely falls back.
  const corruptStore = memoryStorage();
  saveActiveThemePluginId("my-retro", corruptStore);
  corruptStore.setItem(THEME_PLUGIN_CACHE_KEY, "{not valid json");
  assert.equal(loadThemePluginCache(corruptStore), null);
  assert.equal(resolveInitialThemePlugin(corruptStore).id, "default");

  const badCacheStore = memoryStorage();
  saveActiveThemePluginId("my-retro", badCacheStore);
  badCacheStore.setItem(
    THEME_PLUGIN_CACHE_KEY,
    JSON.stringify({ ...userPlugin, id: "Bad/Id" })
  );
  assert.equal(loadThemePluginCache(badCacheStore), null);
  assert.equal(resolveInitialThemePlugin(badCacheStore).id, "default");

  // Deleted active user plugin falls back to default and clears storage/cache.
  const deletedStore = memoryStorage();
  saveActiveThemePluginId("my-retro", deletedStore);
  saveThemePluginCache(installedUser, deletedStore);
  assert.ok(deletedStore.getItem(THEME_PLUGIN_CACHE_KEY));
  const reconciled = reconcileThemePluginSelection(merged.filter((p) => p.id !== "my-retro"), deletedStore);
  assert.equal(reconciled.id, "default");
  assert.equal(deletedStore.getItem(THEME_PLUGIN_STORAGE_KEY), "default");
  assert.equal(deletedStore.getItem(THEME_PLUGIN_CACHE_KEY), null);

  // Existing active user plugin survives reconciliation.
  const aliveStore = memoryStorage();
  saveActiveThemePluginId("my-retro", aliveStore);
  const alive = reconcileThemePluginSelection(merged, aliveStore);
  assert.equal(alive.id, "my-retro");
  assert.equal(loadThemePluginCache(aliveStore)?.id, "my-retro");

  // Cycling follows installation order across all installed themes.
  assert.deepEqual(merged.map((plugin) => plugin.id), ["default", "alma-soft-dark", "retro-platinum", "retro-instrument", "my-retro"]);
  let current = "default";
  const visited = [];
  for (let i = 0; i < merged.length; i += 1) {
    visited.push(current);
    current = nextThemePlugin(merged, current).id;
  }
  assert.deepEqual(visited, ["default", "alma-soft-dark", "retro-platinum", "retro-instrument", "my-retro"]);
  assert.equal(current, "default");
  assert.equal(nextThemePlugin(merged, "unknown").id, "alma-soft-dark");
  assert.equal(nextThemePlugin([], "default").id, "alma-soft-dark");
  assert.equal(resolveThemePlugin(merged, "deleted-id").id, "default");
});

test("theme host CSS ships the Alma graphite system and stays clean", () => {
  const stylesDir = path.join(ROOT, "src/styles");
  const styleFiles = fs.readdirSync(stylesDir).filter((name) => name.endsWith(".css"));
  assert.ok(styleFiles.includes("theme-host.css"));
  assert.ok(!styleFiles.includes("y2k-theme.css"));
  for (const file of styleFiles) {
    const content = fs.readFileSync(path.join(stylesDir, file), "utf8");
    assert.ok(!/#07c160/i.test(content), `${file} still contains WeChat green #07c160`);
    assert.ok(!/https?:\/\//i.test(content), `${file} must not contain external URLs`);
    assert.ok(!/url\(\s*["']?(?:https?:)?\/\//i.test(content), `${file} must not reference remote urls`);
    assert.ok(!/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs/i.test(content), `${file} must not reference CDNs`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, "src/styles/y2k-theme.css")), "legacy y2k-theme.css must be removed");
  assert.ok(!fs.existsSync(path.join(ROOT, "src/utils/y2kSkin.ts")), "legacy y2kSkin.ts must be removed");
  assert.ok(!fs.existsSync(path.join(ROOT, "scripts/test-y2k-skin.mjs")), "legacy y2k test must be removed");

  const stylesEntry = read("src/styles.css");
  assert.ok(stylesEntry.trim().endsWith('@import "./styles/theme-host.css";'));

  const host = read("src/styles/theme-host.css");
  const hostLines = host.split("\n").length;
  assert.ok(hostLines >= 300 && hostLines <= 700, `theme-host.css should stay compact (got ${hostLines} lines)`);
  assert.equal(host.split("\n")[0].trim(), "@layer mm-guard;", "first line must declare the mm-guard layer");
  // Alma Graphite Light / Dark tokens (must mirror themePlugins.ts default tokens).
  for (const decl of [
    "--mm-rail-bg: #f4f4f6;",
    "--mm-header-bg: #ffffff;",
    "--mm-stage-bg: #ffffff;",
    "--mm-list-active: #ffffff;",
    "--mm-list-active-text: #1c1c21;",
    "--mm-border: #e3e3e8;",
    "--mm-text: #1c1c21;",
    "--mm-text-muted: #6c6c75;",
    "--mm-accent: #45474e;",
    "--mm-accent-hover: #2f3137;",
    "--mm-bubble-user: #f1f1f4;",
    "--mm-bubble-ai: transparent;",
    "--mm-drawer-bg: #f7f7f9;",
    "--mm-radius: 10px;",
    "--mm-rail-bg: #161619;",
    "--mm-header-bg: #1a1a1e;",
    "--mm-card-bg: #232327;",
    "--mm-list-active: #27272d;",
    "--mm-text: #ededf1;",
    "--mm-text-muted: #93939d;",
    "--mm-accent: #c6c8ce;",
    "--mm-accent-hover: #dedfe4;",
    "--mm-accent-fg: #17181b;",
    "--mm-bubble-user: #27272d;",
    "--mm-drawer-bg: #18181c;",
    "--mm-composer-bg: #222227;",
  ]) {
    assert.ok(host.includes(decl), `theme-host.css missing ${decl}`);
  }
  // No saturated blue accent left in the host.
  assert.ok(!/#2563eb|#7aa2f7|#1d4ed8|#8fb4ff/i.test(host), "theme-host.css must drop the blue accent remnants");
  // Selected rows: Alma floating card instead of the inset accent stripe.
  assert.ok(!/inset 2px 0 0 var\(--mm-accent\)/.test(host), "no accent stripe in the Alma host");
  const activeRow = host.match(/\.desktop-shell\.wx-desktop \.wx-chat-row\.active,[\s\S]*?\n\}/);
  assert.ok(activeRow, "active row rule missing");
  assert.ok(!/inset/.test(activeRow[0]));
  assert.ok(/background: var\(--mm-list-active\);/.test(activeRow[0]));
  assert.ok(/border-color: var\(--mm-border\);/.test(activeRow[0]));
  assert.ok(/box-shadow: 0 0 0 1px var\(--mm-border\), 0 1px 2px rgba\(0, 0, 0, 0\.05\);/.test(activeRow[0]));
  assert.ok(/:root\[data-theme="dark"\] \.desktop-shell\.wx-desktop \.wx-chat-row\.active,/.test(host), "dark selected row lift");
  assert.ok(host.includes(".alma-sidebar, .wx-rail {"));
  assert.ok(host.includes(".wx-middle-col {"));
  assert.ok(host.includes(".alma-composer-card {"));
  assert.ok(host.includes(".wx-chat-row.active :is(.wx-chat-time, .wx-chat-preview, .wx-chat-sub)"));
  assert.ok(host.includes(".wx-contact-row.active :is(.wx-contact-sub, .wx-contact-meta)"));
  assert.ok(host.includes("color-mix(in srgb, var(--mm-list-active-text, var(--mm-text)) 85%, transparent)"));
  // Desktop AI replies render directly on the canvas; mobile keeps the card surface.
  assert.match(host, /\.wx-desktop \.group-bubble\.ai,\s*\.wx-desktop \.group-bubble\.assistant \{\s*background: transparent;/);
  assert.match(host, /\.wx-mobile \.group-bubble\.ai,\s*\.wx-mobile \.group-bubble\.assistant \{\s*background: var\(--mm-card-bg\);/);
  assert.ok(host.includes("prefers-reduced-motion: reduce"));
  assert.ok(host.includes("animation: none !important;"));
  assert.ok(host.includes("transition: none !important;"));
  assert.match(host, /\.inline-modal[\s\S]*?backdrop-filter:\s*none;/);
  assert.ok(host.includes(".theme-plugin-grid"));
  assert.ok(host.includes(".theme-plugin-card"));
  assert.ok(host.includes(".theme-plugin-card-delete"));
  assert.ok(host.includes(".theme-plugin-errors"));
  assert.match(host, /\.theme-plugin-card\.active \{[^}]*box-shadow: 0 0 0 1px var\(--mm-text-sub\), 0 1px 3px rgba\(0, 0, 0, 0\.06\);/);
  // Alma two-column settings dialog styles.
  for (const selector of [
    ".settings-modal-card.alma-settings-modal",
    ".alma-settings-layout",
    ".alma-settings-nav {",
    ".alma-settings-nav .modal-title",
    ".alma-settings-search {",
    ".alma-settings-search-icon {",
    ".alma-settings-search-input {",
    ".alma-settings-search-input:focus",
    ".alma-settings-search-clear {",
    ".alma-settings-nav-list,",
    ".alma-settings-nav-group {",
    ".alma-settings-nav-group-title {",
    ".alma-settings-nav .settings-tab-btn {",
    ".alma-settings-nav .settings-tab-btn.active {",
    ":root[data-theme=\"dark\"] .alma-settings-nav .settings-tab-btn.active",
    ".alma-settings-nav-icon {",
    ".alma-settings-content {",
    ".alma-settings-page-head {",
    ".alma-settings-page-title {",
    ".alma-settings-page-desc {",
    ".settings-search-empty {",
    ".alma-settings-modal [hidden] { display: none !important; }",
    ".alma-settings-modal > .modal-footer",
    "grid-template-columns: 208px minmax(0, 1fr);",
  ]) {
    assert.ok(host.includes(selector), `theme-host.css missing ${selector}`);
  }
  // The host must never assign the protected layout variables either.
  assert.ok(!/--(?:wx-rail-w|wx-list-w|mm-sidebar-w|mm-topbar-h)\s*:/.test(host), "host CSS must not assign protected layout variables");

  for (const rel of ["src/main.ts", "src/views/settingsModal.ts", "src/views/almaSidebar.ts", "src/views/railPanel.ts", "src/styles/theme-host.css", "src/locales/en.ts", "src/utils/themePlugins.ts"]) {
    if (!fs.existsSync(path.join(ROOT, rel))) continue;
    assert.ok(!/y2k/i.test(read(rel)), `${rel} still references legacy Y2K`);
  }
});

function fakeSettingsState(platform = "macos") {
  return {
    platform,
    accounts: [{ id: "a1", providerId: "muse", lightweightChat: false }],
    globalShortcutActive: false,
    globalShortcutError: null,
    protocolCaptureEnabled: false,
    proxyPools: [],
    settings: { globalShortcut: "CommandOrControl+Shift+M", aiNoteAccessEnabled: true },
  };
}

function fakeSettingsModal(tab = "general") {
  return {
    kind: "settings",
    tab,
    saving: false,
    error: undefined,
    minimizeToTray: true,
    globalShortcut: "CommandOrControl+Shift+M",
    autoApprove: true,
    isolateSameProxyKeepAlive: true,
    maxWarmDesktopViews: 4,
    idleReclaimMins: 30,
    silentSyncIntervalMins: 15,
    enableProtocolTransport: true,
    uiZoomPercent: 100,
    replyNotificationEnabled: true,
    replySoundEnabled: true,
    replySoundPreset: REPLY_SOUND_PRESETS[0].id,
    replySoundVolume: 85,
    replySoundCustomName: null,
    replySoundCustomDataUrl: null,
    clearReplySoundCustom: false,
    notifyOnlyWhenBackground: true,
    lowQuotaAlertThresholdPct: 10,
    autoFailoverEnabled: true,
    persistentKeepAliveEnabled: true,
  };
}

const fakeSettingsDeps = {
  uiZoomMin: 80,
  uiZoomMax: 140,
  uiZoomStep: 5,
  uiZoomPresets: [90, 100, 110],
  keepAliveNowBusy: false,
  keepAliveNowFeedback: "",
  renderImCard: () => `<div class="settings-group-card"><div class="settings-group-title">IM 渠道</div><button id="im-fake-btn" type="button">im</button></div>`,
};

function renderSettings(platform, tab) {
  return renderSettingsModalHtml(fakeSettingsState(platform), fakeSettingsModal(tab), "inline-modal", fakeSettingsDeps);
}

/** Splits a settings tab body into its top-level [data-settings-item] blocks (root open tag + content). */
function splitBlocks(html) {
  const start = html.indexOf('<div class="settings-tab-body"');
  const hint = html.indexOf('<div class="settings-search-empty"', start);
  const end =
    hint > start ? hint : html.indexOf('<div class="modal-footer">', start);
  assert.ok(start >= 0 && end > start, "settings-tab-body must be followed by the empty hint or the footer");
  const body = html.slice(html.indexOf(">", start) + 1, end);
  const rootRe = /<(div|details) data-settings-item( hidden)? class="([^"]+)"[^>]*>/g;
  const roots = Array.from(body.matchAll(rootRe));
  const blocks = roots.map((match, idx) => {
    const content = body.slice(match.index, idx + 1 < roots.length ? roots[idx + 1].index : body.length);
    const heading = content.match(/<div class="settings-group-title">([^<]*)<\/div>/);
    const summary = content.match(/<summary class="modal-collapsible-summary">([^<]*)<\/summary>/);
    return { hidden: Boolean(match[2]), className: match[3], heading: heading?.[1] ?? summary?.[1] ?? "" };
  });
  return { body, blocks };
}

test("settings modal renders the Alma two-column searchable dialog on desktop", () => {
  setSettingsSearchQuery("");
  const html = renderSettings("macos", "general");
  assert.ok(html.includes(`<div class="modal-card settings-modal-card ${ALMA_SETTINGS_MODAL_CLASS}">`));
  assert.ok(html.includes('<div class="alma-settings-layout">'));
  assert.ok(html.includes('<aside class="alma-settings-nav">'));
  assert.ok(html.includes(`<div class="modal-title alma-settings-nav-title">桌面端设置</div>`));
  assert.ok(html.includes(`<input id="${SETTINGS_SEARCH_INPUT_ID}" class="alma-settings-search-input" type="search" placeholder="搜索设置..." value=""`));
  assert.ok(html.includes('data-settings-search-clear="1"'));
  assert.ok(/class="alma-settings-search-clear"[^>]*hidden>×<\/button>/.test(html), "clear button hidden while query is empty");
  assert.ok(html.includes('<div class="alma-settings-nav-list" role="tablist" aria-orientation="vertical">'));
  assert.ok(html.includes('<div class="alma-settings-nav-group-title" id="settings-nav-group-0">偏好设置</div>'));
  assert.ok(html.includes('<div class="alma-settings-nav-group-title" id="settings-nav-group-1">系统与连接</div>'));
  const navButtons = Array.from(html.matchAll(/<button class="settings-tab-btn alma-settings-nav-item( active)?" type="button" role="tab" aria-selected="(true|false)" aria-controls="settings-tab-panel" data-settings-tab="([a-z]+)"( hidden)?/g));
  assert.deepEqual(navButtons.map((m) => m[3]), ["general", "notifications", "automation", "integrations"]);
  assert.equal(navButtons.filter((m) => m[1]).length, 1);
  assert.equal(navButtons.find((m) => m[3] === "general")[2], "true");
  assert.ok(navButtons.every((m) => !m[4]), "no nav item hidden without a query");
  assert.equal((html.match(/<svg class="alma-settings-nav-icon" width="15" height="15"/g) || []).length, 4, "15px monochrome icon per nav item");
  assert.ok(html.includes('<span class="alma-settings-nav-label">常规与外观</span>'));
  assert.ok(html.includes('<span class="alma-settings-nav-label">通知</span>'));
  assert.ok(html.includes('<span class="alma-settings-nav-label">性能与保活</span>'));
  assert.ok(html.includes('<span class="alma-settings-nav-label">高级与扩展</span>'));
  assert.ok(html.includes('<section class="alma-settings-content">'));
  assert.ok(html.includes('<h2 class="alma-settings-page-title" id="settings-page-title">常规与外观</h2>'));
  assert.ok(html.includes('<p class="alma-settings-page-desc">外观与语言 · 窗口与快捷键 · 本地数据</p>'));
  assert.ok(html.includes('<div class="settings-tab-body" id="settings-tab-panel" role="tabpanel" aria-labelledby="settings-page-title">'));
  assert.ok(html.includes('<div class="settings-search-empty" role="status" hidden>无匹配设置项</div>'));
  assert.ok(!html.includes('class="settings-tabs"'), "desktop must not render the legacy top tab bar");
  // Footer contract is untouched.
  assert.ok(/<button id="modal-cancel-btn" class="btn" type="button"\s*>取消<\/button>/.test(html));
  assert.ok(/<button id="modal-confirm-btn" class="btn primary" type="button"\s*>保存<\/button>/.test(html));
  assert.equal((html.match(/id="modal-cancel-btn"/g) || []).length, 1);
  assert.equal((html.match(/id="modal-confirm-btn"/g) || []).length, 1);

  // Every existing control id / data attribute survives in the two-column layout.
  for (const id of [
    "modal-language-select",
    "modal-ui-zoom-slider",
    "modal-ui-zoom-pct",
    "modal-ui-zoom-reset-btn",
    "theme-plugin-import-input",
    "modal-tray-checkbox",
    "modal-shortcut-input",
    "modal-clear-chat-drafts-btn",
  ]) {
    assert.equal((html.match(new RegExp(`id="${id}"`, "g")) || []).length, 1, `${id} must appear exactly once`);
  }
  for (const action of ["reload", "open-dir", "import", "create-sample", "reset"]) {
    assert.ok(html.includes(`data-theme-action="${action}"`), `missing theme action ${action}`);
  }
  assert.ok(html.includes('class="modal-hint theme-plugin-current-label">当前：Alma 极简石墨</span>'));
  assert.ok(html.includes('data-theme-plugin-card="default"'));
  assert.ok(html.includes('data-theme-plugin-card="alma-soft-dark"'));
  assert.ok(html.includes('data-theme-plugin-card="retro-platinum"'));
  assert.ok(html.includes('data-theme-plugin-card="retro-instrument"'));
  assert.ok(html.includes('data-theme-select="alma-soft-dark"'));
  assert.ok(html.includes('<span class="theme-plugin-card-name">Alma 柔和深灰</span>'));
  assert.ok(html.includes('<span class="theme-plugin-card-name">Alma 极简石墨</span>'));

  const { blocks } = splitBlocks(html);
  assert.deepEqual(blocks.map((b) => b.heading), ["外观与语言", "窗口与快捷键", "本地数据"]);
  assert.ok(blocks.every((b) => !b.hidden));
  assert.ok(html.includes('accept=".json,.css"'));

  // Other desktop tabs keep their ids and derive the page description from their group titles.
  const automation = renderSettings("macos", "automation");
  assert.ok(automation.includes('<h2 class="alma-settings-page-title" id="settings-page-title">性能与保活</h2>'));
  for (const id of [
    "modal-auto-approve-checkbox",
    "modal-protocol-transport-checkbox",
    "modal-ai-note-access-checkbox",
    "modal-isolate-proxy-checkbox",
    "modal-persistent-keep-alive-checkbox",
    "modal-max-warm-input",
    "modal-idle-reclaim-input",
    "modal-sync-interval-input",
    "modal-low-quota-threshold-input",
    "modal-auto-failover-checkbox",
    "modal-batch-lightweight-on-btn",
  ]) {
    assert.equal((automation.match(new RegExp(`id="${id}"`, "g")) || []).length, 1, `automation ${id}`);
  }
  const notifications = renderSettings("macos", "notifications");
  for (const id of ["modal-test-notify-btn", "modal-reply-notification-checkbox", "modal-reply-sound-checkbox", "modal-notify-background-only-checkbox", "modal-reply-sound-volume", "modal-preview-sound-btn", "modal-pick-sound-btn"]) {
    assert.equal((notifications.match(new RegExp(`id="${id}"`, "g")) || []).length, 1, `notifications ${id}`);
  }
  const integrations = renderSettings("macos", "integrations");
  assert.ok(integrations.includes('id="im-fake-btn"'), "IM card renders only on the integrations tab");
  assert.ok(integrations.includes('id="settings-open-proxy-pool-btn"'));
  assert.ok(integrations.includes('id="modal-proto-capture-checkbox"'));
  assert.ok(integrations.includes('id="modal-copy-diagnostics-btn"'));
  assert.ok(!renderSettings("macos", "general").includes('id="im-fake-btn"'));
  // "network" is a legacy alias of integrations.
  const aliased = renderSettingsModalHtml(fakeSettingsState("macos"), fakeSettingsModal("network"), "inline-modal", fakeSettingsDeps);
  assert.ok(/aria-selected="true" aria-controls="settings-tab-panel" data-settings-tab="integrations"\s*>/.test(aliased));

  // Saving state disables nav + footer without changing the structure.
  setSettingsSearchQuery("");
  const savingModal = { ...fakeSettingsModal("general"), saving: true };
  const savingHtml = renderSettingsModalHtml(fakeSettingsState("macos"), savingModal, "inline-modal", fakeSettingsDeps);
  assert.equal((savingHtml.match(/data-settings-tab="[a-z]+"\s+disabled/g) || []).length, 4);
  assert.ok(savingHtml.includes('id="modal-confirm-btn" class="btn primary" type="button" disabled>保存中...</button>'));
  assert.ok(savingHtml.includes('<div class="modal-footer">'));
});

test("mobile keeps the compact single-column settings modal", () => {
  setSettingsSearchQuery("");
  const html = renderSettings("android", "general");
  assert.ok(html.includes('<div class="modal-title">应用设置</div>'));
  assert.ok(html.includes('<div class="settings-tabs" role="tablist">'));
  assert.ok(!html.includes(ALMA_SETTINGS_MODAL_CLASS));
  assert.ok(!html.includes(SETTINGS_SEARCH_INPUT_ID));
  assert.ok(!html.includes("settings-search-empty"));
  assert.ok(/data-settings-tab="general"\s*>常规<\/button>/.test(html));
  assert.ok(/data-settings-tab="automation"\s*>性能与保活<\/button>/.test(html));
  assert.ok(/data-settings-tab="notifications"\s*>通知<\/button>/.test(html));
  assert.ok(!html.includes('data-theme-action="open-dir"'), "open-dir hidden on mobile");
  assert.ok(/<button id="modal-cancel-btn" class="btn" type="button"\s*>取消<\/button>/.test(html));
  assert.ok(/<button id="modal-confirm-btn" class="btn primary" type="button"\s*>保存<\/button>/.test(html));
});

test("settings search filters nav + blocks, persists per open modal instance and resets on reopen", () => {
  // Pure matcher semantics.
  assert.equal(normalizeSettingsQuery("  快捷键   TRAY "), "快捷键 tray");
  assert.equal(matchesSettingsQuery("全局呼出快捷键", "快捷键"), true);
  assert.equal(matchesSettingsQuery("Global shortcut", "SHORTCUT"), true);
  assert.equal(matchesSettingsQuery("全局呼出快捷键", "快捷键 托盘"), false, "terms are AND-ed");
  assert.equal(matchesSettingsQuery("关闭主窗口时最小化到托盘 全局呼出快捷键", "快捷键 托盘"), true);
  assert.equal(matchesSettingsQuery("", "x"), false);
  assert.equal(matchesSettingsQuery("anything", ""), true);
  assert.equal(matchesSettingsQuery("anything", "   "), true);

  // Query hitting a single block on the active tab. The query is bound to one open modal
  // instance, so every render below reuses the same modal object (like main.ts does).
  const openModal = fakeSettingsModal("general");
  const renderOpen = (platform = "macos") =>
    renderSettingsModalHtml(fakeSettingsState(platform), openModal, "inline-modal", fakeSettingsDeps);
  const navStates = (html) =>
    Array.from(html.matchAll(/data-settings-tab="([a-z]+)"( hidden)?/g)).map((m) => `${m[1]}:${m[2] ? "hidden" : "shown"}`);
  const blockStates = (html) =>
    splitBlocks(html).blocks.map((b) => `${b.heading}:${b.hidden ? "hidden" : "shown"}`);
  renderOpen();
  setSettingsSearchQuery("快捷键");
  const html = renderOpen();
  assert.ok(html.includes(`value="快捷键"`));
  assert.deepEqual(blockStates(html), ["外观与语言:hidden", "窗口与快捷键:shown", "本地数据:hidden"]);
  assert.ok(html.includes('<p class="alma-settings-page-desc">窗口与快捷键</p>'), "page description follows visible blocks");
  assert.ok(html.includes('<div class="settings-search-empty" role="status" hidden>'));
  assert.deepEqual(navStates(html), ["general:shown", "notifications:hidden", "automation:hidden", "integrations:hidden"]);
  assert.match(html, /data-settings-nav-group="偏好设置" >/);
  assert.match(html, /data-settings-nav-group="系统与连接" hidden>/);
  assert.match(html, /class="alma-settings-search-clear" type="button" data-settings-search-clear="1" title="清除搜索" aria-label="清除搜索" >×<\/button>/, "clear button visible with a query");
  assert.equal(getSettingsSearchQuery(), "快捷键");

  // A query that only matches another section: that nav item stays, the active pane shows the empty hint.
  setSettingsSearchQuery("通知");
  openModal.tab = "general";
  const notifyOnly = renderOpen();
  assert.deepEqual(navStates(notifyOnly), ["general:hidden", "notifications:shown", "automation:hidden", "integrations:hidden"]);
  assert.ok(notifyOnly.includes('<div class="settings-search-empty" role="status" >无匹配设置项</div>'));
  assert.ok(!notifyOnly.includes("<p class=\"alma-settings-page-desc\">"), "no description without visible blocks");
  assert.ok(splitBlocks(notifyOnly).blocks.every((b) => b.hidden));
  // ...and the matching section shows its blocks.
  openModal.tab = "notifications";
  const notifyTab = renderOpen();
  assert.ok(splitBlocks(notifyTab).blocks.every((b) => !b.hidden));
  assert.ok(notifyTab.includes('<p class="alma-settings-page-desc">回复提醒 · 提示音音量</p>'));

  // Group/label matches show the whole section.
  setSettingsSearchQuery("偏好设置");
  openModal.tab = "general";
  const prefs = renderOpen();
  assert.deepEqual(navStates(prefs), ["general:shown", "notifications:shown", "automation:hidden", "integrations:hidden"]);
  assert.ok(splitBlocks(prefs).blocks.every((b) => !b.hidden));

  // Theme plugin metadata is searchable through card titles.
  setSettingsSearchQuery("Alma 柔和");
  const soft = renderOpen();
  assert.deepEqual(blockStates(soft), ["外观与语言:shown", "窗口与快捷键:hidden", "本地数据:hidden"]);

  // Nothing matches at all.
  setSettingsSearchQuery("zz-no-such-setting");
  const none = renderOpen();
  assert.ok(navStates(none).every((state) => state.endsWith(":hidden")));
  assert.match(none, /data-settings-nav-group="偏好设置" hidden>/);
  assert.match(none, /data-settings-nav-group="系统与连接" hidden>/);
  assert.ok(none.includes('<div class="settings-search-empty" role="status" >无匹配设置项</div>'));

  // The query survives re-renders of the same open modal (tab switch / language change / saving) ...
  setSettingsSearchQuery("草稿");
  openModal.tab = "general";
  const first = renderOpen();
  assert.deepEqual(blockStates(first), ["外观与语言:hidden", "窗口与快捷键:hidden", "本地数据:shown"]);
  openModal.tab = "automation";
  openModal.saving = true;
  const second = renderOpen();
  assert.ok(second.includes('value="草稿"'));
  assert.ok(second.includes('<h2 class="alma-settings-page-title" id="settings-page-title">性能与保活</h2>'));
  assert.ok(splitBlocks(second).blocks.every((b) => b.hidden), "no automation block mentions drafts");
  assert.ok(second.includes('<div class="settings-search-empty" role="status" >'));
  assert.match(second, /data-settings-nav-group="偏好设置" >/);
  assert.match(second, /data-settings-nav-group="系统与连接" hidden>/);
  // ... and resets for a fresh open.
  const reopened = renderSettings("macos", "general");
  assert.ok(reopened.includes('type="search" placeholder="搜索设置..." value=""'));
  assert.equal(getSettingsSearchQuery(), "");
  assert.ok(splitBlocks(reopened).blocks.every((b) => !b.hidden));
  // Mobile never renders search state.
  setSettingsSearchQuery("草稿");
  const mobileOpen = fakeSettingsModal("general");
  renderSettingsModalHtml(fakeSettingsState("android"), mobileOpen, "inline-modal", fakeSettingsDeps);
  setSettingsSearchQuery("草稿");
  const mobileHtml = renderSettingsModalHtml(fakeSettingsState("android"), mobileOpen, "inline-modal", fakeSettingsDeps);
  assert.ok(!mobileHtml.includes(SETTINGS_SEARCH_INPUT_ID));
  assert.ok(splitBlocks(mobileHtml).blocks.every((b) => !b.hidden));

  // Source wiring: self-contained delegated listeners, no main.ts dependency.
  const source = read("src/views/settingsModal.ts");
  assert.ok(source.includes('export const SETTINGS_SEARCH_INPUT_ID = "settings-search-input";'));
  assert.ok(source.includes('export const ALMA_SETTINGS_MODAL_CLASS = "alma-settings-modal";'));
  assert.ok(source.includes('export const SETTINGS_SEARCH_BLOCK_ATTR = "data-settings-item";'));
  for (const key of ["搜索设置...", "偏好设置", "系统与连接", "无匹配设置项", "常规与外观", "清除搜索"]) {
    assert.ok(source.includes(`"${key}"`), `settingsModal.ts missing i18n key ${key}`);
  }
  assert.ok(source.includes("document.addEventListener(\"input\", onSettingsSearchInput)"));
  assert.ok(source.includes("document.addEventListener(\"compositionend\", onSettingsSearchInput)"));
  assert.ok(source.includes("document.addEventListener(\"click\", onSettingsSearchClick)"));
  assert.ok(source.includes("document.addEventListener(\"keydown\", onSettingsSearchKeydown, true)"));
  assert.ok(source.includes("export function applySettingsSearchLive("));
  assert.ok(source.includes("export function setSettingsSearchQuery("));
  assert.ok(source.includes("themePluginErrors"));
  assert.ok(source.includes("data-theme-delete="));
  assert.ok(source.includes("data-theme-select="));
  assert.ok(source.includes("theme-plugin-errors"));
});

/* --------------------------------------------------------------------------
 * Minimal fake DOM for the live settings-search pass
 * -------------------------------------------------------------------------- */

function fakeCompoundMatch(el, part) {
  const re = /([a-zA-Z][a-zA-Z0-9-]*)|\u002e([a-zA-Z0-9_-]+)|#([a-zA-Z0-9_-]+)|\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
  let consumed = 0;
  let match;
  while ((match = re.exec(part))) {
    consumed += match[0].length;
    if (match[1]) {
      if (el.tag !== match[1].toLowerCase()) return false;
    } else if (match[2]) {
      if (!el.classes.has(match[2])) return false;
    } else if (match[3]) {
      if (el.id !== match[3]) return false;
    } else if (match[4]) {
      const raw = match[4];
      let value = raw in el.attrs ? el.attrs[raw] : undefined;
      if (value === undefined && raw.startsWith("data-") && el.dataset) {
        const camel = raw.slice(5).replace(/-([a-z])/g, (_m, ch) => ch.toUpperCase());
        value = el.dataset[camel];
      }
      if (value === undefined || value === null) return false;
      if (match[5] !== undefined && String(value) !== match[5]) return false;
    }
  }
  return consumed === part.length && part.length > 0;
}

function fakeSelectorMatch(el, selector) {
  return selector.split(",").some((branch) => {
    const parts = branch.trim().split(/\s+/);
    let idx = parts.length - 1;
    if (!fakeCompoundMatch(el, parts[idx])) return false;
    idx -= 1;
    let node = el.parent;
    while (idx >= 0 && node) {
      if (node.tag && fakeCompoundMatch(node, parts[idx])) idx -= 1;
      node = node.parent;
    }
    return idx < 0;
  });
}

function fakeEl(spec = {}) {
  const el = {
    tag: (spec.tag ?? "div").toLowerCase(),
    id: spec.id ?? "",
    classes: new Set(spec.classes ?? []),
    attrs: {},
    dataset: spec.dataset ?? {},
    children: [],
    parent: null,
    hidden: Boolean(spec.hidden),
    textContent: spec.text ?? "",
    value: spec.value ?? "",
    clicks: 0,
  };
  for (const [key, value] of Object.entries(spec.attrs ?? {})) el.attrs[key] = String(value);
  if (el.id) el.attrs.id = el.id;
  el.classList = {
    contains: (name) => el.classes.has(name),
    toggle: (name, force) => {
      const on = force === undefined ? !el.classes.has(name) : Boolean(force);
      if (on) el.classes.add(name);
      else el.classes.delete(name);
      return on;
    },
  };
  el.getAttribute = (name) => (name in el.attrs ? el.attrs[name] : null);
  el.append = (...kids) => {
    for (const kid of kids) {
      kid.parent = el;
      el.children.push(kid);
    }
    return el;
  };
  el.click = () => {
    el.clicks += 1;
  };
  el.matches = (sel) => fakeSelectorMatch(el, sel);
  const walk = (node, out) => {
    for (const kid of node.children) {
      out.push(kid);
      walk(kid, out);
    }
    return out;
  };
  el.querySelectorAll = (sel) => walk(el, []).filter((node) => fakeSelectorMatch(node, sel));
  el.querySelector = (sel) => el.querySelectorAll(sel)[0] ?? null;
  el.closest = (sel) => {
    let node = el;
    while (node) {
      if (node.tag && node.matches && node.matches(sel)) return node;
      node = node.parent;
    }
    return null;
  };
  return el;
}

const LIVE_SETTINGS_BLOCKS = {
  general: [
    { text: "外观与语言 界面语言 主题插件 字体与缩放", placeholder: null },
    { text: "窗口与快捷键 关闭主窗口时最小化到托盘 全局呼出快捷键", placeholder: "CommandOrControl+Shift+M（留空禁用）" },
    { text: "本地数据 单聊与群聊的输入草稿仅保存在本机", placeholder: null },
  ],
  notifications: [
    { text: "回复提醒 弹出系统桌面通知 播放回复提示音", placeholder: null },
    { text: "提示音音量 内置音效 通知音效", placeholder: null },
  ],
  automation: [
    { text: "自动化与直连 自动审批非高危权限请求", placeholder: null },
    { text: "内存与保活调度 后台保活窗口上限", placeholder: null },
  ],
  integrations: [
    { text: "代理池路由 支持 Clash 节点导入与账号独立节点绑定", placeholder: null },
    { text: "网络抓包诊断 开启协议抓包", placeholder: null },
  ],
};

const LIVE_SETTINGS_NAV = [
  { title: "偏好设置", tabs: [["general", "常规与外观"], ["notifications", "通知"]] },
  { title: "系统与连接", tabs: [["automation", "性能与保活"], ["integrations", "高级与扩展"]] },
];

/** Builds the desktop two-column dialog skeleton mirroring renderSettingsModalHtml output. */
function buildLiveSettingsDom(activeTab = "general") {
  const doc = fakeEl({ tag: "#document" });
  const card = fakeEl({ classes: ["modal-card", "settings-modal-card", ALMA_SETTINGS_MODAL_CLASS] });
  const input = fakeEl({ tag: "input", id: SETTINGS_SEARCH_INPUT_ID, value: "" });
  const clear = fakeEl({ tag: "button", attrs: { [SETTINGS_SEARCH_CLEAR_ATTR]: "1" }, hidden: true });
  const nav = fakeEl({ classes: ["alma-settings-nav"] });
  const searchBox = fakeEl({ classes: ["alma-settings-search"] });
  searchBox.append(input, clear);
  nav.append(searchBox);
  const groups = [];
  const navButtons = {};
  for (const group of LIVE_SETTINGS_NAV) {
    const groupEl = fakeEl({ classes: ["alma-settings-nav-group"] });
    groupEl.append(fakeEl({ classes: ["alma-settings-nav-group-title"], text: group.title }));
    for (const [tabId, label] of group.tabs) {
      const active = tabId === activeTab;
      const btn = fakeEl({
        tag: "button",
        classes: ["settings-tab-btn", "alma-settings-nav-item", ...(active ? ["active"] : [])],
        attrs: { "data-settings-tab": tabId },
        dataset: { settingsTab: tabId },
        text: label,
      });
      navButtons[tabId] = btn;
      groupEl.append(btn);
    }
    groups.push(groupEl);
    nav.append(groupEl);
  }
  const content = fakeEl({ classes: ["alma-settings-content"] });
  const body = fakeEl({ classes: ["settings-tab-body"] });
  const empty = fakeEl({ classes: [SETTINGS_SEARCH_EMPTY_CLASS], hidden: true, text: "无匹配设置项" });
  const blocks = [];
  const rebuildBlocks = (tabId) => {
    blocks.length = 0;
    for (const spec of LIVE_SETTINGS_BLOCKS[tabId] ?? []) {
      const block = fakeEl({ classes: ["settings-group-card"], attrs: { [SETTINGS_SEARCH_BLOCK_ATTR]: "" }, text: spec.text });
      if (spec.placeholder) {
        block.append(fakeEl({ tag: "input", attrs: { placeholder: spec.placeholder } }));
      }
      blocks.push(block);
      block.parent = body;
    }
    body.children = [...blocks, empty];
    empty.parent = body;
  };
  rebuildBlocks(activeTab);
  content.append(body);
  card.append(nav, content);
  doc.append(card);
  const setActiveTab = (tabId) => {
    for (const [id, btn] of Object.entries(navButtons)) btn.classList.toggle("active", id === tabId);
    rebuildBlocks(tabId);
  };
  return { doc, card, input, clear, nav, groups, navButtons, body, empty, blocks, setActiveTab };
}

test("live settings search matches group titles (`偏好设置` / `系统与连接`) consistently with re-render", () => {
  // Establish the render-time index for a clean open modal.
  setSettingsSearchQuery("");
  const renderOpen = fakeSettingsModal("general");
  renderSettingsModalHtml(fakeSettingsState("macos"), renderOpen, "inline-modal", fakeSettingsDeps);

  const dom = buildLiveSettingsDom("general");
  const hiddenOf = () =>
    Object.fromEntries(Object.entries(dom.navButtons).map(([id, btn]) => [id, btn.hidden]));
  const blockStates = () => dom.blocks.map((block) => block.hidden);
  const renderedNavStates = (query) => {
    setSettingsSearchQuery(query);
    renderOpen.tab = "general";
    const html = renderSettingsModalHtml(fakeSettingsState("macos"), renderOpen, "inline-modal", fakeSettingsDeps);
    return Object.fromEntries(
      Array.from(html.matchAll(/data-settings-tab="([a-z]+)"( hidden)?/g))
        .filter((m) => m.index < html.indexOf("alma-settings-content"))
        .map((m) => [m[1], Boolean(m[2])])
    );
  };
  const renderedBlockStates = (query) => {
    setSettingsSearchQuery(query);
    renderOpen.tab = "general";
    return splitBlocks(renderSettingsModalHtml(fakeSettingsState("macos"), renderOpen, "inline-modal", fakeSettingsDeps)).blocks
      .map((block) => block.hidden);
  };
  // Rebuild the index for the live pass from the clean open render.
  setSettingsSearchQuery("");
  renderSettingsModalHtml(fakeSettingsState("macos"), fakeSettingsModal("general"), "inline-modal", fakeSettingsDeps);
  renderSettingsModalHtml(fakeSettingsState("macos"), renderOpen, "inline-modal", fakeSettingsDeps);

  // 1) Group title of the active section: all its cards stay visible (no hiding), only its group remains.
  dom.input.value = "偏好设置";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(hiddenOf(), { general: false, notifications: false, automation: true, integrations: true });
  assert.equal(dom.groups[0].hidden, false);
  assert.equal(dom.groups[1].hidden, true);
  assert.deepEqual(blockStates(), [false, false, false], "every card of the matching group stays visible");
  assert.equal(dom.empty.hidden, true);
  assert.equal(dom.clear.hidden, false);
  assert.equal(Object.values(dom.navButtons).reduce((sum, btn) => sum + btn.clicks, 0), 0, "active tab stays, no click");
  assert.deepEqual(hiddenOf(), renderedNavStates("偏好设置"));
  assert.deepEqual(blockStates(), renderedBlockStates("偏好设置"));

  // 2) Group title of another section: that section becomes visible and gets selected.
  dom.input.value = "系统与连接";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(hiddenOf(), { general: true, notifications: true, automation: false, integrations: false });
  assert.equal(dom.groups[0].hidden, true);
  assert.equal(dom.groups[1].hidden, false);
  assert.equal(dom.navButtons.automation.clicks, 1, "first matching nav item is clicked for tab switch");
  assert.equal(dom.empty.hidden, false, "active section has no hit before the tab actually switches");
  assert.deepEqual(hiddenOf(), renderedNavStates("系统与连接"));

  // 3) After main.ts switches to the matched tab, its cards show without further filtering.
  dom.setActiveTab("automation");
  dom.input.value = "系统与连接";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(blockStates(), [false, false], "matching group title shows every card of the selected section");
  assert.equal(dom.empty.hidden, true);
  assert.equal(dom.navButtons.automation.clicks, 1, "no extra click once already on the matched tab");

  // 4) Block-level query still filters cards and hides non-matching nav items.
  dom.setActiveTab("general");
  dom.input.value = "草稿";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(blockStates(), [true, true, false]);
  assert.equal(dom.empty.hidden, true);
  assert.deepEqual(hiddenOf(), { general: false, notifications: true, automation: true, integrations: true });
  assert.deepEqual(blockStates(), renderedBlockStates("草稿"));

  // 5) Placeholder attribute text is searchable in the live pass too.
  dom.input.value = "留空禁用";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(blockStates(), [true, false, true]);
  assert.equal(dom.empty.hidden, true);

  // 6) Nothing matches: every nav item/group hidden and the empty hint shows.
  dom.input.value = "zz-nothing-here";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(hiddenOf(), { general: true, notifications: true, automation: true, integrations: true });
  assert.equal(dom.groups[0].hidden, true);
  assert.equal(dom.groups[1].hidden, true);
  assert.deepEqual(blockStates(), [true, true, true]);
  assert.equal(dom.empty.hidden, false);

  // 7) Clearing the input restores everything.
  dom.input.value = "";
  applySettingsSearchLive(dom.doc);
  assert.deepEqual(hiddenOf(), { general: false, notifications: false, automation: false, integrations: false });
  assert.equal(dom.groups[0].hidden, false);
  assert.equal(dom.groups[1].hidden, false);
  assert.deepEqual(blockStates(), [false, false, false]);
  assert.equal(dom.empty.hidden, true);
  assert.equal(dom.clear.hidden, true);
});

test("sidebar theme toggle wiring (almaSidebar.ts, falling back to railPanel.ts) and main.ts theme actions", () => {
  const sidebarCandidates = ["src/views/almaSidebar.ts", "src/views/railPanel.ts"].filter((rel) => fs.existsSync(path.join(ROOT, rel)));
  assert.ok(sidebarCandidates.length > 0, "expected almaSidebar.ts or railPanel.ts");
  const sidebar = read(sidebarCandidates[0]);
  assert.ok(sidebar.includes('id="skin-toggle-btn"'), `${sidebarCandidates[0]} must expose #skin-toggle-btn`);
  assert.ok(sidebar.includes("切换主题插件（当前：{0}）"), `${sidebarCandidates[0]} must label the theme cycle action`);
  assert.ok(sidebar.includes("data-theme-plugin-current"), `${sidebarCandidates[0]} must expose data-theme-plugin-current`);

  const main = read("src/main.ts");
  assert.ok(main.includes('id: "act:cycle-theme"'));
  assert.ok(main.includes('id: "act:reload-themes"'));
  assert.ok(main.includes('id: "act:reset-theme"'));
  assert.ok(!main.includes('id: "act:cycle-skin"'));
  assert.ok(main.includes("MAX_THEME_PLUGIN_IMPORT_BYTES = 256 * 1024"));
  assert.ok(main.includes("file.size > MAX_THEME_PLUGIN_IMPORT_BYTES"));
  assert.ok(main.includes('invoke<ThemePluginListResult>("list_theme_plugins")'));
  assert.ok(main.includes('invoke<ThemePluginPackage>("import_theme_plugin"'));
  assert.ok(main.includes('invoke<ThemePluginPackage>("create_sample_theme_plugin"'));
  assert.ok(main.includes('invoke("delete_theme_plugin"'));
  assert.ok(main.includes('invoke<string>("open_themes_dir"'));
  assert.ok(main.includes("resolveInitialThemePlugin()"));
});

test("Wave 1B dependency: cold shell schema v5 (Alma sidebar) must land in main.ts", () => {
  const main = read("src/main.ts");
  assert.match(
    main,
    /const COLD_SHELL_SCHEMA_VERSION = 5;/,
    "COLD_SHELL_SCHEMA_VERSION must be bumped to 5 by Wave 1B (Alma sidebar cold shell); this assertion stays red until Wave 1B lands"
  );
});

test("v1.0.0 standalone identity, port isolation and Muse PNG icons are intact", () => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  assert.equal(conf.productName, "multi-muse");
  assert.equal(conf.identifier, "com.zzzzes.multimuse");

  const storage = read("src-tauri/src/storage.rs");
  assert.ok(
    storage.includes("pub const DEFAULT_BROWSER_BRIDGE_PORT: u16 = 17895;"),
    "storage.rs must default to the isolated browser bridge port 17895"
  );

  const index = read("index.html");
  assert.ok(index.includes("<title>multi-muse</title>"));
  assert.ok(index.includes("/logos/multi-muse-logo.png"));
  assert.ok(!/https?:\/\//i.test(index));

  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const rel of ["public/logos/muse.png", "public/logos/multi-muse-logo.png"]) {
    const file = path.join(ROOT, rel);
    assert.ok(fs.existsSync(file), `${rel} must exist`);
    const bytes = fs.readFileSync(file);
    assert.ok(bytes.length > 0, `${rel} must be non-empty`);
    assert.ok(bytes.subarray(0, 8).equals(pngSignature), `${rel} must be a valid PNG`);
  }

  for (const rel of [
    "src-tauri/icons/icon.icns",
    "src-tauri/icons/icon.ico",
    "src-tauri/icons/icon.png",
    "src-tauri/icons/app-icon-source.png",
    "browser-extension/icons/32.png",
    "browser-extension/icons/64.png",
    "browser-extension/icons/128.png",
  ]) {
    const file = path.join(ROOT, rel);
    assert.ok(fs.existsSync(file), `${rel} must exist`);
    assert.ok(fs.statSync(file).size > 0, `${rel} must be non-empty`);
  }
});
