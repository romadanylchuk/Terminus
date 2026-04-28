# Idea: Electron Shell & Packaging
_Created: 2026-04-18_
_Slug: electron-shell-packaging_

## Description
The Electron wrapper itself plus distribution. Owns main-window lifecycle, tray
integration, installer, auto-update, and platform-specific packaging. Acts as
the host for the renderer and the main process that runs node-pty.

**Decided stack (2026-04-20):** electron-builder + electron-updater + GitHub
Releases feed + frameless custom titlebar + opt-in local log export (no
third-party crash reporting). Unsigned at MVP with pre-public-release signing
revisit rule. `BrowserWindow` = `contextIsolation: true`, `sandbox: true`,
`nodeIntegration: false`; `contextBridge` from day one. Single stable update
channel for v1; beta = trigger-gated upgrade path. Min Windows = 10.0.17763
(1809+); winpty explicitly disabled. Hosts `mainErrorHandler.ts` + the 5-step
prod orderly-shutdown sequence + the `STORAGE_CORRUPTED` startup modal + the
Tier 3 OS-notification emission surface.

## Decision
_Decided: 2026-04-20_

### What Was Decided

The Electron shell and packaging layer locks as a single bundled record spanning three interlocking surfaces: (A) **core 6 shell-architecture choices**, (B) **mirror-note responsibilities absorbed from downstream explores**, and (C) **day-one requirements promoted from gotchas**. Re-opening any item forces a re-review of the set because the error-path/lifecycle/security commitments in (B) compose specifically with the installer/chrome/update choices in (A).

#### (A) Core 6 shell-architecture decisions

1. **Packaging toolchain — `electron-builder` + `electron-updater`.** Mature native-module ASAR-unpack story for `node-pty` (and any future `better-sqlite3`); first-party pairing with electron-updater; canonical default for the tray + autostart + auto-update shape.

2. **Code signing — unsigned at MVP; pre-public-release revisit rule.** Current audience is "me + 2-3 people who click through SmartScreen." Detailed revisit rule captured in `project-context.md` Deferred Decisions. Quarterly-or-slower cadence and <500 downloads/release are viable unsigned; crossing either forces EV certificate budget (~$300-500/yr + hardware token). OV cert explicitly **not** a useful middle option for Electron auto-update — Microsoft tracks publisher reputation separately from signature validity.

3. **Auto-update host — GitHub Releases.** Free, public-repo trajectory, natively supported by electron-updater. Swap to R2/S3/Backblaze is a single config change if the repo ever goes private; not an architectural concern now.

4. **Portable scope — code portability only.** Standard installer, standard `userData` paths (`%APPDATA%` on Windows, equivalent on future platforms). "Portable-from-day-one" = cross-platform source, not a USB-portable single `.exe`. No exotic self-containment.

5. **Window chrome — frameless custom titlebar.** Dark theme + owned chrome is part of product identity. Accept drag-region (`-webkit-app-region: drag`), Windows 11 snap-layout (`WS_THICKFRAME` / `SetWindowLong` workaround), and multi-monitor DPI (`display-metrics-changed` handler) costs explicitly — each promoted to day-one requirements below.

6. **Crash reporting — opt-in local log export, no third-party.** File paths, folder names, and terminal commands in crash context are privacy-sensitive; Sentry ruled out. Extends the structured-logging mandate from `status-detection` (winston + rotation) with a tray-menu + Settings "Export debug log" action that reveals or clipboards the log-file path.

#### (B) Mirror-note responsibilities (absorbed lifecycle/error/security contracts)

- **Electron security posture — `BrowserWindow` webPreferences = `{ contextIsolation: true, sandbox: true, nodeIntegration: false }`; preload uses `contextBridge` from day one.** Closes the `security-posture` coupled decision (three-way with `ipc-architecture`, `input-focus-management`) per ipc-architecture 2026-04-19 explore. Going `sandbox: false → true` later is painful; the reverse is easy. Start strict. Sandboxed preload uses the sandbox-compatible pattern (no `require('electron')`).

- **`mainErrorHandler.ts` registered once BEFORE `whenReady`.** Single module catches both `process.on('uncaughtException')` and `process.on('unhandledRejection')`. Three-mode gated via existing `isDev` (electron-vite env injection, from `build-toolchain`) + `isE2E` (`process.env.TERMINUS_E2E === '1'`, from `e2e-testing`) flags:
  - **Prod** → orderly shutdown sequence (below) + user-facing Relaunch/Quit dialog
  - **Dev** → log + rethrow; surfaces in dev-tools console
  - **E2E** → force log + rethrow; no dialog Playwright cannot dismiss; test fails loudly

- **Prod 5-step orderly-shutdown sequence:**
  1. `killAllSessions(3000)` — tree-kill path from `pty-session-manager` with 3s timeout. MUST-RESOLVE-NOT-REJECT on timeout (v1 API lock from pty-session-manager's mirror-note).
  2. `Store.flush()` — persist pending durable writes via the Store facade.
  3. Tray cleanup — destroy tray icon explicitly (tray lingers on Windows without this).
  4. Dialog: _"Terminus hit an unexpected error. Relaunch?"_ — Relaunch / Quit.
  5. On Relaunch: `app.relaunch()` + `app.exit(1)`. On Quit: `app.exit(1)`. Regardless of step-1 completion status.

- **`STORAGE_CORRUPTED` startup modal** — carve-out #1 of `ipc-architecture`'s warn-don't-block invariant. Sequence:
  1. Main validates `sessions.json` / `settings.json` via `persistence-layer`'s per-file recovery policy BEFORE `whenReady`.
  2. If quarantine + recovery occurred, persistence-layer surfaces the fact via an in-process startup-result channel (not IPC).
  3. This node reads that result and, if non-clean, **blocks `whenReady` completion** and shows a startup modal: _"Terminus recovered from a backup. Some recent changes may have been lost."_ with Confirm-to-continue.
  4. After user acknowledgement, normal renderer boot proceeds.

- **Tray cleanup unified across quit paths.** Tray-icon destroy is an explicit step in both the normal user-quit path (from tray menu) AND the crash-shutdown sequence — not just the crash path. Matches "full quit from tray → PTY processes die with the app" from project-context.

- **OS notification emission surface for Tier 3 waiting-escalation** (consumer: `session-overview-bar`). Responsibilities: (a) permission-flow handling (Windows 10/11 toasts typically work without explicit permission but code must not assume universally), (b) click-routing with session-id payload in notification metadata so clicks focus the specific session tile (not just the main window), (c) honour `overview.tier3NotificationsEnabled` in `settings.json` at fire-time — default `false`, opt-in only. overview-bar owns the escalation logic and setting field; shell owns the emission mechanism.

- **`minimumSystemVersion: "10.0.17763"`** — Windows 10 1809+, ConPTY floor from `pty-session-manager`. winpty explicitly disabled as a **conscious decision** (not a default omission), documented in the `node-pty` config with build-number reference. Supporting older Windows would force a second PTY backend with different Ctrl+C semantics, resize behaviour, and colour handling. Covers ~98% of active Win10/11 installs; Win7/8/8.1 are EOL and out of scope.

- **`powerMonitor` API wiring preserved.** Not a new dependency (part of Electron's main API surface), but a documented consumer relationship: `status-detection` hooks `powerMonitor.on('suspend', …)` / `powerMonitor.on('resume', …)` for timer robustness. If shell-side refactors ever change main-process module wiring, powerMonitor usage must be preserved.

#### (C) Day-one requirements (promoted from gotchas)

- **Windows 11 snap-layout compatibility** — correct `-webkit-app-region` coverage plus the `WS_THICKFRAME` / `SetWindowLong` workaround (or equivalent like `electron-acrylic-window`). Known pain point; budget explicit dev time.
- **Multi-monitor per-monitor DPI awareness** — manifest declaration + `display-metrics-changed` handler + re-compute drag-region coords on monitor switch. Frameless windows have well-documented DPI-change bugs when moving between monitors.
- **"Export debug log" action** — tray-menu entry + Settings entry that reveals the winston log-file path (Explorer reveal) or copies it to clipboard. Sufficient for GitHub-issue workflow at current audience size.

#### (D) Update channel design

**Single stable channel for v1.** Beta channel is a **named upgrade path** with an explicit activation trigger: a real request for pre-release access from an external contributor (not speculative). Until then, electron-updater is configured against a single feed — no `channel` parameter plumbing, no UX surface for channel selection.

### Alternatives Considered

| Option | Why not chosen |
|--------|---------------|
| `electron-forge` (Squirrel.Windows) | More modern plugin architecture but less installer flexibility and no first-party pairing with electron-updater. For tray + autostart + auto-update + native-module ASAR-unpack, electron-builder is the better-trod path. |
| EV / OV certificate at MVP | Audience is "me + 2-3 people"; SmartScreen warning is acceptable friction. Buying signing before needing it pays money for zero adoption benefit. Revisit rule covers the real transition. |
| S3 / R2 / self-hosted update feed | Works fine but GitHub Releases is $0 and already where the source will live. Swap is a single config change — not architectural. |
| True USB-portable `.exe` with override'd `userData` | Defeats tray + autostart + auto-update; requires `app.setPath('userData', …)` override that complicates persistence-layer. No user demand. |
| Standard window frame | Cheaper (no snap/drag/DPI costs) but sacrifices dark-theme identity. Chrome is part of the product's feel — the frameless cost is paid deliberately. |
| Sentry / bring-your-own crash reporting | PTY command history, folder names, CLI arguments would cross a network boundary to a third party. Privacy posture rejects it. Named upgrade path if audience ever reaches a size where per-report triage is the bottleneck. |
| `sandbox: false` at MVP, tighten later | Going `sandbox: false → true` is painful (preload APIs change, IPC surface shifts); reverse is easy. Start strict; loosen on a concrete blocker, not speculatively. |
| Stable + beta channels from v1 | Premature — no external contributors yet asking for pre-release cuts. Plumbing both channels before need = infrastructure without users. Trigger-gated upgrade path preserves the option. |
| Support Windows < 1809 (winpty fallback) | Second PTY backend with different Ctrl+C / resize / colour semantics. Doubles test surface, breaks the "one ConPTY story" invariant from pty-session-manager. Win10 pre-1809 is <2% of active installs and Win7/8/8.1 are EOL. |

### Rationale

This bundle is the **host surface** for almost every other locked node. The items interlock:

- **Packaging (1) + update host (3)** pin the release topology. electron-builder's `files` config consumes `build-toolchain`'s `out/` layout; electron-updater's feed shape is what GitHub Releases naturally produces. Picking different tools here would force reconsidering the build-toolchain consumer contract.
- **Frameless chrome (5) + day-one snap/DPI requirements (C)** are inseparable. Going frameless without budget for the workarounds ships a visibly broken window. Going framed would skip the cost but also skip the identity.
- **Sandbox posture (B)** is load-bearing for ipc-architecture's channel design — the three-way `security-posture` coupled decision resolves here because sandbox: true affects preload APIs, IPC registration, and accelerator mechanism simultaneously.
- **5-step shutdown (B)** composes specifically with tray (4-5) and killAllSessions (pty-session-manager's MUST-RESOLVE-NOT-REJECT lock) — breaking it up risks tray leak, pending writes lost, or deadlock on hung PTY.
- **STORAGE_CORRUPTED modal (B)** is the one architectural carve-out from warn-don't-block; it has to sit at the shell's whenReady gate or it cannot block app boot. No other node can own this.
- **Signing deferral (2)** is only safe because of the explicit revisit rule + CI activation gate before public release. The deferral is a commitment structure, not speculation.
- **Update channel (D)** single-stable v1 composes with unsigned + limited-audience posture. Plumbing a beta channel before external contributors exist is infrastructure without users.

Upgrade paths are named, not hidden: signing (triggered by cadence × downloads reputation math), beta channel (triggered by real external request), tray Recent submenu (triggered by repeated "faster way to start from tray" signals), Sentry (triggered by audience-size triage need). Each trigger is concrete; none is speculative.

### Implications

**Enables (`blocks` nodes can proceed from this side):**
- `ipc-architecture` — sandbox/contextIsolation/preload shape lock closes the `security-posture` coupled decision
- `persistence-layer` — `userData` path choice (standard AppData) + `asarUnpack` config for native modules (`node-pty`) originate here
- `pty-session-manager` — tray-quit lifecycle hooks (`before-quit`, `window-all-closed`), `killAllSessions(3000)` callback contract, `minimumSystemVersion` Win10 1809+ floor all land here
- `input-focus-management` — global accelerator mechanism (`before-input-event` hook, `globalShortcut` explicitly NOT used, menu-bar accelerators explicitly NOT used) established

**Cross-node dependencies this node now hosts:**
- OS `Notification` emission for `session-overview-bar` Tier 3 escalation
- `powerMonitor` suspend/resume events consumed by `status-detection`
- `mainErrorHandler.ts` three-mode gating (prod / dev / E2E) coordinated with `e2e-testing`'s `TERMINUS_E2E` umbrella
- Tray Recent submenu v0.2 upgrade path for `new-session-dialog`

**Release gate (owned elsewhere, referenced here):**
- GitHub Actions CI activation **before** tagging first public GitHub release — owner: `e2e-testing`. Must pass before release tag, not after. Tied to signing-revisit timeline.

**Revisit triggers (none speculative):**
- Signing posture → cadence × per-release downloads crossing SmartScreen per-hash reputation threshold (rough rule: monthly+ cadence OR >500 downloads/release)
- Beta channel → real external-contributor request for pre-release access
- Sentry / 3rd-party crash reporting → audience-size where per-report triage is the bottleneck
- Tray Recent submenu → repeated user requests for "faster way to start from tray" or telemetry showing tray-click → dialog-close-without-action patterns
- R2/S3 update feed swap → repo going private, or GitHub free-tier limits crossed

## Priority
blocking

## Maturity
ready

## Notes
**Windows (MVP)**
- Installer: electron-builder → `.exe` installer or portable `.exe`
- Auto-update: electron-updater, for future versions
- System tray: app lives in tray on window close; PTY keeps running (already
  locked in project-context)
- Full quit from tray: PTY processes die with the app
- Custom titlebar for dark-theme integration
- Optional autostart on Windows login

**Cross-platform (future)**
- macOS: `.dmg`; node-pty works natively
- Linux: `.AppImage` or `.deb`; especially useful for SSH/server setups
- Core code (React + xterm.js + node-pty) unchanged between platforms
- Platform-specific: only packaging config and system config paths
- Rule: portable-from-day-one; every platform-specific line has a comment
  explaining the intent

**Open questions** _(all resolved — see Exploration Outcomes + Decision sections below)_
- ~~Code signing strategy (and cost) for Windows installer~~ → deferred with explicit revisit rule (/architector:explore 2026-04-18)
- ~~Update channel design — single stable, or stable + beta?~~ → single stable for v1; beta channel = named upgrade path with activation trigger = real external-contributor request for pre-release access, not speculative (/architector:decide 2026-04-20)
- ~~Crash reporting — Sentry / bring-your-own / none?~~ → opt-in local log export, no third party (/architector:explore 2026-04-18)

**Build toolchain note**
- This node does NOT own TypeScript / Vite / ESLint / Vitest configuration. Those live in the separate `build-toolchain` node (created 2026-04-18). electron-shell-packaging consumes the build output; build-toolchain produces it.

---

**Mirror-notes from input-focus-management 2026-04-19 explore**

The input-focus-management explore confirmed `webContents.on('before-input-event', ...)` as the main-process hotkey-dispatch site. **No new Electron API surface required** — `before-input-event` is already in use for Ctrl+V → `terminal.paste()` routing (locked in terminal-rendering). The hotkey registry adds ~14 keys routed through the same hook; nothing changes about the packaging layer.

Global accelerators (`globalShortcut.register`) explicitly **NOT used**: they capture keys system-wide even when Terminus is unfocused, which is almost never the right behaviour for in-app hotkeys. Reserved as a named upgrade path if a "raise Terminus from anywhere" system-wide shortcut ever ships.

Menu-bar accelerators explicitly **NOT used**: the frameless custom titlebar locked in this node has no visible menu bar, so accelerator-only menu items would become invisible magic. Context menus (right-click on pane / tile / sidebar row) are the correct discoverability surface. No menu-role accelerator registration at the shell level.

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

**Named v0.2 upgrade path: tray "Recent" submenu.**

- Intent: tray context menu (currently: "Show Terminus", "Quit") gains a "Recent" submenu showing top-10 MRU paths (same list as new-session-dialog's in-dialog and toolbar Recent dropdowns). Clicking a recent path opens the app window with new-session-dialog prefilled on that path.
- **NOT in MVP.** Trigger for activation: tray discoverability becomes a real friction point (observable as repeated user requests for "faster way to start from tray" or telemetry showing tray-click → dialog-close-without-action patterns).
- Shared backing: `store.sessions.getRecentPaths(10)` already exists for the MVP dropdowns; tray submenu would be a third projection of the same function. No new persistence field; no architecture shift required for v0.2 activation.
- Implementation location when activated: tray-menu construction in the main process (already hosts the tray), composing over the existing multiplexed IPC contract to signal dialog prefill on the chosen path.

No MVP action here beyond retaining the closure note so the question doesn't get reopened without context.

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_Main-process startup + shutdown sequences land additional responsibilities here. No new Electron API surface beyond what's already in use._

- **`mainErrorHandler.ts` registered once BEFORE `whenReady`.** Single module catches both `process.on('uncaughtException')` and `process.on('unhandledRejection')`. Three-mode gated via existing `isDev` + `isE2E` flags (see e2e-testing mirror-note on this node for the `isE2E` gating pattern; `isDev` is from electron-vite's standard env injection):
  - **Prod** → orderly shutdown (see sequence below) with user-facing Relaunch/Quit dialog.
  - **Dev (`isDev`)** → log + rethrow. Error surfaces in dev-tools console immediately.
  - **E2E (`isE2E`)** → force log + rethrow. No dialog Playwright cannot dismiss; test fails loudly.

- **Prod orderly-shutdown sequence** (5 steps):
  1. `killAllSessions(3000)` — existing tree-kill path from pty-session-manager with 3s timeout. Must resolve (not reject) on timeout per the contract lock in pty-session-manager's mirror-note.
  2. `Store.flush()` — persist pending durable writes via Store facade.
  3. Tray cleanup — destroy tray icon explicitly (tray lingers on Windows without this).
  4. Dialog: _"Terminus hit an unexpected error. Relaunch?"_ — `Relaunch` / `Quit` buttons.
  5. On Relaunch: `app.relaunch()` + `app.exit(1)`. On Quit: `app.exit(1)`. Regardless of `killAllSessions` completion status.

- **Startup modal for `STORAGE_CORRUPTED` recovery** — carve-out #1 of ipc-architecture's warn-don't-block invariant. Launch sequence:
  1. Main validates `sessions.json` / `settings.json` via persistence-layer's per-file recovery policy BEFORE `whenReady`.
  2. If quarantine + recovery occurred, persistence-layer surfaces the fact via a startup-result channel (in-process, not IPC).
  3. This node's launch sequence reads that result and, if non-clean, blocks `whenReady` completion and shows a startup modal: _"Terminus recovered from a backup. Some recent changes may have been lost."_ with Confirm-to-continue.
  4. After user acknowledgement, normal renderer boot proceeds.

- **Tray cleanup step is also required for normal user-quit path** (from tray menu) — not just crash-shutdown. Adding the explicit step here so both paths consistently destroy the tray icon. Matches the "full quit from tray → PTY processes die with the app" behaviour locked in project-context.

- **No new Electron API surface beyond existing use.** `process.on` / `app.exit` / `app.relaunch` / `dialog.showMessageBox` are all already in use or trivially available. `mainErrorHandler.ts` is a new file but not a new capability.

**Surface rules: see ipc-architecture's consumption matrix.** This node is a consumer of STORAGE_CORRUPTED (startup modal) and an orchestrator of the error-path shutdown sequence.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **electron-builder vs electron-forge** — Both ship a working Windows installer.
  _Context: electron-builder (NSIS under the hood) is the long-standing default; maximum install customisation, per-machine/per-user toggle, MSI target option. electron-forge (Squirrel.Windows) is more modern, plugin-based, better DX but less installer flexibility. For this app (tray, autostart, auto-update), either works; electron-builder is the safer default given auto-update via electron-updater is a first-party combo._

- **Windows code signing strategy** — The single biggest install-adoption cliff.
  _Context: Unsigned → SmartScreen warns "unrecognised app", many users abandon install. EV cert: ~$300-500/yr, SmartScreen trust is immediate. OV cert: cheaper (~$80-200/yr) but requires SmartScreen reputation build-up (hundreds of downloads before warning goes away). Options: (a) budget for EV, (b) accept OV+reputation-build friction, (c) ship unsigned (fine for personal use, brutal for public release). Decide **before** first public build — re-signing a binary that already has reputation == starting over._

- **Auto-update host** — electron-updater requires a feed.
  _Context: Options: (a) GitHub Releases (free, easy, public repo only for free tier), (b) S3/R2/Backblaze (paid, private, trivial), (c) self-hosted update server (e.g. nuts, hazel). For a single-user dev tool, GitHub Releases is fine. If the source stays private, S3 is $0.50/mo territory._

- **Native module rebuild** — `node-pty` and possibly `better-sqlite3` are native modules.
  _Context: Must be rebuilt against Electron's Node ABI, not the system's. `electron-rebuild` or `@electron/rebuild` automates. Also: ASAR-unpack native modules (`asarUnpack: ['**/node_modules/node-pty/**']` in electron-builder config), otherwise they fail to load at runtime. This bites everyone once._

- **Portable `.exe` data location** — Where does `userData` resolve to when running as portable?
  _Context: Default `app.getPath('userData')` still points to `%APPDATA%`, even for portable builds. That defeats "portable" meaning (stick on USB, runs self-contained). If you want true portable: override `app.setPath('userData', path.join(path.dirname(app.getPath('exe')), 'data'))`. Often easier to just ship installer-only for MVP._

- **Single-instance lock** — Double-click icon twice: second launch should focus existing, not spawn second process.
  _Context: `app.requestSingleInstanceLock()` + `second-instance` event. Easy to forget. Tray apps especially need this — users double-click the shortcut when they don't see a window, expect existing instance to foreground._

- **Custom titlebar + Windows snap/maximize** — Frameless window for theme integration.
  _Context: Frameless (`frame: false`) means you implement drag regions (`-webkit-app-region: drag` CSS), maximize button, snap layouts (Windows 11). Windows snap-assist works if the window reports itself correctly; quirks on multi-monitor DPI. Alternative: keep frame but style the menu bar — less slick, no quirks. Pick based on how much your identity depends on the chrome._

- **Tray behaviour on first close** — User clicks X, window disappears, app is "still running" — is that discoverable?
  _Context: First-time-only balloon toast ("Terminus is still running in the tray") is standard. Store "shown this tip" flag in persistence. Without it, users assume quit and get confused when their PTY sessions keep burning tokens in the background._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Electron version upgrade cadence** — Security advisories (Chromium bugs, Electron-specific auth bypasses) arrive ~monthly. Commit to a rebuild rhythm, not "upgrade when we notice."

- **Licence & legal** — Electron bundles Chromium (permissive), node-pty (MIT), xterm.js (MIT), etc. An OSS licences screen or `LICENSES.txt` in the installer is good hygiene, not optional if distributed publicly.

### Gotchas
Common mistakes or misconceptions in this area:

- **SmartScreen-killing first launch** — Shipping an unsigned installer and expecting public downloads works about as well as shipping without installer at all. Plan signing before shipping.

- **Autostart on Windows** — Electron's `app.setLoginItemSettings` writes to `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. Works fine, but interacts oddly with portable builds and may need explicit path quoting.

- **Tray icon size** — Windows expects 16×16 or 32×32 ICO; scaling a PNG at runtime looks crunchy at 100% DPI and terrible at 200%. Ship a multi-resolution ICO.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. electron-builder or electron-forge?
2. Code signing posture for public release (EV / OV / unsigned / "personal-only")?
3. Auto-update host (GitHub Releases / S3 / self-hosted)?
4. Portable `.exe` in scope or installer-only?
5. Frameless custom titlebar or standard frame?
6. Crash reporting on/off and what provider?

## Exploration Outcomes
_Captured: 2026-04-18 via /architector:explore_

### Decisions reached (strong direction — formal lock pending /architector:decide)

| # | Area | Decision | Rationale |
|---|---|---|---|
| 1 | Packaging toolchain | **electron-builder** + **electron-updater** | Native-module ASAR-unpack story is mature for node-pty / better-sqlite3; first-party pairing with electron-updater; long-standing default for exactly this tray + autostart + auto-update shape |
| 2 | Code signing | **Unsigned initially, flagged to revisit before first public GitHub release** | Audience is "just me + 2-3 people who click through SmartScreen" at v1. Detailed revisit rule captured in project-context.md Deferred Decisions |
| 3 | Auto-update host | **GitHub Releases** | Free, public repo trajectory, natively supported by electron-updater. Swap to R2/S3 is a single config change if repo ever goes private — not an architectural concern now |
| 4 | Portable scope | **Code portability only** — standard installer, standard `userData` paths (AppData / Program Files) | "Portable-from-day-one" rule means cross-platform source, not a USB-portable single `.exe`. No exotic self-containment |
| 5 | Window chrome | **Frameless custom titlebar** | Dark theme + owned chrome is part of product identity. Accept drag-region / snap-layout / multi-monitor-DPI cost explicitly |
| 6 | Crash reporting | **Opt-in local log export, no third-party** | File paths, folder names, and terminal commands in crash context are privacy-sensitive; Sentry ruled out. Extends structured-logging already mandated in `status-detection` (winston + rotation) with an "Export debug log" action |

### Explicit requirements (day-one, not "figure it out later")

- **Windows 11 snap-layout compatibility** — correct `-webkit-app-region` coverage + the `WS_THICKFRAME` / `SetWindowLong` workaround (or `electron-acrylic-window` / equivalent). Known pain point; budget explicit dev time.
- **Multi-monitor DPI** — per-monitor DPI awareness in manifest, `display-metrics-changed` handler, re-compute drag-region coords on monitor switch. Frameless windows have well-documented DPI-change bugs when moving between monitors.
- **"Export debug log" action** — tray-menu entry and Settings entry that reveals the winston log file path (Explorer reveal) or copies it to clipboard. Sufficient for GitHub-issue workflow at current audience size. Owner of log file itself: `status-detection` (logging mandate) and ultimately userData path config here.

### Implementation checklist (promoted from triage gotchas/hidden concerns — not architectural decisions, just "must not forget")

- **[Release gate — before tagging first public GitHub release]** Activate GitHub Actions CI. Owner: `e2e-testing` node. Minimum matrix: `windows-latest`. This gate must pass before the release tag is created — not after.
- Single-instance lock — `app.requestSingleInstanceLock()` + `second-instance` event (tray apps especially need this)
- Tray first-close toast — "Terminus is still running in the tray" balloon, gated on a "shown this tip" flag in persistence
- Multi-resolution ICO tray icon (16×16, 32×32 at minimum; 48×48 for high-DPI)
- `@electron/rebuild` in `postinstall` and CI pipeline (node-pty and better-sqlite3 need it)
- `asarUnpack` config for native modules (`node_modules/node-pty/**`, `node_modules/better-sqlite3/**` if chosen)
- `LICENSES.txt` in installer (Electron / Chromium / node-pty / xterm.js attributions)
- Electron version upgrade cadence — monthly security-advisory review, not ad-hoc
- Autostart on Windows login — `app.setLoginItemSettings` with explicit path quoting; document interaction with installer's install-for-current-user vs install-for-all-users
- **OS notification surface (Tier 3 waiting escalation)** _(added 2026-04-19 round 2, cross-node from session-overview-bar)_ — Shell node hosts Electron's `Notification` API usage for `session-overview-bar`'s Tier 3 (5min+) waiting escalation. Responsibilities: (a) permission-flow handling if/when required by target OS version (Windows 10/11 toast notifications work without explicit permission on most configs, but the code path must not assume that universally), (b) click-routing — clicking the notification must focus the specific session tile, not just the main window (requires session-id payload in notification metadata), (c) honour `overview.tier3NotificationsEnabled` in `settings.json` at fire-time — default `false`, **opt-in only**; OS notifications from a dev tool do not fire by default. session-overview-bar owns the escalation logic and the setting field; shell owns the emission mechanism.
- **Minimum Windows version = Win10 1809+** _(added 2026-04-19, cross-node from pty-session-manager)_ — Set `minimumSystemVersion: "10.0.17763"` in electron-builder config. Driven by `node-pty` ConPTY minimum (Win10 1809+); supporting older Windows would force winpty fallback, which introduces a second PTY backend with different Ctrl+C semantics, resize behaviour, and colour handling — rejected. Document the winpty-off choice as a **conscious decision** (not a default omission) in the `node-pty` config with the build-number reference. Covers ~98% of active Win10/11 installs; Win7/8/8.1 are EOL and out of scope for the developer-tooling audience this product targets. `e2e-testing`'s `windows-latest` runner (Win Server 2022) is above this floor — no matrix expansion needed.
- **`powerMonitor` main-process API surface** _(added 2026-04-19, cross-node from status-detection)_ — Status-detection consumes Electron's `powerMonitor` module for suspend/wake timer robustness: `powerMonitor.on('suspend', …)` pauses idle timers; `powerMonitor.on('resume', …)` resets them to "no time passed during sleep." Not a packaging concern and not a new dependency (part of Electron's main API surface), but the dependency chain is worth documenting: status-detection is a consumer; electron-shell provides the runtime that hosts the API. If shell-side refactors ever change the main-process module wiring, `powerMonitor` usage by status-detection must be preserved.

## Connections
_Mapped: 2026-04-18 via /architector:map; new connection to build-toolchain added 2026-04-18 via /architector:explore — formal re-map recommended_

**Blocks** (depends on this):
- `ipc-architecture` — security posture (`contextIsolation`, `sandbox`, preload shape) decided here constrains IPC contract
- `persistence-layer` — `app.getPath('userData')` choice, native-module ASAR-unpack config, and `electron-rebuild` pipeline all originate here
- `pty-session-manager` — tray/quit lifecycle hooks (`before-quit`, `window-all-closed`) shape PTY teardown order
- `input-focus-management` — global accelerator APIs (`globalShortcut`, menu accelerators, `before-input-event`) are exposed by the shell

**Shared concerns**:
- `persistence-layer` — storage location and native-module packaging (better-sqlite3 ABI rebuild) cut across both
- `input-focus-management` — "global vs window accelerator" decision lives between these two nodes

**Coupled decisions**:
- `security-posture` (with `ipc-architecture`, `input-focus-management`) — `sandbox: true` choice affects preload APIs, IPC channel shape, and accelerator registration mechanism

**Consumes build output from** (added 2026-04-18):
- `build-toolchain` — dependency: main bundle, preload bundle, renderer dist are the input to electron-builder's `files` config

## History
- 2026-04-26 /architector:decide — promoted `decided` → `ready`. All sub-decisions resolved, no unresolved open questions, all implications propagated to connected nodes (ipc-architecture, persistence-layer, pty-session-manager, input-focus-management, e2e-testing, session-overview-bar, status-detection). Status promotion only — no substance change. Triggered by /architector:finalize gate-check requiring all blocking nodes at `ready`.
- 2026-04-18 /architector:new — captured with Windows-first / portable-day-one rule
- 2026-04-18 /architector:explore — locked electron-builder + electron-updater + GitHub Releases + frameless custom titlebar + opt-in local log export (no third-party crash reporting, privacy rationale); signing deferred with pre-public-release revisit rule added to project-context.md; Win11 snap-layout and multi-monitor DPI promoted to explicit day-one requirements; scope-break surfaced new `build-toolchain` node (TS/Vite/ESLint/Vitest not in shell-packaging's scope); maturity → explored; ready for /architector:decide
- 2026-04-20 /architector:decide — bundled lock of 15 items across three surfaces: (A) core 6 shell-architecture choices (electron-builder + electron-updater, unsigned-at-MVP with revisit rule, GitHub Releases feed, code-portability-only installer, frameless custom titlebar, opt-in local log export); (B) 7 mirror-note responsibilities absorbed from downstream explores (sandbox: true + contextIsolation + contextBridge closing the security-posture coupled decision; mainErrorHandler.ts three-mode gated before whenReady with 5-step prod orderly-shutdown; STORAGE_CORRUPTED pre-whenReady startup modal as warn-don't-block carve-out #1; unified tray-cleanup across normal+crash paths; Tier 3 OS-notification emission surface for session-overview-bar; minimumSystemVersion 10.0.17763 with winpty explicitly disabled; powerMonitor wiring preserved for status-detection); (C) 3 day-one requirements (Win11 snap-layout WS_THICKFRAME workaround, per-monitor DPI awareness with display-metrics-changed handler, Export debug log tray+Settings action); plus update-channel resolution (single stable for v1; beta = trigger-gated upgrade path on real external-contributor request). Bundled because the error-path/lifecycle/security contracts in (B) compose specifically with the installer/chrome/update choices in (A) — re-opening any item forces re-review of the set. All upgrade paths trigger-gated on concrete signals (signing on cadence × downloads reputation math; beta on external request; Sentry on audience-size triage need; tray Recent submenu on repeated tray-discoverability reports; R2/S3 on repo-private or free-tier-limits); none speculative. Coupled decision security-posture CLOSED by sandbox: true lock. Only remaining release-gate owned elsewhere: GitHub Actions CI activation before first public release tag (owner: e2e-testing). Maturity explored → decided.
