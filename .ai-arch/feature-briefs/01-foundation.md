# Feature Brief: Foundation
_Stage: 01_
_Created: 2026-04-24 via /architector:finalize_
_Arch nodes covered: build-toolchain, electron-shell-packaging, persistence-layer, ipc-architecture_

## Goal
Stand up the load-bearing foundation every other feature consumes: a working Electron shell with a strict security posture, a reproducible TypeScript build pipeline, a durable on-disk store, and a typed IPC contract with a single central error-handling surface. After this stage the app opens an empty window, lets the main process read/write two validated JSON files, exposes `contextBridge`-gated IPC to the sandboxed renderer, and crashes loudly-but-orderly. No user-visible features yet — the scaffolding other stages slot into.

## Context
- Windows-first MVP; portable from day one (no platform-specific code without a comment).
- Single local user, tray-backed; window-close → tray, full-quit-from-tray → PTYs die.
- No detached PTY survival, no multi-window, no remote, no multi-user (decided — see `project-context.md`).
- Every downstream stage assumes the decisions below are stable.

## What Needs to Be Built

**Build & dev toolchain (`build-toolchain`)**
- `electron-vite` meta-framework scaffolds main/preload/renderer bundling with HMR; `out/main`, `out/preload`, `out/renderer` feed electron-builder's `files` config directly.
- TypeScript **project references** (electron-vite default): main+preload target Node, renderer targets DOM. `shared/` folder added to both tsconfigs' path aliases as `@shared/*`. `shared/` is a plain folder, NOT an npm workspace package.
- ESLint `@typescript-eslint/recommended-type-checked` + `eslint-plugin-import` (grouping: builtin → third-party → `@shared/` → relative) + `no-restricted-imports` enforcing main↔renderer boundary + `eslint-plugin-react-hooks` (renderer only, activates when React lands). `strict-type-checked` is a named upgrade path, not active.
- Vitest per-context: renderer uses jsdom; main (PTY lifecycle) uses **strategy (b)** — spawn cheap deterministic real command (`cmd /c echo hi`) for spawn/write/kill/exit/resize tests; status-detector uses **byte-fixtures-in-code** (captured ANSI as `Uint8Array` literals in `.ts` test files). Strategy (c) checked-in fake-shell binary is named upgrade path for detector.
- **Husky + lint-staged pre-commit only:** `tsc --noEmit`, ESLint on staged, Vitest on affected. GitHub Actions is NOT activated in this stage — owned by Stage 06 release-gate list.
- Runtime deps added now (all pure-JS, no native build surface): `tree-kill` (main), `ansi-parser` ~15KB (main), `focus-trap` ~8KB (renderer). Upgrade paths named but NOT installed: Windows Job Objects, `string-argv`, `fuse.js`, `tinykeys`, headless `xterm.js` in main, `react-error-boundary`.

**Electron shell & packaging (`electron-shell-packaging`)**
- `electron-builder` + `electron-updater` + GitHub Releases feed.
- Unsigned at MVP. Revisit rule in `project-context.md` Deferred Decisions (EV cert ~$300-500/yr + hardware token when cadence × per-release downloads crosses SmartScreen reputation threshold). OV cert explicitly NOT a useful middle option.
- **`BrowserWindow` webPreferences = `{ contextIsolation: true, sandbox: true, nodeIntegration: false }`** with `contextBridge` from day one; sandbox-safe preload pattern (no `require('electron')`). Going sandbox:true → false later is easy; reverse is painful.
- **Frameless custom titlebar** — accept Windows 11 snap-layout (`WS_THICKFRAME` / `SetWindowLong` workaround), `-webkit-app-region: drag` coverage, multi-monitor DPI (`display-metrics-changed` handler) as day-one requirements.
- **`minimumSystemVersion: "10.0.17763"`** (Win10 1809+, ConPTY floor); winpty explicitly disabled in node-pty config with inline comment documenting the conscious decision.
- **Tray icon** present day one; tray-quit is distinct lifecycle from window-close. Tray-destroy is an explicit step in BOTH normal user-quit AND crash-shutdown paths.
- **Crash reporting = opt-in local log export** (winston + rotation, from status-detection-owned logging mandate). Tray-menu + Settings "Export debug log" action reveals/clipboards the log-file path. No Sentry/third-party.
- **Update channel: single stable for v1.** Beta channel is a named upgrade path, trigger = real external-contributor pre-release request.

**Persistence layer (`persistence-layer`)**
- **JSON via `write-file-atomic`** (tmp → fsync → rename). SQLite/better-sqlite3 rejected on workload bounds, not capability.
- **Workload bounds:** rolling retention 90 days OR 500 sessions (whichever first); pinned sessions exempt. Substring search over name+folderPath (no FTS).
- **Durable vs ephemeral split** — persisted: `id`, `name`, `folderPath`, `model`, `createdAt`, `isPinned`, `pinOrder`, `restartCount`, `lastRestartAt`, `restoreError`, layout block (`activeMode`/`panes`/`sizes`). Ephemeral (NEVER written): live `status`, `pid`, output buffer, `lastActivityAt`, `focusedSessionId`, drag state, `exitReason`, `env`, `undoStash`, `sidebar.collapsed`, `ctrlWToastCount`. On restart, every session initialises as `stopped`.
- **Synchronous commit on every durable event.** No debounce, no before-quit flush, no background sync. Justified by user-actions-per-day cadence (create/rename/pin/delete — a few per day).
- **LocalAppData override BEFORE `app.whenReady()`**: `app.setPath('userData', path.join(app.getPath('appData'), '..', 'Local', 'Terminus'))`. Side effect (logs/cache/sessionStorage inherit new root) is documented.
- **Two-file layout:** `sessions.json` (app-managed: sessions + layout + pinOrder) with 3-snapshot rotation (`.bak.1/.2/.3`); `settings.json` (human-editable: 13 fields) with no rotation. Blast-radius isolation deliberate.
- **Zod discriminated-union per version** as migration framework. Each file carries `"version": N`. Migration IS the read pipeline.
- **Single `Store` facade** (`Store.sessions`, `Store.settings`) over in-memory cache. Writer = main-process only; renderers call via IPC.
- **Corruption recovery asymmetric:** `sessions.json` = 3-snapshot walk → quarantine (`sessions.broken.<ISO>.json`) → init empty + persistent banner. `settings.json` = no rotation → quarantine + init defaults.
- **`settings.json` v1 = 13 fields** (overview×4, models, detection×3, rendering×4, defaultCommand). Non-additions documented: no `stopping` status, no `exitReason`, no `env`, no `recentPaths`, no `undoStash`, no `sidebar.collapsed`, no `ctrlWToastCount`, no `copyOnSelect`.

**IPC architecture (`ipc-architecture`)**
- **Per-consumer fan-out backpressure** — terminal 16ms coalesce, overview-bar 250–500ms coalesce, status-change zero coalesce.
- **Status detection lives in main process** — raw byte firehose never crosses IPC; renderer sees only `{ sessionId, status, timestamp }` events. Architectural boundary.
- **Handwritten TS types in `shared/` module; no Zod on the IPC boundary.** Main+renderer ship together from same monorepo; Zod is reserved for genuine externals (persistence-layer startup reads).
- **Multiplexed channels** — one channel per stream (`pty-output`, `tile-update`, `status-change`, `focus-context-changed`) with `sessionId` in payload; renderer maintains in-memory session dispatch map.
- **Error envelope = `IpcError { code: string, message: string, cause?: string, stackDigest?: string }`** — never throw raw `Error` across IPC. `code` = stable string-enum from v1 catalogue; `message` = dev-facing free text; `stackDigest` = hashed (never full stack).
- **`APP_VERSION` handshake on channel connect** — no per-message `v`. Mismatch → `APP_VERSION_MISMATCH` error (dev hot-reload edge case).
- **`AbortSignal`-over-IPC cancellation** for long-running RPCs (folder enumeration, startup reads).
- **Warn-don't-block invariant** — app never presents blocking error for condition it cannot uniquely resolve. Exactly **2 carve-outs**: `STORAGE_CORRUPTED` → startup modal; `STORAGE_WRITE_FAILED` → persistent banner.
- **v1 error catalogue (9 codes):** `PTY_NOT_FOUND`, `PTY_STOPPING`, `PTY_SPAWN_FAILED`, `FOLDER_MISSING`, `SESSION_NOT_FOUND`, `STORAGE_CORRUPTED`, `STORAGE_WRITE_FAILED`, `APP_VERSION_MISMATCH`, `APP_MALFORMED_PAYLOAD`. Naming = `SCREAMING_SNAKE_CASE` with domain prefixes. Lives in `shared/ipc-errors.ts` as string-literal union with exhaustiveness check.
- **Folder-picker cancellation is NOT an error** — discriminated response `{ cancelled: true } | { cancelled: false, path: string }`. Pattern applies to any future user-cancellable flow.
- **`mainErrorHandler.ts`** registered ONCE **before `whenReady`**. Catches both `uncaughtException` and `unhandledRejection`. Three modes gated via `isDev` (electron-vite env) + `isE2E` (`TERMINUS_E2E === '1'`):
  - **Prod:** 5-step orderly shutdown (see below) + Relaunch/Quit dialog
  - **Dev:** log + rethrow
  - **E2E:** force log + rethrow (no dialog Playwright cannot dismiss)
- **Prod 5-step shutdown:** (1) `killAllSessions(3000)` [contract belongs to pty-session-manager, MUST RESOLVE not reject on timeout]; (2) `Store.flush()`; (3) tray cleanup; (4) Relaunch/Quit dialog; (5) `app.relaunch()` + `app.exit(1)` OR `app.exit(1)`.
- **Three-layer React error boundaries** (hand-rolled class components, ~20 LoC × 3 for MVP; `react-error-boundary` named upgrade path): root / layout-region / per-pane. `logRendererError` is a **separate IPC envelope**, not the `IpcError` type.
- **`STORAGE_CORRUPTED` startup modal** — carve-out #1: persistence-layer's validator reports via in-process startup-result channel (NOT IPC) before `whenReady`; shell blocks `whenReady` completion, shows modal _"Terminus recovered from a backup. Some recent changes may have been lost."_ + Confirm-to-continue, then normal boot proceeds.

## Dependencies
- **Requires:** — (this is the base)
- **Enables:** Stage 02 (MVP core), Stage 03 (v0.2 features), Stage 04 (status detection), Stage 05 (history sidebar), Stage 06 (e2e)

## Key Decisions Already Made
See `What Needs to Be Built` above — every item is a locked decision from the covered nodes' decision records. The important cross-cutting ones for implementers:

- **Native-module cost discipline** — JSON over SQLite, `tree-kill` over Windows Job Objects are the same economic rule: pay native-build cost only on concrete observed failure, not speculative future scale.
- **`no-restricted-imports` is load-bearing** — hosts the main↔renderer boundary enforcement AND the single-caller invariants that layout-engine/terminal-rendering/pty-session-manager share (Stage 02).
- **Sandbox: true from day one** is non-negotiable; every IPC surface must work under sandbox constraints.
- **Warn-don't-block is the architectural invariant** for errors. Only two carve-outs exist; any "this should be blocking" in a downstream stage is wrong.

## Open Technical Questions
- **Windows 11 snap-layout workaround specifics** — `WS_THICKFRAME` / `SetWindowLong` detail; `electron-acrylic-window` evaluation as alternative. Needs codebase-level decision when titlebar lands.
- **winston file rotation parameters** — max file size, max files, retention window. Defaults acceptable; tune when logging volume is observed.
- **`shared/ipc-errors.ts` string-literal-union layout** — concrete module shape (single file vs per-domain), import ergonomics with `@shared/*` alias.
- **`APP_VERSION` sourcing** — import from build-toolchain's `electron-vite` env injection vs explicit `shared/APP_VERSION.ts`.

## Out of Scope for This Stage
- Any renderer UI beyond an empty shell that proves IPC roundtrips and renders a "hello" after successful boot.
- React, xterm.js, any pane/tile/session component (Stage 02).
- `node-pty` integration (Stage 02).
- Auto-update wiring beyond `electron-updater` feed config (activation gated on Stage 06 release gate).
- GitHub Actions CI (Stage 06).
- `focus-trap`, hotkeys.ts, `before-input-event` hooks (Stage 02).
- Windows code signing (deferred; see project-context.md).

## Notes for /interview
Stage 01 is well-specified at the contract level but loaded with codebase-shaping details (tsconfig references layout, eslint rule order, main/preload/renderer directory naming). Recommend starting with `/interview` to resolve:
- Directory layout within `src/` (electron-vite defaults vs project-local preferences)
- Winston configuration (rotation defaults, log path relative to LocalAppData userData override)
- `shared/` module seeding order (IPC error codes first, then status enum, then APP_VERSION handshake)
- Zod schema file organisation (co-located with consumer vs central `shared/schemas/`)

After `/interview`, proceed to `/deep-plan`.
