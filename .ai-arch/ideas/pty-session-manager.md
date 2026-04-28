# Idea: PTY Session Manager
_Created: 2026-04-18_
_Slug: pty-session-manager_

## Description
Core module that owns the lifecycle of every PTY process. Responsible for spawning
an arbitrary command (any agent CLI, dev server, build watcher, plain shell, or
any other long-running process) in a chosen folder, killing it, restarting it with
the same parameters, and tracking runtime state. Does **not** own metadata
persistence — that lives in the Persistence Layer node.

_Repositioned 2026-04-27: was "spawning `claude` (or any command)"; the manager
is now CLI-agnostic by design. The `model` parameter on `spawn()` was retired
(was Claude-specific); see Path B re-scope notice below._

## Priority
core

## Maturity
decided

## Decision
_Decided: 2026-04-20; Path B re-scoped 2026-04-27_

### Path B re-scope notice (2026-04-27)
Following project repositioning to generic agent/CLI session manager, two parts of
this bundle were superseded:

- **Part #6 (Model list) RETIRED.** The hybrid `settings.json.models[]` + "Other…"
  free-text mechanism was Claude-CLI-specific (other agent CLIs use different
  flags; non-agent commands have no model concept). Replaced by user-curated
  `settings.json.commandPresets: string[]` exposed as a Command-field dropdown
  in the New Session Dialog (full command strings, not model names).
- **Part #10 (`spawn()` contract) ADJUSTED — `model` parameter dropped.** New
  signature: `spawn(command: string, folderPath: string, ...): Promise<Session>`.
  When `command` is empty (dialog submitted with empty Command field), the
  resolver fills in `settings.json.defaultShell` if non-null, else auto-resolves
  to the user's shell (`pwsh.exe` on Windows if on PATH, else `%COMSPEC%`;
  `$SHELL` on macOS/Linux, fallback `/bin/bash`). All other contract details
  unchanged: argv split via naive `split(/\s+/)`, dialog owns shell-operator
  rejection, manager trusts validated input.

All other 12 parts of the bundle remain locked. Read this notice as the
authoritative summary; the original 14-part text below remains as the historical
decision record with superseded rows marked.

### What Was Decided
Lock the 14-part bundle as one decision — 8 core leans from the 2026-04-19 explore plus 6 cross-node commitments absorbed from subsequent explores (input-focus-management, new-session-dialog, ipc-architecture, layout-engine, terminal-rendering, session-history-sidebar). The largest bundle lock in the project so far, made coherent by the upstream decisions already in place (persistence-layer, ipc-architecture, electron-shell-packaging all `decided`).

| # | Area | Locked Choice |
|---|---|---|
| 1 | **Restart semantic** | Same-ID. Session UUID persists across restart; PTY instance + scrollback reset every time. Status flips `active → stopping → active` (success) or `→ stopped` (spawn failure). Durable `restartCount` (default 0) + `lastRestartAt` (DateTime \| null) increment per restart |
| 2 | **Process-tree kill** | `tree-kill` npm (pure JS, walks `wmic`) for MVP. Windows Job Objects = named upgrade path. `CREATE_NEW_PROCESS_GROUP` + `taskkill /T` rejected (weaker Windows process-group semantics) |
| 3 | **Restart state machine** | Explicit `stopping` ephemeral status + single in-flight promise per session chaining kill → PTY `exit` event → respawn. Concurrent restart calls await the same promise. 3s timeout on kill transition → force-kill if ConPTY teardown stalls. UI during `stopping`: greyed tile + spinner glyph (no pulse), greyed sidebar row, Kill/Restart disabled, IPC returns `PTY_STOPPING`. `stopping` is ephemeral — never written to sessions.json |
| 4 | **Folder-missing UX** | Durable `restoreError: 'folder-missing' \| null` field (default null). Background scan after UI render (non-blocking). Greyed tile + `○` idle glyph + `"Folder not found: {path}"` tooltip; greyed sidebar row with right-click Rebind-to-new-folder + Remove-session; Restart disabled with `"Folder missing — rebind first"` tooltip. Transient unmount self-heals on next launch scan. Auto-archive + lazy-discovery rejected on record |
| 5 | **Windows floor** | Win10 1809+ (build `10.0.17763`). ConPTY-only — winpty fallback **explicitly disabled** in node-pty config with inline-comment documenting the conscious decision (NOT a default omission). `electron-shell-packaging` sets `minimumSystemVersion: "10.0.17763"`; e2e-testing's windows-latest runner is above the floor |
| 6 | ~~**Model list**~~ _(RETIRED 2026-04-27)_ | ~~Hybrid: `settings.json.models: string[]` defaults + "Other…" free-text in New Session Dialog.~~ Replaced by `settings.json.commandPresets: string[]` (user-curated full command strings, no Claude-CLI assumption). See Path B re-scope notice above. |
| 7 | **Environment inheritance** | Full `process.env` passthrough to `node-pty.spawn({ env })`. No allowlist. Central `redactEnv(obj)` utility in `shared/` called **explicitly at every serialize boundary** (winston logger, crash handler, future support-bundle export — never inline in business logic). Redact list: `ANTHROPIC_*`, `*_API_KEY`, `*_TOKEN`, `*_SECRET`, `AWS_*`, `GITHUB_TOKEN`. Env never written to sessions.json |
| 8 | **User interrupt** | `interruptSession(sessionId)` IPC command → `pty.write('\x03')` (literal Ctrl+C byte). **NOT** `process.kill(pid, 'SIGINT')` — POSIX signals do not map to ConPTY on Windows. **Inline code comment mandated** on the call site to prevent future "correction" to POSIX form. Exposed via overview-bar tile + sidebar row right-click context menus |
| 9 | **Hotkey aliases** (from input-focus-management) | Ctrl+Shift+K + Ctrl+Shift+W are aliases — **single `killFocusedSession()` function**, two `hotkeys.ts` entries point to it. Implementer constraint: MUST NOT split into two handlers. Disabled-state during `stopping` applies to both identically — no-op, not beep/toast (UI disabled state is the feedback). Ctrl+W unmodified is NOT an alias — swallowed by `before-input-event` with 3× warn-toast "Did you mean Ctrl+Shift+K to kill session?" then silent no-op |
| 10 | **spawn() contract** (from new-session-dialog; revised 2026-04-27 Path B) | `spawn(command: string, folderPath: string, …): Promise<Session>` — `command` is argv-split via naive `split(/\s+/)` → `[cmd, ...args]` → `node-pty.spawn()`. **Empty-Command resolution:** when `command` is empty after trim, the manager (or its caller, see implementation note in Path B re-scope) substitutes `settings.json.defaultShell` if non-null, else auto-resolves: `pwsh.exe` if on Windows-PATH, else `%COMSPEC%`; on Unix, `process.env.SHELL`, fallback `/bin/bash`. **No shell interpretation** (`&&`, `\|\|`, `\|`, `;`, `>`, `<`, backticks, `$()`, newlines all passed literally). Shell-operator rejection lives at the dialog; folder-exists validation lives at the dialog. Manager trusts validated input. `string-argv` = named upgrade path for quoted-arg support. **`model` parameter dropped** — see Path B re-scope. |
| 11 | **Error codes owned** (from ipc-architecture) | Three `PTY_*` codes: `PTY_NOT_FOUND` (consumption: brief toast + refresh), `PTY_STOPPING` (silent-discard), `PTY_SPAWN_FAILED` (dialog field-error if from new-session-dialog, else inline terminal message). Envelope `cause` field carries underlying error text. Consumption rules are authoritative in ipc-architecture's matrix — no local duplication |
| 12 | **killAllSessions contract** (from ipc-architecture) | `killAllSessions(timeoutMs?: number): Promise<void>` — **day-one API signature, not retrofit**. Default = no timeout (indefinite wait for user-initiated tray-quit + e2e-testing consumers). `mainErrorHandler` passes `3000` during orderly shutdown. **MUST RESOLVE on timeout, never reject** — rejection would stall the shutdown sequence; remaining PTYs are OS-swept on parent death. Fire-and-forget void signature explicitly rejected — promise resolution is the handshake that gates the next shutdown step |
| 13 | **resizePane() single-caller invariant** (from layout-engine) | `pty.resize(cols, rows)` may ONLY be called from layout-engine's `resizePane()` utility — never from this node directly, never from anywhere else in the codebase. ESLint `no-restricted-syntax` on the `pty.resize` call-site OR inline invariant comment + grep-based single-call-site test. Violation symptom: PTY column count drifts from xterm visual extent → wrap artefacts, TUI corruption. One `pty.resize()` per affected pane on divider-drag `mouseup` — never per-mousemove |
| 14 | **Exit-reason derivation** (from session-overview-bar) | On PTY `exit` event, emit one of three `exitReason` values: `'natural-0'` (exitCode===0 — agent finished, user typed `exit`), `'user-kill'` (app-tagged when this manager fires the kill; it knows its own kills), `'crash-nonzero'` (exitCode!==0 AND not app-initiated). Ephemeral (in-memory runtime record, never persisted per persistence-layer's durable-only split). Drives overview-bar dwell policy: natural=5min, user-kill=2min, crash=indefinite+red until dismissed. Same `exit` event is the hard-freeze trigger for status-detection (post-exit bytes logged but suppressed from status emitter) |

### Alternatives Considered
| Option | Why not chosen |
|--------|---------------|
| **New-ID restart** (archive old, create linked new) | Cleaner data model but breaks user mental model — "I restarted the same thing, why is there a new sidebar entry?" Every downstream node (sidebar, overview-bar, status timelines) would need to reason about per-instance history. Same-ID is what users expect. **Revisit trigger:** if sidebar evolves to show per-restart detail (per-instance logs, per-instance exit codes), revisit jointly with session-history-sidebar |
| **Windows Job Objects from day one** (native addon) | OS-level tree kill is structurally cleaner than wmic-walk, but pays the native-module cost category (ABI-per-Electron rebuild, ASAR-unpack, CI step) that this project declined for SQLite on the same economics. **Revisit trigger (sharpened):** switch if ANY of — (a) user reports zombie processes surviving session kill, (b) file-lock errors referencing `node_modules` or `.git/index.lock` in bug reports, (c) Claude CLI's MCP server subprocess tree demonstrably survives tree-kill in manual testing. Not speculative — requires concrete observed failure |
| **`CREATE_NEW_PROCESS_GROUP` + `taskkill /T`** | Windows process-group semantics are weaker than POSIX process groups; `tree-kill` is better-understood and battle-tested for node-pty consumers |
| **Auto-archive unrestorable sessions** | Destroys user intent on transient unmount (laptop sleep with USB drive, VPN drop, WSL cold start). One bad launch shouldn't nuke the session row |
| **Lazy folder-missing discovery** (check on restart click, not at launch) | Overview-bar tiles would silently fail on click; user clicks a tile expecting restart, gets an error. Background scan surfaces the problem proactively via greyed state |
| **Blocking folder-missing scan** (pre-UI-render) | Slow on large history lists (500-row workload bound). Non-blocking background scan with progressive UI updates matches the responsive-UI-first discipline |
| **winpty fallback for pre-1809 Windows** | Second PTY backend with different Ctrl+C semantics, resize behaviour, colour handling — doubles integration test matrix for ~2% of active installs. Explicitly disabled (not silently omitted) so the decision is legible in code |
| ~~**Hardcoded model list**~~ _(moot 2026-04-27 — model concept itself retired)_ | Was: goes stale; users on preview/experimental models blocked. Now: irrelevant — Terminus no longer has a Model field; users type full command strings into the Command field or save them as `commandPresets`. |
| ~~**Runtime CLI discovery**~~ (`claude --list-models` parsing) _(moot 2026-04-27)_ | Was: CLI does not expose stable machine-readable output. Now: irrelevant — Terminus is CLI-agnostic; no model-list discovery for any CLI is performed. |
| **Filtered env allowlist** (PATH, PATHEXT, locale, proxy, agent-CLI-specific keys) | Maintenance burden of tracking each CLI's env-var dependencies exceeds the leak risk for a single-user local tool. `redactEnv()` at serialize boundaries is the correct control point — the real threat is log leakage, not process leakage |
| **POSIX `process.kill(pid, 'SIGINT')` for interrupt** | Does not map to ConPTY on Windows. Inline comment mandated on the `pty.write('\x03')` call site specifically because this is the predictable "correction" a future reader would attempt |
| **Split Ctrl+Shift+K / Ctrl+Shift+W handlers** | Introduces behaviour-divergence risk for a pair explicitly designed as the same action. Action-registry entry = single source of truth |
| **Shell interpretation in spawn()** (`&&`, pipes) | Either silently misbehaves or errors cryptically when passed through as literal argv tokens. Rejection at the dialog with a clear field-error is the better UX |
| **Fire-and-forget `killAllSessions()`** (void signature) | No completion handshake — orderly-shutdown couldn't know when it's safe to proceed. Promise-with-guaranteed-resolve is the correct primitive for a shutdown step |

### Rationale
The central architectural call is **same-ID restart (#1)** — every other decision in the bundle reads cleanly once that's locked:

- Same-ID forces an explicit `stopping` window (#3) because the identity row must survive the PTY-teardown-and-respawn gap
- Same-ID forces `restartCount` + `lastRestartAt` (durable, #1) which terminal-rendering consumes for its scrollback divider-marker (`--- restarted HH:MM (×N) ---`) — cumulative across app quit/reopen cycles by design
- Same-ID produces the observed trap: "two PTY handles briefly claim one session UUID" — resolved by #3's promise chain + status gate
- Ephemeral vs durable state split (#3 `stopping` ephemeral, #14 `exitReason` ephemeral) all flow from persistence-layer's durable-only discipline

**The native-module cost discipline** (tree-kill over Windows Job Objects, #2) is the **same economic rule** that produced JSON over SQLite in persistence-layer. Both choices share the same trigger shape: native-build cost is paid only on concrete observed failure, not speculative future scale. The project is accumulating a consistent "don't pre-pay native-module complexity" pattern across nodes.

**The warn-don't-block lineage** — already the architectural invariant owned by ipc-architecture — shows up here as three-way consistency: (a) `PTY_STOPPING` silent-discard (#11), (b) Ctrl+W three-strike toast (#9), (c) folder-missing greyed-state-plus-rebind UX (#4). All three are refusals to use a blocking modal when the state is recoverable or self-explanatory.

**The `pty.write('\x03')` inline comment** (#8) is unusual for a decision record to mandate, but the "correction to POSIX SIGINT" is such a predictable future edit that defense-in-depth (explicit comment + alternatives-table entry here) is proportionate.

### Implications
**For already-decided upstreams:**
- `ipc-architecture` — `interruptSession`, `PTY_SPAWN_FAILED`, `killAllSessions(timeoutMs?)` signature, `PTY_STOPPING` consumption all consumed as decided
- `persistence-layer` — `restartCount` + `lastRestartAt` + `restoreError` + `models[]` fields land in the locked v1 schemas; `env`, `exitReason`, `pid`, `status`, `lastActivityAt` confirmed as never-persisted (durable-only split honoured)
- `electron-shell-packaging` — `minimumSystemVersion: "10.0.17763"` consumed; winpty-off documented in node-pty config

**For downstream `explored` nodes (unblocks all five):**
- `status-detection` — consumes raw byte firehose + `exit` event from this manager (co-located in main); `exit` is the status hard-freeze trigger; post-exit bytes logged but suppressed from status emitter
- `terminal-rendering` — Ctrl+C passthrough (focused pane) + `interruptSession()` (unfocused / context-menu) are complementary paths producing the same `\x03` byte; `restartCount` sources the scrollback divider-marker text
- `new-session-dialog` — `spawn()` signature + model-field `null` semantic + argv-split contract locked
- `session-overview-bar` — `exitReason` drives tile dwell policy (5min / 2min / indefinite+red); `stopping` tile render; `restoreError` tile render
- `session-history-sidebar` — same-ID restart identity resolved; greyed row + Rebind/Remove context menu; click-to-restart uses existing `restartSession(sessionId)` IPC

**For shared-concern nodes:**
- `build-toolchain` — `tree-kill` in dependency manifest; Windows Job Objects native upgrade path documented
- `layout-engine` — `resizePane()` single-caller invariant for `pty.resize()` locked as enforceable constraint
- `input-focus-management` — Ctrl+Shift+K/W alias pair + Ctrl+W three-strike + disabled-state-during-stopping consumed as locked

**Ready-criteria check:** decision documented, all open questions resolved, all cross-node implications propagated. Node promoted to `decided` per user scope for this session.

---

## Notes
**Capabilities**
- Create session: spawn PTY process in chosen folder with an arbitrary command string (any agent CLI, dev server, build watcher, plain shell). Empty Command resolves to user's default shell — see Path B re-scope notice in Decision section.
- Name session: manual or auto from folder name; editable later
- Kill / restart: force-terminate; restart in same folder with same command
- Folder binding: each session knows its cwd, shown in UI, used on restart
- Restore on app launch: metadata loaded from persistence; PTY does **not**
  auto-restart, only on explicit user request

**Runtime state model (fields per session)** _(updated 2026-04-19 explore — durable vs ephemeral split per persistence-layer)_

_Durable (persisted to `sessions.json`):_
- `id` (UUID)
- `name` (string — user-set or folder-derived)
- `folderPath` (absolute cwd)
- `command` (string — full command string the user entered, e.g., `"claude --model opus"`, `"npm run dev"`, `"pwsh"`. Empty string means "user submitted with empty Command field"; restart resolves via `defaultShell` / auto-detect at restart time, NOT at first-spawn time, so a user changing `defaultShell` later affects restarts of empty-command sessions.) _(added 2026-04-27 Path B; replaces retired `model` field)_
- ~~`model` (string | null)~~ _(RETIRED 2026-04-27 Path B — Claude-specific concept; full command line now lives in `command` field above. Migration: any pre-existing session record with `model` value gets it appended to `command` via `command + " --model " + model` at one-shot read-time transform in the Zod migration pipeline; field then dropped.)_
- `createdAt` (DateTime)
- `isPinned` (boolean — sidebar pin)
- `pinOrder` (number | null)
- `restartCount` (number, default 0) _(added 2026-04-19 — increments on each same-ID restart)_
- `lastRestartAt` (DateTime | null, default null) _(added 2026-04-19)_
- `restoreError` (`'folder-missing' | null`, default null) _(added 2026-04-19 — set by launch-time background scan; cleared by rebind)_

_Ephemeral (in-memory only):_
- `pid` (number | null — null when not running)
- `status` (enum: `active | waiting | idle | error | stopping | stopped`) _(`stopping` added 2026-04-19 as explicit restart-transition state)_
- `exitReason` (`'natural-0' | 'user-kill' | 'crash-nonzero' | null`) _(per session-overview-bar 2026-04-19 round 2)_
- `lastActivityAt` (DateTime)

**Lifecycle decisions (already locked in project-context)**
- Window close → PTY keeps running (app in tray)
- Full quit → PTY dies with app
- No detached survival

**Exit-reason tracking** _(cross-node requirement from session-overview-bar 2026-04-19 round 2)_
- On PTY exit, the manager must emit one of three exit reasons — not just "exited":
  - `natural-0` — process exited with code 0 (agent finished, user typed `exit` inside PTY, etc.)
  - `user-kill` — exit was triggered by the app's own kill/restart path
  - `crash-nonzero` — process exited with a non-zero code and the exit was NOT app-initiated
- Derivation is cheap: app-initiated kills are tagged by the caller (the manager fires them, so it knows); otherwise decide from node-pty's `exit` event — `exitCode === 0 ? natural-0 : crash-nonzero`.
- Consumer: `session-overview-bar` uses exit reason to drive stopped-session dwell policy — natural=5min in bar, user-kill=2min, crash=indefinite + red until dismissed. Without this distinction the bar cannot differentiate a completed task from a problem needing attention.
- Implication for the runtime state model: `status: 'stopped'` alone is insufficient. Add `exitReason: 'natural-0' | 'user-kill' | 'crash-nonzero' | null` to the in-memory runtime record (ephemeral — not persisted per persistence-layer's durable-only split; reason is user-visible only for the dwell window).

**Exit event is also the hard-freeze trigger for `status-detection`** _(re-affirmed 2026-04-19 from status-detection explore)_
- The same PTY `exit` event that carries the exit reason is also what the detector uses to freeze the session's status at `stopped`. Detector behaviour on this event: status flips to `stopped`, one final status-change event is emitted, no further status transitions fire for that sessionId regardless of any byte stream that keeps arriving.
- Post-exit bytes continue to the winston logger (tagged `"post-exit-bytes"`) for debugging but are suppressed from the status emitter.
- This re-affirms pty-session-manager's position as the detector's sole event source: byte stream and exit events. No other input crosses the boundary; raw byte firehose does NOT cross IPC (detection lives in main, co-located with the manager).

**Open questions** _(all resolved 2026-04-19 — see Exploration Outcomes below)_
- ~~On restart, preserve scrollback buffer? Or fresh terminal?~~ → **fresh**. Scrollback resets on restart. Same-ID restart preserves identity, not PTY state.
- ~~What happens if target folder is deleted/unmounted between launches?~~ → **greyed-out + rebind**. `restoreError: 'folder-missing'` durable field; background scan on launch (non-blocking); right-click Rebind in sidebar.
- ~~Model dropdown: hardcoded list, or fetched from `claude` CLI?~~ → **hybrid**: `settings.json.models[]` defaults + "Other…" free-text in New Session Dialog. `spawn(model)` accepts raw string, CLI validates.

---

**Exploration outcomes (2026-04-19 /architector:explore)**

_Leans below are decide-ready; not yet locked via /architector:decide._

**1. Restart semantic = same-ID**
Restart preserves the session UUID. PTY instance and scrollback reset; identity row persists.
- New-ID / archived-link rejected: creates a new sidebar row per restart, breaking the user mental model ("I restarted the same thing — why is there a new entry?").
- Downstream: session-history-sidebar renders one row per session; status flips `stopped → stopping → active`.
- Durable state adds `restartCount` (default 0, increments per restart) and `lastRestartAt` (DateTime | null). Rare writes — fit the durable-only persistence model without schema shock.
- Scrollback buffer does **not** survive restart — fresh terminal every time. The `serialize` addon scrollback-restore applies to session revival (load from disk), not to restart.

**2. Process-tree kill = `tree-kill` for MVP; Windows Job Objects as named upgrade path**
`process.kill(pid)` only terminates the direct child on Windows. `claude` grandchildren (node, git, ripgrep) survive and hold file locks.
- MVP: `tree-kill` npm package. Pure JS, walks `wmic` on Windows. No native build surface — matches the pattern established by persistence-layer (JSON over SQLite, minimise native deps).
- Upgrade path: **Windows Job Objects** — OS-level grouping; killing the job kills the entire tree atomically. Requires a native addon.
- **Upgrade trigger:** zombie processes or file-lock issues surface in real use. Not before — the native-build cost category is the same as `better-sqlite3` (ABI-per-Electron rebuild, ASAR-unpack, CI step) and is not paid speculatively.
- `CREATE_NEW_PROCESS_GROUP` + `taskkill /T` considered and rejected: process-group semantics on Windows are weaker than Unix; `tree-kill` is better understood.

**3. Restart state machine = explicit `stopping` status + promise chain**
Same-ID restart creates a real window during async ConPTY teardown where two PTY handles could briefly exist for one session UUID.
- New status value: `stopping`. State transitions:
  - `active → stopping → active` (successful restart)
  - `active → stopping → stopped` (restart failed — spawn error)
  - `active → stopping → stopped` (user cancelled during stopping window, if UI exposes this)
- Implementation: a single in-flight promise per session chains kill → `exit` event → respawn. Concurrent restart calls await the same promise.
- Promise alone = invisible logic, hard to debug if ConPTY teardown stalls. Status alone = race window. Both are needed.
- UI behaviour during `stopping`:
  - Overview Bar: greyed tile + spinner glyph, **no pulse animation**.
  - Sidebar: greyed row.
  - Kill and Restart buttons disabled.
  - IPC commands for this sessionId rejected with `PTY_STOPPING` error code.
- Timeout: 3s on the kill → `exit` transition; force-kill if it hangs.
- **`stopping` is ephemeral** — in-memory runtime state and a status-change IPC event only. Never written to `sessions.json`. Persistence schema has no `stopping` field by design. Mirror-noted explicitly in `ipc-architecture.md` to prevent future confusion about the missing schema entry.

**4. Unrestorable folder = greyed-out + rebind affordance**
Session's `folderPath` missing on launch (drive unmounted, folder deleted, VPN share offline, WSL distro not running).
- New durable field: `restoreError: 'folder-missing' | null` on sessions.json. Rare write — only on scan-discovery or rebind.
- Launch check = **background scan after UI render**, not blocking pre-render. Sessions update progressively as the scan completes; avoids startup latency on large history lists.
- Auto-archive rejected: destroys user intent on transient unmount (sleeping laptop + USB drive, VPN dropped, WSL woke late).
- Lazy discovery rejected: overview-bar tiles would silently fail on restart click.
- UX:
  - Overview Bar tile: greyed, `○` idle glyph, no pulse, hover shows `"Folder not found: {path}"`.
  - Sidebar row: greyed, same tooltip, right-click context menu exposes **"Rebind to new folder…"** (folder-picker → updates `folderPath`, clears `restoreError`) and **"Remove session"**.
  - Restart blocked while `restoreError` set — button disabled with tooltip `"Folder missing — rebind first"`.
- Transient unmount self-heals: if the folder reappears on next launch (VPN back, USB remounted, WSL woke), next background scan clears the error automatically — no user action needed.

**5. Minimum Windows version = Win10 1809+ (build 10.0.17763)**
- ConPTY only. winpty fallback **explicitly disabled** in node-pty config — documented as a conscious decision with the build number reference, not a default omission.
- Rationale: covers ~98% of active Win10/11 installs. Win7/8/8.1 are EOL and not a realistic user base for a Claude Code dev tool. winpty introduces a second PTY backend with different Ctrl+C semantics, resize behaviour, and colour handling — doubles the integration test matrix for no proportional benefit.
- Cross-node: `electron-shell-packaging` sets `minimumSystemVersion: "10.0.17763"` in electron-builder config; `e2e-testing`'s `windows-latest` runner (Win Server 2022) is above the floor — no matrix expansion needed.

**6. Model list source = hybrid (settings + free-text)**
`claude` CLI does not expose a stable `--list-models` machine-readable output.
- `settings.json` gains `models: string[]` with current known models as defaults.
- New Session Dialog: dropdown populated from `settings.json.models` + **"Other…"** option at the bottom revealing a free-text field.
- `pty-session-manager.spawn(model: string | null)` — accepts raw string, performs **no validation**. `null` means no `--model` flag passed to the CLI. If the model doesn't exist, Claude CLI surfaces the error in the terminal output; validation is the CLI's responsibility, not ours.
- User flow for preview/experimental models:
  - Ad-hoc: type via "Other…" in the dialog.
  - Repeated use: add to the `models` array in `settings.json`.

**7. Environment inheritance = full inherit + central redact list at serialize boundaries**
- Inheritance: `process.env` passed straight through to `node-pty.spawn({ env })`. No allowlist. Proxy vars, locale, and any future Claude CLI dependencies work automatically.
- Filtered allowlist rejected: perpetual maintenance burden for a single-user local tool. The real threat is *log leakage*, not *process leakage*.
- **Redaction at every serialize boundary:** logger, crash handler, future support-bundle export. Single utility in `shared/`:
  ```ts
  export function redactEnv(obj: Record<string, unknown>): Record<string, unknown>
  ```
  Takes any object, returns a copy with keys matching the redact list replaced with `"[REDACTED]"`.
- Redact list: `ANTHROPIC_*`, `*_API_KEY`, `*_TOKEN`, `*_SECRET`, `AWS_*`, `GITHUB_TOKEN`.
- `redactEnv` is called **explicitly** at each boundary, never inline in business logic.
- Env **never** written to `sessions.json` — spawn-time only, not durable state. No schema entry needed in persistence-layer.

**8. User-initiated interrupt = `interruptSession(sessionId)` IPC command**
- Mechanism: `pty.write('\x03')` — literal Ctrl+C byte written to the PTY stdin.
- **NOT** `process.kill(pid, 'SIGINT')` — POSIX signals do not map to ConPTY on Windows. This distinction must be captured as an inline code comment to prevent future "correction" to the POSIX form.
- Exposed via right-click context menu on:
  - Overview Bar tile
  - Sidebar session row
- Fits the existing multiplexed IPC protocol (sessionId in payload, same fan-out architecture as other PTY commands).
- Value: directly implements the core product promise — interrupt a runaway agent without first focusing its terminal. Cost: ~10 lines.

**Cross-node propagation summary** _(mirror-noted in each target)_

| Target node | Change |
|---|---|
| `persistence-layer` | `sessions.json` v1 gains `restartCount`, `lastRestartAt`, `restoreError`. `settings.json` v1 gains `models: string[]` (5 v1 fields total). |
| `session-overview-bar` | `stopping` tile render (greyed + spinner, no pulse); `restoreError` tile render (greyed + `○` + "Folder not found" tooltip). |
| `session-history-sidebar` | Restart-identity shared-concern resolved (same-ID); greyed row + Rebind/Remove context menu. |
| `electron-shell-packaging` | `minimumSystemVersion: "10.0.17763"`; winpty-off in node-pty config documented as conscious decision. |
| `new-session-dialog` | Dropdown + "Other…" UX; `spawn(model: string \| null)` signature contract. |
| `ipc-architecture` | New command `interruptSession(sessionId)`; new error code `PTY_STOPPING`; explicit note that `stopping` is ephemeral (status-change IPC event only, never persisted). |
| `build-toolchain` | `tree-kill` added to deps (pure JS, no native surface). Windows Job Objects named upgrade path documented with native-build cost category matching better-sqlite3. |
| `input-focus-management` | Kill/Restart disabled during `stopping`; "Rebind to new folder…" context menu item. |

---

**Mirror-notes from input-focus-management 2026-04-19 explore**

**Ctrl+Shift+K and Ctrl+Shift+W are aliases — both call `killFocusedSession()`.**

- Ctrl+Shift+K is the primary kill accelerator (sourced from this node's mirror-note on input-focus-management).
- Ctrl+Shift+W was added in input-focus-management's explore to catch users with browser-style muscle memory (Ctrl+Shift+W closes tab in several browsers). Same action, different key — no behaviour divergence.
- **Implementer constraint:** MUST NOT split into two handlers. One `killFocusedSession()` function; two registered keybindings point to it in the `hotkeys.ts` table.
- **Disabled-action state during `stopping` applies to both aliases identically.** The action-registry entry is the single source of truth; both keybindings consult it. A user pressing either during `stopping` gets a no-op (not a beep, not a toast) — the UI disabled state is itself the feedback. Same rule as the existing Kill/Restart/Interrupt disabling during `stopping`.
- Ctrl+W (unmodified, no Shift) is NOT an alias. It is swallowed by `before-input-event` and surfaces a warning toast _"Did you mean Ctrl+Shift+K to kill session?"_ for the first 3 occurrences (in-memory count), then silent no-op. Electron's default close-window-on-Ctrl+W is thereby neutralised without binding a destructive action to a single unmodified key.

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

**`spawn()` contract adjustment — receives an argv-split string; no shell interpretation.**

- **Signature:** `spawn(command: string, model: string | null, folderPath: string, ...): Promise<Session>` where `command` is a single space-separated string (e.g. `"claude --model opus"`). Internal handling: `command.trim().split(/\s+/)` → `[cmd, ...args]` → passed to `node-pty.spawn(cmd, args, { cwd: folderPath, ... })`.
- **No shell interpretation.** `&&`, `||`, `|`, `;`, `>`, `>>`, `<`, backticks, `$()`, newlines — none are honoured. They would be passed as literal argv tokens and either silently misbehave or error cryptically.
- **Trust-validated-input idiom: shell-operator rejection lives at the dialog, NOT in `spawn()`.** New-session-dialog performs field-level validation on blur + on launch (error: _"Shell operators are not supported. Use a plain command with arguments (e.g. `claude --model opus`)."_). The manager trusts the input it receives. Matches the locked model-validation-is-CLI's-job idiom (no validation of `model` string either; claude CLI surfaces unknown-model errors in terminal output).
- **Folder-exists validation similarly lives at the dialog** (`fs.existsSync` + `fs.statSync(path).isDirectory()` pre-submit). The manager does NOT re-validate — folder-disappearance between submit and spawn is rare enough to accept the PTY-spawn-fails path. Orthogonal to launch-time `restoreError: 'folder-missing'` scan which covers cross-launch folder disappearance.
- **Known limitation (documented, not fixed):** argv split via naive `split(/\s+/)` does NOT preserve spaces inside quoted argument values. `claude --system "You are helpful"` splits into 5 tokens, not 3. MVP-acceptable — command field is power-user surface; multi-word system prompts go via env vars or settings. **Named upgrade path:** `string-argv` npm (~1KB, pure JS) drop-in replacement if quoted-arg support becomes concrete need.
- **Default command** now comes from `settings.json.defaultCommand: string` (default `"claude"`); persistence-layer v1 field count 12 → 13. Dialog pre-fills from this; user edits per-session.

---

**Mirror-notes from session-history-sidebar 2026-04-19 explore**

_No new IPC commands or contract changes — this-node's existing surface is sufficient for sidebar operations._

- **Click-to-restart on sidebar row** uses the existing `restartSession(sessionId)` IPC (already locked as part of the same-ID restart contract). Status transitions `stopped → stopping → active`; scrollback divider injection is handled by terminal-rendering per its own lock. No sidebar-specific command needed.
- **"Remove session" from sidebar context menu** uses the existing session-delete Store-facade write (renderer → main via existing IPC). Sidebar adds a 5s undo-toast UX around the operation, but the delete path itself is unchanged: `undoStash` is an in-memory renderer-side buffer; on Undo click the renderer re-calls the Store-facade create path with the captured record. No main-side holding pattern, no new IPC command.
- **Drag-to-reorder within pinned region** writes via existing Store-facade update path (`updatePinOrder` or equivalent session-patch call). No new IPC; no new main-side handler.
- **Click on `restoreError: 'folder-missing'` session** remains read-only inspect (no spawn attempt); Rebind CTA continues to use the existing Rebind IPC path already locked in this node's original mirror-note for folder-missing sessions. Consistent with overview-bar tile-click semantics (one mental model across both surfaces).
- **Retention-window eviction** is enforced at the Store-facade write boundary (not IPC-driven) — sessions aged out of 90d/500-row are hard-deleted by the same path that serves the "Remove" action. Persistence-layer's 3-snapshot rotation is the only disaster-recovery path (no per-session undo for auto-eviction).

Consistency confirmation: single-click on a stopped session = restart is identical between sidebar and overview-bar. One mental model; one IPC path.

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_ipc-architecture is now the authoritative owner of the error-handling strategy. Two impacts on this node:_

- **New error code: `PTY_SPAWN_FAILED`** (domain `PTY_*`). Added to the v1 catalogue for node-pty throws at spawn time (permissions, missing command, chdir denied). `cause` field on the envelope carries the underlying error text. Renderer consumption per ipc-architecture matrix: dialog field-error (if spawn originated from new-session-dialog) OR inline terminal message (if from session restart). Existing codes owned by this node (`PTY_NOT_FOUND`, `PTY_STOPPING`) remain unchanged in shape; they gain formal consumption rules (silent-discard for `PTY_STOPPING`, brief toast + refresh for `PTY_NOT_FOUND`) in the central matrix.
- **`killAllSessions(timeoutMs?)` v1 API signature LOCK — timeout parameter is day-one, not retrofit.**
  - **Signature:** `killAllSessions(timeoutMs?: number): Promise<void>`
  - **Default:** no timeout — normal user-initiated shutdown path (existing e2e-testing + tray-quit consumers pass no argument; wait indefinitely).
  - **`mainErrorHandler` passes `3000`** during orderly-shutdown sequence from `uncaughtException` / `unhandledRejection`.
  - **Critical behaviour:** on timeout exceeded, the function **MUST RESOLVE (NOT REJECT)**. `mainErrorHandler` proceeds to `app.exit(1)` regardless of whether all PTYs confirmed death; remaining processes are OS-swept on parent death. Rejection would leave the shutdown sequence stuck.
  - **Implementer must not design `killAllSessions` as fire-and-forget void with no completion signal.** Promise resolution is the handshake that gates the next shutdown step. Design-in the completion signal from v1 — this is NOT a retrofit-later.

**Surface rules for all PTY_* codes: see ipc-architecture's consumption matrix.** Do not duplicate surface rules locally.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Process-tree kill on Windows** — `process.kill(pid)` terminates only the direct child. Any grandchildren `claude` spawned (node, git, ripgrep) survive and hold file locks.
  _Context: Unix has process groups (`kill -- -pgid`); Windows does not. Options: `tree-kill` npm package (walks wmic), Windows Job Objects via a native addon (clean, but adds native build surface), or setting `CREATE_NEW_PROCESS_GROUP` and using `taskkill /T`. `tree-kill` is the pragmatic default._

- **Restart semantics: same-ID or new-ID?** — Does "restart" mutate the existing session (keep UUID, keep history row, reset PTY + scrollback) or archive the old and create a new linked record?
  _Context: Same-ID is what users usually mean, but it entangles "session" and "PTY instance" — history, status timelines, and log file naming all need to reason about "this session has been restarted N times." New-ID is cleaner but breaks the mental model. Pick one and commit, because every downstream node assumes an answer._

- **Spawn-before-prev-dead race** — User hits restart, OS hasn't released the PTY handle yet, new spawn starts. What guards against two PTY handles briefly claiming the same session?
  _Context: On Windows especially, PTY teardown is async. Typical fix: state machine with explicit `stopping` status; reject new spawn until `stopped` event lands; timeout + force-kill if it hangs._

- **Target folder missing on restore** — App launched, metadata says session was in `D:\project-x`, folder deleted or on unmounted drive. What's the UX?
  _Context: Options: (a) auto-archive unrestorable sessions, (b) show session greyed-out with "folder missing" marker, allow user to rebind, (c) attempt spawn and surface the OS error. (b) is most respectful of user intent._

- **Model dropdown source** — Hardcoded list (stale), config-file list (user-maintained), or CLI discovery (API contract with `claude`).
  _Context: `claude` CLI does not currently expose a stable `--list-models` machine-readable output. Pragmatic path: maintained list in config with `"other…"` option that reveals free-text input. Avoid silently dropping a typed model name — pass it through so users on preview models aren't blocked._

- **Environment variable inheritance policy** — Should spawned PTY get the user's full env, or filtered?
  _Context: Claude CLI may need `ANTHROPIC_API_KEY` / auth tokens from env. Full inheritance is simplest, but leaks sensitive vars to logs if you ever log the spawn config. Pragmatic: inherit by default, maintain a logging redact-list, never serialise env to persistence._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Credential handling** — `claude` authentication currently lives in user's env / config; this app doesn't need to own it, but must not accidentally leak it in logs, crash reports, or persistence snapshots. Worth an explicit redact-list.

- **Windows path normalisation** — UNC paths (`\\wsl$\Ubuntu\home\...`), junction/symlink resolution, and network drives each behave subtly differently under `node-pty`'s `cwd` option. Worth testing early, not discovering at user report time.

### Gotchas
Common mistakes or misconceptions in this area:

- **ConPTY vs winpty** — `node-pty` on Windows 10 1809+ uses ConPTY (kernel-supported), older falls back to winpty (shim). Behaviour differs slightly — colour handling, resize semantics, signal forwarding. State a minimum Windows version and don't pretend both backends are equivalent.

- **SIGINT on Windows is not SIGINT** — Ctrl+C to a ConPTY session works via console control events, not POSIX signals. If you expose "interrupt this session" as a menu item, it must go through `pty.write('\x03')` or the ConPTY-specific API, not `process.kill(pid, 'SIGINT')`.

- **Killing a PTY ≠ process cleanup guarantee** — Even with tree-kill, orphaned zombie processes are possible if the user's workflow spawned background daemons. Expose a "nuclear option" in UI (kill by name/folder) or accept that users will occasionally need Task Manager.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. What is the authoritative restart semantic (same-ID vs new-ID)? Document in this node.
2. What process-tree-kill mechanism will we use (`tree-kill`, job objects, other)?
3. Where does the model list live (hardcoded / config file / runtime)?
4. What is the policy for unrestorable sessions on launch?
5. What is the minimum supported Windows version?

## Connections
_Mapped: 2026-04-18 via /architector:map_

**Depends on** (must be decided/ready before this can resolve):
- `electron-shell-packaging` — tray/quit lifecycle hooks (`before-quit`, `window-all-closed`) shape PTY teardown order
- `ipc-architecture` — every PTY command (spawn/kill/resize/write) and every PTY event (output/status/exit) crosses IPC
- `persistence-layer` — session metadata (id, name, path, model, timestamps, isPinned) is stored and restored on launch

**Blocks** (depends on this):
- `status-detection` — consumes PTY output stream and exit events
- `terminal-rendering` — renders the live PTY byte stream into xterm.js
- `new-session-dialog` — spawn handoff; dialog collects params, manager creates the PTY
- `session-overview-bar` — tiles represent live sessions; creation/kill events drive tile add/remove
- `session-history-sidebar` — restart semantics (same-ID vs new-ID) decided here, consumed there

**Shared concerns**:
- `session-history-sidebar` — restart-identity rule must be the same answer in both nodes (**resolved 2026-04-19:** same-ID)
- `build-toolchain` _(added 2026-04-19)_ — `tree-kill` added to dependency manifest (pure JS, no native surface). Windows Job Objects documented as named upgrade path — trigger: zombie processes or file-lock issues in real use. Upgrade cost category matches `better-sqlite3` (ABI rebuild per Electron version, ASAR-unpack, CI step); pay only when `tree-kill` demonstrably fails.
- `layout-engine` _(added 2026-04-19 from layout-engine explore)_ — **`resizePane()` single-caller invariant**: `pty.resize(cols, rows)` may ONLY be called from layout-engine's `resizePane()` utility, never from pty-session-manager directly or anywhere else in the codebase. Paired with the equivalent `xterm.resize()` constraint mirrored in terminal-rendering. Enforced by ESLint `no-restricted-syntax` rule on the `pty.resize` call-site, or inline invariant comment plus a grep-based single-call-site test. Violation symptom: PTY column count drifts from xterm visual extent — wrap artefacts, TUI corruption. Layout-engine fires exactly one `pty.resize()` per affected pane on divider-drag `mouseup` (not per-mousemove — ConPTY renegotiates columns on each call and TUIs redraw badly under fast-repeated resize storms).
- `terminal-rendering` _(added 2026-04-19 from terminal-rendering explore)_ — two touchpoints. (1) **`interruptSession(sessionId)` IPC command + Ctrl+C-PTY-passthrough are complementary, not conflicting.** When a terminal pane is focused, xterm.js passes Ctrl+C to the PTY natively (no app-level interception). When a terminal pane is not focused, or the user triggers interrupt via right-click menu / context menu, `interruptSession()` writes `\x03` to the PTY directly. Both paths produce the same byte; no conflict, no double-fire. The `pty.write('\x03')` inline comment from this node's explore (warning against "correction" to POSIX SIGINT) applies equally to both paths. (2) **`restartCount` durable field sources the scrollback divider-marker text.** On each same-ID restart, terminal-rendering injects `\r\n\x1b[2m--- restarted HH:MM (×N) ---\x1b[0m\r\n` into the xterm buffer, where N reads from this node's `restartCount`. Cumulative across app quit/reopen cycles by design (matches the same-ID identity semantic). Data-model exposure: `restartCount` must be readable by the renderer at the moment of restart-complete — already covered by the existing status-change IPC envelope + the durable read from sessions.json; no new surface.

## History
- 2026-04-18 /architector:new — captured as core lifecycle module; persistence and
  rendering split out to their own nodes; tray-keeps-alive, quit-kills decisions recorded
- 2026-04-19 /architector:explore — resolved all 8 suggested-reading questions plus
  two hidden concerns (env inheritance, user-interrupt mechanism) into decide-ready
  leans. (1) Same-ID restart + durable `restartCount` + `lastRestartAt`; scrollback
  resets. (2) `tree-kill` for MVP, Windows Job Objects as named upgrade path with
  zombie/file-lock trigger and better-sqlite3-equivalent native-build cost. (3)
  Explicit `stopping` status + promise chain; UI greyed + spinner + disabled
  buttons; IPC rejects `PTY_STOPPING`; `stopping` is ephemeral (never persisted,
  noted explicitly in ipc-architecture). (4) Greyed-out + rebind for folder-missing;
  new durable `restoreError` field; background scan (non-blocking); transient
  unmount self-heals. (5) Win10 1809+ (build 10.0.17763); ConPTY-only, winpty
  fallback explicitly disabled. (6) Hybrid model list: `settings.json.models[]` +
  "Other…" free-text; `spawn(model)` accepts raw string, CLI validates. (7) Full
  env inherit + central `redactEnv()` utility in `shared/` at every serialize
  boundary (ANTHROPIC_*, *_API_KEY, *_TOKEN, *_SECRET, AWS_*, GITHUB_TOKEN); env
  never persisted. (8) `interruptSession(sessionId)` IPC command writes literal
  `\x03` (not POSIX SIGINT — inline comment mandated to prevent future
  correction); exposed via tile + sidebar context menu. Cross-node propagations
  mirror-noted in 8 targets (persistence-layer, session-overview-bar,
  session-history-sidebar, electron-shell-packaging, new-session-dialog,
  ipc-architecture, build-toolchain, input-focus-management). New shared-concern
  connection build-toolchain ↔ pty-session-manager. Maturity raw-idea → explored.
- 2026-04-27 Path B re-scope (project repositioning to generic agent/CLI session manager) — Part #6 (Model list) RETIRED in full: `settings.json.models[]` and "Other…" free-text mechanism removed; `commandPresets: string[]` added in their place (user-curated full command strings, no Claude-CLI assumption). Part #10 (`spawn()` contract) ADJUSTED: `model: string | null` parameter dropped — new signature `spawn(command: string, folderPath: string, ...)`. Empty-Command resolution rule added: empty string after trim → resolver substitutes `settings.json.defaultShell` if non-null, else auto-resolves to `pwsh.exe` / `%COMSPEC%` (Windows) or `$SHELL` / `/bin/bash` (Unix). Durable session record changes: `model: string | null` field RETIRED; `command: string` field ADDED (one-shot Zod migration concatenates pre-existing `model` value as `--model X` argument into `command` field on first read). All other 12 parts of the bundle remain locked (same-ID restart, tree-kill, stopping promise chain, folder-missing greyed/rebind, Win10 1809+ floor, env passthrough + redactEnv, interruptSession via `\x03`, Ctrl+Shift+K/W aliases, error-codes catalogue, killAllSessions MUST-RESOLVE, resizePane invariant, exitReason). Cross-node propagations: persistence-layer.md schema delta applied (commandPresets added, defaultCommand → defaultShell rename, models retired, 13 → 12 fields); new-session-dialog.md Path B applied (Model dropdown removed, Command field empty default + presets/recents dropdown); 03-new-session-and-overview-bar.md brief touch-up. Maturity stays `decided` (Path B is a refinement of locked decision, not a re-litigation).
- 2026-04-20 /architector:decide — locked 14-part bundle (8 core leans + 6 cross-node commitments absorbed from later explores of input-focus-management, new-session-dialog, ipc-architecture, layout-engine, terminal-rendering, session-history-sidebar — largest bundle lock in the project so far). Core 8: same-ID restart with durable restartCount/lastRestartAt; tree-kill MVP with Windows Job Objects as trigger-gated upgrade; explicit ephemeral 'stopping' status + single in-flight promise chain + 3s kill-timeout force-kill; durable restoreError field + background launch scan + greyed-with-rebind UX (auto-archive + lazy-discovery rejected); Win10 1809+ ConPTY-only (winpty explicitly disabled, not omitted); hybrid models[] + 'Other…' free-text with spawn() no-validation (CLI owns it); full env inherit + redactEnv() at serialize boundaries (allowlist rejected); interruptSession via pty.write('\x03') with mandated inline-comment warning against POSIX SIGINT correction. Cross-node 6: Ctrl+Shift+K/W single-handler aliases + Ctrl+W three-strike swallow; spawn() argv-split string no shell-interpretation + dialog-owned validation; PTY_NOT_FOUND/PTY_STOPPING/PTY_SPAWN_FAILED catalogue + ipc-architecture's matrix is authoritative; killAllSessions(timeoutMs?) MUST-RESOLVE-NOT-REJECT day-one signature; resizePane() single-caller invariant for pty.resize(); three-value exitReason (natural-0 / user-kill / crash-nonzero) driving overview-bar dwell policy. Three alternatives rejected on record with sharpened triggers: New-ID restart (revisit if sidebar shows per-restart detail); Windows Job Objects day-one (revisit on concrete zombie/file-lock/MCP-subprocess failure, sharpened to 3-way OR trigger); filtered env allowlist (maintenance burden > leak risk for single-user local tool). Native-module cost discipline (tree-kill > Job Objects) mirrors persistence-layer's JSON > SQLite on the same economic rule — accumulating project pattern. Unblocks status-detection, terminal-rendering, new-session-dialog, session-overview-bar, session-history-sidebar. Consumes decided upstreams ipc-architecture (interruptSession + PTY_* + killAllSessions), persistence-layer (schema fields), electron-shell-packaging (minimumSystemVersion). Maturity explored → decided.
