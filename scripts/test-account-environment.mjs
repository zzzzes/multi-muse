// Run with node scripts/test-account-environment.mjs. Synthetic fixtures only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "vite";

async function loadModule(entry, externals = []) {
  const [bundle] = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: {
        external: externals,
        output: { inlineDynamicImports: true },
      },
    },
  });
  const source = Buffer.from(bundle.output[0].code).toString("base64");
  return import(`data:text/javascript;base64,${source}`);
}

globalThis.document = { documentElement: {} };
const env = await loadModule("src/utils/accountEnvironment.ts");

// 1. 代理三模式归一与推导
assert.equal(env.accountProxyMode({ proxyMode: "pool", proxyPoolId: "p1", proxyUrl: null }), "pool");
assert.equal(env.accountProxyMode({ proxyMode: "manual", proxyPoolId: "p1", proxyUrl: "http://127.0.0.1:8080" }), "manual");
assert.equal(env.accountProxyMode({ proxyMode: "system", proxyPoolId: "p1", proxyUrl: "http://127.0.0.1:8080" }), "system");
assert.equal(env.accountProxyMode({ proxyPoolId: "p1", proxyUrl: null }), "pool", "legacy pool accounts derive pool");
assert.equal(env.accountProxyMode({ proxyPoolId: null, proxyUrl: "socks5://127.0.0.1:1080" }), "manual");
assert.equal(env.accountProxyMode({ proxyPoolId: null, proxyUrl: null }), "system");
assert.equal(env.normalizeProxyMode("nope"), null);
assert.equal(env.proxyModeLabel("pool"), "代理池节点");
assert.equal(env.proxyModeLabel("manual"), "单独代理");
assert.equal(env.proxyModeLabel("system"), "跟随系统");

// 2. 测活门禁签名随任一字段变化
const sigA = env.proxyDraftSignature({ mode: "pool", proxyPoolId: "p1", proxyPoolNodeId: "n1" });
const sigB = env.proxyDraftSignature({ mode: "pool", proxyPoolId: "p1", proxyPoolNodeId: "n2" });
const sigC = env.proxyDraftSignature({ mode: "manual", proxyUrl: "http://127.0.0.1:7890", proxyViaRelay: true });
const sigD = env.proxyDraftSignature({ mode: "manual", proxyUrl: "http://127.0.0.1:7890", proxyViaRelay: false });
assert.notEqual(sigA, sigB, "pool node pin changes the probe signature");
assert.notEqual(sigC, sigD, "relay toggle changes the probe signature");
assert.equal(env.proxyDraftSignature({ mode: "system", proxyUrl: "ignored" }), "system");
assert.equal(sigA, env.proxyDraftSignature({ mode: "pool", proxyPoolId: "p1", proxyPoolNodeId: "n1" }));

// 3. 地区展示与胶囊
assert.equal(env.regionLabel("HK · Hong Kong"), "香港");
assert.equal(env.regionLabel("JP"), "日本");
assert.equal(env.regionFullLabel("HK · Hong Kong"), "香港 · Hong Kong");
assert.equal(env.regionFullLabel("United States"), "美国");
assert.equal(env.regionLabel("Mars"), "Mars");
assert.equal(env.accountExitCapsule({ exitRegion: "HK · Hong Kong", exitIp: "103.75.10.21" })?.text, "香港 · 103.75.10.21");
assert.equal(env.accountExitCapsule({ exitRegion: null, exitIp: "1.2.3.4" })?.text, "1.2.3.4");
assert.equal(env.accountExitCapsule({ exitRegion: null, exitIp: null }), null);
assert.equal(env.exitHealthTone({ proxyMode: "system", exitIp: "1.1.1.1", exitRegion: "HK" }), "warn");
assert.equal(env.exitHealthTone({ proxyMode: "pool", proxyPoolId: "p1", exitIp: "1.1.1.1", exitRegion: "HK" }), "ok");
assert.equal(env.exitHealthTone({ proxyMode: "pool", proxyPoolId: "p1", exitIp: null, exitRegion: null }), "unknown");

// 4. 标签 / 颜色 / 动态模板 / 节点计数
assert.deepEqual(env.parseTagsInput(" 主力, 备用，主力； 夜间 \n\n"), ["主力", "备用", "夜间"]);
assert.deepEqual(env.parseTagsInput("a,b,c,d,e,f,g,h,i,j"), ["a", "b", "c", "d", "e", "f", "g", "h"], "max 8 tags");
assert.equal(env.parseTagsInput("x".repeat(40))[0].length, 24, "tags are truncated to 24 chars");
assert.equal(env.formatTagsInput(["a", "b"]), "a，b");
assert.equal(env.normalizeAccountColor("#AABBCC"), "#aabbcc");
assert.equal(env.normalizeAccountColor("red"), null);
assert.equal(env.normalizeAccountColor(null), null);
assert.equal(env.poolHasDynamicTemplate({ proxies: ["http://u-session-{session}:p@h:1"], dynamicRotating: false }), true);
assert.equal(env.poolHasDynamicTemplate({ proxies: ["http://u:p@h:1"], dynamicRotating: true }), true);
assert.equal(env.poolHasDynamicTemplate({ proxies: ["http://u:p@h:1"], dynamicRotating: false }), false);
assert.deepEqual(env.poolNodeCounts({ proxies: ["http://a:1", "http://b:2"], subscriptionNodes: [{ id: "1", name: "ok", enabled: true, unsupported: null }, { id: "2", name: "off", enabled: false, unsupported: null }, { id: "3", name: "bad", enabled: true, unsupported: "unsupported" }] }), { total: 5, usable: 3 });

// 5. 测活结果判定与问题码标签
assert.equal(env.isProxyProbePass({ ok: true }), true);
assert.equal(env.isProxyProbePass({ ok: true, targetBlocked: true }), false);
assert.equal(env.isProxyProbePass({ ok: false }), false);
assert.equal(env.isProxyProbePass(null), false);
for (const code of ["exit_unreachable", "exit_leak", "webrtc_off", "ipv6_unprotected", "dns_local", "timezone_drift", "locale_drift"]) {
  assert.ok(env.envIssueLabel(code).length > 0);
}
assert.equal(env.proxyProtocolLabel("socks5"), "SOCKS5");
assert.equal(env.proxyProtocolLabel("system"), "直连");

// 6. 账号设置抽屉渲染（含 XSS 转义 + 测活保存门禁 + 环境报告 + 指纹展示）
const drawerMod = await loadModule("src/views/accountSettingsDrawer.ts");
const account = {
  providerId: "muse", uuid: "u1", alias: '<img src=x onerror=alert(1)>', authState: "authenticated",
  proxyMode: "manual", proxyUrl: "http://127.0.0.1:7890", proxyPoolId: null, proxyPoolNodeId: null,
  proxyViaRelay: false, timezone: "Asia/Hong_Kong", locale: "zh-HK", tags: ["主力"], color: "#3b82c4",
  createdAtMs: 1,
};
const state = {
  platform: "macos", accounts: [account],
  providers: [{ id: "muse", name: "Muse", shortName: "Muse", enabled: true }],
  proxyPools: [{ id: "pool-a", name: "池 A", proxies: ["http://u-session-{session}@h:1"], subscriptionNodes: [], timezone: "Asia/Hong_Kong", bypassTun: false, dynamicRotating: false, ipv6Enabled: false }],
  settings: {},
};
const modalBase = {
  kind: "rename", account, draft: "", proxyDraft: "http://127.0.0.1:7890", proxyViaRelayDraft: false,
  proxyPoolIdDraft: "", proxyPoolNodeIdDraft: "", timezoneDraft: "Asia/Hong_Kong", localeDraft: "zh-HK",
  cookieDraft: "", proxyModeDraft: "manual", tagsDraft: "主力", colorDraft: "#3b82c4",
  proxyAutoAlignDraft: false, proxyDnsRemoteDraft: true, proxyBlockIpv6Draft: true, webrtcGuardDraft: true,
  keepReady: false,
};
const overlay = "modal-overlay";
const unchangedDrawer = drawerMod.renderAccountSettingsDrawerHtml(state, modalBase, state.providers[0], overlay, {});
assert.ok(!unchangedDrawer.includes("<img src=x"), "alias is escaped in the drawer");
assert.ok(unchangedDrawer.includes("账号设置"));
assert.ok(unchangedDrawer.includes('data-account-proxy-mode="pool"'));
assert.ok(unchangedDrawer.includes('data-account-proxy-mode="manual"'));
assert.ok(unchangedDrawer.includes('data-account-proxy-mode="system"'));
assert.ok(unchangedDrawer.includes('id="env-detect-btn"'));
assert.ok(unchangedDrawer.includes('id="env-reset-fingerprint-btn"'));
assert.ok(unchangedDrawer.includes('id="env-align-btn"'));
assert.ok(unchangedDrawer.includes('id="modal-confirm-btn"'));
assert.ok(!/id="modal-confirm-btn"[^>]*disabled/.test(unchangedDrawer), "unchanged proxy config can save without retesting");
assert.ok(!unchangedDrawer.includes("代理配置已变更：需先通过"), "no gate when proxy config unchanged");

const changedDrawer = drawerMod.renderAccountSettingsDrawerHtml(
  state,
  { ...modalBase, proxyDraft: "socks5://127.0.0.1:1080" },
  state.providers[0],
  overlay,
  {}
);
assert.ok(changedDrawer.includes("代理配置已变更：需先通过「测活」才能保存。"));
assert.match(changedDrawer, /id="modal-confirm-btn"[^>]*disabled/, "changed proxy config disables save until probe passes");
const testedDrawer = drawerMod.renderAccountSettingsDrawerHtml(
  state,
  {
    ...modalBase, proxyDraft: "socks5://127.0.0.1:1080", proxyTesting: false,
    proxyTestedOk: true, proxyTestedSignature: env.proxyDraftSignature({ mode: "manual", proxyUrl: "socks5://127.0.0.1:1080", proxyViaRelay: false }),
    proxyTestResult: { ok: true, latencyMs: 88, statusCode: 200, targetHost: "example.test", usedProxy: true, message: "ok", protocol: "socks5", probeToken: "tok", exitIp: "203.0.113.9", exitLocation: "JP · Tokyo" },
  },
  state.providers[0],
  overlay,
  {}
);
assert.ok(!/id="modal-confirm-btn"[^>]*disabled/.test(testedDrawer), "passed probe unlocks save");
assert.ok(testedDrawer.includes("测活通过") && testedDrawer.includes("203.0.113.9") && testedDrawer.includes("88ms"));
const poolDrawer = drawerMod.renderAccountSettingsDrawerHtml(
  state,
  { ...modalBase, proxyModeDraft: "pool", proxyDraft: "", proxyPoolIdDraft: "pool-a", proxyPoolNodeIdDraft: "" },
  state.providers[0],
  overlay,
  {}
);
assert.ok(poolDrawer.includes('id="account-pool-select"') && poolDrawer.includes('id="account-pool-node-select"'));
assert.ok(poolDrawer.includes("动态轮换模板"), "dynamic template hint shown for pool");
const report = {
  providerId: "muse", uuid: "u1", proxyMode: "manual", routeLabel: "manual", protocol: "socks5",
  latencyMs: 65, exitIp: "203.0.113.9", exitRegion: "JP · Tokyo", exitOk: true, leakDetected: false,
  directIp: "198.51.100.1", timezone: "Asia/Tokyo", locale: "ja-JP", systemTimezone: "Asia/Shanghai",
  systemLocale: "zh-CN", timezoneAligned: true, localeAligned: true, webrtcGuard: true, dnsRemote: true,
  blockIpv6: true, autoAlign: true,
  fingerprint: {
    seed: "0123456789abcdef0123456789abcdef", canvasSeed: 7, audioSeed: 9, webglVendor: "Apple Inc.",
    webglRenderer: "Apple GPU", fonts: ["PingFang SC"], hardwareConcurrency: 8, deviceMemory: 8,
    screenWidth: 1440, screenHeight: 900, colorDepth: 30, devicePixelRatio: 2,
    userAgent: "Mozilla/5.0 Safari", uaPlatform: "MacIntel", uaPlatformLabel: "macOS",
    uaPlatformVersion: "14.5.0", uaArchitecture: "arm", uaBitness: "64", uaFullVersion: "17.5",
    uaBrands: [{ brand: "Safari", version: "17", fullVersion: "17.5" }], overrideUa: true, platform: "macos",
  },
  fingerprintResetNonce: 0, issues: ["timezone_drift"],
  checkedAtMs: Date.now(), message: "出口正常：203.0.113.9 · JP · Tokyo",
};
const envDrawer = drawerMod.renderAccountSettingsDrawerHtml(
  state,
  { ...modalBase, envReport: report },
  state.providers[0],
  overlay,
  {}
);
assert.ok(envDrawer.includes("稳定指纹档案") && envDrawer.includes("0123456789abcdef0123456789abcdef"));
assert.ok(envDrawer.includes("Japan") || envDrawer.includes("日本") || envDrawer.includes("JP · Tokyo"));
assert.ok(envDrawer.includes("时区与出口地区不一致"), "env issues rendered");
assert.ok(envDrawer.includes("203.0.113.9"));
assert.ok(!envDrawer.includes("<img src=x"));

// 7. 侧栏 rail 设置入口 + 主界面接线静态断言
const sidebarMod = await loadModule("src/views/almaSidebar.ts");
const railHtml = sidebarMod.renderAlmaSidebar({ state: { accounts: [], providers: [], groupChats: [], platform: "macos", settings: {} }, themeMode: "light", themeLabelText: "Light", themeIconSvg: "", hasUpdate: false });
assert.ok(railHtml.includes('id="alma-rail-settings-btn"'), "rail carries the single settings entry");
assert.equal(railHtml.match(/data-desktop-tab="/g)?.length, 4, "rail keeps four mode tabs");
const mainSource = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
for (const cmd of ["save_account_workspace_settings", "detect_account_environment", "reset_account_fingerprint", "apply_account_environment_alignment"]) {
  assert.ok(mainSource.includes(`"${cmd}"`), `main.ts invokes ${cmd}`);
}
assert.ok(mainSource.includes("renderAccountSettingsDrawerHtml("), "rename modal renders the account drawer");
assert.ok(mainSource.includes("ipv6Enabled:"), "save_proxy_pool calls carry ipv6Enabled");
assert.ok(mainSource.includes("accountExitCapsule("), "row / topbar use the exit capsule helper");
assert.ok(mainSource.includes('id="stage-theme-toggle-btn"') && mainSource.includes('id="stage-research-btn"'));
const css = readFileSync(new URL("../src/styles/alma-desktop.css", import.meta.url), "utf8");
assert.ok(css.includes(".desktop-shell.wx-desktop .muse-account-drawer"), "drawer styles are shell-scoped");
assert.ok(!css.includes("@layer mm-guard"), "desktop CSS keeps the guard layer out");
assert.ok(readFileSync(new URL("../src/views/accountSettingsDrawer.ts", import.meta.url), "utf8").includes("测活"), "drawer exposes probe gating");

console.log("Account proxy mode, environment report, fingerprint drawer and rail checks passed.");
