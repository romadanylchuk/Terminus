# Idea: Persistence Layer
_Created: 2026-04-18_
_Slug: persistence-layer_

## Description
Owns all durable data — session metadata, layout state, pinned sessions, history,
settings. Split out of PTY Session Manager because it is cross-cutting: a
JSON-vs-SQLite change would ripple through every feature that reads or writes
persistent state. **Blocking** because the storage choice shapes read/write
patterns everywhere.

## Priority
blocking

## Maturity
ready

## Decision
_Decided: 2026-04-20_

### What Was Decided
Lock the 11 decide-ready leans from the 2026-04-19 explore as a single bundle — no caveats, no re-opens. Items are tightly coupled and decided together:

| # | Area | Locked Choice |
|---|---|---|
| 1 | **Backend** | JSON via `write-file-atomic` (tmp → fsync → rename; atomic on POSIX and same-volume NTFS) |
| 2 | **Workload bounds** | Rolling retention = 90 days OR 500 sessions (whichever first); pinned sessions exempt; search = name/path substring + date range (no FTS) |
| 3 | **Persistence split** | Durable-only. Persisted: `id`, `name`, `folderPath`, `model`, `createdAt`, `isPinned`, `pinOrder`, layout state. Ephemeral (never written): live status, output buffer, `lastActivityAt`, drag state. On restart, every session initialises as "stopped" |
| 4 | **Write cadence** | Synchronous commit on every durable event. No debounce, no `before-quit` flush, no background sync. Justified by rare write events (create / rename / pin-unpin / delete — a few per day) |
| 5 | **Storage location** | LocalAppData override before `app.whenReady()`: `app.setPath('userData', path.join(app.getPath('appData'), '..', 'Local', 'Terminus'))`. Side effect (logs/cache/sessionStorage inherit the new root) documented |
| 6 | **File layout** | Two files split by writer. `sessions.json` = app-managed (sessions, layout, pin ordering). `settings.json` = human-editable (idle-timeout, theme, autostart, logging, etc.). Blast radius isolation is deliberate |
| 7 | **Migration framework** | Zod discriminated-union per version. Each file carries `"version": N`; `z.discriminatedUnion('version', [v1Schema, ..., vNSchema])` + `.transform()` chain migrates forward in one read pass. Migration IS the read pipeline. Umzug / plain transformer functions rejected |
| 8 | **Repository shape** | Single `Store` facade (`Store.sessions`, `Store.settings`) over an in-memory cache. File I/O hidden behind the facade. Writer remains main-process only (reaffirms one-writer rule from ipc-architecture; renderers call via IPC) |
| 9 | **Corruption recovery** | Per-file asymmetric policy. `sessions.json`: 3-snapshot rotation (`.bak.1/.2/.3`) → Zod-failure walk → quarantine (`sessions.broken.<ISO>.json`) → init empty + persistent banner. `settings.json`: no rotation → Zod-failure quarantine + init defaults |
| 10 | **v1 schemas** | `settings.json` = 12 fields (overview×4, commandPresets, detection×2, rendering×4, defaultShell) — revised 2026-04-27 from earlier 13: `models` and `detection.spinnerPatterns` retired (Claude-specific artefacts), `defaultCommand` renamed to `defaultShell` with empty-Command-fallback semantic, `commandPresets` added. `sessions.json` = session record fields + `restartCount`/`lastRestartAt`/`restoreError` + layout block (`activeMode`/`panes`/`sizes`). Non-additions documented (no `stopping` status, no `exitReason`, no `env`, no `recentPaths`, no `undoStash`, no `sidebar.collapsed`, no `ctrlWToastCount`, no `copyOnSelect`). _Pending additions from shell-integration node (`shellIntegration.enabled`, `shellIntegration.autoInjectMode`) would bring the count to 14._ |
| 11 | **Error surfaces** | Exactly two warn-don't-block carve-outs: `STORAGE_CORRUPTED` → startup modal (electron-shell-packaging owns UI); `STORAGE_WRITE_FAILED` → persistent in-app banner until next successful write. Both defined in `shared/ipc-errors.ts`; `cause` field carries OS-level detail (`EACCES` / `ENOSPC` / `EBUSY`) |

### Alternatives Considered
| Option | Why not chosen |
|--------|---------------|
| **SQLite via better-sqlite3** | Real cost is the native-module pipeline (ABI-per-Electron-version rebuild, ASAR-unpack, electron-rebuild in CI), not the code surface. FTS5 and rich queries don't earn that cost at a 90d/500-row workload with name-substring search. Rejected on workload, not on capability |
| **Uniform corruption policy (both files)** | Simpler to explain, wrong for one of the two files. Sessions are irreplaceable (snapshot rotation warranted); settings are regeneratable from defaults (no rotation needed). Asymmetry is the correct model; documentation cost is accepted |
| **Debounced / on-shutdown flushes** | Would be mandatory with a naive persistence split, but the durable-only split collapses write cadence to O(user-actions/day). Added complexity (lost-last-N-seconds risk, `before-quit` race with orderly-shutdown) without a workload that needs it |
| **Roaming `%APPDATA%`** (Electron default) | Sessions are tied to machine-local folder paths. Roaming would carry irrelevant session lists across domain-joined machines |
| **Single file (`terminus.db` / `terminus.json`)** | Corrupt-all-or-nothing. Settings are human-editable — a hand-edit typo should not risk session history |
| **Separate repositories per entity** | Backend-swap hedge is YAGNI given JSON is locked. Single Store facade keeps write responsibility centralised and auditable |
| **Umzug migration framework** | Overkill without SQLite; no value over Zod discriminated union when the read path already runs validation |
| **Fail-loud on any corruption** (blocking modal, no auto-recovery) | Disproportionate UX for this data-loss risk class. The startup modal carve-out covers the one case where silent recovery isn't safe (mid-run Zod failure) |

### Rationale
The central architectural call is **JSON over SQLite**, justified by the 90d/500-row workload bound — treated as a hard constraint, not a soft default. Everything else (#3–11) is structurally downstream:

- Durable-only split (#3) is what makes synchronous writes (#4) viable by collapsing write cadence to user-actions/day — without it, JSON rewrites would need debouncing and the JSON call would weaken
- Two-file layout (#6) is required because settings are human-editable and sessions aren't — a single file couldn't isolate that blast radius
- Zod-as-migration (#7) is only clean because JSON reads already run through Zod for version validation (#11's startup-modal carve-out consumes the same pipeline)
- Single Store facade (#8) is the correct shape once the per-entity-repository hedge is recognised as YAGNI given JSON is committed
- Asymmetric recovery (#9) is the correct model because the two files have different regeneration semantics
- LocalAppData (#5) is machine-local because sessions are machine-local

**Revisit trigger for the JSON call** (explicit, non-speculative): **if the rolling window is relaxed (>500 sessions or >90 days), OR if FTS becomes a real user request.** That is a new workload and warrants a new decision — not a reason to pre-pay SQLite's native-module pipeline cost today.

### Implications
**For downstream nodes (this decision unblocks all four):**
- `pty-session-manager` — session metadata schema locked (id / name / folderPath / model / createdAt / isPinned / pinOrder / restartCount / lastRestartAt / restoreError); ephemeral surface locked (no persisted status, no exitReason, no env)
- `layout-engine` — `{ activeMode, panes, sizes }` persisted shape locked; `focusedSessionId` explicitly transient
- `session-history-sidebar` — `pinOrder: number` pre-sized for manual drag-to-reorder; retention policy enforcement landed here; `undoStash` stays in-memory only
- `new-session-dialog` — `defaultShell` (renamed from `defaultCommand`) + `commandPresets` field + `store.sessions.getRecentPaths()` derivation available day one. Path B (2026-04-27): the dialog's Command field is empty by default; on submit, an empty Command resolves to `defaultShell` (or auto-resolved user shell when `defaultShell` is `null`).

**For already-decided upstream nodes:**
- `electron-shell-packaging` — LocalAppData userData override + asarUnpack config consumed as decided
- `ipc-architecture` — `STORAGE_CORRUPTED` + `STORAGE_WRITE_FAILED` codes confirmed as the only two warn-don't-block carve-outs; `cause` field on `IpcError` envelope carries OS detail

**For previously-flagged shared concerns:**
- `build-toolchain` — `better-sqlite3` externalisation closure holds (no native-module dependency in persistence layer)
- `status-detection` — explicit non-dependency reaffirmed (status is ephemeral, never persisted)

**Ready-criteria check:** decision is documented, all open questions resolved, all cross-node implications noted. Node is promoted to `decided` per the user's explicit scope for this session; remaining work is pure implementation.

---

## Notes
**Stored entities (initial)**
- Session metadata (id, name, path, model, timestamps, isPinned, status-on-last-exit)
- Layout state (current mode, pane arrangement, sizes)
- Pinned-session ordering
- Session history (potentially unbounded — drives retention question)
- Settings (idle-timeout default, theme, autostart, logging config)

**The blocking decision: SQLite vs JSON file**
- JSON: simpler, human-inspectable, zero dependency on native SQLite build; fine
  for tens of sessions, questionable at hundreds
- SQLite (via better-sqlite3): robust queries, migrations, scales to history with
  thousands of rows; native module, Electron build complexity
- Undecided on purpose — needs `/architector:decide` once workload expectations
  are clearer

**Design requirements regardless of backend**
- All reads/writes go through a thin repository interface → swapping backends
  stays feasible if the MVP choice proves wrong
- Migration/versioning baked in from v1 — schema will evolve
- Settings module reads/writes config from day one, even without UI
- Path convention: respect Electron's `app.getPath('userData')` per platform

**Open questions** _(all resolved — see Decision section above)_
- ~~Single file vs multiple (sessions.db vs sessions.json + settings.json)?~~ → two files split by writer: `sessions.json` (app-managed) + `settings.json` (human-editable); blast-radius isolation; uniform-policy rejected on record
- ~~How often to flush — on every change, debounced, or on shutdown?~~ → synchronous writes only; no debounce, no before-quit flush, no background sync; rare write cadence (O(user-actions/day)) makes this viable
- ~~Backup/corruption recovery strategy?~~ → asymmetric per-file recovery: `sessions.json` = 3-snapshot rotation (`.bak.1/.2/.3`) → walk → quarantine (`sessions.broken.<ISO>.json`) → init empty + banner; `settings.json` = no rotation, quarantine + init defaults; STORAGE_CORRUPTED + STORAGE_WRITE_FAILED are the two warn-don't-block carve-outs

---

**Validation on startup reads — Zod (or equivalent)** _(inherited from ipc-architecture explore, 2026-04-19)_
IPC between main and renderer is an **internal boundary** (same monorepo,
same ship) and gets handwritten TS types — no runtime validation. Persistence
reads at startup are the opposite: data on disk may have been written by a
**previous app version** with a different schema. That is an external
boundary in the time dimension.

Rule: schema-validate every entity read from disk at startup with Zod (or
equivalent). A bad deserialize should produce a clear "data from v0.4 cannot
be read by v0.7 — running migration N→M" path, not a silent undefined that
crashes three screens later. This is orthogonal to the SQLite-vs-JSON
question; both need it.

---

**Exploration outcomes** _(2026-04-19 via /architector:explore)_

_Leans below are decide-ready; not yet locked via /architector:decide._

**Workload bounds (drives every choice below)**
- Rolling retention: **90 days OR 500 sessions**, whichever hits first
- Pinned sessions exempt; persist until explicit delete
- Search: simple name/path filter + date range; no full-text
- Implication: FTS5 does not earn its native-module cost; max row count keeps whole-file JSON writes cheap

**Backend: JSON**
- Storage: plain JSON via `write-file-atomic` (tmp → fsync → rename; atomic on same volume, both POSIX and NTFS)
- SQLite rejected: real cost is the native-module pipeline (`better-sqlite3` ABI-per-Electron-version rebuild, ASAR-unpack, electron-rebuild in CI). For this workload, JSON + atomic writes + Zod-on-read + one-writer rule + snapshot rollback is structurally sufficient. SQLite's unique wins (FTS5, complex queries, rich migrations) don't apply.

**Persistence split: durable-only**
- Persisted: `id`, `name`, `folderPath`, `model`, `createdAt`, `isPinned`, `pinOrder`, layout state (mode + pane arrangement + sizes)
- NOT persisted: live status, current output, `lastActivityAt`, transient drag state
- On restart: every session initialises as "stopped". Honest and predictable — not a surprise that a "running" session is in fact dead.
- Consequence: write events are rare (create / rename / pin-unpin / delete) — a few per day, not per second. **No debounce. No `before-quit` flush.** Every write commits synchronously by the time it returns.

**Storage location: LocalAppData (not Roaming)**
- Override before `app.whenReady()`:
  ```ts
  app.setPath('userData', path.join(app.getPath('appData'), '..', 'Local', 'Terminus'))
  ```
- Reason: sessions are tied to folder paths on THIS machine. Roaming semantics would carry irrelevant session lists between domain-joined machines.
- Side effect: logs, cache, session storage inherit the new `userData` root. Document so it isn't a later surprise.

**File layout: two files, split by writer**
- `sessions.json` — app-managed only. Contains sessions, layout state, pin ordering.
- `settings.json` — human-editable. Contains idle-timeout, theme, autostart, logging config.
- Blast radius isolation: malformed `settings.json` cannot corrupt session history; each file fails and recovers independently.
- Layout folded into `sessions.json` (same writer, rare writes) — not worth a third file.

**Migration: Zod discriminated union per version**
- Each file carries `"version": N`
- On read: `z.discriminatedUnion('version', [v1Schema, v2Schema, ..., vNSchema])` parses the on-disk shape; a `.transform()` chain migrates forward to current in one pass.
- Migration IS the read pipeline — no separate concern, no external framework.
- Umzug rejected: overkill without SQLite.
- Plain transformer functions rejected: splits migration from Zod-on-read unnecessarily.

**Repository shape: single Store facade**
- `Store.sessions` / `Store.settings` as typed getters/setters over an in-memory cache
- File I/O hidden behind the facade — single chokepoint for all reads/writes, easy to trace during debugging
- Per-entity repositories rejected: backend-swap hedge is YAGNI given JSON is committed
- Direct `fs` calls rejected: scattered write responsibility is hard to audit
- Writer remains main-process only (reaffirms one-writer rule inherited from ipc-architecture; renderers call via IPC)

**Corruption recovery: per-file policy**
- `sessions.json`: **snapshot rotation** — keep last 3 backups (`.bak.1` / `.bak.2` / `.bak.3`); rotate before each rename. On Zod failure: try snapshots in order → toast "recovered from backup dated [...]". If all fail → quarantine (rename to `sessions.broken.<ISO>.json`) → init empty → persistent banner with "open broken file" button.
- `settings.json`: **no rotation** — on Zod failure: quarantine → init with defaults. Settings contain no irreplaceable data.
- Asymmetry is deliberate. A uniform policy across both files would be wrong for this pair.
- Fail-loud rejected: a blocking dialog without auto-recovery is disproportionate UX for this data-loss risk class.

**Cross-node implications**
- `build-toolchain` ↔ `persistence-layer`: `better-sqlite3` externalisation (`externalizeDepsPlugin`) was flagged as a shared-concern. **RESOLVED MOOT 2026-04-19** — JSON backend selected, no native-module dependency in persistence layer, no action needed in build-toolchain. Recorded as explicit closure (not silent removal) so the question isn't reopened without context.
- `session-history-sidebar` ↔ `persistence-layer`: rolling-window retention policy (90d / 500-row / pinned-exempt) is a **coupled decision** — sidebar owns the UX surface; persistence owns enforcement/storage semantics. New coupled-decision connection added.
- `status-detection` ↔ `persistence-layer`: **no dependency** — status is ephemeral, in-memory only, never persisted. Explicit non-dependency so no one later assumes persisted status must be honoured at startup.

---

**`settings.json` v1 field additions** _(cross-node from session-overview-bar 2026-04-19 round 2, pty-session-manager 2026-04-19 explore, status-detection 2026-04-19 explore, terminal-rendering 2026-04-19 explore; revised 2026-04-27 for generic-CLI repositioning + Path B)_

Twelve fields land in `settings.json` (the human-editable file per the file-layout decision above):

| Field | Type | Default | Purpose |
|---|---|---|---|
| `overview.tileSize` | `"compact" \| "comfortable" \| "large"` | `"comfortable"` | Overview Bar tile size preset — drives a single CSS variable |
| `overview.waitingTier2ThresholdMs` | `number` | `60000` | Tier 1 → Tier 2 escalation threshold (visual + aria-live polite→assertive) |
| `overview.waitingTier3ThresholdMs` | `number` | `300000` | Tier 2 → Tier 3 escalation (OS-level notification) |
| `overview.tier3NotificationsEnabled` | `boolean` | `false` | **Opt-in** — OS notifications from a dev tool do not fire by default |
| `commandPresets` | `string[]` | `[]` | User-curated quick-pick command strings shown in the New Session Dialog Command-field dropdown (e.g., `"claude --model opus"`, `"aider --model gpt-4o"`, `"npm run dev"`). Replaces the retired `models` field as part of the 2026-04-27 generic-CLI repositioning (Path B). _(added 2026-04-27)_ |
| `detection.idleTimeoutMs` | `number` | `9000` | Status-detection idle-timeout threshold (active → waiting/idle transition). 8–10s range avoids false positives during inter-tool-call pauses _(added 2026-04-19 from status-detection explore)_ |
| `detection.logByteSamples` | `boolean` | `false` | **Opt-in** debug flag — enables detailed log output that may include terminal content; should be disabled on shared machines. Matches `overview.tier3NotificationsEnabled` opt-in pattern _(added 2026-04-19 from status-detection explore)_ |
| `rendering.webglEnabled` | `boolean` | `false` | xterm.js renderer selection — default `false` (canvas). Opt-in to WebGL addon for users observing stutter under heavy output; default off to keep users off GL-context-fragility paths (RDP, Parallels, some integrated drivers). _(added 2026-04-19 from terminal-rendering explore)_ |
| `rendering.fontFamily` | `string` | `"Cascadia Mono, Consolas, 'Courier New', monospace"` | Default Windows terminal font stack — Cascadia Mono is Windows 11's shipped terminal font designed for terminal alignment; Consolas is the Win10 fallback. _(added 2026-04-19 from terminal-rendering explore)_ |
| `rendering.fontLigatures` | `boolean` | `false` | Ligatures off by default — TUI applications broadly use box-drawing characters (htop, vim, lazygit, tig, agent CLIs); ligature fonts mis-measure against box-drawing chars and cause subtle TUI misalignment. Power users opting into FiraCode-style ligature fonts know the trade-off. _(added 2026-04-19 from terminal-rendering explore; rationale generalised 2026-04-27)_ |
| `rendering.scrollbackLines` | `number` | `5000` (clamp `[1000, 100000]`) | xterm.js buffer capacity. 5000 covers realistic "why did that fail 20 minutes ago" scroll distance; 10000 default rejected as pre-paying RAM for users who rarely scroll far. `serialize` addon snapshots filled lines only, not allocated buffer — high settings do not linearly increase snapshot cost. _(added 2026-04-19 from terminal-rendering explore)_ |
| `defaultShell` | `string \| null` | `null` (auto-resolve) | Override executable used when the dialog's Command field is left empty. `null` = auto-resolve at spawn time: `pwsh.exe` on Windows if on PATH, else `%COMSPEC%`; `$SHELL` on macOS/Linux, fallback `/bin/bash`. Renamed from the retired `defaultCommand` (default `"claude"`) as part of the 2026-04-27 Path B repositioning — Terminus no longer pre-fills the Command field with a CLI name; it leaves it empty and falls back to the user's shell when submitted blank. _(renamed/repurposed 2026-04-27)_ |

**Retired fields (2026-04-27 generic-CLI repositioning):**
- `models: string[]` — was Claude-specific (Claude CLI's model concept; other CLIs either use different flags or have no model concept at all). Replaced by `commandPresets: string[]` which generalises to "user-curated full command strings" — see Path B in new-session-dialog node.
- `detection.spinnerPatterns: string[]` — was Claude-specific (Braille frames Claude Code emits). Replaced by rung 3's CLI-agnostic byte-delta redraw subtractor — see status-detection re-scope notice.
- `defaultCommand: string` (default `"claude"`) — renamed to `defaultShell: string | null` with semantics shift: was "pre-fill the Command field"; is now "fallback executable when Command field is empty."

Zod schema for `settings.json` v1 must include these from day one — no migration needed, first shipped version carries them. Omitted keys in user-edited files fall back to defaults cleanly through the discriminated-union read pipeline. Aligns with the existing per-file recovery policy (bad `settings.json` → quarantine + defaults).

**Pending additions: none.** ~~`shellIntegration.enabled` / `shellIntegration.autoInjectMode`~~ — both fields dropped 2026-04-27 by `shell-integration` `/decide` (D4) under no-speculative-settings discipline. `shell-integration` is `decided` with zero `settings.json` v1 deltas. No node currently has pending field additions against this schema.

---

**`sessions.json` v1 field additions** _(cross-node from pty-session-manager 2026-04-19 explore)_

Three fields land on each session record in `sessions.json`. All three are rare writes (one of the justifications for the durable-only split collapsing write cadence to O(user-actions/day)):

| Field | Type | Default | Purpose |
|---|---|---|---|
| `restartCount` | `number` | `0` | Increments on each same-ID restart. Same-ID restart is the locked semantic from pty-session-manager — a single identity row persists across restarts. |
| `lastRestartAt` | `DateTime \| null` (ISO 8601) | `null` | Timestamp of last restart; null for never-restarted. |
| `restoreError` | `'folder-missing' \| null` | `null` | Set by launch-time background folder-existence scan when `folderPath` is unmounted / deleted. Cleared on rebind. Drives greyed UX in overview-bar tile and sidebar row. Transient unmounts self-heal on next launch scan. |

Zod schema for `sessions.json` v1 must include all three from day one. Important non-additions explicitly documented:
- `status: 'stopping'` is **not** a persistence concern. `stopping` is ephemeral — in-memory + status-change IPC event only, never written to disk. Persistence schema has no `stopping` field by design. Cross-referenced in `ipc-architecture.md` to prevent future confusion about the missing schema entry.
- `exitReason` is **not** persisted — spawn-session-lifetime only. Ephemeral.
- `env` is **not** persisted — spawn-time only, and contains credentials. Central `redactEnv()` utility (in `shared/`) handles serialize-boundary redaction for logger and crash-handler paths.

---

**`sessions.json` v1 layout shape** _(cross-node from layout-engine 2026-04-19 explore)_

Durable layout state is a single top-level object in `sessions.json` (the file-layout decision above folds layout into sessions.json — same writer, rare writes). Three fields:

| Field | Type | Default | Purpose |
|---|---|---|---|
| `activeMode` | `'1col' \| '2col' \| '3col' \| '4col'` | `'2col'` | Column layout mode; set via Ctrl+1/2/3/4 hotkey or toolbar. `'focus'` is NOT a durable value — focus is a transient in-memory overlay (see ephemeral below). |
| `panes` | `(string \| null)[]` | `[null, null]` (matches 2col default) | Array of `sessionId \| null`; length always matches `slotCountFor(activeMode)`. `null` = empty pane (renders dashed-border placeholder drop zone in UI). |
| `sizes` | `number[]` | equal distribution (`1/n` each) | Fractions summing to 1.0; length matches `panes`. Dragged divider values commit to this on `mouseup`, not per-mousemove. Reset to equal distribution on mode change (lossy re-slotting precedent — no per-mode memory). |

Ephemeral (NOT persisted): `focusedSessionId: string | null` — transient focus-overlay state. App restart always lands on `activeMode` layout, never on focus. Explicitly excluded from Zod schema.

Invariants enforced at schema and runtime:
- `panes.length === sizes.length === slotCountFor(activeMode)`
- `sizes.reduce((a, b) => a + b, 0) === 1.0` (within rounding tolerance)
- Mode change mutation resets `sizes` to equal distribution in the same transaction — sizes never persist across modes (consistent with panes never persisting across modes).

---

**Mirror-notes from input-focus-management 2026-04-19 explore (deliberate no-op)**

The input-focus-management explore added **zero new `settings.json` fields.** This is a deliberate no-op recorded here for future-me clarity:

- **`ctrlWToastCount` stays in-memory only, not persisted.** The Ctrl+W warning toast fires 3× per process lifetime then goes silent. Persisting the counter would resurrect surviving-session state across reinstalls, but 3 extra toasts after a reinstall is not worth a schema field. Matches the "no speculative settings fields" discipline from this node's own explore.
- **`rendering.copyOnSelect` NOT added.** The Windows-Terminal-style copy-on-selection behaviour was evaluated and rejected for MVP (surprises users coming from non-Windows-Terminal backgrounds). No settings field unless Windows Terminal migrants explicitly request it later.
- **Rebindable hotkeys deferred.** No `hotkeys.userOverrides` schema yet. `hotkeys.ts` in code holds the day-one definitions; rebinding UI (if ever built) would layer over the same table without schema change.
- **`settings.json` v1 field count remains at 12** (8 after status-detection + 4 from terminal-rendering, per earlier explores). Input-focus-management adds none.

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

_Path-B-revised 2026-04-27: schema reshaped for generic-CLI repositioning — see "Retired fields" in the v1 field-additions table above._

- **`defaultShell: string | null` (default `null`)** _(renamed from `defaultCommand` — 2026-04-27)._
  - **Empty-Command fallback** — when the dialog's Command field is empty on submit, the spawn resolver fills in `defaultShell` (if non-null) or auto-resolves to the user's shell (`pwsh`/`%COMSPEC%` on Windows; `$SHELL`/`/bin/bash` on Unix). Setting is overrideable for power users who want a specific shell as fallback.
  - **NOT a pre-fill.** The dialog Command field renders empty; `defaultShell` only matters at submit time. This is the deliberate behaviour change vs the old `defaultCommand: "claude"` model.
  - Zod schema day-one; first-shipped version carries it. No migration on upgrade from prior internal builds — `settings.json` is regeneratable per the `settings`-asymmetric corruption-recovery policy.
- **`commandPresets: string[]` (default `[]`)** _(added 2026-04-27)._
  - User-curated quick-pick command strings displayed in the New Session Dialog Command-field dropdown alongside derived recent commands. Replaces the retired `models: string[]` field and generalises the concept from "Claude model strings" to "any full command line."
  - Examples: `"claude --model opus"`, `"aider --model gpt-4o"`, `"npm run dev"`, `"pwsh"`, `"htop"`. Free-form — user types whatever they want a one-click launcher for.
  - Empty by default — discoverability via the dialog dropdown (presets show first; recents derived from sessions.json show below).
- **`recentPaths` is DERIVED from `sessions.json`, not stored.**
  - Deliberate no-op: no `settings.recentPaths`, no `sessions.recentPaths` field. Do not add one.
  - Implementation lives in the Store facade: `store.sessions.getRecentPaths(limit: number): string[]` returns `distinct(sessions.map(s => s.folderPath)).sort(by MAX(s.lastRestartAt ?? 0, s.createdAt) desc).slice(0, limit)`. (Sort key amended 2026-04-26 — original `lastActivityAt desc` contradicted this node's ephemeral-list lock; audit-driven patch on new-session-dialog. `lastActivityAt` stays ephemeral, schema unchanged.)
  - Auto-syncs with the 90-day / 500-row retention policy (pinned-exempt) locked above: paths age out of the Recent list when their sessions age out of the retention window. No separate eviction logic.
  - Rejected alternative (storing a `recentPaths` array) would duplicate data already present in sessions.json and require its own eviction rule. Retained here as a closure note to prevent the field being reopened without context.

---

**Mirror-notes from session-history-sidebar 2026-04-19 explore**

_Confirmation that this node's schema is sufficient for the sidebar explore; one deliberate no-op; one pre-sized field validated as correctly scoped._

- **`pinOrder: number` field (already in v1 schema) validated as correctly scoped.** Session-history-sidebar's manual drag-to-reorder within the pinned region uses this field exactly as this node pre-sized it. New pin = `max(existing pinOrder) + 1` (append). Drag updates `pinOrder` values via Store facade writes. Unpinned rows do NOT use `pinOrder` (strictly `lastActivityAt`-sorted).
- **`undoStash` for user-Remove undo is IN-MEMORY ONLY, not persisted.** Deliberate no-op — no new field. App quit during the 5s undo window = deletion permanent; matches the existing disaster-recovery posture (persistence-layer's 3-snapshot rotation is the only safety net past the undo window).
- **Retention-window eviction = hard-delete.** Sessions aged out of the 90d/500-row window are removed from `sessions.json` without undo toast (toast is for user-triggered Remove only, not auto-eviction). No separate "archive" state in the schema; no `deleted_at` tombstone field — the 3-snapshot rotation (sessions: rotate_0 / rotate_1 / rotate_2) handles the disaster-recovery case.
- **`sidebar.collapsed: boolean` NOT added to `settings.json`.** Deliberate no-op. Sidebar collapse state is ephemeral (defaults to expanded each launch). Consistent with the no-speculative-settings-fields discipline: `ctrlWToastCount` (input-focus-management), `recentPaths` (new-session-dialog), `copyOnSelect` (input-focus-management) all stayed out by the same rule. Introduce `sidebar.collapsed` only if real usage shows expand-every-launch is meaningful friction.
- **`settings.json` v1 field count is 12 as of 2026-04-27** (was 13; net change: −2 retired Claude-specific fields `models` and `detection.spinnerPatterns`, +1 new generic field `commandPresets`, rename of `defaultCommand` → `defaultShell` is field-count-neutral). Session-history-sidebar adds zero fields. **`shell-integration` `/decide` 2026-04-27 (D4): zero new fields** — both proposed `shellIntegration.enabled` and `shellIntegration.autoInjectMode` dropped under no-speculative-settings discipline; count stays at 12. No node currently has pending field additions.

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_This node is the origin of both warn-don't-block invariant carve-outs. Consumption surfaces formalised._

- **`STORAGE_CORRUPTED`** — raised when Zod validation fails mid-run on `sessions.json` / `settings.json` (e.g. concurrent file rotation issue, disk integrity event). Carve-out #1 from ipc-architecture's warn-don't-block invariant: surfaces as **startup modal** (electron-shell-packaging owns the modal UI; consults this node's recovery-result channel; blocks `whenReady` completion until user acknowledges). Startup-time corruption is handled in-process before `whenReady` fires (existing per-file recovery policy — sessions: 3-snapshot rotation → quarantine; settings: quarantine + defaults); `STORAGE_CORRUPTED` IPC code is for the rare *mid-run* detection path.
- **`STORAGE_WRITE_FAILED`** — raised when `write-file-atomic` rename fails (disk full, permissions revoked mid-run, antivirus locking file). Carve-out #2: surfaces as **persistent banner** in-app _"Terminus cannot save changes — [reason]. Fix disk space / permissions and retry."_ Banner persists until next successful write; renderer subscribes to a state flag that the Store facade toggles. Silent swallow would equal silent data loss — explicitly banned by the invariant.
- **Both codes are the ONLY two exceptions** to the warn-don't-block invariant. All other error codes default to toast / silent-discard / field-error per the consumption matrix. If future persistence work surfaces a third error condition that feels blocking, first ask whether it can be handled as a toast + automatic retry — new blocking carve-outs require cross-node review.
- **Surface rules: see ipc-architecture's error-handling strategy section** for the full matrix. Do not duplicate surface rules locally.
- **`cause` field** on the `IpcError` envelope should carry the OS-level error detail (e.g. `EACCES`, `ENOSPC`, `EBUSY`) from the underlying fs call — renderer can optionally render this in the banner for actionable troubleshooting. Not required, but the envelope already supports it.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **The SQLite vs JSON tradeoff, reframed** — It's not "simple vs scalable," it's "build-pipeline pain vs query ergonomics."
  _Context: At this app's scale (low thousands of session rows), JSON is fast enough for everything. The actual cost of SQLite is the native-module build-and-distribute pipeline: `better-sqlite3` must be rebuilt per Electron version, matched to ABI, and ASAR-unpacked. Getting this wrong == "app crashes on user machines after update." The benefit is FTS5, migrations via a schema tool, and queries like "sessions in folder X ordered by lastActivityAt." Ask: do we **actually need** those queries, or are they nice-to-have? If in doubt, JSON._

- **File-write atomicity for JSON path** — If you pick JSON, crash-resilient writes are non-negotiable.
  _Context: Pattern: write to `sessions.json.tmp`, `fsync`, then `rename()` over `sessions.json`. Atomicity guaranteed by POSIX rename semantics (and Windows when on same drive). Without this, a crash mid-write corrupts the only copy of user data. Libraries like `write-file-atomic` handle this correctly._

- **Debounce vs write-on-every-change** — High-frequency state updates (status changes, lastActivityAt) can't go to disk on every event.
  _Context: For JSON: debounce at ~1s, flush on focus-loss and on shutdown. For SQLite: every write is cheap, but wrap batches in transactions. Either way, explicit flush on app quit / tray quit (use Electron's `before-quit`). Guard against "app killed by OS" — occasional data loss of last few seconds is acceptable; corruption is not._

- **Storage location** — `app.getPath('userData')` resolves to `%APPDATA%\Terminus\` on Windows, which is **roaming** by default.
  _Context: Roaming means the file follows the user across domain-joined machines. For a dev tool with session/folder data tied to a specific machine, that's usually wrong. Consider `path.join(app.getPath('appData'), '..', 'Local', 'Terminus')` or just `app.getPath('userData')` with the LocalAppData base. Decide explicitly rather than accepting the default._

- **Schema migration framework** — Hand-rolled versioned migrations vs `umzug`, `knex.migrate`, `db-migrate`.
  _Context: For SQLite path: `umzug` + `better-sqlite3` works well. Hand-rolled is fine if you keep a simple version table and `if version < N: run migration N`. For JSON: no real framework — version the file format, write transformer functions. Whichever you pick, **have a migration story from day 1**. Shipping v1 without migrations guarantees painful v2._

- **Single file or multiple** — One `terminus.db` vs `sessions.db` + `settings.json` + etc.
  _Context: Single file is easier to back up, corrupt-all-or-nothing. Multiple files isolate blast radius — settings corruption doesn't nuke sessions. For SQLite: one file with multiple tables. For JSON: at least settings separate from sessions — settings are human-editable, sessions aren't._

- **Secret storage separate from general persistence** — If any API keys, tokens, or per-session credentials end up here, they should NOT be in the main store.
  _Context: Plaintext API keys in JSON/SQLite is a smell. Electron's `safeStorage` API (macOS Keychain / Windows DPAPI / libsecret) exists for this. For the MVP, `claude` CLI handles its own auth — the app likely stores no secrets. Confirm and commit to "no secrets in our store" as a design rule._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Corruption recovery** — Both SQLite and JSON can corrupt (crash during write, disk error). Open-in-fallback-mode with a "we couldn't read your data, here's a backup from N days ago" message beats a crash loop. Keep last-N snapshots.

- **Multi-writer scenario** — If tray menu ever spawns a second renderer (settings window, about dialog) and both write settings, they race. Rule: one writer (main process), renderers send via IPC.

### Gotchas
Common mistakes or misconceptions in this area:

- **better-sqlite3 ABI mismatch** — Classic footgun. Ship a build that was rebuilt against Electron 28, user is on Electron 29 (auto-updated), module fails to load with cryptic error. Fix: CI rebuilds native modules per release; test installs on clean machines.

- **app.getPath('userData') has spaces on Windows** — Typical path: `C:\Users\First Last\AppData\Roaming\Terminus`. Scripts that invoke shell with this path without quoting break. Not usually a Node.js problem (fs APIs take paths as-is), but a problem if you ever shell out.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. **SQLite or JSON** for MVP? (The one question this node exists to answer.)
2. Storage location: roaming AppData (default) or LocalAppData?
3. Migration framework (hand-rolled / umzug / knex / JSON-version-transformers)?
4. Single file or multiple (settings separate from sessions)?
5. Repository interface shape (so we can swap backends if the MVP choice was wrong)?

## Connections
_Mapped: 2026-04-18 via /architector:map_

**Depends on** (must be decided/ready before this can resolve):
- `electron-shell-packaging` — `app.getPath('userData')` resolution, native-module packaging pipeline (ASAR unpack, electron-rebuild) must be settled before SQLite-vs-JSON call is credible
- `ipc-architecture` — repository interface calls cross main↔renderer; contract shape must accommodate the chosen backend

**Blocks** (depends on this):
- `pty-session-manager` — session metadata (id, name, path, model, timestamps, isPinned) lives here
- `layout-engine` — layout state (mode, pane arrangement, sizes) is persisted across launches
- `session-history-sidebar` — sidebar contents ARE the persisted history; retention/search/pin features are storage-shape-dependent
- `new-session-dialog` — recent-paths list and (if file-based) model-list config

**Shared concerns**:
- `electron-shell-packaging` — storage location and native-module packaging cut across both nodes

## History
- 2026-04-27 cross-node text update from `shell-integration` /architector:decide — both `shellIntegration.enabled` and `shellIntegration.autoInjectMode` formally dropped (D4 of bundle, no-speculative-settings discipline). Previously listed here as "pending additions"; now resolved with zero deltas. `settings.json` v1 field count stays at 12. **Back-edge text update only — maturity stays `ready`, no re-decide, no contract change.**
- 2026-04-26 /architector:decide — promoted `decided` → `ready`. All sub-decisions resolved (11-part bundle), no unresolved open questions (stale "Open questions" subsection from /new+/triage marked as resolved with cross-references to Decision section). All implications propagated to connected nodes (pty-session-manager, layout-engine, session-history-sidebar, new-session-dialog, ipc-architecture, electron-shell-packaging, terminal-rendering, session-overview-bar, e2e-testing, input-focus-management). Status promotion only — no substance change; today's audit-driven `lastActivityAt` patch on new-session-dialog explicitly preserved this node's schema unchanged. Triggered by /architector:finalize gate-check requiring all blocking nodes at `ready`.
- 2026-04-18 /architector:new — split out of PTY Session Manager; marked blocking;
  SQLite-vs-JSON flagged as the key decision
- 2026-04-19 /architector:explore (cross-node note from ipc-architecture) —
  captured validation rule: Zod (or equivalent) at startup disk reads, because
  data may come from a previous app version (external boundary in time).
  Orthogonal to SQLite-vs-JSON. Maturity unchanged (raw-idea) — backend
  choice still open
- 2026-04-19 /architector:explore — resolved all 6 triage questions into 11
  decide-ready leans. Key call: JSON over SQLite, driven by 90d/500-row/
  pinned-exempt workload + simple-filter-not-FTS search. Durable-only
  persistence collapses write cadence to O(user-actions/day) — no debounce,
  no before-quit flush, no background sync. LocalAppData override (not
  Roaming); 2 files split by writer (sessions app-only, settings human-
  editable); Zod discriminated-union-per-version for migration-as-read-
  pipeline; single Store facade over in-memory cache; per-file corruption
  recovery (sessions: 3-snapshot rotation → quarantine; settings: quarantine
  + defaults). build-toolchain ↔ persistence better-sqlite3 shared-concern
  closed as explicit-moot (retained with closure note, not removed). New
  coupled-decision connection with session-history-sidebar (rolling-window
  policy). status-detection non-dependency recorded. Maturity raw-idea →
  explored
- 2026-04-20 /architector:decide — locked 11-part bundle: JSON via write-file-atomic over SQLite (native-module pipeline cost > query wins at 90d/500-row workload; revisit if retention relaxed or FTS requested); durable-only split + synchronous writes; LocalAppData userData override; 2 files split by writer (sessions.json app-managed, settings.json human-editable); Zod discriminated-union as migration-as-read-pipeline; single Store facade with main-process-only writer; per-file asymmetric corruption recovery (sessions 3-snapshot rotation, settings quarantine+defaults); v1 schemas frozen (13 settings fields, sessions record + restartCount/lastRestartAt/restoreError + layout block); STORAGE_CORRUPTED + STORAGE_WRITE_FAILED confirmed as the only two warn-don't-block carve-outs. Two alternatives rejected on record: SQLite (workload-bound is hard, 10k+ drift is a new decision not a pre-pay trigger) and uniform recovery policy (asymmetry correctly models sessions-irreplaceable vs settings-regeneratable). Unblocks pty-session-manager, layout-engine, session-history-sidebar, new-session-dialog. Maturity explored → decided
