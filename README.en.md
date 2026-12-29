<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse app icon">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><a href="README.md">简体中文</a> | <strong>English</strong></p>

<p align="center">Cross-platform isolated multi-account AI workbench built with Tauri 2 and native TypeScript / Vite.<br>
v3.0.1 · Apache-2.0 · <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

> See [`docs/v3.0.1-release-notes.md`](docs/v3.0.1-release-notes.md) for the complete v3.0.1 changelog.

## Highlights

- **Single-column multi-account workspace**: collaboration groups and platform accounts live in one resizable sidebar, with account status, weekly quota, light/dark themes, and a unified brand icon.
- **Account management & collaboration**: card-based account settings, per-account default roles and custom avatars, weekly quota progress, and one-click Cookie import/export.
- **Stronger routes & proxy pools**: local Clash configuration integration, concurrent per-account latency tests and exit-IP checks, inline route switching from the top bar, plus per-account environment checks, stable fingerprint profiles, and WebRTC / IPv6 leak protection.
- **Original web experience & faster switching**: isolated original web stages for Muse / Hark; multi-source concurrent exit probing, direct-exit caching, background prewarming, and flicker-free in-place refresh.
- **Customizable performance & keep-alive**: toggleable same-exit anti-risk-control isolation, 1–24 resident web pages, three-tier memory pressure reclaim, and 0–180 minute idle release.
- **Cross-platform & ecosystem**: macOS Universal, Windows x64, Android ARM64, and iOS packaging; native protocol direct chat, multi-agent group chat, zero-knowledge sync, built-in browser + Chrome MV3 extension, and theme plugins.

## Installation

### Prebuilt Installers

Download platform builds from **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)**:

- **macOS**: download `multi-muse-macos-universal.dmg` or `multi-muse-macos-universal.app.tar.gz`. If Gatekeeper blocks an unnotarized build, allow it in System Settings or run:
  ```bash
  xattr -rd com.apple.quarantine /Applications/multi-muse.app
  ```
- **Windows**: run the `multi-muse-windows-x64-setup.exe` installer.
- **Android / iOS**: download `multi-muse-android-arm64-release.apk` (signed ARM64 release) or `multi-muse-ios-unsigned.ipa` (unsigned, for self-signing).
- **Browser extension**: download `multi-muse-browser-extension.zip`.

### Build from Source

Requirements: Node.js 22+, Rust 1.85+ (Xcode on macOS; Android SDK / NDK for Android builds).

```bash
# 1. Install dependencies and fetch proxy sidecars
npm ci
node scripts/fetch-mihomo.mjs
node scripts/fetch-xray.mjs

# 2. Run in desktop dev mode
npm run tauri -- dev

# 3. Build desktop installer
npm run build:desktop
```

Verification commands:

```bash
npm test                          # version check + frontend build + Node/script tests
npm run test:all                  # above + desktop Rust and sync-server Rust tests
npm run build:desktop -- --check  # preflight check only
npm run check:version             # verify build versions match
```

## Architecture

See [`docs/architecture.md`](docs/architecture.md) for detailed module boundaries and data flows.

| Path | Responsibility |
| --- | --- |
| `src/` | Native TypeScript + Vite frontend (desktop shell, views, utilities, i18n, and stylesheets) |
| `src-tauri/src/` | Tauri 2 Rust backend (IPC commands, session & WebView lifecycle, direct chat, group chat, proxy kernels, encrypted sync, and security boundaries) |
| `browser-extension/`, `browser-connector/` | Chrome MV3 browser extension and local relay |
| `sync-server/`, `sync-server-cf/`, `relay-worker/` | Rust sync server, Cloudflare Workers sync, and relay |
| `website/` | Project showcase site and local static assets |
| `scripts/`, `docs/`, `updates/` | Build/verification scripts, architecture/release docs, and update manifest |

## References & License

- **References**: multi-muse is inspired by and evolved from **[Agent-Me](https://github.com/YANGXULE1412/Agent-Me)** (Apache-2.0). Upstream acknowledgements are preserved: [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager), [qybaihe/botark](https://github.com/qybaihe/botark), and [Resinat/Resin](https://github.com/Resinat/Resin).
- **License**: released under **[Apache-2.0](LICENSE)**. Third-party notices live in [`src-tauri/notices/`](src-tauri/notices).
