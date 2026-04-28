# Idea: Terminal Rendering
_Created: 2026-04-18_
_Slug: terminal-rendering_

## Description
The xterm.js layer and its binding to node-pty output. Owns the terminal visual
— ANSI rendering, scrollback, selection, copy/paste, resize propagation. Distinct
from PTY lifecycle (spawn/kill) and from focus routing (Input & Focus Management).

## Priority
core

## Maturity
ready

## Decision
_Decided: 2026-04-22_

### What Was Decided
xterm.js with canvas renderer by default (WebGL opt-in via `rendering.webglEnabled: false`), bound to node-pty via IPC. Scrollback preserved across PTY restart via dim ANSI divider-marker injection. Font: Cascadia Mono stack, ligatures off. Scrollback size: 5000 default, configurable, clamp [1000, 100000]. Mandatory addons: `serialize`, `fit`, `unicode11`, `web-links`, `search`. `resizePane()` single-caller invariant extended to three gated call-sites (`xterm.resize()`, `pty.resize()`, `fit.fit()`). DPI change handled renderer-side via `matchMedia` + 100ms trailing debounce. Key routing: Ctrl+C PTY-passthrough, Ctrl+V via `before-input-event` → `terminal.paste()`, OSC 52 disabled, OSC 8 enabled.

### Alternatives Considered
| Option | Why not chosen |
|--------|---------------|
| WebGL renderer as default | GL-context fragility on RDP, Parallels, and integrated GPU drivers is a real Windows-first risk; canvas covers typical TUI/CLI output (agent CLIs, dev servers, htop, vim, etc.) without stress |
| Clear scrollback on PTY restart | Destroys debugging context — prior output often explains why the user restarted |
| Preserve scrollback without divider | Blurs the restart boundary — hard to tell where new session begins |
| Ligatures on by default | Box-drawing characters used broadly by TUI applications (htop, vim, lazygit, tig, agent CLIs, etc.) misalign with ligature fonts — real frequent cost, not hypothetical |
| 10000 default scrollback | Pre-pays RAM cost for users who rarely scroll far; 5000 covers "why did that tool call fail 20 minutes ago" realistically |
| copyOnSelect: true | Confusing for users switching between panes; deferred for input-focus-management to decide if Windows Terminal migrants request it |
| OSC 52 enabled | Silent clipboard-overwrite surface; no compelling use case in this product (revisit on concrete user need) |
| Per-session-run restartCount (not cumulative) | Doesn't match the same-ID identity semantics from pty-session-manager; cumulative counter is the correct projection of the architecture |

### Rationale
Windows-first constraints dominate renderer and font choices — GPU driver fragility and box-drawing alignment are concrete risks, not hypothetical. Canvas + Cascadia Mono are the safe defaults that power users can override. The divider-marker approach for scrollback-across-restart is architecturally elegant: it's a natural user-visible projection of the same-ID restart invariant already locked in pty-session-manager, not a separate feature. The `resizePane()` single-caller invariant extension to `fit.fit()` closes the last resize race surface. All 5 addons are pure JS — no native build surface, no electron-rebuild risk.

### Implications
- `persistence-layer` — 4 new `settings.json` v1 fields added: `rendering.webglEnabled` (bool, false), `rendering.fontFamily` (string), `rendering.fontLigatures` (bool, false), `rendering.scrollbackLines` (number, 5000). Brings v1 total 8 → 12.
- `layout-engine` — `resizePane()` single-caller invariant now gates three call-sites; ESLint `no-restricted-syntax` rule must cover all three.
- `input-focus-management` — Ctrl+C never a global accelerator; Ctrl+V routes via `before-input-event`; copy-from-selection = Ctrl+Shift+C + right-click "Copy"; `copyOnSelect` rejected for MVP.
- `pty-session-manager` — `interruptSession(sessionId)` confirmed complementary (not conflicting) with Ctrl+C PTY-passthrough; `restartCount` durable field drives divider-marker text.

## Notes
**Responsibilities**
- Attach xterm.js instance to a PTY stream (via IPC)
- Scrollback buffer — size configurable (locked 2026-04-19: 5000 default, clamp [1000, 100000])
- Copy/paste handling — OS clipboard integration
- Text selection with mouse
- Terminal resize → propagate new dimensions back to PTY (via `resizePane()` single-caller invariant)
- ANSI colour / styling support — 256-colour + true-colour
- Addons: full mandatory set locked 2026-04-19 — `serialize`, `fit`, `unicode11`, `web-links`, `search`

**Performance concern**
- High-frequency output from any session (verbose CLIs, dev servers, build watchers, agent CLIs streaming tokens) can flood the renderer. Backpressure
  story is defined in IPC Architecture node and consumed here.
- Thumbnail generation for Overview Bar: **RESOLVED 2026-04-19** — coloured
  tile chosen by session-overview-bar; no xterm.js involvement for MVP. See
  Explored leans below.

**Open questions** _(all resolved 2026-04-19 — see Explored leans below)_
- ~~Scrollback retention across PTY restart — preserve or drop?~~ → divider-marker injection
- ~~Ligatures / font rendering — default font stack?~~ → Cascadia Mono, ligatures off
- ~~WebGL renderer addon vs DOM — performance vs compatibility trade-off~~ → canvas default, WebGL opt-in

---

**Explored leans — 2026-04-19 (coupled with session-overview-bar)**

- **Thumbnail contribution for Overview Bar = not applicable for MVP.** Overview Bar chose option (a) coloured tile (plain DOM widget, no xterm.js involvement); this node has no thumbnail responsibility in MVP. Closes the "Thumbnail contribution" discussion point and the "Thumbnail mechanism for Overview Bar (joint decision with that node)" open question.

- **`serialize` addon = included in mandatory addon set from day one.** Primary justification: scrollback restore on session revival — reopening a session from history must show prior output, not a blank terminal. Secondary: keeps option-(b) text-snippet thumbnail upgrade path cheap if that product need ever materialises. Small, no GL dependency, no reason to defer.

- **Resolves:** `thumbnail-model` coupled decision (with `session-overview-bar`); `session-overview-bar ↔ terminal-rendering` "thumbnail model" shared-concern (now closed-moot with retention note).

---

**Explored leans — 2026-04-19 (this-node focused)**

Eight leans across six Suggested Reading questions plus three hidden concerns. All decide-ready; not yet locked via `/architector:decide`.

**1. Renderer = canvas default; WebGL as settings-gated opt-in**
- xterm.js canvas renderer covers typical TUI/CLI output (coloured text, spinners, occasional ANSI redraws — agent CLIs, dev servers, htop, vim, etc.) without stress. WebGL GL-context fragility on RDP, Parallels, and some integrated GPU drivers is a real risk for a Windows-first tool — default users should pay zero fragility cost.
- New settings field: `rendering.webglEnabled: boolean` (default `false`, opt-in). Users who observe stutter under sustained heavy output flip it on; power users on stable hardware opt in for smoother scrolling.
- WebGL + hidden-pane invariant stays load-bearing regardless of renderer choice — `visibility: hidden` (locked from layout-engine side) is not relaxed by canvas selection. If users opt into WebGL, the GL-context-preservation benefit of `visibility: hidden` vs `display: none` actively pays off.

**2. Scrollback-across-restart = divider marker**
- On PTY restart, `terminal.write()` injects a styled marker into the existing buffer:
  ```
  \r\n\x1b[2m--- restarted HH:MM (×N) ---\x1b[0m\r\n
  ```
  where `HH:MM` is the local timestamp of the restart event and `N` is the durable `restartCount` value from pty-session-manager state.
- The divider is a **user-visible projection of the same-ID restart invariant** already locked in the data model — not a separate feature, a natural artefact of the architecture. Users who scroll back past the marker see the PTY's prior life; below it is the new process. The visual boundary matches the semantic one.
- Dim-text ANSI styling (`\x1b[2m ... \x1b[0m`) visually differentiates the divider from real command output so it doesn't get copied into grep/search results as noise.
- `restartCount` is durable (persisted on sessions.json) — the counter is cumulative across app quit/restart cycles, by design. A session restarted 4 times, app-quit, app-reopened, restarted once more displays `×5` on the next divider. Lifetime-vs-session-run split considered and declined; the cumulative counter matches the same-ID identity semantics from pty-session-manager.
- (a) clear rejected: destroys debugging context — prior output often explains why the user restarted in the first place. (b) preserve-only rejected: blurs the restart boundary — hard to tell where new session begins.
- Restore-on-revive flow (via `serialize` addon) composes: restore prior buffer content first, then inject the divider, then begin streaming the new PTY's output.

**3. Font stack = Cascadia Mono family; ligatures off by default**
- Default `rendering.fontFamily`: `"Cascadia Mono, Consolas, 'Courier New', monospace"` — Cascadia Mono is Windows 11's shipped terminal font, designed for terminal alignment, ships without ligatures. Consolas is the Win10 fallback; generic monospace is the safety net.
- Default `rendering.fontLigatures`: `false`. TUI applications broadly use box-drawing characters (htop, vim, lazygit, tig, agent CLI permission dialogs and tool output framing). Ligature fonts (FiraCode, JetBrains Mono) mis-measure against box-drawing chars and cause subtle TUI misalignment — a real, frequent cost, not hypothetical. Power users opting into FiraCode Nerd Font know the trade-off.
- Two new settings fields: `rendering.fontFamily: string` + `rendering.fontLigatures: boolean`.

**4. Scrollback size = 5000 default, configurable, clamp [1000, 100000]**
- `rendering.scrollbackLines: number` (default `5000`, clamp `[1000, 100000]`). 5000 covers realistic "why did that tool call fail 20 minutes ago" scroll distance; 10000-default rejected as pre-paying RAM cost for users who rarely scroll far.
- `serialize` addon implementation note: snapshot **filled** lines only, not allocated buffer size. xterm.js buffer may be allocated at 50000 but contain 2000 filled lines — serialize the filled content only. This happens to match SerializeAddon default behaviour, but calling it out as an explicit invariant so nobody "optimises" it into allocated-buffer territory later. High `scrollbackLines` settings do NOT linearly increase snapshot cost for sessions with modest output volume.

**5. Mandatory addon set = `serialize`, `fit`, `unicode11`, `web-links`, `search`**
- All five are pure JS, no native build surface, no electron-rebuild or ASAR-unpack concern.
- **`serialize`** — scrollback restore on session revival (primary); option-(b) thumbnail upgrade path (secondary).
- **`fit`** — recalculates cols/rows from container size; required for any resize story. **`fit.proposeDimensions()`** is read-only (computes target cols/rows) and may be called freely; **`fit.fit()`** joins the `resizePane()` single-caller invariant (see below). Composes with `resizePane()` as: `fit.proposeDimensions()` inside `resizePane()` computes the target, then the utility emits `xterm.resize()` + `pty.resize()` exactly once per affected pane.
- **`unicode11`** — fixes CJK/emoji cell-width calculation. Without it, a wide emoji advances the cursor by 1 cell instead of 2 and corrupts everything downstream. Modern CLIs and TUIs commonly emit emoji + CJK — include from day one.
- **`web-links`** — makes `http://...` clickable in output. Terminal output frequently contains URLs (stack traces, doc links, PR URLs, dev-server localhost addresses). Non-controversial, small.
- **`search`** — find-in-scrollback UI. Long-running sessions produce long output; scrolling manually to find "that one error message" is painful. MVP scope. Binding = `Ctrl+Shift+F` (Ctrl+F namespace claimed by focus-overlay per layout-engine / input-focus-management lock; reservation held).

**6. Extended `resizePane()` single-caller invariant: covers `xterm.resize()`, `pty.resize()`, AND `fit.fit()`**
- The invariant from layout-engine now gates three call sites, not two. ESLint `no-restricted-syntax` rule (or inline invariant comment + grep-based test) covers all three.
- `fit.proposeDimensions()` stays free (read-only computation). `fit.fit()` is the actual resize trigger and thus gated.
- Violation symptom: xterm visual extent drifts from PTY column count OR container size drifts from computed cols/rows — wrap artefacts, TUI corruption, "blank columns at right edge" bugs. Same failure class as the original two-call invariant, extended to cover the addon surface.

**7. DPI change handling = renderer-side `matchMedia` + 100ms trailing debounce**
- Moving a window between monitors with different DPI (laptop display → external 4K) can leave the canvas renderer at the old device-pixel-ratio, producing blurry text.
- Implementation:
  ```ts
  const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  mq.addEventListener('change', debounce(() => resizePane(sessionId), 100));
  ```
- Trailing debounce absorbs double-fire during monitor drag; 100ms picked as short enough to feel responsive, long enough to coalesce the settle.
- No IPC routing through main process — xterm is a renderer concern, Electron's main-side `screen-display-metrics-changed` event adds a hop with no benefit.
- **WebGL-path caveat:** on DPI change, if `rendering.webglEnabled === true`, verify GL context validity (`gl.isContextLost()`) before calling `resizePane()` — WebGL context can go stale after `devicePixelRatio` change on some drivers. Canvas renderer does not require this check.

**8. Key routing = PTY-passthrough for Ctrl+C; Electron intercept for Ctrl+V; OSC 52 disabled**
- **Ctrl+C:** never intercepted at app level. xterm.js passes it to PTY natively when terminal is focused. `interruptSession(sessionId)` IPC command (from pty-session-manager) handles the unfocused / right-click-menu case via `pty.write('\x03')`. Implication: Ctrl+C never copies — copy-from-selection mechanism is deferred to input-focus-management's explore (see mirror-note there). Linux/tmux convention, deliberate departure from Windows Terminal's "copy-when-selection-exists" behaviour.
- **Ctrl+V:** Electron may intercept Ctrl+V via native key handling before xterm sees it. Fix: `webContents.on('before-input-event')` — when the focused pane is a terminal, forward Ctrl+V to `terminal.paste()` instead of Electron's default handling. Cross-node routing rule owned by input-focus-management.
- **OSC 52 (programmatic clipboard writes):** disabled. Explicitly documented as deliberate decision, not default omission. No compelling use case in this product (no observed CLI/TUI in the target audience that legitimately needs programmatic clipboard writes; their "copy this" flows go through the UI layer, not terminal escape sequences). Silent clipboard-overwrite surface has no upside. Revisit trigger: concrete user need (e.g. SSH-through-Terminus workflow), not speculative opt-in.
- **OSC 8 (hyperlinks via escape sequence):** stays enabled. Display-only, zero security surface. If any CLI emits OSC 8 links they render correctly without configuration. `web-links` addon covers plain-URL regex detection; OSC 8 is the richer complementary protocol.
- **OSC 133 (semantic shell integration):** stays enabled — and **must NOT be stripped before status-detection's main-process parser sees the bytes**. OSC 133 is the basis for status-detection rung 1 (deterministic command-state markers); see `shell-integration` node. _(added 2026-04-27)_

---

**Cross-node propagations (mirror-noted in 4 targets)**

- `persistence-layer` — **4 new `settings.json` v1 fields**: `rendering.webglEnabled` (boolean, default `false`), `rendering.fontFamily` (string, default Cascadia Mono stack), `rendering.fontLigatures` (boolean, default `false`), `rendering.scrollbackLines` (number, default 5000, clamp [1000, 100000]). Brings `settings.json` v1 total from 8 → 12.
- `layout-engine` — **`resizePane()` single-caller invariant extended**: now covers `fit.fit()` as third gated call-site alongside `xterm.resize()` and `pty.resize()`. `fit.proposeDimensions()` read-only, unrestricted.
- `input-focus-management` — two invariants + one parked question (**resolved 2026-04-19 via input-focus-management explore**). Invariants: (a) Ctrl+C is never a global accelerator (xterm passes to PTY natively), (b) Ctrl+V routing via `webContents.on('before-input-event')` forwards to `terminal.paste()` when focused pane is a terminal. **Parked question resolved:** copy-from-selection = (a) Ctrl+Shift+C (handler calls `terminal.getSelection()` → clipboard) + (b) right-click "Copy" context menu; (c) `copyOnSelect: true` **rejected for MVP** — no `rendering.copyOnSelect` settings field added. If ever revisited (Windows Terminal migrants request), it would be wired at `new Terminal({ ... })` time per this node's instantiation-time constraint.
- `pty-session-manager` — `interruptSession(sessionId)` IPC command confirmed as complementary (not conflicting) with Ctrl+C-PTY-passthrough. Ctrl+C when terminal is focused: handled by xterm natively. Interrupt via right-click menu / unfocused case: handled by `interruptSession()` → `pty.write('\x03')`. Both paths produce the same byte reaching the PTY.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Renderer choice: WebGL vs canvas vs DOM** — xterm.js ships three renderers with real tradeoffs.
  _Context: Canvas renderer (default) is fast, well-tested, supports nearly all xterm features. WebGL renderer addon is faster still on heavy output, but lacks some features (text decorations) and can hit GPU driver bugs on older hardware. DOM renderer is slow, accessibility-friendly, compatibility-safe. **Strong default: canvas.** Move to WebGL only if measured perf demands it._

- **Font stack with ligatures vs strict monospace** — TUI output broadly uses box-drawing characters for framing.
  _Context: Ligature fonts (FiraCode, JetBrains Mono) render `!=`, `->`, etc. as combined glyphs — pretty but can misalign box-drawing characters and break TUI layouts subtly. For a terminal app where users run any mix of agent CLIs + `htop` + TUI tools, strict monospace is safer. Offer ligatures as user preference, default off._

- **Scrollback-across-restart policy** — When user restarts a session, does the xterm instance keep history or clear?
  _Context: Preserve = user can scroll back to "why did it crash." Clear = clean slate, matches user's mental model of "restart." Reasonable compromise: clear visible area, keep history accessible via a divider ("--- restarted 14:32 ---"). xterm.js `write()` can inject this marker._

- **Thumbnail contribution** — If Overview Bar wants visual thumbs, this node delivers them.
  _Context: Three mechanisms: (a) serialize addon → ANSI text → re-render in a tiny headless xterm instance → canvas snapshot. (b) Direct DOM→canvas via `html2canvas` on the live terminal (slow, paints the live element). (c) Skip visual, just tile + text. Decision belongs in Overview Bar node but implementation lives here — need a cross-node decision._

- **High-volume write discipline** — Flooding `terminal.write()` with many small chunks is slower than one large chunk.
  _Context: xterm.js has internal coalescing but benefits from pre-batching at the source. Rule: renderer subscribes to IPC event stream that already batches (every N ms); one `write()` per batch. Avoid per-byte `write()`. This intersects with IPC Architecture's backpressure design._

- **Addons to include** — `fit` (mandatory), `web-links` (nice), `serialize` (needed for thumbnail/restore), `search` (nice-to-have), `unicode11` (needed for emoji/box-drawing correctness).
  _Context: `unicode11` specifically fixes width issues for CJK and emoji, which otherwise corrupt cursor positioning. Include it by default._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Copy/paste subtleties** — Multi-line copy with hard-wrap: does the clipboard get the wrapped text (with artificial newlines) or the logical text? xterm.js gets this right most of the time; check Ctrl+C behaviour doesn't interrupt when there's a selection (Windows convention: Ctrl+C copies selection, Ctrl+Break interrupts). Interacts with Input & Focus Management.

- **OSC sequences from CLIs / shells** — many emit OSC 8 (hyperlinks), some emit OSC 52 (clipboard). Handling OSC 52 is a small security concern (unexpected clipboard writes) — xterm.js disables it by default; keep it off unless users request. Handling OSC 133 (semantic shell integration) is the basis for `shell-integration` node's status-detection rung 1 — must NOT be stripped before status-detection's main-process parser sees the bytes.

### Gotchas
Common mistakes or misconceptions in this area:

- **Resize race at spawn time** — Calling `terminal.resize()` before the PTY is ready throws or silently misbehaves. Bind resize to post-spawn-confirmed event.

- **Blank terminal after DPI change** — Moving window between monitors with different DPI can confuse canvas renderer. Listen for `window.devicePixelRatio` changes and call `fitAddon.fit()`.

- **WebGL renderer + hidden panes** — A WebGL xterm instance inside a `display: none` parent loses its GL context on some drivers. Another reason to use `visibility: hidden` rather than `display: none` for hidden panes (coordinate with Layout Engine).

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Renderer choice: canvas (default) vs WebGL (faster, quirkier)? **→ Resolved 2026-04-19: canvas default, WebGL opt-in via `rendering.webglEnabled`.**
2. Font stack and ligature default? **→ Resolved 2026-04-19: Cascadia Mono family, ligatures off.**
3. Scrollback policy across restart? **→ Resolved 2026-04-19: divider-marker injection.**
4. Thumbnail mechanism for Overview Bar (joint decision with that node)? **→ Resolved 2026-04-19 coupled explore: tile mechanism, no xterm involvement.**
5. Default scrollback size (1000? 10000?)? **→ Resolved 2026-04-19: 5000 default, configurable, clamp [1000, 100000].**
6. Mandatory addon set? **→ Resolved 2026-04-19: `serialize`, `fit`, `unicode11`, `web-links`, `search`.**

## Connections
_Mapped: 2026-04-18 via /architector:map — updated 2026-04-24 via /architector:map (added `keyboard-dispatch-contract` coupled-decision edge)_

**Depends on** (must be decided/ready before this can resolve):
- `pty-session-manager` — renders the live PTY byte stream; spawn/resize/exit events drive lifecycle; `restartCount` drives divider-marker text
- `ipc-architecture` — output stream is the heaviest IPC payload; backpressure strategy shapes write patterns here

**Blocks** (depends on this):
- `layout-engine` — hidden-pane mount strategy originates here and constrains layout behaviour
- `session-overview-bar` — thumbnail source (serialize / headless-render / tile) lives in rendering

**Shared concerns**:
- `layout-engine` — three joint constraints: (1) hidden-pane mount strategy (both nodes align on keep-mounted via `visibility: hidden`); (2) **`resizePane()` single-caller invariant** for `xterm.resize(cols, rows)` _(added 2026-04-19 from layout-engine explore)_; (3) **`resizePane()` invariant extended to `fit.fit()`** _(added 2026-04-19 from this-node explore)_ — the three call-sites now gated by the single-caller rule are `xterm.resize()`, `pty.resize()`, and `fit.fit()`. `fit.proposeDimensions()` is read-only and unrestricted. ESLint `no-restricted-syntax` covers all three.
- `persistence-layer` _(added 2026-04-19 from this-node explore)_ — **4 new `settings.json` v1 fields** land here: `rendering.webglEnabled` (boolean, default `false`), `rendering.fontFamily` (string, default `"Cascadia Mono, Consolas, 'Courier New', monospace"`), `rendering.fontLigatures` (boolean, default `false`), `rendering.scrollbackLines` (number, default 5000, clamp [1000, 100000]). Brings `settings.json` v1 field count from 8 → 12. Zod schema for `settings.json` v1 must include these from day one; no migration needed. Aligns with the existing per-file recovery policy (bad `settings.json` → quarantine + defaults).
- `input-focus-management` _(strengthened 2026-04-19 from this-node explore; parked question resolved 2026-04-19 in input-focus-management explore)_ — xterm.js `attachCustomKeyEventHandler` is the shared integration point for key routing. Two invariants: (a) Ctrl+C is NEVER a global accelerator — xterm passes it to PTY natively when terminal is focused; (b) Ctrl+V requires `webContents.on('before-input-event')` interception to route into `terminal.paste()` when focused pane is a terminal. Copy-from-selection resolved: Ctrl+Shift+C (handler reads `terminal.getSelection()` → clipboard) + right-click "Copy" context menu; `copyOnSelect: true` rejected for MVP — no `rendering.copyOnSelect` settings field. Additionally: **"modal open" context flag** signalled from input-focus-management's focus-trap suppresses PTY key routing while a modal (New Session Dialog) is active.
- `pty-session-manager` _(strengthened 2026-04-19 from this-node explore)_ — `interruptSession(sessionId)` IPC command + Ctrl+C-PTY-passthrough are complementary, not conflicting. Both paths produce `\x03` reaching the PTY; focused-terminal case goes through xterm native handling, unfocused / menu / right-click case goes through `interruptSession()` → `pty.write('\x03')`. Additional touchpoint: `restartCount` durable field sourced here drives the scrollback divider-marker text on each restart.
- `session-overview-bar` — thumbnail model **resolved 2026-04-19 as not-joint-for-MVP:** tile mechanism chosen by overview-bar; no xterm.js involvement. Closure note retained; reopens if upgrade to option (b)/(c) is ever pursued.
- `status-detection` — both parse PTY output; potential to share ANSI parser or reuse xterm.js headless buffer

**Coupled decisions**:
- `thumbnail-model` (with `session-overview-bar`) — **effectively resolved 2026-04-19:** this node has no thumbnail responsibility for MVP; `serialize` addon still included but for scrollback-restore, not thumbnails. Closure note retained to prevent reopen without context. Awaits formal /architector:decide to lock.
- `backpressure-strategy` (with `ipc-architecture`, `session-overview-bar`, `status-detection`) — write cadence and coalescing affect rendering throughput
- `keyboard-dispatch-contract` (with `input-focus-management`) _(added 2026-04-24 via /architector:map)_ — **effectively RESOLVED 2026-04-22 via input-focus-management /architector:decide:** xterm.js `attachCustomKeyEventHandler` is the shared integration site; three-layer dispatch (`before-input-event` in main + `attachCustomKeyEventHandler` in renderer + context menus); Ctrl+C NEVER a global accelerator (native when focused; `interruptSession` IPC via `pty.write('\x03')` when unfocused); Ctrl+V routed via `before-input-event` → `terminal.paste()`; copy-from-selection = Ctrl+Shift+C + right-click Copy (copyOnSelect REJECTED for MVP, no `rendering.copyOnSelect` field); "modal open" context flag suppresses PTY routing while dialog active. Awaits formal /architector:decide on this node to lock.

## History
- 2026-04-18 /architector:new — split out of PTY Session Manager; scoped to
  rendering, not lifecycle, not focus
- 2026-04-19 /architector:explore — coupled explore with session-overview-bar
  on thumbnail-model. This node loses thumbnail responsibility for MVP
  (overview-bar chose tile mechanism, no xterm.js involvement). `serialize`
  addon confirmed mandatory — primary driver is scrollback-restore on session
  revival, not thumbnails. Still open: renderer choice, font/ligatures,
  scrollback retention on restart, default scrollback size, rest of addon
  set. Maturity remains raw-idea.
- 2026-04-22 /architector:decide — locked all 8 leans: canvas default + WebGL opt-in (GPU driver fragility on Windows); divider-marker for scrollback-across-restart (same-ID invariant projection); Cascadia Mono + ligatures off (box-drawing alignment); 5000 scrollback default; addon set `serialize`+`fit`+`unicode11`+`web-links`+`search`; `resizePane()` invariant to 3 call-sites; DPI via matchMedia+debounce; Ctrl+C PTY-passthrough + OSC 52 disabled
- 2026-04-19 /architector:explore — resolved all 6 Suggested Reading questions
  plus 3 hidden concerns (copy/paste Ctrl+C, OSC 52, DPI change) into 8
  decide-ready leans. (1) Canvas renderer default + `rendering.webglEnabled`
  opt-in — typical TUI/CLI output doesn't stress canvas; WebGL GL-context fragility
  on RDP/Parallels/integrated drivers is a real Windows-first risk. (2) Scrollback
  restart = divider marker `\r\n\x1b[2m--- restarted HH:MM (×N) ---\x1b[0m\r\n`
  — a user-visible projection of the same-ID restart invariant; `restartCount`
  is cumulative across app restarts by design. (3) Font = Cascadia Mono stack;
  ligatures off by default — box-drawing misalignment is real frequent cost,
  not hypothetical. (4) Scrollback size = 5000 default, configurable, clamp
  [1000, 100000]; `serialize` addon snapshots filled-lines-only. (5) Addon set
  = `serialize, fit, unicode11, web-links, search` — all pure JS, no native
  surface; `search` bound to Ctrl+Shift+F (Ctrl+F held by focus-overlay).
  (6) `resizePane()` single-caller invariant extended to `fit.fit()` — three
  gated call-sites now: `xterm.resize()`, `pty.resize()`, `fit.fit()`;
  `fit.proposeDimensions()` read-only. (7) DPI change = renderer-side
  `matchMedia` + 100ms trailing debounce → `resizePane()`; WebGL path adds
  GL-context-validity check before fit. (8) Key routing: Ctrl+C PTY-passthrough
  (never app-level), Ctrl+V via `before-input-event` → `terminal.paste()`,
  OSC 52 disabled deliberately, OSC 8 enabled. Cross-node propagations
  mirror-noted in 4 targets: persistence-layer (4 new `settings.json` v1
  fields, 8→12 total), layout-engine (invariant extension to `fit.fit()`),
  input-focus-management (Ctrl+C not-a-global-accelerator + Ctrl+V routing
  + parked copy-from-selection question), pty-session-manager (`interruptSession`
  complementarity confirmed + `restartCount` sourcing for divider-marker text).
  Maturity raw-idea → explored. Awaits formal /architector:decide to lock.
