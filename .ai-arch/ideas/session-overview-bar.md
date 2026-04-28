# Idea: Session Overview Bar
_Created: 2026-04-18_
_Slug: session-overview-bar_

## Description
Bottom panel showing all active sessions at a glance. Gives the user instant
awareness of agent states across every session without switching views — the
primary antidote to the "many open tabs, no idea what's happening" pain point.

## Priority
core

## Maturity
decided

## Decision
_Decided: 2026-04-22_

### What Was Decided
Three-decision bundle, locked together as a coherent design:

**1. Tile rendering approach — Option (a): coloured status tile**
Plain DOM widget (status-coloured border + icon glyph + short name + pulse animation). No xterm.js involvement in the tile for MVP. `serialize` addon present in `terminal-rendering` for scrollback-restore but unused by the tile. Upgrade to options (b)/(c) gated on a concrete product driver — not preemptively.

**2. UX behaviour bundle**
- **Stopped-session dwell:** exit-reason-driven. Natural exit (code 0) → 5 min in bar, then sidebar. User kill → 2 min in bar (accidental-kill recovery). Crash (non-zero) → indefinite in bar with red indicator until explicit user dismiss.
- **Attention animation:** tiered escalation. Tier 1 (0–60s): subtle 2s pulse, 2px accent border. Tier 2 (60s+): `!` badge, 1s pulse, 4px border. Tier 3 (300s+): opt-in OS notification via Electron `Notification` API (off by default). All thresholds configurable in `settings.json`.
  - **Tier 3 notification routing:** notification carries `sessionId` in click payload; click handler calls `focusSession(sessionId)` — same IPC command locked in `new-session-dialog`. If the session has stopped between notification fire and user click, `SESSION_NOT_FOUND` is the expected response — silent dismiss. No error toast for this case.
- **Tile width:** fixed + ellipsis + hover tooltip. Three size presets in `settings.json`: `compact` / `comfortable` (default) / `large`. Overflow is count-based.
- **Keyboard / a11y:** `Ctrl+B` focuses bar; arrow keys navigate tiles; `Enter` opens session. Bar does **not** participate in global Tab order. `aria-live="polite"` on Tier 1 waiting detection; escalates to `aria-live="assertive"` at Tier 2. Four glyphs (`▶ ⏸ ○ ⚠`) are co-primary signals — colour reinforces, glyph carries the meaning independently.

**3. Shared component architecture — "dumb context menu, smart parent"**
- `<SessionContextMenu>` accepts an `onAction` callback; does **not** dispatch IPC directly. The parent (overview bar tile, sidebar row, pane header) owns IPC dispatch. Keeps the component testable in Vitest + jsdom without IPC mocking.
- `<SessionRow>` / `<SessionTile>` share status rendering, glyph set, hover-tooltip contents, and colour tokens across all three surfaces (bar tile, sidebar row, pane header).

### Alternatives Considered
| Option | Why not chosen |
|--------|----------------|
| Thumbnail option (b): last-N-lines text snippet | Miniature text reads as noise in an 8-session bar; "which session needs attention" is the complete promise — diagnostic detail happens after opening the session full-screen |
| Thumbnail option (c): canvas snapshot of live terminal | Expensive (headless xterm or DOM→canvas); same product argument as (b); IPC + CPU cost not justified for MVP |
| IPC-dispatching `<SessionContextMenu>` | Untestable in Vitest + jsdom without IPC mocking; parent already owns session context so dispatch naturally lives there |
| Global Tab order for bar navigation | Clutters main pane focus flow; explicit `Ctrl+B` hotkey is cleaner and composable with layout-engine pane focus |
| Dock-style tile expand on overflow | Conflicts with hover-preview tooltip; adds motion cost to the already-animated waiting state; count-based overflow is simpler |

### Rationale
The tile-only approach commits fully to the app's core promise: ambient awareness of agent state, not ambient inspection of agent output. Once the decision is framed that way, option (a) is obviously correct for MVP — it delivers the signal (waiting / active / idle / error) at a glance without competing noise. The dwell policy and animation tiers follow from the same principle: escalate in proportion to urgency, stay calm by default. The "dumb context menu, smart parent" pattern is standard React testability discipline applied consistently.

### Implications
- `pty-session-manager` — must emit `natural-0` / `user-kill` / `crash-nonzero` on exit (not just "exited"). Dwell policy depends on this split.
- `persistence-layer` — `settings.json` v1 Zod schema must include four fields from day one: `overview.tileSize` (default `"comfortable"`), `overview.waitingTier2ThresholdMs` (60000), `overview.waitingTier3ThresholdMs` (300000), `overview.tier3NotificationsEnabled` (false).
- `electron-shell-packaging` — Tier 3 consumes `Electron.Notification`; permission-flow, click-routing, and opt-in live in the shell node. Click payload carries `sessionId`; `SESSION_NOT_FOUND` on click = silent dismiss, no error toast.
- `layout-engine` — overflow coupling is count-based (not container-width); bar is the canonical session set, layout is a viewport onto it.
- `terminal-rendering` — no thumbnail responsibility in MVP. Thumbnail-model coupled decision closed as not-joint-for-MVP.

## Notes
**Elements**
- Thumbnails — last N lines of output or a simple coloured tile
- Status indicator — coloured border/icon matching Status Detection state
- Short name under thumbnail; full name on hover
- Hover preview — full name, cwd, model, last-activity time, current status
- Click — open session in main area (or add to current layout if slot free)
- Horizontal scroll when overflow
- Collapsible via divider click

**Priority display rule**
- Sessions in `waiting` status (need attention) highlighted more strongly —
  pulsing border or `!` badge. This is the core UX signal that earns the app
  its reason to exist.

**Open questions**
- Thumbnail refresh rate — every output event, throttled, or on hover only?
  (affects IPC traffic)
- Fixed vs dynamic tile width
- What to show for stopped sessions — keep them in the bar, or only in sidebar?

**Explored leans — 2026-04-19 (coupled with terminal-rendering)**

- **Thumbnail mechanism = option (a) coloured status tile + short name + pulsing border on `waiting`.** No rendered terminal content in the tile. Options (b) last-N-lines and (c) canvas-snapshot rejected for MVP on product grounds: "which session needs attention" is the complete promise for the Overview Bar; diagnostic detail ("what is the agent doing") happens after opening a session full-screen, not in an 8-session bar where miniature text reads as noise rather than signal. Upgrade to (b) or (c) only if a concrete use case emerges that (a) cannot satisfy — not preemptively.

- **Tile refresh cadence = inherited from ipc-architecture backpressure-strategy lean:** 250–500ms coalesce for tile-update stream. The tile's simplicity makes this envelope easy to honour (no serialize round-trip in the hot path). Resolves the "Thumbnail refresh rate" item in Open questions above.

- **`serialize` addon: not used by the MVP tile.** Addon is included in terminal-rendering's mandatory set primarily for scrollback-restore on session revival; its presence also keeps the option-(b) thumbnail upgrade cheap if ever needed.

- **Consequence for terminal-rendering:** no thumbnail responsibility in MVP. The tile is a plain DOM widget in the overview-bar subtree; xterm.js is not involved in tile rendering. Mirror-noted there.

- **Resolves:** `thumbnail-model` coupled decision (with `terminal-rendering`); `session-overview-bar ↔ terminal-rendering` "thumbnail model" shared-concern (now closed-moot with retention note).

- **Still open in this node:** ~~fixed vs dynamic tile width, stopped-session visibility policy, attention-animation intensity, keyboard + screen-reader story~~ — **all resolved 2026-04-19 round 2** (see below).

**Explored leans — 2026-04-19 round 2 (this-node focused)**

_Resolves every remaining item in the "Still open" bullet above. Node moves raw-idea → explored._

- **Stopped-session visibility = fade-to-sidebar with exit-reason-driven dwell.** "Stopped" is not one state. Dwell in the bar differs by exit cause:
  - Natural exit (code 0): **5 minutes** in bar, then silent move to sidebar.
  - Manual kill (user-initiated): **2 minutes** in bar (accidental-kill recovery window), then move to sidebar.
  - Crash (non-zero exit): **indefinite** in bar with red indicator until user explicitly dismisses. A crash is a problem, not a completion.
  - **Cross-node requirement:** `pty-session-manager` must surface exit reason (`natural-0` / `user-kill` / `crash-nonzero`), not just "exited". Mirror-noted there.

- **Attention animation = tiered escalation on a calm baseline.** Waiting is the only state that demands user action; it must be unmissable without being aggressive by default. App tone: calm dashboard.
  - **Tier 1 (0–60s waiting):** subtle 2s pulse on accent border (2px). Present, low-distraction.
  - **Tier 2 (60s+):** `!` badge appears, pulse accelerates to 1s, border grows to 4px. Cannot be missed.
  - **Tier 3 (5min+):** optional OS-level notification via Electron `Notification`. Off by default; user enables consciously.
  - Thresholds (60s, 300s) are **configurable via `settings.json`** — not hardcoded. Composes with aria-live escalation (polite → assertive at Tier 2 — same mental model).

- **Tile width = fixed + truncate + tooltip, with configurable size.** Fixed width keeps bar rhythm stable (tiles don't move on rename or add). Long names hit ellipsis; full name surfaces via the existing hover-preview — no extra mechanism. **Three size presets** in `settings.json`: `compact` / `comfortable` (default) / `large`. Single CSS variable + settings field; minimal implementation cost, meaningful power-user value. **Overflow model: count-based** (N+1 sessions triggers scroll/pagination) — easier to reason about than container-width overflow. Dock-style expand rejected: conflicts with hover-preview tooltip and adds motion cost to the already-animated waiting state.

- **Keyboard + screen-reader:**
  - **Focus/navigation:** explicit hotkey only. `Ctrl+B` focuses the bar; arrow keys move between tiles; `Enter` opens the focused session. Bar does **not** participate in global Tab order — keeps main pane focus flow uncluttered.
  - **Screen-reader:** `aria-live="polite"` on Tier 1 waiting detection ("session X is waiting for input"); escalates to `aria-live="assertive"` at Tier 2 (60s+). SR escalation mirrors visual escalation.
  - **Colour-blind / high-contrast:** icon glyph is a **co-primary signal from day one**, not a fallback. Four glyphs: `▶` active, `⏸` waiting, `○` idle, `⚠` error. Colour reinforces the glyph; glyph carries the meaning independently.

**Cross-node propagation (mirror-noted in each target):**
- `pty-session-manager` — exit-reason tracking (`natural-0` / `user-kill` / `crash-nonzero`) required for dwell policy. New shared-concern.
- `persistence-layer` — `settings.json` v1 gains four fields: `overview.tileSize` (default `"comfortable"`), `overview.waitingTier2ThresholdMs` (default `60000`), `overview.waitingTier3ThresholdMs` (default `300000`), `overview.tier3NotificationsEnabled` (default `false`, opt-in). New shared-concern.
- `electron-shell-packaging` — Tier 3 consumes Electron `Notification` API; permission-flow + click-routing + opt-in respect live there. New dependency.
- `layout-engine` — overflow is **count-based**, not container-width. Existing dependency retained; coupling now has a concrete shape.

**Still open in this node:** nothing that blocks `/architector:decide`.

---

**Additional tile states mirror-noted from pty-session-manager 2026-04-19 explore**

Beyond the five primary states already covered (`active`, `waiting`, `idle`, `error`, `stopped`), two additional tile rendering rules land from pty-session-manager's explore:

- **`stopping` tile** — greyed tile + spinner glyph, **no pulse animation**, hover shows `"Restarting…"`. Kill and Restart buttons disabled (receive `PTY_STOPPING` error code if invoked anyway). `stopping` is an ephemeral status — renderer receives it via the existing multiplexed status-change IPC channel, never from persisted state. Duration: typically a few hundred ms (ConPTY teardown); bounded by a 3s timeout in the manager.

- **`restoreError: 'folder-missing'` tile** — greyed tile + `○` idle glyph, no pulse, hover shows `"Folder not found: {folderPath}"`. Click opens the session read-only (can inspect prior state in sidebar; cannot spawn). Right-click context menu exposes **"Rebind to new folder…"** (folder-picker → updates `folderPath`, clears `restoreError`, tile returns to normal stopped appearance) and **"Remove session"**. Restart button disabled with tooltip `"Folder missing — rebind first"`. `restoreError` IS persisted (durable field on sessions.json), set by the launch-time background scan. Transient unmounts (VPN, USB, WSL) self-heal on next launch.

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

**Tile context menu gains "Duplicate" item.**

- Opens new-session-dialog prefilled with source session's `folderPath`, name-suffixed `" (N+1)"` (where `N` is `max` of existing " (N)" siblings sharing the folder, collision-free), and source session's model.
- Composes with existing context-menu items: Interrupt / Kill / Restart / Copy / Rebind (folder-missing only) / Remove / **Duplicate (new)**. Disabled-action rules (Kill/Restart disabled during `stopping`) are orthogonal — Duplicate is always enabled when the tile renders.
- Behaviour is identical to Duplicate from the sidebar row — one dialog-entry-point path, two surfaces firing it.

**Tile click on `restoreError: 'folder-missing'` session → existing read-only opening already documented above; Duplicate from context menu on such a session is STILL enabled** (produces a new session with the same missing folder path, which will fail validation in the dialog and surface as "Folder not found" field-level error). Consistent with the "let the dialog validate" discipline, not a pre-block at the tile level.

---

**Mirror-notes from session-history-sidebar 2026-04-19 explore**

**Click-on-session semantics are consistent across BOTH surfaces (overview-bar tile + sidebar row) — one mental model.**

| Session state | Single-click / Enter |
|---|---|
| Active | Focus the session's pane (if placed in layout) or reveal in bar |
| Stopped (folder present) | Restart in same folder (same-ID per pty-session-manager lock); status flips `stopped → stopping → active` |
| Stopped (`restoreError: 'folder-missing'`) | Read-only inspect with Rebind as primary CTA; Restart disabled |

- Neither surface uses an intermediate popover for the common "restart a stopped session" case — one click restarts. Right-click context menu exposes all non-primary actions (Reveal / Rebind / Duplicate / Remove).
- **`<SessionContextMenu>` shared-component opportunity strengthened.** Three surfaces now converge on the same context-menu primitive: (1) overview-bar tile, (2) sidebar row, (3) terminal pane right-click. Items vary per surface (pane exposes Copy / Interrupt; tile/row expose Restart / Reveal / Rebind / Duplicate / Remove), but the chrome is shared.
- **`<SessionRow>`/`<SessionTile>` shared-component opportunity preserved.** Status rendering, glyph set (▶ ⏸ ○ ⚠), hover-tooltip contents, colour tokens — all identical semantics across both surfaces, just differently sized (tile = square-ish with name + pulse; row = horizontal with name + lastActivityAt + model).

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **What "thumbnail" means** — three fundamentally different products hide behind one word.
  _Context: (a) Coloured status tile + session name — cheapest, no IPC, no render cost; (b) Last-N-lines of text rendered in a small xterm — moderate cost, readable but noisy; (c) Canvas snapshot of the live terminal — most informative, expensive to produce (needs headless xterm render or DOM→canvas). Pick one for MVP; the answer shapes IPC traffic and CPU profile. **Strong hint: start with (a), earn the right to upgrade.**_

- **Refresh cadence** — Every output event, throttled timer, on-hover only, or on visibility change?
  _Context: Push-on-output for 20 sessions in active mode is pathological (hundreds of updates/sec). Realistic options: (a) throttled at 1–2 Hz per session, (b) pull on hover, (c) pull via IntersectionObserver when tile enters viewport. Most real tools do (a) + (b). (c) is cheap to add and meaningful when 30+ sessions overflow the bar._

- **State-change animation budget** — Pulsing borders on waiting sessions is the headline UX. If 5 sessions are pulsing simultaneously, that's 5 continuously-animating elements.
  _Context: CSS keyframe animations on `transform` / `opacity` / `box-shadow` are GPU-composited and nearly free. Animations on `border-color` or `border-width` trigger layout + paint and can jank. Stick to compositor-friendly properties; budget one attention-grabbing animation per state tier._

- **Virtualisation for many sessions** — At 50+ sessions, rendering all tiles (even off-screen) costs memory and paint time.
  _Context: Horizontal windowing like react-window works fine here. Probably not needed for MVP (how many users have 50 sessions?), but worth designing the tile component stateless enough that virtualising later is not a rewrite._

- **What the bar shows for `stopped` sessions** — Keep them visible (easy restart) or evict to Sidebar?
  _Context: Overview Bar is "active awareness" — a stopped session isn't active. Gentle eviction (fade to sidebar after N minutes) is a nice middle ground. Immediate eviction startles users who just killed something by accident._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Attention-animation intensity is a taste decision** — Subtle pulse looks professional but can be missed. Loud pulse + badge + sound is impossible to miss but reads as aggressive. Needs explicit UX call, not "we'll tune it later."

- **Accessibility** — Screen-reader announcement of status changes, high-contrast mode status colours, keyboard navigation through tiles. Easy to defer, painful to retrofit. Worth a stub decision now.

### Gotchas
Common mistakes or misconceptions in this area:

- **Push-everything IPC will kill you first** — Naive "main process fires an event for every PTY byte so the bar tile can update" is the classic "why is the app slow with 10 sessions." Throttle, coalesce, or pull. This is where IPC Architecture's backpressure story matters most concretely.

- **Status-change animation chained with IPC flush** — If the animation is triggered on an IPC event, a slow IPC tick causes visibly-delayed animation start. Drive animations from renderer-local status cache, not directly from event arrival.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Thumbnail model for MVP: tile, text snippet, or canvas snapshot?
2. Refresh cadence: throttled timer + hover pull + visibility pull — which combination?
3. Attention-animation design (intensity, fallbacks, accessibility)?
4. Stopped-session visibility policy?
5. Keyboard + screen-reader story?

## Connections
_Mapped: 2026-04-18 via /architector:map_

**Depends on** (must be decided/ready before this can resolve):
- `pty-session-manager` — tiles represent live sessions; creation/kill drives tile add/remove
- `status-detection` — status colour, attention-pulse, and hover summary are fed from detection output
- `terminal-rendering` — thumbnail source (serialize addon / headless render / last-N-lines) lives in rendering
- `ipc-architecture` — tile-update stream crosses IPC; backpressure strategy directly shapes refresh cadence
- `layout-engine` — overflow-spillover rule needs layout to declare its overflow signal (specified **count-based** per 2026-04-19 round 2). **Framing reinforced 2026-04-19 from layout-engine explore**: the bar is the canonical source of truth for the set of sessions; layout is a viewport onto that set. Every eviction path in layout-engine (mode-downgrade truncation, swap-onto-occupied-pane, explicit pane → bar drag) resolves to bar. Bar is always visible. Sessions are never "lost to layout" — they always remain findable in the bar and can be re-placed by drag. This framing (bar = canonical, layout = viewport) is architecturally load-bearing; both nodes depend on it.
- `electron-shell-packaging` _(added 2026-04-19 round 2)_ — Tier 3 waiting escalation uses Electron's `Notification` API; permission-flow and click-routing live in the shell node; opt-in gated by `overview.tier3NotificationsEnabled` setting

**Shared concerns**:
- `terminal-rendering` — thumbnail model **resolved 2026-04-19 as not-joint-for-MVP:** tile is a plain DOM widget, no xterm.js involvement. Closure note retained; reopens if upgrade to option (b)/(c) is ever pursued.
- `session-history-sidebar` — both render "a session with status"; shared `<SessionRow>`/`<SessionTile>` component opportunity
- `pty-session-manager` _(added 2026-04-19 round 2)_ — **exit-reason tracking**: manager must distinguish `natural-0` / `user-kill` / `crash-nonzero` on the exit event; overview-bar consumes exit reason to drive stopped-session dwell (5min / 2min / indefinite+red). Semantics must match across both nodes.
- `persistence-layer` _(added 2026-04-19 round 2)_ — **four new `settings.json` fields** land in the human-editable file: `overview.tileSize`, `overview.waitingTier2ThresholdMs`, `overview.waitingTier3ThresholdMs`, `overview.tier3NotificationsEnabled`. Zod schema for settings v1 must include these from day one.

**Coupled decisions**:
- `thumbnail-model` (with `terminal-rendering`) — **effectively resolved 2026-04-19:** tile mechanism (option a) for MVP; `serialize` addon present in terminal-rendering but unused by tile; upgrade to text-snippet / canvas-snapshot gated on concrete product driver. Closure note retained to prevent reopen without context. Awaits formal /architector:decide to lock.
- `backpressure-strategy` (with `ipc-architecture`, `terminal-rendering`, `status-detection`) — tile refresh cadence inherits 250–500ms coalesce envelope from ipc-architecture lean.

## History
- 2026-04-18 /architector:new — captured; waiting-session visual priority rule
  noted as the core UX signal
- 2026-04-19 /architector:explore — coupled explore with terminal-rendering on
  thumbnail-model. Locked option (a) tile mechanism for MVP; options (b)/(c)
  rejected as noise-not-signal in an 8-session bar. `serialize` addon stays
  in terminal-rendering (scrollback-restore), but tile doesn't use it. Refresh
  cadence inherits 250–500ms coalesce from ipc-architecture backpressure lean.
  terminal-rendering loses thumbnail responsibility for MVP. Still open here:
  tile width, stopped-session policy, attention-animation intensity, a11y.
  Maturity remains raw-idea.
- 2026-04-19 /architector:explore (round 2, this-node focused) — resolved all
  four remaining open questions. Stopped-session policy: fade-to-sidebar with
  exit-reason-driven dwell (natural-0=5min, user-kill=2min, crash=indefinite
  + red until dismissed) — exit-reason split is the UX insight, surfaced as
  new shared-concern with pty-session-manager. Attention animation: tiered
  escalation (subtle 2s pulse → badge + 1s pulse + 4px border at 60s → opt-in
  OS notification at 300s), thresholds + opt-in flag live in settings.json
  (four new fields, mirror-noted in persistence-layer). Tile width: fixed +
  truncate + tooltip + three size presets; overflow is count-based (simpler
  layout-engine coupling). Keyboard/a11y: Ctrl+B focus + arrow nav (not
  global Tab), aria-live polite→assertive mirroring visual tiers, icon
  glyphs (▶⏸○⚠) as co-primary signal with colour. OS notification surface
  added as new dependency on electron-shell-packaging (mirror-noted).
  Maturity raw-idea → explored. Awaits formal /architector:decide to lock
  (alongside the already-decide-ready thumbnail-model + refresh-cadence
  leans from round 1).
- 2026-04-22 /architector:decide — locked three-decision bundle: tile rendering
  option (a) (plain DOM widget, no xterm.js for MVP; (b)/(c) gated on concrete
  product driver); UX behaviour (exit-reason-driven dwell: 5min/2min/indefinite;
  tiered animation escalation with configurable thresholds; fixed-width size
  presets; Ctrl+B keyboard model; aria-live polite→assertive mirroring visual
  tiers; glyphs as co-primary a11y signal); shared component architecture
  (dumb `<SessionContextMenu>` + onAction callback pattern; `<SessionRow>`/
  `<SessionTile>` shared across bar/sidebar/pane). Tier 3 notification click
  routes via focusSession(sessionId); SESSION_NOT_FOUND = silent dismiss, no
  error toast. Maturity: explored → decided.
