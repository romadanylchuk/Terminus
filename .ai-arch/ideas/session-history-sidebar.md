# Idea: Session History Sidebar
_Created: 2026-04-18_
_Slug: session-history-sidebar_

## Description
Left column listing every session ever opened, sorted by last activity. Lets the
user return quickly to projects they've worked on before, either by reactivating
a dead session or opening the folder. Scheduled for v0.4 in the user's roadmap.

Decided shape (v0.4 MVP): substring-searchable, date-grouped (sliding 7-day
window), drag-to-reorder pinned region, hard-delete-with-undo semantics,
button-toggle collapse to icon-only, ephemeral collapse state. Click semantics
match session-overview-bar (one mental model across both surfaces). No drag
from sidebar into layout-pane — click-to-restart is the happy path. No new IPC
surface; no new `settings.json` field.

## Priority
extension

## Maturity
decided

## Decision
_Decided: 2026-04-24_

### What Was Decided

**Bundle lock — all 16 explored leans ratified as stated** (see `## Notes`
Clusters 1–3 for full text). Summary of the 16, grouped:

- **Delete / Archive / Undo (1–5):** Remove = hard-delete from `sessions.json`
  + 5s undo toast + **single-slot in-memory `undoStash`**; no confirmation for
  pinned sessions (undo IS the warning); NO Archive action; `undoStash`
  in-memory only (not persisted); retention-window eviction = hard-delete
  without undo toast.
- **Search (6–8):** Case-insensitive substring over `name + folderPath` (~20
  LoC, zero dep); visible input at top of panel (no new hotkey; hidden when
  collapsed); `fuse.js` (~15KB) = named upgrade path if typo-pain reported.
- **Ordering / Pinning / Grouping / Collapse (9–16):** Manual drag-to-reorder
  within pinned region via existing `pinOrder: number` field (new pin appends
  `max+1`); unpinned strictly `lastActivityAt`-sorted and not draggable; click
  semantics match overview-bar (active→focus pane; stopped→restart same-ID;
  folder-missing→read-only inspect with Rebind CTA); right-click menu composes
  Restart / Reveal / Rebind (folder-missing) / Duplicate / Remove; sliding
  7-day date grouping (Today / Yesterday / This Week / Earlier) with local-time
  compute from UTC-stored timestamps; collapse-to-icon-only = button toggle at
  panel top (~40px width; status glyph only; hover tooltip; search hidden);
  sidebar collapsed state **ephemeral** — no 14th `settings.json` field.

**Cross-node question D-A resolved: (ii) no sidebar→pane drag.** Click-to-restart
covers the common case; default layout-engine placement handles the rest. The
layout-engine drag-semantics surface is NOT extended. This matches the outcome
layout-engine already locked; both nodes now agree without cross-node edits.

**Explicit invariant — single-slot `undoStash` enforced at Store-facade level.**
If a second Remove fires while the stash is occupied, the facade MUST overwrite
the stash (first undo forfeit) and reset the toast timer. Not queued, not
rejected, not silently ignored. **"Last Remove wins the undo slot"** is the
contract — not just documented behaviour but a facade-level invariant, so a
future implementer cannot quietly add queue logic "to be safe."

### Alternatives Considered

| Option | Why not chosen |
|--------|---------------|
| **Soft-archive (three-state: live / archived / removed)** | Stopped sessions already serve as "out of the way but recoverable"; pin covers "sort to top." A third state adds UI surface without clear UX gain. |
| **Confirmation dialog on Remove for pinned sessions** | Undo toast is symmetric protection; pin is a sort intent, not a safety intent. Adds friction without corresponding protection. Breaks warn-don't-block lineage. |
| **Persisted `undoStash` (cross-process undo window)** | Would feel like "two-phase delete" rather than "warn + recover." Composes poorly with the warn-don't-block invariant. No-speculative-fields discipline. |
| **Fuzzy search via `fuse.js` at MVP** | +15KB dep; fuzzy creates "why is this showing?" moments. Substring is predictable and instantaneous at this scale. Named upgrade path on concrete user report. |
| **SQLite FTS5 search** | Blocked by persistence-layer's locked JSON backend. Off the table. |
| **New hotkey for sidebar search (Ctrl+Shift+F / Ctrl+F)** | Namespaces already owned by terminal-search addon and focus-overlay. Visible input avoids pollution; no new-hotkey cost. |
| **Activity-order within pinned region** | Pin gesture is a stability intent; pin-order (like browser pinned tabs) matches the mental model. `pinOrder` schema field already provisioned for this. |
| **Calendar-week date grouping (Mon–Sun)** | Creates Monday-morning jump artefact. Sliding 7-day window is linear and predictable. |
| **Persistent `sidebar.collapsed` settings field (14th field)** | v0.4 UI preference; no-speculative-fields discipline (`ctrlWToastCount`, `recentPaths`, `copyOnSelect` lineage). Can add later if real usage shows friction. |
| **Drag-to-minimum-width collapse trigger** | Button is sufficient for daily use; drag adds implementation complexity. Named upgrade path. |
| **Queue-based multi-slot undo** | Implementer-trap: makes "what does undo restore?" unpredictable (user removes 3, expects last back, gets first). Explicit facade-level single-slot invariant forbids. |
| **D-A (i): sidebar→pane drag extends layout-engine surface** | Power-user polish, not MVP-critical. Would reopen layout-engine's already-locked drag-semantics decision. Click-to-restart covers common case; layout-engine default placement handles the rest. Named upgrade path. |

### Rationale

Three decision-shaping forces converged on this bundle:

1. **Warn-don't-block invariant** (ipc-architecture-owned) — Remove-undo toast
   is now a canonical example of warn-don't-block; the 16-lean bundle
   compounds the same philosophy across Remove, search, and collapse: surface
   the action with a recovery path, never block pre-emptively, never silently
   persist state the user didn't opt into.
2. **No-speculative-fields discipline** (persistence-layer-lineage) — `undoStash`
   in-memory only; no `sidebar.collapsed` field; settings.json v1 stays at
   13 fields. Same rule that kept `ctrlWToastCount` / `recentPaths` /
   `copyOnSelect` out stays consistent here.
3. **Consumer, not new-surface-introducer** — sidebar reuses every existing
   IPC surface (`restartSession`, delete-path via Store facade, `pinOrder`
   field already provisioned); consumes input-focus-management's Tab-order
   contract; uses layout-engine's already-decided drag semantics without
   extending them. Zero new surface area claimed; the node is almost entirely
   a composition of upstream locks.

D-A chose (ii) because the joint-decide constraint was explicit: (i) would
require reopening layout-engine (`ready`). Click-to-restart + default
placement is MVP-sufficient; the drag ergonomics, if ever needed, are a
power-user polish worth a future joint revisit.

The single-slot `undoStash` facade-level invariant is the one substantive
addition this session makes beyond ratification. It's an implementer guardrail,
not a behaviour change — prevents a predictable future drift toward queue logic.

### Implications

- **`persistence-layer` (ready):** No new fields. `pinOrder: number` used as
  designed. Retention = 90d OR 500 rows (pinned-exempt). Settings.json v1
  stays at 13 fields. `undoStash` lives in memory, not schema.
- **`pty-session-manager` (ready):** No new IPC. Click-to-restart uses existing
  `restartSession(sessionId)`. Same-ID restart semantics confirmed on this surface.
- **`session-overview-bar` (decided):** Click-semantics contract shared
  (active→focus / stopped→restart / folder-missing→read-only). Shared
  `<SessionRow>`/`<SessionTile>` + `<SessionContextMenu>` component opportunity
  for implementation phase.
- **`new-session-dialog` (decided):** "Duplicate" context-menu entry on sidebar
  rows = same dialog-entry-point as overview-bar tiles. Recent-paths dropdown
  derived from sidebar history via `store.sessions.getRecentPaths(10)`.
  Hard-deleted sessions do NOT contribute to Recent (by design).
- **`layout-engine` (ready):** D-A resolved matching layout-engine's already-locked
  outcome — no drag-semantics surface extension. Both nodes now agree without
  any edit to layout-engine required. Named future action (mirrors layout-engine's
  record): *"Sidebar→pane drag (v0.2+ candidate): activate if users report the
  two-gesture flow as meaningful friction. Requires joint revisit with
  layout-engine — it extends that node's drag-semantics surface."*
- **`input-focus-management` (decided):** No new hotkey claimed. Sidebar
  keyboard-nav (arrow keys / Enter) consumes the cluster-3 Tab-order contract
  already locked. When sidebar is expanded via keyboard shortcut, auto-focus
  the search input on restore.
- **`build-toolchain` (decided):** `fuse.js` (~15KB) named upgrade path only;
  not a MVP dep. Activation trigger = concrete user typo-pain report. Consistent
  with `string-argv` / `tinykeys` "named-upgrade-not-speculative-dep" lineage.
- **`ipc-architecture` (decided):** Remove-undo toast = one of five canonical
  warn-don't-block examples already enshrined there. No new error codes
  originate from this node. Surface rules for error codes encountered in
  sidebar context (`PTY_NOT_FOUND` on raced click-to-restart;
  `STORAGE_WRITE_FAILED` on Remove-time write surfacing as persistent banner
  rather than swallowed by undo flow) live in ipc-architecture's consumption
  matrix.
- **`status-detection` (depends-on):** Status icons in sidebar rows reflect
  last-known detection state. No new surface claimed on this node.

**Implementation-time guardrail (documented for Store-facade author):** The
`undoStash` single-slot invariant is a facade-level contract. Remove-path
pseudo-code shape:
```
store.sessions.remove(id):
  if undoStash.occupied:
    undoStash.clear()     # first undo forfeit — last Remove wins
    toastTimer.reset()    # old toast dismissed on new Remove
  undoStash.set(sessionRecord)
  sessions.json.delete(id)
  toast.show("Session removed. Undo", 5s)
```
No queue. No ignore. No reject. Future implementer MUST NOT add queue logic.

## Notes
**Structure**
- Sorted by `lastActivityAt` descending — newest on top
- Optional date grouping: Today / Yesterday / This Week / Earlier
- Row: status icon + name + last-activity time
- Hover: folder path + model
- Click active session → open in main area
- Click stopped session → offer: restart in same folder | reveal in Explorer
- Search/filter by name or path
- Pin — stick a row to the top
- Collapsible to icon-only for screen-space economy

**Open questions** _(all resolved 2026-04-19 — see Exploration Outcomes below)_
- ~~Should restart create a new session record or resurrect the old one?~~ → **resolved 2026-04-19 via pty-session-manager explore: same-ID (resurrect)**. One row per session, status flips `stopped → stopping → active`. Sidebar UX assumes this rule; no list growth on restart.
- Retention: ~~keep everything forever, or cap (e.g. last 500)?~~ → **resolved 2026-04-19 via persistence-layer explore: 90 days OR 500 sessions whichever first, pinned exempt.** Coupled decision with persistence-layer; this node owns the UX surface.
- ~~Delete operation — remove from history vs just hide?~~ → **resolved 2026-04-19 via this-node explore: hard-delete + 5s undo toast.** No separate "Archive" action; sidebar's natural "stopped session" state serves as the recoverable form; pin is the "sort to top" mechanism.

---

**Mirror-notes from pty-session-manager 2026-04-19 explore**

- **Restart-identity (same-ID)** resolved. Sidebar renders one row per session; `restartCount` and `lastRestartAt` (durable fields on sessions.json) may optionally surface as a tooltip or small badge on the row — UX choice deferred to this node. Row status transitions `stopped → stopping → active`; `stopping` renders greyed with a spinner glyph (no pulse), matching overview-bar treatment.
- **`restoreError: 'folder-missing'` row rendering.** Sessions with `restoreError` set (folder unmounted / deleted at launch scan) render greyed; hover shows `"Folder not found: {folderPath}"`. Right-click context menu for this state:
  - **"Rebind to new folder…"** — opens folder picker; updates `folderPath`, clears `restoreError`, row returns to normal stopped appearance.
  - **"Remove session"** — deletes the sessions.json row entirely (distinct from v0.4's "hide" semantics still to be decided).
  - **"Restart"** — disabled with tooltip `"Folder missing — rebind first"`.
- **"Reveal in Explorer"** on a `restoreError` session — disabled (triage gotcha covers the core issue: opening a missing path silently foregrounds `C:\`).

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

**Sidebar row context menu gains "Duplicate" item.**

- Opens new-session-dialog prefilled with source session's `folderPath`, name-suffixed `" (N+1)"` (N = max existing " (N)" suffix on siblings sharing the folder; collision auto-resolved at dialog mount), and source session's model.
- Identical behaviour to the "Duplicate" item on overview-bar tiles — one dialog-entry-point path, two surfaces firing it. Shared `<SessionContextMenu>` component opportunity (composes with the already-noted shared `<SessionRow>`/`<SessionTile>` component).
- Context menu on sidebar rows composes as: **Rebind (folder-missing only) / Remove / Duplicate (new) / Reveal in Explorer (disabled if folder missing) / Restart (disabled if folder missing)**.
- **Duplicate on a `restoreError: 'folder-missing'` row remains ENABLED** — produces a new dialog-filled state with the same missing folder; the dialog's field-level validation surfaces "Folder not found" and the user can adjust the path before launch. Consistent with "let the dialog validate" discipline; no pre-block at the sidebar level.

**Recent-paths in new-session-dialog is DERIVED from this same session history.**

- `store.sessions.getRecentPaths(10)` returns `distinct(sessions.map(s => s.folderPath)).sort(by MAX(s.lastRestartAt ?? 0, s.createdAt) desc).slice(0, 10)` — so the sidebar's own session list is the authoritative source for the dialog's Recent dropdown. (Sort key amended 2026-04-26 — see new-session-dialog.md lean #12; `lastActivityAt` is ephemeral per persistence-layer.)
- Pinned-exempt retention (90d / 500-row) means pinned sessions contribute to Recent longer than the window would otherwise allow — already consistent with "pinned sessions don't age out" mental model.

---

**Exploration outcomes — 2026-04-19 (this-node focused)**

_Eighteen decide-ready leans across three clusters (delete/archive/undo semantics; search & filtering; ordering/pinning/grouping/collapse). Not yet locked via /architector:decide._

### Cluster 1 — Delete, archive, and undo

**1. "Remove session" = hard-delete from `sessions.json` + 5s undo toast + single-slot in-memory stash.**
- On user-triggered Remove: capture full session record into `undoStash` (single in-memory slot); delete from `sessions.json` immediately; show toast `"Session removed. Undo"` with 5-second timer.
- On Undo click: restore record to `sessions.json`, render at original sort position, clear `undoStash`.
- On timeout or second Remove within window: `undoStash` cleared, deletion permanent. **Second removal within window forfeits first undo** — predictable single-slot semantics, no multi-undo complexity.
- Date-group-flip artefact: if the 5s undo window crosses a group boundary (e.g. Remove at 23:58, Undo at 00:03), restored row renders in the new group ("Yesterday" instead of "Today"). Acceptable — `lastActivityAt` is unchanged; only the rendering group shifts.

**2. No confirmation for pinned sessions on Remove.**
- Undo toast covers accidents equally for pinned and unpinned rows. Pinned sessions aren't special from the accident-recovery perspective.
- Consistent with the **warn-don't-block** principle (same lineage as Ctrl+W toast, duplicate-folder banner): undo IS the warning, after the fact.
- Rejected: confirmation dialog for pinned (iii); auto-unpin-before-remove (ii) — both add friction without corresponding protection.

**3. No "Archive" action.**
- Stopped sessions in the sidebar already serve as the natural "out of the way but recoverable" state.
- Pin handles the "I want this sorted to top" intent.
- Three-state model (live / archived / removed) rejected — adds a UI state between "present" and "removed" with no clear UX gain.

**4. `undoStash` is in-memory only; NOT persisted.**
- Deliberate no-op on persistence-layer. No new field.
- App quit during the undo window = deletion permanent (undo window is tied to toast lifetime, not process lifetime). Matches `ctrlWToastCount` / `recentPaths` / `copyOnSelect` lineage of "no speculative settings fields."

**5. Retention-window eviction = hard delete.**
- Sessions that age out of the 90d/500-row retention window are removed from `sessions.json` without undo toast (the toast is for user-triggered Remove, not automatic eviction). Persistence-layer's 3-snapshot rotation is the only recovery path — matches the existing disaster-recovery posture.

### Cluster 2 — Search & filtering

**6. Search backend = case-insensitive substring over `name + folderPath`.**
- ~20 LoC, zero runtime dependency. Predictable: "why does this result appear?" is never ambiguous — it matches because the substring is present.
- **(b) Fuzzy via `fuse.js` rejected for MVP** (~15KB, and fuzzy creates "why is this showing?" moments for users expecting exact matching).
- **(c) SQLite FTS5 off the table** — blocked by persistence-layer's locked JSON backend.

**7. Search UI surface = visible input at top of sidebar panel.**
- Always discoverable; no new hotkey (Ctrl+Shift+F owned by terminal-search addon per terminal-rendering; Ctrl+F owned by focus-overlay per layout-engine). Visible input avoids polluting those namespaces.
- Live filter: results update on each keystroke. Empty input = show all.
- Search input **hidden when sidebar is collapsed to icon-only** (lock #16).

**8. `fuse.js` (~15KB) = named upgrade path.**
- Activation trigger: concrete user report of typo-pain in real use. Not added speculatively.
- Build-toolchain cross-noted: dep named, NOT added as MVP.

### Cluster 3 — Ordering, pinning, grouping, collapse

**9. Pin-order = manual drag-to-reorder within pinned region; uses existing `pinOrder` field.**
- `pinOrder: number` is already in the `sessions.json` v1 schema (locked in persistence-layer's explore — pre-sized for this feature).
- New pin: `pinOrder = max(existing pinOrder) + 1` (appends to end of pinned region).
- Drag gesture within pinned region updates `pinOrder` values; persists via Store facade write.
- Unpinned rows are strictly `lastActivityAt`-sorted and **not draggable** — dragging unpinned would create an implicit-pin / manual-ordering intermediate state, breaking the two-state model.

**10. Click/Enter on active session = focus its pane (if placed in layout) or reveal in bar.**
- Matches existing overview-bar tile-click semantics — one mental model across both surfaces.

**11. Click/Enter on stopped session = restart in same folder (same-ID per pty-session-manager lock).**
- Primary action; no intermediate popover.
- Consistent with overview-bar tile click-on-stopped semantics.
- Row status flips `stopped → stopping → active`; if session was placed in a layout pane previously, restart surfaces there; otherwise placement follows default layout-engine logic (available pane or bar).

**12. Click/Enter on folder-missing stopped session = read-only inspect with Rebind as primary CTA.**
- Locked override inherited from pty-session-manager + overview-bar explores. Restart is disabled until Rebind; the click action opens the session's prior state for inspection.

**13. Right-click context menu (composed across prior explores + this-node)**
- **Restart** — same-ID restart (disabled if `restoreError: 'folder-missing'`)
- **Reveal in Explorer** — opens `folderPath` in Windows Explorer (disabled if folder missing — the "opens `C:\`" gotcha resolution)
- **Rebind to new folder…** — folder-missing only; clears `restoreError`
- **Duplicate** — opens new-session-dialog prefilled (from new-session-dialog mirror-note)
- **Remove** — hard-delete + 5s undo toast (lock #1)

**14. Date grouping = sliding 7-day window, local-time compute from UTC-stored timestamps.**
- Groups (computed at render time):
  - **Today** — current local calendar day
  - **Yesterday** — previous local calendar day
  - **This Week** — 2–7 days ago
  - **Earlier** — 8+ days ago
- Sliding window, not calendar week — predictable linear progression, no Monday-morning jump.
- `lastActivityAt` stored as UTC ISO 8601 (matches persistence-layer's existing timestamp idiom); local-date computed client-side.
- Midnight-flip while using the app IS acceptable (session from 20 minutes ago flips from "Today" to "Yesterday" at 00:00) — matches OS file-browser conventions.

**15. Collapse-to-icon-only behaviour = button toggle; drag-to-minimum deferred.**
- Trigger: button (double-arrow glyph) at top of sidebar panel. Toggles expanded ↔ collapsed.
- **Drag-to-minimum-width named as upgrade path** — button is sufficient for daily use; drag-collapse adds implementation complexity without MVP necessity.
- Collapsed state details:
  - Width ~40px (one icon + padding).
  - Row content = status-icon glyph only (▶ ⏸ ○ ⚠).
  - Hover tooltip = name + `lastActivityAt` + model.
  - Search input hidden.
  - Click/Enter preserved (restart / read-only inspect per locks #11–12).
  - Right-click preserved.
  - Keyboard nav preserved (rows still navigable, visually compressed).
  - When expanded via a keyboard shortcut, auto-focus the search input on restore.

**16. Sidebar collapsed state = ephemeral (defaults to expanded each launch); NO 14th `settings.json` field.**
- Consistent with "no speculative settings fields" discipline (`ctrlWToastCount`, `recentPaths`, `copyOnSelect`, `rendering.copyOnSelect` — all stayed out by the same rule).
- v0.4 roadmap scope means adding a schema field for a UI preference now is premature. `sidebar.collapsed: boolean` can be introduced later if real usage shows expand-every-launch is meaningful friction.
- Settings.json v1 total remains at **13**.

---

**Open cross-node question (deferred to /architector:decide)**

- **Drag-from-sidebar-row → layout-pane.** The layout-engine explore locked drag semantics for bar↔pane and pane↔pane; sidebar drag was not covered. Two options to resolve jointly with layout-engine: (i) sidebar rows also support drag-into-pane (drag a stopped session → restart in that pane; extends layout-engine's drag-semantics surface); (ii) no sidebar→pane drag (click-to-restart covers common case; default placement handles the rest). Not MVP-critical — click-to-restart is the happy path; drag would be power-user polish. Must be resolved jointly because it extends the drag-semantics surface area that layout-engine owns.

---

**Cross-node propagations (mirror-noted in 8 targets)**

- `persistence-layer` — **deliberate no-op.** `undoStash` in-memory only (not persisted); `sidebar.collapsed` ephemeral (no 14th settings field). `pinOrder: number` field already in v1 schema, used as designed by this node's pin-drag feature. Retention-window eviction is hard-delete (matches existing policy). Settings.json v1 total remains at 13.
- `pty-session-manager` — no new IPC surface; click-to-restart uses existing `restartSession(sessionId)`; Remove uses existing session-delete Store facade write. Consistency confirmation: stopped-session click semantics match on both sidebar and overview-bar.
- `session-overview-bar` — consistency note: single-click = primary action pattern shared (active → focus pane; stopped → restart; folder-missing → read-only inspect). One mental model across both session-representation surfaces.
- `new-session-dialog` — Removed sessions (hard-deleted) do **NOT** contribute to recent-paths derivation. By design: users who remove a session are signalling "get rid of this folder too." Consistent with the hard-delete-means-gone semantic.
- `layout-engine` — open cross-node question flagged: drag-from-sidebar-row → layout-pane. Joint /decide required before either node reaches `decided`. Lean: defer to power-user-polish; not MVP-critical.
- `input-focus-management` — sidebar search input at top of panel does NOT claim a new hotkey; Ctrl+Shift+F (terminal search) and Ctrl+F (focus overlay) namespaces stay unpolluted. Sidebar keyboard nav (arrow keys navigate rows, Enter activates) is already locked in input-focus-management's cluster-3 Tab-order contract — this node is a consumer, not a new-surface-introducer.
- `build-toolchain` — `fuse.js` (~15KB) named as upgrade path for search if typo-pain is reported; NOT added as MVP dep. Consistent with `string-argv` / `tinykeys` "named-upgrade-not-speculative-dep" lineage.
- `ipc-architecture` — no new commands or events required. All sidebar operations (restart, remove, create-via-undo-restore, update `pinOrder`) go through the existing Store facade writes locked in persistence-layer + the existing `restartSession` / `deleteSession` IPC surface from pty-session-manager. No new surface area claimed.

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_The Remove-undo toast is cited as a canonical warn-don't-block instance. Invariant ownership transferred to ipc-architecture; no behaviour change here._

- **Remove-undo toast = canonical warn-don't-block instance.** The 5s undo toast + single-slot in-memory stash pattern is now explicitly listed in ipc-architecture's error-handling strategy section as one of five canonical examples of the warn-don't-block invariant (alongside Ctrl+W toast, duplicate-folder banner, `PTY_STOPPING` silent discard, `SESSION_NOT_FOUND` silent dismiss). The undo toast is deliberate warn-with-recovery — neither blocking nor silent; it acknowledges a potentially-wrong action and offers one-click reversal within a bounded window.
- **No IPC error codes originate from this node.** All sidebar operations reuse existing IPC surfaces; error responses (if any) flow through the existing catalogue (`PTY_NOT_FOUND` on click-to-restart of a session that raced-out; `STORAGE_WRITE_FAILED` on Remove-time write failure surfacing as the persistent banner, NOT swallowed by the undo flow).
- **Undo stash is ephemeral by design** — this explore's deliberate no-op on persistence of `undoStash` composes naturally with the warn-don't-block invariant. A persisted undo window would feel more like "two-phase delete" than "warn + recover." The invariant's shape ("unresolvable or race conditions are silently discarded or surfaced as dismissible toasts") fits the undo-toast exactly.
- **Surface rules for any error codes surfacing in sidebar context: see ipc-architecture's consumption matrix.** Do not duplicate surface rules locally.
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Restart-same-session identity** — Clicking "restart" on a stopped session in the sidebar: does it reuse the UUID (continuity) or create a new session row linked to the old?
  _Context: This is the same decision as in PTY Session Manager, surfaced from the user's end. Sidebar UX assumes the first answer — one row, status flips from stopped to active. If PTY Session Manager decides otherwise, the sidebar shows a list that grows on every restart, which is noisy. Lock the decision once in PTY Session Manager, respect it here._

- **Retention policy** — Unbounded history, capped row count, or age-based pruning?
  _Context: Even heavy users won't exceed low thousands of session records. SQLite handles this without breaking a sweat; JSON gets uncomfortable above ~10k entries. Cap suggestion: 2000 rows with FIFO on `lastActivityAt` past that. Soft-delete flag (user-archived) excluded from cap._

- **Search backend** — Fuzzy (fuse.js), substring, or SQLite FTS5?
  _Context: At sidebar scale (few thousand rows), plain substring over name+path is instantaneous and has predictable behaviour. Fuzzy is nicer for typos but surprises users ("why is this showing up"). FTS5 is overkill here. Pick substring; add fuzzy as an opt-in later if users ask._

- **Pin ordering vs activity ordering** — Pinned rows at top, but within pins: pin-order or activity-order?
  _Context: Two natural mental models. Pin-order (like browser pinned tabs) gives stability; activity-order within pinned matches the rest of the list. Pick one and document — either is defensible, silent switching confuses users._

- **Date grouping edge cases** — "Today", "Yesterday", "This Week": local time or UTC? What about 2 am edge cases?
  _Context: Always local time for user-facing grouping. Store timestamps in UTC (ISO 8601). "Today" = same local calendar day. Test at midnight — users do work at 1 am, don't want "this session is from today" flipping to "yesterday" while they're still using it._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Delete vs archive** — "Remove from history" semantics: hard delete (gone forever) or soft archive (hidden but recoverable). Users expect undo. Soft-delete with a small trash UI is the safe default.

### Gotchas
Common mistakes or misconceptions in this area:

- **"Reveal in Explorer" on missing folder** — When target folder no longer exists, Windows Explorer opens `C:\` silently. Check existence before shelling out, surface a friendly error.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. What's the restart-identity rule (inherited from PTY Session Manager)?
2. Retention policy (uncapped / capped / age-based)?
3. Search implementation (substring / fuzzy / FTS5)?
4. Delete vs archive semantics and undo story?

## Connections
_Mapped: 2026-04-18 via /architector:map — updated 2026-04-19 via /architector:map + /architector:explore_

**Depends on** (must be decided/ready before this can resolve):
- `persistence-layer` _(strengthened 2026-04-19 from this-node explore)_ — sidebar contents ARE the persisted history; retention/search/pin features are storage-shape-dependent. `pinOrder: number` field already in v1 schema is used as designed by manual drag-to-reorder within pinned region. Retention-window eviction is hard-delete (matches existing policy); `undoStash` (user-Remove undo) is in-memory only, not persisted. Settings.json v1 total stays at 13 — no `sidebar.collapsed` field (ephemeral state; consistent with no-speculative-fields discipline).
- `pty-session-manager` — restart semantics (same-ID vs new-ID) dictate whether a restored session re-uses the same sidebar row. Click-to-restart uses existing `restartSession(sessionId)` IPC; Remove uses existing delete path.
- `status-detection` — status icons in history rows reflect last-known detection state.

**Shared concerns**:
- `pty-session-manager` — restart-identity rule must be the same answer in both nodes (**resolved 2026-04-19:** same-ID). Click-on-stopped-row semantics confirmed: single-click = restart; single-click on folder-missing row = read-only inspect with Rebind primary CTA.
- `session-overview-bar` _(strengthened 2026-04-19 from this-node explore)_ — both render "a session with status"; shared `<SessionRow>`/`<SessionTile>` + `<SessionContextMenu>` component opportunity. Click semantics consistent across both surfaces: active→focus, stopped→restart, folder-missing→read-only inspect. One mental model.
- `new-session-dialog` _(added 2026-04-19 via new-session-dialog explore)_ — sidebar row context menu gains "Duplicate" item; recent-paths in the dialog are derived from this session history via `store.sessions.getRecentPaths(10)`. Removed sessions (hard-deleted) do NOT contribute to Recent — by design; consistent with hard-delete-means-gone semantic.
- `build-toolchain` _(added 2026-04-19 from this-node explore)_ — `fuse.js` (~15KB) named as upgrade path for fuzzy search if typo-pain is reported; NOT a MVP dep. Substring search (~20 LoC, zero dep) is MVP-sufficient. Activation trigger: concrete user report.
- `input-focus-management` _(added 2026-04-19 from this-node explore)_ — sidebar search input at top of panel does NOT claim a new hotkey (Ctrl+Shift+F owned by terminal search, Ctrl+F by focus-overlay); visible input avoids namespace pollution. Sidebar keyboard nav (arrow keys, Enter activates) is already locked in input-focus-management's cluster-3 Tab-order contract — this node is a consumer of that contract.

**Open cross-node question (deferred to joint /architector:decide)**:
- `layout-engine` _(flagged 2026-04-19 from this-node explore)_ — **drag-from-sidebar-row → layout-pane is UNSPECIFIED.** Layout-engine's drag semantics (pure swap, bar↔pane + pane↔pane) don't cover sidebar-as-drag-source. Two options to resolve jointly: (i) extend drag-semantics to include sidebar-row as a drag source (stopped session restarts in target pane); (ii) no sidebar→pane drag — click-to-restart covers common case, default placement handles the rest. Must be resolved jointly because it extends the drag-semantics surface area that layout-engine owns. Not MVP-critical; power-user polish.

## History
- 2026-04-18 /architector:new — captured; v0.4 scope per user roadmap
- 2026-04-19 (cross-node from pty-session-manager /architector:explore) — restart-identity shared-concern resolved (same-ID); `restoreError: 'folder-missing'` durable field lands on sessions.json and drives greyed-row rendering + right-click Rebind/Remove context menu + disabled Restart button. Retention policy (90d / 500-row / pinned-exempt) also settled via persistence-layer explore; noted inline in Open questions. Maturity unchanged (raw-idea) — delete-vs-archive semantics + search backend + pin-ordering + date-grouping still open for this node's own explore.
- 2026-04-24 /architector:decide — bundle-lock of all 16 explored leans across three clusters (Delete/Archive/Undo 1–5; Search 6–8; Ordering/Pinning/Grouping/Collapse 9–16) ratified without caveats. Open cross-node question D-A resolved: **(ii) no sidebar→pane drag** — click-to-restart covers the common case; layout-engine drag-semantics surface NOT extended, matching layout-engine's already-locked outcome (no cascade edits required). Named future action mirrored from layout-engine: "sidebar→pane drag = v0.2+ candidate; activate on user report of two-gesture friction; requires joint revisit with layout-engine." ONE substantive addition beyond ratification: **`undoStash` single-slot invariant must be enforced at Store-facade level — not just documented.** "Last Remove wins the undo slot" — if a second Remove fires while stash is occupied, facade MUST overwrite stash (first undo forfeit) and reset toast timer; no queue, no reject, no silent ignore. Documented in Decision section's Implementation guardrail as pseudo-code for future implementer. Rationale: prevents predictable drift toward queue logic ("to be safe") that would make undo unpredictable (user removes 3, expects last back, gets first). Lightest decide session in the project — exploration did the heavy lifting; /decide was effectively a ratification pass plus one cross-node resolution plus one invariant-escalation. Maturity explored → decided.
- 2026-04-19 /architector:explore — resolved all remaining open questions into 16 decide-ready leans across three clusters. CLUSTER 1 — DELETE/UNDO: (1) "Remove" = hard-delete from sessions.json + 5s undo toast + single-slot in-memory stash; (2) undo restores at original sort position based on captured lastActivityAt (date-group flip on boundary-crossing acceptable); (3) second Remove within window forfeits first undo — predictable single-slot semantics; (4) no confirmation for pinned sessions (undo IS the warning; warn-don't-block lineage); (5) NO "Archive" action — three-state model rejected; pin=sort-to-top, ignore=drop-in-list serve the same intent; (6) undoStash in-memory only, not persisted (deliberate no-op); (7) retention-window eviction is hard-delete (no auto-eviction undo). CLUSTER 2 — SEARCH: (8) case-insensitive substring over name+folderPath (~20 LoC, zero dep); (9) visible input at top of sidebar panel (no new hotkey; Ctrl+Shift+F and Ctrl+F namespaces stay unpolluted); (10) fuse.js (~15KB) named as upgrade path if typo-pain reported. CLUSTER 3 — ORDERING/PINNING/GROUPING/COLLAPSE: (11) pin-order = manual drag-to-reorder within pinned region, uses existing pinOrder field (persistence-layer pre-sized schema for this); new pins append (max+1); unpinned strictly activity-sorted and NOT draggable; (12) click/Enter on active = focus pane; click/Enter on stopped = restart in same folder (same-ID); click/Enter on folder-missing = read-only inspect with Rebind primary CTA — consistent with overview-bar tile click semantics; (13) right-click context menu composed: Restart / Reveal / Rebind (folder-missing) / Duplicate / Remove; (14) date grouping = sliding 7-day window (Today / Yesterday / This Week / Earlier), local-time compute from UTC-stored timestamps; (15) collapse-to-icon-only = button toggle at top of panel, ~40px width, status glyph only, hover tooltip name+time+model, search hidden when collapsed; drag-to-minimum-width named as upgrade path; (16) sidebar collapsed state EPHEMERAL (defaults to expanded each launch); NO 14th settings.json field — consistent with no-speculative-fields discipline (ctrlWToastCount, recentPaths, copyOnSelect lineage). OPEN CROSS-NODE QUESTION (flagged, deferred to joint /decide): drag-from-sidebar-row → layout-pane — extends layout-engine's drag-semantics surface; click-to-restart covers common case; power-user polish, not MVP-critical. Cross-node propagations mirror-noted in 8 targets: persistence-layer (deliberate no-op on fields + pinOrder usage confirmation), pty-session-manager (no new IPC; click-to-restart via existing restartSession), session-overview-bar (click-semantics consistency note), new-session-dialog (Removed sessions don't contribute to Recent by design), layout-engine (open-question flag for drag-from-sidebar), input-focus-management (no new hotkey; consumes existing Tab-order contract), build-toolchain (fuse.js named upgrade path), ipc-architecture (no new surface claimed). New connection edges: session-history-sidebar ↔ new-session-dialog shared-concern (Duplicate menu + recent-paths derivation); session-history-sidebar ↔ build-toolchain shared-concern (fuse.js upgrade path); session-history-sidebar ↔ input-focus-management shared-concern (no-new-hotkey + sidebar keyboard nav consumer). Strengthened: session-history-sidebar → persistence-layer dependency (pinOrder usage + deliberate no-op); session-history-sidebar ↔ session-overview-bar shared-concern (click-semantics consistency + <SessionContextMenu> convergence). Open cross-node edge flagged: session-history-sidebar ↔ layout-engine (drag-from-sidebar-to-pane — joint /decide required). Maturity raw-idea → explored. With this, all 13 nodes are now explored (or decision-ready); awaits formal /architector:decide sweeps.
