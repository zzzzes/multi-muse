#!/usr/bin/env node
// Unified local verification entry.
// Usage: node scripts/verify.mjs [--fast] [--rust] [--with-sync-server] [--all]
//   --fast            version check + web build + all JS/Node test suites
//   --rust            add desktop Rust library tests
//   --with-sync-server add self-hosted sync server Rust tests (implies --rust)
//   --all             --fast + --rust + --with-sync-server
// Set AGENTME_TEST_BROWSER=1 to run the live browser page test instead of skipping it.
// AGENTME_VERIFY_FORCE_FAIL=<step-id> forces a step to fail (used to test failure handling).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";

const options = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const out = { fast: false, rust: false, syncServer: false };
  for (const arg of argv) {
    if (arg === "--fast") out.fast = true;
    else if (arg === "--rust") out.rust = true;
    else if (arg === "--with-sync-server") {
      out.rust = true;
      out.syncServer = true;
    } else if (arg === "--all") {
      out.fast = true;
      out.rust = true;
      out.syncServer = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/verify.mjs [--fast] [--rust] [--with-sync-server] [--all]");
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  if (!out.fast && !out.rust) out.fast = true;
  return out;
}

function resolveCargo() {
  const probe = spawnSync("cargo", ["-V"], { encoding: "utf8" });
  if (probe.status === 0) return "cargo";
  const candidate = path.join(
    os.homedir(),
    ".cargo",
    "bin",
    process.platform === "win32" ? "cargo.exe" : "cargo",
  );
  if (fs.existsSync(candidate)) return candidate;
  return null;
}

function buildSteps() {
  const steps = [];
  const add = (id, label, command, args, extra = {}) => {
    steps.push({ id, label, command, args, cwd: ROOT, ...extra });
  };

  if (options.fast) {
    add("version", "version check", NODE, ["scripts/version.mjs", "--check"]);
    add("build", "frontend build (tsc + vite)", NPM, ["run", "build"]);

    const scriptsDir = path.join(ROOT, "scripts");
    const testScripts = fs
      .readdirSync(scriptsDir)
      .filter((name) => /^test-.*\.mjs$/.test(name) && name !== "benchmark-search.mjs")
      .filter((name) => fs.existsSync(path.join(scriptsDir, name)))
      .sort();
    for (const name of testScripts) {
      add(`script:${name}`, `scripts/${name}`, NODE, [`scripts/${name}`]);
    }

    add("browser-connector", "browser-connector server tests", NODE, [
      "--test",
      "browser-connector/server.test.mjs",
    ]);
    add("relay-worker", "relay-worker tests", NODE, [
      "--test",
      "relay-worker/tests/relay.test.mjs",
    ]);
    add("sync-server-cf", "sync-server-cf tests", NPM, ["--prefix", "sync-server-cf", "test"]);

    if (process.env.AGENTME_TEST_BROWSER) {
      add("browser-page", "browser-connector page tests", NODE, [
        "--test",
        "browser-connector/browser-page.test.mjs",
      ]);
    } else {
      steps.push({
        id: "browser-page",
        label: "browser-connector page tests",
        skip: "SKIP: set AGENTME_TEST_BROWSER=1 to run",
      });
    }
  }

  if (options.rust) {
    const cargo = resolveCargo();
    if (!cargo) {
      steps.push({
        id: "rust-desktop",
        label: "desktop Rust library tests",
        command: "cargo",
        args: [],
        cwd: ROOT,
        missing: "cargo not found in PATH or ~/.cargo/bin",
      });
    } else {
      add("rust-desktop", "desktop Rust library tests", cargo, [
        "test",
        "--manifest-path",
        "src-tauri/Cargo.toml",
        "--locked",
        "--lib",
        "--quiet",
      ]);
      if (options.syncServer) {
        add("rust-sync-server", "sync-server Rust tests (lib + integration)", cargo, [
          "test",
          "--manifest-path",
          "sync-server/Cargo.toml",
          "--locked",
          "--quiet",
        ]);
      }
    }
  }
  return steps;
}

function runStep(step) {
  if (step.skip) return { status: "SKIP", detail: step.skip, durationMs: 0 };
  if (step.missing) return { status: "FAIL", detail: step.missing, durationMs: 0 };
  const started = Date.now();
  const result = spawnSync(step.command, step.args, {
    cwd: step.cwd,
    stdio: "inherit",
    env: process.env,
  });
  const durationMs = Date.now() - started;
  if (result.error) {
    return { status: "FAIL", detail: result.error.message, durationMs };
  }
  const ok = result.status === 0;
  const forced = process.env.AGENTME_VERIFY_FORCE_FAIL;
  if (forced && forced.split(",").map((s) => s.trim()).includes(step.id)) {
    return { status: "FAIL", detail: `forced failure via AGENTME_VERIFY_FORCE_FAIL=${forced}`, durationMs };
  }
  return { status: ok ? "PASS" : "FAIL", detail: ok ? "" : `exit ${result.status}`, durationMs };
}

function formatMs(ms) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function main() {
  const steps = buildSteps();
  console.log(`Running ${steps.length} verification step(s) from ${ROOT}\n`);
  const results = [];
  for (const step of steps) {
    console.log(`\n=== [${step.id}] ${step.label} ===`);
    if (step.skip) {
      console.log(step.skip);
    } else if (step.missing) {
      console.error(step.missing);
    } else {
      console.log(`$ ${step.command} ${step.args.join(" ")}`.trim());
    }
    const outcome = runStep(step);
    results.push({ ...step, ...outcome });
  }

  const width = Math.max(...results.map((r) => [...r.id].length), 8);
  console.log("\n=== Verification summary ===");
  console.log(`${"STEP".padEnd(width)}  ${"STATUS".padEnd(5)}  ${"TIME".padEnd(8)} DETAIL`);
  console.log(`${"-".repeat(width)}  ${"-".repeat(5)}  ${"-".repeat(8)} ------`);
  for (const r of results) {
    console.log(
      `${r.id.padEnd(width)}  ${r.status.padEnd(5)}  ${formatMs(r.durationMs).padEnd(8)} ${r.detail ?? ""}`.trimEnd(),
    );
  }
  const failed = results.filter((r) => r.status === "FAIL");
  const skipped = results.filter((r) => r.status === "SKIP");
  const passed = results.filter((r) => r.status === "PASS");
  console.log(
    `\n${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped, ${results.length} total`,
  );
  if (failed.length > 0) {
    console.error(`Failed steps: ${failed.map((r) => r.id).join(", ")}`);
    process.exit(1);
  }
  if (skipped.length > 0) {
    console.log(`Skipped steps: ${skipped.map((r) => r.id).join(", ")}`);
  }
  process.exit(0);
}

main();
