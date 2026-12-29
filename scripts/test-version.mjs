// Run with: node scripts/test-version.mjs
// Uses isolated temporary fixtures; never touches the real repository files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CRITICAL_APP_FILES,
  chooseDmgOutputPath,
  shouldPreserveExistingSignature,
} from "./build-desktop.mjs";

const VERSION_SCRIPT = fileURLToPath(new URL("./version.mjs", import.meta.url));
const BUILD_DESKTOP_SCRIPT = fileURLToPath(new URL("./build-desktop.mjs", import.meta.url));
const VERSION = "1.2.3";

function writeFixture(root, version = VERSION, manifestUrlBase = "https://github.com/zzzzes/multi-muse") {
  const write = (rel, content) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  write(
    "package.json",
    `${JSON.stringify({ name: "agent-me", private: true, version, type: "module" }, null, 2)}\n`,
  );
  write(
    "src-tauri/Cargo.toml",
    [
      "[package]",
      'name = "multi-agent-account-manager"',
      `version = "${version}"`,
      'edition = "2021"',
      "",
      "[dependencies]",
      'tauri-build = { version = "=2.7.5" }',
      'serde = { version = "1", features = ["derive"] }',
      "",
    ].join("\n"),
  );
  write(
    "src-tauri/Cargo.lock",
    [
      'version = 3',
      "",
      "[[package]]",
      'name = "multi-agent-account-manager"',
      `version = "${version}"`,
      "dependencies = [",
      ' "serde",',
      "]",
      "",
      "[[package]]",
      'name = "other-crate"',
      'version = "9.9.9"',
      "",
    ].join("\n"),
  );
  write(
    "src-tauri/tauri.conf.json",
    `${JSON.stringify({ productName: "AgentMe", version, identifier: "com.example.app" }, null, 2)}\n`,
  );
  const platforms = {};
  for (const [name, filename] of [
    ["macos", "agent-me-macos-universal.app.tar.gz"],
    ["windows", "agent-me-windows-x64-setup.exe"],
  ]) {
    platforms[name] = {
      url: `${manifestUrlBase}/releases/download/v${version}/${filename}`,
      sha256: "0".repeat(64),
      filename,
      size: 123,
    };
  }
  write(
    "updates/latest.json",
    `${JSON.stringify(
      {
        version,
        notes: "test",
        pub_date: "2026-01-01T00:00:00Z",
        release_page_url: `${manifestUrlBase}/releases/tag/v${version}`,
        platforms,
      },
      null,
      2,
    )}\n`,
  );
}

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentme-version-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  writeFixture(root);
  return root;
}

function runVersion(root, ...args) {
  return spawnSync(process.execPath, [VERSION_SCRIPT, ...args, "--root", root], {
    encoding: "utf8",
  });
}

test("baseline check passes and lists the four build versions", (t) => {
  const root = makeRoot(t);
  const result = runVersion(root, "--check");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /OK   package\.json: 1\.2\.3/);
  assert.match(result.stdout, /OK   src-tauri\/Cargo\.toml: 1\.2\.3/);
  assert.match(result.stdout, /OK   src-tauri\/Cargo\.lock: 1\.2\.3/);
  assert.match(result.stdout, /OK   src-tauri\/tauri\.conf\.json: 1\.2\.3/);
});

test("release check validates manifest version, tag, fork owner and filenames", (t) => {
  const root = makeRoot(t);
  const ok = runVersion(root, "--check", "--release");
  assert.equal(ok.status, 0, ok.stderr);

  const manifestPath = path.join(root, "updates/latest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.platforms.macos.url = manifest.platforms.macos.url.replace("zzzzes", "upstream-owner");
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const bad = runVersion(root, "--check", "--release");
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout, /FAIL updates\/latest\.json#platforms\.macos\.url/);
});

test("mismatched build versions fail with file and expected version", (t) => {
  const root = makeRoot(t);
  const pkgPath = path.join(root, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkg.version = "1.2.4";
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  const result = runVersion(root, "--check");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /FAIL src-tauri\/Cargo\.toml: 1\.2\.3 \(expected 1\.2\.4\)/);
  assert.match(result.stderr, /3 mismatch/);
});

test("--set updates only the four build versions and preserves unrelated versions", (t) => {
  const root = makeRoot(t);
  const before = fs.readFileSync(path.join(root, "updates/latest.json"), "utf8");
  const result = runVersion(root, "--set", "2.0.0");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /package\.json: 1\.2\.3 -> 2\.0\.0/);

  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.version, "2.0.0");
  const cargo = fs.readFileSync(path.join(root, "src-tauri/Cargo.toml"), "utf8");
  assert.match(cargo, /^version = "2\.0\.0"$/m);
  assert.match(cargo, /tauri-build = \{ version = "=2\.7\.5" \}/);
  assert.match(cargo, /serde = \{ version = "1"/);
  const lock = fs.readFileSync(path.join(root, "src-tauri/Cargo.lock"), "utf8");
  assert.match(lock, /name = "multi-agent-account-manager"\nversion = "2\.0\.0"/);
  assert.match(lock, /name = "other-crate"\nversion = "9\.9\.9"/);
  const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
  assert.equal(conf.version, "2.0.0");
  assert.equal(fs.readFileSync(path.join(root, "updates/latest.json"), "utf8"), before);

  const check = runVersion(root, "--check");
  assert.equal(check.status, 0, check.stderr);
  const releaseCheck = runVersion(root, "--check", "--release");
  assert.equal(releaseCheck.status, 1);
  assert.match(releaseCheck.stdout, /FAIL updates\/latest\.json#version/);
});

test("--set rejects invalid semver", (t) => {
  const root = makeRoot(t);
  const result = runVersion(root, "--set", "not-a-version");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid semver/);
});

test("local macOS desktop build preserves rollback DMG and Developer ID signatures", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentme-build-desktop-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const currentVersion = JSON.parse(
    fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ).version;
  const dmgBundle = `multi-muse_${currentVersion}_aarch64`;
  const expectedDmg = `${dmgBundle}.dmg`;
  const standard = chooseDmgOutputPath(dir, dmgBundle);
  assert.equal(path.basename(standard), expectedDmg);
  fs.writeFileSync(standard, "rollback");
  const candidate = chooseDmgOutputPath(
    dir,
    dmgBundle,
    new Date("2026-12-29T12:00:00Z"),
  );
  assert.notEqual(path.resolve(candidate), path.resolve(standard), "existing rollback DMG must not be overwritten");
  const escapedDmgBundle = dmgBundle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(
    path.basename(candidate),
    new RegExp(`^${escapedDmgBundle}-candidate-20261229T120000Z\\.dmg$`),
  );
  assert.equal(fs.readFileSync(standard, "utf8"), "rollback", "rollback DMG content remains untouched");
  fs.writeFileSync(candidate, "candidate");
  const secondCandidate = chooseDmgOutputPath(
    dir,
    dmgBundle,
    new Date("2026-12-29T12:00:00Z"),
  );
  assert.notEqual(secondCandidate, candidate, "second candidate gets a unique suffix");
  assert.notEqual(secondCandidate, standard);

  const developerIdInfo = "Authority=Developer ID Application: Example (TEAM123)\nTeamIdentifier=TEAM123";
  assert.equal(shouldPreserveExistingSignature(developerIdInfo, true), true);
  assert.equal(shouldPreserveExistingSignature(developerIdInfo, false), false);
  assert.equal(
    shouldPreserveExistingSignature("Signature=adhoc\nflags=0x20002(adhoc,linker-signed)", true),
    false,
  );
  assert.equal(shouldPreserveExistingSignature("Executable=...\nSealed Resources=none", true), false);

  assert.ok(CRITICAL_APP_FILES.includes("Contents/MacOS/multi-agent-account-manager"));
  assert.ok(CRITICAL_APP_FILES.includes("Contents/MacOS/mihomo"));
  assert.ok(CRITICAL_APP_FILES.includes("Contents/MacOS/xray"));
  assert.ok(CRITICAL_APP_FILES.includes("Contents/Resources/icon.icns"));

  const source = fs.readFileSync(BUILD_DESKTOP_SCRIPT, "utf8");
  const signCall = source.indexOf("signFinalMacApp(appPath)");
  const dmgCall = source.indexOf("createVerifiedMacDmg(appPath");
  assert.ok(signCall > 0 && dmgCall > signCall, "macOS .app must be signed and verified before DMG creation");
  assert.match(source, /"--verify",\s*\n\s*"--deep",\s*\n\s*"--strict"/m);
  assert.ok(source.includes('"--force"') && source.includes('"--sign"') && source.includes('"-"'));
  assert.ok(source.includes('"verify"') && source.includes('"attach"') && source.includes('"detach"'));
  assert.ok(source.includes('"-readonly"'));
  assert.ok(source.includes('"--bundles"') && source.includes('"app"'), "macOS build uses app-only bundle step");
});
