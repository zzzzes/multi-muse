#!/usr/bin/env node
// Desktop build entry with prerequisite checks.
// Usage: node scripts/build-desktop.mjs [--check]
//   --check  only verify Node/cargo/sidecar binaries and print the command that would run
// macOS local builds: build only the complete .app, ad-hoc sign it (unless a valid
// non-ad-hoc signature already exists), verify it strictly, then create and verify a DMG
// without overwriting an existing rollback DMG.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const checkOnly = process.argv.includes("--check");
const TAURI_CONFIG = "src-tauri/tauri.desktop.conf.json";

export const CRITICAL_APP_FILES = [
  "Contents/MacOS/multi-agent-account-manager",
  "Contents/MacOS/mihomo",
  "Contents/MacOS/xray",
  "Contents/Resources/icon.icns",
];

export function shouldPreserveExistingSignature(info, verifyOk) {
  if (!verifyOk) return false;
  const text = String(info || "");
  if (/linker-signed/i.test(text) || /Signature\s*=\s*adhoc/i.test(text)) return false;
  return /Authority\s*=\s*\S+/i.test(text);
}

export function chooseDmgOutputPath(dmgDir, baseName, now = new Date()) {
  const standard = path.join(dmgDir, `${baseName}.dmg`);
  if (!fs.existsSync(standard)) return standard;
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  let candidate = path.join(dmgDir, `${baseName}-candidate-${stamp}.dmg`);
  let suffix = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dmgDir, `${baseName}-candidate-${stamp}-${suffix}.dmg`);
    suffix += 1;
  }
  return candidate;
}

function cargoBin(name) {
  const probe = spawnSync(name, ["-V"], { encoding: "utf8" });
  if (probe.status === 0) return name;
  const candidate = path.join(
    os.homedir(),
    ".cargo",
    "bin",
    process.platform === "win32" ? `${name}.exe` : name,
  );
  return fs.existsSync(candidate) ? candidate : null;
}

function hostTriple(rustc) {
  const result = spawnSync(rustc, ["-vV"], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const match = /^host:\s*(\S+)/m.exec(result.stdout);
  return match ? match[1] : null;
}

function sidecarPath(name, triple) {
  const suffix = process.platform === "win32" ? ".exe" : "";
  return path.join(ROOT, "src-tauri", "binaries", `${name}-${triple}${suffix}`);
}

function checkPrerequisites() {
  const problems = [];
  const cargo = cargoBin("cargo");
  const rustc = cargo ? cargoBin("rustc") : null;
  if (!cargo) problems.push("cargo not found in PATH or ~/.cargo/bin");
  if (!rustc) problems.push("rustc not found in PATH or ~/.cargo/bin");
  const triple = rustc ? hostTriple(rustc) : null;
  if (rustc && !triple) problems.push("cannot determine host target triple from rustc -vV");
  if (triple) {
    for (const name of ["mihomo", "xray"]) {
      const file = sidecarPath(name, triple);
      if (!fs.existsSync(file)) {
        problems.push(`missing sidecar binary: ${path.relative(ROOT, file)}`);
      }
    }
  }
  return { cargo, rustc, triple, problems };
}

function runFetches(env) {
  for (const script of ["scripts/fetch-mihomo.mjs", "scripts/fetch-xray.mjs"]) {
    console.log(`\n$ ${NODE} ${script}`);
    const result = spawnSync(NODE, [script], { cwd: ROOT, stdio: "inherit", env });
    if (result.status !== 0) {
      throw new Error(`${script} failed with exit ${result.status ?? "unknown"}`);
    }
  }
}

function withCargoOnPath(cargo) {
  const env = { ...process.env };
  if (cargo && path.isAbsolute(cargo)) {
    const cargoDir = path.dirname(cargo);
    const current = env.PATH ?? "";
    env.PATH = current ? `${cargoDir}${path.delimiter}${current}` : cargoDir;
  }
  return env;
}

function findDmg() {
  const dir = path.join(ROOT, "src-tauri", "target", "release", "bundle", "dmg");
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".dmg"))
    .map((name) => {
      const file = path.join(dir, name);
      return { file, stat: fs.statSync(file) };
    })
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  return files[0] ?? null;
}

function capture(command, args, opts = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...opts });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout || "",
    stderr: `${result.stderr || ""}${result.error ? result.error.message : ""}`,
    error: result.error || null,
  };
}

function runOrThrow(label, command, args, opts = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", ...opts });
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit ${result.status ?? "unknown"}`);
  }
  return result;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function readTauriConfig() {
  const conf = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"));
  return {
    productName: conf.productName || "multi-muse",
    version: conf.version || JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version,
  };
}

function verifyStrict(appPath, label) {
  const verify = capture("/usr/bin/codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    appPath,
  ]);
  if (verify.status !== 0) {
    throw new Error(`${label} failed:\n${(verify.stderr || verify.stdout || "").trim()}`);
  }
  return verify;
}

function signFinalMacApp(appPath) {
  const verify0 = capture("/usr/bin/codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  const details = capture("/usr/bin/codesign", ["-dv", "--verbose=4", appPath]);
  const info = `${details.stdout}\n${details.stderr}`;
  if (shouldPreserveExistingSignature(info, verify0.status === 0)) {
    console.log("Existing valid Developer ID signature preserved (not re-signing).");
    verifyStrict(appPath, "codesign --verify --deep --strict (existing signature)");
    console.log("codesign --verify --deep --strict: OK");
    return;
  }
  console.log("Signing final local .app ad-hoc (including sidecars):");
  console.log(`$ codesign --force --deep --sign - ${appPath}`);
  runOrThrow("codesign ad-hoc", "/usr/bin/codesign", [
    "--force",
    "--deep",
    "--sign",
    "-",
    appPath,
  ]);
  verifyStrict(appPath, "codesign --verify --deep --strict");
  console.log("codesign --verify --deep --strict: OK");
}

function sha256File(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function collectCriticalDigests(appRoot) {
  const digests = {};
  for (const rel of CRITICAL_APP_FILES) {
    const file = path.join(appRoot, rel);
    if (!fs.existsSync(file)) {
      throw new Error(`missing required app artifact: ${rel}`);
    }
    digests[rel] = sha256File(file);
  }
  return digests;
}

function createVerifiedMacDmg(appPath, productName, dmgPath) {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "multi-muse-dmg-stage-"));
  const mountPoint = fs.mkdtempSync(path.join(os.tmpdir(), "multi-muse-dmg-mount-"));
  const stagedApp = path.join(stageDir, `${productName}.app`);
  let attached = false;
  let primaryError = null;
  try {
    runOrThrow("stage .app copy", "/bin/cp", ["-R", appPath, stagedApp]);
    fs.symlinkSync("/Applications", path.join(stageDir, "Applications"));
    fs.writeFileSync(path.join(stageDir, ".metadata_never_index"), "");

    const du = capture("/usr/bin/du", ["-Ask", stageDir]);
    if (du.status !== 0) throw new Error(`du failed: ${du.stderr.trim()}`);
    const stageKib = Number.parseInt(du.stdout.trim().split(/\s+/)[0], 10);
    if (!Number.isFinite(stageKib) || stageKib <= 0) {
      throw new Error(`cannot size DMG stage: ${du.stdout.trim()}`);
    }
    const stageMib = Math.ceil(stageKib / 1024);
    let created = false;
    let lastCreateError = "";
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const imageMib = stageMib + 64 + 32 * (attempt - 1);
      console.log(`Packing ${stageMib} MiB into a ${imageMib} MiB volume (attempt ${attempt})`);
      const create = capture("/usr/bin/hdiutil", [
        "create",
        "-volname",
        productName,
        "-size",
        `${imageMib}m`,
        "-fs",
        "HFS+",
        "-srcfolder",
        stageDir,
        "-ov",
        "-format",
        "UDZO",
        dmgPath,
      ]);
      if (create.status === 0) {
        created = true;
        break;
      }
      lastCreateError = (create.stderr || create.stdout || "").trim();
      console.error(`hdiutil create failed on attempt ${attempt}: ${lastCreateError}`);
      if (attempt < 5) sleepSync(5000);
    }
    if (!created) {
      throw new Error(`hdiutil create failed after 5 attempts: ${lastCreateError}`);
    }

    const verify = capture("/usr/bin/hdiutil", ["verify", dmgPath]);
    if (verify.status !== 0) {
      throw new Error(`hdiutil verify failed: ${(verify.stderr || verify.stdout || "").trim()}`);
    }
    console.log("hdiutil verify: OK");

    const attach = capture("/usr/bin/hdiutil", [
      "attach",
      "-readonly",
      "-nobrowse",
      "-noautoopen",
      "-mountpoint",
      mountPoint,
      dmgPath,
    ]);
    if (attach.status !== 0) {
      throw new Error(`hdiutil attach failed: ${(attach.stderr || attach.stdout || "").trim()}`);
    }
    attached = true;
    const mountedApp = path.join(mountPoint, `${productName}.app`);
    if (!fs.existsSync(mountedApp)) {
      throw new Error(`mounted DMG is missing ${productName}.app`);
    }
    verifyStrict(mountedApp, "codesign --verify --deep --strict (mounted DMG .app)");
    console.log("mounted DMG .app strict codesign verify: OK");

    const sourceDigests = collectCriticalDigests(appPath);
    const mountedDigests = collectCriticalDigests(mountedApp);
    for (const rel of CRITICAL_APP_FILES) {
      if (sourceDigests[rel] !== mountedDigests[rel]) {
        throw new Error(`digest mismatch inside DMG for ${rel}`);
      }
    }
    console.log("DMG artifact digests match built .app:");
    for (const rel of CRITICAL_APP_FILES) {
      console.log(`  ${rel}: ${mountedDigests[rel]}`);
    }
  } catch (err) {
    primaryError = err;
  } finally {
    let detachError = null;
    if (attached) {
      const detach = capture("/usr/bin/hdiutil", ["detach", mountPoint]);
      if (detach.status !== 0) {
        const force = capture("/usr/bin/hdiutil", ["detach", "-force", mountPoint]);
        if (force.status !== 0) {
          detachError = new Error(
            `failed to detach DMG at ${mountPoint}: ${(detach.stderr || detach.stdout || "").trim()}; force: ${(force.stderr || force.stdout || "").trim()}`,
          );
        }
      }
    }
    try {
      fs.rmSync(mountPoint, { recursive: true, force: true });
    } catch {
      // Mount point cleanup is best-effort after detach.
    }
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // Stage cleanup is best-effort.
    }
    if (!primaryError && detachError) primaryError = detachError;
    if (primaryError) throw primaryError;
  }
}

function buildMacDesktop(prereq, tauriArgs, env) {
  const { productName, version } = readTauriConfig();
  console.log("macOS local flow: build .app only -> ad-hoc sign/verify -> create/verify candidate DMG.");
  runOrThrow("Desktop build", NPM, tauriArgs, { cwd: ROOT, env });

  const appPath = path.join(
    ROOT,
    "src-tauri",
    "target",
    "release",
    "bundle",
    "macos",
    `${productName}.app`,
  );
  if (!fs.existsSync(appPath)) {
    throw new Error(`built app bundle not found: ${path.relative(ROOT, appPath)}`);
  }
  signFinalMacApp(appPath);

  const dmgDir = path.join(ROOT, "src-tauri", "target", "release", "bundle", "dmg");
  fs.mkdirSync(dmgDir, { recursive: true });
  const arch = prereq.triple ? prereq.triple.split("-")[0] : process.arch;
  const baseName = `${productName}_${version}_${arch}`;
  const dmgPath = chooseDmgOutputPath(dmgDir, baseName);
  if (path.basename(dmgPath) !== `${baseName}.dmg`) {
    console.log(`Existing DMG preserved; writing new candidate: ${path.basename(dmgPath)}`);
  }
  createVerifiedMacDmg(appPath, productName, dmgPath);
  const stat = fs.statSync(dmgPath);
  console.log(`\nDMG: ${dmgPath}`);
  console.log(`Size: ${(stat.size / 1024 / 1024).toFixed(1)} MB`);
  return dmgPath;
}

function main() {
  let prereq = checkPrerequisites();
  if (prereq.problems.length > 0) {
    if (checkOnly) {
      console.error("Preflight failed:");
      for (const problem of prereq.problems) console.error(`- ${problem}`);
      console.error("Run without --check to fetch missing sidecar binaries automatically.");
      process.exit(1);
    }
    const missingCargo = prereq.problems.filter((p) => /cargo|rustc|target triple/.test(p));
    if (missingCargo.length > 0) {
      console.error("Preflight failed:");
      for (const problem of missingCargo) console.error(`- ${problem}`);
      process.exit(1);
    }
    const missingSidecars = prereq.problems.filter((p) => p.startsWith("missing sidecar binary"));
    if (missingSidecars.length > 0) {
      console.log("Missing sidecar binaries, fetching them first:");
      for (const p of missingSidecars) console.log(`- ${p}`);
      runFetches(withCargoOnPath(prereq.cargo));
      prereq = checkPrerequisites();
      if (prereq.problems.length > 0) {
        console.error("Preflight still failed after fetching:");
        for (const problem of prereq.problems) console.error(`- ${problem}`);
        process.exit(1);
      }
    }
  }

  const isMac = process.platform === "darwin";
  const tauriArgs = isMac
    ? ["run", "tauri", "--", "build", "--config", TAURI_CONFIG, "--bundles", "app"]
    : ["run", "tauri", "--", "build", "--config", TAURI_CONFIG];
  console.log(`Node ${process.version}`);
  console.log(`Build target: ${prereq.triple}`);
  console.log(`Sidecars verified: ${sidecarPath("mihomo", prereq.triple)}, ${sidecarPath("xray", prereq.triple)}`);
  console.log(`\nCommand: ${NPM} ${tauriArgs.join(" ")}`);
  if (checkOnly) {
    if (isMac) {
      console.log("macOS local flow: ad-hoc sign + strict verify final .app, then create/verify DMG.");
    }
    console.log("\nPreflight OK (--check only, build not started).");
    return;
  }

  const started = Date.now();
  const env = withCargoOnPath(prereq.cargo);
  let dmgPath = null;
  if (isMac) {
    dmgPath = buildMacDesktop(prereq, tauriArgs, env);
  } else {
    const result = spawnSync(NPM, tauriArgs, { cwd: ROOT, stdio: "inherit", env });
    if (result.status !== 0) {
      console.error(`\nDesktop build failed with exit ${result.status ?? "unknown"}.`);
      process.exit(result.status ?? 1);
    }
  }
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\nDesktop build finished in ${elapsed}s.`);
  if (dmgPath) {
    console.log(`DMG: ${dmgPath}`);
  } else {
    const dmg = findDmg();
    if (dmg) {
      const sizeMb = (dmg.stat.size / 1024 / 1024).toFixed(1);
      console.log(`DMG: ${dmg.file}`);
      console.log(`Size: ${sizeMb} MB`);
    } else {
      console.log("No .dmg found under src-tauri/target/release/bundle/dmg (non-macOS host or bundle layout changed).");
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`build-desktop: ${error.message}`);
    process.exit(1);
  }
}
