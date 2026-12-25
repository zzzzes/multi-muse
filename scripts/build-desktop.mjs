#!/usr/bin/env node
// Desktop build entry with prerequisite checks.
// Usage: node scripts/build-desktop.mjs [--check]
//   --check  only verify Node/cargo/sidecar binaries and print the command that would run
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const checkOnly = process.argv.includes("--check");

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

  const tauriArgs = ["run", "tauri", "--", "build", "--config", "src-tauri/tauri.desktop.conf.json"];
  console.log(`Node ${process.version}`);
  console.log(`Build target: ${prereq.triple}`);
  console.log(`Sidecars verified: ${sidecarPath("mihomo", prereq.triple)}, ${sidecarPath("xray", prereq.triple)}`);
  console.log(`\nCommand: ${NPM} ${tauriArgs.join(" ")}`);
  if (checkOnly) {
    console.log("\nPreflight OK (--check only, build not started).");
    return;
  }

  const started = Date.now();
  const result = spawnSync(NPM, tauriArgs, {
    cwd: ROOT,
    stdio: "inherit",
    env: withCargoOnPath(prereq.cargo),
  });
  if (result.status !== 0) {
    console.error(`\nDesktop build failed with exit ${result.status ?? "unknown"}.`);
    process.exit(result.status ?? 1);
  }
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const dmg = findDmg();
  console.log(`\nDesktop build finished in ${elapsed}s.`);
  if (dmg) {
    const sizeMb = (dmg.stat.size / 1024 / 1024).toFixed(1);
    console.log(`DMG: ${dmg.file}`);
    console.log(`Size: ${sizeMb} MB`);
  } else {
    console.log("No .dmg found under src-tauri/target/release/bundle/dmg (non-macOS host or bundle layout changed).");
  }
}

try {
  main();
} catch (error) {
  console.error(`build-desktop: ${error.message}`);
  process.exit(1);
}
