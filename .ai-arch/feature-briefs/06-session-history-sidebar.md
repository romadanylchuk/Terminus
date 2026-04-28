# Feature Brief: Session History Sidebar (v0.4)
_Stage: 06_
_Created: 2026-04-24 via /architector:finalize_
_Renumbered 05 → 06 on 2026-04-27 via /architector:finalize when Stage 05 (shell-integration) was inserted between Status Detection and this stage._
_Arch nodes covered: session-history-sidebar_

## Goal
Deliver the left-column session history: a substring-searchable, date-grouped, pinnable list of every session ever opened, sorted by last activity. Lets the user return quickly to prior work by reactivating a dead session (click-to-restart) or opening the folder (reveal in Explorer). After this stage, the app is feature-complete at the v0.4 milestone — every session created by the user remains discoverable, reorderable, and reversibly removable.

## Context
- Stage 01–05 have landed: foundation, MVP core, v0.2 features (new-session-dialog + overview-bar), status detection (v0.3 — rungs 2+3 floor), shell-integration (v0.3.5 — OSC 133 rung-1 + OSC 7 CWD capture).
- `pinOrder: number` field is already in `sessions.json` v1 schema (Stage 01 pre-sized for this feature).
- Retention policy (90d / 500 sessions / pinned-exempt) is already enforced in persistence-layer.
- Same-ID restart contract is live (Stage 02 `restartSession(sessionId)` IPC).
- `<SessionRow>` / `<SessionTile>` / `<SessionContextMenu>` shared components exist (Stage 03) with overview-bar as the current tile consumer.
- `store.sessions.getRecentPaths(10)` derivation is live (Stage 03); sidebar's content IS the source.
- `focusSession({ sessionId })` IPC exists (Stage 03).
- **OSC 7 CWD ephemeral per-session record** exists (Stage 05) — additive surface this sidebar can optionally consume to display "last cwd inside session" alongside the session's `folderPath`. Not a hard prerequisite; sidebar functions correctly without it.
- **No new IPC surface claimed by this stage.** No new `settings.json` field. `settings.json` v1 total stays at 13.
- Layout-engine's already-locked outcome: sidebar-row → layout-pane drag is explicitly NOT supported for MVP (named v0.2+ upgrade path; requires joint revisit).

## What Needs to Be Built

### Structure & data source
- **Left column** listing every session in `sessions.json` (respecting retention: 90d OR 500 sessions whichever first, pinned-exempt).
- **Sorted by `lastActivityAt` descending** (ephemeral field maintained in-memory per persistence-layer split; surfaces for display only).
- **Two regions:** pinned (top, manually ordered via `pinOrder`) + unpinned (below, strictly `lastActivityAt` sorted).

### Delete / Archive / Undo (Cluster 1)
- **"Remove session" = hard-delete** from `sessions.json` + **5s undo toast** + **single-slot in-memory `undoStash`**.
- On user-triggered Remove: capture full session record into `undoStash` (single in-memory slot); delete from `sessions.json` immediately; show toast `"Session removed. Undo"` with 5s timer.
- On Undo click: restore record to `sessions.json`, render at original sort position, clear `undoStash`.
- On timeout or second Remove within window: `undoStash` cleared, deletion permanent.
- **Single-slot invariant enforced at Store facade** — "Last Remove wins the undo slot." If a second Remove fires while stash is occupied, the facade **MUST** overwrite (first undo forfeit) and reset the toast timer. Not queued, not rejected, not silently ignored. Implementer-guardrail pseudo-code:
  ```
  store.sessions.remove(id):
    if undoStash.occupied:
      undoStash.clear()     # first undo forfeit — last Remove wins
      toastTimer.reset()    # old toast dismissed on new Remove
    undoStash.set(sessionRecord)
    sessions.json.delete(id)
    toast.show("Session removed. Undo", 5s)
  ```
- **Date-group-flip artefact acceptable** — if the 5s undo window crosses a group boundary (Remove at 23:58, Undo at 00:03), restored row renders in the new group ("Yesterday" instead of "Today"). `lastActivityAt` is unchanged; only the rendering group shifts.
- **No confirmation for pinned sessions on Remove.** Undo toast covers accidents equally for pinned and unpinned rows. Pin is a sort intent, not a safety intent. Consistent with warn-don't-block.
- **NO "Archive" action.** Stopped sessions already serve as "out of the way but recoverable"; pin covers "sort to top." Three-state model rejected.
- **`undoStash` in-memory only; NOT persisted.** Deliberate no-op on `sessions.json` schema. App quit during undo window = deletion permanent (undo tied to toast lifetime, not process lifetime).
- **Retention-window eviction = hard-delete, NO undo toast.** Auto-eviction is silent; persistence-layer's 3-snapshot rotation is the only recovery path.
- **Hard-deleted sessions do NOT contribute to recent-paths** (new-session-dialog dropdown). By design; consistent with hard-delete-means-gone semantic.

### Search (Cluster 2)
- **Backend = case-insensitive substring over `name + folderPath`.** ~20 LoC, zero runtime dep.
- **UI surface = visible input at top of sidebar panel.** Always discoverable; no new hotkey (Ctrl+Shift+F owned by terminal-search; Ctrl+F owned by focus-overlay). Search input **hidden when sidebar is collapsed**.
- **Live filter** — results update on each keystroke. Empty input = show all.
- **`fuse.js` (~15KB) = named upgrade path only.** Activation trigger = concrete user typo-pain report.

### Ordering / Pinning / Grouping / Collapse (Cluster 3)
- **Manual drag-to-reorder within pinned region.** Uses existing `pinOrder: number` field. New pin appends (`max(existing) + 1`). Drag gesture updates `pinOrder` values; persists via Store facade write.
- **Unpinned rows strictly `lastActivityAt`-sorted and NOT draggable** — dragging unpinned would create implicit-pin / manual-ordering intermediate state, breaking two-state model.
- **Click/Enter on active session** → focus its pane (if placed in layout) or reveal in bar. Matches overview-bar tile-click semantics.
- **Click/Enter on stopped session** → **restart in same folder (same-ID).** Row status flips `stopped → stopping → active`. If previously placed in layout pane, restart surfaces there; otherwise default layout-engine placement logic (available pane or bar).
- **Click/Enter on folder-missing stopped session** → read-only inspect with Rebind as primary CTA. Restart disabled until Rebind.
- **Right-click context menu composes** (reuses Stage 03's `<SessionContextMenu>`):
  - **Restart** — same-ID via existing `restartSession(sessionId)` (disabled if `restoreError: 'folder-missing'`)
  - **Reveal in Explorer** — opens `folderPath` in Windows Explorer (disabled if folder missing — prevents the "opens `C:\`" silent foreground gotcha)
  - **Rebind to new folder…** — folder-missing only; opens folder picker; updates `folderPath`, clears `restoreError`, row returns to normal stopped appearance
  - **Duplicate** — opens new-session-dialog prefilled per Stage 03 entry-point (c). Enabled even on `restoreError: 'folder-missing'` rows — dialog validates "Folder not found" at field level.
  - **Remove** — hard-delete + 5s undo toast (see Cluster 1)
- **Date grouping = sliding 7-day window, local-time compute from UTC-stored timestamps.**
  - **Today** — current local calendar day
  - **Yesterday** — previous local calendar day
  - **This Week** — 2–7 days ago
  - **Earlier** — 8+ days ago
  - Sliding window, NOT calendar week. `lastActivityAt` stored UTC ISO 8601; local-date computed client-side. Midnight-flip during use is acceptable (matches OS file-browser conventions).
- **Collapse-to-icon-only = button toggle at top of sidebar panel.**
  - Trigger: double-arrow glyph button. Toggles expanded ↔ collapsed.
  - Width ~40px when collapsed. Row content = status-icon glyph only (`▶ ⏸ ○ ⚠` — same co-primary-signal glyph set as overview-bar).
  - Hover tooltip = name + `lastActivityAt` + model.
  - Search input hidden.
  - Click/Enter preserved (restart / read-only inspect).
  - Right-click preserved.
  - Keyboard nav preserved (rows still navigable, visually compressed).
  - **When expanded via a keyboard shortcut, auto-focus the search input on restore.**
  - **Drag-to-minimum-width is a named upgrade path** — button is sufficient for daily use; drag adds implementation complexity.
- **Sidebar collapsed state = EPHEMERAL** (defaults to expanded each launch). **NO 14th `settings.json` field.** Consistent with no-speculative-fields discipline (`ctrlWToastCount`, `recentPaths`, `copyOnSelect` lineage). If real usage shows expand-every-launch is meaningful friction, add `sidebar.collapsed` later.

### Row rendering (reuses Stage 03 shared components)
- Status icon + name + last-activity time
- Hover: folder path + model (matches overview-bar tooltip)
- **Greyed row** for sessions with `restoreError: 'folder-missing'`; hover shows `"Folder not found: {folderPath}"`
- **Greyed row with spinner glyph** during `stopping` (no pulse; matches overview-bar treatment)
- **`restartCount` surfacing** — may optionally appear as tooltip or small badge on the row (UX deferred; decision record leaves it to this-node implementer discretion)

### Keyboard navigation (consumes Stage 02's `input-focus-management` Tab-order contract)
- Arrow keys navigate rows.
- Enter activates (restart / read-only inspect per click-semantics above).
- Sidebar keyboard nav consumes existing Tab-order contract — no new hotkey claimed.

## Dependencies
- **Requires:** Stage 01 (Foundation — `pinOrder` in schema, `Store.sessions` facade with single-slot `undoStash` invariant at facade level, warn-don't-block-via-toast infrastructure), Stage 02 (MVP Core — same-ID `restartSession(sessionId)` IPC, `restoreError: 'folder-missing'` field, input-focus Tab-order contract), Stage 03 (v0.2 — `<SessionRow>` / `<SessionContextMenu>` shared components, Duplicate → new-session-dialog prefill contract, `getRecentPaths` which this node is the source of), Stage 04 (status-detection — sidebar row status icons reflect last-known detection state; no new surface claimed on detector side).
- **Optionally consumes:** Stage 05 (shell-integration — OSC 7 CWD ephemeral per-session record can be surfaced in row tooltip alongside `folderPath`). Additive only; sidebar ships correctly without it.
- **Enables:** Stage 07 (e2e smoke does NOT explicitly exercise sidebar — smoke is minimal, 6 tests within 5-minute budget; sidebar is manually tested).

## Key Decisions Already Made
- **Three decision-shaping forces converged** on this node:
  1. **Warn-don't-block invariant** (ipc-architecture-owned) — Remove-undo toast is now a canonical example.
  2. **No-speculative-fields discipline** (persistence-layer-lineage) — `undoStash` in-memory only; no `sidebar.collapsed` field.
  3. **Consumer, not new-surface-introducer** — sidebar reuses every existing IPC surface (`restartSession`, delete-path via Store facade, `pinOrder` field pre-provisioned).
- **Sidebar → pane drag explicitly deferred** — click-to-restart covers common case; layout-engine drag-semantics surface NOT extended. Named v0.2+ upgrade path; requires joint revisit with layout-engine.
- **Single-slot `undoStash` invariant is a Store-facade-level contract** — not just documented pseudo-code behaviour. Future implementer MUST NOT add queue logic ("to be safe").
- **No 14th settings field** (sidebar.collapsed, undoStash, etc.) — v1 stays at 13.

## Open Technical Questions
- **Drag-and-drop library choice** — for pin-drag-to-reorder. Options: `react-dnd`, `@dnd-kit/core`, hand-rolled with native HTML5 drag events. Pin region has ~10 items typically; hand-rolled is viable. Default: `@dnd-kit/core` if already-deps-include-something-compatible, else hand-rolled. Decide during `/deep-plan`.
- **Toast rendering surface** — shared with overview-bar's Tier 3 escalation notifications? Or sidebar-specific? Probably shared; confirm during `/interview`.
- **Search debounce** — 0ms (immediate) vs 50ms (feels-instant-smooths-typing)? Decision record says "results update on each keystroke" — implementer chooses debounce as implementation detail. Default: 0ms at MVP scale (~500 rows max).
- **Pin-drag visual** — ghost row, placeholder line between targets, both? Depends on library choice.
- **"Reveal in Explorer" cross-platform** — Windows today (`explorer.exe /select,"<path>"`). If macOS/Linux ever happens, use `shell.showItemInFolder` from Electron. Decision: use `shell.showItemInFolder` from day one (handles Windows correctly; future-compatible). Confirm.
- **Collapse button keyboard shortcut** — decision record mentions "when expanded via a keyboard shortcut, auto-focus the search input on restore" but the shortcut itself is not defined. Open question: does one exist in `hotkeys.ts`? Proposal: `Ctrl+Shift+B` (mirrors Ctrl+B for overview-bar, adds Shift for sidebar). Decide during `/interview`.
- **`undoStash` vs persisted session during undo window** — if a session is removed and the user restarts the app before clicking Undo, the session is gone (matches decision). What if the user does something that writes to sessions.json during the undo window (e.g., creates another session)? The delete + the create must both land atomically or sequentially. Probably no issue because `write-file-atomic` is sync and serialised, but worth confirming.

## Out of Scope for This Stage
- **Sidebar → layout-pane drag** — named v0.2+ candidate; requires joint revisit with layout-engine.
- **Per-instance history / per-restart detail** (logs per session-run) — named revisit trigger for same-ID-vs-new-ID restart decision in pty-session-manager. If sidebar evolves to show this, revisit jointly.
- **Archive as a state** — explicitly rejected; three-state model not happening.
- **Multi-slot undo / queued undo** — explicitly rejected by the facade invariant.
- **Persisted collapse state** — explicitly rejected (no 14th field).
- **Fuzzy search** — named upgrade path (`fuse.js`), not MVP.
- **SQLite FTS5** — blocked by JSON backend; off the table.
- **Drag-to-minimum-width collapse trigger** — button-only for MVP.

## Notes for /interview
Well-specified stage — single node, all 16 leans ratified in `/decide`. Recommend **`/deep-plan` directly**. `/interview` is only warranted if:
- DnD library choice needs codebase-level investigation first.
- Collapse-toggle hotkey needs to be added to `hotkeys.ts` (would require Stage 02 touch-up).
- Toast infrastructure turns out not to exist at the shape this stage needs (re-verify Stage 03's banner / toast implementation before starting).

Implementation phases likely: (1) sidebar panel shell + row rendering reusing `<SessionRow>`; (2) sort + date grouping + region split; (3) search input + filter; (4) context menu + Remove with undo toast + Store facade invariant; (5) pin-drag + `pinOrder` updates; (6) collapse toggle + ephemeral state; (7) click/keyboard activation semantics; (8) folder-missing / Rebind flow; (9) Duplicate wiring to Stage 03 dialog.
