# Feature Brief: MVP Core — Sessions, Panes, Terminals, Hotkeys
_Stage: 02_
_Created: 2026-04-24 via /architector:finalize_
_Arch nodes covered: pty-session-manager, terminal-rendering, layout-engine, input-focus-management_

## Goal
Deliver the minimum that makes Terminus feel like a real multi-session terminal manager: spawn and kill PTY processes in chosen folders, render their output in xterm.js panes arranged in fixed 1/2/3/4-column layouts, route keyboard input correctly between app-level hotkeys and PTY passthrough. After this stage, a developer can open multiple sessions manually (via a placeholder trigger — real new-session dialog lands in Stage 03), switch layouts with Ctrl+1-4, and see the full terminal experience working.

## Context
- Stage 01 has landed: Electron shell with sandboxed `contextBridge`, `Store` facade, `IpcError` envelope, `mainErrorHandler`, `shared/ipc-errors.ts` with 9-code v1 catalogue.
- `sessions.json` v1 schema already includes the fields this stage needs (`id`, `name`, `folderPath`, `model`, `createdAt`, `isPinned`, `pinOrder`, `restartCount`, `lastRestartAt`, `restoreError`, layout block `{ activeMode, panes, sizes }`).
- `settings.json` v1 has 13 fields but this stage only reads 4 (`models: string[]`, `rendering.webglEnabled`, `rendering.fontFamily`, `rendering.fontLigatures`, `rendering.scrollbackLines`, `defaultCommand`). Detection settings (3) and overview settings (4) are consumed in later stages.
- Runtime deps already installed in Stage 01: `tree-kill`, `focus-trap`. React + xterm.js + xterm addons get added here.
- **`resizePane()` single-caller invariant** spans all three of pty-session-manager + terminal-rendering + layout-engine in this stage — ESLint-enforced across three call sites.

## What Needs to Be Built

**PTY Session Manager (`pty-session-manager`)**
- **`spawn(command: string, model: string | null, folderPath: string, …): Promise<Session>`** — `command` is argv-split via naive `split(/\s+/)` → `[cmd, ...args]` → `node-pty.spawn()`. No shell interpretation. Shell-operator rejection lives at the dialog (Stage 03); folder-exists validation lives at the dialog. Manager trusts validated input.
- **Same-ID restart semantic** — session UUID persists across restart; PTY instance + scrollback reset every time. Status flips `active → stopping → active` (success) or `→ stopped` (spawn failure). Durable `restartCount` (default 0) and `lastRestartAt` (DateTime | null) increment per restart.
- **Process-tree kill = `tree-kill` npm** (pure JS, walks `wmic`). Windows Job Objects is a named upgrade path, activated on concrete observed failure (zombie processes survive session kill; file-lock errors referencing `node_modules`/`.git/index.lock`; an agent CLI's MCP subprocess tree demonstrably surviving tree-kill in manual testing).
- **Restart state machine** — explicit `stopping` ephemeral status + single in-flight promise per session chaining kill → PTY `exit` → respawn. Concurrent restart calls await the same promise. 3s timeout on kill transition → force-kill. UI during `stopping`: greyed tile + spinner glyph (no pulse), Kill/Restart disabled, IPC returns `PTY_STOPPING`. `stopping` never written to `sessions.json`.
- **Folder-missing UX** — durable `restoreError: 'folder-missing' | null` (default `null`). Background scan after UI render (non-blocking). Greyed tile + `○` idle glyph + `"Folder not found: {path}"` tooltip; Restart disabled with `"Folder missing — rebind first"` tooltip. Transient unmount self-heals on next launch scan.
- **ConPTY-only** — `minimumSystemVersion` already set by Stage 01. winpty explicitly disabled in `node-pty` config with inline code comment.
- **Model list = hybrid** — `settings.json.models: string[]` defaults + "Other…" free-text in new-session dialog (Stage 03). `spawn(model: string | null)` accepts raw string with NO validation; `null` = no `--model` flag.
- **Environment inheritance** — full `process.env` passthrough to `node-pty.spawn({ env })`. No allowlist. Central `redactEnv(obj)` utility in `shared/` called **explicitly at every serialize boundary** (winston logger, crash handler, future support-bundle export — NEVER inline in business logic). Redact list: `ANTHROPIC_*`, `*_API_KEY`, `*_TOKEN`, `*_SECRET`, `AWS_*`, `GITHUB_TOKEN`. Env never written to `sessions.json`.
- **`interruptSession(sessionId)` IPC command** → `pty.write('\x03')` (literal Ctrl+C byte). **NOT** `process.kill(pid, 'SIGINT')` — POSIX signals do not map to ConPTY on Windows. **Inline code comment MANDATED** on the call site to prevent future "correction" to POSIX form.
- **PTY error codes owned:** `PTY_NOT_FOUND` (brief toast + refresh), `PTY_STOPPING` (silent discard), `PTY_SPAWN_FAILED` (dialog field-error or inline terminal message). Consumption rules are authoritative in ipc-architecture's matrix.
- **`killAllSessions(timeoutMs?: number): Promise<void>`** — day-one API signature. Default = no timeout (user-initiated tray-quit, e2e consumers). `mainErrorHandler` passes `3000` during orderly shutdown. **MUST RESOLVE on timeout, never reject** — rejection would stall shutdown.
- **`resizePane()` single-caller invariant** — `pty.resize(cols, rows)` may ONLY be called from layout-engine's `resizePane()` utility. ESLint `no-restricted-syntax` or inline-invariant-comment + grep-based test.
- **`exitReason` derivation on PTY `exit` event** — one of `'natural-0'` (exitCode===0), `'user-kill'` (app-tagged when this manager fires the kill), `'crash-nonzero'` (exitCode!==0 AND not app-initiated). Ephemeral in-memory. Same `exit` event is status-detection's hard-freeze trigger (Stage 04).

**Terminal Rendering (`terminal-rendering`)**
- **xterm.js with canvas renderer by default.** WebGL opt-in via `rendering.webglEnabled: false` default.
- **Mandatory addon set:** `serialize`, `fit`, `unicode11`, `web-links`, `search`. All pure JS, no native build surface.
- **Scrollback-across-restart = divider marker.** On PTY restart, `terminal.write()` injects styled marker into existing buffer: `\r\n\x1b[2m--- restarted HH:MM (×N) ---\x1b[0m\r\n` where `HH:MM` = local timestamp, `N` = durable `restartCount`. Dim-text ANSI differentiates divider from command output.
- **Scrollback restore on session revival** via `serialize` addon — restore prior buffer, then inject divider, then stream new PTY output. Snapshot FILLED lines only (not allocated buffer).
- **Font stack:** `rendering.fontFamily` default `"Cascadia Mono, Consolas, 'Courier New', monospace"`. `rendering.fontLigatures` default `false` (box-drawing misalignment with ligature fonts).
- **Scrollback size:** `rendering.scrollbackLines` default `5000`, clamp `[1000, 100000]`.
- **`resizePane()` single-caller invariant extended** — `xterm.resize()`, `pty.resize()`, AND `fit.fit()` all gated by the single call site. `fit.proposeDimensions()` stays free (read-only). ESLint covers all three.
- **DPI change handling** — renderer-side `matchMedia` + 100ms trailing debounce; re-compute and trigger `resizePane()`.
- **Key routing:** Ctrl+C = PTY passthrough (focused pane); Ctrl+V via `before-input-event` → `terminal.paste()`; OSC 52 disabled; OSC 8 enabled.
- **Search binding:** Ctrl+Shift+F (Ctrl+F namespace belongs to focus-overlay; reservation held).
- **Copy-from-selection:** Ctrl+Shift+C calls `terminal.getSelection()` → `clipboard.writeText()`. Right-click "Copy" in context menu composes with existing context-menu surface. `copyOnSelect: true` rejected; no `rendering.copyOnSelect` field.

**Layout Engine (`layout-engine`)**
- **Library:** CSS grid + `react-resizable-panels` for fixed 1/2/3/4-col topology. Hand-rolled CSS + thin resize-handle remains viable fallback; serialised shape doesn't change.
- **Hidden-pane mount:** keep-mounted via `visibility: hidden` — NEVER unmount non-visible panes. Preserves xterm.js scrollback, ANSI state, and WebGL contexts. `display: none` rejected.
- **Overflow:** count-based spillover to overview-bar (Stage 03). Bar is canonical source of truth; layout is viewport onto it.
- **Assignment model:** explicit placement + lossy re-slotting. Bar owns the full session collection.
- **Durable state shape** (already in `sessions.json` v1): `{ activeMode: '1col'|'2col'|'3col'|'4col', panes: (string|null)[], sizes: number[] }`. **`focusedSessionId` is explicitly NOT persisted** — transient overlay.
- **Focus view = transient overlay** via in-memory `focusedSessionId`. NOT a durable `activeMode` value; `activeMode` enum stays strictly 4 values.
- **Drag semantics:** pure swap — bar↔pane and pane↔pane share one mechanism. Evict-shuffle and chain-shuffle rejected.
- **Mode-downgrade eviction:** deterministic left-to-right truncation (`oldPanes.slice(0, slotCountFor(newMode))`); evicted sessions return to bar.
- **Pane resize:** sizes persist within mode; reset on mode change to equal distribution (`1/n`). **Pure CSS preview during drag; single `xterm.resize()` + `pty.resize()` + `fit.fit()` commit on `mouseup`** — NOT per-mousemove.
- **Empty panes:** dashed-border placeholder drop zone with affordance text. Collapse rejected — explicit empty slots are the correct feedback.
- **Focus visual layers (independent orthogonal states):** dashed (empty slot), subtle/no-border (unfocused occupied), 2–3px solid accent (focused pane). Composes with greyed-stopping chrome and `restoreError: 'folder-missing'` ○ chrome.
- **Explicit non-dependency on `status-detection`** — layout-engine MUST NOT read status/activity data; eviction is always positional. Architectural rule, not a performance trade-off.

**Input & Focus Management (`input-focus-management`)**
- **Three-layer dispatch; NO menu-bar accelerators.** `before-input-event` (main process, central `hotkeys.ts` registry, context-keyed) is the primary app-hotkey layer. `attachCustomKeyEventHandler` (xterm.js, per terminal) handles PTY-passthrough decisions. Context menus (right-click on pane/tile/sidebar row) are the discoverability surface.
- **Hand-rolled `hotkeys.ts`** (~40 LoC, zero dep). ~20 bindings. Shape: `{ key: string, context: FocusContext, action: string, description: string }`. `description` field included day-one for future keybindings-help overlay. `tinykeys` named upgrade path if chords become a real requirement.
- **`currentFocusContext` = renderer-push `'focus-context-changed'` IPC event; zero-coalesce.** Main holds latest value as module-level variable, reads synchronously per keystroke. Payload: `{ context: 'terminal'|'sidebar'|'dialog'|'global', sessionId? }`. `sessionId` ABSENT (not `null`) for non-terminal contexts — consumers guard on `context === 'terminal'`.
- **Hotkey allow-list (15 entries):**
  - Ctrl+1/2/3/4 — layout mode (durable-state writes)
  - Ctrl+F — focus-overlay toggle (transient)
  - Ctrl+Tab / Ctrl+Shift+Tab — pane navigation (transient, wraps)
  - Ctrl+Shift+F — terminal search (owned by terminal-rendering)
  - Ctrl+Shift+C — copy-from-selection
  - Ctrl+Shift+K + Ctrl+Shift+W — **both call a SINGLE `killFocusedSession()` function** (two registry entries, ONE handler). Implementer constraint: MUST NOT split.
  - Ctrl+W — swallow + 3× toast + silent no-op (NOT an alias). `before-input-event` intercepts to prevent accidental app quit. Toast count in-memory only.
  - Ctrl+T — new session dialog trigger (Stage 03 consumer)
  - Ctrl+B — focus overview bar (Stage 03 consumer)
  - (double-click is a gesture, not a hotkey, but dispatches to focus-overlay class)
- **Focus-trap = `focus-trap` npm** (~8KB). Primary consumer is new-session-dialog (Stage 03): trap activates on mount, Tab/Shift+Tab cycle within, Esc closes and returns focus to previously focused element. "Modal open" context flag propagates to every terminal's `attachCustomKeyEventHandler` — suppresses PTY routing while modal is active.
- **Tab-order = explicit regions; terminal panes `tabindex="-1"`.** Tab cycles sidebar rows → overview-bar tiles → toolbar buttons → dialog fields (if open). Terminal panes removed from Tab traversal — focus reaches panes only via click or Ctrl+Tab. Elegant resolution to "Tab inside terminal must reach PTY" gotcha.
- **IME composition guard** — `compositionstart` / `compositionend` flag gates `before-input-event` dispatch; returns early when composing. Omitting breaks CJK input.
- **`globalShortcut.register` explicitly NOT used** — would steal keys from other apps when Terminus is not focused.

## Dependencies
- **Requires:** Stage 01 (Foundation) — contracts consumed: `Store` facade for sessions/settings, `IpcError` envelope, `PTY_*` error codes, `mainErrorHandler.killAllSessions(3000)` invocation, sandboxed `contextBridge`, `@shared/*` alias for `redactEnv` + `hotkeys.ts` types.
- **Enables:** Stage 03 (new-session-dialog consumes spawn contract + focus-trap + recent-paths derivation; overview-bar consumes exitReason + stopping state + restoreError chrome); Stage 04 (status-detection consumes raw byte firehose + exit event); Stage 05 (history-sidebar consumes same-ID restart + restoreError).

## Key Decisions Already Made
- **Native-module cost discipline** (consistent with Stage 01 JSON over SQLite): `tree-kill` over Windows Job Objects.
- **Warn-don't-block lineage**: `PTY_STOPPING` silent-discard; Ctrl+W three-strike toast; folder-missing greyed-state-plus-rebind UX. All three refuse blocking modal when state is recoverable.
- **`pty.write('\x03')` vs SIGINT** — mandatory inline comment defends against future POSIX "correction".
- **Ctrl+Shift+K/W alias pair** — single handler; splitting is a named implementer-trap.
- **`resizePane()` single-caller invariant** — ESLint-enforced across three call sites; mock or stub in tests.
- **`visibility: hidden` for hidden panes** — not `display: none`; joint decision with terminal-rendering.
- **`focusedSessionId` transient** — overlay model, not durable `activeMode`.
- **Bar = canonical, layout = viewport** — lossy re-slotting and left-to-right truncation are consequences of holding this invariant.
- **Explicit non-dependency on status-detection** for layout eviction order.

## Open Technical Questions
- **`hotkeys.ts` context-keying vs allow-list-per-context** — shape of the registry data structure (flat list with `context` discriminant vs nested map).
- **`before-input-event` registration lifecycle** — register once at BrowserWindow creation vs per-focused-renderer. Default: once.
- **`react-resizable-panels` integration specifics** — how it composes with `visibility: hidden` child panes (library defaults vs explicit wrapper).
- **`focus-trap` options audit** — `initialFocus`, `clickOutsideDeactivates`, `escapeDeactivates` defaults for new-session-dialog (Stage 03 consumer).
- **xterm.js version pinning** — minor version handling and addon version compatibility matrix.
- **xterm.js `attachCustomKeyEventHandler` return semantics** — `true` = allow xterm to handle, `false` = swallow; verify against current xterm docs.
- **Placeholder "new session" trigger for Stage 02 smoke** — a minimal inline button / hotkey to spawn a session without the real Stage 03 dialog (so this stage is testable).
- **`redactEnv` — concrete pattern matching** (glob vs RegExp vs hand-written check list).

## Out of Scope for This Stage
- Real new-session dialog UI (Stage 03).
- Session overview bar (Stage 03) — session collection is exposed through a placeholder list UI or dev-console for now.
- Session history sidebar (Stage 05).
- Status detection (Stage 04) — terminal shows output correctly, but the `status` field stays in whatever state pty-session-manager sets directly (`active` / `stopped`). `waiting` / `idle` / `error` come in Stage 04.
- E2E tests (Stage 06).
- Tier 1/2/3 escalation animations and OS notifications — all belong to session-overview-bar (Stage 03) + electron-shell-packaging Tier 3 emission surface (already decided in Stage 01).
- Duplicate context-menu action — belongs to Stage 03 (depends on new-session-dialog prefill contract).

## Notes for /interview
Large stage — four nodes — but each is well-decided. Recommend `/interview` before `/deep-plan` primarily to resolve:
- The placeholder "new session" mechanism for this stage's testability (where does it live, does it persist or is it dev-only).
- `hotkeys.ts` file placement (`shared/` vs `src/main/`) and registry shape.
- `react-resizable-panels` vs hand-rolled — one data point during `/interview` could flip it.
- Whether to land pty-session-manager + minimal layout first as a sub-phase (1-col only, no hidden-pane logic yet) or all four nodes in one pass.

After `/interview`, proceed to `/deep-plan` with phased implementation (likely 4+ phases given the node count).
