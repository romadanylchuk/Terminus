# Implementation Todo List — Terminus (Multi-Session CLI Manager)
_Generated: 2026-04-24_
_Updated 2026-04-27 via /architector:finalize: project repositioned from "Claude Code Terminal Manager" to generic agent/CLI session manager. New `shell-integration` node decided (5-decision bundle D1–D5) → inserted as new Stage 05 between Status Detection and Session History Sidebar; sidebar renumbered to Stage 06; e2e renumbered to Stage 07. Stage 03 brief is current with Path B; Stage 04 brief scope-narrowed to rungs 2+3 (rung-1 OSC 133 work moved to Stage 05)._
_Source: .ai-arch/feature-briefs/_

## Stages

| # | Stage | Brief | Roadmap | Depends On | Status |
|---|-------|-------|---------|------------|--------|
| 01 | Foundation | [01-foundation.md](feature-briefs/01-foundation.md) | pre-MVP | — | not started |
| 02 | MVP Core — Sessions, Panes, Terminals, Hotkeys | [02-mvp-core.md](feature-briefs/02-mvp-core.md) | MVP | 01 | not started |
| 03 | New Session Dialog + Overview Bar | [03-new-session-and-overview-bar.md](feature-briefs/03-new-session-and-overview-bar.md) | v0.2 | 01, 02 | not started |
| 04 | Status Detection — rungs 2+3 (CLI-agnostic floor) | [04-status-detection.md](feature-briefs/04-status-detection.md) | v0.3 | 01, 02 (03 composes) | not started |
| 05 | Shell Integration — rung 1 (OSC 133 + OSC 7) | [05-shell-integration.md](feature-briefs/05-shell-integration.md) | v0.3.5 | 01, 02, 04 (03 composes for opt-in UI) | not started |
| 06 | Session History Sidebar | [06-session-history-sidebar.md](feature-briefs/06-session-history-sidebar.md) | v0.4 | 01, 02, 03, 04 (05 OSC 7 CWD optional) | not started |
| 07 | E2E + Public Release Gate | [07-e2e-and-release-gate.md](feature-briefs/07-e2e-and-release-gate.md) | pre-v1.0 | 01, 02, 03, 04, 05, 06 | not started |

## Deferred (not in this todo list)

**Named upgrade paths** (from architecture) — each pinned to an explicit activation trigger; none time-based:

- **Windows Job Objects** (pty-session-manager) — trigger: zombie processes survive session kill, file-lock errors reference `node_modules` or `.git/index.lock`, an agent CLI's MCP subprocess tree demonstrably survives tree-kill in manual testing.
- **`string-argv`** (pty-session-manager, new-session-dialog) — trigger: concrete user report of quoted-arg need.
- **`fuse.js`** (session-history-sidebar) — trigger: concrete user report of search typo-pain.
- **`tinykeys`** (input-focus-management) — trigger: chord hotkey requirement.
- **xterm.js in main** (status-detection) — trigger: sub-state detection (tool-use / thinking-vs-running) becomes a product need.
- **`react-error-boundary`** (ipc-architecture) — trigger: reset-keys / boundary-hooks required beyond hand-rolled class boundaries.
- **Beta update channel** (electron-shell-packaging) — trigger: real external-contributor pre-release request.
- **`sidebar.collapsed` 14th settings field** (session-history-sidebar) — trigger: real usage shows expand-every-launch is meaningful friction.
- **Strategy (c) checked-in fake-shell binary for Vitest** (build-toolchain) — trigger: inline byte-arrays stop covering edge cases. Same binary serves Stage 07 e2e smoke test (f) and the Stage 05 snippet tests.
- **Drag-to-minimum-width sidebar collapse** (session-history-sidebar) — button-only for MVP.
- **Sidebar-row → layout-pane drag** (layout-engine, session-history-sidebar) — trigger: users report two-gesture flow (click-to-restart → drag from bar to pane) as meaningful friction. Requires joint revisit with layout-engine.
- **Tray "Recent" submenu** (new-session-dialog) — trigger: tray discoverability friction point.
- **Sentry / third-party crash reporter** (electron-shell-packaging) — trigger: audience size where per-report triage is the bottleneck.
- **Windows code signing** (electron-shell-packaging) — trigger: release cadence × per-release downloads crosses SmartScreen reputation threshold. See `project-context.md` Deferred Decisions. EV cert ~$300-500/yr + hardware token; OV cert explicitly NOT a useful middle option.

**Shell-integration named upgrade paths** (Stage 05 — added 2026-04-27):

- **Strategy (b) consent-driven rc-file modification** (shell-integration) — trigger: concrete user-friction reports against env-injection (c). Rc files are versioned source for dotfile managers; silent modification breaks their state.
- **OSC 633 (VS Code superset) — per-command cmdline capture** (shell-integration) — trigger: session-history-sidebar concretely requests per-command cmdline capture.
- **`shellIntegration.enabled` 14th settings field** (shell-integration) — trigger: concrete bug report requiring a persistent disable switch (debug needs go through `--debug-no-osc133` CLI flag instead).
- **`shellIntegration.autoInjectMode` 14th-or-15th settings field** (shell-integration) — trigger: env-injection conflicts reported and a runtime mode switch becomes necessary.
- **`detection.shellIntegrationActive` IPC envelope exposure** (shell-integration, ipc-architecture) — trigger: renderer-side debug overlay surface added.
- **OSC 7 CWD in sidebar row tooltip** (session-history-sidebar) — Stage 06 can optionally consume Stage 05's OSC 7 CWD ephemeral record. Additive; not a hard requirement.

**None of the above are on the critical path.** All are named in-code as comments at their revisit sites per the project's "named, not hidden" discipline.

## How to Use This List

Each stage maps to one (or more) runs of the implementation workflow:
1. Open the feature brief for the stage.
2. Run `/interview` if the brief's **"Notes for /interview"** section recommends it (covers open technical questions that need codebase-level decisions). Otherwise go straight to `/deep-plan`.
3. Complete the full workflow: `/deep-plan` → `/implement` (potentially multiple phases per stage — Stages 01, 02, 03 will likely have 4+ implementation phases each) → `/final-check`.
4. Mark the stage as `done` in this file, with a commit reference if useful.
5. Move to the next stage.

**Stages 02 and 03 have the most implementation-phase surface** (four nodes in Stage 02, two tightly-integrated nodes in Stage 03). Expect each to span multiple `/implement` phases. **Stages 04 and 05 are smaller** — Stage 04 is one node narrowed to rungs 2+3 (~8 implementation phases), Stage 05 is one node with ~30 LoC parser plus four shell snippets plus a small UI surface (~8 implementation phases).

**Stages 05 and 06 can be developed in parallel** if the team chooses — Stage 06 (sidebar) does not hard-block on Stage 05 (shell-integration). Stage 06 gains an additive surface (OSC 7 CWD in row tooltip) when Stage 05 lands; functions correctly without it.

**Stage 07 is activation-gated** — until the "about to tag first public release" trigger fires, this stage's CI harness is not activated and CI minutes are not consumed. The stage's brief includes the release-gate sweep list (signing revisit, log-export revisit, release-tag gate form) to perform simultaneously with the smoke suite standing up.

## Notes

### Cross-stage architectural invariants (remind implementers per stage)
- **`resizePane()` single-caller invariant** (Stage 02 — layout-engine + terminal-rendering + pty-session-manager) — ESLint-enforced across three call sites: `xterm.resize()`, `pty.resize()`, `fit.fit()`. Mock or stub `resizePane()` in tests; NEVER call underlying methods directly.
- **Warn-don't-block invariant** (Stage 01 — ipc-architecture) — exactly 2 carve-outs: `STORAGE_CORRUPTED` startup modal; `STORAGE_WRITE_FAILED` persistent banner. Every other error is a toast / silent-discard / field-error / silent-dismiss per the consumption matrix.
- **No-speculative-fields discipline** (Stage 01 — persistence-layer) — `settings.json` v1 stays at 13 fields. Non-additions documented: no `stopping` status, no `exitReason`, no `env`, no `recentPaths`, no `undoStash`, no `sidebar.collapsed`, no `ctrlWToastCount`, no `copyOnSelect`, no `rendering.copyOnSelect`, no `shellIntegration.enabled`, no `shellIntegration.autoInjectMode`, no `detection.spinnerPatterns` (retired 2026-04-27 with the generic-CLI repositioning), no `detection.errorPatterns`. Same rule produced `pinOrder` being pre-sized for Stage 06, not added-when-needed.
- **Native-module cost discipline** (Stage 01 + Stage 02) — JSON over SQLite, `tree-kill` over Windows Job Objects. Pay native-build cost only on concrete observed failure, not speculative future scale.
- **Sandbox: true from day one** (Stage 01 — electron-shell-packaging + ipc-architecture) — `sandbox: true` + `contextBridge` are load-bearing for every IPC surface. Going sandbox:true → false later is easy; reverse is painful.
- **Shared `<SessionRow>` / `<SessionTile>` / `<SessionContextMenu>`** (Stage 03, reused Stage 06) — "dumb context menu, smart parent" pattern; `onAction` callback; parent owns IPC dispatch.
- **Ctrl+Shift+K / Ctrl+Shift+W single-handler** (Stage 02 — input-focus-management + pty-session-manager) — two registry entries → ONE `killFocusedSession()` function. MUST NOT split.
- **`pty.write('\x03')` vs SIGINT** (Stage 02 — pty-session-manager) — mandatory inline code comment at the call site defends against future POSIX "correction". Same discipline for `winpty: false` in node-pty config.
- **Single-slot `undoStash` invariant at Store-facade level** (Stage 06 — session-history-sidebar) — "Last Remove wins the undo slot." No queue, no reject, no silent ignore. Facade overwrites on second Remove; resets toast timer.
- **Explicit non-dependency: layout-engine ↛ status-detection** (Stage 02) — layout-engine MUST NOT read status/activity data; eviction is always positional. Architectural rule.
- **Status detection lives in main, not renderer** (Stage 04) — raw byte firehose never crosses IPC. Any refactor proposing to move detection to renderer needs to re-justify.
- **CLI-agnostic detection on the critical path** (Stage 04 + Stage 05) — no Claude-specific or any other CLI-specific parsing on the product-promise path. Spinner allow-list retired; prompt-glyph hint retired; error-phrase regex retired. Rung 2 is timer-based; rung 3 is mechanic-based; rung 1 is shell-protocol-based. None depend on bytes specific to one CLI's output.
- **Parser-precedence invariant: OSC 133 + OSC 7 reach main parser before any renderer-side strip pass** (Stage 05 — shell-integration + terminal-rendering). xterm.js consumes OSC 0/2/4/8 itself; OSC 133 + 7 must pass through unconsumed. Implementer guardrail = pipeline integration test.
- **Per-session parser instance MUST be Stage-05-extensible** (Stage 04 → Stage 05 hook point) — Stage 04 owns parser creation; Stage 05 attaches OSC 133 + OSC 7 handlers without re-architecting. Don't fold rung-3's cursor-tracking into a private/closed parser config.
- **Cold-start `active` default is a product decision, not a default-to-be-fixed** (Stage 04, mirror-noted from Stage 05 D5) — applies to ALL sessions at spawn regardless of whether OSC 133 will eventually arrive. Protects the `waiting` indicator's signal value. Defending against a future "let's change it to waiting, that's a bug" PR is the reason this is documented at depth.
- **Zero-settings-delta from Stage 05** (Stage 05 — shell-integration D4) — entire shell-integration feature adds zero user-configurable knobs to `settings.json` v1. Either silently working or silently absent; both correct. Debug toggle = `--debug-no-osc133` CLI flag, not persistent preference.

### Cross-stage decisions that look innocuous but are load-bearing
- `focusedSessionId` is transient (NOT persisted) — Stage 02 layout-engine decision affects Stage 06 sidebar keyboard navigation.
- `exitReason` is ephemeral (NOT persisted) — Stage 02 pty-session-manager decision shapes Stage 03 overview-bar dwell policy surface.
- `restoreError: 'folder-missing'` IS persisted — chrome consistency across Stage 03 tile and Stage 06 sidebar row depends on this.
- `restartCount` + `lastRestartAt` persisted and cumulative across app quit/relaunch — Stage 02 terminal-rendering divider-marker text `×N` depends on this; Stage 06 sidebar optional badge uses same source.
- **OSC 7 CWD ephemeral per-session record** (Stage 05) — additive surface for Stage 06 sidebar row tooltips. Not persisted (matches durable/ephemeral split).
- **`detection.shellIntegrationActive: boolean` is log-only at MVP** (Stage 05) — NOT in IPC `status-change` envelope. Re-evaluate only if a renderer-side debug overlay is added.

### Project-context pointers (re-read when starting a stage)
- `project-context.md` — constraints, decided tech stack, roadmap, out-of-scope list. **Repositioned 2026-04-27** to generic agent/CLI session manager; CLI-agnostic by design through OSC 133 + idle-timeout + redraw subtraction.
- **All 14 idea nodes are `decided` or `ready`** — when reading a brief, also open the underlying node file in `ideas/` for full context, alternatives-considered tables, and rationale. Briefs condense decisions; node files carry the reasoning that survives re-litigation.
