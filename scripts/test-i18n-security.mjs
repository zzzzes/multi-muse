// Run with node scripts/test-i18n-security.mjs. No browser or network required.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

globalThis.document = { documentElement: {} };
const vite = await createServer({
  configFile: false,
  logLevel: "error",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const { t, tHtml, rawHtml, escapeHtml, setLanguage, ensureLanguageLoaded } = await vite.ssrLoadModule("/src/i18n.ts");
const { renderSyncModalHtml } = await vite.ssrLoadModule("/src/views/syncModal.ts");
const { renderAlmaSidebar } = await vite.ssrLoadModule("/src/views/almaSidebar.ts");
const { highlightSearchMatchesInHtml } = await vite.ssrLoadModule("/src/utils/markdown.ts");
const { renderMessageMediaHtml, mediaObjectUrlCache } = await vite.ssrLoadModule("/src/utils/media.ts");
await ensureLanguageLoaded("en");
await vite.close();

const untrusted = `"'><img src=x onerror=bad>&`;
const escaped = "&quot;&#39;&gt;&lt;img src=x onerror=bad&gt;&amp;";

test("tHtml escapes text once, preserves plain t and only accepts explicitly trusted fragments", () => {
  setLanguage("zh-CN");
  assert.equal(t("移除「{0}」", untrusted), `移除「${untrusted}」`);
  assert.equal(tHtml("移除「{0}」", untrusted), `移除「${escaped}」`);
  assert.equal(tHtml("{0} {1} {0}", untrusted, rawHtml("<br/>")), `${escaped} <br/> ${escaped}`);
  assert.equal(tHtml("{0}", { rawHtml: true, html: untrusted, toString: () => untrusted }), escaped);
  assert.equal(tHtml("{0}", "&amp;"), "&amp;amp;");
  assert.equal(tHtml("{0} {1} {2} {3} {4}", 0, false, null, undefined), "0 false null undefined {4}");
  assert.equal(tHtml("{0} {1}", "{1}", "$&"), "{1} $&amp;");
  setLanguage("en");
  assert.equal(tHtml("移除「{0}」", untrusted), `Remove “${escaped}”`);
  assert.equal(tHtml("分工 &amp; 会话"), "Roles &amp; sessions");
  assert.equal(tHtml("unknown {0}", untrusted), `unknown ${escaped}`);
});

test("file paths and update titles are escaped once inside real view templates", () => {
  const state = { accounts: [], groupChats: [], providers: [] };
  const file = {
    kind: "sync", tab: "file", selectedAccountKeys: [], fileImportJsonDraft: "",
    fileImportPassDraft: "", fileExportPassDraft: "", fileImportFileName: untrusted,
    fileExportResult: { accountCount: 1, cookieAccountCount: 0, savedPath: untrusted },
  };
  for (const lang of ["zh-CN", "en"]) {
    setLanguage(lang);
    const html = renderSyncModalHtml(state, file, "overlay");
    assert.ok(html.includes(`<br/>${tHtml("已保存：")}<code>${escaped}</code>`));
    assert.equal(html.split(escaped).length - 1, 2);
    const rail = renderAlmaSidebar({
      state, pinnedRailProviders: [], themeMode: "light", themeLabelText: untrusted,
      themeIconSvg: "", hasUpdate: true, latestVersion: untrusted, themePluginName: untrusted,
      moreMenuOpen: true, syncInd: { dotClass: "online", tooltip: untrusted },
      bodyHtml: `<div class="wx-chat-name">${escapeHtml(untrusted)}</div>`,
    });
    assert.ok(rail.includes(`v${escaped}`));
    assert.ok(rail.includes(`data-theme-plugin-current="${escapeHtml("default")}"`));
    assert.ok(rail.includes(`title="${escaped}"`), "sync tooltip and theme name are escaped inside the more popover");
    for (const view of [html, rail]) {
      assert.ok(!view.includes(untrusted));
      assert.ok(!view.includes(escapeHtml(escaped)));
    }
  }
});

test("search highlights literal text without splitting tags, named or numeric references", () => {
  const mark = (s) => `<mark class="chat-search-mark">${s}</mark>`;
  const tags = `<a title="x > amp" href="/?q=amp&amp;t=2">`;
  const entities = "&amp;&lt;&gt;&quot;&apos;&frac12;&#39;&#x27;&#X2F;";
  for (const query of ["amp", "&", "lt", "gt", "quot", "apos", "12", "39", "27", "2f", "#", ";"]) {
    assert.equal(highlightSearchMatchesInHtml(tags + entities + query + "</a>", query),
      tags + entities + mark(query) + "</a>");
  }
  assert.equal(highlightSearchMatchesInHtml("a+b A+B", "a+b"), `${mark("a+b")} ${mark("A+B")}`);
  assert.equal(highlightSearchMatchesInHtml("plain", "  "), "plain");
});

test("media sources and preview attributes only carry allowed URLs, including cache fallback", () => {
  for (const [kind, tag, mime] of [["image", "img", "png"], ["video", "video", "mp4"], ["audio", "audio", "ogg"]]) {
    const render = (url, localPath) => renderMessageMediaHtml([{ kind, url, localPath, name: untrusted }]);
    for (const url of ["javascript:bad()", "JaVaScRiPt:bad", "file:///private", "//example.org/a",
      "data:text/html,bad", "data:application/pdf,bad", "blob:javascript:bad", "http://", "asset://bad",
      kind === "image" ? "data:audio/ogg;base64,AA==" : "data:image/png;base64,AA=="]) {
      assert.ok(!render(url).includes(url), `${kind} ${url}`);
      const cached = render(url, "cached.bin");
      assert.ok(!cached.includes(url));
      assert.doesNotMatch(cached, /<(?:img|audio|video)\b[^>]*\ssrc="/);
      assert.match(cached, /data-cache-file="cached.bin"/);
    }
    for (const url of ["https://example.org/a?x=1&b=2", "HTTP://example.org/b", `data:${kind}/${mime};base64,AA==`, "blob:https://example.org/id"]) {
      const html = render(url);
      assert.ok(html.includes(`<${tag} `));
      assert.ok(html.includes(` src="${escapeHtml(url)}"`));
      assert.ok(!html.includes(untrusted));
    }
    mediaObjectUrlCache.set("cached.bin", "blob:null/ready");
    assert.match(render("file:///private", "cached.bin"), /src="blob:null\/ready"/);
    mediaObjectUrlCache.clear();
  }
});
