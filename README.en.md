<p align="center">
  <img src="website/assets/app-logo.png" width="112" height="112" alt="multi-muse app icon">
</p>

<h1 align="center">multi-muse</h1>

<p align="center"><a href="README.md">简体中文</a> | <strong>English</strong></p>

<p align="center">A cross-platform workbench for isolated multi-account AI, the Alma minimal workbench, a pluggable theme system, and security-first multi-agent collaboration.<br>
Built with Tauri 2 · native TypeScript / Vite · v2.1.0 · Apache-2.0 · repository <a href="https://github.com/zzzzes/multi-muse">zzzzes/multi-muse</a></p>

## Why multi-muse

A multi-account AI workbench should not settle for a generic flat template, nor should it trade away account isolation, agent orchestration, or security boundaries. `multi-muse` gathers isolated multi-platform accounts, a clean and restrained Alma minimal workbench with a pluggable theme system, multi-agent collaboration, and end-to-end encrypted sync into one window, with secure defaults wired into every critical path.

### Alma Minimal Workbench UI

- **Single unified collapsible sidebar**: the old multi-column skeleton is replaced by one sidebar — left-aligned vertical primary navigation rows (`Workbench / Group chats / Proxy pools / Notes`; the current section gets a soft fill that sits on the sidebar background, and the active row keeps only an unread micro-dot instead of stacking the same group unread again above the list), a list head (current section name + light count ｜ a frameless `All platforms ▾` filter trigger + a search box that expands on demand and clears its query when collapsed), a clearly layered selected state for the current conversation, and lightweight conversation rows (presence dot / quota micro-indicator / unread badge; a narrow sidebar hides secondary status decoration so the width goes to conversation names). The dropdown is anchored 10px inset on both sides of the list head and never overflows the sidebar, with arrow-key navigation and `Esc` returning focus to the trigger. Drag to resize, double-click to restore the default width, drag fully left to collapse (the collapsed sidebar is `inert`); once collapsed, the top bar embeds an expand + search + new icon cluster.
- **42px breadcrumb top bar**: a `Platform / Account` breadcrumb plus the native / web mode label and quota pill, with the built-in browser, search, Markdown export, topic history, and new-conversation actions on the right.
- **Bubble-free editor-style conversation flow**: direct and group chats share a bubble-free, editor-like layout — user turns sit on a soft paper block while AI replies land directly on the stage, so long-form reading stays unbroken.
- **Centered floating rounded composer**: a rounded input card (attachments / multimodal files / `Enter` to send) floating above the bottom of the stage, never scrolling with messages.
- **Two-pane searchable settings**: a grouped navigation pane on the left, content on the right, and instant search at the top to jump to any setting.
- **First-run 3-step onboarding and the "Back to work" stage**: with no accounts yet, a 3-step stage (add a platform account → confirm the login works → send the first message) replaces the blank state, with platform buttons reusing the quick-add entry; once accounts exist but no conversation is selected, a large `Continue where you left off: {account}` button and quick-access favorites appear, so the first launch is never confusing.

### Pluggable Theme System

- **Alma Graphite default theme + Alma Soft Dark**: `default` (Alma Graphite) is an achromatic graphite system — pure white canvas, hairline borders, and a calm floating white selected row; its dark mode pairs a deep graphite base with a light graphite accent and zero color cast. `alma-soft-dark` (Alma Soft Dark) is tuned for glare-free long-form Chinese reading: a soft `#222226` graphite dark surface instead of pure black, and a warm `#FCFBF9` paper light surface.
- **Two built-in low-saturation retro plugin examples**: `retro-platinum` (Retro Platinum) and `retro-instrument` (Retro Instrument), both built from pure CSS and `--mm-*` semantic tokens with zero external fonts or network dependencies.
- **Local hot-reloading plugins**: supports directory plugins (`<id>/manifest.json` + `theme.css`) and single-file plugins (`<id>.theme.json`) under `<dataDir>/themes/`, with one-click import, sample plugin creation, plugin deletion, and one-click restore to default; reload in Settings and changes apply instantly without restarting the app.
- **Safety and geometry guardrails**: plugin CSS passes a strict security audit (blocking `@import`, `</style`, remote `url()`, `expression()`, and other dangerous syntax, and rejecting symlinks); reassigning protected layout variables (`--mm-sidebar-w` / `--mm-topbar-h` / `--wx-rail-w` / `--wx-list-w` / `--wx-list-search-pl` / `--wx-stage-header-pl`) is rejected on both the frontend and the Rust backend while `var()` read-only references stay allowed; all theme plugin commands are restricted to the `manager` WebView, and the runtime locks the five Alma native WebView geometry redlines through `#mm-theme-geometry-guard`.
- See [`docs/theme-plugin-spec.md`](docs/theme-plugin-spec.md) for the complete directory / single-file specification, field and `--mm-*` token reference, security limits, and a copy-paste retro theme example.

### Strongly Isolated Multi-Platform Account Workbench

- **Dedicated WebView Profile isolation**: every account keeps its own session storage, cookies, and cache.
- **Low-latency Live Deck switching**: background pages stay at real viewport dimensions with live connections, so switching accounts only raises the layer and restores focus — drafts survive and generation keeps running.
- **Broad platform coverage**: Muse, Hark, Momo, Cue, Xiaodou, ChatGPT Dot, plus OpenAI-compatible APIs, local CLI agents, and custom HTTPS sites.
- **Thoughtful details**: drafts persist across restarts, quotas and reset countdowns stay visible, and one-click diagnostics copy is redacted through a strict allowlist so secrets stay out of reports.
- **Actionable issue classification with one-click recovery**: account state is classified into four actionable issues (re-login required / route unavailable / connection error / quota exhausted) instead of a blanket "login required"; the 42px top bar recovery pill and the 258px detail drawer diagnostic card offer one-click recovery actions (re-login, test route, switch route, reload, smart account switch) plus per-account web / native connection-mode switching with a one-line explainer.

### Multi-Agent Collaboration and Built-In Page Control

- **Native / web dual-mode direct chat**: each platform uses native protocol or isolated web interaction, with streaming replies, approvals, cancellation, and retries.
- **Four group-chat orchestrations**: parallel broadcast, serial cross-review, A2A relay, and commander dispatch, with built-in workflow presets such as dual-model review (two models review the same material independently, keep their disagreements, and archive the conclusion to notes in one click), plus `@` mentions, multimodal attachments, and loop protection.
- **Global Markdown notebook**: capture, save, or append AI output from anywhere. Every AI notebook action enters an approval and undo loop, and syncs across devices with encryption.
- **Built-in browser and external channels**: multi-tab embedded browser, Chrome MV3 extension bridge, and WeChat / QQ IM channels bring web automation and remote collaboration together.

### Dual-Kernel Proxy Routing and End-to-End Encrypted Sync

- **Dual-kernel proxy**: bundled Mihomo (primary) and Xray (XHTTP compatibility), per-account isolated routing, unified latency tests, and explicit errors when a pinned node is unavailable instead of silently falling back to direct.
- **Zero-knowledge sync everywhere**: local encrypted bundles, high-entropy LAN QR pairing, WebDAV, Cloudflare Workers, and a self-hosted Rust sync server, protected end to end with PBKDF2 + AES-GCM.
- **Encrypted backups and version management**: Settings provides `.maam` encrypted backup / restore and the multi-device sync migration entry, and a `Version & updates` badge surfaces the current version, update checks, and available-update notices in one place.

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
| `src/` | Native TypeScript + Vite frontend, the Alma minimal workbench shell (`src/views/almaSidebar.ts`, workbench experience module `src/views/workbenchUx.ts`), pluggable theme host and theme plugin modules, and feature panels |
| `src-tauri/src/` | Tauri 2 commands, provider protocols, session / group chat / proxy / sync / security, and theme plugin modules |
| `browser-extension/`, `browser-connector/` | Chrome MV3 extension and local relay |
| `sync-server/`, `sync-server-cf/`, `relay-worker/` | Self-hosted Rust sync server, Cloudflare Workers sync, and relay |
| `website/` | Interactive showcase site (4 built-in themes × light / dark = 8 modes with live switching, a collapsible-sidebar Alma workbench demo with row navigation plus a list-head platform dropdown and on-demand search, and a visual guide to the pluggable theme system and 5 geometry guardrails) with local assets |
| `scripts/`, `docs/`, `updates/` | Build and verification scripts, architecture / theme plugin spec and release docs, update manifest |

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
- **UI design reference**: the Alma minimal workbench (single unified collapsible sidebar, 42px breadcrumb top bar, bubble-free editor-style conversation flow, and centered floating rounded composer) takes its desktop interface design inspiration from **[yetone/alma](https://github.com/yetone/alma)**; the built-in Alma Graphite and Alma Soft Dark palettes are tuned against its `theme.go` color tables. Thank you.
- **Theme system**: the built-in Alma Graphite / Alma Soft Dark and Retro Platinum / Retro Instrument themes (4 in total) are original pure-CSS implementations following the `--mm-*` semantic token contract and the five Alma native WebView geometry redlines, with zero external fonts or network dependencies. See [`docs/theme-plugin-spec.md`](docs/theme-plugin-spec.md) for the theme plugin specification.
- **License**: released under **[Apache-2.0](LICENSE)**. Third-party notices live in [`src-tauri/notices/`](src-tauri/notices).
