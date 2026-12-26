<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse app icon">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><a href="README.md">简体中文</a> | <strong>English</strong></p>

<p align="center">Cross-platform isolated multi-account AI workbench built with Tauri 2 and native TypeScript / Vite.<br>
v2.1.0 · Apache-2.0 · <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

## Installation

### Prebuilt Installers

Download platform builds from **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)**:

- **macOS**: download `.dmg` or `.app.tar.gz`. If Gatekeeper blocks an unnotarized build, allow it in System Settings or run:
  ```bash
  xattr -rd com.apple.quarantine /Applications/multi-muse.app
  ```
- **Windows**: run the `-setup.exe` installer.
- **Android / iOS**: download ARM64 `.apk` or unsigned `.ipa` (for self-signing).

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
