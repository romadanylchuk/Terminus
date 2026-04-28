# Idea: New Session Dialog
_Created: 2026-04-18_
_Slug: new-session-dialog_

## Description
UI flow for starting a new PTY session. Triggered from toolbar or hotkey, walks
the user through folder selection, naming, and an optional Command (any CLI,
shell, or executable string), then hands off to PTY Session Manager to spawn the
process. Empty Command on submit resolves to the user's default shell.

_Repositioned 2026-04-27 (Path B): the Model dropdown was retired; what was
"folder + name + model + command" is now "folder + name + command" with
`commandPresets` + recent-commands as a Command-field dropdown. See Path B
re-scope notice in the Decision section._

## Decision
_Decided: 2026-04-23; Path B re-scoped 2026-04-27_

### Path B re-scope notice (2026-04-27)
Following project repositioning to generic agent/CLI session manager, the dialog's
field structure was simplified:

- **Model dropdown RETIRED** in full. The hybrid `settings.json.models[]` defaults
  + "Other…" free-text mechanism was Claude-CLI-specific; other agent CLIs use
  different flags, plain shells / dev servers / build watchers have no model
  concept. Removed from the UI; the underlying settings field also retired (see
  persistence-layer schema delta).
- **Command field default behaviour CHANGED** (was Lean #9 "pre-filled from
  `settings.json.defaultCommand` default `\"claude\"`"). New behaviour: Command
  field renders **empty by default**. On submit with empty Command, the spawn
  resolver fills in `settings.json.defaultShell` if non-null, else auto-resolves
  to the user's shell (`pwsh.exe` if on Windows-PATH else `%COMSPEC%`; `$SHELL`
  on macOS/Linux, fallback `/bin/bash`).
- **Command field gains a presets+recents dropdown.** Same UX shape as the
  folder-field's recent-paths dropdown (α): when Command field is focused and
  empty (or has caret-at-start), a dropdown shows
  `[settings.json.commandPresets, ...distinct-recent-commands-from-sessions.json]`,
  arrow keys navigate, Enter selects + moves focus to the next field. Replaces
  the visual real-estate the Model dropdown used to occupy. Sort order: presets
  first (user-curated, intent-bearing), then recents (derived, MRU). Cap each at
  10 for symmetry with recent-paths.
- **Entry-point (c) Duplicate prefill simplified** — was "source path + name-suffixed (N+1) +
  source model"; now "source path + name-suffixed (N+1) + source command" (the
  Command string carries any flags the source had, including any model-flag the
  user typed — no separate model concept to carry).
- **Entry-point (d) toolbar Recent prefill simplified** — same logic: source's
  `command` is the prefill, no separate model.
- **Tab order changes** — was "folder → name → model → command"; now "folder →
  name → command". One fewer field; one fewer Tab stop.
- **Lean #11 shell-operator error message** updated to drop the `claude --model
  opus` example; now reads _"Shell operators are not supported. For arguments
  with spaces, update the command after launch."_ (the second sentence already
  exists; the example was the only Claude-leaning fragment).
- **Sessions.json schema** — durable session record gains `command: string`
  field (replaces retired `model: string | null`). One-shot Zod migration
  concatenates any pre-existing `model` value as `--model X` argument into the
  `command` field on first read; field then dropped.

All other lean decisions remain locked. Read this notice as the authoritative
summary for the Path B portions; the original 14-lean text below remains as the
historical decision record with superseded fragments marked.

### What Was Decided
14-lean bundle locked across three clusters _(Leans 9–11 partially superseded
2026-04-27 per Path B re-scope above)_.

**Cluster 1 — Dialog shape & entry points**
1. Modal, full-stop. Inline rejected — composes cleanly with `focus-trap` + `returnFocusOnDeactivate` + modal-open flag; inline dissolves those locks for marginal benefit.
2. Four entry points all prefill the modal; none bypass it: (a) Ctrl+T — empty; (b) `+` button — empty; (c) Duplicate context menu — source path + name-suffixed " (N+1)" + source command [_was "+ source model"; updated 2026-04-27 Path B_], `isDirty=true` at mount; (d) toolbar Recent dropdown — last-used params (path + command), cursor on name field, Enter to launch.
3. Unified field-level error surface — never toast-only for dialog validation. Toasts are reserved for transient background-event notifications.
4. Unified focus lifecycle — `focus-trap` npm activates on every dialog mount; `returnFocusOnDeactivate: true`; Esc closes; Enter launches.

**Cluster 2 — Field behaviour & validation**
5. Name-field dirty flag — auto-filled from folder basename; sticky (`isDirty=true`) once the user types; folder change mid-dialog only refreshes name if `isDirty===false`.
6. Duplicate-name suffix auto-advance — query `sessions.filter(folderPath===src).map(name)`, find max `(N)`, use `N+1`. O(|sessions-in-folder|); runs at dialog mount.
7. Folder validation on submit — `fs.existsSync(path) && fs.statSync(path).isDirectory()` before `spawn()`; field-level errors for missing/file-not-dir. Windows chdir-permission edge case deferred to PTY spawn failure (CLI-validates idiom).
8. Same-folder simultaneous sessions — warn, don't block. Yellow banner + "Launch anyway" (primary) + "Focus existing session" (secondary, calls `focusSession` IPC). Preserves legitimate multi-session workflows.
9. ~~Command field visible in MVP, pre-filled from `settings.json.defaultCommand` (default `"claude"`)~~ _(REVISED 2026-04-27 Path B)_ — Command field is visible in MVP, **empty by default**. Empty submit resolves via `settings.json.defaultShell` (renamed from `defaultCommand`; default `null` = auto-resolve to user's shell). Field gains a presets+recents dropdown (`commandPresets` + distinct-recent-commands from sessions.json). Settings.json field count net change is zero for this dialog: `defaultCommand` retired; `defaultShell` + `commandPresets` added; `models` retired (was Cluster 2 inheritance, not a Lean of this dialog directly).
10. Shell-operator rejection on command field. Detection covers at minimum: `& | ; > < \` $( )`. Field error: _"Shell operators are not supported. For arguments with spaces, update the command after launch."_ The message references the argv-split limitation to set correct expectations without blocking the user on a feature not yet implemented. _(Path B 2026-04-27: prior version of this message had a "`claude --model opus`" example; example dropped since Terminus is now CLI-agnostic.)_
11. argv split = naive `split(/\s+/)` — no shell interpretation; spaces inside quoted arg values are NOT preserved. Documented limitation; `string-argv` npm is the named upgrade path (trigger: concrete user report).

**Cluster 3 — Recent-paths UX**
12. Recent-paths data model derived from `sessions.json` — zero new persistence fields. `store.sessions.getRecentPaths(limit)` = `distinct(folderPath).sort(by MAX(lastRestartAt ?? 0, createdAt) desc).slice(0, limit)`. Auto-syncs with 90d/500-row retention window. **Sort key reflects last spawn/restart, not last interaction or focus event** — live focus changes do not reorder Recent. `lastActivityAt` was rejected as a persisted field (preserves persistence-layer's write-cadence discipline; `settings.json` field count stays at 13); `MAX(lastRestartAt ?? 0, createdAt)` answers "the folder I last activated" with already-persisted data and matches user mental model.
13. MRU ordering, top 10. Frecency rejected (complexity + surprises when high-frequency path outranks a recent one). 10 matches standard "Open Recent" convention.
14. UI surfaces: (α) in-dialog folder-field dropdown (opens when field is empty/caret-at-start; arrow keys navigate; Enter selects and moves focus to name field) + (β) toolbar Recent dropdown — both call `getRecentPaths(10)`. (γ) Tray "Recent" submenu deferred to v0.2 with named trigger: tray discoverability friction point.

### Alternatives Considered
| Option | Why not chosen |
|--------|----------------|
| Inline panel instead of modal | Dissolves focus-trap + returnFocusOnDeactivate + modal-open flag for marginal benefit (<30s dialog-time) |
| Bypass-dialog on recent-path selection | Two error-handling paths for "folder disappeared"; one extra Enter keystroke buys unified surface + focus-trap lifecycle |
| Toast-only error surface | Violates warn-don't-block invariant; dialogs own their errors in-dialog |
| Block same-folder launch | Too restrictive; legitimate multi-session workflows (claude + bash in parallel) would be gated |
| Command field hidden behind Advanced | Discoverability cost > one-line-of-dialog cost; product positioning is general-purpose PTY manager |
| Frecency ordering for recent paths | Adds complexity; surprises users when high-frequency path outranks yesterday's folder |
| Separate `settings.recentPaths` storage | Duplicates data already in `sessions.json`; auto-sync with retention is free |
| `string-argv` dep today | MVP-sufficient without it; add on concrete user report |

### Rationale
All 14 leans emerged from a thorough explore session that resolved every open question and hidden concern. The modal shape composes cleanly with all already-locked contracts (focus-trap, modal-open flag, ipc-architecture error codes). The warn-don't-block principle is applied consistently with every other dialog and notification in the app. Deriving recent paths from `sessions.json` is zero-cost and auto-syncs with the retention window at no maintenance cost.

**Implementation note — getRecentPaths mount-time snapshot:** `getRecentPaths(10)` is called at dialog mount time, not on every keystroke. If the user has the dialog open and launches a session in another pane simultaneously, the recent list will not update mid-dialog. Stale-by-one is not a UX problem at this scale; a live-updating list would add complexity for a race that resolves on next dialog open.

**Implementation note — shell-operator detection scope:** Detection covers `& | ; > < \` $( )` at minimum. Spaces inside quoted arg values are explicitly NOT caught — that is the known naive-split limitation. The field error message deliberately references this: _"Shell operators are not supported. For arguments with spaces, update the command after launch."_

### Implications
- `persistence-layer` _(revised 2026-04-27 Path B)_ — `settings.json` schema delta: `defaultShell: string | null` (default `null`, auto-resolve fallback) replaces the retired `defaultCommand: string`; `commandPresets: string[]` (default `[]`) added; `models: string[]` retired. Field count: 13 → 12. `recentPaths` and `recentCommands` are deliberately NOT stored fields — derived on demand from `sessions.json`. Sessions.json: durable session record gains `command: string` field (replaces retired `model: string | null`); one-shot Zod migration concatenates pre-existing `model` value into `command` as `--model X` argument.
- `pty-session-manager` _(revised 2026-04-27 Path B)_ — `spawn(command: string, folderPath: string, ...)` receives an argv-split string (or empty string, in which case spawn resolves to defaultShell / auto-resolved user shell); dialog owns shell-operator rejection + folder-exists validation; manager trusts validated input. `model` parameter dropped.
- `ipc-architecture` — new `focusSession({ sessionId }): void`; `SESSION_NOT_FOUND` → silent dismiss + optional brief toast; folder-picker cancellation = `{ cancelled: true }` discriminated response, NOT an IpcError.
- `session-overview-bar` + `session-history-sidebar` — context menus on tile and row gain "Duplicate" item.
- `build-toolchain` — `focus-trap` (~8KB) is a runtime renderer dep; `string-argv` is a named upgrade path, not a dep today.
- `electron-shell-packaging` — tray "Recent" submenu deferred to v0.2.

## Priority
core

## Maturity
ready

## Notes
**Flow** _(revised 2026-04-27 Path B)_
1. Trigger — `+` button or Ctrl+T
2. Folder picker — native Electron `dialog.showOpenDialog`
3. Parameters — name field (pre-filled with folder name, editable); Command field
   (empty by default; presets+recents dropdown). No Model field.
4. Launch — Enter or button → PTY spawns; session appears in Overview Bar and Sidebar.
   Empty Command resolves to `defaultShell` / auto-resolved user shell.

**Extras**
- Recent paths — quick-pick from last-used folders, skip the picker
- Recent commands + presets — quick-pick from `settings.json.commandPresets[]` + distinct recent commands from sessions.json
- Duplicate session — clone an existing session's params to run a parallel one
- Empty Command — opens a plain shell in the chosen folder

**Open questions** _(all resolved 2026-04-19 — see Exploration Outcomes below)_
- ~~Model dropdown source — static list, or discovered at runtime?~~ → **resolved 2026-04-19 via pty-session-manager explore: hybrid.** See Mirror-notes below.
- ~~Should duplicate launch in the same folder, or prompt for new folder?~~ → resolved: duplicate opens prefilled modal with source-session folder + " (N+1)" name suffix; user can adjust before launch.
- ~~Validation — block launching on paths that don't exist, or just let PTY fail?~~ → resolved: validate-before-spawn (`fs.existsSync` + `isDirectory`), field-level error surface.

---

**Mirror-notes from pty-session-manager 2026-04-19 explore** _(partially superseded 2026-04-27 Path B)_

- ~~**Model dropdown source = hybrid (`settings.json.models[]` + "Other…" free-text).**~~ _(RETIRED 2026-04-27)_
  Replaced by Command-field presets+recents dropdown sourced from `settings.json.commandPresets[]` + distinct recent commands from sessions.json. No Model concept anywhere in the dialog or schema. Users who run Claude with a specific model type the full string (`"claude --model opus"`) into Command, and optionally save it as a preset.
- ~~**`spawn()` contract signature — `spawn(model: string | null)`.**~~ _(REVISED 2026-04-27 Path B)_
  New signature: `spawn(command: string, folderPath: string, ...)`. Empty Command resolves to `defaultShell` / auto-resolved user shell. No model parameter; if the user wanted a model flag, it's part of the Command string the dialog passes verbatim.
- **Folder validation on submit** — `fs.existsSync(path)` check before handing off to spawn is still warranted for the happy path (folder was just picked / typed). Orthogonal to `restoreError` on launch (that covers folder-disappeared-since-last-launch); this check covers folder-doesn't-exist-at-spawn-time. _(Unchanged.)_

---

**Mirror-notes from input-focus-management 2026-04-19 explore**

The dialog is the **primary modal consumer** of input-focus-management's focus-trap contract. Three lockdown points land here:

- **Focus-trap library = `focus-trap` npm (~8KB, pure JS).** Activates on dialog mount; Tab cycles within dialog focusable elements; Shift+Tab reverses. Hand-rolled rejected on a11y-correctness grounds (disabled-mid-cycle / dynamic-DOM / inert-ancestor edge cases are easy to get wrong). Cross-noted as a `build-toolchain` dep.
- **Esc closes + focus returns.** Esc handler closes the dialog; focus returns to the previously focused pane / tile / row (whatever held focus when the dialog opened). `focus-trap` library surfaces this as `returnFocusOnDeactivate: true`.
- **"Modal open" context flag propagates to every terminal.** While the dialog is mounted, each xterm instance's `attachCustomKeyEventHandler` consults the flag and suppresses PTY key routing — prevents keyboard leakage into background panes while the modal is active.

Also locks the Ctrl+T → dialog → Enter-to-launch keyboard-first flow (was an explicit gotcha in the original triage): Ctrl+T fires from `before-input-event` (main-process dispatch); dialog mounts, focus-trap activates, first field auto-focused; Tab traverses folder → name → command [_Tab order revised 2026-04-27 Path B; was "folder → name → model → command"; Model field retired_]; Enter launches; Esc cancels.

---

**Exploration outcomes — 2026-04-19 (this-node focused)**

_Fourteen decide-ready leans across three clusters (dialog shape & entry points, field behaviour & validation, recent-paths UX). Not yet locked via /architector:decide._

### Cluster 1 — Dialog shape & entry points

**1. Modal, full-stop. Inline rejected.**
- Modal composes cleanly with everything already locked: `focus-trap` library, `returnFocusOnDeactivate`, "modal open" context flag suppressing PTY key routing in background panes, field-level error surface.
- Inline panel would dissolve those locks (focus-trap doesn't apply; "modal open" flag becomes an "inline panel open" flag with more nuance) — for marginal benefit ("see terminal output while configuring" is <30s of dialog-time attention).

**2. Four entry points, all lead to the modal, prefill variation only.**

| Entry | Trigger | Prefill | Initial cursor |
|---|---|---|---|
| (a) Ctrl+T hotkey | `before-input-event` (locked in input-focus-management) | empty | name field |
| (b) `+` toolbar button | mouse click | empty | name field |
| (c) Duplicate (right-click context menu on tile / sidebar row) | menu item → dialog | source path + name-suffixed " (N+1)" + source model | name field |
| (d) Toolbar Recent-paths dropdown | click on recent path | that path + last-used name + last-used model | name field (Enter to launch) |

- **Prefill, not bypass.** Entry point (d) opens the modal with values filled, user hits Enter to launch. **Bypass-dialog rejected** because it creates a second error-handling path for "folder disappeared since last use" (toast vs dialog-field error) — same failure, two different UX. One extra Enter keystroke buys a unified error-handling path and a consistent focus-trap lifecycle.

**3. Unified error-handling surface — field-level, never toast-only.**
- All validation errors (folder-not-found, path-is-file, shell-operator-in-command, duplicate-in-same-folder banner) surface inside the dialog as field-level messages or a banner strip. No "toast + silent-dismiss" path.
- Consistent with the "warn, don't block" principle from input-focus-management's Ctrl+W handling. One approach across the app: dialogs use field errors; toasts are reserved for transient notifications of background events (e.g. Ctrl+W reminder, Tier-3 waiting escalation).

**4. Unified focus lifecycle.**
- `focus-trap` npm activates on dialog mount regardless of entry point; `returnFocusOnDeactivate: true` returns focus to the element that held it before open (pane / tile / sidebar row / toolbar button). Esc closes; Enter launches.

### Cluster 2 — Field behaviour & validation

**5. Name-field dirty flag.**
- Initial value = folder basename. Track `isDirty: boolean` in component state; set to `true` on the first user keystroke in the name field.
- When folder changes mid-dialog, name field refreshes **only if `isDirty === false`**. Once the user has touched the name, their value is sticky.
- Entry point (c) Duplicate sets `isDirty = true` at mount (the " (N)" suffix is user-intent-equivalent — keeps the suffix in place even if the user tweaks the folder after).

**6. Duplicate-name suffix auto-advance on collision.**
- On entry point (c) mount, query `sessions.filter(s => s.folderPath === sourcePath).map(s => s.name)`, find max existing " (N)" suffix, use `N+1`.
- `"project-x"` + `"project-x (2)"` already exist → new name is `"project-x (3)"`. Cheap (O(|sessions-in-folder|)); runs at dialog mount.
- One-keystroke-to-launch discipline preserved — the user never has to manually resolve a name collision.

**7. Folder validation on submit.**
- `fs.existsSync(path) && fs.statSync(path).isDirectory()` before handing to `spawn()`.
- Field-level error surfaces: "Folder not found" (doesn't exist), "Path is a file, not a folder" (exists but wrong type).
- Windows `chdir`-permission edge case (e.g. `C:\Windows\System32` denied to restricted users) — **let PTY spawn fail and surface via terminal output**. Not worth pre-validating at dialog time. Matches the locked "model validation is CLI's responsibility" idiom from pty-session-manager.

**8. Same-folder simultaneous sessions = warn, don't block.**
- Detection: zero-cost query against pty-session-manager's in-memory `sessions` map (already holds `folderPath` for every live session). Runs on dialog open AND on folder-field change.
- UX when duplicate detected:
  - Yellow banner: _"A session is already running in this folder: [session name]"_
  - Primary button: **"Launch anyway"** (enabled, user decides) — preserves valid multi-session workflows (claude + bash in parallel).
  - Secondary button: **"Focus existing session"** (closes dialog, focuses the existing session's pane via new `focusSession()` IPC command — see ipc-architecture mirror-note).
- Consistent with Ctrl+W toast pattern: warn, don't block. One principle across the app. **(a) Block rejected** (too restrictive given legitimate multi-session use cases); **(c) Ignore rejected** (app is in the best position to notice; silent races on `.git/index.lock` are worse UX than a yellow banner).

**9. Command field = visible in MVP; defaults from `settings.json.defaultCommand`.**
- Optional text field in the dialog. Pre-filled from `settings.json.defaultCommand: string` (default `"claude"`). Editable per-session; value passed raw to `pty-session-manager.spawn(command)`.
- **(a) visible field chosen** because "Terminus is a general-purpose PTY manager whose canonical command is `claude`" is deliberate product positioning per project-context.md, not an afterthought. One field is not clutter; it makes the dialog honest about Terminus's architecture.
- **(b) hidden-behind-Advanced rejected** — discoverability cost outweighs the one-line-of-dialog cost.
- **(c) out-of-MVP-scope rejected** — trades away the general-purpose framing.
- **New `settings.json` v1 field: `defaultCommand: string` default `"claude"`**. Brings settings.json v1 total from 12 → 13.

**10. Shell-operator rejection on command field.**
- Terminus spawns via node-pty directly, NOT via shell. Shell operators (`&&`, `||`, `|`, `;`, `>`, `>>`, `<`, `` ` ``, `$()`, newlines) would be passed as literal argv tokens and either silently misbehave or error cryptically.
- **Field-level validation on blur + on launch attempt.** If command contains any shell-operator character, surface error: _"Shell operators are not supported. Use a plain command with arguments (e.g. `claude --model opus`)."_
- `spawn()` receives a trusted argv-split string (naive `command.trim().split(/\s+/)` — see #11).

**11. argv split = naive `split(/\s+/)`; quoted-arg limitation documented; `string-argv` as named upgrade path.**
- `pty-session-manager.spawn()` receives `command: string`, performs `command.trim().split(/\s+/)`, passes `[cmd, ...args]` to node-pty.
- **Known limitation:** spaces inside quoted argument values are NOT preserved (`claude --system "You are helpful"` splits into 5 tokens, not 3). MVP-acceptable given command field is power-user surface; documented as "no spaces inside argument values — use settings.json.models for model selection, env vars for system prompts."
- **Named upgrade path:** `string-argv` npm (~1KB, pure JS) — drop-in replacement inside `spawn()` if quoted-arg support becomes a real pain point. Trigger: concrete user report, not speculative.

### Cluster 3 — Recent-paths UX

**12. Recent-paths data model = derived from `sessions.json`, not stored separately.**
- Implementation: `store.sessions.getRecentPaths(limit: number): string[]` returns `distinct(sessions.map(s => s.folderPath)).sort(by MAX(s.lastRestartAt ?? 0, s.createdAt) desc).slice(0, limit)`.
- **Sort key = `MAX(lastRestartAt ?? 0, createdAt)`** (patched 2026-04-26 — original `lastActivityAt desc` contradicted persistence-layer's ephemeral-list lock; audit surfaced it). Reflects last spawn/restart, not last interaction. Live focus changes do not reorder Recent — intentional, since reordering on focus would require persisting `lastActivityAt` and re-paying the write-cadence cost the persistence-layer decision deliberately rules out.
- **Zero new persistence fields.** No `settings.recentPaths`, no `sessions.recentPaths`, no `lastActivityAt`. `sessions.json` already stores every session's `folderPath`, `createdAt`, and `lastRestartAt` under the 90d/500-row rolling-window retention policy (pinned-exempt) locked in persistence-layer.
- **Automatic sync with session retention**: paths age out of the Recent list when their sessions age out of the retention window. No separate eviction logic to keep in sync.
- (ii) Separate list in `settings.json.recentPaths: string[]` **rejected** — duplicates data already present in sessions.json.

**13. Ordering = MRU, top 10.**
- MRU (most-recently-used) matches user mental model ("the last folder I used"). Frecency (frequency × recency) rejected — adds complexity and surprises users when a high-frequency path outranks a yesterday-morning path.
- Limit = 10. Matches standard "Open Recent" convention (5 is sparse; 20+ is dropdown noise).

**14. UI surfaces = (α) in-dialog folder-field dropdown + (β) toolbar dropdown; (γ) tray submenu deferred.**
- **(α) In-dialog:** when folder field is focused and empty (or has caret-at-start), a dropdown shows top-10 MRU paths. Arrow keys navigate, Enter selects a path (fills folder + last-used name + last-used model, moves focus to name field). Dropdown collapses on selection or blur.
- **(β) Toolbar dropdown** = entry point (d) from lock #2. Opens the dialog prefilled with the selected path's last-used parameters.
- Both surfaces call `store.sessions.getRecentPaths(10)` — one backing function, two UI projections.
- **(γ) Tray "Recent" submenu deferred to v0.2** with explicit named-upgrade trigger: _"Activate when tray discoverability becomes a real friction point."_ Tray already has "show window"; "show window with dialog prefilled" is polish, not MVP-critical.
- **Keyboard flow with (α):** `Ctrl+T → name field → Shift+Tab → folder field → ↓ (opens dropdown) → arrows → Enter (selects path) → Tab → Enter (launch)`.

---

**Open questions (none blocking decide)**

None. All 5 suggested-reading questions resolved (4 by this explore, 1 by pty-session-manager mirror-note); all 2 hidden concerns addressed (same-folder races → warn-don't-block; name auto-fill → dirty flag); all 3 gotchas addressed (recent-paths privacy already covered by persistence-layer's userData LocalAppData lock; keyboard-first flow locked with Ctrl+T → name → Shift+Tab → folder → ... → Enter; command-field shell-operator risk surfaced and validated). Two deliberate no-ops recorded:
- **No `settings.recentPaths` field** — derived from sessions.json.
- **No `string-argv` dep today** — naive split with documented limitation is MVP-sufficient.

---

**Cross-node propagations (mirror-noted in 8 targets)**

- `persistence-layer` — new 13th `settings.json` v1 field: `defaultCommand: string` default `"claude"`. Settings total 12 → 13. Zod schema day-one; no migration. Also deliberate no-op: `recentPaths` is derived from `sessions.json`, not a stored field.
- `pty-session-manager` — `spawn()` contract adjusted: `spawn(command: string, model: string | null)` where `command` is an argv-split string (naive `split(/\s+/)`, no shell interpretation). Command validation (shell-operator rejection, folder-exists) is the dialog's job; the manager trusts validated input (matches the locked model-validation-is-CLI's-job idiom).
- `input-focus-management` — field-level error surface discipline confirmed as consistent with the warn-don't-block Ctrl+W principle (one approach across the app: dialogs show errors in-dialog; toasts are for transient background-event notifications). Duplicate context menu item lands on tiles and sidebar rows (composes with Interrupt / Rebind / Remove / Kill / Restart / Copy).
- `session-overview-bar` — context menu on each tile gains **"Duplicate"** item: opens dialog prefilled with source's path + name-suffixed " (N+1)" + source model.
- `session-history-sidebar` — context menu on each row gains **"Duplicate"** item. Same prefill behaviour.
- `ipc-architecture` — new request/response command `focusSession({ sessionId }): void` for the "Focus existing session" secondary button. Renderer → main. Error envelope (structured `IpcError`, NOT thrown): `{ code: 'SESSION_NOT_FOUND', message: 'Session no longer exists', cause?: string }`. Renderer handles `SESSION_NOT_FOUND` by dismissing dialog silently + optional brief toast "Session no longer available" (rare — session disappeared between banner render and button click).
- `electron-shell-packaging` — named v0.2 upgrade path: tray "Recent" submenu. No MVP action.
- `build-toolchain` — `string-argv` npm named as an upgrade path for quoted-argument support in the command field; not added as a dep now. Activation trigger: concrete user report, not speculative.

---

**Mirror-notes from session-history-sidebar 2026-04-19 explore**

**Removed sessions do NOT contribute to the Recent-paths dropdown — by design.**

- User-triggered "Remove session" is locked as hard-delete from `sessions.json` (with a 5s in-memory undo toast, single-slot). Hard-deleted rows disappear from `store.sessions.getRecentPaths(10)` immediately (the function reads from the live sessions array).
- This matches the hard-delete-means-gone semantic: a user who removes a session is signalling "get rid of this folder too"; surfacing the folder in Recent after Remove would undermine the explicit action.
- **Undo within the 5s window restores the row AND its contribution to Recent.** Since `undoStash` is in-memory and restore calls the existing Store-facade create path, the next `getRecentPaths(10)` call surfaces the folder again. No special-casing in the dialog.
- **Retention-window eviction is also hard-delete** (no auto-eviction undo). Folders whose last session ages out of the 90d/500-row window silently drop from Recent — matches user mental model of "old projects fall off the list."
- Pinned-exempt retention means pinned sessions' folders contribute to Recent longer than the window would otherwise allow. Consistent with "pinned sessions don't age out."

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_Field-level error discipline locked here is confirmed as canonical across the app. Folder-picker cancellation clarified as NOT an error. Surface rules now authoritative in ipc-architecture._

- **Field-level error discipline formally owned by ipc-architecture's warn-don't-block invariant.** This node was the second emergence point (input-focus-management's Ctrl+W toast was the first). Not a behavioural change — the invariant codifies what was already locked: field-level errors in dialog, toasts for transient background events, never toast-only for dialog validation.
- **Error codes surfaced from this node's flows:**
  - `FOLDER_MISSING` — surfaces as dialog field error at submit time ("Folder not found" / "Path is a file, not a folder").
  - `PTY_SPAWN_FAILED` — surfaces as dialog field error when spawn from this dialog triggers a node-pty throw. `cause` carries underlying message for user troubleshooting.
  - `SESSION_NOT_FOUND` — silent dismiss + optional brief toast for the "Focus existing session" race (already locked).
- **Folder-picker cancellation = `{ cancelled: true }` discriminated response, NOT an IpcError.** User-cancel on `dialog.showOpenDialog` is valid intent, not a failure. Response shape variant on the picker IPC command: `{ cancelled: true } | { cancelled: false, path: string }`. Do NOT wrap as `DIALOG_CANCELLED` error code — cancellation is not a failure mode. This pattern applies to any future user-cancellable flow (settings-restore-picker, import-dialog, etc.).
- **Shell-operator rejection** on the command field remains a field-level error (as locked in cluster 2 of this node's main explore): _"Shell operators are not supported. Use a plain command with arguments (e.g. `claude --model opus`)."_ NOT an IpcError code — dialog-internal validation, never crosses IPC; rejected input is caught before submit.
- **Duplicate-folder banner** (yellow banner + "Launch anyway" + "Focus existing session") is a canonical warn-don't-block instance — not a `FOLDER_DUPLICATE` error code; the banner is the UI, the zero-cost detection is synchronous renderer-side against pty-session-manager's in-memory sessions map.
- **Surface rules for all error codes: see ipc-architecture's consumption matrix.** Do not duplicate surface rules locally.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Model discovery reality check** — `claude` CLI does not currently expose a stable machine-readable model list.
  _Context: Three viable paths: (a) hardcoded list shipped with app (stale: new model → app update), (b) config-file list (user maintains), (c) free-text field with recent-values memory. Hybrid winner: ship sensible defaults, surface free-text as "other model...", remember what user has typed. Never hard-block an unrecognised name — users on preview models need escape hatch._

- **Modal vs inline dialog** — Block the whole UI for new-session creation, or inline panel that allows other work alongside?
  _Context: Modal is simpler and matches user expectation for one-shot flows. Inline is more powerful but adds focus-management complexity (especially with Input & Focus Management node). Modal is correct for MVP — if inline ever matters, defer._

- **Native folder picker quirks** — Electron's `dialog.showOpenDialog` on Windows can feel slow on first open (populating the shell namespace) and briefly blocks the main process.
  _Context: Acceptable tradeoff — it's a fire-and-forget call. Worth async-ing via `showOpenDialog` (Promise) rather than the sync variant. Do not call from renderer directly; go through IPC. For repeat opens, the Recent Paths quick-pick means users rarely hit the native picker twice in a row._

- **Validation timing** — Block launch if folder doesn't exist, or let PTY fail and show error after?
  _Context: Validate-before-spawn is kinder (no dead session row created). `fs.existsSync(path)` before spawn, fail with friendly message. Also validate: is it a directory, not a file? Is the user's process allowed to `chdir` there (Windows sometimes denies special folders)?_

- **Duplicate session flow** — "Duplicate this session": same folder + same model + same name? Or prompt to edit?
  _Context: Most users want "fire another identical one now" — same folder, auto-incremented name ("project-x", "project-x (2)"), same model. Offer "edit before launch" as a secondary option (modifier-click). Prompt-every-time is friction._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Same-folder simultaneous sessions** — Two `claude` sessions in one folder can race over `.git/index.lock`, file edits, etc. Not the app's job to prevent, but a subtle warning on detected-duplicate-launch is a nice touch.

### Gotchas
Common mistakes or misconceptions in this area:

- **Recent paths privacy** — On a shared dev machine, recent-folder history is a personal-data leak if the app doesn't isolate by OS user. Default Electron `userData` path already scopes per-user; just don't override that with a shared location.

- **Keyboard-first flow** — Ctrl+T, Tab through fields, Enter to launch, Esc to cancel must all work. Common miss: Esc closes dialog but folder picker left open — coordinate focus handling with Input & Focus Management.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Model field: hardcoded, config, free-text, or hybrid?
2. Modal vs inline dialog for MVP?
3. Validation rules: which checks block launch, which warn?
4. Duplicate flow: one-click launch or edit-first?
5. Full keyboard flow: Ctrl+T → folder picker → Enter to launch — tested end-to-end?

## Connections
_Mapped: 2026-04-18 via /architector:map — updated 2026-04-19 via /architector:explore — updated 2026-04-24 via /architector:map (added `dialog-focus-contract` coupled-decision edge)_

**Depends on** (must be decided/ready before this can resolve):
- `pty-session-manager` _(strengthened 2026-04-19 from this-node explore)_ — dialog hands collected params off to the manager to spawn the PTY. New contract constraint: `spawn()` accepts an argv-split string, no shell interpretation; dialog owns shell-operator rejection + folder-exists validation. Manager trusts validated input (matches model-validation-is-CLI idiom).
- `persistence-layer` _(strengthened 2026-04-19 from this-node explore)_ — new 13th `settings.json` v1 field `defaultCommand: string` default `"claude"` (Zod schema day-one). Also deliberate no-op: `recentPaths` is derived from `sessions.json`, not stored — `store.sessions.getRecentPaths(limit)` computes on demand.
- `input-focus-management` _(strengthened 2026-04-19 via input-focus-management explore)_ — Ctrl+T trigger fires from `before-input-event`; `focus-trap` npm activates on modal mount with `returnFocusOnDeactivate: true` (Esc returns focus to the element that held it before open); "modal open" context flag propagates to every terminal's `attachCustomKeyEventHandler` to suppress PTY routing while modal is active. Tab order through dialog fields (folder → name → model → command → "Other…" if selected) is covered by focus-trap's standard cycle. Field-level error surface discipline (not toast-only) is consistent with the warn-don't-block Ctrl+W principle.
- `ipc-architecture` _(added 2026-04-19 from this-node explore)_ — new request/response command `focusSession({ sessionId }): void` for the "Focus existing session" secondary button in the same-folder-duplicate warning path. Renderer → main. Error envelope: structured `IpcError { code: 'SESSION_NOT_FOUND', message, cause? }`; never thrown Error. Renderer handles `SESSION_NOT_FOUND` by dismissing dialog silently + optional brief toast.

**Shared concerns**:
- `session-overview-bar` _(added 2026-04-19 from this-node explore)_ — tile context menu gains "Duplicate" item; opens this dialog prefilled with source path + name-suffixed " (N+1)" + source model. Composes with existing Interrupt / Rebind / Remove / Kill / Restart / Copy items.
- `session-history-sidebar` _(added 2026-04-19 from this-node explore)_ — sidebar row context menu gains "Duplicate" item; same prefill behaviour as overview-bar tile.
- `electron-shell-packaging` _(added 2026-04-19 from this-node explore)_ — named v0.2 upgrade path: tray "Recent" submenu (opens app window with dialog prefilled from selected recent path). Not MVP. Trigger: tray discoverability friction point.
- `build-toolchain` _(added 2026-04-19 from this-node explore)_ — `string-argv` npm named as upgrade path for command-field quoted-argument support; NOT added as dep today. Naive `split(/\s+/)` is MVP-sufficient with documented limitation. Activation trigger: concrete user report, not speculative.

**Coupled decisions**:
- `dialog-focus-contract` (with `input-focus-management`) _(added 2026-04-24 via /architector:map)_ — **effectively RESOLVED 2026-04-22 via input-focus-management /architector:decide:** `focus-trap` npm (~8KB, `returnFocusOnDeactivate: true`, Esc returns focus); modal-open context flag propagates to every terminal's `attachCustomKeyEventHandler` to suppress PTY routing while dialog is active; Ctrl+T trigger in 15-entry allow-list; Tab cycle covered by focus-trap standard mechanics; hand-rolled trap REJECTED on a11y-correctness grounds. Awaits formal /architector:decide on this node to lock.

## History
- 2026-04-27 Path B re-scope (project repositioning to generic agent/CLI session manager) — Model dropdown RETIRED in full; dialog field structure simplified to "folder + name + command" (was "folder + name + model + command"). Command field is empty by default (was pre-filled from `defaultCommand: "claude"`); empty submit resolves to `settings.json.defaultShell` (renamed from `defaultCommand`, default `null` = auto-resolve to user's shell). Command field gains presets+recents dropdown sourced from `settings.json.commandPresets[]` (new field) + distinct recent commands from sessions.json. Tab order trimmed to 3 stops (folder → name → command). Entry-points (c) Duplicate and (d) toolbar Recent prefill the source's `command` string instead of separate model+command fields. Lean #11 shell-operator error message updated to drop the "`claude --model opus`" example. Sessions.json schema: `model: string | null` durable field RETIRED, `command: string` durable field ADDED (one-shot Zod migration concatenates legacy `model` value as `--model X` argument). All other 14 leans remain locked. Cross-node propagations: persistence-layer.md schema delta (commandPresets added, defaultShell renamed, models retired, 13 → 12 fields), pty-session-manager.md spawn signature change + model field retirement, 03-new-session-and-overview-bar.md brief touch-up. Maturity stays `ready` (Path B is a refinement, not a re-litigation).
- 2026-04-26 /architector:decide — patched cluster 3 lean #12 sort key: `lastActivityAt desc`
  → `MAX(lastRestartAt ?? 0, createdAt) desc` (option C). Audit (2026-04-26) surfaced
  contradiction with persistence-layer's ephemeral-list lock on `lastActivityAt` —
  recent-paths sort would have been undefined after every restart. Resolved by switching to
  already-persisted fields rather than promoting `lastActivityAt` to durable. Preserves
  persistence-layer's write-cadence discipline (no new disk-write hot-path on focus events),
  13-field `settings.json` schema, and "no-speculative-fields" rule. Semantic shift: "Recent"
  now means "recently spawned/restarted" not "recently interacted with"; documented in lean
  #12 implementation note. No ripple to persistence-layer schema. Mirror-notes synced in
  persistence-layer.md (line ~267) and session-history-sidebar.md (line ~201). Feature brief
  03 sort-key reference updated. Maturity stays `ready`.
- 2026-04-23 /architector:decide — locked 14-lean bundle as decided+ready: modal full-stop +
  four prefill-entry-points + field-level error surface + unified focus lifecycle (cluster 1);
  name dirty-flag + suffix auto-advance + folder validation + same-folder warn-don't-block +
  command field visible + shell-operator rejection (& | ; > < ` $( )) + naive argv split with
  field error referencing limitation (cluster 2); recent paths derived from sessions.json +
  MRU top-10 + in-dialog/toolbar dropdown surfaces, tray deferred (cluster 3). Two
  implementation notes added: getRecentPaths called at mount-time (stale-by-one acceptable);
  shell-operator field error message references argv-split limitation to set correct
  expectations. All upstream deps decided/ready; no open questions → advanced to ready in
  same step.
- 2026-04-18 /architector:new — captured with three-step flow and command-override
  flexibility
- 2026-04-19 /architector:explore — resolved all 5 suggested-reading questions
  (model dropdown already resolved via pty-session-manager mirror-note) plus
  both hidden concerns (same-folder simultaneous sessions, name auto-fill) plus
  three gotchas (recent-paths privacy already covered by persistence-layer's
  LocalAppData lock; keyboard-first flow; command-field shell-operator risk)
  into 14 decide-ready leans across three clusters. CLUSTER 1 — DIALOG SHAPE &
  ENTRY POINTS: (1) modal full-stop (composes with focus-trap + returnFocusOnDeactivate
  + modal-open flag; inline dissolves those locks for marginal benefit).
  (2) Four entry points all lead to modal with prefill variation (a: Ctrl+T
  empty, b: + button empty, c: Duplicate context menu with source + " (N+1)"
  suffix, d: toolbar recent-path dropdown with last-used params); PREFILL NOT
  BYPASS — one error-handling path, one focus-trap lifecycle, one-extra-Enter
  keystroke buys consistency. (3) Unified error surface = field-level in dialog,
  never toast-only; consistent with warn-don't-block Ctrl+W principle.
  (4) Unified focus lifecycle via focus-trap + returnFocusOnDeactivate.
  CLUSTER 2 — FIELD BEHAVIOUR & VALIDATION: (5) Name dirty flag — auto-fill
  from folder basename; sticky once user keystroke sets isDirty=true; (c) Duplicate
  sets isDirty=true at mount so suffix sticks. (6) Suffix auto-advance on
  collision — iterate sessions.filter(folderPath=src).map(name), find max (N),
  use N+1. (7) Folder validation = fs.existsSync + isDirectory, field-level
  error; Windows chdir-permission edge case lets PTY fail at spawn (CLI-validates
  idiom). (8) Same-folder sessions = WARN not block — yellow banner + "Launch
  anyway" primary + "Focus existing" secondary (calls new focusSession IPC);
  preserves legitimate multi-session workflows. (9) Command field VISIBLE in
  MVP (not hidden, not out-of-scope) — pre-filled from new settings.json
  defaultCommand (default "claude"); brings settings total 12 → 13; product
  positioning is "general-purpose PTY manager whose canonical command is
  claude", one field isn't clutter. (10) Shell-operator rejection — &&/||/|/
  ;/>/etc. produce field error "Shell operators are not supported"; node-pty
  spawns direct, not via shell. (11) argv split = naive split(/\s+/); known
  limitation on spaces-inside-quoted-values, documented; string-argv npm
  named as upgrade path. CLUSTER 3 — RECENT-PATHS UX: (12) Data model =
  DERIVED from sessions.json, not stored separately — store.sessions.getRecentPaths(limit)
  = distinct(folderPath).sort(lastActivityAt desc).slice(0, limit); zero
  new persistence fields; auto-syncs with 90d/500-row retention. (13) MRU
  top 10 — frecency rejected (complexity + surprise); 10 matches standard
  "Open Recent" convention. (14) UI surfaces = (α) in-dialog folder-field
  dropdown + (β) toolbar dropdown; both call same getRecentPaths(10); (γ)
  tray submenu DEFERRED to v0.2 with named trigger. Keyboard flow locked:
  Ctrl+T → name → Shift+Tab → folder → ↓ → arrows → Enter → Tab → Enter.
  Deliberate no-ops: no settings.recentPaths field (derived); no string-argv
  dep today (upgrade path named). Cross-node propagations mirror-noted in
  8 targets: persistence-layer (settings.defaultCommand 13th field +
  recentPaths-is-derived note), pty-session-manager (spawn argv-split contract
  + trust-validated-input), input-focus-management (error surface discipline
  + Duplicate context menu), session-overview-bar (tile Duplicate menu
  item), session-history-sidebar (row Duplicate menu item), ipc-architecture
  (new focusSession request/response + structured IpcError with
  SESSION_NOT_FOUND code), electron-shell-packaging (tray Recent submenu v0.2
  upgrade path), build-toolchain (string-argv named upgrade path, not MVP
  dep). New connection edges: new-session-dialog → ipc-architecture dependency
  (focusSession IPC); new-session-dialog ↔ session-overview-bar shared-concern
  (Duplicate menu); new-session-dialog ↔ session-history-sidebar shared-concern
  (Duplicate menu); new-session-dialog ↔ electron-shell-packaging shared-concern
  (tray Recent v0.2); new-session-dialog ↔ build-toolchain shared-concern
  (string-argv upgrade path). Strengthened: new-session-dialog → pty-session-manager
  dependency (argv-split contract); new-session-dialog → persistence-layer
  dependency (defaultCommand + derived recentPaths). Maturity raw-idea →
  explored. Awaits formal /architector:decide to lock.
