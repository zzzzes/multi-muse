// Run with: node scripts/test-diagnostics.mjs. Synthetic fixture only.
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "vite";

async function loadModule(entry) {
  const [bundle] = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const source = Buffer.from(bundle.output[0].code).toString("base64");
  return import(`data:text/javascript;base64,${source}`);
}

const { formatDiagnosticsReport } = await loadModule("src/utils/diagnostics.ts");

const fixture = {
  appVersion: "0.8.23",
  os: "macos",
  arch: "aarch64",
  dataDir: "/Users/tester/Library/Application Support/com.example.agentme",
  logDir: "/Users/tester/Library/Application Support/com.example.agentme/logs",
  platform: "desktop",
  accountsCount: 3,
  groupChatsCount: 2,
  promptTemplatesCount: 5,
  activeProviderId: "muse",
};

test("report is multi-line plain text with every diagnostic field", () => {
  const report = formatDiagnosticsReport(fixture);
  const lines = report.split("\n");
  assert.equal(lines[0], "multi-muse diagnostics");
  assert.ok(lines.length >= 11, "header plus all key/value lines");
  const entries = Object.fromEntries(
    lines.slice(1).map((line) => {
      const idx = line.indexOf(": ");
      assert.ok(idx > 0, `expected 'key: value' line, got ${line}`);
      return [line.slice(0, idx), line.slice(idx + 2)];
    })
  );
  assert.deepEqual(entries, {
    appVersion: "0.8.23",
    os: "macos",
    arch: "aarch64",
    platform: "desktop",
    activeProviderId: "muse",
    dataDir: fixture.dataDir,
    logDir: fixture.logDir,
    accountsCount: "3",
    groupChatsCount: "2",
    promptTemplatesCount: "5",
  });
});

test("report contains no sensitive terms", () => {
  const report = formatDiagnosticsReport(fixture).toLowerCase();
  for (const term of ["cookie", "token", "proxy", "apikey", "api_key", "secret", "password", "email"]) {
    assert.equal(report.includes(term), false, `report must not contain ${term}`);
  }
});
