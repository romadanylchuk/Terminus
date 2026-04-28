# Idea: Input & Focus Management
_Created: 2026-04-18_
_Slug: input-focus-management_

## Description
Keyboard event routing and focus lifecycle across panes, terminals, and the app
shell. Owns the conflict surface between app-level hotkeys (Ctrl+T, Ctrl+1-4)
and terminal-level key sequences that must pass through to the PTY (Ctrl+C,
Ctrl+D, arrow keys, escape sequences). Standalone because folding this into
Layout Engine or Terminal Rendering would hide the routing conflict exactly
where it needs to be visible at architecture level.

## Decision
_Decided: 2026-04-22_

### What Was Decided

Eleven decisions locked across three clusters:

**Cluster 1 — Dispatch architecture**

1. **Three-layer dispatch; no menu-bar accelerators.** `before-input-event` (main process, central `hotkeys.ts` registry, context-keyed) is the primary app-hotkey layer. `attachCustomKeyEventHandler` (xterm.js, per terminal) handles PTY-passthrough decisions. Context menus (right-click on pane/tile/sidebar row) are the discoverability surface. No invisible menu-bar accelerators — frameless custom titlebar makes them undiscoverable magic. Double-fire gotcha architecturally eliminated since no menu-bar accelerators exist.

2. **Hand-rolled `hotkeys.ts` (~40 LoC, zero dep); chords deferred; `tinykeys` as upgrade path.** ~20 bindings. Shape: `{ key: string, context: FocusContext, action: string, description: string }`. `description` field included day-one for a future keybindings-help overlay (same data-shape-ready-for-future-UI pattern as `detectorVersion`). Chord support (VSCode-style or tmux-prefix) NOT in MVP. `tinykeys` (~1KB, TS-native) named as upgrade path if chords become a real requirement — not an architectural change.

3. **`currentFocusContext` = renderer-push `'focus-context-changed'` IPC event; zero-coalesce.** Renderer pushes event on every focus/blur transition; main holds latest value as module-level variable, reads it synchronously per keystroke. Payload: `{ context: 'terminal'|'sidebar'|'dialog'|'global', sessionId? }`. `sessionId` ABSENT (not `null`, not `undefined`-but-keyed) for all non-terminal contexts — consumers guard on `context === 'terminal'` before reading. Zero coalescing: stale focus context at dispatch time causes hotkeys to fire in wrong surface.

**Cluster 2 — Hotkey allow-list**

4. **15-entry allow-list locked.** 10 inherited from connected-node explores + 5 new from this-node explore (Ctrl+Shift+C, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Shift+W, Ctrl+W). See Notes for full table.

5. **Copy-from-selection = Ctrl+Shift+C + right-click "Copy"; `copyOnSelect: false`.** Ctrl+Shift+C calls `terminal.getSelection()` → `clipboard.writeText()`. Right-click "Copy" composes with existing context menu. `copyOnSelect: true` rejected for MVP — surprises non-Windows-Terminal users; no `rendering.copyOnSelect` settings field unless explicitly requested.

6. **Pane navigation = Ctrl+Tab (forward, wraps) / Ctrl+Shift+Tab (backward, wraps); class = transient.** Same class as Ctrl+F / double-click (in-memory only, cleared at restart). Ctrl+` (backtick is a shell character) and Ctrl+Shift+arrows (3-key, awkward) both rejected.

7. **Ctrl+W = swallow + 3× toast + silent no-op; Ctrl+Shift+W = alias of Ctrl+Shift+K.** `before-input-event` intercepts Ctrl+W to prevent accidental app quit. Toast "Did you mean Ctrl+Shift+K?" shown for first 3 occurrences; thereafter silent. Toast count in-memory only (not persisted — 3 extra toasts after reinstall not worth a schema field). Ctrl+Shift+W and Ctrl+Shift+K both call `killFocusedSession()` — MUST NOT split into two handlers.

**Cluster 3 — Focus & a11y surface**

8. **Focus visual = 2–3px solid accent border on focused pane + xterm native cursor styling.** Three orthogonal border states: dashed (empty slot placeholder), subtle/no-border (unfocused occupied pane), accent (focused pane). Composes cleanly with greyed-stopping and restoreError-○ chrome as independent layers. xterm cursor: solid/blink when focused, hollow/static when unfocused.

9. **Tab-order = explicit regions; terminal panes `tabindex="-1"`.** Tab cycles: sidebar rows → overview-bar tiles → toolbar buttons → dialog fields (if open). Lists use arrow keys internally (Enter activates, Tab exits list). Terminal panes removed from Tab traversal entirely — focus reaches panes only via click or Ctrl+Tab. Elegant resolution to "Tab inside terminal must reach PTY" gotcha: no dispatcher special-case needed.

10. **Focus-trap = `focus-trap` npm (~8KB); hand-rolled rejected.** Library handles disabled-element mid-cycle, dynamic DOM, inert-ancestor edge cases. New Session Dialog is primary consumer: trap activates on mount, Tab/Shift+Tab cycle within, Esc closes and returns focus to previously focused element. "Modal open" context flag propagates to every terminal's `attachCustomKeyEventHandler` — suppresses PTY routing while modal is active.

11. **IME composition guard = `compositionstart`/`compositionend` flag gates `before-input-event` dispatch.** `isComposing = true` on `compositionstart`; reset on `compositionend`; `before-input-event` returns early when composing. Implementation lock, not a design choice — omitting breaks CJK input. xterm.js handles terminal-side IME internally.

### Alternatives Considered

| Option | Why not chosen |
|--------|----------------|
| Menu-bar accelerators as dispatch layer | Frameless custom titlebar makes them invisible magic; undiscoverable by design |
| `tinykeys` library from day one | ~20 bindings at ~40 LoC hand-rolled is smaller and simpler; upgrade path preserved |
| Per-keystroke IPC roundtrip for focus context | Unacceptable dispatch latency; renderer-push + module-level variable is synchronous at read |
| `globalShortcut.register` for app hotkeys | Steals keys from other apps even when Terminus is not focused; wrong tool for in-app hotkeys |
| Ctrl+` / Ctrl+Shift+arrows for pane navigation | Backtick is a shell character; 3-key chord is awkward |
| `copyOnSelect: true` | Surprises users who select-to-read without intent to copy; clipboard overwrite is non-obvious |
| Cursor-only focus indicator (no border) | Single-point-of-failure; border is the canonical cross-terminal-app "which pane has focus" signal |
| Terminal panes in Tab order | Tab inside terminal must reach PTY (autocomplete/indent); removing from Tab order eliminates dispatcher ambiguity entirely |
| Hand-rolled focus-trap (~30 lines) | a11y edge cases (disabled elements, dynamic DOM, shadow DOM) are easy to get subtly wrong; quality-of-implementation cost is real |
| Chord support in MVP | Adds UX complexity that competes with "does Ctrl+C interrupt the right session?"; upgrade path preserved via `tinykeys` |
| `ctrlWToastCount` persisted to `settings.json` | 3 extra toasts after reinstall is not worth a schema field; in-memory resets on relaunch |

### Rationale

The dispatch architecture follows the "smallest thing that works" project pattern: hand-rolled `hotkeys.ts` over a library, same as tree-kill over Job Objects and JSON over SQLite. The central registry with explicit `description` fields front-loads the rebinding UI data shape without building the UI. The renderer-push IPC model avoids per-keystroke roundtrips while keeping main's focus context fresh enough for dispatch correctness (zero-coalesce matches status-change events on the same rationale — user-visible correctness path).

The allow-list discipline (default: keys belong to focused xterm; app hotkeys are an explicit list, documented in one place) keeps PTY passthrough correct by construction rather than by case-by-case exclusion.

The a11y choices (explicit tab regions, terminal panes out of Tab order, `focus-trap` library) treat keyboard-only navigation as a day-one requirement rather than a retrofit, following the "easy to design in, hard to retrofit" hidden-concern from triage.

### Implications

- `ipc-architecture` — `'focus-context-changed'` event + `{ context, sessionId? }` payload shape locked; `sessionId` absence invariant owned here.
- `new-session-dialog` — focus-trap contract locked: `focus-trap` activates on mount, Esc returns focus to previously focused element, "modal open" flag gates terminal PTY routing.
- `build-toolchain` — `focus-trap` (~8KB, pure JS) added as runtime dep; no native surface, no `electron-rebuild`/ASAR-unpack concern.
- `pty-session-manager` — Ctrl+Shift+K and Ctrl+Shift+W alias pair locked as single handler; disabled-action state during `stopping` gates both identically.
- `layout-engine` — accent-border orthogonality with dashed-empty/greyed-stopping/restoreError-○ confirmed; Ctrl+Tab/Ctrl+Shift+Tab join registry as transient class.
- `terminal-rendering` — copy-from-selection resolved (Ctrl+Shift+C + right-click "Copy"; no `copyOnSelect`); `terminal.getSelection()` is Ctrl+Shift+C handler source.
- `persistence-layer` — deliberate no-op: zero new `settings.json` fields from this node; total remains 13.

---

## Priority
core

## Maturity
ready

## Notes
**Responsibilities**
- Track which pane has focus — visual indicator + routing target
- xterm.js focus/blur lifecycle per pane
- Click-to-focus and keyboard-to-focus (Tab between panes?)
- Key-event routing rules: what stays in app, what reaches PTY
- Global accelerators via Electron (registerAccelerator)
- Prevent events from "leaking" between panes when one is active

**Known conflict examples**
- Ctrl+C — must reach PTY always (interrupt signal). App must not use it.
- Ctrl+1/2/3/4 — app layout switching. Must not reach PTY.
- Ctrl+T — app: new session dialog. PTY must never see it.
- Ctrl+Tab / Ctrl+` — pane navigation, TBD
- Ctrl+F — search within terminal scrollback vs find-session?
- Escape — critical for terminal apps; app must not swallow

**Rule of thumb (to lock in later)**
- Default: keys belong to focused xterm.js. App hotkeys are an explicit
  allow-list, documented in one place, visible in settings.

**Open questions**
- Rebindable hotkeys — from day one, or hardcoded first?
- Chord shortcuts (tmux-style prefix) — supported or rejected?
- What shows focus visually — border colour, cursor brightness, both?

---

**Mirror-notes from pty-session-manager 2026-04-19 explore**

Two state-dependent UI behaviours land on this node's routing/focus surface:

- **Disabled-action states during `stopping` status.** While a session is in the ephemeral `stopping` status (explicit restart-transition state from pty-session-manager), the following per-session actions are **disabled** and must not fire their keyboard / menu accelerators:
  - Kill (typical binding: `Ctrl+Shift+K` or equivalent when scoped to an overview-bar tile / sidebar row)
  - Restart (typical binding: `Ctrl+Shift+R` or equivalent)
  - Interrupt (`interruptSession(sessionId)` — new IPC command from pty-session-manager explore)
  Implementation note: disabled state is the single source of truth in the action registry; `attachCustomKeyEventHandler` and context-menu dispatchers both consult it. A user pressing a disabled accelerator should get no-op (not a beep, not a toast) — the UI disabled state is itself the feedback. Duration is typically a few hundred ms; bounded by a 3s timeout in the manager. If a command fires during a race, main rejects with `PTY_STOPPING` error code — renderer discards silently (no toast spam).
- **"Rebind to new folder…" context-menu item for `restoreError: 'folder-missing'` sessions.** Exposed from the sidebar row and from the overview-bar tile. Opens the native folder picker (via IPC to main — same `dialog.showOpenDialog` bridge that `new-session-dialog` uses). On success: updates `folderPath` durable field on sessions.json, clears `restoreError`, session row/tile returns to normal stopped appearance. Focus handling: picker is a modal; while open, the session-manager context loses focus; on close, focus returns to the originating row/tile. Adjacent "Remove session" menu item deletes the sessions.json row entirely. "Restart" on a `restoreError` session is **disabled** with tooltip `"Folder missing — rebind first"`.

---

**Mirror-notes from layout-engine 2026-04-19 explore**

The hotkey registry must treat two distinct action classes as **fundamentally different**, not overloaded variants of "change the view." Both classes share the hotkey-dispatch layer (`before-input-event` + `attachCustomKeyEventHandler`), but they write to different state stores.

- **Durable `activeMode` writes (layout mode)** — `Ctrl+1`, `Ctrl+2`, `Ctrl+3`, `Ctrl+4` each set `activeMode` on the durable layout state in `sessions.json`. Firing one of these triggers a `store.sessions.setLayout({ activeMode: '...' })` write (synchronous, through the Store facade), plus lossy re-slotting (truncate `panes`, reset `sizes` to equal distribution). These persist across app restart.
- **Transient `focusedSessionId` toggles (focus overlay)** — `Ctrl+F` and `double-click` on a pane or overview-bar tile each toggle `focusedSessionId` (in-memory only, never persisted). Firing one of these does NOT touch durable state — the underlying `activeMode + panes` layout is unchanged; focus is a full-screen overlay on top. App restart clears the overlay and lands on the durable layout, regardless of whether focus was active at quit time.

Registry-shape implication: each hotkey entry carries a `class: 'durable' | 'transient'` field (or equivalent marker). Test matrix explicitly covers both classes — regressions where Ctrl+F accidentally writes to sessions.json or Ctrl+1 fails to propagate to Store facade are exactly the bugs this distinction is designed to catch.

IME composition handling applies equally to both classes (intermediate keystrokes suppressed via `compositionstart` / `compositionend` guards). Disabled-action states (during `stopping` PTY status) are orthogonal — they gate per-session actions (Kill/Restart/Interrupt), not layout hotkeys.

Ctrl+F namespace note: this hotkey is claimed by focus-overlay toggle at the app level. Terminal-scoped "find in scrollback" (if ever added) must use a different binding (e.g. `Ctrl+Shift+F`) or scope resolution must default to app-owned when any overview-bar / layout context has focus.

---

**Mirror-notes from terminal-rendering 2026-04-19 explore**

Two invariants land on the routing/focus surface and one named parked question — **resolved 2026-04-19 in this-node explore** (see Exploration Outcomes below).

- **Invariant: Ctrl+C is NEVER a global accelerator.** xterm.js passes Ctrl+C to PTY natively when the terminal pane is focused. The hotkey dispatch layer (`before-input-event` + `attachCustomKeyEventHandler`) must not intercept Ctrl+C when a terminal pane has focus — it belongs to the PTY. Unfocused / right-click-menu / context-menu interrupt case is handled by the `interruptSession(sessionId)` IPC command from pty-session-manager (which writes `\x03` directly). Both paths produce the same byte reaching the PTY. This is a deliberate departure from the Windows Terminal "Ctrl+C copies if selection exists" convention — Linux/tmux semantics win here because the primary user flow is "interrupt the agent," not "copy output."
- **Invariant: Ctrl+V routing via `webContents.on('before-input-event')` → `terminal.paste()`.** Electron may intercept Ctrl+V via its native key handling before xterm sees it. Fix: when the focused pane is a terminal, `before-input-event` handler forwards Ctrl+V to `terminal.paste()` instead of Electron's default handling. xterm's bracketed-paste mode then takes over and does the right thing for multi-line / escape-heavy paste content. Non-terminal-focused contexts (dialog fields, search box) keep Electron's default paste handling.

**Parked question — RESOLVED 2026-04-19:** copy-from-selection mechanism = **(a) Ctrl+Shift+C + (b) right-click "Copy" context menu**. `copyOnSelect` (c) rejected for MVP — surprises users coming from non-Windows-Terminal backgrounds; not a settings field unless explicitly requested later. See Exploration Outcomes below for full rationale.

---

**Exploration outcomes — 2026-04-19 (this-node focused)**

_Eleven decide-ready leans across three clusters (dispatch architecture, hotkey allow-list, focus & a11y surface). Not yet locked via /architector:decide._

### Cluster 1 — Dispatch architecture

**1. Three-layer dispatch model; menu-bar accelerators rejected.**
- **Layer 1 — `before-input-event` (main process).** Primary app-hotkey dispatch. Central registry in `hotkeys.ts` (see below) keyed against `currentFocusContext`; routes app-owned keys to their handlers, returns without prevention for keys destined for xterm or other surfaces.
- **Layer 2 — `attachCustomKeyEventHandler` (xterm.js, per terminal).** Per-terminal PTY-passthrough decisions. Intercepts or passes individual key events based on the terminal's own rules plus the `"modal open"` context flag (see focus-trap below).
- **Layer 3 — Context menus (right-click on pane / tile / sidebar row).** For menu-exposed actions. Uses Electron `Menu` with `role` or `click` handler. **NOT invisible menu-bar accelerators** — the frameless custom titlebar has no visible menu bar, so accelerator-only menu items become undiscoverable magic. Context menus are the correct discoverability surface.
- **Invariant — one owner per key:** any key registered in the `before-input-event` registry is explicitly NOT also registered as a menu accelerator. Enforced via a code comment in `hotkeys.ts` and the menu definition file.
- **Double-fire gotcha — architecturally eliminated.** `before-input-event` fires before menu accelerators by design; since no menu-bar accelerators are used, the double-fire risk does not exist at the architecture level.

**2. Hand-rolled hotkeys matcher; chords deferred; `tinykeys` named as upgrade path.**
- ~20 bindings, centralised in a single `hotkeys.ts` lookup table. ~40 lines, zero runtime dependency. Matches project idiom of "smallest thing that works" (tree-kill over Job Objects, JSON over SQLite, canvas over WebGL).
- **Chord support (VSCode-style `Ctrl+K Ctrl+S`) is NOT in MVP.** Tmux-style chord prefix is not in MVP either. If chords ever become a real requirement, migration path = refactor `hotkeys.ts` to use `tinykeys` (~1KB, TS-native, chord-capable) — not an architectural change.
- **`hotkeys.ts` shape (day-one):**
  ```ts
  type FocusContext = 'terminal' | 'sidebar' | 'dialog' | 'global'

  type KeyBinding = {
    key: string           // e.g. 'ctrl+1', 'ctrl+shift+f'
    context: FocusContext
    action: string        // string enum, dispatched to action handlers
    description: string   // for future keybinding help overlay
  }

  const HOTKEYS: KeyBinding[] = [ ... ]
  ```
- **`description` field included from day one** — enables a future "keyboard shortcuts" help overlay without a schema migration. Same data-shape-ready-for-future-UI pattern as `detectorVersion` in status-detection (include the field before the consumer ships).

**3. `currentFocusContext` delivery = renderer-push IPC event.**
- Since `before-input-event` fires in the main process, main needs to know the renderer's current focus context without a per-keystroke roundtrip.
- Renderer pushes `'focus-context-changed'` IPC event on every focus/blur transition. Main holds the latest value in a module-level variable and reads it synchronously on each dispatch.
- Payload shape (contract locked with ipc-architecture):
  ```ts
  {
    context: 'terminal' | 'sidebar' | 'dialog' | 'global',
    sessionId?: string  // present ONLY when context === 'terminal'
  }
  ```
- **Implementer constraint:** `sessionId` is **absent** (not `null`, not `undefined`-but-keyed) for all non-terminal contexts. Consumers must guard on `context === 'terminal'` before reading `sessionId`.
- **Backpressure: zero coalescing.** Same rationale as status-change events — user-visible dispatch correctness. A stale focus context at dispatch time causes hotkeys to fire in the wrong surface.

### Cluster 2 — Hotkey allow-list

**4. Inherited + resolved allow-list entries (eleven locks).**

| Key | Class | Owner | Source |
|---|---|---|---|
| Ctrl+C (terminal focus) | PTY passthrough | xterm native | terminal-rendering invariant |
| Ctrl+C (menu / unfocused) | app | `interruptSession(sessionId)` IPC | pty-session-manager |
| Ctrl+V (terminal focus) | app | `before-input-event` → `terminal.paste()` | terminal-rendering invariant |
| Ctrl+1 / 2 / 3 / 4 | durable | `store.sessions.setLayout({ activeMode })` | layout-engine |
| Ctrl+F | transient | focus-overlay toggle (`focusedSessionId`) | layout-engine |
| Ctrl+Shift+F | app | xterm `search` addon | terminal-rendering |
| Ctrl+T | app | open new-session-dialog | triage |
| Ctrl+B | app | overview-bar focus | session-overview-bar |
| Ctrl+Shift+K | app (per-session, disabled during `stopping`) | Kill focused session | pty-session-manager |
| Ctrl+Shift+R | app (per-session, disabled during `stopping`) | Restart focused session | pty-session-manager |
| **Ctrl+Shift+C** | app | **Copy terminal selection** | this-node explore |
| **Ctrl+Tab** | transient | **Focus next pane (wraps)** | this-node explore |
| **Ctrl+Shift+Tab** | transient | **Focus previous pane (wraps)** | this-node explore |
| **Ctrl+Shift+W** | app (alias of Ctrl+Shift+K) | **Kill focused session** | this-node explore |
| **Ctrl+W** | app | **Swallow + warning toast (3×, then silent no-op)** | this-node explore |

**5. Copy-from-selection = Ctrl+Shift+C + right-click "Copy"; `copyOnSelect: false`.**
- **(a) Ctrl+Shift+C** — explicit app hotkey, Linux terminal convention (GNOME Terminal, Konsole). Handler calls `terminal.getSelection()` → `clipboard.writeText()`. Power-user path, future keybindings overlay surfaces it.
- **(b) Right-click context menu → "Copy"** — composes with the existing context menu from pty-session-manager (Interrupt / Rebind / Remove). Discoverability surface for new users. Matches the menu-as-discoverability stance from lock #1.
- **(c) `copyOnSelect: true` in xterm instantiation — rejected for MVP.** Surprises users coming from non-Windows-Terminal backgrounds (select-to-read flow silently overwrites clipboard). Not a settings field — no `rendering.copyOnSelect` unless Windows Terminal migrants explicitly request it. If added later, wired at `new Terminal({ ... })` time per terminal-rendering's instantiation-time constraint.

**6. Pane navigation = Ctrl+Tab / Ctrl+Shift+Tab.**
- Forward/backward pane cycling, wraps at ends.
- Widespread muscle memory (VSCode, browsers); never meaningful to a shell, so never reaches PTY; no collision risk.
- Rejected alternatives: Ctrl+` (backtick is a shell character users type), Ctrl+Shift+arrows (3-key, awkward).
- **Class = transient** (focus-overlay-style writes to `focusedSessionId` equivalent for pane focus). Sits in the same hotkey class as Ctrl+F and double-click (see layout-engine lock).

**7. Ctrl+W handling = swallow + toast (3×) + Ctrl+Shift+W alias.**
- Electron closes the window on Ctrl+W by default; single-window app would quit on accidental press. Must be explicitly intercepted in `before-input-event` to prevent accidental app quit.
- **Behaviour:** intercept → show toast _"Did you mean Ctrl+Shift+K to kill session?"_ for the first 3 occurrences → thereafter silent no-op.
- **Toast count storage = in-memory only, not persisted.** Resets on app relaunch/reinstall; 3 extra toasts after reinstall is not worth a `settings.json` field. (Declined schema addition — matches the "no speculative settings fields" discipline from persistence-layer.)
- **Ctrl+W is NOT bound to a destructive action without confirmation.** The toast-only approach preserves the browser-Ctrl+W muscle memory as a learning signal, not an accident.
- **Ctrl+Shift+W = alias for Ctrl+Shift+K** — both call `killFocusedSession()`. Implementers must not split into two handlers. The alias exists so users coming from browser-style reflexes (Ctrl+Shift+W closes tab in some browsers / Ctrl+W in others) get a valid binding that matches their mental model.

### Cluster 3 — Focus & a11y surface

**8. Focus visual indicator = 2–3px accent border on focused pane + xterm native cursor styling.**
- Three orthogonal pane border states compose cleanly:
  - **Dashed border** — empty slot placeholder (layout-engine).
  - **No border / subtle outline** — unfocused occupied pane.
  - **2–3px solid accent border** — focused pane (this lock).
- Cross-layer composition with other chrome:
  - Focused + stopping (pty-session-manager) → accent border + greyed inner content. Orthogonal layers, not visual conflict.
  - Focused + `restoreError: 'folder-missing'` → accent border + greyed content + ○ glyph. Same pattern.
- xterm.js cursor styling complements the border: solid/blink when pane focused, hollow/static when unfocused. Two independent signals (border + cursor) avoid single-point-of-failure if one is missed at a glance.
- Rejected: cursor-only + top-bar-indicator. Border is the canonical "which pane has focus" signal across terminal apps; composition with other states is fine in practice.

**9. Tab-order = explicit regions; terminal panes out of Tab order entirely.**
- **Tab cycles:** sidebar rows → overview-bar tiles → toolbar buttons → dialog fields (if open). Browser default behaviour on focusable DOM elements, augmented with explicit `tabindex` on custom widgets.
- **Within lists** (sidebar rows, overview-bar tiles): arrow keys navigate within, Enter activates, Tab exits the list to the next region.
- **Terminal panes: `tabindex="-1"` — removed from Tab traversal entirely.** Focus reaches a pane only via click or Ctrl+Tab (pane cycle). This is the elegant resolution to the "Tab inside a terminal must reach PTY" gotcha — the dispatcher doesn't need to special-case Tab, because Tab is never routed to a pane via keyboard traversal in the first place.
- Rationale: Tab inside a terminal must reach PTY (autocomplete, indent). Removing panes from Tab order eliminates the ambiguity entirely — no "suppress Tab hotkey when context is terminal" dispatcher case needed.

**10. Focus-trap for modals = `focus-trap` npm library; "modal open" context flag gates terminals.**
- **Library choice:** `focus-trap` npm (~8KB, pure JS, no native surface). Handles disabled-element mid-cycle, dynamically added elements, inert-ancestor edge cases. A11y correctness is exactly the category where "smallest thing that works" includes quality-of-implementation cost, not just LoC.
- Rejected: hand-rolled (~30 lines). Edge cases (disabled elements, dynamic DOM, shadow DOM) are easy to get wrong; subtle a11y bugs are hard to discover post-ship.
- **Modal open behaviour (New Session Dialog is the primary consumer):**
  - focus-trap activates on dialog mount.
  - Tab cycles within dialog focusable elements; Shift+Tab reverses.
  - Esc closes dialog; focus returns to previously focused pane / tile / row.
  - A **"modal open" context flag** propagates to every terminal's `attachCustomKeyEventHandler` — while true, terminal suppresses PTY key routing. This prevents keyboard leakage into background panes while a modal is open.

**11. IME composition guard in dispatcher.**
- `compositionstart` event → set `isComposing = true`.
- `compositionend` event → set `isComposing = false`.
- `before-input-event` dispatch: if `isComposing` return early — no app hotkey firing during composition.
- xterm.js handles terminal-side IME internally; no action required there.
- Implementation lock, not a design choice — omitting this breaks Japanese / Chinese / Korean input.

---

**Open questions (none blocking decide)**

None. All triage discussion points, hidden concerns, gotchas, and suggested-reading questions resolved. Two non-decisions explicitly logged as deliberate:
- **No new `settings.json` fields from this explore.** `ctrlWToastCount` stays in-memory; `copyOnSelect` stays out. Matches the "no speculative settings fields" discipline from persistence-layer.
- **No chord support; no rebinding UI.** Both deferred to named upgrade paths (tinykeys for chords; rebinding UI layers over the existing `hotkeys.ts` table without schema change).

---

**Cross-node propagations (mirror-noted in 7 targets)**

- `pty-session-manager` — Ctrl+Shift+K and Ctrl+Shift+W are **aliases**, both call `killFocusedSession()`. Implementers must not split into two handlers.
- `terminal-rendering` — parked copy-from-selection question resolved: (a) Ctrl+Shift+C + (b) right-click "Copy" menu; (c) `copyOnSelect: true` rejected for MVP (no `rendering.copyOnSelect` settings field). `terminal.getSelection()` is the Ctrl+Shift+C handler's source.
- `layout-engine` — focus accent border composes with dashed-empty, greyed-stopping, and `restoreError`-○ as orthogonal layers. Ctrl+Tab / Ctrl+Shift+Tab join the hotkey registry as **transient** class (pane-focus toggle, in-memory only, cleared at restart) — same class as Ctrl+F and double-click.
- `new-session-dialog` — the primary modal contract: `focus-trap` library activates on mount; Esc closes; focus returns to previously focused element; "modal open" context flag gates all terminal `attachCustomKeyEventHandler` calls while modal is active.
- `build-toolchain` — new pure-JS runtime dep `focus-trap` (~8KB); no native surface, no `electron-rebuild` / ASAR-unpack concern.
- `ipc-architecture` — new main↔renderer event `'focus-context-changed'` (renderer → main) with payload `{ context, sessionId? }` — `sessionId` present only when `context === 'terminal'`. Zero-coalesce (user-visible dispatch correctness path; same rationale as status-change).
- `persistence-layer` — **no new `settings.json` fields** from this explore (deliberate no-op). `ctrlWToastCount` stays in-memory; `copyOnSelect` stays out. Settings total remains at 12.
- `electron-shell-packaging` — `webContents.on('before-input-event', ...)` is the main-process dispatch site (already in use for Ctrl+V); no new Electron API surface.

---

**Mirror-notes from new-session-dialog 2026-04-19 explore**

- **Error-surface discipline confirmed consistent across the app.** Ctrl+W handling (swallow + warn-don't-block toast) and new-session-dialog validation (field-level errors, never toast-only) both follow the same principle: warn-don't-block, errors surface at the most discoverable level for the user's current interaction surface. Toasts are reserved for transient notifications about background events (Ctrl+W reminder, Tier-3 waiting escalation). In-context UI (modal, inline panel) uses in-context errors (field-level, banner).
- **Context-menu surface gains "Duplicate" item** on each session tile (overview-bar) and each session row (sidebar). Composes with existing Interrupt / Rebind / Remove / Kill / Restart / Copy items. Opens new-session-dialog prefilled (entry point (c) in new-session-dialog's locked table). Not a hotkey — discoverable via right-click, matches the "context-menu-as-discoverability-surface" locked in cluster 1 of this node's explore.

---

**Mirror-notes from session-history-sidebar 2026-04-19 explore**

- **Sidebar search input = visible input box at top of panel; NO new hotkey claimed.** Ctrl+Shift+F (terminal scrollback search per terminal-rendering) and Ctrl+F (focus-overlay toggle per layout-engine) namespaces stay unpolluted. Visible-input-over-new-hotkey is the right trade-off for a v0.4 feature where the namespace pressure is already high.
- **Sidebar keyboard navigation is a CONSUMER of this node's existing Tab-order contract (cluster 3 lock #9).** Arrow keys navigate sidebar rows (list-within-region behaviour already locked); Enter activates the focused row per the primary-action rules below. No new Tab-order claim from session-history-sidebar.
- **Click/Enter primary action on sidebar row = matches overview-bar tile click:** active → focus pane; stopped → restart in same folder; folder-missing → read-only inspect with Rebind CTA. One mental model across both session-representation surfaces; the hotkey dispatch layer doesn't need per-surface special-casing.
- **Sidebar collapse keyboard shortcut** — not claimed in this round; when activated (e.g. future Ctrl+something to toggle sidebar), collapse-via-keyboard auto-focuses the sidebar's search input on restore. No current hotkey allocation; implementation-detail follow-up for /architector:decide on either this node or session-history-sidebar.

---

**Mirror-notes from ipc-architecture 2026-04-20 error-handling ownership explore**

_Warn-don't-block ownership formally transferred to ipc-architecture. This node's Ctrl+W toast is cited as the canonical originating instance._

- **Warn-don't-block architectural invariant now OWNED by ipc-architecture** (error-handling strategy section). Canonical instances across the app that this invariant captures:
  - **Ctrl+W toast** (this node, cluster 2 lock #7) — swallow + warn "Did you mean Ctrl+Shift+K?" for first 3 occurrences, then silent no-op. FIRST EMERGENCE of the principle.
  - Duplicate-folder banner (new-session-dialog).
  - Remove-undo toast (session-history-sidebar).
  - `PTY_STOPPING` silent discard (pty-session-manager).
  - `SESSION_NOT_FOUND` silent dismiss (new-session-dialog).
- **No behaviour change in this node.** The invariant codifies what Ctrl+W already does; ownership transfer is purely architectural housekeeping so future cross-cutting warn-don't-block questions have one authoritative home (ipc-architecture).
- **Error-surface discipline** (field-level errors in dialogs, toasts for transient background events, never toast-only for dialog validation) is likewise part of ipc-architecture's owned strategy. This node was the second emergence point for it (new-session-dialog's field-level-errors-not-toast was first); now it's a cross-cutting rule, not a per-node lean.
- **Hotkey-dispatch-layer errors** stay locally-surfaced here (e.g. `isComposing` IME guard, context-flag staleness): they're dispatcher-internal, not IPC-crossing. Error codes in the v1 catalogue are all IPC-boundary failures; dispatcher invariants live in this node's Notes as implementation-level discipline, not as error codes.

**Surface rules for all IPC error codes: see ipc-architecture's consumption matrix.** Do not duplicate surface rules locally.

## Triage
_Seeded: 2026-04-18 via /architector:triage_

### Discussion Points
Questions and topics to work through during `/architector:explore`:

- **Global vs window-local accelerators** — Electron gives you both; they behave very differently.
  _Context: `globalShortcut.register` fires when the app is **unfocused** (even minimized) — system-wide capture. This is almost never what you want for in-app hotkeys; it steals keys from other apps. Use `before-input-event` on the renderer or menu accelerators (Electron Menu role) for window-local hotkeys. Reserve `globalShortcut` for intentional system-wide shortcuts (e.g. "raise Terminus" if that's ever a feature)._

- **xterm.js intercept point** — `attachCustomKeyEventHandler` is where you decide "this key goes to app, not PTY."
  _Context: Returning `false` from the handler prevents xterm from sending the key to PTY. Returning `true` lets it through. This is the only place to cleanly implement the allow-list rule ("app hotkeys are explicit, everything else belongs to xterm"). Set it up once per xterm instance._

- **Keybinding library** — mousetrap, tinykeys, hotkeys-js, or hand-rolled.
  _Context: tinykeys is ~1KB, TypeScript-native, supports chords. mousetrap is classic but older. hotkeys-js is feature-rich but heavy. Hand-rolled for 20 bindings is fine. **tinykeys is the recommended default** for a small hotkey set with possible chord expansion._

- **Chord shortcuts** — Yes or no for MVP?
  _Context: VSCode-style chords (`Ctrl+K Ctrl+S`) are powerful but uncommon in terminal apps (tmux prefix `Ctrl+B` is different — always-prefix mode). For MVP: single-step only, keep the design door open for chords. Premature chord support adds UX complexity that competes with "does Ctrl+C interrupt the right session?"_

- **Rebindable hotkeys** — From day one, or hardcoded first?
  _Context: Hardcoded-first is correct. Give yourself a hotkey table (`hotkeys.ts` with `{ id: 'new-session', keys: 'Ctrl+T', scope: 'app' }`) — rebinding becomes a UI over that table later. Don't scatter `window.addEventListener('keydown'...)` across components; centralise from day one even if the customisation UI is deferred._

- **IME composition handling** — Asian-language users need this to not break.
  _Context: During IME composition (typing Japanese/Chinese/Korean), intermediate keystrokes should not trigger hotkeys. Listen for `compositionstart` / `compositionend` events and guard hotkey handlers. xterm.js handles this internally for typing into terminal; you need to handle it for app-level shortcuts._

- **Focus visual indicator** — Border colour, cursor brightness, both, or something subtler?
  _Context: Active-pane indicator must be visible but not distracting. Common pattern: subtle border highlight (2-3px accent colour) on the focused pane container, plus xterm.js's built-in cursor styling (solid/blink for focused, hollow/static for unfocused). Anything louder gets annoying in a multi-pane view._

### Hidden Concerns
Things bundled inside this idea that may need separate attention:

- **Accessibility: keyboard-only navigation** — Not just hotkeys — can a user reach every control (sidebar item, bar tile, toolbar button, dialog field) without mouse? Tab order, arrow-key navigation within lists, Enter/Space to activate. Easy to retrofit never; much easier to design in.

- **Focus trap in modals** — When New Session Dialog is open, Tab must cycle inside the dialog, not leak to background panes. Needs explicit focus-trap logic (e.g. `focus-trap` library) — pane `attachCustomKeyEventHandler` must also know "modal is open, ignore."

### Gotchas
Common mistakes or misconceptions in this area:

- **Ctrl+W convention** — OS-wide "close tab/window." Many users hit it expecting to close a session. Do we bind it, warn, or ignore? Most shipping tools warn ("Ctrl+W quits the app — did you mean Ctrl+Shift+W to close session?") or remap.

- **`before-input-event` fires before menu accelerators** — If you process keys in `before-input-event` and also register them as menu accelerators, the event fires twice (or the menu never fires because you called `preventDefault`). Pick one dispatch layer.

- **Ctrl+V paste routing** — Clipboard paste into xterm.js has special handling (bracketed paste mode). Ensure Ctrl+V in a focused pane reaches xterm's paste path, not interpreted as a regular character event.

- **Tab to switch panes conflicts with terminal Tab** — Tab inside a terminal is autocomplete / indent; it must reach PTY. Use Ctrl+Tab / Ctrl+` / Ctrl+Shift+arrows for pane navigation.

### Suggested Reading for /architector:explore
Key questions to answer before this node can move to `decided`:

1. Hotkey dispatch: `before-input-event` + `attachCustomKeyEventHandler`, or menu accelerators, or hybrid?
2. Keybinding library (tinykeys recommended) vs hand-rolled?
3. Chord support in MVP: yes/no?
4. Full hotkey allow-list: what keys are "app-owned," everything else belongs to xterm?
5. Focus indicator visual design (coordinate with Layout Engine)?
6. Rebinding UI: deferred, but is the data structure ready for it from day one?

## Connections
_Mapped: 2026-04-18 via /architector:map — updated 2026-04-19 via /architector:explore — updated 2026-04-24 via /architector:map (added `keyboard-dispatch-contract` + `dialog-focus-contract` coupled-decision edges)_

**Depends on** (must be decided/ready before this can resolve):
- `layout-engine` — focus routing builds on pane topology; layout owns pane identity, this node owns focus routing. Ctrl+Tab / Ctrl+Shift+Tab are pane-focus toggles (transient class, same class as Ctrl+F and double-click).
- `electron-shell-packaging` — global accelerator APIs (`globalShortcut`, menu accelerators, `before-input-event`) are exposed by the shell. `webContents.on('before-input-event', ...)` is the main-process dispatch site (already in use for Ctrl+V).
- `ipc-architecture` _(added 2026-04-19)_ — new main↔renderer event `'focus-context-changed'` (renderer → main) carries `{ context, sessionId? }` so the main-process `before-input-event` dispatcher can read the current focus context synchronously on each keystroke. Zero-coalesce (user-visible dispatch correctness, same rationale as status-change).
- `build-toolchain` _(added 2026-04-19)_ — new pure-JS runtime dep `focus-trap` (~8KB) for modal focus-trap; no native surface.

**Blocks** (depends on this):
- `new-session-dialog` — Ctrl+T trigger registration, focus-trap on modal mount (Esc closes, focus returns to previously focused element), "modal open" context flag gates all terminal `attachCustomKeyEventHandler` calls while modal is active.

**Shared concerns**:
- `terminal-rendering` _(strengthened 2026-04-19 from this-node explore)_ — xterm.js `attachCustomKeyEventHandler` is the shared integration point. Two invariants carried from terminal-rendering explore remain in force: (a) Ctrl+C is NEVER a global accelerator; (b) Ctrl+V via `before-input-event` → `terminal.paste()`. Parked copy-from-selection question resolved: (a) Ctrl+Shift+C + (b) right-click "Copy" menu; `copyOnSelect: true` (c) rejected for MVP — no `rendering.copyOnSelect` settings field. `terminal.getSelection()` is the Ctrl+Shift+C handler source.
- `pty-session-manager` _(added 2026-04-19 from this-node explore)_ — Ctrl+Shift+K and Ctrl+Shift+W are aliases; both call `killFocusedSession()`; must not be split into two handlers. Disabled-action state during `stopping` status gates both aliases identically.
- `layout-engine` _(strengthened 2026-04-19 from this-node explore)_ — focus accent border (2–3px) composes with dashed-empty, greyed-stopping, and `restoreError`-○ as orthogonal layers. Ctrl+Tab / Ctrl+Shift+Tab join the hotkey registry as transient class (same class as Ctrl+F and double-click).
- `electron-shell-packaging` — "global vs window accelerator" decision lives between these two nodes.
- `persistence-layer` _(added 2026-04-19 from this-node explore — deliberate no-op)_ — **no new `settings.json` fields** from this explore. `ctrlWToastCount` stays in-memory (resets on relaunch, 3 extra toasts after reinstall is not worth a schema field); `copyOnSelect` stays out (no speculative settings fields). Settings total remains at 12.

**Coupled decisions**:
- `security-posture` (with `electron-shell-packaging`, `ipc-architecture`) — `sandbox: true` affects whether preload-based hotkey registration is available
- `keyboard-dispatch-contract` (with `terminal-rendering`) _(added 2026-04-24 via /architector:map)_ — **effectively RESOLVED 2026-04-22 via this node's /architector:decide:** xterm.js `attachCustomKeyEventHandler` is the joint integration site; invariants locked by this node's 2026-04-22 decision also constrain terminal-rendering (Ctrl+C / Ctrl+V routing, Ctrl+Shift+C + right-click copy, copyOnSelect rejection, modal-open flag suppresses PTY routing). Awaits formal /architector:decide on terminal-rendering to lock.
- `dialog-focus-contract` (with `new-session-dialog`) _(added 2026-04-24 via /architector:map)_ — **effectively RESOLVED 2026-04-22 via this node's /architector:decide:** `focus-trap` npm (~8KB) + `returnFocusOnDeactivate: true` + modal-open context flag + Ctrl+T trigger + Tab-cycle via focus-trap. Hand-rolled trap REJECTED on a11y-correctness grounds. New Session Dialog is primary consumer. Awaits formal /architector:decide on new-session-dialog to lock.

## History
- 2026-04-22 /architector:decide — locked all 11 leans as decisions; maturity explored → ready. Dispatch = three-layer (before-input-event + attachCustomKeyEventHandler + context menus; no menu-bar accelerators); hand-rolled hotkeys.ts (~40 LoC, tinykeys upgrade path, chords deferred); focus-context via renderer-push IPC zero-coalesce. Allow-list = 15 entries; copy = Ctrl+Shift+C + right-click (copyOnSelect rejected); pane nav = Ctrl+Tab/Ctrl+Shift+Tab (transient class); Ctrl+W = 3× toast + silent (in-memory count); Ctrl+Shift+W = alias of Ctrl+Shift+K (MUST NOT split). A11y = 2–3px accent border + xterm cursor; terminal panes tabindex=-1 (elegant Tab-vs-PTY resolution); focus-trap npm (hand-rolled rejected on a11y-correctness grounds); IME compositionstart/end guard. Zero new settings.json fields.
- 2026-04-18 /architector:new — added as 11th node per user; conflict surface
  between app and terminal hotkeys identified as its core concern
- 2026-04-19 /architector:explore — resolved all 6 suggested-reading questions plus
  2 hidden concerns (a11y keyboard-only nav, focus-trap modals) plus 3 gotchas
  (Ctrl+W convention, before-input-event-vs-menu-accelerator double-fire, Tab-vs-terminal-Tab)
  plus the inherited parked question from terminal-rendering (copy-from-selection) into
  11 decide-ready leans across three clusters. (1) Three-layer dispatch
  = `before-input-event` (primary, main-process, central hotkeys.ts registry,
  context-keyed routing) + `attachCustomKeyEventHandler` (per-terminal PTY
  passthrough) + context menus (discoverability surface); menu-bar accelerators
  rejected because frameless titlebar makes them invisible magic. Architectural
  double-fire gotcha eliminated since no menu-bar accelerators exist.
  (2) Hand-rolled matcher = central hotkeys.ts lookup table (~40 LoC, zero
  runtime dep), key+context+action+description shape, description field day-one
  for future keybindings-help overlay (matches detectorVersion-before-consumer
  pattern from status-detection); tinykeys named as upgrade path if chords ever
  land. Chord support NOT in MVP. (3) `currentFocusContext` delivery = renderer
  pushes 'focus-context-changed' IPC event on focus/blur; main holds latest
  value; zero-coalesce. Payload = { context, sessionId? } — sessionId ABSENT
  (not null) for non-terminal contexts; implementer guard on context === 'terminal'.
  (4) Allow-list locked at 15 entries (10 inherited + 5 new: Ctrl+Shift+C,
  Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Shift+W, Ctrl+W). (5) Copy-from-selection =
  (a) Ctrl+Shift+C (terminal.getSelection() → clipboard) + (b) right-click
  "Copy" context menu; (c) copyOnSelect REJECTED for MVP — no
  `rendering.copyOnSelect` settings field. (6) Pane navigation = Ctrl+Tab
  (next, wraps) / Ctrl+Shift+Tab (prev, wraps); widespread VSCode/browser
  muscle memory; transient class (same as Ctrl+F / double-click). Ctrl+` and
  Ctrl+Shift+arrows rejected. (7) Ctrl+W = intercept via before-input-event,
  show toast "Did you mean Ctrl+Shift+K?" for first 3 occurrences (in-memory
  count, not persisted), thereafter silent no-op; Ctrl+Shift+W = alias of
  Ctrl+Shift+K (both call killFocusedSession(), MUST NOT split into two
  handlers). (8) Focus visual = 2–3px accent border on focused pane + xterm
  native cursor styling (solid/blink focused, hollow/static unfocused); three
  orthogonal border states compose cleanly (dashed-empty / subtle-unfocused /
  accent-focused); layers compose with greyed-stopping and restoreError-○ chrome
  without visual conflict. (9) Tab-order = sidebar → overview-bar → toolbar →
  dialog (if open); lists use arrow keys internally; terminal panes
  `tabindex="-1"` — REMOVED from Tab traversal entirely; focus via click or
  Ctrl+Tab only. Elegant resolution to "Tab inside terminal reaches PTY"
  gotcha: no dispatcher special-case needed. (10) Focus-trap = `focus-trap`
  npm library (~8KB, handles disabled-mid-cycle / dynamic / inert-ancestor
  edge cases); hand-rolled rejected on a11y-correctness grounds. New Session
  Dialog is primary consumer; focus-trap activates on mount, Tab cycles within
  modal, Shift+Tab reverses, Esc closes and returns focus to previously focused
  element; "modal open" context flag propagates to every terminal's
  `attachCustomKeyEventHandler` — suppresses PTY routing while modal active.
  (11) IME composition guard = compositionstart/compositionend on dispatcher,
  isComposing flag gates before-input-event hotkey firing; xterm handles
  terminal-side IME internally. Implementation lock, not a design choice.
  Cross-node propagations mirror-noted in 7 targets: pty-session-manager
  (Ctrl+Shift+K/Ctrl+Shift+W alias pair), terminal-rendering (parked
  copy-from-selection resolved to a+b, no copyOnSelect), layout-engine
  (accent-border orthogonality + Ctrl+Tab transient class), new-session-dialog
  (focus-trap contract + modal-open flag), build-toolchain (focus-trap dep),
  ipc-architecture (focus-context-changed event + exact payload shape +
  sessionId absence invariant), persistence-layer (deliberate no-op on fields —
  ctrlWToastCount in-memory, copyOnSelect out), electron-shell-packaging
  (before-input-event dispatch site confirmed, no new Electron API). Maturity
  raw-idea → explored. Awaits formal /architector:decide to lock.
