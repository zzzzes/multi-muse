<p align="center">
  <img src="website/assets/app-logo.png" width="104" height="104" alt="multi-muse">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><a href="README.md">简体中文</a> | <strong>English</strong></p>

<p align="center">
  <a href="https://github.com/zzzzes/multi-muse/releases"><img src="https://img.shields.io/badge/Release-v3.0.1-blue?style=flat-square" alt="Release v3.0.1"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-green?style=flat-square" alt="License Apache-2.0"></a>
  <img src="https://img.shields.io/badge/Platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Android%20%C2%B7%20iOS-64748b?style=flat-square" alt="Platforms macOS · Windows · Android · iOS">
</p>

<p align="center">A cross-platform workspace for isolating and coordinating multiple AI accounts, built with Tauri 2.</p>

## Core Features

- **Isolated multi-account workspace**: Manage accounts across Muse, Hark, Cue, Dot, Xiaodou, and other platforms in one place. Each account has its own WebView session storage, cookies, and a browser fingerprint that stays stable across restarts, keeping accounts separate. A resizable single-column sidebar shows online status, weekly quota progress, and reset time at a glance.
- **Granular proxy controls and leak prevention**: Built-in dual-kernel proxy pools for Mihomo and Xray, with support for integrating the local Clash configuration. Configure per-account routes (proxy-pool node / dedicated proxy / follow system), a global front route, and concurrent latency tests with IP checks across accounts. Includes automatic timezone and language alignment to the exit region, WebRTC leak prevention, IPv6 outbound blocking for proxied accounts, and real exit verification that blocks account switching when checks fail.
- **Original web experience and multi-agent collaboration**: Dedicated isolated original web stages for Muse and Hark, with native direct chat for Dot, Cue, and Xiaodou. Create multi-account collaboration groups with parallel, relay, and review modes, and configure default account roles and per-group responsibilities.
- **Customizable performance and keep-alive**: Background keep-alive, cold-start prewarming, and flicker-free in-place refresh. Fine-tune the same-exit anti-risk-control isolation switch, a resident web page limit of 1–24, three memory-pressure reclaim tiers, and idle release from 0–180 minutes.
- **Local-first with clear security boundaries**: Account cookies are protected by a local AES-256-GCM encrypted vault, with passphrase-encrypted backup and cookie import/export. Optional end-to-end encrypted sync is off by default and keeps data on this device. Zero telemetry; user conversations and credentials are never uploaded.

## Download & Installation

Download installers from **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)**; release notes for each version are available in the corresponding Release / Tag description.

| Platform | Package | Notes |
| --- | --- | --- |
| macOS (Universal Apple Silicon + Intel) | `multi-muse-macos-universal.dmg` / `multi-muse-macos-universal.app.tar.gz` | Universal binary for both Apple Silicon and Intel |
| Windows (x64) | `multi-muse-windows-x64-setup.exe` | x64 installer |
| Android (ARM64) | `multi-muse-android-arm64-release.apk` | Signed ARM64 APK |
| iOS (unsigned IPA) | `multi-muse-ios-unsigned.ipa` | Unsigned IPA |
| Chrome extension (MV3) | `multi-muse-browser-extension.zip` | Manifest V3 browser extension |

- If an unnotarized macOS build triggers a Gatekeeper prompt, allow it in System Settings or run `xattr -rd com.apple.quarantine /Applications/multi-muse.app`.
- The unsigned iOS IPA must be installed with a self-signing tool such as AltStore, SideStore, or Sideloadly.

## Security & Privacy

- **Local execution and encrypted vault**: The app runs locally, with account cookies stored in a local AES-256-GCM encrypted vault.
- **Leak-safe proxy defaults**: Proxied accounts use remote DNS resolution by default, block IPv6 outbound traffic, and enable WebRTC leak prevention.
- **Sync disabled by default**: Optional end-to-end encrypted sync is off by default and keeps data on this device; when enabled, synced data is end-to-end encrypted.
- **Minimal local bridge**: The local browser extension bridge listens only on `127.0.0.1` and requires token authentication.

## Build from Source

Requirements: Node.js 22+, Rust 1.85+, and Xcode on macOS.

```bash
# Install frontend dependencies and fetch proxy sidecars
npm ci
node scripts/fetch-mihomo.mjs
node scripts/fetch-xray.mjs

# Run in development mode
npm run tauri -- dev

# Package the desktop installer
npm run build:desktop
```

Core source directories:

| Directory | Purpose |
| --- | --- |
| `src/` | Frontend UI and interactions (TypeScript + Vite) |
| `src-tauri/` | Tauri 2 Rust backend, session isolation, proxy, and local security |
| `browser-extension/` | Chrome MV3 browser extension |
| `browser-connector/` | Local browser connector bridge |
| `sync-server/` | Self-hosted Rust sync server |
| `sync-server-cf/` | Cloudflare Workers sync service |
| `relay-worker/` | Cloudflare Workers relay service |

## Acknowledgments & License

- **Acknowledgments**: Thanks to the open-source projects that provide the foundation and inspiration for multi-muse: [Agent-Me](https://github.com/YANGXULE1412/Agent-Me), [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager), [qybaihe/botark](https://github.com/qybaihe/botark), and [Resinat/Resin](https://github.com/Resinat/Resin).
- **License**: Released under [Apache-2.0](LICENSE). Third-party component notices are available in [`src-tauri/notices/`](src-tauri/notices).
