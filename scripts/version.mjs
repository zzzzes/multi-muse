#!/usr/bin/env node
// Version helper: package.json is the single source of truth.
// Usage:
//   node scripts/version.mjs --check [--release] [--root <dir>]
//   node scripts/version.mjs --set <semver> [--root <dir>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FORK_REPO = "zzzzes/multi-muse";
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function parseArgs(argv) {
  const out = { check: false, release: false, set: null, root: DEFAULT_ROOT, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") out.check = true;
    else if (arg === "--release") out.release = true;
    else if (arg === "--root") out.root = path.resolve(argv[++i] ?? "");
    else if (arg === "--set") out.set = argv[++i] ?? "";
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!out.check && !out.set && !out.help) throw new Error("Specify --check or --set <semver>");
  if (out.set && !SEMVER_RE.test(out.set)) {
    throw new Error(`Invalid semver: ${out.set}`);
  }
  return out;
}

function readText(root, rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function readPackageVersion(root) {
  const pkg = JSON.parse(readText(root, "package.json"));
  if (typeof pkg.version !== "string") throw new Error("package.json has no version string");
  return pkg.version;
}

function cargoTomlSection(text, sectionName) {
  const sectionRe = new RegExp(`^\\[${sectionName}\\]\\s*$`, "m");
  const match = sectionRe.exec(text);
  if (!match) throw new Error(`Missing [${sectionName}] section in Cargo.toml`);
  const start = match.index;
  const afterHeader = start + match[0].length;
  const nextHeader = /^\[/m.exec(text.slice(afterHeader));
  const end = nextHeader ? afterHeader + nextHeader.index : text.length;
  return { start: afterHeader, end, body: text.slice(afterHeader, end) };
}

function readCargoTomlVersion(root) {
  const rel = "src-tauri/Cargo.toml";
  const text = readText(root, rel);
  const section = cargoTomlSection(text, "package");
  const match = /^version\s*=\s*"([^"]+)"/m.exec(section.body);
  if (!match) throw new Error(`Missing [package].version in ${rel}`);
  return match[1];
}

function readCargoLockVersion(root) {
  const rel = "src-tauri/Cargo.lock";
  const text = readText(root, rel);
  const match =
    /\[\[package\]\]\r?\nname = "multi-agent-account-manager"\r?\nversion = "([^"]+)"/.exec(text);
  if (!match) throw new Error(`Missing multi-agent-account-manager entry in ${rel}`);
  return match[1];
}

function readTauriConfVersion(root) {
  const conf = JSON.parse(readText(root, "src-tauri/tauri.conf.json"));
  if (typeof conf.version !== "string") throw new Error("src-tauri/tauri.conf.json has no version");
  return conf.version;
}

function readLatestManifest(root) {
  return JSON.parse(readText(root, "updates/latest.json"));
}

function updatePackageJson(root, next) {
  const rel = "package.json";
  const file = path.join(root, rel);
  const text = fs.readFileSync(file, "utf8");
  const re = /(\n\s*"version"\s*:\s*")([^"]*)(")/;
  if (!re.test(text)) throw new Error(`Cannot locate version in ${rel}`);
  const updated = text.replace(re, `$1${next}$3`);
  const parsed = JSON.parse(updated);
  if (parsed.version !== next) throw new Error(`Failed to update version in ${rel}`);
  fs.writeFileSync(file, updated);
}

function updateCargoToml(root, next) {
  const rel = "src-tauri/Cargo.toml";
  const file = path.join(root, rel);
  const text = fs.readFileSync(file, "utf8");
  const section = cargoTomlSection(text, "package");
  const body = section.body;
  const re = /^version\s*=\s*"[^"]+"/m;
  if (!re.test(body)) throw new Error(`Cannot locate [package].version in ${rel}`);
  const updatedBody = body.replace(re, `version = "${next}"`);
  const updated = text.slice(0, section.start) + updatedBody + text.slice(section.end);
  const updatedMatch = /^version\s*=\s*"([^"]+)"/m.exec(
    cargoTomlSection(updated, "package").body,
  );
  if (!updatedMatch || updatedMatch[1] !== next) throw new Error(`Failed to update ${rel}`);
  fs.writeFileSync(file, updated);
}

function updateCargoLock(root, next) {
  const rel = "src-tauri/Cargo.lock";
  const file = path.join(root, rel);
  const text = fs.readFileSync(file, "utf8");
  const re =
    /(\[\[package\]\]\r?\nname = "multi-agent-account-manager"\r?\nversion = ")([^"]+)(")/;
  if (!re.test(text)) throw new Error(`Cannot locate multi-agent-account-manager in ${rel}`);
  const updated = text.replace(re, `$1${next}$3`);
  const verify = /\[\[package\]\]\r?\nname = "multi-agent-account-manager"\r?\nversion = "([^"]+)"/.exec(
    updated,
  );
  if (!verify || verify[1] !== next) throw new Error(`Failed to update ${rel}`);
  fs.writeFileSync(file, updated);
}

function updateTauriConf(root, next) {
  const rel = "src-tauri/tauri.conf.json";
  const file = path.join(root, rel);
  const text = fs.readFileSync(file, "utf8");
  const re = /("version"\s*:\s*")([^"]+)(")/;
  if (!re.test(text)) throw new Error(`Cannot locate version in ${rel}`);
  const updated = text.replace(re, `$1${next}$3`);
  const parsed = JSON.parse(updated);
  if (parsed.version !== next) throw new Error(`Failed to update version in ${rel}`);
  fs.writeFileSync(file, updated);
}

function collectBuildVersions(root) {
  return [
    { file: "package.json", version: readPackageVersion(root) },
    { file: "src-tauri/Cargo.toml", version: readCargoTomlVersion(root) },
    { file: "src-tauri/Cargo.lock", version: readCargoLockVersion(root) },
    { file: "src-tauri/tauri.conf.json", version: readTauriConfVersion(root) },
  ];
}

function parseGithubUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "not a valid URL" };
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com") {
    return { ok: false, reason: "must be https://github.com" };
  }
  return { ok: true, url };
}

function checkReleaseManifest(root, version) {
  const results = [];
  const tag = `v${version}`;
  let manifest;
  try {
    manifest = readLatestManifest(root);
  } catch (error) {
    results.push({ file: "updates/latest.json", ok: false, detail: String(error.message) });
    return results;
  }
  results.push({
    file: "updates/latest.json#version",
    ok: manifest.version === version,
    detail: `expected ${version}, got ${manifest.version}`,
  });
  const releasePrefix = `/releases/tag/${tag}`;
  const expectedReleasePath = `/${FORK_REPO}${releasePrefix}`;
  const releaseCheck = parseGithubUrl(manifest.release_page_url ?? "");
  results.push({
    file: "updates/latest.json#release_page_url",
    ok: releaseCheck.ok && releaseCheck.url.pathname === expectedReleasePath,
    detail: `expected https://github.com${expectedReleasePath}, got ${manifest.release_page_url}`,
  });
  const platforms = manifest.platforms && typeof manifest.platforms === "object"
    ? Object.entries(manifest.platforms)
    : [];
  if (platforms.length === 0) {
    results.push({ file: "updates/latest.json#platforms", ok: false, detail: "no platforms" });
  }
  for (const [name, entry] of platforms) {
    const url = String(entry?.url ?? "");
    const filename = entry?.filename;
    const downloadPrefix = `/releases/download/${tag}/`;
    const expectedPath = `/${FORK_REPO}${downloadPrefix}${filename ?? ""}`;
    const check = parseGithubUrl(url);
    const ok = check.ok && check.url.pathname === expectedPath;
    results.push({
      file: `updates/latest.json#platforms.${name}.url`,
      ok,
      detail: `expected https://github.com${expectedPath}, got ${url}`,
    });
  }
  return results;
}

function runCheck(root, release) {
  let failed = 0;
  const versions = collectBuildVersions(root);
  const expected = versions[0].version;
  console.log(`package.json version (source of truth): ${expected}`);
  for (const item of versions) {
    const ok = item.version === expected;
    if (!ok) failed += 1;
    console.log(`${ok ? "OK  " : "FAIL"} ${item.file}: ${item.version}${ok ? "" : ` (expected ${expected})`}`);
  }
  if (release) {
    for (const item of checkReleaseManifest(root, expected)) {
      if (!item.ok) failed += 1;
      console.log(`${item.ok ? "OK  " : "FAIL"} ${item.file}: ${item.detail}`);
    }
  }
  if (failed > 0) {
    console.error(`\nVersion check failed: ${failed} mismatch(es).`);
    return 1;
  }
  console.log(release ? "\nAll build and release versions match." : "\nAll build versions match.");
  return 0;
}

function runSet(root, next) {
  const before = collectBuildVersions(root);
  updatePackageJson(root, next);
  updateCargoToml(root, next);
  updateCargoLock(root, next);
  updateTauriConf(root, next);
  const after = collectBuildVersions(root);
  for (let i = 0; i < before.length; i += 1) {
    console.log(`${after[i].file}: ${before[i].version} -> ${after[i].version}`);
  }
  console.log(`\nSet build version to ${next}. updates/latest.json is left for the release workflow.`);
  return 0;
}

try {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage:",
        "  node scripts/version.mjs --check [--release] [--root <dir>]",
        "  node scripts/version.mjs --set <semver> [--root <dir>]",
      ].join("\n"),
    );
    process.exit(0);
  }
  if (!fs.existsSync(path.join(opts.root, "package.json"))) {
    throw new Error(`Not a project root (package.json missing): ${opts.root}`);
  }
  const code = opts.set ? runSet(opts.root, opts.set) : runCheck(opts.root, opts.release);
  process.exit(code);
} catch (error) {
  console.error(`version: ${error.message}`);
  process.exit(1);
}
