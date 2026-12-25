import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

// Archive pins: XTLS/Xray-core v26.11.9 release .dgst files. Binary pins are
// the SHA-256 of the named entry from each verified archive.
const XRAY_VERSION = "26.11.9";
const TARGET_ASSETS = {
  "aarch64-apple-darwin": {
    archive: "Xray-macos-arm64-v8a.zip",
    archiveSha256: "233f0c66681cd0726f81a6b2b6ed6a5710869e312047b522e46ed53035bebd26",
    binarySha256: "1b2d5ebe3a4c332203db24b81a052c6d6688a7f80705090f031b7416013ee1b2",
    binName: "xray",
    outName: "xray-aarch64-apple-darwin",
  },
  "x86_64-apple-darwin": {
    archive: "Xray-macos-64.zip",
    archiveSha256: "488963e676e06f5e48547f9dd38116aaca8de4234959b4272ae8f284e658dfd0",
    binarySha256: "e0421c5877c4819f672b5bc56e553502a4e14efcc17ec88691240a5d7f52cc31",
    binName: "xray",
    outName: "xray-x86_64-apple-darwin",
  },
  "x86_64-pc-windows-msvc": {
    archive: "Xray-windows-64.zip",
    archiveSha256: "1262522266337b824f07beb8e1375786b437683b3890105469088f8e17e0a69d",
    binarySha256: "1ca7a2cf61ba2c5d20b21a80d405b57933939751081cb289f07bd8ddf7cc3185",
    binName: "xray.exe",
    outName: "xray-x86_64-pc-windows-msvc.exe",
  },
};

function defaultHostTargets() {
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? ["aarch64-apple-darwin"] : ["x86_64-apple-darwin"];
  }
  if (process.platform === "win32") {
    return ["x86_64-pc-windows-msvc"];
  }
  return [];
}

function parseTargetsArg(argv) {
  const idx = argv.indexOf("--targets");
  if (idx >= 0 && argv[idx + 1]) {
    return argv[idx + 1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return defaultHostTargets();
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function isVerified(path, spec) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`);
  return sha256(readFileSync(path)) === spec.binarySha256;
}

async function fetchBinaryForTarget(target, binDir) {
  if (!Object.hasOwn(TARGET_ASSETS, target)) {
    throw new Error(`Unsupported xray target triple: ${target}`);
  }
  const spec = TARGET_ASSETS[target];
  const destPath = join(binDir, spec.outName);
  if (isVerified(destPath, spec)) {
    console.log(`[xray] verified v${XRAY_VERSION}: ${destPath}`);
    return;
  }

  const url = `https://github.com/XTLS/Xray-core/releases/download/v${XRAY_VERSION}/${spec.archive}`;
  console.log(`[xray] downloading ${url}`);
  const resp = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!resp.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${resp.status}`);
  }
  const bytes = Buffer.from(await resp.arrayBuffer());
  if (sha256(bytes) !== spec.archiveSha256) throw new Error(`SHA-256 mismatch: ${spec.archive}`);

  const tmpDir = mkdtempSync(join(binDir, ".tmp-xray-"));
  try {
    const archivePath = join(tmpDir, spec.archive);
    writeFileSync(archivePath, bytes);
    // Only stream the pinned member to stdout. No archive path is written to disk.
    const options = { maxBuffer: 96 * 1024 * 1024 };
    const binary = process.platform === "win32"
      ? execFileSync(join(process.env.SystemRoot, "System32", "tar.exe"), ["-xOf", archivePath, spec.binName], options)
      : execFileSync("unzip", ["-p", archivePath, spec.binName], options);
    if (sha256(binary) !== spec.binarySha256) throw new Error(`SHA-256 mismatch: ${spec.binName}`);

    const staged = join(tmpDir, spec.outName);
    writeFileSync(staged, binary, { mode: 0o755 });
    renameSync(staged, destPath);
    console.log(`[xray] ready: ${destPath}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const targets = parseTargetsArg(process.argv.slice(2));
  if (targets.length === 0) {
    console.log("[xray] no targets to fetch on this platform");
    return;
  }
  const binDir = resolve(process.cwd(), "src-tauri", "binaries");
  mkdirSync(binDir, { recursive: true });
  for (const target of targets) {
    await fetchBinaryForTarget(target, binDir);
  }
  if (process.platform === "darwin") {
    const arm64Bin = join(binDir, "xray-aarch64-apple-darwin");
    const x64Bin = join(binDir, "xray-x86_64-apple-darwin");
    const universalBin = join(binDir, "xray-universal-apple-darwin");
    if (isVerified(arm64Bin, TARGET_ASSETS["aarch64-apple-darwin"]) &&
        isVerified(x64Bin, TARGET_ASSETS["x86_64-apple-darwin"])) {
      execFileSync("lipo", ["-create", "-output", universalBin, arm64Bin, x64Bin], {
        stdio: "inherit",
      });
      chmodSync(universalBin, 0o755);
      console.log(`[xray] ready: ${universalBin}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
