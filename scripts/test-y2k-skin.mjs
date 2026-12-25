// Run with node scripts/test-y2k-skin.mjs. No browser or network required.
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
  };
}

globalThis.document = { documentElement: { dataset: {} } };
globalThis.localStorage = memoryStorage();
const vite = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const mod = await vite.ssrLoadModule("/src/utils/y2kSkin.ts");
await vite.close();

const {
  Y2K_SKINS,
  Y2K_SKIN_STORAGE_KEY,
  DEFAULT_Y2K_SKIN,
  isY2kSkinId,
  getY2kSkin,
  loadY2kSkin,
  saveY2kSkin,
  applyY2kSkin,
  nextY2kSkin,
  y2kSkinName,
} = mod;

const SKIN_IDS = ["y2k-sky", "y2k-classic", "y2k-neon", "y2k-farm"];

test("Y2K skin engine exposes the exact 4-skin whitelist and bilingual metadata", () => {
  assert.deepEqual(Y2K_SKINS.map((skin) => skin.id), SKIN_IDS);
  assert.equal(DEFAULT_Y2K_SKIN, "y2k-sky");
  assert.equal(Y2K_SKIN_STORAGE_KEY, "multimuse_y2k_skin");
  assert.equal(new Set(Y2K_SKINS.map((skin) => skin.nameZh)).size, 4);
  assert.equal(new Set(Y2K_SKINS.map((skin) => skin.nameEn)).size, 4);

  for (const skin of Y2K_SKINS) {
    assert.equal(isY2kSkinId(skin.id), true);
    assert.ok(skin.nameZh.trim().length > 0);
    assert.ok(skin.nameEn.trim().length > 0);
    assert.ok(skin.taglineZh.trim().length > 0);
    assert.ok(skin.taglineEn.trim().length > 0);
    for (const mode of ["light", "dark"]) {
      const preview = skin.preview[mode];
      for (const key of ["title", "frame", "paper", "side", "accent", "sel", "text"]) {
        assert.match(preview[key], /^#[0-9a-f]{6}$/i, `${skin.id}.${mode}.${key}`);
      }
      assert.notEqual(preview.title, preview.paper);
    }
    assert.equal(getY2kSkin(skin.id).id, skin.id);
    assert.equal(y2kSkinName(skin.id, "zh-CN"), skin.nameZh);
    assert.equal(y2kSkinName(skin.id, "en"), skin.nameEn);
  }
  assert.equal(isY2kSkinId("y2k-invalid"), false);
  assert.equal(isY2kSkinId(null), false);
  assert.equal(isY2kSkinId(42), false);
  assert.equal(getY2kSkin("y2k-invalid").id, "y2k-sky");
});

test("load/save persist through the whitelist key and invalid or failing storage falls back", () => {
  const store = memoryStorage();
  assert.equal(loadY2kSkin(store), "y2k-sky");
  for (const id of SKIN_IDS) {
    assert.equal(saveY2kSkin(id, store), id);
    assert.equal(store.getItem("multimuse_y2k_skin"), id);
    assert.equal(loadY2kSkin(store), id);
  }

  const invalid = memoryStorage({ "multimuse_y2k_skin": "evil-skin" });
  assert.equal(loadY2kSkin(invalid), "y2k-sky");

  const throwingRead = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  assert.equal(loadY2kSkin(throwingRead), "y2k-sky");
  assert.equal(saveY2kSkin("y2k-neon", throwingRead), "y2k-neon");
  assert.equal(saveY2kSkin('\"><script>', throwingRead), "y2k-sky");

  const fallbackStore = memoryStorage();
  assert.equal(saveY2kSkin("unknown", fallbackStore), "y2k-sky");
  assert.equal(fallbackStore.getItem("multimuse_y2k_skin"), "y2k-sky");
});

test("applyY2kSkin writes dataset.skin and nextY2kSkin cycles all four skins", () => {
  const dataset = globalThis.document.documentElement.dataset;
  for (const id of SKIN_IDS) {
    assert.equal(applyY2kSkin(id), id);
    assert.equal(dataset.skin, id);
  }
  assert.equal(applyY2kSkin("bad-skin"), "y2k-sky");
  assert.equal(dataset.skin, "y2k-sky");

  let current = "y2k-sky";
  const visited = [];
  for (let i = 0; i < 4; i += 1) {
    visited.push(current);
    current = nextY2kSkin(current);
  }
  assert.deepEqual(visited, SKIN_IDS);
  assert.equal(current, "y2k-sky");
  assert.equal(nextY2kSkin("unknown"), nextY2kSkin("y2k-sky"));

  globalThis.localStorage = memoryStorage();
  saveY2kSkin("y2k-farm");
  assert.equal(loadY2kSkin(), "y2k-farm");
});

const REQUIRED_VARS = [
  "--y2k-title-bg", "--y2k-title-fg", "--y2k-title-border",
  "--y2k-frame", "--y2k-paper", "--y2k-paper-border",
  "--y2k-text", "--y2k-muted",
  "--y2k-side-bg", "--y2k-side-border",
  "--y2k-group-bg", "--y2k-row-hover",
  "--y2k-sel-bg", "--y2k-sel-border", "--y2k-sel-fg",
  "--y2k-strip-bg", "--y2k-input-bg", "--y2k-input-border",
  "--y2k-btn-bg", "--y2k-btn-border", "--y2k-btn-fg",
  "--y2k-btn-primary-bg", "--y2k-btn-primary-border", "--y2k-btn-primary-fg",
  "--y2k-raise", "--y2k-sunken", "--y2k-press",
  "--y2k-code-bg", "--y2k-code-border",
  "--y2k-accent", "--y2k-me", "--y2k-peer",
  "--y2k-radius", "--y2k-dash",
];

function parsePaletteBlocks(css) {
  const blocks = new Map();
  const re = /:root\[data-skin="([^"]+)"\]\[data-theme="(light|dark)"\]\s*\{([\s\S]*?)\n\}/g;
  let match;
  while ((match = re.exec(css))) {
    const vars = {};
    for (const line of match[3].split("\n")) {
      const m = line.match(/^\s*(--[\w-]+)\s*:\s*([^;]+);/);
      if (m) vars[m[1]] = m[2].trim();
    }
    blocks.set(`${match[1]}:${match[2]}`, vars);
  }
  return blocks;
}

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

const hexes = (value) => value.match(/#[0-9a-f]{6}/gi) ?? [];

test("y2k-theme.css defines all 8 palettes with required tokens and >=4.5:1 contrast", () => {
  const css = read("src/styles/y2k-theme.css");
  for (const id of SKIN_IDS) {
    for (const mode of ["light", "dark"]) {
      assert.ok(
        css.includes(`:root[data-skin="${id}"][data-theme="${mode}"]`),
        `missing palette selector ${id}/${mode}`,
      );
    }
  }
  const blocks = parsePaletteBlocks(css);
  assert.equal(blocks.size, 8, "expected 4x2 explicit palette blocks");

  for (const id of SKIN_IDS) {
    for (const mode of ["light", "dark"]) {
      const vars = blocks.get(`${id}:${mode}`);
      assert.ok(vars, `missing parsed palette ${id}/${mode}`);
      for (const name of REQUIRED_VARS) {
        assert.ok(vars[name], `${id}/${mode} missing ${name}`);
      }
      const solid = (name) => {
        const value = vars[name];
        const found = hexes(value);
        assert.ok(found.length > 0, `${id}/${mode} ${name} should include a hex color`);
        return found[0];
      };
      for (const surface of ["--y2k-paper", "--y2k-side-bg", "--y2k-group-bg", "--y2k-strip-bg", "--y2k-input-bg", "--y2k-btn-bg"]) {
        assert.ok(
          contrast(solid("--y2k-text"), solid(surface)) >= 4.5,
          `${id}/${mode} text on ${surface} below 4.5:1`,
        );
        assert.ok(
          contrast(solid("--y2k-muted"), solid(surface)) >= 4.5,
          `${id}/${mode} muted on ${surface} below 4.5:1`,
        );
      }
      for (const surface of ["--y2k-paper", "--y2k-group-bg", "--y2k-strip-bg"]) {
        assert.ok(
          contrast(solid("--y2k-accent"), solid(surface)) >= 4.5,
          `${id}/${mode} accent on ${surface} below 4.5:1`,
        );
      }
      assert.ok(contrast(solid("--y2k-sel-fg"), solid("--y2k-sel-bg")) >= 4.5, `${id}/${mode} selection contrast`);
      assert.ok(contrast(solid("--y2k-btn-fg"), solid("--y2k-btn-bg")) >= 4.5, `${id}/${mode} button contrast`);
      assert.ok(contrast(solid("--y2k-text"), solid("--y2k-peer")) >= 4.5, `${id}/${mode} peer bubble contrast`);

      for (const stop of hexes(vars["--y2k-title-bg"])) {
        assert.ok(contrast(solid("--y2k-title-fg"), stop) >= 4.5, `${id}/${mode} title contrast on ${stop}`);
      }
      for (const stop of hexes(vars["--y2k-btn-primary-bg"])) {
        assert.ok(contrast(solid("--y2k-btn-primary-fg"), stop) >= 4.5, `${id}/${mode} primary button contrast on ${stop}`);
      }
      for (const stop of hexes(vars["--y2k-me"])) {
        assert.ok(contrast(solid("--y2k-title-fg"), stop) >= 4.5, `${id}/${mode} user bubble contrast on ${stop}`);
      }
    }
  }
});

test("visual system is CSP-safe and has no external CDN/font/asset references", () => {
  const css = read("src/styles/y2k-theme.css");
  const html = read("index.html");
  const logoBytes = fs.readFileSync(path.join(ROOT, "public/logos/multi-muse-logo.png"));
  assert.ok(!/@import\s+(?:url\()?["']?https?:/i.test(css), "no remote CSS import");
  assert.ok(!/@font-face/i.test(css), "no web font declarations");
  assert.ok(!/url\(\s*["']?(?:https?:)?\/\//i.test(css), "no remote url() in CSS");
  assert.ok(!/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg\.com|cdnjs/i.test(css + html));
  assert.ok(!/https?:\/\//i.test(css), "no external URLs in Y2K stylesheet");
  assert.ok(!/https?:\/\//i.test(html), "no external URLs in index.html");
  assert.ok(logoBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "logo must be a valid local PNG");
  assert.ok(!css.includes("#07c160"), "WeChat green must not appear in Y2K palette");
});

test("Y2K stylesheet covers core components and preserves geometry redlines", () => {
  const css = read("src/styles/y2k-theme.css");
  const stylesEntry = read("src/styles.css");
  assert.ok(stylesEntry.trim().endsWith('@import "./styles/y2k-theme.css";'));
  for (const selector of [
    ".wx-stage-header", ".modal-head", ".modal-title", ".bb-tab-bar", ".wx-mob-header",
    ".wx-chat-row.active", ".wx-chat-row.is-active", ".wx-rail-app-tile.is-active",
    ".wx-presence-dot", ".wx-composer-card", ".md-code-block", ".y2k-skin-card",
    ".wx-middle-col", ".wx-detail-drawer", ".mobile-bottom-nav",
  ]) {
    assert.ok(css.includes(selector), `missing Y2K rules for ${selector}`);
  }
  assert.match(css, /\.wx-stage-header\s*\{[^}]*height:\s*52px;[^}]*flex:\s*0 0 52px;[^}]*margin-top:\s*0;/s);
  assert.match(css, /\.wx-webview-mount-hole\s*\{\s*background:\s*transparent;\s*\}/);
  assert.match(css, /\.wx-sidebar-edge-dock\s*\{[^}]*width:\s*18px;/s);
  assert.match(css, /\.wx-detail-drawer\s*\{[^}]*width:\s*258px;[^}]*flex:\s*0 0 258px;/s);
  assert.match(css, /\.bb-split-resizer\s*\{[^}]*width:\s*8px;[^}]*flex:\s*0 0 8px;/s);

  const desktop = read("src/styles/desktop-wx.css");
  assert.match(desktop, /\.wx-stage-header\s*\{\s*height:\s*52px;\s*flex:\s*0 0 52px;/);
  assert.match(desktop, /\.wx-webview-mount-hole\s*\{[\s\S]*?background:\s*transparent;/);
  assert.match(desktop, /\.wx-sidebar-edge-dock\s*\{[\s\S]*?width:\s*18px;/);
  assert.match(desktop, /\.wx-detail-drawer\s*\{[\s\S]*?width:\s*258px;\s*flex:\s*0 0 258px;/);
  assert.match(desktop, /padding:\s*0 14px 0 var\(--wx-stage-header-pl, 16px\)/);
  assert.match(desktop, /--wx-list-search-pl/);
  assert.match(desktop, /padding-right:\s*152px;/);
  assert.match(desktop, /right:\s*112px;/);
  const browser = read("src/styles/builtin-browser.css");
  assert.match(browser, /\.bb-split-resizer\s*\{\s*flex:\s*0 0 8px;\s*width:\s*8px;/);
  const mobile = read("src/styles/mobile-wx.css");
  assert.match(mobile, /safe-area-inset-bottom/);
  assert.match(mobile, /--ios-vv-height/);
});

test("Y2K collapsed columns, neon borders, reduced motion and legacy cleanup stay fixed", () => {
  const css = read("src/styles/y2k-theme.css");
  const neonId = SKIN_IDS[2];
  const farmId = SKIN_IDS[3];

  const collapseStart = css.indexOf("/* Collapsed sidebar/list rollback");
  assert.ok(collapseStart >= 0, "missing collapsed sidebar rollback section");
  const collapseSection = css.slice(collapseStart);
  for (const rootSelector of [
    ":root[data-skin][data-theme]",
    `:root[data-skin="${neonId}"][data-theme]`,
    `:root[data-skin="${farmId}"][data-theme]`,
  ]) {
    for (const target of [".wx-rail.is-collapsed", ".wx-middle-col.is-collapsed"]) {
      assert.ok(
        collapseSection.includes(`${rootSelector} ${target}`),
        `missing collapsed rollback selector ${rootSelector} ${target}`,
      );
    }
  }
  assert.match(
    collapseSection,
    /\{\s*border-right-width:\s*0;\s*border-left-width:\s*0;\s*box-shadow:\s*none;\s*\}/,
    "collapsed rollback must zero borders and shadows",
  );
  assert.match(collapseSection, /\.wx-rail\.is-collapsed,[\s\S]*?\{[^}]*width:\s*0;[^}]*flex:\s*0 0 0px;[^}]*padding:\s*0;[^}]*\}/s);
  assert.match(collapseSection, /\.wx-middle-col\.is-collapsed,[\s\S]*?\{[^}]*width:\s*0;[^}]*flex:\s*0 0 0px;[^}]*\}/s);

  const neonMiddleStart = css.indexOf(`:root[data-skin="${neonId}"][data-theme] .wx-middle-col {`);
  assert.ok(neonMiddleStart >= 0, "missing neon middle column rule");
  const neonMiddleBlock = css.slice(neonMiddleStart, css.indexOf("}", neonMiddleStart) + 1);
  assert.match(neonMiddleBlock, /border-right-style:\s*dashed;/);
  assert.ok(!neonMiddleBlock.includes("border-left-style"), "neon must not add left border to middle column");

  const neonDrawerStart = css.indexOf(`:root[data-skin="${neonId}"][data-theme] .wx-detail-drawer {`);
  assert.ok(neonDrawerStart >= 0, "missing neon detail drawer rule");
  const neonDrawerBlock = css.slice(neonDrawerStart, css.indexOf("}", neonDrawerStart) + 1);
  assert.match(neonDrawerBlock, /border-left-style:\s*dashed;/);
  assert.match(neonDrawerBlock, /border-right-style:\s*none;/);

  const stylesDir = path.join(ROOT, "src/styles");
  for (const file of fs.readdirSync(stylesDir).filter((name) => name.endsWith(".css"))) {
    const content = fs.readFileSync(path.join(stylesDir, file), "utf8");
    assert.ok(!/#07c160/i.test(content), `${file} still contains WeChat green #07c160`);
  }

  assert.equal(fs.existsSync(path.join(ROOT, "public/logos/agentme-app.png")), false, "legacy logo must be removed");

  assert.ok(css.includes("prefers-reduced-motion: reduce"), "missing reduced-motion guard");
  const reducedMotion = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reducedMotion, /\.wx-presence-dot/);
  assert.match(reducedMotion, /animation:\s*none\s*!important;/);
  assert.match(reducedMotion, /transition:\s*none\s*!important;/);
  assert.match(reducedMotion, /\.inline-modal[\s\S]*?backdrop-filter:\s*none;/);
});

test("brand refresh removes old AgentMe display names from user-facing files", () => {
  const html = read("index.html");
  assert.ok(html.includes("<title>multi-muse</title>"));
  assert.ok(html.includes("/logos/multi-muse-logo.png"));
  assert.ok(fs.existsSync(path.join(ROOT, "public/logos/multi-muse-logo.png")));
  assert.ok(fs.existsSync(path.join(ROOT, "website/assets/app-logo.png")));

  const ui = read("src/constants/ui.ts");
  assert.ok(ui.includes('src="/logos/multi-muse-logo.png"'));
  assert.ok(ui.includes('alt="multi-muse"'));
  const i18n = read("src/i18n.ts");
  assert.ok(!i18n.includes("AgentMe"));
  assert.ok(i18n.includes("multi-muse"));

  for (const rel of [
    "src/i18n.ts",
    "src/locales/en.ts",
    "src/views/railPanel.ts",
    "src/views/settingsModal.ts",
    "src/views/dashboardModal.ts",
    "src/main.ts",
    "index.html",
  ]) {
    assert.ok(!/\bAgent ?Me\b/.test(read(rel)), `${rel} still contains old display name`);
  }
  const rail = read("src/views/railPanel.ts");
  assert.ok(rail.includes('id="skin-toggle-btn"'));
  assert.ok(rail.includes('data-action="cycle-skin"'));
  const settings = read("src/views/settingsModal.ts");
  assert.ok(settings.includes("data-y2k-skin="));
  const main = read("src/main.ts");
  assert.ok(main.includes('id: "act:cycle-skin"'));
  assert.ok(main.includes("applyY2kSkin(loadY2kSkin())"));
  assert.match(main, /const COLD_SHELL_SCHEMA_VERSION = 3;/);
  assert.ok(main.includes("data-y2k-skin"));
  const en = read("src/locales/en.ts");
  for (const phrase of [
    "晴空 2008", "经典 2006", "午夜空间", "像素牧场",
    "Y2K 主题皮肤", "切换 Y2K 主题皮肤", "当前皮肤：{0}",
  ]) {
    assert.ok(en.includes(`"${phrase}"`), `missing English translation for ${phrase}`);
  }
});

test("v1.0.0 standalone identity, port isolation and icons are in place", () => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  assert.equal(conf.productName, "multi-muse");
  assert.equal(conf.identifier, "com.zzzzes.multimuse");

  const storage = read("src-tauri/src/storage.rs");
  assert.ok(
    storage.includes("pub const DEFAULT_BROWSER_BRIDGE_PORT: u16 = 17895;"),
    "storage.rs must default to the isolated browser bridge port 17895",
  );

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
