<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse app icon">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><a href="README.md">简体中文</a> | <strong>English</strong></p>

<p align="center">A cross-platform workbench for isolated multi-account AI, a millennium Y2K multi-theme desktop experience, and security-first multi-agent collaboration.<br>
Built with Tauri 2 · native TypeScript / Vite · v1.0.0 · Apache-2.0 · repository <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

## Why multi-muse

A multi-account AI workbench should not settle for a flat blue-and-white template, nor should it trade away account isolation, agent orchestration, or security boundaries. `multi-muse` gathers isolated multi-platform accounts, a millennium Y2K desktop aesthetic, multi-agent collaboration, and end-to-end encrypted sync into one window, with secure defaults wired into every critical path.

### Original Y2K Millennium Multi-Theme Desktop

- Combines `data-theme` (light / dark) with `data-skin` (4 original skins) into **8 high-contrast palettes**: **Sky 2008**, **Classic 2006**, **Neon Space**, and **Pixel Garden**.
- Glossy 3D title bars, window frames and layered paper surfaces, beveled 3D buttons, signature selection highlights (mostly warm gold, electric cyan in Neon Space), and LED status lights are built entirely from pure CSS theme layers, with zero external fonts or network dependencies.
- Information density and readability come first: clear hierarchy, focus emphasis, and keyboard accessibility remain intact across every skin.

| Skin | Mode | Title bar | Frame | Paper / Sidebar | Accent | Selection | Text |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sky 2008 | Light | `#1E6FD0` | `#B8CDF0` | `#F8FBFF` / `#D8E9FC` | `#0D5FC9` | `#FFD166` | `#0C1A31` |
| Sky 2008 | Dark | `#19558F` | `#1E2F4D` | `#0F1B30` / `#152744` | `#72C0FF` | `#FFD166` | `#EDF5FF` |
| Classic 2006 | Light | `#1E5BE6` | `#9DB8E8` | `#FFFFFF` / `#DCE6F8` | `#1546D0` | `#FFE066` | `#101A30` |
| Classic 2006 | Dark | `#163A80` | `#223564` | `#0C1220` / `#111A30` | `#76B0FF` | `#FFD44D` | `#F2F6FF` |
| Neon Space | Light | `#B233D6` | `#C9A6F0` | `#FBF5FF` / `#EFE2FF` | `#7A1FB5` | `#59ECFF` | `#241036` |
| Neon Space | Dark | `#7A1FA8` | `#2A154D` | `#10091F` / `#180D30` | `#5FF5FF` | `#5FF5FF` | `#F8EFFF` |
| Pixel Garden | Light | `#3A7F33` | `#C9B385` | `#FFFDF0` / `#F1E5C8` | `#286324` | `#FFD166` | `#2B2313` |
| Pixel Garden | Dark | `#325D28` | `#3A2F1F` | `#17140D` / `#201B11` | `#B7E07A` | `#FFCF6B` | `#F8F2DF` |

### Strongly Isolated Multi-Platform Account Workbench

- **Dedicated WebView Profile isolation**: every account keeps its own session storage, cookies, and cache.
- **Low-latency Live Deck switching**: background pages stay at real viewport dimensions with live connections, so switching accounts only raises the layer and restores focus — drafts survive and generation keeps running.
- **Broad platform coverage**: Muse, Hark, Momo, Cue, Xiaodou, ChatGPT Dot, plus OpenAI-compatible APIs, local CLI agents, and custom HTTPS sites.
- **Thoughtful details**: drafts persist across restarts, quotas and reset countdowns stay visible, and one-click diagnostics copy is redacted through a strict allowlist so secrets stay out of reports.

### Multi-Agent Collaboration and Built-In Page Control

- **Native / web dual-mode direct chat**: each platform uses native protocol or isolated web interaction, with streaming replies, approvals, cancellation, and retries.
- **Four group-chat orchestrations**: parallel broadcast, serial cross-review, A2A relay, and commander dispatch, with `@` mentions, multimodal attachments, and loop protection.
- **Global Markdown notebook**: capture, save, or append AI output from anywhere. Every AI notebook action enters an approval and undo loop, and syncs across devices with encryption.
- **Built-in browser and external channels**: multi-tab embedded browser, Chrome MV3 extension bridge, and WeChat / QQ IM channels bring web automation and remote collaboration together.

### Dual-Kernel Proxy Routing and End-to-End Encrypted Sync

- **Dual-kernel proxy**: bundled Mihomo (primary) and Xray (XHTTP compatibility), per-account isolated routing, unified latency tests, and explicit errors when a pinned node is unavailable instead of silently falling back to direct.
- **Zero-knowledge sync everywhere**: local encrypted bundles, high-entropy LAN QR pairing, WebDAV, Cloudflare Workers, and a self-hosted Rust sync server, protected end to end with PBKDF2 + AES-GCM.

### Built-In Security Boundaries

- **Browser command closure secret + SHA-256 MAC anti-replay**: built-in browser commands are guarded by a closure-private secret and monotonic sequence, with a SHA-256 MAC blocking replay, parameter tampering, and synthetic events.
- **End-to-end SSRF and redirect blocking**: protocol clients, embedded browser, scheduled monitors, subscription fetches, and external model requests reject loopback, private networks, cloud metadata hosts, and unsafe redirects.
- **Mandatory SHA-256 and anti-downgrade updates on desktop / Android**: update packages verify the full digest, restrict trusted asset domains, and require a strictly newer version before installation.
- **`0o600` local credentials and non-overwriting Cookie vault**: sensitive files tighten permissions on write; a corrupted vault ciphertext never silently overwrites historical cookies.
- **Cascading AI notebook approvals**: create, append, and read actions default to approval, with dependency activation, rejection propagation, and undo support.
- **Local CLI environment allowlist isolation**: external CLIs launch with a clean environment, keeping only a safe allowlist, blocking key / token variables, and capping output size.
- **Default escaping via `tHtml` against XSS**: dynamic template parameters escape automatically, trusted fragments require explicit wrapping, and media URLs enforce protocol allowlists.
- **Sync server rate limiting and revocation cleanup**: the Rust server, Cloudflare Workers, and Relay all implement rate limiting; device revocation cascades to all browser pairings and active sessions.

## Architecture Overview

See [`docs/architecture.md`](docs/architecture.md) for detailed module coordinates, data flows, and extension guides.

| Path | Responsibility |
| --- | --- |
| `src/` | Native TypeScript + Vite frontend, Y2K 8-theme styles, and feature panels |
| `src-tauri/src/` | Tauri 2 commands, provider protocols, session / group chat / proxy / sync / security modules |
| `browser-extension/`, `browser-connector/` | Chrome MV3 extension and local relay |
| `sync-server/`, `sync-server-cf/`, `relay-worker/` | Self-hosted Rust sync server, Cloudflare Workers sync, and relay |
| `website/` | Original Y2K showcase site and vector assets |
| `scripts/`, `docs/`, `updates/` | Build and verification scripts, architecture and release docs, update manifest |

## Local Development, Verification, and Build

Requirements: Node.js 22+, Rust 1.85+ (Xcode for macOS; Android SDK and NDK for Android).

```bash
npm ci
node scripts/fetch-mihomo.mjs
node scripts/fetch-xray.mjs
npm run tauri -- dev
```

Unified verification and desktop packaging entry points (no extra dependencies):

```bash
npm test                          # version check + frontend build + all Node/script suites
npm run test:all                  # above + desktop Rust library tests + sync server Rust tests
npm run build:desktop             # preflight, fetch sidecars if needed, then build desktop app
npm run build:desktop -- --check  # preflight only and print the command that would run
npm run check:version             # verify version consistency across all four build manifests
```

Notes: the first Rust build resolves dependencies over the network; scripts fall back to `~/.cargo/bin/cargo` when a fresh shell has not loaded Cargo. For a focused Rust subset, run `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib <filter>`.

### Downloads and Installation

Get platform builds from **[GitHub Releases](https://github.com/zzzzes/multi-muse/releases)**:

- **macOS**: download `.dmg` or `.app.tar.gz`. Builds are not Apple-notarized; if Gatekeeper blocks the app, allow it in System Settings or run `xattr -rd com.apple.quarantine <app-path>` on the installed bundle.
- **Windows**: run the `-setup.exe` installer with bundled Mihomo, Xray, and isolated WebView2 profiles.
- **Android / iOS**: ARM64 `.apk` and unsigned `.ipa` for self-signing; can be installed alongside AgentMe.
- **Self-hosted zero-knowledge sync**: Docker image `ghcr.io/zzzzes/multi-muse-sync-server:latest` ([`sync-server/`](sync-server)) or Cloudflare Workers one-click deployment ([`sync-server-cf/`](sync-server-cf)).

### Running Alongside AgentMe

- **Independent app identity**: multi-muse v1.0.0 uses `productName` `multi-muse` and identifier `com.zzzzes.multimuse`, so it can safely coexist with a running `AgentMe.app` without overwriting its installation, data, or single-instance lock.
- **Independent data directory**: macOS `~/Library/Application Support/com.zzzzes.multimuse/`; Windows `%APPDATA%\com.zzzzes.multimuse\`; Linux `~/.local/share/com.zzzzes.multimuse/`. The old AgentMe data directory stays untouched; if you manually migrate an old `accounts.json`, change `browserBridge.port` from `17865` to `17895` (or leave it empty) so it does not collide with a running AgentMe instance.
- **Isolated local bridge port**: the default Browser Bridge port is `17895` (the previous AgentMe default was `17865`). The Chrome MV3 extension connects to `17895` by default and still supports custom ports `>= 1024` in its settings.
- **Coexistence caveats**:
  - Both apps default to the `Alt+Space` global shortcut; configure a distinct shortcut on one of them when running side by side.
  - Avoid triggering `cuedev://` / `hark-desktop://` OAuth callbacks simultaneously in both apps, since the OS keeps a single default URL scheme handler.
  - On Windows, quit the legacy AgentMe app before running the multi-muse installer/updater because both share the underlying executable name `multi-agent-account-manager.exe`.

## References & License

- **Architecture inspiration and evolution**: multi-muse's core design and architecture are inspired by and evolved from the open-source project **[Agent-Me](https://github.com/YANGXULE1412/Agent-Me)** (Apache-2.0 License). The upstream acknowledgement chain is preserved: [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager), [qybaihe/botark](https://github.com/qybaihe/botark), and [Resinat/Resin](https://github.com/Resinat/Resin).
- **Y2K theme design philosophy**: the millennium Y2K desktop theme philosophy references **[y2k-agent-themes](https://github.com/hellokaton/y2k-agent-themes)** (MIT License). All multi-muse Y2K stylesheets and 8 palettes are original pure-CSS implementations with zero external font or network dependencies.
- **License**: released under **[Apache-2.0](LICENSE)**. Third-party notices live in [`src-tauri/notices/`](src-tauri/notices).
