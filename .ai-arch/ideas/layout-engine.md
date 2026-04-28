# Idea: Layout Engine
_Created: 2026-04-18_
_Slug: layout-engine_

## Description
Manages how active sessions are arranged in the main work area. Supports 1, 2, 3,
and 4 column modes plus a single-session focus view. Owns pane sizing and the
drag-and-drop reordering; does **not** own keyboard focus routing — that's Input &
Focus Management.

## Decision
_Decided: 2026-04-22_

### What Was Decided
10-lean bundle locked as a unit (same pattern as `pty-session-manager`, `ipc-architecture`):

1. **Library**: CSS grid + `react-resizable-panels` for fixed 1/2/3/4-col topology
2. **Hidden-pane mount**: Keep-mounted via `visibility: hidden` (never unmount non-visible panes)
3. **Overflow**: Count-based spillover to overview-bar; bar is always canonical
4. **Assignment model**: Explicit placement + lossy re-slotting; bar = canonical source of truth, layout = viewport
5. **Durable state shape**: `{ activeMode: '1col'|'2col'|'3col'|'4col', panes: (string|null)[], sizes: number[] }` stored in `sessions.json`; `focusedSessionId` explicitly NOT persisted
6. **Focus view**: Transient overlay via in-memory `focusedSessionId` — NOT a durable `activeMode` value; `activeMode` enum is strictly four values
7. **Drag semantics**: Pure swap — bar↔pane and pane↔pane share one mechanism; evict-shuffle and chain-shuffle rejected
8. **Mode-downgrade eviction**: Deterministic left-to-right truncation (`oldPanes.slice(0, slotCountFor(newMode))`); evicted sessions return to bar
9. **Pane resize**: Sizes persist within mode; reset on mode change to equal distribution (`1/n`); pure CSS preview during drag; single `xterm.resize()` + `pty.resize()` + `fit.fit()` commit on mouseup
10. **Empty panes**: Dashed-border placeholder drop zone with affordance text; collapse rejected

**Open question resolved**: Sidebar→pane drag = **(ii) no sidebar drag for MVP**. Click-to-restart via default placement, then drag from bar to target pane (two gestures). Covers the common case without adding a new drag-source surface.

### Alternatives Considered
| Option | Why not chosen |
|--------|---------------|
| Full layout engine (flexlayout-react, allotment) | Free-form dragging not required; fixed 4-enum topology doesn't warrant it; creates migration pain |
| Unmount hidden panes (`display: none`) | `terminal.write()` replays scrollback; ANSI state lost mid-stream; WebGL contexts drop on some drivers |
| MRU rotation for overflow | Confusing — layout changes without user intent; activity-rank eviction violates status-detection non-dependency invariant |
| Per-mode placement memory | 4× state explosion; still loses user intent on mode-downgrade; bar-as-canonical is simpler and consistent |
| Tree-of-splits serialisation | Fixed topology is not a tree; generalised tree creates migration pain for an enum |
| Focus as durable `activeMode` value | Forces `previousMode` bookkeeping; focus has no symmetry with 1/2/3/4-col modes; overlay model eliminates the problem entirely |
| Evict-and-shuffle drag | A single mis-drop buries a watched session without warning — destructive for a monitoring tool |
| Cascade chain-shuffle (3+ panes) | Users cannot predict where sessions end up |
| Continuous PTY resize on mousemove | TUI redraw storms; ConPTY renegotiation per 16ms frame causes visual artefacts |
| Collapse empty panes | Makes `activeMode` a lie — explicit empty slots are the correct feedback |
| Sidebar→pane drag (option i, MVP) | New drag-source surface for a power-user gesture; click-to-restart covers common case; named v0.2 candidate |
| MRU-preserving mode-downgrade eviction | Couples layout-engine to `status-detection`; violates explicit non-dependency invariant |

### Rationale
The design centres on one mental model: **bar = canonical, layout = viewport**. Every apparent simplification — lossy re-slotting, left-to-right truncation, no per-mode memory — is a consequence of holding this invariant. The bar is always visible; sessions evicted from the layout are never lost. This makes the layout a low-stakes, reversible choice rather than a destructive one.

The explicit non-dependency on `status-detection` for eviction order is a deliberate architectural rule, not a performance trade-off. Coupling eviction to activity rank would make layout-engine dependent on status-detection, contradicting the separation of concerns and creating a path for incremental coupling drift framed as "small improvements."

### Implications
- `persistence-layer` — `sessions.json` v1 layout block `{ activeMode, panes, sizes }` with `focusedSessionId` explicitly NOT persisted (mirror-noted)
- `terminal-rendering` — `resizePane()` single-caller invariant applies to `xterm.resize()`, `pty.resize()`, and `fit.fit()` (mirror-noted; see Architectural Invariant below)
- `pty-session-manager` — `pty.resize()` may only be called via `resizePane()` (mirror-noted)
- `input-focus-management` — hotkey class split: Ctrl+1/2/3/4 = durable-state writes; Ctrl+F / double-click / Ctrl+Tab / Ctrl+Shift+Tab = transient-overlay toggles (mirror-noted)
- `session-overview-bar` — overflow contract locked: count-based, no width-based spillover; layout is viewport onto the bar's canonical session collection (mirror-noted)
- `status-detection` — explicit non-dependency invariant locked: layout-engine MUST NOT read status/activity data; eviction is always positional (mirror-noted as architectural rule)
- `session-history-sidebar` — sidebar→pane drag deferred to v0.2; node already records the matching lean; no new mirror note needed

### Architectural Invariant _(promoted from Notes to decision record)_
`resizePane()` is the **ONLY** permitted call site for `xterm.resize()`, `pty.resize()`, and `fit.fit()`. This is enforced by an ESLint `no-restricted-syntax` rule on all three call sites — not a convention. The rule applies equally in test code and one-off debugging utilities; mock or stub `resizePane()` rather than calling the underlying methods directly.

**Violation symptom**: PTY column drift / TUI rendering corruption — difficult to diagnose after the fact.

This invariant spans three nodes (layout-engine, terminal-rendering, pty-session-manager). Its presence at decision-record level — not just Notes — signals its weight and prevents "small improvement" exceptions from being introduced without architectural review.

### Named Future Action _(v0.2 candidate; activate on friction report, not speculatively)_
**Sidebar→pane drag**: drag a stopped session row directly from the history sidebar into a layout pane to restart-and-place in one gesture.

- **Activation trigger**: users report the two-gesture flow (click-to-restart → drag from bar to pane) as meaningful friction
- **Implementation path**: extends existing swap semantics (bar↔pane is already the matching primitive); no architectural contradiction; same ESLint-gated drag-source discipline
- **No pre-work needed at MVP**

## Priority
core

## Maturity
decided

## Notes
**Modes**
- 1 column — one session full-area
- 2 columns — parallel work (primary mode)
- 3 columns — monitoring several agents
- 4 columns — maximum overview
- Focus — any pane expands to fullscreen by click/hotkey

**Behaviours**
- Switch modes via toolbar or hotkey (Ctrl+1/2/3/4)
- Auto-redistribute active sessions on mode change
- Resizable panes (drag the divider)
- Layout state persists across app launches (via Persistence Layer)
- Drag-and-drop to reorder sessions in the layout

**Open questions** _(resolved 2026-04-19 — see Exploration outcomes below)_
- ~~What happens when user has 6 sessions open but 4-column mode shows 4 — where do
  the others go? Overflow in Overview Bar?~~ → count-based spillover to bar
- ~~When a pane is empty, show "pick a session" placeholder or collapse?~~ → placeholder drop zone
- ~~On mode switch, which sessions get promoted into view — most-recent-activity order?~~ → deterministic left-to-right truncation; no activity dependency

---

**Exploration outcomes** _(2026-04-19 via /architector:explore)_

_Leans below are decide-ready; not yet locked via /architector:decide._

**Library: CSS grid + `react-resizable-panels`**
- Fixed 1/2/3/4-col topology is an enum over a CSS grid + drag handles, not a tree.
- Full layout engines (flexlayout-react, allotment) rejected — free-form dragging is not a requirement; a general tree-split engine creates migration pain for an MVP that doesn't need it.
- Hand-rolled pure CSS + a thin resize-handle component stays viable if `react-resizable-panels` proves too heavy on the roadmap; either way, the serialised shape does not change.

**Hidden-pane mount strategy: keep-mounted via `visibility: hidden`**
- Sessions in panes not currently visible (e.g. after 4-col → 2-col, 2 sessions are now offscreen) keep their xterm.js instance mounted; hidden wrapper uses `visibility: hidden` (CSS containment optional) rather than `display: none`.
- Unmount-and-reattach rejected: `terminal.write()` replays scrollback, ANSI state mid-stream is lost, WebGL contexts are dropped on some drivers inside `display: none` parents.
- Joint decision with `terminal-rendering` — both nodes aligned at raw-idea; restated here as locked.

**Overflow: count-based, spillover to Overview Bar**
- Overview Bar is always canonical — holds every session regardless of layout state.
- Layout holds placed sessions only (≤ `slotCountFor(activeMode)`); everything else lives in the bar and renders only there.
- Specified from the `session-overview-bar` side as "count-based, not container-width"; layout-engine side now has the matching contract.

**Assignment model: explicit placement + lossy re-slotting**
- A session is either **placed** (present in one of `panes`) or **unplaced** (present only in the bar). Users drag bar → pane to place; pane → bar or swap-evict to unplace.
- Mode change is **lossy**: 4-col → 2-col evicts 2 sessions back to the bar; 2-col → 4-col creates 2 empty panes the user fills by dragging from the bar. No per-mode placement memory.
- Bar is the canonical source of truth; layout is a viewport onto the session collection. Evicted sessions are never lost — the bar is always visible; click/drag to re-place.
- Per-mode assignment memory rejected — the 4× state explosion (`{ perMode: { '1col':..., '2col':..., ... } }`) buys UX that still loses user intent on mode-downgrade. Lossy is simpler and consistent with the "bar = canonical" mental model.

**Durable state shape**
```ts
{
  activeMode: '1col' | '2col' | '3col' | '4col',
  panes: (string | null)[],    // sessionId | null; length = slotCountFor(activeMode)
  sizes: number[]              // fractions summing to 1.0; length matches panes
}
```
- Serialisation is enum + array, not a tree. Tree-of-splits generalisation rejected — trees create migration pain for a topology that is literally an enum.
- Stored in `sessions.json` alongside session records (persistence-layer owns the file; its v1 Zod schema includes these fields from day one — mirror-noted there).
- Invariants: `panes.length === sizes.length === slotCountFor(activeMode)`; `sizes.reduce((a, b) => a + b, 0) === 1.0` within rounding tolerance.

**Ephemeral state**
- `focusedSessionId: string | null` — in-memory only, never written to disk.
- Durable state is untouched while focus is active; exiting focus reveals the underlying `activeMode` + `panes` layout unchanged.
- App restart while focused → user lands on `activeMode` layout, not focus. Matches expectation (focus is "zoom in temporarily," not a saved view).

**Focus view: transient overlay, not a durable mode**
- `activeMode` enum does NOT include `'focus'`. Focus is an overlay toggled via `focusedSessionId`.
- Hotkey contract is explicitly split into two action classes:
  - `Ctrl+1 / Ctrl+2 / Ctrl+3 / Ctrl+4` — set `activeMode` (durable write).
  - `Ctrl+F` (or double-click a pane/tile) — toggle `focusedSessionId` (transient, in-memory).
- No `previousMode` durable field — the overlay model eliminates the "what mode was I in before focus?" problem entirely.
- Focus-as-mode rejected — it would force `previousMode` bookkeeping and pretend symmetry with 1/2/3/4-col modes that focus does not have (nobody "switches to focus" from an empty app state; focus always exits somewhere).

**Drag semantics: pure swap, no side effects**
- Drop session A onto pane showing session B → A and B exchange panes. Reversible (drag back undoes), zero side-effect on other panes.
- Evict-and-shuffle rejected: a single mis-drop could bury a "watched" session without warning — too destructive for a monitoring-focused tool.
- Cascading chain-shuffle with 3+ panes rejected: users cannot predict where sessions end up.
- Drag-from-bar onto an occupied pane is **the same operation as swap**: session X in, session B → bar. One mechanism covers both pane↔pane and bar↔pane cases.

**Eviction rule on mode-downgrade: deterministic left-to-right truncation**
- 4-col → 2-col with `panes = [A, B, C, D]` → keeps `[A, B]`; `C` and `D` return to the bar.
- Rule: `newPanes = oldPanes.slice(0, slotCountFor(newMode))`; removed entries lose their placement and are findable only in the bar.
- Matches drag-from-bar-onto-occupied-pane (swap) — same "capacity pressure" principle governs both cases: overflow always resolves toward the bar.
- MRU-preserving alternative rejected: introducing activity-rank into layout would couple layout-engine to `status-detection`, which is a deliberate non-dependency (see Connections + status-detection mirror-note). A monitoring tool should not second-guess deliberate user placement with "the app knows better" heuristics.

**Pane resize: persist within mode, reset on mode change, commit on mouseup**
- Sizes persist across app restarts within the same `activeMode`.
- Mode change resets `sizes` to equal distribution (`1/n` each) — consistent with the lossy re-slotting precedent (no per-mode memory of placements or sizes).
- During divider drag: visual preview is pure CSS (container `grid-template-columns` updated in real time); NO `xterm.resize()` / `pty.resize()` fires per mousemove. ConPTY renegotiation per 16ms frame is ugly and some TUIs redraw badly under fast-repeated column changes.
- On `mouseup`: single `resizePane(paneIndex, newDims)` call writes sizes and emits exactly one `xterm.resize(cols, rows)` + one `pty.resize(cols, rows)` for each affected pane.
- Continuous-commit (every mousemove fires PTY resize) rejected — drag feels identical, TUI redraw storms worse.

**Architectural invariant: `resizePane()` is the only caller of `xterm.resize()` / `pty.resize()` / `fit.fit()`** _(extended 2026-04-19 from terminal-rendering explore — `fit.fit()` added as third gated call-site)_
- Three call-sites gated by this invariant: `xterm.resize(cols, rows)` (xterm.js core), `pty.resize(cols, rows)` (node-pty), and `fit.fit()` (xterm.js `fit` addon, part of the locked mandatory addon set).
- `fit.proposeDimensions()` stays **free** — it is a read-only computation that returns target `{ cols, rows }` without mutating state; `resizePane()` may call it internally to compute the target before emitting the three commits.
- Both terminal-rendering and pty-session-manager cooperate to enforce: no other code path in the app may call any of the three gated operations directly. Every dimension update goes through `layout-engine`'s `resizePane(paneIndex, { cols, rows })`, which always emits all relevant operations in order.
- Enforced by ESLint `no-restricted-syntax` rule on the three call sites, or an inline invariant comment in the `resizePane` utility plus a named test asserting single call-site discovery (grep-based).
- Violation symptom: xterm visual extent drifts from PTY column count OR from container dimensions, causing wrap artefacts, TUI corruption, "blank columns at right edge" bugs, and post-DPI-change blurry text — all painful to trace after the fact.
- Mirror-noted in `terminal-rendering.md` and `pty-session-manager.md` as a joint constraint.

**Empty pane UX: placeholder drop zone**
- Empty panes (entries where `panes[i] === null`) render a dashed-border drop zone with affordance text: _"Drag a session here or click to pick from bar."_
- `activeMode` stays honest — the visual grid always matches the chosen mode. 4-col with 1 session looks visibly sparse, and that is the correct feedback (user chose 4-col, they see 4 slots).
- Placeholder doubles as an onboarding affordance for new users discovering drag-to-place.
- Collapse-empty-panes rejected — making `activeMode` a lie ("user set 4-col, UI renders 1-col behaviour") breaks mental model. Explicit empty slots are a feature, not a bug.

**Cross-node implications**
- `persistence-layer` — `sessions.json` v1 durable layout shape concretised: `{ activeMode, panes: (string|null)[], sizes: number[] }`. `sizes` sum to 1.0, length matches `panes`. `focusedSessionId` explicitly NOT persisted. Mirror-noted.
- `terminal-rendering` — `resizePane()` single-caller invariant added as a second joint concern (first: hidden-pane mount strategy). Mirror-noted.
- `pty-session-manager` — new shared-concern: `pty.resize()` may only be invoked from `layout-engine`'s `resizePane()` utility. Mirror-noted.
- `input-focus-management` — hotkey class split: Ctrl+1/2/3/4 are durable-state writes (set `activeMode`); Ctrl+F and double-click on pane/tile are transient-overlay toggles (set `focusedSessionId`). Two different action classes — explicit in the hotkey registry, not a cost. Mirror-noted. **Extended 2026-04-19 via input-focus-management explore:** Ctrl+Tab / Ctrl+Shift+Tab join the transient class (pane-focus cycle, in-memory only, cleared at restart — same class as Ctrl+F and double-click). Focus visual = 2–3px accent border on focused pane; composes as an orthogonal layer with dashed-empty (layout-engine), greyed-stopping (pty-session-manager), and `restoreError`-○ (pty-session-manager). Three border states compose cleanly. Terminal panes receive `tabindex="-1"` (removed from DOM Tab order entirely; focus via click or Ctrl+Tab only) — elegant resolution to the "Tab inside terminal must reach PTY" gotcha without dispatcher special-casing.
- `session-overview-bar` — reinforces existing dependency: bar is canonical source of truth, layout is a viewport. Sessions evicted by mode-downgrade or swap always resolve to bar; bar is always visible; overflow is count-based with no width-based spillover. Mirror-noted lightly.
- `status-detection` — **explicit non-dependency invariant**: layout-engine MUST NOT read status or activity data from status-detection. Eviction order is purely positional (left-to-right truncation). If a future change introduces activity-aware eviction, that decision requires revisiting both nodes jointly — it is not a local layout-engine change. Prevents coupling from being introduced incrementally as a "small improvement" without architectural review. Mirror-noted as invariant (not loose cross-reference) in status-detection.md.

---

**Open cross-node question from session-history-sidebar 2026-04-19 explore**

**Drag-from-sidebar-row → layout-pane is UNSPECIFIED.** This node's locked drag semantics (pure swap, bar↔pane + pane↔pane) do NOT cover sidebar-row as a drag source. Session-history-sidebar's explore flagged this for joint resolution at /architector:decide time. Two options:

- **(i) Extend drag-semantics to accept sidebar-row as a drag source.** Dragging a stopped session row from the sidebar into a layout pane restarts it (same-ID) in that pane. Reuses the existing swap mechanism (bar↔pane is already the matching primitive). Cost: one more drag-source surface to maintain; the layout-engine's resizePane-invariant web and overflow rules stay untouched.
- **(ii) No sidebar→pane drag.** Click-to-restart on a sidebar row uses default layout-engine placement logic (available pane or bar, same as any new session). User who wants a specific pane restarts from the sidebar, then drags from the bar into the target pane via the existing mechanism. Two gestures instead of one, but no new drag surface.

**Lean:** defer to (ii) for MVP — click-to-restart covers the common case; drag-from-sidebar is power-user polish. Not MVP-critical. If activated later, it's a strict extension of the existing drag-semantics (no contradiction). Must be resolved jointly with session-history-sidebar because both nodes need to agree on the same answer; locking (i) in one without the other leaves the other node inconsistent.

No MVP action; retained as flagged open question for /architector:decide.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Library vs hand-rolled** — react-grid-layout, flexlayout-react, allotment (VSCode), Split.js, or plain CSS grid + a resize-handle component.
  _Context: A 4-column, fixed-topology layout is basically CSS grid + a handful of drag handles; pulling in a full layout engine like flexlayout-react is overkill for MVP. Allotment is middle-ground (from VSCode team, split panes only). Start with CSS grid + `react-resizable-panels`; upgrade only if free-form dragging becomes a requirement._

- **Hidden-pane strategy: keep mounted or unmount?** — A session in a non-visible pane (e.g. user switched from 4-col to 2-col, 2 sessions are now offscreen) — does its xterm.js instance stay mounted with `display: none`, or unmount and reattach later?
  _Context: Keep-mounted costs memory (xterm.js buffer + DOM nodes) but preserves scroll position, selection, and avoids reattach bugs. Unmount-and-reattach is tricky: xterm.js `write()` replays the whole scrollback, which is slow and loses ANSI state mid-stream. **Strong recommendation: keep mounted, hide with `visibility: hidden` or CSS containment.** Add memory pressure cap later if needed._

- **Overflow policy** — 6 sessions, 4-column mode — the overflow 2: show only in Overview Bar? Rotate in MRU order? Stack behind a tab inside one pane?
  _Context: MRU rotation is the "just works" default but confusing to users. Overview-bar-only is cleanest but visually hides work. Tab-stack inside pane is most capable but complicates focus + session identity. Pick one; the safe default is MRU-into-visible-slots + the full set in Overview Bar._

- **Pane-to-session assignment model** — Explicit (user drags session into pane X, it stays), or pool-based (layout shows "the N most-recently-active sessions")?
  _Context: Explicit gives the user control but requires UI for assignment. Pool-based is frictionless but frustrating when "the pane I was watching" changes without asking. Most shipping tools (tmux, Zellij) are explicit; suggest the same._

- **Layout state serialisation shape** — Simple `{ mode: '2col', panes: [sessionId, sessionId] }` vs tree model like tmux's nested splits.
  _Context: Fixed 1/2/3/4-col topology is not a tree, it's an enum + array. Resist the urge to build a generalised split-tree abstraction for an MVP that doesn't need it. Enum + array serialises trivially; a tree creates migration pain later._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Drag-to-reorder vs drag-to-swap** — "Drop session A onto pane currently showing session B" — does B shift to A's old pane, or get evicted to overflow? Subtle UX that needs explicit decision.

### Gotchas
Common mistakes or misconceptions in this area:

- **xterm.js resize must be paired with PTY resize** — Every layout change that resizes a pane must call both `xterm.resize(cols, rows)` and propagate `cols/rows` to `node-pty`'s `resize()`. Forgetting either causes visual corruption or broken TUI apps inside the PTY. Wrap in one utility that always does both.

- **Flicker on mode change** — Switching from 1-col to 4-col remounts pane DOM; if you destroy/recreate xterm.js instances you'll see a visible blank. Cross-fade or keep instances alive (see hidden-pane discussion above).

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Library choice (and which one, specifically) vs hand-rolled CSS grid?
2. Mount strategy for non-visible panes (keep-mounted is the strong default)?
3. Overflow policy when sessions > visible slots?
4. Assignment model: explicit or pool-based?
5. Layout state serialisation format?

## Connections
_Mapped: 2026-04-18 via /architector:map — updated 2026-04-19 via /architector:explore_

**Depends on** (must be decided/ready before this can resolve):
- `persistence-layer` — layout state (`{ activeMode, panes, sizes }`) is persisted across launches in `sessions.json`; v1 Zod schema must carry these fields from day one
- `terminal-rendering` — hidden-pane mount strategy (`visibility: hidden`, keep mounted) originates here and constrains layout behaviour

**Blocks** (depends on this):
- `input-focus-management` — focus routing builds on pane topology; pane-focus state is owned by layout, routing consumes it. Hotkey class split (durable Ctrl+1/2/3/4 vs transient Ctrl+F / double-click) is a layout-engine contract the hotkey registry must honour. **Extended 2026-04-19 via input-focus-management explore:** Ctrl+Tab / Ctrl+Shift+Tab added to the transient class (pane-focus cycle). Focus visual = 2–3px accent border on the focused pane; composes as an orthogonal layer with dashed-empty, greyed-stopping, and `restoreError`-○ chrome. Terminal panes get `tabindex="-1"` so DOM Tab traversal skips them entirely — pane focus is only reachable via click or Ctrl+Tab.
- `session-overview-bar` — overflow-spillover rule (count-based) reconciles layout state with bar contents; bar is canonical, layout is viewport

**Shared concerns**:
- `terminal-rendering` — three joint constraints: (1) hidden-pane mount strategy (both nodes align on keep-mounted via `visibility: hidden`); (2) `resizePane()` single-caller invariant — `xterm.resize(cols, rows)` may only be called from layout-engine's `resizePane()` utility, never independently elsewhere _(added 2026-04-19)_; (3) `resizePane()` invariant extended to `fit.fit()` _(added 2026-04-19 from terminal-rendering explore)_ — `fit.fit()` joins as third gated call-site alongside `xterm.resize()` and `pty.resize()`; `fit.proposeDimensions()` is read-only and unrestricted. Three call-sites total covered by one ESLint `no-restricted-syntax` rule.
- `pty-session-manager` _(added 2026-04-19)_ — `resizePane()` single-caller invariant for `pty.resize(cols, rows)` — same constraint as terminal-rendering above; ESLint `no-restricted-syntax` rule or inline invariant comment enforces

**Non-dependency (explicit invariant)**:
- `status-detection` _(added 2026-04-19)_ — layout-engine MUST NOT read status or activity data from status-detection. Eviction order is purely positional (left-to-right truncation). If a future change introduces activity-aware eviction, that decision requires revisiting both nodes jointly — it is not a local layout-engine change. This prevents the coupling from being introduced incrementally as a "small improvement" without architectural review.

## History
- 2026-04-18 /architector:new — captured as pure layout concern; focus/input routing
  explicitly split out to Node 11
- 2026-04-19 /architector:explore — resolved all 5 suggested-reading questions plus
  drag-to-swap hidden concern plus focus-view-mode question into 10 decide-ready
  leans. (1) Library = CSS grid + `react-resizable-panels`; full layout engines
  rejected as overkill for fixed 1/2/3/4-col topology. (2) Hidden panes = keep-mounted
  via `visibility: hidden` (restated lock with terminal-rendering). (3) Overflow =
  count-based spillover to overview-bar (already specified by session-overview-bar
  side). (4) Assignment = explicit placement + lossy re-slotting; bar is canonical,
  layout is viewport; per-mode placement memory rejected. (5) Durable state shape =
  `{ activeMode: '1col'|'2col'|'3col'|'4col', panes: (string|null)[], sizes: number[] }`;
  tree-of-splits rejected. (6) Focus = transient overlay via in-memory
  `focusedSessionId`, NOT a durable activeMode value; eliminates `previousMode`
  bookkeeping. (7) Drag = pure swap (bar↔pane and pane↔pane use same mechanism);
  evict-shuffle and chain-shuffle rejected as destructive / unpredictable.
  (8) Mode-downgrade eviction = deterministic left-to-right truncation; MRU/activity-
  rank rejected to preserve status-detection non-dependency. (9) Pane resize =
  sizes persist within mode + reset on mode change; visual preview during drag is
  pure CSS; `xterm.resize()` + `pty.resize()` commit once per gesture on mouseup.
  (10) Empty panes = dashed-border placeholder drop zone; collapse rejected because
  it makes activeMode a lie. Architectural invariant added: `resizePane()` is the
  ONLY caller of `xterm.resize()` / `pty.resize()` (ESLint or inline-comment-
  enforced). Hotkey contract split into two explicit action classes (Ctrl+1/2/3/4
  durable vs Ctrl+F / double-click transient). Cross-node propagations mirror-noted
  in 6 targets (persistence-layer, terminal-rendering, pty-session-manager,
  input-focus-management, session-overview-bar, status-detection). New shared-
  concern with pty-session-manager (resizePane). New explicit non-dependency
  invariant with status-detection — captured as architectural rule, not loose
  cross-reference, to prevent incremental "small improvement" coupling drift.
  Maturity raw-idea → explored. Awaits formal /architector:decide to lock.
- 2026-04-22 /architector:decide — 10-lean bundle locked: (1) CSS grid + react-resizable-panels
  (full layout engines overkill for fixed enum topology); (2) visibility:hidden keep-mounted
  (unmount rejected — xterm scrollback replay + ANSI state loss + WebGL context drop on
  display:none); (3) count-based overflow to bar, bar=canonical; (4) explicit placement +
  lossy re-slotting, bar=canonical source of truth, layout=viewport, per-mode placement memory
  rejected as 4× state explosion; (5) {activeMode, panes, sizes} durable state in sessions.json,
  focusedSessionId explicitly NOT persisted; (6) focus=transient overlay via in-memory
  focusedSessionId, NOT a durable mode value, previousMode bookkeeping eliminated; (7) pure-swap
  drag semantics — bar↔pane and pane↔pane share one mechanism, evict-shuffle and chain-shuffle
  rejected; (8) left-to-right truncation on mode-downgrade, MRU/activity-rank rejected to
  preserve status-detection non-dependency invariant; (9) sizes persist within mode + reset on
  change to equal distribution, CSS-only preview during drag, single mouseup commit for
  xterm.resize()+pty.resize()+fit.fit(); (10) dashed-border placeholder (no collapse — makes
  activeMode a lie). Open question resolved: sidebar→pane drag = option ii, no drag for MVP,
  two-gesture flow (click-to-restart + drag from bar). Named future action: sidebar→pane drag
  as v0.2 candidate, activate on friction report. Architectural invariant promoted from Notes
  to decision record: resizePane() is the ONLY permitted call site for xterm.resize(),
  pty.resize(), and fit.fit() — ESLint no-restricted-syntax enforced, not a convention, applies
  in test code; violation symptom = PTY column drift + TUI rendering corruption; spans 3 nodes
  (layout-engine, terminal-rendering, pty-session-manager). Maturity explored → decided.
