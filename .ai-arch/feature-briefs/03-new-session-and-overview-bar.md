# Feature Brief: New Session Dialog + Overview Bar (v0.2)
_Stage: 03_
_Created: 2026-04-24 via /architector:finalize_
_Arch nodes covered: new-session-dialog, session-overview-bar_

## Goal
Give the user a real way to create sessions (modal dialog with folder/name/command fields, recent-paths, command presets+recents dropdown, same-folder-warn-don't-block) and a real way to see every session at a glance (bottom-anchored tile bar with exit-reason-driven dwell policy and tiered attention animation). After this stage, the app feels like a usable multi-session terminal manager — not just a scaffold.

_Repositioned 2026-04-27 (Path B): the dialog is CLI-agnostic — no Model dropdown, no Claude-specific defaults. Command field is empty by default, with `commandPresets[]` + recent-commands as a dropdown. Empty submit resolves to the user's shell._

## Context
- Stage 01 and Stage 02 have landed: sandboxed shell, Store facade, IPC contract, PTY spawn, terminal rendering, layout engine, input-focus management (hotkeys + focus-trap).
- `focus-trap` npm is already installed (Stage 01 via input-focus-management mirror-note).
- `settings.json` v1 has the required fields for both nodes already _(2026-04-27 Path B revision)_:
  - `overview.tileSize` (default `"comfortable"`), `overview.waitingTier2ThresholdMs` (60000), `overview.waitingTier3ThresholdMs` (300000), `overview.tier3NotificationsEnabled` (false)
  - `commandPresets: string[]` (default `[]`), `defaultShell: string | null` (default `null` — auto-resolves to user's shell at empty-Command submit time)
  - _Retired: `models: string[]` (Claude-specific concept retired with Model dropdown); `defaultCommand: string` (renamed to `defaultShell` with empty-Command-fallback semantic)._
- `spawn(command, folderPath)` contract is locked and enforced (Stage 02 pty-session-manager). _Was `spawn(command, model, folderPath)` before 2026-04-27 Path B; `model` parameter retired._
- `focusSession({ sessionId }): void` IPC is a new command ADDED in this stage — not in Stage 01 catalogue; joins the existing IPC surface.
- This stage is the first to introduce the shared-component pattern `<SessionRow>` / `<SessionTile>` / `<SessionContextMenu>`.

## What Needs to Be Built

### New Session Dialog (`new-session-dialog`)

**Dialog shape & entry points (Cluster 1)**
- **Modal, full-stop.** Inline rejected.
- **Four entry points, all prefill the same modal; none bypass it:**
  - (a) **Ctrl+T** — empty
  - (b) **`+` button** (toolbar) — empty
  - (c) **Duplicate** (context menu on bar tile / sidebar row [sidebar row lands in Stage 05]) — prefilled with source session's `folderPath`, name-suffixed `" (N+1)"` (max existing " (N)" suffix on siblings sharing the folder; collision auto-resolved at dialog mount), source model. `isDirty=true` at mount.
  - (d) **toolbar Recent dropdown** — last-used params, cursor on name field, Enter to launch.
- **Unified field-level error surface** — never toast-only for dialog validation. Toasts are reserved for transient background-event notifications.
- **Unified focus lifecycle** — `focus-trap` npm activates on every dialog mount; `returnFocusOnDeactivate: true`; Esc closes; Enter launches. Modal-open flag propagates to every terminal (suppresses PTY routing while modal is active).

**Field behaviour & validation (Cluster 2)** _(revised 2026-04-27 Path B — Model field retired; Command field default behaviour changed)_
- **Folder picker** — native Electron `dialog.showOpenDialog`; **cancellation is NOT an `IpcError`** — discriminated response `{ cancelled: true } | { cancelled: false, path: string }`.
- **Name-field dirty flag** — auto-filled from folder basename; sticky (`isDirty=true`) once the user types; folder change mid-dialog only refreshes name if `isDirty===false`.
- **Duplicate-name suffix auto-advance** — query `sessions.filter(folderPath===src).map(name)`, find max `(N)`, use `N+1`. O(|sessions-in-folder|); runs at dialog mount.
- **Folder validation on submit** — `fs.existsSync(path) && fs.statSync(path).isDirectory()` before `spawn()`. Field-level errors for missing/file-not-dir. Windows chdir-permission edge case deferred to PTY spawn failure (CLI-validates idiom).
- **Same-folder simultaneous sessions — warn, don't block.** Yellow banner + "Launch anyway" (primary) + "Focus existing session" (secondary, calls `focusSession(sessionId)` IPC). Preserves legitimate multi-session workflows. On `SESSION_NOT_FOUND` response: silent dialog dismiss + optional brief toast.
- ~~**Model field = hybrid dropdown**~~ _(RETIRED 2026-04-27 Path B)_ — Model concept removed; full command strings live in the Command field.
- **Command field visible at MVP — empty by default.** Field renders blank; on submit with empty Command, spawn resolves via `settings.json.defaultShell` (null = auto-resolve to `pwsh.exe` / `%COMSPEC%` on Windows or `$SHELL` / `/bin/bash` on Unix). Field gains a presets+recents dropdown when focused: `[settings.json.commandPresets, ...distinct-recent-commands-from-sessions.json]`, capped at 10 each, presets first then recents. Same UX shape as the folder-field's recent-paths dropdown.
- **Shell-operator rejection on command field.** Detection covers at minimum: `&  |  ;  >  <  \`  $(  )`. Field error: _"Shell operators are not supported. For arguments with spaces, update the command after launch."_ References argv-split limitation explicitly. _(Path B 2026-04-27: prior message had a Claude-specific example; example dropped.)_
- **argv split = naive `split(/\s+/)`** — no shell interpretation; spaces inside quoted arg values NOT preserved. Documented limitation; `string-argv` is the named upgrade path (trigger = concrete user report).

**Recent-paths UX (Cluster 3)**
- **Data model derived from `sessions.json`** — zero new persistence fields. `store.sessions.getRecentPaths(limit): string[]` = `distinct(sessions.map(s => s.folderPath)).sort(by MAX(s.lastRestartAt ?? 0, s.createdAt) desc).slice(0, limit)`. Sort key reflects last spawn/restart, not last interaction (live focus changes do not reorder Recent — `lastActivityAt` is ephemeral per persistence-layer's write-cadence discipline). Auto-syncs with 90d/500-row retention window. **Hard-deleted sessions do NOT contribute** (by design; consistent with hard-delete semantic introduced in Stage 05).
- **MRU ordering, top 10.** Frecency rejected (complexity + surprises).
- **`getRecentPaths(10)` is mount-time snapshot** — not called on every keystroke. Stale-by-one is acceptable at this scale.
- **UI surfaces:**
  - (α) **in-dialog folder-field dropdown** — opens when folder field is empty/caret-at-start; arrow keys navigate; Enter selects and moves focus to name field.
  - (β) **toolbar Recent dropdown** — same `getRecentPaths(10)` source; launches dialog prefilled per entry-point (d).
  - (γ) **Tray "Recent" submenu** — DEFERRED to v0.2 (named trigger: tray discoverability friction point). Out of scope for this stage.

### Session Overview Bar (`session-overview-bar`)

**Tile rendering**
- **Option (a) coloured status tile** — plain DOM widget (status-coloured border + icon glyph + short name + pulse animation). NO xterm.js involvement in the tile for MVP.
- **Glyph set (co-primary signal with colour, not a fallback):** `▶` active, `⏸` waiting, `○` idle, `⚠` error. Colour reinforces the glyph; glyph carries meaning independently (colour-blind / high-contrast a11y).
- **Stopping tile render** — greyed with spinner glyph (no pulse). Consistent with pty-session-manager's stopping UI.
- **Folder-missing tile render** — greyed + `○` glyph + `"Folder not found: {path}"` tooltip (consistent with sidebar row appearance coming in Stage 05).

**UX behaviour bundle**
- **Stopped-session dwell = exit-reason-driven:**
  - `natural-0` (exitCode===0 — agent finished, user typed `exit`) → **5 min** in bar, then sidebar (Stage 05) or silent removal if sidebar not yet shipped.
  - `user-kill` (app-tagged when manager fires the kill) → **2 min** in bar (accidental-kill recovery window).
  - `crash-nonzero` (exitCode!==0 AND not app-initiated) → **indefinite** in bar with red indicator until explicit user dismiss.
- **Attention animation = tiered escalation on a calm baseline:**
  - **Tier 1 (0–60s waiting):** subtle 2s pulse, 2px accent border. `aria-live="polite"`.
  - **Tier 2 (60s+):** `!` badge appears, pulse accelerates to 1s, border grows to 4px. `aria-live="assertive"`. Thresholds configurable via `settings.json.overview.waitingTier2ThresholdMs`.
  - **Tier 3 (300s+):** **opt-in** OS-level notification via Electron `Notification` API. Off by default (`overview.tier3NotificationsEnabled: false`). Configurable via `settings.json.overview.waitingTier3ThresholdMs`.
  - **Tier 3 routing** — notification payload carries `sessionId`; click handler calls `focusSession(sessionId)` IPC (same command locked in new-session-dialog). If session has stopped between notification fire and click, `SESSION_NOT_FOUND` → silent dismiss, no error toast. Emission mechanism lives in electron-shell-packaging (already decided Stage 01); this node owns the escalation logic.
- **Tile width = fixed + ellipsis + hover tooltip.** Three size presets in `settings.json.overview.tileSize`: `compact` / `comfortable` (default) / `large`. Single CSS variable. **Overflow is count-based** (N+1 sessions triggers scroll/pagination); NOT container-width. Dock-style expand rejected.
- **Keyboard + a11y:**
  - `Ctrl+B` focuses the bar (hotkey registered in input-focus `hotkeys.ts` from Stage 02).
  - Arrow keys navigate tiles; Enter opens session.
  - Bar does **NOT** participate in global Tab order (keeps main pane focus flow uncluttered).
  - `aria-live="polite"` at Tier 1, escalates to `aria-live="assertive"` at Tier 2 (mirrors visual escalation).

**Shared component architecture — "dumb context menu, smart parent"**
- **`<SessionContextMenu>` accepts an `onAction` callback; does NOT dispatch IPC directly.** The parent (overview bar tile, sidebar row [Stage 05], pane header) owns IPC dispatch. Keeps the component testable in Vitest + jsdom without IPC mocking.
- **`<SessionRow>` / `<SessionTile>` share:** status rendering, glyph set, hover-tooltip contents (name + folderPath + model + last-activity time), colour tokens. Used across bar tile, sidebar row (Stage 05), pane header.
- **Context menu on tile** (right-click) composes: Restart / Reveal in Explorer (disabled if folder missing) / Rebind (folder-missing only) / **Duplicate** (opens new-session-dialog prefilled per entry-point (c)) / Kill / Remove [Remove lands as sidebar-specific in Stage 05].

### New IPC command this stage adds
- **`focusSession({ sessionId }): void`** — request/response, renderer → main. Powers both the same-folder-duplicate warning banner AND Tier 3 notification click routing. `SESSION_NOT_FOUND` → silent dismiss + optional brief toast. No timeout in contract.

## Dependencies
- **Requires:** Stage 01 (Foundation — `Store`, IPC envelope, error codes, tray icon for `Notification` permission flow + Tier 3 click routing), Stage 02 (MVP Core — `spawn()` contract, `interruptSession`, `focus-trap` already installed, `hotkeys.ts` registry for Ctrl+T/Ctrl+B/Ctrl+Shift+K/W, "modal open" flag propagation, `<SessionTile>` consumer of layout-engine's bar-as-canonical contract).
- **Enables:** Stage 04 (status-detection's status transitions render on these tiles with the Tier 1/2/3 escalation becoming meaningful); Stage 05 (history sidebar reuses `<SessionRow>` + `<SessionContextMenu>` + recent-paths derivation; adds "Duplicate" item to sidebar rows).

## Key Decisions Already Made
- **Dialog is modal, not inline** — composes cleanly with focus-trap + modal-open flag.
- **Recent paths derived, not stored** — zero new persistence fields; auto-syncs with retention.
- **Warn-don't-block same-folder** — banner + "Launch anyway" + "Focus existing session"; consistent with app-wide invariant.
- **Exit-reason drives dwell** — pty-session-manager (Stage 02) already emits the three values.
- **Tier 3 is opt-in** — default `false`; honoured at fire-time.
- **Dumb context menu, smart parent** — React testability discipline; `onAction` callback.
- **Tile uses coloured-tile widget, NOT xterm.js render** — `serialize` addon is in Stage 02's mandatory set but NOT used by the tile. Kept cheap so option-(b) text-snippet thumbnail upgrade path stays viable.
- **No hardcoded model list in code** — hybrid settings.json + "Other…".
- **`focusSession` IPC is new in this stage** — joins existing IPC surface; `SESSION_NOT_FOUND` already in v1 catalogue.

## Open Technical Questions
- **Dialog component framework pattern** — controlled form via local `useState` vs `react-hook-form` (new dep). Default: controlled with minimal local state, no new dep.
- **Modal portal strategy** — React portal to document body vs co-located. Default: portal, for z-index and focus-trap correctness.
- **Yellow banner visual language** — inline above fields vs below folder field; warn colour tokens (need to define).
- **Tile width CSS variable naming** — `--tile-width-compact/comfortable/large` vs single `--tile-width` with preset switching.
- **Pulse animation implementation** — CSS keyframes vs `requestAnimationFrame`. Default: CSS keyframes (no JS budget in hot path).
- **Tier 3 notification icon** — app icon vs custom notification asset.
- **`powerMonitor` integration with Tier 2/3 timers** — already decided in Stage 04 (status-detection owns `hrtime.bigint()` + `powerMonitor`); this stage's Tier timers must ride the same scheme OR be independent. Recommend joint design during `/interview`.
- **Bar resize / collapse interaction** — can the user collapse the bar? Not in the decision record; if yes, coordinate with layout-engine's hidden-pane discipline.
- **`<SessionContextMenu>` positioning library** — Floating UI (`@floating-ui/react`) vs hand-rolled `getBoundingClientRect` + viewport clamping. Default: hand-rolled at MVP (consistent with project-wide "smallest thing that works" pattern).

## Out of Scope for This Stage
- **Status detection logic** — `active/waiting/idle/error` transitions are Stage 04. The bar renders whatever status the session holds; without status-detection, sessions will stay `active` after spawn and flip to `stopped` on exit. Tier 1/2/3 escalation code can be written but cannot be exercised until Stage 04.
- **Session history sidebar** — Stage 05. The bar is complete without the sidebar; stopped sessions simply disappear after their dwell window in this stage.
- **Tray "Recent" submenu** — deferred to v0.2 named-future-action trigger (tray discoverability friction).
- **Sidebar drag → pane** — deferred to v0.2+ candidate per layout-engine + session-history-sidebar joint outcome (not MVP-critical).
- **Settings UI** — out of scope project-wide for MVP. Settings are edited via `settings.json` on disk.

## Notes for /interview
Well-specified stage. Recommend **`/deep-plan` directly** — the open questions are small enough to resolve during planning without a full interview. Key implementation phases likely:
1. `<SessionContextMenu>` + `<SessionTile>` + `<SessionRow>`-stub shared components
2. Overview bar structure + Ctrl+B focus + tile rendering (without Tier logic)
3. Tier 1/2/3 escalation timer (dormant until Stage 04 wakes it up)
4. New-session dialog shape + focus-trap + folder-picker + field validation
5. Same-folder-warn banner + `focusSession` IPC wiring
6. Recent-paths derivation + (α) in-dialog dropdown + (β) toolbar dropdown
7. Duplicate context-menu action (Stage 03 surface only; sidebar surface lands in Stage 05)
8. Exit-reason dwell policy + stopping/folder-missing tile chrome

If any of the Open Technical Questions above feels load-bearing after reading, `/interview` first instead.
