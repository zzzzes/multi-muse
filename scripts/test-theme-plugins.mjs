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

const BUILTIN_IDS = ["default", "retro-platinum", "retro-instrument"];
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

test("three builtin theme plugins are structurally valid and accessible (WCAG >= 4.5:1)", () => {
  const builtins = listBuiltinThemePlugins();
  assert.deepEqual(builtins.map((plugin) => plugin.id), BUILTIN_IDS);
  assert.equal(DEFAULT_THEME_PLUGIN_ID, "default");
  assert.equal(listBuiltinThemePlugins()[0].id, "default");
  assert.equal(listBuiltinThemePlugins()[0].css, "");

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
        assert.ok(
          contrast(tokens["--mm-text"], tokens[surface]) >= 4.5,
          `${plugin.id}/${mode} text on ${surface} below 4.5:1`
        );
        assert.ok(
          contrast(tokens["--mm-text-sub"], tokens[surface]) >= 4.5,
          `${plugin.id}/${mode} text-sub on ${surface} below 4.5:1`
        );
        assert.ok(
          contrast(tokens["--mm-accent"], tokens[surface]) >= 4.5,
          `${plugin.id}/${mode} accent on ${surface} below 4.5:1`
        );
      }
      const mutedSurfaces = [
        "--mm-rail-bg",
        "--mm-list-bg",
        "--mm-header-bg",
        "--mm-stage-bg",
        "--mm-card-bg",
        "--mm-input-bg",
        "--mm-list-hover",
        "--mm-bubble-ai",
      ];
      for (const surface of mutedSurfaces) {
        assert.ok(
          contrast(tokens["--mm-text-muted"], tokens[surface]) >= 4.5,
          `${plugin.id}/${mode} text-muted on ${surface} below 4.5:1`
        );
      }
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
        contrast(tokens["--mm-text"], tokens["--mm-bubble-ai"]) >= 4.5,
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

  for (const plugin of [...builtins, platinum, instrument]) {
    assert.ok(!/#ffd166|#ffe066|#07c160/i.test(JSON.stringify(plugin)), `${plugin.id} must avoid bright yellow / QQ green`);
  }
});

test("token and CSS sanitizers block XSS, imports, obfuscation and remote resources", () => {
  assert.equal(isValidThemeTokenKey("--mm-rail-bg"), true);
  assert.equal(isValidThemeTokenKey("--mm-bg"), true);
  assert.equal(isValidThemeTokenKey("--wx-rail-bg"), false);
  assert.equal(isValidThemeTokenKey("--mm-Bad"), false);
  assert.equal(isValidThemeTokenKey("--mm-"), false);
  assert.equal(isValidThemeTokenKey("--mm-has space"), false);
  assert.equal(isValidThemeTokenKey(null), false);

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
  ];
  for (const bad of badTokenValues) {
    assert.equal(sanitizeThemeTokenValue(bad), null, `token value should be rejected: ${bad}`);
  }
  assert.equal(sanitizeThemeTokenValue(" #123456 "), "#123456");
  assert.equal(sanitizeThemeTokenValue("rgba(10, 20, 30, 0.5)"), "rgba(10, 20, 30, 0.5)");
  assert.equal(sanitizeThemeTokenValue("inset 1px 1px 0 #ffffff"), "inset 1px 1px 0 #ffffff");

  assert.deepEqual(
    sanitizeThemeTokens({
      light: { "--mm-accent": "#123456", "--bad": "red", "--mm-bg": "url(x)", "--mm-text": "ok" },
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
  ];
  for (const bad of badCssCases) {
    const result = sanitizeThemeCss(bad);
    assert.equal(result.blocked, true, `CSS should be blocked: ${bad}`);
    assert.equal(result.css, "", `blocked CSS must be empty: ${bad}`);
    assert.ok(result.reason, `blocked CSS must include a reason: ${bad}`);
  }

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
    { ...user, id: "my-retro", name: "dupe" },
    { ...user, id: "Bad/Id" },
    { ...user, id: "evil-css", css: ".x { background: url(https://evil.test/x); }" },
  ]);
  assert.deepEqual(merged.map((plugin) => plugin.id), ["default", "retro-platinum", "retro-instrument", "my-retro", "evil-css"]);
  const added = merged.find((plugin) => plugin.id === "my-retro");
  assert.equal(added.source, "user");
  assert.equal(added.name, "My Retro");
  assert.deepEqual(added.modes, ["light", "dark"]);
  assert.ok(!added.css.includes("/*"));
  const evil = merged.find((plugin) => plugin.id === "evil-css");
  assert.equal(evil.css, "");
  assert.ok(evil.warnings.some((warning) => warning.includes("url()")));
  assert.equal(themePluginDisplayName(added, "zh-CN"), "我的复古");
  assert.equal(themePluginDisplayName(added, "en"), "My Retro");
  const preview = themePluginPreviewFor(added);
  assert.equal(preview.light.bg, "#f4efe6");
  assert.equal(preview.light.surface, "#fbf7ef");
  assert.equal(preview.dark.bg, "#211c18");
});

test("applyThemePlugin maintains 3 ordered styles and geometry guard is always last", () => {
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
  assert.ok(tokensCss.includes("--mm-text: #18181b;"));
  assert.ok(tokensCss.includes("--mm-text: #ececef;"));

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

  const guard = doc.getElementById(THEME_GUARD_STYLE_ID).textContent;
  assert.equal(guard, THEME_GEOMETRY_GUARD_CSS);
  assert.ok(guard.trimStart().startsWith("@layer mm-guard {"), "guard must live in @layer mm-guard");
  assert.ok(guard.trimEnd().endsWith("}"));
  assert.match(guard, /\.wx-stage-header\s*\{[^}]*height:\s*52px\s*!important;[^}]*min-height:\s*52px\s*!important;[^}]*max-height:\s*52px\s*!important;[^}]*flex:\s*0 0 52px\s*!important;[^}]*margin-top:\s*0\s*!important;[^}]*margin-bottom:\s*0\s*!important;[^}]*box-sizing:\s*border-box\s*!important;/s);
  assert.match(guard, /\.wx-webview-mount-hole\s*\{[^}]*background:\s*transparent\s*!important;[^}]*background-color:\s*transparent\s*!important;[^}]*background-image:\s*none\s*!important;/s);
  assert.match(guard, /\.wx-sidebar-edge-dock\s*\{[^}]*width:\s*18px\s*!important;[^}]*min-width:\s*18px\s*!important;[^}]*max-width:\s*18px\s*!important;[^}]*flex:\s*0 0 18px\s*!important;[^}]*margin-left:\s*0\s*!important;[^}]*margin-right:\s*0\s*!important;[^}]*box-sizing:\s*border-box\s*!important;/s);
  assert.match(guard, /\.wx-detail-drawer\s*\{[^}]*width:\s*258px\s*!important;[^}]*min-width:\s*258px\s*!important;[^}]*max-width:\s*258px\s*!important;[^}]*flex:\s*0 0 258px\s*!important;[^}]*box-sizing:\s*border-box\s*!important;[^}]*margin-left:\s*0\s*!important;[^}]*margin-right:\s*0\s*!important;/s);
  assert.match(guard, /#bb-split-resizer,\s*\.bb-split-resizer\s*\{[^}]*width:\s*8px\s*!important;[^}]*min-width:\s*8px\s*!important;[^}]*max-width:\s*8px\s*!important;[^}]*flex:\s*0 0 8px\s*!important;[^}]*box-sizing:\s*border-box\s*!important;/s);
  assert.match(guard, /\.wx-rail\.is-collapsed\s*\{[^}]*width:\s*0\s*!important;[^}]*min-width:\s*0\s*!important;[^}]*max-width:\s*0\s*!important;[^}]*flex:\s*0 0 0px\s*!important;[^}]*padding:\s*0\s*!important;[^}]*margin:\s*0\s*!important;[^}]*border-right-width:\s*0\s*!important;[^}]*border-left-width:\s*0\s*!important;[^}]*box-shadow:\s*none\s*!important;[^}]*box-sizing:\s*border-box\s*!important;/s);
  assert.match(guard, /\.wx-middle-col\.is-collapsed\s*\{[^}]*width:\s*0\s*!important;[^}]*min-width:\s*0\s*!important;[^}]*max-width:\s*0\s*!important;[^}]*flex:\s*0 0 0px\s*!important;[^}]*padding-left:\s*0\s*!important;[^}]*padding-right:\s*0\s*!important;[^}]*margin:\s*0\s*!important;[^}]*border-right-width:\s*0\s*!important;[^}]*border-left-width:\s*0\s*!important;[^}]*box-shadow:\s*none\s*!important;[^}]*box-sizing:\s*border-box\s*!important;/s);

  // Malicious CSS must be blocked and invalid plugins fall back to default.
  const badPlugin = {
    ...getBuiltinThemePlugin("default"),
    id: "xss-theme",
    tokens: {
      light: { "--mm-accent": "#123456", "--mm-text": "red; } body { display:none" },
      dark: { "--mm-bg": "url(https://evil.test/x)" },
    },
    css: "@import 'https://evil.test/x.css'; body { background: url(https://evil.test/x); }",
  };
  applyThemePlugin(badPlugin, doc);
  const injected = doc.getElementById(THEME_TOKEN_STYLE_ID).textContent;
  assert.ok(!injected.includes("display:none"));
  assert.ok(!injected.includes("evil.test"));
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
  assert.deepEqual(merged.map((plugin) => plugin.id), ["default", "retro-platinum", "retro-instrument", "my-retro"]);
  let current = "default";
  const visited = [];
  for (let i = 0; i < merged.length; i += 1) {
    visited.push(current);
    current = nextThemePlugin(merged, current).id;
  }
  assert.deepEqual(visited, ["default", "retro-platinum", "retro-instrument", "my-retro"]);
  assert.equal(current, "default");
  assert.equal(nextThemePlugin(merged, "unknown").id, "retro-platinum");
  assert.equal(nextThemePlugin([], "default").id, "retro-platinum");
  assert.equal(resolveThemePlugin(merged, "deleted-id").id, "default");
});

test("theme host CSS, removed Y2K assets, settings/rail/main wiring stay clean", () => {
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
  assert.ok(hostLines >= 250 && hostLines <= 380, `theme-host.css should stay compact (got ${hostLines} lines)`);
  assert.equal(host.split("\n")[0].trim(), "@layer mm-guard;");
  assert.ok(host.includes("--mm-text-muted: #575e6b;"));
  assert.ok(host.includes("--mm-text-muted: #8f94a3;"));
  assert.ok(host.includes(".wx-chat-row.active :is(.wx-chat-time, .wx-chat-preview, .wx-chat-sub)"));
  assert.ok(host.includes(".wx-contact-row.active :is(.wx-contact-sub, .wx-contact-meta)"));
  assert.ok(host.includes("color-mix(in srgb, var(--mm-list-active-text, var(--mm-text)) 85%, transparent)"));
  assert.ok(host.includes("--mm-rail-bg: #141416;"));
  assert.ok(host.includes("--mm-rail-bg: #f3f4f6;"));
  assert.ok(host.includes("--mm-text: #ececef;"));
  assert.ok(host.includes("--mm-text: #18181b;"));
  assert.ok(host.includes("--mm-accent: #7aa2f7;"));
  assert.ok(host.includes("--mm-accent: #2563eb;"));
  assert.ok(host.includes("prefers-reduced-motion: reduce"));
  assert.ok(host.includes("animation: none !important;"));
  assert.ok(host.includes("transition: none !important;"));
  assert.match(host, /\.inline-modal[\s\S]*?backdrop-filter:\s*none;/);
  assert.ok(host.includes(".theme-plugin-grid"));
  assert.ok(host.includes(".theme-plugin-card"));
  assert.ok(host.includes(".theme-plugin-card-delete"));
  assert.ok(host.includes(".theme-plugin-errors"));

  for (const rel of ["src/main.ts", "src/views/settingsModal.ts", "src/views/railPanel.ts", "src/styles/theme-host.css", "src/locales/en.ts", "src/utils/themePlugins.ts"]) {
    assert.ok(!/y2k/i.test(read(rel)), `${rel} still references legacy Y2K`);
  }

  const settings = read("src/views/settingsModal.ts");
  for (const action of ["reload", "open-dir", "import", "create-sample", "reset"]) {
    assert.ok(settings.includes(`data-theme-action="${action}"`), `missing theme action ${action}`);
  }
  assert.ok(settings.includes('accept=".json,.css"'));
  assert.ok(settings.includes("data-theme-action=\"open-dir\""));
  assert.match(settings, /isMobile\s*\?\s*""\s*:/s, "open-dir button must be hidden on mobile");
  assert.ok(settings.includes("data-theme-delete="));
  assert.ok(settings.includes("data-theme-select="));
  assert.ok(settings.includes("theme-plugin-errors"));
  assert.ok(settings.includes("themePluginErrors"));

  const rail = read("src/views/railPanel.ts");
  assert.ok(rail.includes('id="skin-toggle-btn"'));
  assert.ok(rail.includes("切换主题插件（当前：{0}）"));
  assert.ok(rail.includes("data-theme-plugin-current"));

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
  assert.match(main, /const COLD_SHELL_SCHEMA_VERSION = 4;/);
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
